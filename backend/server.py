"""MEXO Chat API v1: real CentralBrain routing, persistent conversations, optional LLM."""
from __future__ import annotations

import base64
import json
import hmac
import hashlib
import mimetypes
import os
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from brain.brain import CentralBrain
from providers import ProviderError, dual_complete, is_web_search_request, llm_configured, search_web
from brain_context import build_brain_context, brain_context_available
from universities import (UNIVERSITIES, run_university_agents, select_universities, synthesize_university_results)

ROOT = Path(os.getenv("MEXO_DATA_DIR", "/data"))
ROOT.mkdir(parents=True, exist_ok=True)
UPLOADS = ROOT / "uploads"
UPLOADS.mkdir(parents=True, exist_ok=True)
DB = ROOT / "mexo.sqlite3"
BRAIN = CentralBrain(root=ROOT / "brain-state")
MAX_WEB_SEARCH_QUERY_CHARS = 4000


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def db():
    """Open a short-lived SQLite connection and always close it."""
    conn = sqlite3.connect(DB)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("""CREATE TABLE IF NOT EXISTS conversations(
            id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL, last_department TEXT, owner_id TEXT NOT NULL DEFAULT 'legacy')""")
        columns = {row[1] for row in conn.execute("PRAGMA table_info(conversations)")}
        if "owner_id" not in columns:
            conn.execute("ALTER TABLE conversations ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'legacy'")
        conn.execute("""CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated
            ON conversations(owner_id, updated_at DESC)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS messages(
            id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL,
            text TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
            FOREIGN KEY(conversation_id) REFERENCES conversations(id))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS uploads(
            id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, filename TEXT NOT NULL,
            mime TEXT NOT NULL, bytes INTEGER NOT NULL, stored_name TEXT NOT NULL,
            created_at TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS device_credentials(
            owner_id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, created_at TEXT NOT NULL)""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_uploads_owner_created ON uploads(owner_id, created_at DESC)")
        conn.commit()
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

def department_map():
    return {item["key"]: item for item in BRAIN.departments()}


def valid_image_bytes(mime: str, raw: bytes) -> bool:
    if mime == "image/png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return raw.startswith(b"\xff\xd8\xff")
    if mime == "image/gif":
        return raw.startswith((b"GIF87a", b"GIF89a"))
    if mime == "image/webp":
        return len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def api_error(handler, code, message, status):
    handler.send_json(status, {"error": {
        "code": code, "message_ar": message, "message_en": message, "details": {}
    }})


def bounded_query_limit(query, default=60):
    """Parse a list/gallery limit and clamp valid integers to the supported range."""
    values = query.get("limit")
    if not values:
        return default
    try:
        requested = int(values[0])
    except (TypeError, ValueError) as exc:
        raise ValueError("invalid_limit") from exc
    return min(100, max(1, requested))


class Handler(BaseHTTPRequestHandler):
    server_version = "MEXO/1.0"

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)

    def send_json(self, status, value):
        raw = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length < 0:
            raise ValueError("invalid_content_length")
        if length > 12 * 1024 * 1024:
            raise ValueError("payload_too_large")
        if not length:
            return {}
        value = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("json_object_required")
        return value

    def do_OPTIONS(self):
        self.send_response(204)
        allowed_origin = os.getenv("MEXO_ALLOWED_ORIGIN", "")
        # end_headers() adds the single allowed-origin header for this response.
        # The device identifier is required by authenticated browser API calls.
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-MEXO-Device-ID, X-MEXO-Device-Secret")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.end_headers()

    def end_headers(self):
        allowed_origin = os.getenv("MEXO_ALLOWED_ORIGIN", "")
        if allowed_origin:
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
        super().end_headers()

    def authorized(self):
        expected = os.getenv("MEXO_ACCESS_TOKEN", "")
        supplied = self.headers.get("Authorization", "")
        return bool(expected) and supplied.startswith("Bearer ") and hmac.compare_digest(supplied[7:], expected)

    def device_id(self):
        value = self.headers.get("X-MEXO-Device-ID", "").strip()
        if len(value) != 34 or not value.startswith("d_") or any(c not in "0123456789abcdef" for c in value[2:]):
            return None
        return value

    def require_auth(self):
        if not self.authorized():
            configured = bool(os.getenv("MEXO_ACCESS_TOKEN"))
            self.send_json(401 if configured else 503, {
                "error": {"code": "unauthorized" if configured else "auth_not_configured",
                          "message_ar": "رمز الوصول غير صحيح أو غير مضبوط على الخادم.",
                          "message_en": "Access token is missing, invalid, or not configured.", "details": {}}
            })
            return False
        device_id = self.device_id()
        device_secret = self.headers.get("X-MEXO-Device-Secret", "")
        if not device_id or len(device_secret) != 64 or any(c not in "0123456789abcdef" for c in device_secret):
            self.send_json(401, {"error": {"code": "device_proof_required",
                "message_ar": "تعذر إثبات هوية مساحة الجهاز. أعد تحميل الصفحة وحاول مرة أخرى.",
                "message_en": "A valid device proof is required.", "details": {}}})
            return False
        digest = hashlib.sha256(device_secret.encode("ascii")).hexdigest()
        with db() as conn:
            row = conn.execute("SELECT secret_hash FROM device_credentials WHERE owner_id=?", (device_id,)).fetchone()
        if not row or not hmac.compare_digest(row["secret_hash"], digest):
            self.send_json(401, {"error": {"code": "device_proof_invalid",
                "message_ar": "إثبات الجهاز غير صالح. امسح بيانات جلسة الموقع وأعد التسجيل.",
                "message_en": "Device proof is invalid.", "details": {}}})
            return False
        return True

    def do_GET(self):
        parsed = urlparse(self.path)
        path, query = parsed.path, parse_qs(parsed.query)
        if path == "/api/health":
            self.send_json(200, {
                "status": "ok", "backend": "brain", "contract_version": "1.0",
                "central_brain_connected": True,
                "central_brain_mode": "routing_and_answer_generation",
                "department_execution_connected": False,
                "university_agent_runtime_connected": True,
                "university_agents_available": len(UNIVERSITIES),
                "university_agent_mode": "specialist_llm_analysis",
                "university_agent_execution": False,
                "departments": len(BRAIN.departments()), "time": now(),
                "auth_required": bool(os.getenv("MEXO_ACCESS_TOKEN")),
                "device_proof_required": True,
                "device_workspace_isolation": "per_browser_profile",
                "cross_device_sync": False,
                "llm_configured": llm_configured(),
                "llm_provider": os.getenv("MEXO_LLM_PROVIDER", "").lower() or None,
                "llm_model_configured": bool(os.getenv("MEXO_LLM_MODEL")),
                "official_brain_context_configured": brain_context_available(),
                "dual_review_configured": bool(os.getenv("MEXO_REVIEWER_PROVIDER") and os.getenv("MEXO_REVIEWER_MODEL")),
                "web_search_configured": bool(os.getenv("TAVILY_API_KEY")),
                "storage_writable": os.access(ROOT, os.W_OK),
                "uploads_writable": os.access(UPLOADS, os.W_OK),
            })
        elif path == "/api/departments":
            if not self.require_auth(): return
            items = BRAIN.departments()
            self.send_json(200, {"count": len(items), "departments": items})
        elif path == "/api/conversations":
            if not self.require_auth(): return
            try:
                limit = bounded_query_limit(query)
            except ValueError:
                return api_error(self, "bad_request", "قيمة limit غير صالحة.", 400)
            with db() as conn:
                rows = conn.execute("""SELECT c.*,
                    (SELECT count(*) FROM messages m WHERE m.conversation_id=c.id) message_count
                    FROM conversations c WHERE c.owner_id=? ORDER BY updated_at DESC LIMIT ?""",
                    (self.device_id(), limit)).fetchall()
            self.send_json(200, {"count": len(rows), "conversations": [
                {**dict(row), "department": department_map().get(row["last_department"])}
                for row in rows
            ]})
        elif path.startswith("/api/conversations/"):
            if not self.require_auth(): return
            cid = unquote(path.rsplit("/", 1)[-1])
            with db() as conn:
                conv = conn.execute("SELECT * FROM conversations WHERE id=? AND owner_id=?",
                                    (cid, self.device_id())).fetchone()
                if not conv:
                    return api_error(self, "not_found", "المحادثة غير موجودة.", 404)
                msgs = conn.execute("SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at, rowid", (cid,)).fetchall()
            self.send_json(200, {"conversation": {
                **dict(conv), "messages": [
                    {"id": m["id"], "role": m["role"], "text": m["text"],
                     "created_at": m["created_at"], **json.loads(m["payload"])}
                    for m in msgs
                ]
            }})
        elif path.startswith("/uploads/"):
            if not self.require_auth(): return
            name = Path(unquote(path.rsplit("/", 1)[-1])).name
            with db() as conn:
                owned = conn.execute("SELECT 1 FROM uploads WHERE stored_name=? AND owner_id=?",
                                     (name, self.device_id())).fetchone()
            if not owned:
                return api_error(self, "not_found", "الصورة غير موجودة.", 404)
            file = UPLOADS / name
            if not file.is_file():
                return api_error(self, "not_found", "الصورة غير موجودة.", 404)
            raw = file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        elif path == "/api/gallery":
            if not self.require_auth(): return
            try:
                limit = bounded_query_limit(query)
            except ValueError:
                return api_error(self, "bad_request", "قيمة limit غير صالحة.", 400)
            with db() as conn:
                rows = conn.execute("""SELECT id, filename, mime, bytes, stored_name, created_at
                    FROM uploads WHERE owner_id=? ORDER BY created_at DESC LIMIT ?""",
                    (self.device_id(), limit)).fetchall()
            images = [{"id": row["id"], "filename": row["filename"], "mime": row["mime"],
                       "bytes": row["bytes"], "url": "/uploads/" + row["stored_name"],
                       "created_at": row["created_at"]} for row in rows]
            self.send_json(200, {"count": len(images), "images": images})
        else:
            api_error(self, "not_found", "المسار غير موجود.", 404)

    def do_DELETE(self):
        if not self.require_auth(): return
        if not self.path.startswith("/api/conversations/"):
            return api_error(self, "not_found", "المسار غير موجود.", 404)
        cid = unquote(self.path.rsplit("/", 1)[-1])
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM conversations WHERE id=? AND owner_id=?",
                                  (cid, self.device_id())).fetchone()
            if not exists:
                return api_error(self, "not_found", "المحادثة غير موجودة.", 404)
            conn.execute("DELETE FROM messages WHERE conversation_id=?", (cid,))
            conn.execute("DELETE FROM conversations WHERE id=?", (cid,))
        self.send_json(200, {"deleted": True, "conversation_id": cid})

    def do_POST(self):
        if self.path != "/api/device/register" and not self.require_auth(): return
        if self.path == "/api/device/register" and not self.authorized():
            return api_error(self, "unauthorized", "رمز الوصول غير صحيح أو غير مضبوط على الخادم.", 401)
        try:
            data = self.body()
        except Exception:
            return api_error(self, "bad_request", "تعذر قراءة بيانات الطلب.", 400)
        if self.path == "/api/device/register":
            owner_id = self.device_id()
            secret = str(data.get("device_secret", ""))
            if not owner_id or len(secret) != 64 or any(c not in "0123456789abcdef" for c in secret):
                return api_error(self, "bad_device_proof", "بيانات إثبات الجهاز غير صالحة.", 400)
            digest = hashlib.sha256(secret.encode("ascii")).hexdigest()
            with db() as conn:
                row = conn.execute("SELECT secret_hash FROM device_credentials WHERE owner_id=?", (owner_id,)).fetchone()
                if row and not hmac.compare_digest(row["secret_hash"], digest):
                    return api_error(self, "device_already_registered", "معرّف الجهاز مرتبط بإثبات مختلف بالفعل.", 409)
                if not row:
                    conn.execute("INSERT INTO device_credentials (owner_id, secret_hash, created_at) VALUES (?, ?, ?)",
                                 (owner_id, digest, now()))
            self.send_json(200, {"registered": True})
            return
        if self.path == "/api/uploads":
            try:
                raw = base64.b64decode(data["data_base64"], validate=True)
                mime = data.get("mime", "")
                if len(raw) > 8*1024*1024 or not valid_image_bytes(mime, raw):
                    raise ValueError()
            except (KeyError, TypeError, ValueError):
                return api_error(self, "bad_upload", "الصورة غير صالحة أو أكبر من الحد المسموح.", 400)

            ext = mimetypes.guess_extension(mime) or ".img"
            uid = "u_" + uuid.uuid4().hex
            stored_name = uid + ext
            file_path = UPLOADS / stored_name
            created_at = now()
            filename = str(data.get("filename", uid+ext))[:255]
            try:
                file_path.write_bytes(raw)
                with db() as conn:
                    conn.execute("""INSERT INTO uploads
                        (id, owner_id, filename, mime, bytes, stored_name, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (uid, self.device_id(), filename, mime, len(raw), stored_name, created_at))
            except Exception as exc:
                try:
                    file_path.unlink(missing_ok=True)
                except OSError:
                    print("MEXO upload cleanup failed", flush=True)
                print(f"MEXO upload storage failed: {type(exc).__name__}", flush=True)
                return api_error(
                    self, "upload_storage_failed",
                    "تعذر حفظ الصورة على الخادم. حاول مرة أخرى لاحقًا.", 503,
                )

            self.send_json(201, {"upload": {"id": uid, "url": "/uploads/"+stored_name,
                "filename": filename, "mime": mime, "bytes": len(raw), "created_at": created_at}})
            return
        if self.path == "/api/search":
            raw_query = data.get("query", "")
            if not isinstance(raw_query, str):
                return api_error(self, "bad_request", "عبارة البحث لازم تكون نصًا.", 400)
            query = raw_query.strip()
            if not query:
                return api_error(self, "bad_request", "اكتب عبارة البحث.", 400)
            if len(query) > MAX_WEB_SEARCH_QUERY_CHARS:
                return api_error(self, "bad_request", "عبارة البحث أطول من الحد المسموح (4000 حرف).", 400)
            try:
                self.send_json(200, {"query": query, "results": search_web(query)})
            except ProviderError:
                api_error(self, "provider_unavailable",
                          "خدمة البحث غير متاحة حاليًا. حاول مرة أخرى لاحقًا.", 503)
            return
        if self.path != "/api/chat":
            return api_error(self, "not_found", "المسار غير موجود.", 404)
        raw_regenerate = data.get("regenerate", False)
        if not isinstance(raw_regenerate, bool):
            return api_error(self, "bad_request", "حقل regenerate لازم يكون قيمة منطقية.", 400)
        regenerate = raw_regenerate
        raw_message = data.get("message", "")
        if not isinstance(raw_message, str):
            return api_error(self, "bad_request", "حقل message لازم يكون نصًا.", 400)
        message = raw_message.strip()
        if not regenerate and not message:
            return api_error(self, "empty_message", "الرسالة فارغة.", 400)
        if len(message) > 4000:
            return api_error(self, "message_too_long", "الرسالة أطول من الحد المسموح.", 400)
        locale = data.get("locale", "ar")
        if not isinstance(locale, str) or locale not in {"ar", "en"}:
            return api_error(self, "bad_request", "قيمة locale لازم تكون ar أو en.", 400)
        transcript_provider = data.get("transcript_provider")
        if transcript_provider is not None and (
            not isinstance(transcript_provider, str)
            or transcript_provider not in {"browser", "server"}
        ):
            return api_error(self, "bad_request", "قيمة transcript_provider غير صالحة.", 400)
        raw_conversation_id = data.get("conversation_id")
        if raw_conversation_id is not None and (
            not isinstance(raw_conversation_id, str) or not raw_conversation_id.strip()
        ):
            return api_error(self, "bad_request", "قيمة conversation_id غير صالحة.", 400)
        requested_department = data.get("department")
        allowed_departments = department_map()
        if requested_department is not None:
            if not isinstance(requested_department, str):
                return api_error(self, "bad_request", "قيمة department لازم تكون نصًا أو null.", 400)
            requested_department = requested_department.strip()
            if requested_department not in allowed_departments:
                return api_error(self, "bad_department",
                    "القسم المختار غير موجود. اختَر قسمًا من قائمة العقل المركزي.", 400)
        raw_upload_ids = data.get("attachments", [])
        if not regenerate:
            if not isinstance(raw_upload_ids, list) or len(raw_upload_ids) > 4:
                return api_error(self, "bad_attachments", "قائمة المرفقات غير صالحة.", 400)
            for item in raw_upload_ids:
                if (
                    not isinstance(item, dict)
                    or not isinstance(item.get("upload_id"), str)
                    or not item["upload_id"].strip()
                ):
                    return api_error(self, "bad_attachments", "بيانات أحد المرفقات غير صالحة.", 400)
        # Validate the request shape before checking provider configuration:
        # malformed requests are 400 even when no model provider is configured.
        # A valid chat request still requires a configured model to proceed.
        if not llm_configured():
            return api_error(
                self, "llm_not_configured",
                "خدمة توليد الإجابات غير مفعّلة على الخادم. يلزم ضبط مزود النموذج ومفتاحه كأسرار على الاستضافة.",
                503,
            )
        cid = raw_conversation_id or "c_" + uuid.uuid4().hex
        created = now()
        owner_id = self.device_id()
        previous_reply_id = None
        is_new_conversation = False
        conversation_history = []
        with db() as conn:
            conv = conn.execute("SELECT * FROM conversations WHERE id=? AND owner_id=?",
                                (cid, owner_id)).fetchone()
            if regenerate and not conv:
                return api_error(self, "not_found", "المحادثة غير موجودة على هذا الجهاز.", 404)
            if not conv:
                existing = conn.execute("SELECT 1 FROM conversations WHERE id=?", (cid,)).fetchone()
                if existing:
                    return api_error(self, "not_found", "المحادثة غير موجودة على هذا الجهاز.", 404)
                is_new_conversation = True
            count = conn.execute("SELECT count(*) FROM messages WHERE conversation_id=?", (cid,)).fetchone()[0]
            if count >= 400 and not regenerate:
                return api_error(self, "conversation_full", "المحادثة وصلت للحد الأقصى.", 409)
            if regenerate:
                last_user = conn.execute("""SELECT * FROM messages
                    WHERE conversation_id=? AND role='user' ORDER BY created_at DESC, rowid DESC LIMIT 1""",
                    (cid,)).fetchone()
                if not last_user:
                    return api_error(self, "regenerate_unavailable", "مفيش رسالة مستخدم لإعادة توليد ردها.", 409)
                message = last_user["text"]
                user_id = last_user["id"]
                created = last_user["created_at"]
                history_rows = conn.execute("""
                    SELECT role, text FROM messages
                    WHERE conversation_id=? AND rowid < (SELECT rowid FROM messages WHERE id=?)
                    ORDER BY rowid DESC LIMIT 12
                """, (cid, last_user["id"])).fetchall()
                conversation_history = [
                    {"role": row["role"], "content": row["text"][:2000]}
                    for row in reversed(history_rows)
                ]
                user_payload = json.loads(last_user["payload"] or "{}")
                attachments = user_payload.get("attachments", [])
                if requested_department is None and user_payload.get("department"):
                    requested_department = user_payload["department"]
                    if requested_department not in allowed_departments:
                        return api_error(self, "bad_department",
                            "القسم المحفوظ في الرسالة غير موجود في العقل.", 400)
                latest = conn.execute("""SELECT id FROM messages WHERE conversation_id=? AND role='brain'
                    ORDER BY created_at DESC, rowid DESC LIMIT 1""", (cid,)).fetchone()
                if latest:
                    previous_reply_id = latest["id"]
            else:
                history_rows = conn.execute("""
                    SELECT role, text FROM messages
                    WHERE conversation_id=? ORDER BY rowid DESC LIMIT 12
                """, (cid,)).fetchall()
                conversation_history = [
                    {"role": row["role"], "content": row["text"][:2000]}
                    for row in reversed(history_rows)
                ]
                attachments = []
                for item in raw_upload_ids:
                    upload_id = item["upload_id"]
                    row = conn.execute("""SELECT id, filename, mime, bytes, stored_name, created_at
                        FROM uploads WHERE id=? AND owner_id=?""", (upload_id, owner_id)).fetchone()
                    if not row:
                        return api_error(self, "attachment_not_found", "أحد المرفقات غير موجود أو لا يخص هذا الجهاز.", 404)
                    attachments.append({"id": row["id"], "filename": row["filename"], "mime": row["mime"],
                                        "bytes": row["bytes"], "url": "/uploads/" + row["stored_name"]})
                user_id = "m_" + uuid.uuid4().hex

        try:
            task = BRAIN.handle(message, project="mexo-" + owner_id, actor="mexo.web")
            route = task.get("route", {})
            manual_override_applied = bool(
                requested_department and task.get("status") != "refused"
            )
            if manual_override_applied:
                # A manual selector is an explicit user override, not a CentralBrain
                # classification result. Preserve the original ranking and record
                # the override separately so the UI and audit remain truthful.
                original_primary = route.get("primary")
                route["primary"] = requested_department
                route["kind"] = "single"
                route["rationale"] = (
                    f"اختار المستخدم {allowed_departments[requested_department]['name_ar']} يدويًا؛ "
                    f"ترشيح العقل الأصلي كان {allowed_departments.get(original_primary, {}).get('name_ar', original_primary or 'غير محدد')}."
                )
                route["steps"] = [{
                    "department": requested_department,
                    "request": message,
                    "score": 0,
                    "depends_on": None,
                    "why": ["user_selected_department"],
                }]
                task["status"] = "routed"
                task["departments_invoked"] = []
                task["departments_not_invoked"] = list(allowed_departments)
                BRAIN.audit.write(
                    "mexo.web", "user_department_override", "ok",
                    task_id=task["task_id"], selected=requested_department,
                    classifier_primary=original_primary,
                )
                task.setdefault("execution_log", []).append({
                    "ts": now(), "stage": "user_department_override",
                    "detail": f"user selected {requested_department}; classifier suggested {original_primary}",
                })
                task["delivery"] = {
                    "summary_ar": f"تم توجيه الطلب يدويًا إلى {allowed_departments[requested_department]['name_ar']}.",
                    "executed": False, "note": "routing_only_user_selected",
                }
                task_path = task.get("task_file")
                if task_path:
                    Path(task_path).write_text(
                        json.dumps(task, ensure_ascii=False, indent=2) + "\\n",
                        encoding="utf-8",
                    )
            primary_key = route.get("primary") or ""
            dept = department_map().get(primary_key)
            classification = route.get("classification", {})
            ranked = [{"department": department_map().get(x["department"], {"key":x["department"],"name_ar":x["department"],"name_en":x["department"],"mandate":""}), "score":x["score"]}
                      for x in classification.get("ranked", [])]
            evidence = [{"term":e.get("term",""),"weight":e.get("weight",0),"snippet":e.get("snippet","")}
                        for e in classification.get("evidence", [])]
            if manual_override_applied:
                evidence = [{"term": "اختيار المستخدم", "weight": 99.0,
                             "snippet": allowed_departments[requested_department]["name_ar"]}] + evidence
            research_sources = []
            research_status = "not_applicable"
            routed_departments = {primary_key}
            routed_departments.update(
                str(step.get("department")) for step in route.get("steps", [])
                if isinstance(step, dict) and step.get("department")
            )
            routed_departments.update(
                str(item.get("department")) for item in route.get("consultations", [])
                if isinstance(item, dict) and item.get("department")
            )
            # Explicit web-research requests must trigger a real search regardless
            # of which university CentralBrain routes to. Do not silently imply
            # that an internet lookup happened when the search provider is absent.
            should_search = is_web_search_request(message) or "research_development" in routed_departments
            if should_search and len(message) > MAX_WEB_SEARCH_QUERY_CHARS:
                return api_error(
                    self, "bad_request",
                    "طلب البحث أطول من الحد المسموح (4000 حرف).", 400,
                )
            if should_search:
                try:
                    research_sources = search_web(message, limit=5)
                    research_status = "completed" if research_sources else "no_results"
                except ProviderError:
                    research_status = "unavailable"
                    research_sources = []
            research_payload = {
                "status": research_status,
                "requested": bool(should_search),
                "sources": research_sources,
                "note": (
                    "Search results are evidence leads, not independently verified page contents."
                    if research_status == "completed" else
                    "A web search was requested but no live search evidence was retrieved."
                    if should_search else
                    "No web search was requested for this turn."
                )
            }
            if should_search and research_status == "unavailable":
                return api_error(
                    self, "web_search_unavailable",
                    "طلبت البحث على الإنترنت، لكن خدمة البحث غير مفعّلة أو غير متاحة حاليًا. لم أقدّم الإجابة على أنها بحث مباشر.",
                    503,
                )
            university_results = []
            dual_reviewed = False
            if llm_configured():
                if task.get("status") == "refused":
                    text = task.get("delivery", {}).get(
                        "summary_ar", "العقل المركزي لم يجد دليلًا كافيًا لتوجيه الطلب."
                    )
                    stage = "routing_refused"
                else:
                    university_results = run_university_agents(
                        request=message,
                        route=route,
                        selected_department=requested_department,
                        conversation_history=conversation_history,
                        department_specs=BRAIN.departments(),
                        official_context=build_brain_context(message),
                        research=research_payload,
                        attachments=attachments,
                        complete=dual_complete,
                    )
                    for result in university_results:
                        BRAIN.audit.write(
                            "mexo.web", "university_agent_analysis", "ok",
                            task_id=task["task_id"],
                            university=result["key"],
                            departments=result["departments"],
                            executed=False,
                        )
                        task.setdefault("execution_log", []).append({
                            "ts": now(),
                            "stage": "university_agent_analysis",
                            "detail": result["key"] + " completed specialist analysis; no external tools executed",
                        })
                    if len(university_results) > 1:
                        text, central_reviewed = synthesize_university_results(
                            message, university_results, dual_complete
                        )
                        dual_reviewed = central_reviewed or any(
                            result["dual_reviewed"] for result in university_results
                        )
                    elif len(university_results) == 1:
                        text = university_results[0]["analysis"]
                        dual_reviewed = university_results[0]["dual_reviewed"]
                    else:
                        fallback_system = (
                            "أنت MEXO. لم يجد توجيه العقل المركزي قسمًا تخصصيًا موثوقًا لهذا الطلب. "
                            "اطلب توضيحًا واحدًا ومحددًا أو اشرح سبب عدم كفاية المعلومات. "
                            "لا تخترع توجيهًا ولا تدّع تنفيذ أي عمل."
                        )
                        text, dual_reviewed = dual_complete(
                            fallback_system,
                            json.dumps({
                                "request": message,
                                "route": route,
                                "history": conversation_history,
                            }, ensure_ascii=False),
                        )
                    stage = "specialist_analysis" if university_results else "clarification_required"
                executed = False
            else:
                text = task.get("delivery", {}).get("summary_ar", "تم تحليل الطلب وتوجيهه.")
                stage, executed = "routing_only", False
            reply_id = "m_" + uuid.uuid4().hex
            reply_payload = {
                "brain": {
                    "task_id": task["task_id"], "kind": route.get("kind", "unrouted"),
                    "primary": dept, "selected_by_user": manual_override_applied,
                    "score": classification.get("score", 0),
                    "confidence": 0, "confidence_method": "not_calibrated",
                    "ranked": ranked, "evidence": evidence,
                    "consultations": route.get("consultations", []),
                    "steps": route.get("steps", []),
                    "invoked": task.get("departments_invoked", []),
                    "not_invoked": task.get("departments_not_invoked", []),
                    "rationale": route.get("rationale", ""),
                    "audit": task.get("execution_log", []),
                },
                "executed": executed, "stage": stage, "dual_reviewed": dual_reviewed,
                "attachments": [],
                "research": research_payload,
                "universities": university_results,
                "university_agent_status": (
                    "analysis_completed" if university_results else
                    "not_invoked" if task.get("status") == "refused" else
                    "runtime_unavailable" if not llm_configured() else "clarification_required"
                ),
                "text_by_locale": {"ar": text, "en": text},
            }
            status = "refused" if task.get("status") == "refused" else "routed"
            with db() as conn:
                if is_new_conversation:
                    conn.execute("""INSERT INTO conversations
                        (id,title,created_at,updated_at,last_department,owner_id)
                        VALUES(?,?,?,?,?,?)""", (cid, message[:60], created, now(), primary_key or None, owner_id))
                if not regenerate:
                    conn.execute("INSERT INTO messages VALUES(?,?,?,?,?,?)",
                        (user_id, cid, "user", message, created,
                         json.dumps({"locale": locale, "attachments": attachments,
                                     "department": requested_department}, ensure_ascii=False)))
                if previous_reply_id:
                    conn.execute("DELETE FROM messages WHERE id=?", (previous_reply_id,))
                conn.execute("INSERT INTO messages VALUES(?,?,?,?,?,?)",
                    (reply_id, cid, "brain", text, now(), json.dumps(reply_payload, ensure_ascii=False)))
                conn.execute("UPDATE conversations SET updated_at=?,last_department=? WHERE id=? AND owner_id=?",
                    (now(), primary_key or None, cid, owner_id))
            self.send_json(200, {
                "conversation_id": cid, "conversation_title": message[:60],
                "message": {"id": user_id, "role":"user","text":message,"created_at":created,
                            "locale":locale,"attachments":attachments},
                "reply": {"id":reply_id,"role":"brain","created_at":now(),"status":status,
                          "text":text,"text_by_locale":reply_payload["text_by_locale"],
                          "executed":False,"stage":stage,"attachments":[],
                          "research":reply_payload["research"],
                          "universities":reply_payload["universities"],
                          "university_agent_status":reply_payload["university_agent_status"],
                          "notice_ar":None,"notice_en":None,"brain":reply_payload["brain"]},
                "meta":{"mock":False,"latency_ms":0,"contract_version":"1.0"},
            })
        except ProviderError:
            print("MEXO provider request failed", flush=True)
            api_error(self, "provider_unavailable",
                      "تعذر الحصول على إجابة من مزود النموذج حاليًا. لم تُحفظ رسالة جديدة في المحادثة؛ حاول مرة أخرى.", 503)
        except Exception as exc:
            print(f"MEXO brain request failed: {type(exc).__name__}", flush=True)
            api_error(self, "brain_unavailable",
                      "تعذر على العقل المركزي معالجة الطلب حاليًا. لم تُحفظ رسالة جديدة في المحادثة.", 503)


if __name__ == "__main__":
    with db():
        pass
    ThreadingHTTPServer(("0.0.0.0", int(os.getenv("PORT", "8000"))), Handler).serve_forever()
