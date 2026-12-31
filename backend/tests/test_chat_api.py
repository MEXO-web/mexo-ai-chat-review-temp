"""Integration tests for authenticated chat, uploads, gallery, and regeneration."""
from __future__ import annotations

import base64
import json
import io
import os
import sqlite3
import tempfile
import threading
import unittest
import uuid
import urllib.error
import urllib.request
from unittest.mock import patch

os.environ["MEXO_DATA_DIR"] = tempfile.mkdtemp(prefix="mexo-api-tests-")
os.environ["MEXO_ACCESS_TOKEN"] = "test-access-token"
os.environ["MEXO_ALLOWED_ORIGIN"] = "https://mexo-test.example"

import server  # noqa: E402


class ChatApiIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:" + str(cls.httpd.server_address[1])

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=3)

    def setUp(self):
        with server.db() as conn:
            conn.execute("DELETE FROM messages")
            conn.execute("DELETE FROM conversations")
            conn.execute("DELETE FROM uploads")
            conn.execute("DELETE FROM device_credentials")
        for item in server.UPLOADS.iterdir():
            if item.is_file():
                item.unlink()
        self.device_a = "d_" + "a" * 32
        self.secret_a = "a" * 64
        self.device_b = "d_" + "b" * 32
        self.secret_b = "b" * 64
        self.register(self.device_a, self.secret_a)
        self.register(self.device_b, self.secret_b)

    def request(self, method, path, body=None, device=None, secret=None):
        headers = {"Authorization": "Bearer test-access-token"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if device:
            headers["X-MEXO-Device-ID"] = device
        if secret:
            headers["X-MEXO-Device-Secret"] = secret
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                raw = response.read()
                return response.status, response.headers, raw
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, exc.read()

    def register(self, device, secret):
        status, _, raw = self.request("POST", "/api/device/register",
                                      {"device_secret": secret}, device=device)
        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))

    def test_upload_gallery_ownership_and_regenerate(self):
        png = base64.b64encode(
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
            b"\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
            b"\x1f\x15\xc4\x89\x00\x00\x00\x0bIDATx\x9cc\x00\x02"
            b"\x00\x00\x05\x00\x01\xa5\xf6\x45\x40\x00\x00\x00\x00IEND\xaeB\x60\x82"
        ).decode("ascii")
        status, _, raw = self.request("POST", "/api/uploads",
            {"filename": "tiny.png", "mime": "image/png", "data_base64": png},
            device=self.device_a, secret=self.secret_a)
        self.assertEqual(status, 201, raw.decode("utf-8", "replace"))
        upload = json.loads(raw)["upload"]

        task = {
            "task_id": "T-test",
            "status": "routed",
            "route": {"primary": "programming", "kind": "direct",
                      "classification": {"score": 1, "ranked": [], "evidence": []},
                      "consultations": [], "steps": [], "rationale": "test"},
            "departments_invoked": [], "departments_not_invoked": [], "execution_log": [],
        }
        contexts = []
        answers = iter(["first answer", "second answer", "third answer"])
        def fake_complete(system, user_context):
            contexts.append(json.loads(user_context))
            try:
                return next(answers), False
            except StopIteration:
                raise server.ProviderError("simulated provider failure")

        with patch.object(server, "llm_configured", return_value=True), \
             patch.object(server, "dual_complete", side_effect=fake_complete), \
             patch.object(server.BRAIN, "handle", return_value=task):
            status, _, raw = self.request("POST", "/api/chat", {
                "message": "اختبار رفع صورة وربطها بالمحادثة", "department": "not-a-real-department",
                "attachments": [{"upload_id": upload["id"]}], "locale": "ar"
            }, device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 400, raw.decode("utf-8", "replace"))

            status, _, raw = self.request("POST", "/api/chat", {
                "message": "اختبار رفع صورة وربطها بالمحادثة", "department": "cybersecurity",
                "attachments": [{"upload_id": upload["id"]}], "locale": "ar"
            }, device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            first = json.loads(raw)
            cid = first["conversation_id"]
            self.assertEqual(first["message"]["attachments"][0]["id"], upload["id"])
            self.assertEqual(first["reply"]["brain"]["primary"]["key"], "cybersecurity")
            self.assertTrue(first["reply"]["brain"]["selected_by_user"])
            self.assertEqual(first["reply"]["brain"]["invoked"], [])
            self.assertIn("cybersecurity", first["reply"]["brain"]["not_invoked"])

            status, _, raw = self.request("GET", "/api/conversations",
                                          device=self.device_b, secret=self.secret_b)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            self.assertEqual(json.loads(raw)["count"], 0)
            status, _, raw = self.request("GET", "/api/conversations/" + cid,
                                          device=self.device_b, secret=self.secret_b)
            self.assertEqual(status, 404, raw.decode("utf-8", "replace"))

            status, _, raw = self.request("GET", "/api/gallery?limit=10",
                                          device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            self.assertEqual(json.loads(raw)["images"][0]["id"], upload["id"])

            status, _, raw = self.request("GET", upload["url"],
                                          device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            self.assertTrue(raw.startswith(b"\x89PNG"))

            status, _, raw = self.request("GET", upload["url"],
                                          device=self.device_b, secret=self.secret_b)
            self.assertEqual(status, 404, raw.decode("utf-8", "replace"))

            status, _, raw = self.request("POST", "/api/chat", {
                "conversation_id": cid, "message": "متابعة لنفس المحادثة",
                "department": "cybersecurity", "locale": "ar"
            }, device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            self.assertEqual(
                [item["content"] for item in contexts[1]["conversation_history"]],
                ["اختبار رفع صورة وربطها بالمحادثة", "first answer"],
            )

            status, _, raw = self.request("POST", "/api/chat",
                {"conversation_id": cid, "regenerate": True, "locale": "ar"},
                device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            second = json.loads(raw)
            self.assertNotEqual(first["reply"]["id"], second["reply"]["id"])
            self.assertEqual(second["reply"]["text"], "third answer")
            self.assertEqual(second["reply"]["brain"]["primary"]["key"], "cybersecurity")
            self.assertTrue(second["reply"]["brain"]["selected_by_user"])
            self.assertEqual(contexts[2]["conversation_history"], contexts[1]["conversation_history"])

            status, _, raw = self.request("GET", "/api/conversations/" + cid,
                                          device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            messages = json.loads(raw)["conversation"]["messages"]
            self.assertEqual(sum(m["role"] == "user" for m in messages), 2)
            self.assertEqual(sum(m["role"] == "brain" for m in messages), 2)
            self.assertEqual(messages[0]["attachments"][0]["id"], upload["id"])

            status, _, raw = self.request("POST", "/api/chat",
                {"conversation_id": cid, "regenerate": True, "locale": "ar"},
                device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
            status, _, raw = self.request("GET", "/api/conversations/" + cid,
                                          device=self.device_a, secret=self.secret_a)
            self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
            messages = json.loads(raw)["conversation"]["messages"]
            brain_messages = [m for m in messages if m["role"] == "brain"]
            self.assertEqual(len(brain_messages), 2)
            self.assertEqual(brain_messages[-1]["text"], "third answer")

    def test_upload_database_failure_removes_written_file(self):
        png = base64.b64encode(
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
            b"\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
            b"\x1f\x15\xc4\x89\x00\x00\x00\x0bIDATx\x9cc\x00\x02"
            b"\x00\x00\x05\x00\x01\xa5\xf6\x45\x40\x00\x00\x00\x00IEND\xaeB\x60\x82"
        ).decode("ascii")
        before = {item.name for item in server.UPLOADS.iterdir() if item.is_file()}
        real_connect = sqlite3.connect
        connect_calls = 0

        def fail_upload_insert(*args, **kwargs):
            nonlocal connect_calls
            connect_calls += 1
            if connect_calls == 1:
                return real_connect(*args, **kwargs)
            raise sqlite3.OperationalError("simulated database write failure")

        with patch.object(server.sqlite3, "connect", side_effect=fail_upload_insert):
            status, _, raw = self.request(
                "POST", "/api/uploads",
                {"filename": "tiny.png", "mime": "image/png", "data_base64": png},
                device=self.device_a, secret=self.secret_a,
            )

        self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["error"]["code"], "upload_storage_failed")
        after = {item.name for item in server.UPLOADS.iterdir() if item.is_file()}
        self.assertEqual(after, before)
        with server.db() as conn:
            count = conn.execute("SELECT count(*) FROM uploads").fetchone()[0]
        self.assertEqual(count, 0)

    def test_device_id_without_secret_is_rejected(self):
        status, _, raw = self.request("GET", "/api/conversations",
                                      device=self.device_a)
        self.assertEqual(status, 401, raw.decode("utf-8", "replace"))

    def test_health_reports_three_specialist_universities(self):
        status, _, raw = self.request("GET", "/api/health")
        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
        health = json.loads(raw)
        self.assertTrue(health["university_agent_runtime_connected"])
        self.assertEqual(health["university_agents_available"], 3)
        self.assertEqual(health["university_agent_mode"], "specialist_llm_analysis")
        self.assertFalse(health["university_agent_execution"])
        self.assertFalse(health["department_execution_connected"])

    def test_cross_domain_chat_invokes_all_three_universities(self):
        task = {
            "task_id": "T-three-universities",
            "status": "routed",
            "route": {
                "primary": "game_development",
                "kind": "split",
                "classification": {
                    "score": 9,
                    "ranked": [
                        {"department": "game_development", "score": 4},
                        {"department": "programming", "score": 3},
                        {"department": "cybersecurity", "score": 2},
                    ],
                    "evidence": [],
                },
                "consultations": [],
                "steps": [
                    {"department": "game_development", "request": "تصميم اللعبة"},
                    {"department": "programming", "request": "الخادم الخلفي"},
                    {"department": "cybersecurity", "request": "تأمين الخادم"},
                ],
                "rationale": "cross-domain test",
            },
            "departments_invoked": [],
            "departments_not_invoked": ["game_development", "programming", "cybersecurity"],
            "execution_log": [],
            "delivery": {"summary_ar": "تم التوجيه.", "executed": False},
        }
        seen = []

        def fake_complete(system, user_context):
            context = json.loads(user_context)
            seen.append(context)
            if "specialist_results" in context:
                return "الإجابة الموحدة من الجامعات الثلاث.", False
            return "تحليل متخصص: " + context["university"]["key"], False

        with patch.object(server, "llm_configured", return_value=True), \
             patch.object(server, "dual_complete", side_effect=fake_complete), \
             patch.object(server, "build_brain_context", return_value="قواعد المشروع"), \
             patch.object(server.BRAIN, "handle", return_value=task):
            status, _, raw = self.request("POST", "/api/chat", {
                "message": "صمم لعبة مع خادم آمن", "locale": "ar"
            }, device=self.device_a, secret=self.secret_a)

        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
        reply = json.loads(raw)["reply"]
        self.assertEqual(reply["text"], "الإجابة الموحدة من الجامعات الثلاث.")
        self.assertEqual(reply["university_agent_status"], "analysis_completed")
        self.assertFalse(reply["executed"])
        self.assertEqual(
            {item["key"] for item in reply["universities"]},
            {"game_development", "software_engineering", "cybersecurity"},
        )
        self.assertTrue(all(item["executed"] is False for item in reply["universities"]))
        self.assertEqual(len(seen), 4)  # three specialists plus CentralBrain synthesis

    def test_manual_department_cannot_override_central_brain_refusal(self):
        task = {
            "task_id": "T-manual-cannot-bypass-refusal",
            "status": "refused",
            "route": {
                "primary": "game_development",
                "kind": "refused",
                "classification": {"score": 0, "ranked": [], "evidence": []},
                "consultations": [],
                "steps": [],
                "rationale": "central brain refusal",
            },
            "departments_invoked": [],
            "departments_not_invoked": ["game_development", "programming", "cybersecurity"],
            "execution_log": [],
            "delivery": {"summary_ar": "تم رفض الطلب وفق ضوابط العقل المركزي.", "executed": False},
        }

        with (
            patch.object(server, "llm_configured", return_value=True),
            patch.object(server, "dual_complete") as provider,
            patch.object(server, "run_university_agents") as university_runtime,
            patch.object(server.BRAIN, "handle", return_value=task),
        ):
            status, _, raw = self.request("POST", "/api/chat", {
                "message": "طلب مرفوض للاختبار",
                "department": "cybersecurity",
                "locale": "ar",
            }, device=self.device_a, secret=self.secret_a)

        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
        reply = json.loads(raw)["reply"]
        self.assertEqual(reply["status"], "refused")
        self.assertEqual(reply["stage"], "routing_refused")
        self.assertEqual(reply["text"], "تم رفض الطلب وفق ضوابط العقل المركزي.")
        self.assertFalse(reply["brain"]["selected_by_user"])
        self.assertEqual(reply["universities"], [])
        self.assertEqual(reply["university_agent_status"], "not_invoked")
        provider.assert_not_called()
        university_runtime.assert_not_called()

    def test_provider_failure_does_not_leave_orphan_conversation(self):
        task = {
            "task_id": "T-provider-failure",
            "status": "routed",
            "route": {"primary": "programming", "kind": "single",
                      "classification": {"score": 1, "ranked": [], "evidence": []},
                      "consultations": [], "steps": [], "rationale": "test"},
            "departments_invoked": [], "departments_not_invoked": [], "execution_log": [],
        }
        with patch.object(server, "llm_configured", return_value=True), \
             patch.object(server, "dual_complete", side_effect=server.ProviderError("private provider detail")), \
             patch.object(server.BRAIN, "handle", return_value=task):
            status, _, raw = self.request("POST", "/api/chat", {
                "message": "اختبار فشل مزود النموذج", "locale": "ar"
            }, device=self.device_a, secret=self.secret_a)
        self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
        error = json.loads(raw)["error"]
        self.assertEqual(error["code"], "provider_unavailable")
        self.assertNotIn("private provider detail", raw.decode("utf-8", "replace"))

        status, _, raw = self.request("GET", "/api/conversations",
                                      device=self.device_a, secret=self.secret_a)
        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["count"], 0)

    def test_invalid_list_limits_return_bad_request(self):
        for path in ("/api/conversations?limit=not-a-number", "/api/gallery?limit=not-a-number"):
            with self.subTest(path=path):
                status, _, raw = self.request(
                    "GET", path, device=self.device_a, secret=self.secret_a
                )
                self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
                self.assertEqual(json.loads(raw)["error"]["code"], "bad_request")

    def test_negative_content_length_is_rejected(self):
        handler = object.__new__(server.Handler)
        handler.headers = {"Content-Length": "-1"}
        handler.rfile = io.BytesIO(b"")
        with self.assertRaisesRegex(ValueError, "invalid_content_length"):
            handler.body()

    def test_chat_rejects_invalid_field_types_and_enums(self):
        invalid_payloads = (
            {"message": ["not", "text"]},
            {"message": "hello", "locale": "fr"},
            {"message": "hello", "transcript_provider": "unknown"},
            {"message": "hello", "transcript_provider": ["browser"]},
            {"message": "hello", "conversation_id": 123},
            {"message": "hello", "department": ["cybersecurity"]},
            {"message": "hello", "regenerate": "true"},
        )
        # Keep provider configuration disabled to prove malformed payloads are
        # rejected before the 503 provider-configuration gate.
        with patch.object(server, "llm_configured", return_value=False):
            for payload in invalid_payloads:
                with self.subTest(payload=payload):
                    status, _, raw = self.request(
                        "POST", "/api/chat", payload,
                        device=self.device_a, secret=self.secret_a,
                    )
                    self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
                    self.assertEqual(json.loads(raw)["error"]["code"], "bad_request")

            status, _, raw = self.request(
                "POST", "/api/chat", {"message": "valid request"},
                device=self.device_a, secret=self.secret_a,
            )
            self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
            self.assertEqual(json.loads(raw)["error"]["code"], "llm_not_configured")

    def test_chat_rejects_malformed_attachment_shapes_before_provider_gate(self):
        invalid_payloads = (
            {"message": "hello", "attachments": "not-a-list"},
            {"message": "hello", "attachments": [None]},
            {"message": "hello", "attachments": [{}]},
            {"message": "hello", "attachments": [{"upload_id": 123}]},
            {"message": "hello", "attachments": [{"upload_id": "   "}]},
            {"message": "hello", "attachments": [{"upload_id": "u1"}] * 5},
        )
        with patch.object(server, "llm_configured", return_value=False):
            for payload in invalid_payloads:
                with self.subTest(payload=payload):
                    status, _, raw = self.request(
                        "POST", "/api/chat", payload,
                        device=self.device_a, secret=self.secret_a,
                    )
                    self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
                    self.assertEqual(json.loads(raw)["error"]["code"], "bad_attachments")

            status, _, raw = self.request(
                "POST", "/api/chat", {"message": "valid request", "attachments": []},
                device=self.device_a, secret=self.secret_a,
            )
            self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
            self.assertEqual(json.loads(raw)["error"]["code"], "llm_not_configured")

    def test_search_rejects_non_string_query_and_hides_provider_details(self):
        status, _, raw = self.request(
            "POST", "/api/search", {"query": ["not", "text"]},
            device=self.device_a, secret=self.secret_a,
        )
        self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["error"]["code"], "bad_request")

        with patch.object(server, "search_web", side_effect=server.ProviderError("private upstream detail")):
            status, _, raw = self.request(
                "POST", "/api/search", {"query": "documented search"},
                device=self.device_a, secret=self.secret_a,
            )
        self.assertEqual(status, 503, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["error"]["code"], "provider_unavailable")
        self.assertNotIn("private upstream detail", raw.decode("utf-8", "replace"))

    def test_search_query_over_limit_returns_bad_request(self):
        with patch.object(server, "search_web") as search:
            status, _, raw = self.request(
                "POST", "/api/search", {"query": "x" * 4001},
                device=self.device_a, secret=self.secret_a,
            )
        self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["error"]["code"], "bad_request")
        search.assert_not_called()

    def test_non_object_json_body_returns_bad_request(self):
        status, _, raw = self.request("POST", "/api/search", ["not", "an", "object"],
                                      device=self.device_a, secret=self.secret_a)
        self.assertEqual(status, 400, raw.decode("utf-8", "replace"))
        self.assertEqual(json.loads(raw)["error"]["code"], "bad_request")

    def test_db_context_commits_and_closes_connection(self):
        connection = None
        with server.db() as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS db_context_probe (value TEXT)")
            conn.execute("INSERT INTO db_context_probe (value) VALUES (?)", ("committed",))
            connection = conn

        with self.assertRaises(sqlite3.ProgrammingError):
            connection.execute("SELECT 1")

        with server.db() as conn:
            row = conn.execute("SELECT value FROM db_context_probe").fetchone()
        self.assertEqual(row["value"], "committed")

    def test_db_context_rolls_back_and_closes_on_exception(self):
        value = "rolled-back-" + uuid.uuid4().hex
        connection = None
        with self.assertRaisesRegex(RuntimeError, "force rollback"):
            with server.db() as conn:
                connection = conn
                conn.execute("INSERT INTO db_context_probe (value) VALUES (?)", (value,))
                raise RuntimeError("force rollback")

        with self.assertRaises(sqlite3.ProgrammingError):
            connection.execute("SELECT 1")

        with server.db() as conn:
            row = conn.execute("SELECT value FROM db_context_probe WHERE value=?", (value,)).fetchone()
        self.assertIsNone(row)


    def test_manual_department_selection_runs_only_owning_university(self):
        task = {
            "task_id": "T-manual-university",
            "status": "routed",
            "route": {
                "primary": "game_development",
                "kind": "single",
                "classification": {"score": 2, "ranked": [], "evidence": []},
                "consultations": [],
                "steps": [{"department": "game_development", "request": "initial route"}],
                "rationale": "classifier route before manual override",
            },
            "departments_invoked": [],
            "departments_not_invoked": [],
            "execution_log": [],
            "delivery": {"summary_ar": "تم التوجيه.", "executed": False},
        }
        calls = []

        def fake_complete(system, user_context):
            context = json.loads(user_context)
            calls.append((system, context))
            return "تحليل متخصص للأمن السيبراني.", False

        with patch.object(server, "llm_configured", return_value=True), \
             patch.object(server, "dual_complete", side_effect=fake_complete), \
             patch.object(server, "build_brain_context", return_value="قواعد المشروع"), \
             patch.object(server.BRAIN, "handle", return_value=task):
            status, _, raw = self.request("POST", "/api/chat", {
                "message": "راجع أمان الخادم الخاص بمشروعي",
                "department": "cybersecurity",
                "locale": "ar",
            }, device=self.device_a, secret=self.secret_a)

        self.assertEqual(status, 200, raw.decode("utf-8", "replace"))
        reply = json.loads(raw)["reply"]
        self.assertEqual(reply["text"], "تحليل متخصص للأمن السيبراني.")
        self.assertEqual(reply["university_agent_status"], "analysis_completed")
        self.assertFalse(reply["executed"])
        self.assertEqual(len(reply["universities"]), 1)
        self.assertEqual(reply["universities"][0]["key"], "cybersecurity")
        self.assertFalse(reply["universities"][0]["executed"])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1]["university"]["key"], "cybersecurity")


if __name__ == "__main__":
    unittest.main()
