// Shared DOM harness: loads the real app.js into a vm context with a small
// DOM shim, so composer behaviour can be tested without a browser or network.
// app.js is loaded into a small DOM shim so the real send() code runs; the
// chat request is driven by the test, so no browser and no network are needed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const APP = fs.readFileSync(path.join(HERE, "..", "..", "app.js"), "utf8");

function makeElement(tag = "div") {
  return {
    tagName: tag, id: "", value: "", textContent: "", innerHTML: "", hidden: false, disabled: false,
    placeholder: "", style: {}, dataset: {}, files: [], src: "", alt: "", children: [],
    classList: {
      _set: new Set(),
      add(...names) { names.forEach((n) => this._set.add(n)); },
      remove(...names) { names.forEach((n) => this._set.delete(n)); },
      contains(name) { return this._set.has(name); },
      toggle(name, on) {
        if (on === undefined) { this._set.has(name) ? this._set.delete(name) : this._set.add(name); }
        else if (on) { this._set.add(name); } else { this._set.delete(name); }
        return this._set.has(name);
      },
    },
    addEventListener() {}, removeEventListener() {}, focus() {}, blur() {}, click() {},
    appendChild(child) { this.children.push(child); return child; },
    insertBefore(child) { this.children.push(child); return child; },
    removeChild(child) { return child; },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
    closest() { return null; }, contains() { return false; }, remove() {},
    scrollIntoView() {}, setSelectionRange() {}, dispatchEvent() { return true; },
  };
}

function boot({ chatRejects, failChatTimes = 0 } = {}) {
  const elements = new Map();
  const createdBlobs = [];
  const revokedBlobs = [];
  const requests = [];

  const document = {
    getElementById(id) {
      if (!elements.has(id)) { const el = makeElement(); el.id = id; elements.set(id, el); }
      return elements.get(id);
    },
    querySelector(selector) { return makeElement(selector); },
    querySelectorAll() { return []; },
    createElement(tag) { return makeElement(tag); },
    createTextNode() { return {}; },
    addEventListener() {}, removeEventListener() {},
    body: makeElement("body"), documentElement: makeElement("html"), head: makeElement("head"),
    hidden: false, visibilityState: "visible", execCommand() { return true; },
  };
  const store = new Map();
  const sandbox = {
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "", hash: "",
      replaceState() {}, assign() {}, toString() { return "http://localhost/"; } },
    navigator: { language: "ar", languages: ["ar"], userAgent: "node", mediaDevices: {},
      clipboard: { writeText: () => Promise.resolve() } },
    history: { replaceState() {}, pushState() {} },
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    crypto: globalThis.crypto,
    atob: (v) => Buffer.from(v, "base64").toString("binary"),
    btoa: (v) => Buffer.from(v, "binary").toString("base64"),
    console, Intl, Date, Math, JSON, Promise, AbortController, TextEncoder, TextDecoder,
    Blob: class {}, File: class {}, FileReader: class {},
    SpeechRecognition: undefined, webkitSpeechRecognition: undefined,
    innerWidth: 1200, innerHeight: 900, devicePixelRatio: 1,
    URL: class FakeURL extends URL {
      static createObjectURL() {
        const url = `blob:http://localhost/${createdBlobs.length + 1}`;
        createdBlobs.push(url);
        return url;
      }
      static revokeObjectURL(url) { revokedBlobs.push(url); }
    },
    URLSearchParams,
    fetch: (input, init) => {
      requests.push({ url: String(input), body: init && init.body ? String(init.body) : "" });
      if (chatRejects) return Promise.reject(new TypeError("Failed to fetch"));
      if (failChatTimes > 0 && String(input).includes("/api/chat")) {
        failChatTimes -= 1;
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      const url = String(input);
      let payload = {};
      if (url.includes("/api/chat")) {
        payload = { message: { role: "user", text: "x" }, reply: { role: "brain", text: "y" }, conversation_id: "c_test" };
      } else if (url.includes("/api/conversations")) {
        payload = { conversations: [] };
      } else if (url.includes("/api/gallery")) {
        payload = { images: [] };
      }
      return Promise.resolve({ status: 200, ok: true, text: async () => JSON.stringify(payload), json: async () => payload });
    },
    MEXO_API_BASE: "http://localhost",
    MEXO_ENABLE_MOCK: true,
    __MEXO_TEST_HOOKS__: true,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.parent = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(APP, sandbox, { filename: "app.js" });
  const hooks = sandbox.__mexoTestHooks;
  assert.ok(hooks, "app.js must expose test hooks when the harness opts in");

  const toastText = () => {
    const node = elements.get("toast");
    return node && !node.hidden ? String(node.textContent || "") : "";
  };

  return { hooks, toastText, createdBlobs, revokedBlobs, requests, elements };
}

function readyAttachment(previewUrl, id = "u_test") {
  return { id, url: `http://localhost/uploads/${id}.png`, filename: `${id}.png`, previewUrl, status: "ready" };
}

export { boot, readyAttachment };
