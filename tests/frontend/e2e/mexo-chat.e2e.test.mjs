// End-to-end tests for the chat composer, driven by a real Chromium through
// Playwright. The app runs in demo mode (the repository's own mock backend),
// so no network leaves the machine; the tests still apply real delays to the
// fetch calls the app makes and to the NAWAH postMessage round trip.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test, { after, before } from "node:test";
import { chromium } from "playwright";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const DIST = path.join(HERE, "..", "..", "..", "dist");
const CHAT_DELAY = 3000;
const OPEN_DELAY = 3000;
const NAWAH_DELAY = 3000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};

let server;
let browser;
let baseUrl;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/__nawah-harness.html") {
      const harness = fs.readFileSync(path.join(HERE, "nawah-harness.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(harness);
      return;
    }
    const file = path.join(DIST, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  // CI uses the Chromium that Playwright installs. MEXO_CHROME_PATH lets a
  // developer point the same tests at a system Chrome instead.
  const executablePath = process.env.MEXO_CHROME_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
});

after(async () => {
  if (browser) await browser.close();
  if (server) {
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// Adds a fetch wrapper after the app boots: it records every request the app
// makes and can delay chat sends and conversation opens for real.
async function instrument(page) {
  await page.evaluate(() => {
    window.__log = [];
    window.__delay = { chat: 0, conversationOpen: 0 };
    const realFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = String(input);
      const record = { url, method: (init && init.method) || "GET", body: init && init.body ? String(init.body) : "" };
      window.__log.push(record);
      const isChat = url.indexOf("/api/chat") !== -1;
      const isConversationOpen = url.indexOf("/api/conversations/") !== -1 && record.method === "GET";
      const delay = isChat ? window.__delay.chat : isConversationOpen ? window.__delay.conversationOpen : 0;
      record.delay = delay;
      if (delay > 0) {
        return new Promise((resolve, reject) => {
          setTimeout(() => realFetch.apply(window, [input, init]).then(resolve, reject), delay);
        });
      }
      return realFetch.apply(window, [input, init]);
    };
  });
}

async function openApp(page, url) {
  await page.goto(url || `${baseUrl}/index.html?demo=1`);
  await page.waitForSelector("#input");
  await instrument(page);
}

async function sendMessage(page, text) {
  await page.fill("#input", text);
  await page.click("#sendBtn");
}

async function activeTitle(page) {
  const nodes = await page.$$(".conv-item.is-active .conv-item__title");
  return nodes.length ? (await nodes[0].textContent()).trim() : null;
}

async function openConversationByTitle(page, title) {
  const buttons = await page.$$(".conv-item");
  for (const button of buttons) {
    const text = await button.textContent();
    if (text && text.includes(title)) {
      await button.click();
      return true;
    }
  }
  return false;
}

async function messagesText(page) {
  return page.$eval("#messages", (node) => node.innerText.replace(/\s+/g, " "));
}

test("a spoken message is sent with transcript_provider browser and typed text with null", async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    // Stand-in for the browser's speech engine: it reports one final transcript
    // exactly like Chrome does, so the app's own dictation path runs.
    window.SpeechRecognition = window.webkitSpeechRecognition = function () {
      window.__recognition = this;
      this.start = () => this.onstart && this.onstart();
      this.stop = () => this.onend && this.onend();
    };
  });
  await openApp(page);

  await page.click("#micBtn");
  await page.evaluate(() => {
    window.__recognition.onresult({
      resultIndex: 0,
      results: [{ 0: { transcript: "اعمل لي لعبة عالم مفتوح" }, isFinal: true }],
    });
  });
  assert.equal(await page.inputValue("#input"), "اعمل لي لعبة عالم مفتوح");
  await page.click("#sendBtn");
  await page.waitForTimeout(1500);

  await sendMessage(page, "رسالة بالكيبورد");
  await page.waitForTimeout(1500);

  const bodies = await page.evaluate(() =>
    window.__log.filter((r) => r.url.indexOf("/api/chat") !== -1).map((r) => JSON.parse(r.body)));
  const spoken = bodies.find((body) => body.message.includes("اعمل لي لعبة"));
  const typed = bodies.find((body) => body.message.includes("رسالة بالكيبورد"));
  assert.ok(spoken && typed, "both messages reached the chat endpoint");
  assert.equal(spoken.transcript_provider, "browser", "voice input must be flagged as browser speech");
  assert.equal(typed.transcript_provider, null, "typed input must not claim a transcript");
  await page.close();
});

test("a reply that lands after switching conversations stays out of the other conversation", async () => {
  const page = await browser.newPage();
  await openApp(page);

  await sendMessage(page, "ألف");
  await page.waitForTimeout(1500);
  await page.click("#newChatBtn");
  await page.waitForTimeout(500);
  await sendMessage(page, "باء");
  await page.waitForTimeout(1500);

  await openConversationByTitle(page, "ألف");
  await page.waitForTimeout(1000);
  assert.equal(await activeTitle(page), "ألف");

  await page.evaluate(() => { window.__delay.chat = 3000; });
  await sendMessage(page, "سؤال في A");
  await page.waitForTimeout(400);
  await openConversationByTitle(page, "باء");
  await page.waitForTimeout(CHAT_DELAY + 1500);

  assert.equal(await activeTitle(page), "باء");
  const text = await messagesText(page);
  assert.ok(!text.includes("سؤال في A"), "A's message must not appear in B");

  const sends = await page.evaluate(() =>
    window.__log
      .filter((r) => r.url.indexOf("/api/chat") !== -1 && r.body.includes("سؤال في A"))
      .map((r) => ({ delay: r.delay, body: JSON.parse(r.body) })));
  assert.equal(sends.length, 1, "the send in A must have reached the chat endpoint");
  assert.equal(sends[0].delay, CHAT_DELAY, "that request must have been delayed for real");
  assert.equal(sends[0].body.message, "سؤال في A");
  await page.close();
});

test("opening two conversations quickly keeps the last one selected", async () => {
  const page = await browser.newPage();
  await openApp(page);

  await sendMessage(page, "ألف");
  await page.waitForTimeout(1500);
  await page.click("#newChatBtn");
  await page.waitForTimeout(500);
  await sendMessage(page, "باء");
  await page.waitForTimeout(1500);

  await page.evaluate(() => { window.__delay.conversationOpen = 3000; });
  await openConversationByTitle(page, "ألف");
  await page.waitForTimeout(300);
  await openConversationByTitle(page, "باء");
  await page.waitForTimeout(OPEN_DELAY + 2000);

  assert.equal(await activeTitle(page), "باء", "the newer selection must win");
  const opens = await page.evaluate(() =>
    window.__log.filter((r) => r.url.indexOf("/api/conversations/") !== -1).map((r) => r.delay));
  assert.ok(opens.filter((d) => d === OPEN_DELAY).length >= 2, "both opens must have been delayed for real");
  await page.close();
});

test("a NAWAH result that lands after switching chats stays with its own conversation", async () => {
  const page = await browser.newPage();
  // The hook lets the test hold on to conversation A's own message array, so
  // the result can be traced to A even after the view moved to another chat.
  await page.addInitScript(() => { window.__MEXO_TEST_HOOKS__ = true; });
  await page.goto(`${baseUrl}/__nawah-harness.html`);
  const frame = page.frameLocator("#app");
  await frame.locator("#input").waitFor();

  await frame.locator("#input").fill("ألف");
  await frame.locator("#sendBtn").click();
  await page.waitForTimeout(1500);

  const keptA = await page.evaluate(() => {
    const app = document.getElementById("app").contentWindow;
    if (!app.__mexoTestHooks) return false;
    app.__conversationA = app.__mexoTestHooks.state.messages;
    return app.__conversationA.length > 0;
  });
  assert.ok(keptA, "conversation A holds its messages before the switch");

  await page.evaluate((delay) => { window.__nawah.delayMs = delay; }, NAWAH_DELAY);
  await frame.locator("#input").fill("/nawah status");
  await frame.locator("#sendBtn").click();
  await page.waitForTimeout(500);
  await frame.locator("#newChatBtn").click();
  await page.waitForTimeout(NAWAH_DELAY + 2500);

  const bridge = await page.evaluate(() => ({
    requests: window.__nawah.requests,
    replies: window.__nawah.replies,
    // The distinctive value from the harness reply, not just the word NAWAH:
    // a stale or unrelated NAWAH line in A must not pass this check.
    landedInA: document.getElementById("app").contentWindow.__conversationA
      .some((m) => String(m.text || "").includes('"pieces": 42')),
    inCurrentChat: document.getElementById("app").contentDocument.querySelector("#messages").innerText.includes("NAWAH"),
  }));

  assert.equal(bridge.requests.length, 1, "the command reached the bridge");
  assert.equal(bridge.requests[0].delayMs, NAWAH_DELAY, "the reply was held back for real");
  assert.equal(bridge.replies.length, 1, "the harness actually sent the delayed result back");
  assert.ok(bridge.landedInA, "the result was appended to conversation A's own messages");
  assert.ok(!bridge.inCurrentChat, "the delayed result must not land in the other chat");
  await page.close();
});
