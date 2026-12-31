/* Runtime deployment settings. Set MEXO_API_BASE to the HTTPS API origin/path when deployed. */
window.MEXO_API_BASE = window.MEXO_API_BASE || "https://mexo-ai-chat.onrender.com";
window.MEXO_ENABLE_MOCK = new URLSearchParams(window.location.search).get("demo") === "1";
