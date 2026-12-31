// Behavioural tests for draft recovery when a send fails.
// The real send() code runs against the shared DOM harness; the chat request is
// driven by the test, so nothing here needs a browser or a network.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, readyAttachment } from "./app-harness.mjs";

const inputOf = (app) => app.elements.get("input");
const sendBtnOf = (app) => app.elements.get("sendBtn");

test("1. a failed send gives the text and the attachment back", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  await app.hooks.send("رسالة طويلة مهمة");

  assert.equal(inputOf(app).value, "رسالة طويلة مهمة", "the text is back in the composer");
  assert.equal(state.pending?.id, "u_test", "the attachment is still staged for a retry");
  assert.equal(state.pending?.status, "ready");
  assert.deepEqual(app.revokedBlobs, [], "the preview survives for the retry");
  assert.equal(sendBtnOf(app).disabled, false, "send is available again");
  assert.match(app.toastText(), /مش قادر أوصل/, "the failure is still reported");
});

test("2. a failed send does not carry its text into another conversation", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  const inFlight = app.hooks.send("نص محادثة A");
  state.conversationId = "c_b";
  state.messages = [];
  inputOf(app).value = "";
  await inFlight;

  assert.equal(state.conversationId, "c_b");
  assert.equal(inputOf(app).value, "", "conversation B keeps its own empty composer");
  assert.equal(state.pending, null, "the attachment does not appear in B");
  assert.match(app.toastText(), /اتلغت/, "the drop is reported");
});

test("3. text typed while the request is in flight is never overwritten", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];

  const inFlight = app.hooks.send("الرسالة القديمة");
  inputOf(app).value = "رسالة جديدة كتبتها بعد الإرسال";
  await inFlight;

  assert.equal(inputOf(app).value, "رسالة جديدة كتبتها بعد الإرسال", "the newer text wins");
  assert.equal(sendBtnOf(app).disabled, false, "send stays available for the newer text");
});

test("4. a retry reuses the same upload id without uploading again", async () => {
  const app = boot({ failChatTimes: 1 });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  await app.hooks.send("رسالة مع صورة");
  assert.equal(state.pending?.id, "u_test", "the failed send restores the attachment");

  await app.hooks.send(inputOf(app).value);
  assert.equal(state.pending, null, "the retry consumes the attachment");

  const chatCalls = app.requests.filter((r) => r.url.includes("/api/chat"));
  const uploadCalls = app.requests.filter((r) => r.url.includes("/api/uploads"));
  assert.equal(chatCalls.length, 2, "two attempts were made");
  for (const call of chatCalls) {
    assert.match(call.body, /"upload_id":"u_test"/, "both attempts carry the same upload id");
  }
  assert.equal(uploadCalls.length, 0, "no second upload happened");
  assert.deepEqual(app.revokedBlobs, ["blob:http://localhost/1"], "the preview is released exactly once");
});

test("5. a failed send without an attachment keeps the text", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];

  await app.hooks.send("رسالة من غير مرفق");

  assert.equal(inputOf(app).value, "رسالة من غير مرفق", "the text comes back");
  assert.equal(state.pending, null, "nothing is staged");
  assert.equal(sendBtnOf(app).disabled, false, "send is available again");
  assert.match(app.toastText(), /مش قادر أوصل/);
});
