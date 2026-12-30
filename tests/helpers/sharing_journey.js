// TRI-124: one journey body for the sealed sharing examples, used by tests/e2e.test.js
// (loopback) and by the disposable served-DEV driver. The sender and the recipient each
// get their own browser context, so nothing needs clearing and the same code runs
// against any origin. The expected link and records come from
// tests/fixtures/tri124_sharing_examples.json, never from the app under test.
const assert = require("node:assert");
const { APP_READY_EXPR } = require("./cdp.js");

const LOCK = "handpan-cards:saved-scales:v1";
const VIEWPORT = { width: 390, height: 844 };
const BOOT_TIMEOUT = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readEnvelope() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("hpfc.saved-scales.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("collections");
    request.onerror = () => reject(request.error || new Error("envelope open failed"));
    request.onblocked = () => reject(new Error("envelope open blocked"));
    request.onsuccess = () => {
      const db = request.result;
      let raw;
      let tx;
      try { tx = db.transaction("collections", "readonly"); } catch (error) { db.close(); reject(error); return; }
      tx.oncomplete = () => { db.close(); resolve(raw); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("envelope transaction aborted")); };
      const get = tx.objectStore("collections").get("current");
      get.onsuccess = () => { raw = get.result; };
    };
  });
}

function page(browser, sessionId) {
  const send = (method, params = {}) => {
    const previous = browser.sessionId;
    browser.sessionId = sessionId;
    try { return browser.rawSend(method, params); } finally { browser.sessionId = previous; }
  };
  const evaluate = async (body) => {
    const r = await send("Runtime.evaluate", { expression: `(() => { ${body} })()`, awaitPromise: true, returnByValue: true });
    assert.ok(!r.exceptionDetails, "page evaluation must complete without an uncaught error: " + JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, label, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    let last = null;
    for (;;) {
      try { if (await evaluate(`return Promise.resolve(${expr}).then(Boolean);`)) return; } catch (error) { last = error; }
      if (Date.now() > deadline) throw new Error("timed out waiting for " + label + (last ? " (last error: " + last.message + ")" : ""));
      await sleep(25);
    }
  };
  const click = async (selector) => {
    await send("Page.bringToFront");
    const point = await evaluate(`const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
      return { x, y, w: r.width, h: r.height, hit: !!hit && (el === hit || el.contains(hit)), disabled: el.disabled === true };`);
    assert.ok(point && point.w > 0 && point.h > 0 && point.hit && !point.disabled,
      "trusted click target must be visible, enabled and hit-testable: " + selector);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
    }
  };
  const type = async (selector, text) => {
    await send("Page.bringToFront");
    assert.strictEqual(await evaluate(`return document.activeElement === document.querySelector(${JSON.stringify(selector)});`), true,
      "the field is focused by the preceding click: " + selector);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", commands: ["selectAll"] });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA" });
    await send("Input.insertText", { text });
  };
  const envelope = async () => {
    const raw = await evaluate(`return (${readEnvelope.toString()})();`);
    assert.strictEqual(typeof raw, "string", "an acknowledged collection is a serialized schema1 string in the current key");
    return JSON.parse(raw);
  };
  return { id: sessionId, send, eval: evaluate, wait, click, type, envelope };
}

async function openTarget(browser, browserContextId, blocked) {
  const { targetId } = await browser.rawSend("Target.createTarget", { url: "about:blank", browserContextId }, false);
  const { sessionId } = await browser.rawSend("Target.attachToTarget", { targetId, flatten: true }, false);
  const p = page(browser, sessionId);
  await p.send("Page.enable");
  await p.send("Runtime.enable");
  await p.send("Network.enable");
  await p.send("Network.setBlockedURLs", { urls: blocked });
  await p.send("Emulation.setDeviceMetricsOverride", {
    ...VIEWPORT, deviceScaleFactor: 1, mobile: false, screenWidth: VIEWPORT.width, screenHeight: VIEWPORT.height,
  });
  return { p, targetId };
}

const bootedExpr = "typeof booted !== 'undefined' && booted === true";

async function bootedAt(p, label) {
  await p.wait(APP_READY_EXPR, label + ": the document shows a card count", BOOT_TIMEOUT);
  await p.wait(bootedExpr, label + ": saved boot finished (booted === true)", BOOT_TIMEOUT);
}

// No held and no pending exclusive saved-scales lock. The poll awaits the query itself.
const lockIdleExpr = `navigator.locks.query().then(q => ![...q.held, ...q.pending].some(l => l.name === ${JSON.stringify(LOCK)}))`;

async function runSharingJourney(browser, { origin, example }) {
  assert.ok(browser && typeof browser.rawSend === "function", "a CDP browser is required");
  const blocked = [...(browser.blockedUrls || []), "*supabase.co*"];
  const contexts = [];
  try {
    const mk = async () => {
      const { browserContextId } = await browser.rawSend("Target.createBrowserContext", {}, false);
      contexts.push(browserContextId);
      return browserContextId;
    };
    const senderContext = await mk();
    const { p: s } = await openTarget(browser, senderContext, blocked);

    // 1. Sender, before input.
    const seed = await s.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { if (localStorage.getItem("hpfc") === null) localStorage.setItem("hpfc", '{"walkthroughShown":true}'); } catch (e) {}`,
    });
    await s.send("Page.navigate", { url: origin + "/" });
    await bootedAt(s, "step 1");
    await s.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: seed.identifier });
    assert.deepStrictEqual(await s.eval(`return Object.fromEntries(Object.entries(localStorage));`),
      { hpfc: '{"walkthroughShown":true}' }, "step 1: localStorage holds only the walkthrough seed");
    assert.strictEqual(await s.eval("return savedMode;"), "durable", "step 1: the sender saves durably");
    await s.wait(`(${readEnvelope.toString()})().then(raw => typeof raw === "string")`, "step 1: the first-visit record is stored");
    const first = await s.envelope();
    assert.deepStrictEqual(first.entries, [], "step 1: no saved scale yet");
    assert.deepStrictEqual(first.preferredSelection, { kind: "builtin", id: "kurd" }, "step 1: the default tagged preference");

    // 2. Sender, Add and Save.
    for (const step of example.add) {
      if (step.click === "#editor-save") await s.wait("!document.getElementById('editor-save').disabled", "step 2: #editor-save enabled");
      if (step.click) await s.click(step.click);
      else await s.type(step.type, step.text);
    }
    // 3. Settle.
    await s.wait("document.getElementById('scale-sheet').hidden", "step 3: #scale-sheet hidden");
    await s.wait("location.hash === routeFor(deck())", "step 3: location.hash is the canonical route");
    await s.wait(lockIdleExpr, "step 3: no held or pending saved-scales lock");
    const saved = await s.envelope();

    // 4. Sender assertions.
    assert.strictEqual(saved.entries.length, 1, "step 4: exactly one saved scale");
    assert.deepStrictEqual(saved.entries[0].record, example.senderRecord, "step 4: the stored record is the sealed senderRecord");
    assert.deepStrictEqual(saved.preferredSelection, { kind: "saved", id: saved.entries[0].instanceId }, "step 4: the new scale is selected");
    assert.strictEqual(saved.migration.sourceKey, null, "step 4: no migration source");
    assert.strictEqual(await s.eval("return location.hash;"), example.fragment, "step 4: location.hash is the sealed link");
    assert.strictEqual(await s.eval("const l = shareLink(selectedDeck()); return l.ok ? l.value : null;"),
      origin + "/" + example.fragment, "step 4: shareLink is the origin plus the sealed fragment");
    const chip = await s.eval(`const on = [...document.querySelectorAll("#decks .chip.on")];
      return { count: on.length, focused: on.length === 1 && document.activeElement === on[0],
        index: on.length === 1 ? [...document.querySelectorAll("#decks .chip")].indexOf(on[0]) : -1,
        text: on.length === 1 ? on[0].textContent : null };`);
    assert.strictEqual(chip.count, 1, "step 4: exactly one chip is on");
    assert.strictEqual(chip.focused, true, "step 4: focus is on that chip");

    // 5. Sender reload.
    await s.eval("window.__stale = true; return true;");
    await s.send("Page.navigate", { url: origin + "/" });
    await s.wait("!window.__stale", "step 5: the reloaded document replaced the old one", BOOT_TIMEOUT);
    await bootedAt(s, "step 5");
    await s.wait(lockIdleExpr, "step 5: no held or pending saved-scales lock");
    assert.deepStrictEqual(await s.envelope(), saved, "step 5: the envelope survives a reload unchanged");
    assert.deepStrictEqual(await s.eval(`const on = [...document.querySelectorAll("#decks .chip.on")];
      return { count: on.length, index: [...document.querySelectorAll("#decks .chip")].indexOf(on[0]), text: on[0] && on[0].textContent };`),
      { count: 1, index: chip.index, text: chip.text }, "step 5: the same chip is on after reload");

    // 6. Recipient, cold.
    const recipientContext = await mk();
    const { p: r, targetId: recipientTarget } = await openTarget(browser, recipientContext, blocked);
    let navigated = null;
    const capture = (event) => {
      let m;
      try { m = JSON.parse(event.data); } catch { return; }
      if (navigated || m.method !== "Page.frameNavigated" || m.sessionId !== r.id) return;
      if (m.params && m.params.frame && m.params.frame.id === recipientTarget) navigated = m.params.frame;
    };
    browser.ws.addEventListener("message", capture);
    try {
      await r.send("Page.navigate", { url: origin + "/" + example.fragment });
      await bootedAt(r, "step 6");
    } finally { browser.ws.removeEventListener("message", capture); }
    assert.ok(navigated, "step 6: the recipient's main-frame navigation was seen");
    assert.strictEqual(navigated.url, origin + "/", "step 6: the recipient opened the plain origin URL");
    assert.strictEqual(navigated.urlFragment, example.fragment, "step 6: the recipient opened exactly the sealed fragment");
    await r.wait("selection.kind === 'saved'", "step 6: the imported scale is selected");
    await r.wait(lockIdleExpr, "step 6: no held or pending saved-scales lock");
    const got = await r.envelope();
    assert.strictEqual(await r.eval("return location.hash;"), example.fragment, "step 6: location.hash is still the sealed link");
    assert.strictEqual(got.entries.length, 1, "step 6: exactly one imported scale");
    assert.deepStrictEqual(got.entries[0].record, example.recipientRecord, "step 6: the stored record is the sealed recipientRecord");
    assert.deepStrictEqual(got.preferredSelection, { kind: "saved", id: got.entries[0].instanceId }, "step 6: the import is selected");
    assert.strictEqual(got.migration.sourceKey, null, "step 6: no migration source");
    assert.strictEqual(await r.eval("return savedMode;"), "durable", "step 6: the recipient saves durably");
    assert.notStrictEqual(got.collectionId, saved.collectionId, "step 6: the recipient has its own collection");
    assert.notStrictEqual(got.entries[0].instanceId, saved.entries[0].instanceId, "step 6: the recipient has its own instance");
    assert.strictEqual(await r.eval("return selectedDeck().name;"), example.name, "step 6: the imported scale keeps its name");
    assert.strictEqual(await r.eval(`return document.getElementById("ftue-heading").getClientRects().length;`), 0,
      "step 6: the walkthrough is closed");
    assert.strictEqual(await r.eval("return selectedDeck().chords.length;"), example.chords, "step 6: the chord count matches the seal");
    const count = () => r.eval(`return document.getElementById("count").textContent;`);
    const one = /^1 \/ (\d+)$/.exec(await count());
    assert.ok(one && Number(one[1]) >= 2, "step 6: the first card reads 1 / n with n >= 2, got " + (one && one[0]));
    await r.click("#next");
    await r.wait(`document.getElementById("count").textContent === "2 / ${one[1]}"`, "step 6: one Next click reads 2 / " + one[1]);
  } finally {
    for (const browserContextId of contexts) {
      await browser.rawSend("Target.disposeBrowserContext", { browserContextId }, false).catch(() => {});
    }
  }
}

module.exports = { runSharingJourney };
