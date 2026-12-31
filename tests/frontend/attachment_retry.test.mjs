// Behavioural tests for the attachment path of the composer.
// app.js is loaded into a small DOM shim so the real send() code runs; the
// chat request is driven by the test, so no browser and no network are needed.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, readyAttachment } from "./app-harness.mjs";

test("a failed send keeps the attachment on the conversation that sent it", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  await app.hooks.send("رسالة");

  assert.equal(state.conversationId, "c_a");
  assert.equal(state.pending?.id, "u_test", "the attachment must be restored for a retry");
  assert.equal(state.pending?.status, "ready");
  assert.deepEqual(app.revokedBlobs, [], "the preview must stay alive for the retry");
  assert.doesNotMatch(app.toastText(), /اتلغت/, "no drop notice when the attachment is restored");
  assert.match(app.toastText(), /مش قادر أوصل/, "the failure itself is still reported");
});

test("a failed send does not leak its attachment into another conversation", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  const inFlight = app.hooks.send("رسالة في A");
  state.conversationId = "c_b";
  state.messages = [];
  await inFlight;

  assert.equal(state.conversationId, "c_b");
  assert.equal(state.pending, null, "the attachment must not appear in conversation B");
  assert.deepEqual(app.revokedBlobs, ["blob:http://localhost/1"], "the preview must be released");
  assert.match(app.toastText(), /اتلغت/, "the user must be told the attachment was dropped");
});

test("a failed send drops the old attachment loudly when a new one is already pending", async () => {
  const app = boot({ chatRejects: true });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  const inFlight = app.hooks.send("رسالة");
  state.pending = readyAttachment("blob:http://localhost/2", "u_newer");
  await inFlight;

  assert.equal(state.pending?.id, "u_newer", "the newer attachment must survive");
  assert.deepEqual(app.revokedBlobs, ["blob:http://localhost/1"], "only the dropped attachment is released");
  assert.match(app.toastText(), /اتلغت/, "the user must be told the old attachment was dropped");
});

test("retrying after a failure reuses the attachment without a double release", async () => {
  const app = boot({ failChatTimes: 1 });
  const { state } = app.hooks;
  state.conversationId = "c_a";
  state.messages = [];
  state.pending = readyAttachment("blob:http://localhost/1");

  await app.hooks.send("رسالة");
  assert.equal(state.pending?.id, "u_test", "the first failure restores the attachment");
  assert.deepEqual(app.revokedBlobs, [], "the preview is still needed for the retry");

  await app.hooks.send("رسالة");
  assert.equal(state.pending, null, "the retry consumed the attachment");

  const chatCalls = app.requests.filter((r) => r.url.includes("/api/chat"));
  assert.equal(chatCalls.length, 2, "two attempts were made");
  for (const call of chatCalls) {
    assert.match(call.body, /"upload_id":"u_test"/, "both attempts carried the same upload id");
  }
  assert.deepEqual(app.revokedBlobs, ["blob:http://localhost/1"], "the preview is released exactly once");
  assert.equal(new Set(app.revokedBlobs).size, app.revokedBlobs.length, "no double release");
});
