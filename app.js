/* ==========================================================================
   MEXO AI Chat — interface logic
   Talks to the backend only through docs/API-CONTRACT.md. No brain code here.
   ========================================================================== */
(() => {
  "use strict";

  // Set window.MEXO_API_BASE (e.g. "https://api.example.com") when the backend is not
  // served from the same origin as this page. Empty string = same origin.
  const BASE = (typeof window.MEXO_API_BASE === "string" ? window.MEXO_API_BASE : "").replace(/\/$/, "");

  const API = {
    health: "/api/health",
    departments: "/api/departments",
    conversations: "/api/conversations",
    gallery: "/api/gallery",
    uploads: "/api/uploads",
    chat: "/api/chat",
  };

  const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

  // Each browser profile gets a persistent private workspace identifier.
  // This is intentionally not an IP address: several phones may share one public IP.
  function getDeviceId() {
    const key = "mexo.deviceId";
    try {
      let id = localStorage.getItem(key) || "";
      if (!/^d_[0-9a-f]{32}$/.test(id)) {
        id = "d_" + Array.from(crypto.getRandomValues(new Uint8Array(16)))
          .map((byte) => byte.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(key, id);
      }
      return id;
    } catch {
      throw new Error("تعذر إنشاء معرّف خاص لهذا الجهاز. فعّل تخزين الموقع في المتصفح ثم أعد المحاولة.");
    }
  }
  const DEVICE_ID = getDeviceId();
  function getDeviceSecret() {
    const key = "mexo.deviceSecret";
    try {
      let secret = localStorage.getItem(key) || "";
      if (!/^[0-9a-f]{64}$/.test(secret)) {
        secret = Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((byte) => byte.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(key, secret);
      }
      return secret;
    } catch {
      throw new Error("تعذر إنشاء مفتاح الجهاز المحلي. فعّل تخزين الموقع ثم أعد المحاولة.");
    }
  }
  const DEVICE_SECRET = getDeviceSecret();
  let deviceRegistration = null;

  // MEXO ↔ NAWAH: read-only commands are relayed through the trusted studio
  // parent. This deliberately does not expose arbitrary engine functions.
  const NAWAH_PENDING = new Map();
  let nawahRequestNumber = 0;

  function requestNawah(action) {
    return new Promise((resolve, reject) => {
      if (window.parent === window) {
        reject(new Error("افتح صفحة الاستوديو لربط الشات بمحرك NAWAH."));
        return;
      }
      const requestId = `mexo-${Date.now()}-${++nawahRequestNumber}`;
      const timeout = setTimeout(() => {
        NAWAH_PENDING.delete(requestId);
        reject(new Error("المحرك لم يرد. تأكد أن نسخة NAWAH تدعم جسر MEXO."));
      }, 15000);
      NAWAH_PENDING.set(requestId, { resolve, reject, timeout });
      window.parent.postMessage({
        channel: "mexo-nawah-v1", type: "request", requestId, action
      }, location.origin);
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.channel !== "mexo-nawah-v1" || data.type !== "result" ||
        typeof data.requestId !== "string") return;
    const pending = NAWAH_PENDING.get(data.requestId);
    if (!pending) return;
    clearTimeout(pending.timeout);
    NAWAH_PENDING.delete(data.requestId);
    if (data.ok) pending.resolve(data.result);
    else pending.reject(new Error(data.error || "تعذر تنفيذ طلب NAWAH."));
  });

  function nawahActionFromMessage(message) {
    const match = message.trim().toLowerCase().match(/^\/nawah\s+(status|stats|pieces|catalogue)$/);
    return match ? match[1] : null;
  }

  function formatNawahResult(action, result) {
    const labels = {
      status: "حالة محرك NAWAH",
      stats: "إحصائيات المحرك",
      pieces: "القطع الموجودة في المشهد",
      catalogue: "كتالوج القطع المتاح",
    };
    return (labels[action] || "نتيجة NAWAH") + "\n" + JSON.stringify(result, null, 2);
  }

  // ------------------------------------------------------------------ i18n
  const T = {
    ar: {
      "brand.sub": "واجهة العقل المركزي",
      "tab.chats": "الشاتات",
      "tab.images": "الصور",
      "sidebar.new": "محادثة جديدة",
      "sidebar.recent": "الأحدث",
      "sidebar.empty": "مفيش محادثات لسه.",
      "sidebar.note": "العقل بيوجّه دلوقتي. التنفيذ داخل الأقسام لسه مش مبني.",
      "topbar.sub": "العقل المركزي · قرار توجيه فقط",
      "topbar.newChat": "محادثة جديدة",
      "empty.title": "اكتب طلبك، والعقل يقولك مين المسؤول عنه.",
      "empty.body": "اكتب طلبك مباشرة، وهتوصلك الإجابة في المحادثة من غير قوائم تقنية أو تفاصيل تصنيف طويلة.",
      "typing": "العقل بيصنّف الطلب…",
      "composer.placeholder": "اكتب طلبك هنا…",
      "composer.hint": "Enter للإرسال · Shift+Enter لسطر جديد",
      "aria.close": "إغلاق",
      "aria.menu": "القائمة",
      "aria.send": "إرسال",
      "aria.attach": "ارفع صورة",
      "aria.mic": "اتكلم",
      "engineer.label": "المهندس المسؤول",
      "engineer.src": "من العقل",
      "engineer.auto": "تلقائي — العقل يختار",
      "engineer.clear": "إلغاء التحديد",
      "pin.text": "هيرد عليك: {0}",
      "mic.unsupported": "المتصفح ده مش بيدعم تحويل الكلام لنص. جرّب Chrome على أندرويد أو اكتب بدل الكلام.",
      "mic.denied": "الميكروفون مقفول. افتح إذن الميكروفون من إعدادات المتصفح وجرّب تاني.",
      "mic.listening": "بتسمع… اتكلم",
      "mic.nothing": "مسمعتش حاجة. جرّب تاني.",
      "mic.error": "تحويل الكلام فشل: {0}",
      "aria.removeImage": "شيل الصورة",
      "aria.delete": "حذف المحادثة",
      "reply.who": "العقل المركزي",
      "reply.routed": "موجّه",
      "reply.refused": "مرفوض",
      "reply.error": "خطأ",
      "reply.evidence": "الدليل اللي بنى عليه القرار",
      "reply.researchSources": "مصادر البحث الأولية — لم تُراجع صفحاتها مستقلاً",
      "reply.researchUnavailable": "البحث الخارجي غير متاح في هذه الجلسة.",
      "reply.researchNoResults": "البحث اكتمل لكن لم يرجع مصادر لهذه العبارة.",
      "reply.confidence": "الثقة",
      "reply.score": "درجة الدليل",
      "reply.details": "التفاصيل الكاملة",
      "reply.audit": "سجل العمليات (audit)",
      "reply.ranked": "ترتيب الأقسام الاثناشر",
      "reply.taskId": "معرّف المهمة",
      "reply.kind": "نوع القرار",
      "reply.stage": "المرحلة",
      "reply.stageNote": "قرار توجيه فقط — التنفيذ داخل الأقسام لسه مش مبني",
      "reply.copy": "نسخ",
      "reply.copied": "اتنسخ",
      "reply.mock": "بيانات تجريبية",
      "reply.consult": "استشارة من",
      "reply.method": "طريقة الحساب",
      "reply.regenerate": "إعادة التوليد",
      "reply.imageNote": "وصلت الصورة واتسجلت في المحادثة. العقل مش بيقرأ الصور دلوقتي، فالقرار فوق مبني على النص بس.",
      "status.live": "متوصل · عقد v{0}",
      "status.modelMissing": "السيرفر متصل لكن نموذج الإجابة غير مضبوط",
      "status.contextMissing": "ملفات العقل الرسمي غير موجودة على الخادم",
      "status.mock": "باك إند تجريبي · عقد v{0}",
      "status.down": "الباك إند مش رادّ",
      "toast.network": "مش قادر أوصل للسيرفر. اتأكد إنه شغّال وجرّب تاني.",
      "toast.send": "الإرسال فشل: {0}",
      "toast.deleted": "المحادثة اتحذفت",
      "toast.imageOnly": "الصورة اتسجلت. اكتب سطر معاها عشان العقل يوجّه الطلب.",
      "toast.uploadFail": "رفع الصورة فشل: {0}",
      "toast.nawahNoAttachment": "أوامر NAWAH لا تقبل مرفقات. الصورة فضلت جاهزة للإرسال.",
      "toast.uploadInProgress": "استنى لحد ما رفع الصورة يكتمل قبل الإرسال.",
      "toast.attachmentDropped": "والصورة اتلغت — ارفعها تاني لو محتاجها.",
      "toast.tooBig": "الصورة أكبر من 8 ميجا.",
      "toast.notImage": "الملف مش صورة.",
      "pending.ready": "جاهزة للإرسال",
      "pending.uploading": "بترفع…",
      "pending.error": "الرفع فشل",
      "gallery.title": "صور من محادثاتك",
      "gallery.refresh": "تحديث",
      "gallery.empty": "مفيش صور لسه. ارفع صورة من زرار الصورة اللي جنب الشات، وهتلاقيها هنا.",
      "gallery.openChat": "افتح المحادثة",
    },
    en: {
      "brand.sub": "The central brain, in front of you",
      "tab.chats": "Chats",
      "tab.images": "Images",
      "sidebar.new": "New chat",
      "sidebar.recent": "Recent",
      "sidebar.empty": "No conversations yet.",
      "sidebar.note": "The brain routes today. Department execution is not built yet.",
      "topbar.sub": "Central brain · routing decision only",
      "topbar.newChat": "New chat",
      "empty.title": "Ask for something. The brain tells you who owns it.",
      "empty.body": "Send your request and get the answer directly, without long technical routing or confidence panels.",
      "typing": "The brain is classifying your request…",
      "composer.placeholder": "Type your request…",
      "composer.hint": "Enter to send · Shift+Enter for a new line",
      "aria.close": "Close",
      "aria.menu": "Menu",
      "aria.send": "Send",
      "aria.attach": "Attach an image",
      "aria.mic": "Speak",
      "engineer.label": "Responsible engineer",
      "engineer.src": "from the brain",
      "engineer.auto": "Automatic — the brain decides",
      "engineer.clear": "Clear the choice",
      "pin.text": "Answering: {0}",
      "mic.unsupported": "This browser does not support speech-to-text. Try Chrome on Android, or type instead.",
      "mic.denied": "Microphone blocked. Allow the microphone in the browser settings and try again.",
      "mic.listening": "Listening… speak",
      "mic.nothing": "Nothing was heard. Try again.",
      "mic.error": "Speech-to-text failed: {0}",
      "aria.removeImage": "Remove image",
      "aria.delete": "Delete conversation",
      "reply.who": "Central brain",
      "reply.routed": "Routed",
      "reply.refused": "Refused",
      "reply.error": "Error",
      "reply.evidence": "Evidence behind the decision",
      "reply.researchSources": "Initial research sources — pages not independently verified",
      "reply.researchUnavailable": "External search is unavailable in this session.",
      "reply.researchNoResults": "Search completed but returned no sources for this query.",
      "reply.confidence": "Confidence",
      "reply.score": "Evidence score",
      "reply.details": "Full details",
      "reply.audit": "Audit log",
      "reply.ranked": "All twelve departments, ranked",
      "reply.taskId": "Task id",
      "reply.kind": "Decision kind",
      "reply.stage": "Stage",
      "reply.stageNote": "Routing decision only — department execution is not built yet",
      "reply.copy": "Copy",
      "reply.copied": "Copied",
      "reply.mock": "Demo data",
      "reply.consult": "Consultation from",
      "reply.method": "Method",
      "reply.regenerate": "Regenerate",
      "reply.imageNote": "The image was received and stored on the message. The brain does not read images yet, so the decision above is based on the text only.",
      "status.live": "Connected · contract v{0}",
      "status.modelMissing": "Backend connected, but no answer model is configured",
      "status.contextMissing": "Official MEXO brain rules are missing on the server",
      "status.mock": "Demo backend · contract v{0}",
      "status.down": "Backend not responding",
      "toast.network": "Cannot reach the server. Make sure it is running, then retry.",
      "toast.send": "Send failed: {0}",
      "toast.deleted": "Conversation deleted",
      "toast.imageOnly": "Image saved. Add a line of text so the brain can route the request.",
      "toast.uploadFail": "Upload failed: {0}",
      "toast.nawahNoAttachment": "NAWAH commands do not accept attachments. The image is still ready to send.",
      "toast.uploadInProgress": "Wait for the image upload to finish before sending.",
      "toast.attachmentDropped": "The image was dropped — upload it again if you still need it.",
      "toast.tooBig": "Image is larger than 8 MB.",
      "toast.notImage": "That file is not an image.",
      "pending.ready": "Ready to send",
      "pending.uploading": "Uploading…",
      "pending.error": "Upload failed",
      "gallery.title": "Images from your chats",
      "gallery.refresh": "Refresh",
      "gallery.empty": "No images yet. Attach one from the image button next to the composer and it shows up here.",
      "gallery.openChat": "Open the chat",
    },
  };

  const state = {
    lang: "ar",
    tab: "chats",
    conversations: [],
    departments: [],
    department: null,
    listening: false,
    lastInputWasSpeech: false,
    recognition: null,
    conversationId: null,
    messages: [],
    gallery: [],
    pending: null,
    sending: false,
    health: null,
    lightbox: null,
  };
  let conversationOpenRequest = 0;

  const el = (id) => document.getElementById(id);
  const dom = {
    app: el("app"),
    sidebar: el("sidebar"),
    scrim: el("scrim"),
    convList: el("convList"),
    convEmpty: el("convEmpty"),
    gallery: el("gallery"),
    galleryEmpty: el("galleryEmpty"),
    tabChatsCount: el("tabChatsCount"),
    engineerSelect: el("engineerSelect"),
    engineer: document.querySelector(".engineer"),
    pinChip: el("pinChip"),
    pinText: el("pinText"),
    micBtn: el("micBtn"),
    tabImagesCount: el("tabImagesCount"),
    messages: el("messages"),
    empty: el("emptyState"),
    typing: el("typing"),
    chatScroll: el("chatScroll"),
    composer: el("composer"),
    input: el("input"),
    sendBtn: el("sendBtn"),
    fileInput: el("fileInput"),
    pending: el("pending"),
    pendingThumb: el("pendingThumb"),
    pendingName: el("pendingName"),
    pendingState: el("pendingState"),
    chatTitle: el("chatTitle"),
    chatDept: el("chatDept"),
    toast: el("toast"),
    statusPill: el("backendStatus"),
    statusText: el("backendStatusText"),
    lightbox: el("lightbox"),
    lightboxImg: el("lightboxImg"),
    lightboxCaption: el("lightboxCaption"),
  };

  const t = (key, ...args) => {
    const table = T[state.lang] || T.ar;
    let value = table[key] ?? T.ar[key] ?? key;
    args.forEach((arg, i) => { value = value.replace(`{${i}}`, arg); });
    return value;
  };

  const svg = (paths, size = 16) =>
    `<svg viewBox="0 0 24 24" fill="none" width="${size}" height="${size}">${paths}</svg>`;
  const ICON = {
    spark: '<path d="M12 3.2c.5 4.1 2.7 6.3 6.8 6.8-4.1.5-6.3 2.7-6.8 6.8-.5-4.1-2.7-6.3-6.8-6.8 4.1-.5 6.3-2.7 6.8-6.8Z" fill="currentColor"/><path d="M18.5 15.2c.25 2 .1 2.15 2.1 2.4-2 .25-1.85.4-2.1 2.4-.25-2-.4-2.15-2.4-2.4 2-.25 2.15-.4 2.4-2.4Z" fill="currentColor" opacity=".65"/>',
    dept: '<path d="M4 20V9.5L12 4l8 5.5V20" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9.5 20v-5.5h5V20" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    caret: '<path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M15 5.5H6.5A1.5 1.5 0 0 0 5 7v8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    warn: '<path d="M12 8v5m0 3.2v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M10.3 4.3 3.4 16.6A2 2 0 0 0 5.1 19.6h13.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    trash: '<path d="M4.5 7h15M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7M6.5 7l.8 12.1a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    redo: '<path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M19.5 4.5V9h-4.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  };

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const timeOf = (iso) => {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString(state.lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  };
  const shortTime = (iso) => {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString(state.lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  };

  const assetUrl = (url) => (!url ? "" : /^https?:\/\//.test(url) ? url : BASE + url);
  const deptName = (ref) => (state.lang === "ar" ? ref?.name_ar : ref?.name_en) || "";
  const protectedImageUrls = new Set();

  function getAccessToken() {
    let token = sessionStorage.getItem("mexo.accessToken") || "";
    if (!token) {
      token = window.prompt("أدخل رمز الوصول الآمن لخادم MEXO:");
      if (!token) throw new Error("يلزم رمز الوصول للاتصال بالعقل المركزي.");
      sessionStorage.setItem("mexo.accessToken", token);
    }
    return token;
  }

  async function loadProtectedImage(url) {
    const target = new URL(assetUrl(url), window.location.href);
    const apiOrigin = new URL(BASE || window.location.origin, window.location.href).origin;
    if (target.origin !== apiOrigin || !target.pathname.startsWith("/uploads/")) {
      throw new Error("رابط الصورة غير مسموح.");
    }
    const token = getAccessToken();
    await ensureDeviceRegistration(token);
    const response = await fetch(target.href, { headers: {
      "Authorization": "Bearer " + token,
      "X-MEXO-Device-ID": DEVICE_ID,
      "X-MEXO-Device-Secret": DEVICE_SECRET,
    }});
    if (!response.ok) throw new Error("تعذر تحميل الصورة.");
    const objectUrl = URL.createObjectURL(await response.blob());
    protectedImageUrls.add(objectUrl);
    return objectUrl;
  }

  async function hydrateProtectedImages(container) {
    container.querySelectorAll("img[data-protected-src]").forEach(async (img) => {
      const source = img.dataset.protectedSrc;
      try {
        const objectUrl = await loadProtectedImage(source);
        if (!img.isConnected) {
          URL.revokeObjectURL(objectUrl);
          protectedImageUrls.delete(objectUrl);
          return;
        }
        img.src = objectUrl;
        img.dataset.objectUrl = objectUrl;
      } catch {
        img.classList.add("is-unavailable");
      }
    });
  }

  function releaseProtectedImages(container) {
    container.querySelectorAll("img[data-object-url]").forEach((img) => {
      const objectUrl = img.dataset.objectUrl;
      URL.revokeObjectURL(objectUrl);
      protectedImageUrls.delete(objectUrl);
      delete img.dataset.objectUrl;
    });
  }

  // ------------------------------------------------------------------ api
  async function ensureDeviceRegistration(token) {
    if (!deviceRegistration) {
      deviceRegistration = fetch(BASE + "/api/device/register", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token,
          "X-MEXO-Device-ID": DEVICE_ID },
        body: JSON.stringify({ device_secret: DEVICE_SECRET }),
      }).then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          if (res.status === 401) sessionStorage.removeItem("mexo.accessToken");
          const error = new Error(data?.error?.message_ar || "تعذر توثيق الجهاز.");
          error.status = res.status;
          throw error;
        }
        return data;
      }).catch((error) => { deviceRegistration = null; throw error; });
    }
    return deviceRegistration;
  }

  async function api(path, options = {}) {
    const headers = {
      "Content-Type": "application/json",
      "X-MEXO-Device-ID": DEVICE_ID,
      "X-MEXO-Device-Secret": DEVICE_SECRET,
      ...(options.headers || {}),
    };
    if (path !== API.health && window.MEXO_ENABLE_MOCK !== true) {
      const token = getAccessToken();
      headers.Authorization = "Bearer " + token;
      await ensureDeviceRegistration(token);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 150000);
    let res;
    try {
      res = await fetch(BASE + path, { ...options, headers, signal: controller.signal });
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error(state.lang === "ar"
          ? "السيرفر اتأخر في الرد. اتأكد من تشغيله وإعداد نموذج الإجابة، وبعدها جرّب تاني."
          : "The server timed out. Check that it is running and the answer model is configured, then retry.");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    if (res.status === 401) sessionStorage.removeItem("mexo.accessToken");
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const message = data?.error
        ? (state.lang === "ar" ? data.error.message_ar : data.error.message_en) || data.error.code
        : `HTTP ${res.status}`;
      const error = new Error(message);
      error.payload = data;
      error.status = res.status;
      throw error;
    }
    return data;
  }

  // ------------------------------------------------------------------ chrome
  function renderChrome() {
    document.querySelectorAll("[data-i18n]").forEach((node) => {
      node.textContent = t(node.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
      node.placeholder = t(node.dataset.i18nPlaceholder);
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((node) => {
      node.setAttribute("aria-label", t(node.dataset.i18nAria));
    });
    document.querySelectorAll(".seg__btn").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.lang === state.lang);
    });
    if (!state.conversationId) dom.chatTitle.textContent = t("topbar.newChat");
  }

  function renderStatus() {
    const h = state.health;
    dom.statusPill.classList.remove("is-live", "is-down");
    if (!h) {
      dom.statusText.textContent = t("status.down");
      dom.statusPill.classList.add("is-down");
      return;
    }
    const version = h.contract_version || "1.0";
    if (h.backend === "mock") {
      dom.statusText.textContent = t("status.mock", version);
    } else if (h.llm_configured === false) {
      dom.statusText.textContent = t("status.modelMissing");
      dom.statusPill.classList.add("is-down");
    } else if (h.official_brain_context_configured === false) {
      dom.statusText.textContent = t("status.contextMissing");
      dom.statusPill.classList.add("is-down");
    } else {
      dom.statusText.textContent = t("status.live", version);
      dom.statusPill.classList.add("is-live");
    }
  }

  function shortRelative(iso) {
    const d = new Date(iso || "");
    if (Number.isNaN(d.getTime())) return "";
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return state.lang === "ar" ? "الآن" : "now";
    if (diff < 3600) return state.lang === "ar" ? `${Math.floor(diff / 60)} د` : `${Math.floor(diff / 60)}m`;
    if (diff < 86400) return state.lang === "ar" ? `${Math.floor(diff / 3600)} س` : `${Math.floor(diff / 3600)}h`;
    return d.toLocaleDateString(state.lang === "ar" ? "ar-EG" : "en-GB", { day: "2-digit", month: "short" });
  }

  function renderEngineer() {
    const current = state.department;
    const opts = [`<option value="">${esc(t("engineer.auto"))}</option>`];
    state.departments.forEach((dept) => {
      opts.push(`<option value="${esc(dept.key)}">${esc(deptName(dept))}</option>`);
    });
    dom.engineerSelect.innerHTML = opts.join("");
    dom.engineerSelect.value = current || "";
    dom.engineer?.classList.toggle("is-pinned", Boolean(current));

    const pinned = state.departments.find((d) => d.key === current);
    dom.pinChip.hidden = !pinned;
    if (pinned) dom.pinText.textContent = t("pin.text", deptName(pinned));
  }

  async function loadDepartments() {
    try {
      const data = await api(API.departments);
      state.departments = data.departments || [];
    } catch {
      state.departments = [];
    }
    renderEngineer();
  }

  function setDepartment(key) {
    state.department = key || null;
    renderEngineer();
    dom.input.focus();
  }

  function renderConversations() {
    dom.convList.innerHTML = "";
    dom.convEmpty.hidden = state.conversations.length > 0;
    dom.tabChatsCount.textContent = String(state.conversations.length);

    state.conversations.forEach((conv) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "conv-item" + (conv.id === state.conversationId ? " is-active" : "");
      const spec = conv.department
        ? `<span class="conv-item__spec">${esc(deptName(conv.department))}</span>`
        : "";
      btn.innerHTML = `
        <span class="conv-item__body">
          <span class="conv-item__title">${esc(conv.title)}</span>
          <span class="conv-item__meta">${esc(timeOf(conv.updated_at))}</span>
          ${spec}
        </span>
        <span class="conv-item__del" role="button" tabindex="0" aria-label="${esc(t("aria.delete"))}" data-del="${esc(conv.id)}">${svg(ICON.trash, 14)}</span>`;
      btn.addEventListener("click", (event) => {
        const del = event.target.closest("[data-del]");
        if (del) {
          event.stopPropagation();
          deleteConversation(del.dataset.del);
          return;
        }
        openConversation(conv.id);
        closeSidebar();
      });
      li.appendChild(btn);
      dom.convList.appendChild(li);
    });
  }

  function renderGallery() {
    releaseProtectedImages(dom.gallery);
    dom.gallery.innerHTML = "";
    dom.tabImagesCount.textContent = String(state.gallery.length);
    dom.galleryEmpty.hidden = state.gallery.length > 0;
    dom.gallery.hidden = state.gallery.length === 0;

    state.gallery.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "gallery__item";
      const label = item.department ? deptName(item.department) : (item.filename || "صورة");
      btn.innerHTML = `<img alt="${esc(item.filename || "")}" data-protected-src="${esc(item.url)}" loading="lazy" />
        <span class="gallery__tag">${esc(label)}</span>`;
      btn.addEventListener("click", () => openLightbox(item));
      dom.gallery.appendChild(btn);
    });
    hydrateProtectedImages(dom.gallery);
  }

  function renderMessages() {
    releaseProtectedImages(dom.messages);
    dom.messages.querySelectorAll(".msg").forEach((n) => n.remove());
    dom.empty.hidden = state.messages.length > 0;
    const lastBrain = [...state.messages].reverse().find((m) => m.role === "brain");
    state.messages.forEach((msg) => {
      dom.messages.insertBefore(
        msg.role === "user" ? userNode(msg) : replyNode(msg, msg === lastBrain && !state.sending),
        dom.typing
      );
    });
    scrollToBottom();
  }

  function userNode(msg) {
    const wrap = document.createElement("article");
    wrap.className = "msg msg--user";
    const images = (msg.attachments || [])
      .filter((a) => a && a.url)
      .map((a) => `<img alt="${esc(a.filename || "صورة")}" data-protected-src="${esc(a.url)}" data-full="${esc(a.url)}" />`)
      .join("");
    wrap.innerHTML = `
      ${images ? `<div class="msg__images">${images}</div>` : ""}
      <div class="msg__bubble">${esc(msg.text)}</div>
      <div class="msg__time">${esc(timeOf(msg.created_at))}</div>`;
    wrap.querySelectorAll("img[data-full]").forEach((img) => {
      img.addEventListener("click", () => openLightbox({ url: img.dataset.full, filename: "" }));
    });
    hydrateProtectedImages(wrap);
    return wrap;
  }

  function statusBadge(status) {
    const map = {
      routed: ["badge--routed", t("reply.routed")],
      refused: ["badge--refused", t("reply.refused")],
      error: ["badge--error", t("reply.error")],
    };
    const [cls, label] = map[status] || map.error;
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  }

  function replyNode(msg, isLast) {
    const brain = msg.brain || {};
    const primary = brain.primary || null;
    const ranked = Array.isArray(brain.ranked) ? brain.ranked : [];
    const topScore = Math.max(1e-6, ...ranked.map((r) => Number(r.score) || 0));
    const text = (msg.text_by_locale && msg.text_by_locale[state.lang]) || msg.text || "";
    const confidence = Number(brain.confidence || 0);
    const scorePct = Math.round((Number(brain.score || 0) / topScore) * 100);
    const confPct = Math.round(confidence * 100);
    const hasImages = (msg.attachments || []).length > 0;

    const deptBlock = primary ? `
      <div class="dept">
        <div class="dept__top">
          <div class="dept__icon">${svg(ICON.dept, 19)}</div>
          <div class="dept__names">
            <div class="dept__ar">${esc(deptName(primary))}</div>
            <div class="dept__en">${esc(state.lang === "ar" ? primary.name_en : primary.name_ar)}</div>
          </div>
        </div>
        ${primary.mandate ? `<p class="dept__mandate">${esc(primary.mandate)}</p>` : ""}
        <div class="meters">
          <div class="meter">
            <span class="meter__label">${esc(t("reply.score"))}</span>
            <span class="meter__track"><span class="meter__fill" style="width:${scorePct}%"></span></span>
            <span class="meter__val">${esc(brain.score ?? 0)}</span>
          </div>
          <div class="meter">
            <span class="meter__label">${esc(t("reply.confidence"))}</span>
            <span class="meter__track"><span class="meter__fill" style="width:${confPct}%"></span></span>
            <span class="meter__val">${confPct}%</span>
          </div>
        </div>
      </div>` : "";

    const evidence = Array.isArray(brain.evidence) ? brain.evidence : [];
    const evidenceBlock = evidence.length ? `
      <div class="evidence">
        <span class="evidence__label">${esc(t("reply.evidence"))}</span>
        ${evidence.map((e) => `<span class="ev"><b>${esc(e.term)}</b><span>${esc(e.weight)}</span></span>`).join("")}
      </div>` : "";

    const research = msg.research || {};
    const researchSources = Array.isArray(research.sources) ? research.sources.filter((source) =>
      source && typeof source.url === "string" && /^https:\/\//i.test(source.url)) : [];
    const researchBlock = researchSources.length ? `
      <div class="evidence">
        <span class="evidence__label">${esc(t("reply.researchSources"))}</span>
        ${researchSources.map((source) => `<div class="ev"><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title || source.url)}</a><span>${esc(source.content || "")}</span></div>`).join("")}
      </div>` : (research.status === "unavailable" ? `
      <div class="note-line">${svg(ICON.warn, 14)}<span>${esc(t("reply.researchUnavailable"))}</span></div>` :
      research.status === "no_results" ? `
      <div class="note-line">${svg(ICON.warn, 14)}<span>${esc(t("reply.researchNoResults"))}</span></div>` : "");

    const consultations = Array.isArray(brain.consultations) ? brain.consultations : [];
    const consultBlock = consultations.length ? `
      <div class="evidence">
        <span class="evidence__label">${esc(t("reply.consult"))}</span>
        ${consultations.map((c) => `<span class="ev"><b>${esc(deptName(c.department))}</b><span>${esc(c.trigger || "")}</span></span>`).join("")}
      </div>` : "";

    const rankedBlock = ranked.length ? `
      <div>
        <p class="section-title">${esc(t("reply.ranked"))}</p>
        <div class="ranked">
          ${ranked.map((row) => {
            const isPrimary = primary && row.department && row.department.key === primary.key;
            const width = Math.max(2, Math.round(((Number(row.score) || 0) / topScore) * 100));
            return `<div class="ranked__row${isPrimary ? " is-primary" : ""}">
              <span class="ranked__name">${esc(deptName(row.department))}</span>
              <span class="ranked__track"><span class="ranked__fill" style="width:${width}%"></span></span>
              <span class="ranked__score">${esc(row.score)}</span>
            </div>`;
          }).join("")}
        </div>
      </div>` : "";

    const audit = Array.isArray(brain.audit) ? brain.audit : [];
    const auditBlock = audit.length ? `
      <div>
        <p class="section-title">${esc(t("reply.audit"))}</p>
        <div class="audit">
          ${audit.map((row) => `
            <div class="audit__row">
              <span class="audit__ts">${esc(shortTime(row.ts))}</span>
              <span class="audit__action">${esc(row.action)}</span>
              <span class="audit__outcome${row.outcome && row.outcome !== "ok" ? " is-bad" : ""}">${esc(row.outcome)}</span>
            </div>`).join("")}
        </div>
      </div>` : "";

    const metaBlock = `
      <div class="kv">
        <div class="kv__row"><span class="kv__k">${esc(t("reply.taskId"))}</span><span class="kv__v">${esc(brain.task_id || "—")}</span></div>
        <div class="kv__row"><span class="kv__k">${esc(t("reply.kind"))}</span><span class="kv__v">${esc(brain.kind || "—")}</span></div>
        <div class="kv__row"><span class="kv__k">${esc(t("reply.stage"))}</span><span class="kv__v">${esc(msg.stage || "—")}</span></div>
        <div class="kv__row"><span class="kv__k">${esc(t("reply.method"))}</span><span class="kv__v">${esc(brain.confidence_method || "—")}</span></div>
      </div>`;

    const notice = (state.lang === "ar" ? msg.notice_ar : msg.notice_en) || msg.notice_ar || "";

    const wrap = document.createElement("article");
    wrap.className = "msg msg--brain";
    wrap.innerHTML = `
      <div class="reply">
        <div class="reply__head">
          <div class="reply__avatar">${svg(ICON.spark, 16)}</div>
          <div>
            <div class="reply__who">${esc(t("reply.who"))}</div>
            <div class="reply__meta">${esc(timeOf(msg.created_at))}</div>
          </div>
          <div class="reply__head-right">
            ${statusBadge(msg.status)}
            ${notice ? `<span class="badge badge--mock">${esc(t("reply.mock"))}</span>` : ""}
          </div>
        </div>
        <div class="reply__body">
          <p class="reply__text">${esc(text)}</p>
          ${researchBlock}
          ${hasImages ? `<div class="note-line">${svg(ICON.warn, 14)}<span>${esc(t("reply.imageNote"))}</span></div>` : ""}
          ${notice ? `<div class="note-line">${svg(ICON.warn, 14)}<span>${esc(notice)}</span></div>` : ""}
        </div>
        <div class="reply__foot">
          <span class="spacer"></span>
          ${isLast ? `<button class="mini-btn" type="button" data-regen>${svg(ICON.redo, 12)}<span>${esc(t("reply.regenerate"))}</span></button>` : ""}
          <button class="mini-btn" type="button" data-copy>${svg(ICON.copy, 12)}<span>${esc(t("reply.copy"))}</span></button>
        </div>
      </div>`;

    wrap.querySelector("[data-copy]")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      try {
        await navigator.clipboard.writeText(text);
        btn.querySelector("span").textContent = t("reply.copied");
        setTimeout(() => { btn.querySelector("span").textContent = t("reply.copy"); }, 1600);
      } catch { /* clipboard blocked */ }
    });
    wrap.querySelector("[data-regen]")?.addEventListener("click", () => regenerate());

    return wrap;
  }

  function scrollToBottom() {
    requestAnimationFrame(() => { dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight; });
  }

  let toastTimer = null;
  function toast(message) {
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { dom.toast.hidden = true; }, 4200);
  }

  // ------------------------------------------------------------------ lightbox
  function openLightbox(item) {
    state.lightbox = item;
    dom.lightboxImg.removeAttribute("src");
    dom.lightboxCaption.textContent = [item.filename, item.department ? deptName(item.department) : "", item.created_at ? shortRelative(item.created_at) : ""]
      .filter(Boolean).join(" · ");
    el("lightboxOpenChat").hidden = !item.conversation_id;
    dom.lightbox.hidden = false;
    loadProtectedImage(item.url).then((objectUrl) => {
      if (state.lightbox !== item) {
        URL.revokeObjectURL(objectUrl);
        protectedImageUrls.delete(objectUrl);
        return;
      }
      dom.lightboxImg.src = objectUrl;
      dom.lightboxImg.dataset.objectUrl = objectUrl;
    }).catch(() => {
      dom.lightboxCaption.textContent += " · تعذر تحميل الصورة";
    });
  }
  function closeLightbox() {
    dom.lightbox.hidden = true;
    const objectUrl = dom.lightboxImg.dataset.objectUrl;
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      protectedImageUrls.delete(objectUrl);
      delete dom.lightboxImg.dataset.objectUrl;
    }
    dom.lightboxImg.removeAttribute("src");
    state.lightbox = null;
  }

  // ------------------------------------------------------------------ composer
  function setTyping(on) {
    dom.typing.hidden = !on;
    if (on) scrollToBottom();
  }

  function autosize() {
    dom.input.style.height = "auto";
    dom.input.style.height = `${Math.min(dom.input.scrollHeight, 168)}px`;
    dom.sendBtn.disabled = state.sending || state.pending?.status === "uploading" || (!dom.input.value.trim() && !state.pending?.id);
  }

  function renderPending() {
    if (!state.pending) {
      dom.pending.hidden = true;
      return;
    }
    dom.pending.hidden = false;
    dom.pendingThumb.src = state.pending.previewUrl || state.pending.url || "";
    dom.pendingName.textContent = state.pending.filename || "";
    dom.pendingState.classList.toggle("is-uploading", state.pending.status === "uploading");
    dom.pendingState.classList.toggle("is-error", state.pending.status === "error");
    dom.pendingState.textContent = state.pending.status === "uploading"
      ? t("pending.uploading")
      : state.pending.status === "error" ? t("pending.error") : t("pending.ready");
    autosize();
  }

  function releasePendingPreview(pending) {
    const url = pending?.previewUrl;
    if (typeof url === "string" && url.startsWith("blob:")) URL.revokeObjectURL(url);
  }

  async function uploadFile(file) {
    if (!file.type.startsWith("image/")) { toast(t("toast.notImage")); return; }
    if (file.size > MAX_UPLOAD_BYTES) { toast(t("toast.tooBig")); return; }

    releasePendingPreview(state.pending);
    const pending = { filename: file.name, status: "uploading", previewUrl: URL.createObjectURL(file) };
    const previewUrl = pending.previewUrl;
    state.pending = pending;
    renderPending();

    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(",")[1] || "";
      const payload = await api(API.uploads, {
        method: "POST",
        body: JSON.stringify({ filename: file.name, mime: file.type, data_base64: base64 }),
      });
      if (state.pending !== pending) {
        releasePendingPreview(pending);
        return;
      }
      Object.assign(pending, {
        id: payload.upload.id,
        url: payload.upload.url,
        filename: payload.upload.filename,
        status: "ready",
      });
      renderPending();
      dom.input.focus();
    } catch (error) {
      if (state.pending !== pending) {
        releasePendingPreview(pending);
        return;
      }
      pending.status = "error";
      renderPending();
      toast(t("toast.uploadFail", error.message || ""));
    }
  }

  // ------------------------------------------------------------------ actions
  async function send(text) {
    const message = (text ?? dom.input.value).trim();
    const attachment = state.pending && state.pending.status === "ready" ? state.pending : null;
    if ((!message && !attachment) || state.sending) return;
    if (state.pending?.status === "uploading") {
      toast(t("toast.uploadInProgress"));
      return;
    }
    if (!message && attachment) {
      toast(t("toast.imageOnly"));
      return;
    }
    if (message.startsWith("/nawah") && attachment) {
      toast(t("toast.nawahNoAttachment"));
      return;
    }
    const transcriptProvider = state.lastInputWasSpeech ? "browser" : null;
    state.sending = true;
    dom.input.value = "";
    state.lastInputWasSpeech = false;
    if (attachment) state.pending = null;
    renderPending();
    autosize();
    dom.empty.hidden = true;

    const messageList = state.messages;
    const sentFromConversation = state.conversationId;
    const optimistic = {
      id: `local_${Date.now()}`,
      role: "user",
      text: message,
      created_at: new Date().toISOString(),
      attachments: attachment ? [{ url: attachment.url, filename: attachment.filename }] : [],
    };
    messageList.push(optimistic);
    dom.messages.insertBefore(userNode(optimistic), dom.typing);
    setTyping(true);
    scrollToBottom();

    // Explicit slash commands are sent to the NAWAH bridge instead of the
    // mock chat backend. Ordinary messages keep the existing API contract.
    if (message.startsWith("/nawah")) {
      const action = nawahActionFromMessage(message);
      let replyText;
      try {
        if (!action) throw new Error("الأوامر المتاحة: /nawah status أو /nawah stats أو /nawah pieces أو /nawah catalogue");
        const result = await requestNawah(action);
        replyText = formatNawahResult(action, result);
      } catch (error) {
        replyText = error.message || "تعذر الاتصال بمحرك NAWAH.";
      }
      messageList.push({
        id: `nawah_${Date.now()}`,
        role: "brain",
        text: replyText,
        created_at: new Date().toISOString(),
        brain: {},
      });
      if (state.messages === messageList) renderMessages();
      state.sending = false;
      setTyping(false);
      autosize();
      dom.input.focus();
      return;
    }

    try {
      const payload = await api(API.chat, {
        method: "POST",
        body: JSON.stringify({
          conversation_id: state.conversationId,
          message,
          locale: state.lang,
          department: state.department || null,
          transcript_provider: transcriptProvider,
          attachments: attachment ? [{ upload_id: attachment.id }] : [],
        }),
      });
      messageList.pop();
      messageList.push(payload.message, payload.reply);
      releasePendingPreview(attachment);
      if (state.messages === messageList) {
        state.conversationId = payload.conversation_id;
        dom.chatTitle.textContent = payload.conversation_title || message.slice(0, 60);
        setSpecialty(payload.reply?.brain?.primary);
        renderMessages();
      }
      await Promise.all([loadConversations(), loadGallery()]);
    } catch (error) {
      messageList.pop();
      const stillOnSameConversation =
        state.messages === messageList && state.conversationId === sentFromConversation;
      let attachmentDropped = false;
      if (attachment) {
        if (stillOnSameConversation && !state.pending) {
          state.pending = attachment;
          renderPending();
        } else {
          releasePendingPreview(attachment);
          attachmentDropped = true;
        }
      }
      if (state.messages === messageList) {
        // Give the text back so a failed send never costs the user what they
        // wrote — but only on the conversation that sent it, and never over
        // something they typed while the request was in flight.
        if (stillOnSameConversation && message && !dom.input.value) {
          dom.input.value = message;
        }
        autosize();
        renderMessages();
      }
      const failure = error.status ? t("toast.send", error.message) : t("toast.network");
      toast(attachmentDropped ? `${failure} ${t("toast.attachmentDropped")}` : failure);
    } finally {
      state.sending = false;
      setTyping(false);
      autosize();
      dom.input.focus();
    }
  }

  async function regenerate() {
    if (!state.conversationId || state.sending) return;
    state.sending = true;
    setTyping(true);
    try {
      const payload = await api(API.chat, {
        method: "POST",
        body: JSON.stringify({ conversation_id: state.conversationId, regenerate: true, locale: state.lang,
          department: state.department || null }),
      });
      state.messages = state.messages.filter((m, i) => !(m.role === "brain" && i === state.messages.length - 1));
      state.messages.push(payload.reply);
      setSpecialty(payload.reply?.brain?.primary);
      renderMessages();
      await loadConversations();
    } catch (error) {
      toast(error.message || t("toast.network"));
    } finally {
      state.sending = false;
      setTyping(false);
    }
  }

  function setSpecialty(ref) {
    if (!ref) {
      dom.chatDept.hidden = true;
      return;
    }
    dom.chatDept.hidden = false;
    dom.chatDept.textContent = deptName(ref);
  }

  function newChat() {
    conversationOpenRequest += 1;
    state.conversationId = null;
    state.messages = [];
    dom.chatTitle.textContent = t("topbar.newChat");
    dom.chatDept.hidden = true;
    renderMessages();
    renderConversations();
    dom.input.focus();
    history.replaceState(null, "", location.pathname);
  }

  async function openConversation(id) {
    const requestId = ++conversationOpenRequest;
    try {
      const data = await api(`${API.conversations}/${encodeURIComponent(id)}`);
      if (requestId !== conversationOpenRequest) return;
      const conv = data.conversation;
      state.conversationId = conv.id;
      state.messages = conv.messages || [];
      dom.chatTitle.textContent = conv.title || t("topbar.newChat");
      const lastBrain = [...state.messages].reverse().find((m) => m.role === "brain");
      state.department = lastBrain?.brain?.selected_by_user
        ? (lastBrain.brain.primary?.key || null) : null;
      renderEngineer();
      setSpecialty(lastBrain?.brain?.primary);
      renderMessages();
      renderConversations();
      history.replaceState(null, "", `?c=${encodeURIComponent(conv.id)}`);
    } catch (error) {
      if (requestId === conversationOpenRequest) toast(error.message || t("toast.network"));
    }
  }

  async function deleteConversation(id) {
    try {
      await api(`${API.conversations}/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (id === state.conversationId) newChat();
      await Promise.all([loadConversations(), loadGallery()]);
      toast(t("toast.deleted"));
    } catch (error) {
      toast(error.message || t("toast.network"));
    }
  }

  async function loadConversations() {
    try {
      const data = await api(`${API.conversations}?limit=60`);
      state.conversations = data.conversations || [];
    } catch {
      state.conversations = [];
    }
    renderConversations();
  }

  async function loadGallery() {
    try {
      const data = await api(`${API.gallery}?limit=60`);
      state.gallery = data.images || [];
    } catch {
      state.gallery = [];
    }
    renderGallery();
  }

  async function loadHealth() {
    try { state.health = await api(API.health); } catch { state.health = null; }
    renderStatus();
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".side-tab").forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".side-panel").forEach((panel) => {
      panel.classList.toggle("is-on", panel.dataset.panel === tab);
    });
    if (tab === "images") loadGallery();
  }

  function openSidebar() {
    dom.sidebar.classList.add("is-open");
    dom.scrim.hidden = false;
  }
  function closeSidebar() {
    dom.sidebar.classList.remove("is-open");
    dom.scrim.hidden = true;
  }
  function toggleSidebarDesktop() {
    dom.app.classList.toggle("side-hidden");
    if (dom.app.classList.contains("side-hidden")) loadGallery();
  }

  function setLang(lang) {
    if (!T[lang] || lang === state.lang) return;
    state.lang = lang;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    try { localStorage.setItem("mexo.lang", lang); } catch { /* ignore */ }
    renderChrome();
    renderStatus();
    renderConversations();
    renderGallery();
    renderMessages();
    renderPending();
    if (state.lightbox) openLightbox(state.lightbox);
  }

  // ------------------------------------------------------------------ microphone
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  function initMic() {
    if (!SpeechRecognition) {
      // no speech-to-text in this browser: the button goes away, typing still works
      dom.micBtn.hidden = true;
      dom.micBtn.addEventListener("click", () => toast(t("mic.unsupported")));
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = state.lang === "en" ? "en-US" : "ar-EG";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    state.recognition = recognition;

    let baseText = "";
    let finalText = "";

    recognition.onstart = () => {
      state.listening = true;
      baseText = dom.input.value.trim();
      finalText = "";
      dom.micBtn.classList.add("is-recording", "is-listening");
      dom.micBtn.setAttribute("aria-label", t("mic.listening"));
      dom.input.placeholder = t("mic.listening");
      autosize();
    };

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += chunk;
        else interim += chunk;
      }
      const spoken = `${finalText}${interim}`.trim();
      dom.input.value = [baseText, spoken].filter(Boolean).join(" ");
      state.lastInputWasSpeech = true;
      dom.input.classList.toggle("is-interim", Boolean(interim));
      autosize();
    };

    recognition.onerror = (event) => {
      const code = event.error || "unknown";
      if (code === "not-allowed" || code === "service-not-allowed") toast(t("mic.denied"));
      else if (code === "no-speech") toast(t("mic.nothing"));
      else if (code !== "aborted") toast(t("mic.error", code));
    };

    recognition.onend = () => {
      state.listening = false;
      dom.micBtn.classList.remove("is-recording", "is-listening");
      dom.micBtn.setAttribute("aria-label", t("aria.mic"));
      dom.input.placeholder = t("composer.placeholder");
      dom.input.classList.remove("is-interim");
      if (!dom.input.value.trim() && !finalText) dom.input.value = baseText;
      autosize();
      dom.input.focus();
    };

    dom.micBtn.addEventListener("click", () => {
      if (state.listening) {
        recognition.stop();
        return;
      }
      recognition.lang = state.lang === "en" ? "en-US" : "ar-EG";
      try {
        recognition.start();
      } catch {
        toast(t("mic.error", "start"));
      }
    });
  }

  // ------------------------------------------------------------------ init
  function init() {
    let saved = null;
    try { saved = localStorage.getItem("mexo.lang"); } catch { /* ignore */ }
    state.lang = saved === "en" ? "en" : "ar";
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";

    renderChrome();
    renderStatus();

    dom.composer.addEventListener("submit", (event) => { event.preventDefault(); send(); });
    dom.input.addEventListener("input", () => {
      state.lastInputWasSpeech = false;
      autosize();
    });
    dom.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });
    el("newChatBtn").addEventListener("click", () => { newChat(); closeSidebar(); });
    el("menuBtn").addEventListener("click", openSidebar);
    el("openMenuDesktop").addEventListener("click", () => {
      if (window.matchMedia("(max-width: 900px)").matches) openSidebar();
      else toggleSidebarDesktop();
    });
    el("closeSidebar").addEventListener("click", closeSidebar);
    dom.scrim.addEventListener("click", closeSidebar);
    document.querySelectorAll(".seg__btn").forEach((btn) => {
      btn.addEventListener("click", () => setLang(btn.dataset.lang));
    });
    document.querySelectorAll(".side-tab").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });
    document.querySelectorAll(".chip-suggest").forEach((chip) => {
      chip.addEventListener("click", () => {
        dom.input.value = chip.dataset.prompt || chip.textContent.trim();
        autosize();
        dom.input.focus();
      });
    });

    el("attachBtn").addEventListener("click", () => dom.fileInput.click());
    dom.fileInput.addEventListener("change", () => {
      const file = dom.fileInput.files?.[0];
      dom.fileInput.value = "";
      if (file) uploadFile(file);
    });
    el("pendingClear").addEventListener("click", () => {
      releasePendingPreview(state.pending);
      state.pending = null;
      renderPending();
    });
    el("galleryRefresh").addEventListener("click", loadGallery);

    el("lightboxClose").addEventListener("click", closeLightbox);
    dom.lightbox.addEventListener("click", (event) => {
      if (event.target === dom.lightbox) closeLightbox();
    });
    el("lightboxOpenChat").addEventListener("click", () => {
      const convId = state.lightbox?.conversation_id;
      closeLightbox();
      if (convId) { openConversation(convId); closeSidebar(); }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!dom.lightbox.hidden) closeLightbox();
        else closeSidebar();
      }
    });

    dom.engineerSelect.addEventListener("change", () => setDepartment(dom.engineerSelect.value));
    el("pinClear").addEventListener("click", () => setDepartment(""));
    initMic();

    autosize();
    loadHealth();
    loadDepartments();
    Promise.all([loadConversations(), loadGallery()]).then(() => {
      const params = new URLSearchParams(location.search);
      const langParam = params.get("lang");
      if (langParam === "en" || langParam === "ar") setLang(langParam);
      const presetDept = params.get("dept");
      if (presetDept && state.departments.some((d) => d.key === presetDept)) setDepartment(presetDept);
      const deepLink = params.get("c");
      if (deepLink) openConversation(deepLink);
      if (params.get("tab") === "images") {
        setTab("images");
        if (window.matchMedia("(max-width: 900px)").matches) openSidebar();
      }
      if (params.get("menu") === "1") openSidebar();
    });
  }

  // Test hook for tests/frontend: lets the behavioural suite drive the real
  // send and upload paths without a browser. Off unless a harness opts in.
  if (typeof window !== "undefined" && window.__MEXO_TEST_HOOKS__ === true) {
    window.__mexoTestHooks = { state, dom, send, uploadFile, newChat, openConversation };
  }

  init();
})();

