
/* ===========================================================================
   Browser mock backend — the same contract as docs/API-CONTRACT.md, no server.
   Replaces window.fetch so the interface runs on any static host unchanged.
   =========================================================================== */
(function () {
  "use strict";
  // Demo routing is opt-in only. Never replace real fetch() during normal use.
  if (!window.MEXO_ENABLE_MOCK && new URLSearchParams(window.location.search).get("demo") !== "1") return;
  var DEPTS = __DEPTS__;
  var BY = {}; DEPTS.forEach(function (d) { BY[d.key] = d; });
  var ORDER = DEPTS.map(function (d) { return d.key; });

  function norm(s) {
    return String(s || "").normalize("NFKC")
      .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u06D6-\u06ED]/g, "")
      .replace(/\u0640/g, "")
      .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
      .replace(/\u0649/g, "\u064A").replace(/\u0626/g, "\u064A")
      .replace(/\u0624/g, "\u0648").replace(/\u0629/g, "\u0647")
      .toLowerCase().trim();
  }
  function nowISO() { return new Date().toISOString(); }
  function uid(p) { return p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function ref(d) { return { key: d.key, name_ar: d.name_ar, name_en: d.name_en, mandate: d.mandate }; }

  function scoreText(text) {
    var t = norm(text);
    var rows = DEPTS.map(function (d) {
      var total = 0, hits = [];
      Object.keys(d.keywords).forEach(function (term) {
        var probe = norm(term);
        if (!probe) return;
        var found;
        if (/^[a-z0-9 _-]+$/.test(probe)) {
          found = new RegExp("(?<![a-z0-9])" + probe.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![a-z0-9])").test(t);
        } else { found = t.indexOf(probe) !== -1; }
        if (found) { total += Number(d.keywords[term]); hits.push({ term: term, weight: Number(d.keywords[term]) }); }
      });
      hits.sort(function (a, b) { return b.weight - a.weight; });
      return { department: d, score: Math.round(total * 1000) / 1000, hits: hits };
    });
    rows.sort(function (a, b) { return b.score - a.score || a.department.key.localeCompare(b.department.key); });
    return rows;
  }
  function confidenceFrom(primary, runnerUp) {
    if (primary <= 0) return 0;
    var margin = (primary - runnerUp) / primary;
    var saturation = Math.min(1, primary / 5);
    return Math.round(Math.max(0, Math.min(1, margin * (0.45 + 0.55 * saturation))) * 1000) / 1000;
  }
  function decide(text, forced) {
    var taskId = uid("T"), rows = scoreText(text), top = rows[0];
    var audit = [{ ts: nowISO(), actor: "browser.mock", action: "request_received", outcome: "ok" }];
    if (forced && BY[forced]) {
      var dept = BY[forced];
      audit.push({ ts: nowISO(), actor: "browser.mock", action: "manual_department", outcome: "ok" });
      return {
        task_id: taskId, kind: "single", primary: ref(dept),
        score: top.department.key === forced ? top.score : 0,
        confidence: 1, confidence_method: "user_selected",
        ranked: [{ department: ref(dept), score: Math.max(1, top.department.key === forced ? top.score : 0) }].concat(
          rows.filter(function (r) { return r.department.key !== forced; }).map(function (r) { return { department: ref(r.department), score: r.score }; })),
        evidence: [{ term: "اختيار المستخدم", weight: 99 }].concat(top.department.key === forced ? top.hits.slice(0, 4) : []),
        invoked: [forced], not_invoked: ORDER.filter(function (k) { return k !== forced; }),
        rationale: "المستخدم اختار " + dept.name_ar + " من قائمة المهندسين، فالقرار اتحسم باختياره مش بالتصنيف.",
        audit: audit, status: "routed",
        text: "الطلب موجّه إلى " + dept.name_ar + " باختيارك انت. التنفيذ داخل الأقسام لسه مش مبني، فالمهمة محفوظة كقرار توجيه.",
        text_by_locale: {
          ar: "الطلب موجّه إلى " + dept.name_ar + " باختيارك انت. التنفيذ داخل الأقسام لسه مش مبني، فالمهمة محفوظة كقرار توجيه.",
          en: "Routed to " + dept.name_en + " because you chose it. Department execution is not built yet, so this is a routing decision only."
        }
      };
    }
    if (!String(text).trim() || top.score < 1) {
      audit.push({ ts: nowISO(), actor: "browser.mock", action: "routing_refused", outcome: "refused" });
      return {
        task_id: taskId, kind: "unrouted", primary: null, score: 0, confidence: 0, confidence_method: "margin_v1",
        ranked: rows.map(function (r) { return { department: ref(r.department), score: r.score }; }),
        evidence: [], invoked: [], not_invoked: ORDER,
        rationale: "لا يوجد دليل كافٍ في الطلب يحدد قسم مسؤول؛ مش هيتم تخمين قسم.",
        audit: audit, status: "refused",
        text: "مفيش دليل كافٍ في الطلب يحدد القسم المسؤول. العقل بيرفض يخمّن، وبيسجّل الرفض في الـaudit.",
        text_by_locale: {
          ar: "مفيش دليل كافٍ في الطلب يحدد القسم المسؤول. العقل بيرفض يخمّن، وبيسجّل الرفض في الـaudit.",
          en: "There is not enough evidence to name a responsible department. The brain refuses to guess and records the refusal."
        }
      };
    }
    audit.push({ ts: nowISO(), actor: "browser.mock", action: "classification", outcome: "ok" });
    audit.push({ ts: nowISO(), actor: "browser.mock", action: "route_decision", outcome: "ok" });
    var ar = "الطلب موجّه إلى " + top.department.name_ar + ". التنفيذ داخل الأقسام لسه مش مبني، فالمهمة محفوظة كقرار توجيه.";
    var en = "Request routed to " + top.department.name_en + ". Department execution is not built yet, so this is a routing decision only.";
    return {
      task_id: taskId, kind: "single", primary: ref(top.department), score: top.score,
      confidence: confidenceFrom(top.score, rows[1] ? rows[1].score : 0), confidence_method: "margin_v1",
      ranked: rows.map(function (r) { return { department: ref(r.department), score: r.score }; }),
      evidence: top.hits.slice(0, 6),
      invoked: [top.department.key], not_invoked: ORDER.filter(function (k) { return k !== top.department.key; }),
      rationale: "القسم المسؤول: " + top.department.name_ar + " بدليل " + top.hits.slice(0, 4).map(function (h) { return h.term + "(" + h.weight + ")"; }).join("، ") + ". لا توجد مهمة ثانية ولا استشارة مطلوبة.",
      audit: audit, status: "routed", text: ar, text_by_locale: { ar: ar, en: en }
    };
  }

  /* ---- store ---- */
  var KEY = "mexo.chat.v1";
  var memory = { conversations: [], uploads: {} };
  function read() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* storage blocked: stay in memory */ }
    return memory;
  }
  function write(db) {
    memory = db;
    try { window.localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* ignore */ }
  }
  function list(limit) {
    return (read().conversations || [])
      .slice()
      .sort(function (a, b) { return String(b.updated_at).localeCompare(String(a.updated_at)); })
      .slice(0, limit)
      .map(function (c) {
        return {
          id: c.id, title: c.title, created_at: c.created_at, updated_at: c.updated_at,
          message_count: (c.messages || []).length,
          last_department: c.last_department || null,
          department: c.last_department ? ref(BY[c.last_department]) : null
        };
      });
  }
  function gallery(limit) {
    var out = [];
    (read().conversations || []).forEach(function (c) {
      (c.messages || []).forEach(function (m) {
        if (m.role !== "user") return;
        (m.attachments || []).forEach(function (a) {
          out.push({ id: a.id, url: a.url, filename: a.filename, bytes: a.bytes, created_at: m.created_at,
                     conversation_id: c.id, conversation_title: c.title, message_id: m.id,
                     department: c.last_department ? ref(BY[c.last_department]) : null });
        });
      });
    });
    out.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
    return out.slice(0, limit);
  }

  function reply(payload, status) {
    var body = JSON.stringify(payload);
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      text: function () { return Promise.resolve(body); },
      json: function () { return Promise.resolve(payload); }
    });
  }
  function fail(status, code, ar, en) {
    return reply({ error: { code: code, message_ar: ar, message_en: en, details: {} } }, status);
  }

  window.fetch = function (input, opts) {
    var url = String(input && input.url ? input.url : input);
    var path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    var method = (opts && opts.method) || "GET";
    var body = {};
    try { body = opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) { body = {}; }

    if (path === "/api/health") {
      return reply({ status: "ok", backend: "mock", contract_version: "1.0", departments: DEPTS.length, time: nowISO() }, 200);
    }
    if (path === "/api/departments") {
      return reply({ count: DEPTS.length, departments: DEPTS.map(ref) }, 200);
    }
    if (path === "/api/conversations" && method === "GET") {
      var q = /limit=(\d+)/.exec(url);
      var items = list(q ? Number(q[1]) : 60);
      return reply({ count: items.length, conversations: items }, 200);
    }
    if (path === "/api/gallery") {
      var g = gallery(60);
      return reply({ count: g.length, images: g }, 200);
    }
    if (path.indexOf("/api/conversations/") === 0) {
      var id = path.split("/").pop();
      var db = read();
      var conv = (db.conversations || []).filter(function (c) { return c.id === id; })[0];
      if (!conv) return fail(404, "not_found", "المحادثة مش موجودة.", "Conversation not found.");
      if (method === "DELETE") {
        db.conversations = db.conversations.filter(function (c) { return c.id !== id; });
        write(db);
        return reply({ deleted: true, conversation_id: id }, 200);
      }
      return reply({ conversation: conv }, 200);
    }
    if (path === "/api/uploads") {
      if (!body.data_base64) return fail(400, "bad_request", "مفيش بيانات للصورة.", "Missing data.");
      var up = { id: uid("u"), url: "data:" + (body.mime || "image/png") + ";base64," + body.data_base64,
                 filename: body.filename || "image.png", bytes: Math.round(body.data_base64.length * 0.75), created_at: nowISO() };
      var db2 = read(); db2.uploads = db2.uploads || {}; db2.uploads[up.id] = up; write(db2);
      return reply({ upload: up }, 201);
    }
    if (path === "/api/chat" && method === "POST") {
      var db3 = read();
      var regen = !!body.regenerate;
      var convId = body.conversation_id;
      var target = null;
      if (convId) {
        target = (db3.conversations || []).filter(function (c) { return c.id === convId; })[0];
        if (!target) return fail(404, "not_found", "المحادثة مش موجودة.", "Conversation not found.");
      }
      var text = body.message;
      var attachments = [];
      var lastUser = null;
      if (regen) {
        if (!target) return fail(404, "not_found", "المحادثة مش موجودة.", "Conversation not found.");
        lastUser = target.messages.slice().reverse().filter(function (m) { return m.role === "user"; })[0];
        if (!lastUser) return fail(409, "nothing_to_regenerate", "مفيش رسالة تتولد تاني.", "Nothing to regenerate.");
        text = lastUser.text; attachments = lastUser.attachments || [];
        if (target.messages.length && target.messages[target.messages.length - 1].role === "brain") target.messages.pop();
      } else {
        if (!text || !String(text).trim()) return fail(400, "empty_message", "الرسالة فاضية.", "message must be a non-empty string.");
        if (String(text).length > 4000) return fail(400, "message_too_long", "الرسالة طويلة.", "message too long.");
        (body.attachments || []).forEach(function (a) {
          var rec = (db3.uploads || {})[a.upload_id];
          if (rec) attachments.push({ id: rec.id, url: rec.url, filename: rec.filename, bytes: rec.bytes });
        });
        if (!target) {
          target = { id: uid("c"), title: String(text).slice(0, 48), created_at: nowISO(), updated_at: nowISO(), last_department: null, messages: [] };
          db3.conversations = db3.conversations || [];
          db3.conversations.unshift(target);
        }
      }
      var decision = decide(text, body.department || null);
      var userMsg = lastUser;
      if (!regen) {
        userMsg = { id: uid("m"), role: "user", text: String(text).trim(), created_at: nowISO(), locale: body.locale || "ar", attachments: attachments };
        target.messages.push(userMsg);
      }
      var replyMsg = {
        id: uid("m"), role: "brain", created_at: nowISO(),
        status: decision.status, text: decision.text, text_by_locale: decision.text_by_locale,
        executed: false, stage: "routing_only", attachments: attachments,
        notice_ar: "بيانات تجريبية: منطق التوجيه هنا مبسّط وشغال جوه المتصفح. العقل الحقيقي لسه مش متوصل.",
        notice_en: "Demo data: the routing logic here is simplified and runs in the browser. The real brain is not connected yet.",
        brain: decision
      };
      delete decision.status; delete decision.text; delete decision.text_by_locale;
      target.messages.push(replyMsg);
      target.updated_at = nowISO();
      target.last_department = decision.primary ? decision.primary.key : null;
      if (!target.title) target.title = String(text).slice(0, 48);
      write(db3);
      return reply({ conversation_id: target.id, conversation_title: target.title, message: userMsg, reply: replyMsg,
                     meta: { mock: true, latency_ms: 0, contract_version: "1.0" } }, 200);
    }
    return fail(404, "not_found", "المسار مش موجود.", "Route not found.");
  };

  /* ?demo=1 → send one real message through the mock so the page can be verified end to end */
  window.addEventListener("load", function () {
    if (!/[?&]demo=1/.test(location.search)) return;
    window.setTimeout(function () {
      var chip = document.querySelector(".chip-suggest");
      var send = document.getElementById("sendBtn");
      if (chip) chip.click();
      window.setTimeout(function () { if (send) send.click(); }, 250);
    }, 700);
  });
})();

