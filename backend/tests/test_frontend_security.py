"""Regression tests for frontend Content Security Policy."""
from __future__ import annotations

from html.parser import HTMLParser
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]


class ContentSecurityPolicyParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.policies = []

    def handle_starttag(self, tag, attrs):
        if tag.lower() != "meta":
            return
        attributes = dict(attrs)
        if attributes.get("http-equiv", "").lower() == "content-security-policy":
            self.policies.append(attributes.get("content", ""))


class FrontendSecurityTests(unittest.TestCase):
    def test_blob_urls_are_allowed_only_for_image_sources(self):
        parser = ContentSecurityPolicyParser()
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))

        self.assertEqual(len(parser.policies), 1, "index.html must define one CSP meta policy")
        directives = {}
        for directive in parser.policies[0].split(";"):
            parts = directive.strip().split()
            if parts:
                name, *sources = parts
                self.assertNotIn(name, directives, f"duplicate CSP directive: {name}")
                directives[name] = sources

        self.assertIn("blob:", directives.get("img-src", []))
        self.assertEqual(directives.get("img-src"), ["'self'", "data:", "blob:"])
        for name in ("default-src", "script-src", "style-src", "font-src", "connect-src", "frame-src", "object-src"):
            self.assertNotIn("blob:", directives.get(name, []), f"blob: must not be allowed by {name}")

    def test_upload_results_cannot_restore_cancelled_or_replaced_files(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        upload = source.split("async function uploadFile(file) {", 1)[1].split(
            "// ------------------------------------------------------------------ actions", 1
        )[0]
        self.assertGreaterEqual(upload.count("if (state.pending !== pending)"), 2)
        self.assertIn("releasePendingPreview(pending)", upload)
        self.assertIn("const pending = { filename: file.name", upload)

    def test_voice_transcript_provider_is_captured_before_send_state_reset(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        send = source.split("async function send(text) {", 1)[1].split(
            "async function regenerate()", 1
        )[0]
        capture = 'const transcriptProvider = state.lastInputWasSpeech ? "browser" : null;'
        reset = "state.lastInputWasSpeech = false;"
        payload = "transcript_provider: transcriptProvider,"
        self.assertIn(capture, send)
        self.assertIn(reset, send)
        self.assertIn(payload, send)
        self.assertLess(send.index(capture), send.index(reset))
        self.assertLess(send.index(reset), send.index(payload))
        self.assertNotIn(
            'transcript_provider: state.lastInputWasSpeech ? "browser" : null,',
            send,
        )

    def test_chat_response_updates_only_the_conversation_that_started_send(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        send = source.split("async function send(text) {", 1)[1].split(
            "async function regenerate()", 1
        )[0]
        self.assertIn("const messageList = state.messages;", send)
        self.assertIn("messageList.push(optimistic);", send)
        self.assertIn("messageList.pop();", send)
        self.assertIn("if (state.messages === messageList)", send)
        self.assertNotIn("state.messages.pop();", send)
        self.assertNotIn("state.messages.push(optimistic);", send)

    def test_nawah_result_stays_with_the_conversation_that_started_command(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        send = source.split("async function send(text) {", 1)[1].split(
            "async function regenerate()", 1
        )[0]
        nawah = send.split('if (message.startsWith("/nawah")) {', 1)[1].split(
            "    try {\n      const payload = await api(API.chat", 1
        )[0]
        self.assertIn("messageList.push({", nawah)
        self.assertIn("if (state.messages === messageList) renderMessages();", nawah)
        self.assertNotIn("state.messages.push({", nawah)
    def test_stale_conversation_open_response_cannot_replace_newer_selection(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        new_chat = source.split("function newChat() {", 1)[1].split(
            "async function openConversation", 1
        )[0]
        open_chat = source.split("async function openConversation(id) {", 1)[1].split(
            "async function deleteConversation", 1
        )[0]
        self.assertIn("conversationOpenRequest += 1;", new_chat)
        self.assertIn("const requestId = ++conversationOpenRequest;", open_chat)
        self.assertIn("if (requestId !== conversationOpenRequest) return;", open_chat)
        self.assertIn("if (requestId === conversationOpenRequest)", open_chat)

    def test_nawah_command_keeps_pending_attachment_untouched(self):
        source = (ROOT / "app.js").read_text(encoding="utf-8")
        send = source.split("async function send(text) {", 1)[1].split(
            "async function regenerate()", 1
        )[0]
        guard = 'if (message.startsWith("/nawah") && attachment)'
        self.assertIn(guard, send)
        self.assertLess(send.index(guard), send.index("if (attachment) state.pending = null;"))
        self.assertIn('"toast.nawahNoAttachment": "أوامر NAWAH لا تقبل مرفقات.', source)
        self.assertIn('"toast.nawahNoAttachment": "NAWAH commands do not accept attachments.', source)
        self.assertIn('state.pending?.status === "uploading"', send)
        self.assertIn('toast(t("toast.uploadInProgress"))', send)
        autosize = source.split("function autosize() {", 1)[1].split("function renderPending()", 1)[0]
        self.assertIn('state.pending?.status === "uploading"', autosize)


if __name__ == "__main__":
    unittest.main()
