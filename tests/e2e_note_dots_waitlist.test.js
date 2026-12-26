"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {after, afterEach, before, test} = require("node:test");
const {assertNoUncaught, findBrowser, launch} = require("./helpers/cdp.js");

const root = path.join(__dirname, "..");
const compact = 'input[name="size"][value="compact-24"]';
const large = 'input[name="size"][value="large-72"]';
const consentRevision = "note-dots-v6";
const statuses = [
  ["", "You've joined the waitlist for Compact 24.", "You're no longer on the waitlist."],
  ["de", "Du stehst auf der Warteliste für Compact 24.", "Du stehst nicht mehr auf der Warteliste."],
  ["es", "Estás en la lista de espera de Compact 24.", "Ya no estás en la lista de espera."],
  ["fr", "Vous êtes sur la liste d’attente pour Compact 24.", "Vous ne figurez plus sur la liste d’attente."],
  ["it", "Sei nella lista d’attesa per Compact 24.", "Non sei più nella lista d’attesa."],
  ["ja", "Compact 24 の入荷通知に登録済みです。", "入荷通知の登録を解除しました。"],
  ["zh-hans", "你已加入 Compact 24 候补名单。", "你已退出候补名单。"],
  ["zh-hant", "你已加入 Compact 24 候補名單。", "你已退出候補名單。"],
];

function fakeAccount(config) {
  const revision = "note-dots-v6";
  const countryRevision = "note-dots-country-v1";
  const scope = {};
  const savedKey = "e2e-note-dots-row-" + config.fixture;
  const signedIn = config.mode !== "signed-out" && config.mode !== "restore-out" && config.mode !== "delay-verify";
  let row = JSON.parse(sessionStorage.getItem(savedKey)) ??
    (config.mode === "no-row" || config.mode === "held-no-row" || !signedIn ? null : {sizes: ["compact-24"], version: 1, consentRevision: revision, countryCode: "CA", countryDisclosureRevision: countryRevision});
  let active = signedIn;
  let verifyCurrent;
  const state = {
    calls: [], details: [], pageShow: null, resumeVerification: null, nextSave: null,
    checkedAfterRestore: null,
  };
  window.noteDotsBrowserTest = state;
  addEventListener("pageshow", event => { state.pageShow = event.persisted; });
  globalThis.HandpanNoteDotsAccount = {
    async session() {
      state.calls.push("session");
      return active ? {kind: "ready", email: "visitor@example.test", scope} : {kind: "signed-out"};
    },
    async sendCode(email) { state.details.push(["send",email]); state.calls.push("send"); return {kind: "sent"}; },
    async verifyCode(email, code, current) {
      state.details.push(["verify",email,code]);
      state.calls.push("verify");
      if (config.mode === "delay-verify") {
        verifyCurrent = current;
        await new Promise(resolve => { state.resumeVerification = resolve; });
        state.checkedAfterRestore = verifyCurrent();
      }
      if (code !== "123456") return {kind: "error"};
      active = true;
      return {kind: "ready", email, scope};
    },
    async readEnrollment(currentScope) {
      if (scope !== currentScope) throw new Error("wrong Account scope");
      state.calls.push("read");
      if (config.mode === "held-no-row") await new Promise(resolve => { state.releaseRead = resolve; });
      return {kind: "ready", row, consentRevision: revision, countryDisclosureRevision: countryRevision, open: true};
    },
    async saveEnrollment(currentScope, request) {
      if (scope !== currentScope) throw new Error("wrong Account scope");
      state.details.push(["save",request]);
      state.calls.push([request.action, request.sizes, request.expectedVersion]);
      if (state.nextSave) {
        const result = state.nextSave;
        state.nextSave = null;
        return result;
      }
      row = {sizes: request.sizes, version: (row?.version ?? 0) + 1, consentRevision: request.consentRevision,
        countryCode: request.countryCode, countryDisclosureRevision: request.countryDisclosureRevision};
      sessionStorage.setItem(savedKey, JSON.stringify(row));
      return {kind: "saved", row};
    },
    subscribe() { return () => {}; },
  };
}

if (!findBrowser()) {
  test.skip("Note Dots waitlist browser cases require Chromium", () => {});
} else {
  let browser;
  let server;
  let origin;
  let fixtureId = 0;
  let detailMode;

  before(async () => {
    server = http.createServer((request, response) => {
      const url = new URL(request.url, "http://127.0.0.1");
      const allowed = /^\/(?:(?:de|es|fr|it|ja|zh-hans|zh-hant)\/)?dots\/(?:waitlist\/|compact-24\/|large-72\/)?$/;
      let rel;
      if (allowed.test(url.pathname)) rel = url.pathname + "index.html";
      if (/^\/(?:fonts\/[^/]+|dots\/assets\/[^/]+|dots\/(?:style\.css|waitlist\.css|waitlist(?:-country-[0-9a-f]{64}|-analytics)?\.js|language\.js)|brand\/horizontal-mono-light\.svg)$/.test(url.pathname)) {
        rel = url.pathname;
      }
      if (!rel) return response.writeHead(404).end();
      const filename = path.join(root, rel);
      const ext = path.extname(filename);
      const type = {".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
        ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png",
        ".pdf": "application/pdf", ".woff": "font/woff"}[ext];
      if (!type || !fs.existsSync(filename)) return response.writeHead(404).end();
      let body = fs.readFileSync(filename);
      if (url.pathname.endsWith("/waitlist/")) {
        const config = JSON.stringify({fixture: url.searchParams.get("fixture"), mode: url.searchParams.get("mode") ?? detailMode})
          .replace(/</g, "\\u003c");
        const account = /<!-- NOTE_DOTS_ACCOUNT_RUNTIME -->|<script data-note-dots-account-sha256="[a-f0-9]{64}">[\s\S]*?<\/script>/;
        body = body.toString().replace(account, () => "<script>(" + fakeAccount + ")(" + config + ")</script>");
        const countryScript = /<script defer src="\/dots\/waitlist-country-[0-9a-f]{64}\.js"><\/script>/;
        if (url.searchParams.get("mode") === "missing-controller") body = body.replace(countryScript, "");
        if (url.searchParams.get("mode") === "old-controller") {
          body = body.replace(countryScript, '<script defer src="/dots/waitlist.js"></script>');
        }
      }
      if (["restore-out", "held-no-row"].includes(url.searchParams.get("mode"))) {
        response.setHeader("Content-Security-Policy", "default-src 'self' 'unsafe-inline' data:");
      }
      response.writeHead(200, {"Content-Type": type}).end(body);
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    origin = "http://127.0.0.1:" + server.address().port;
    browser = await launch({foregroundSettle: true});
  });
  after(async () => {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
  });
  afterEach(assertNoUncaught);

  const wait = (expr, label) => browser.waitFor(expr, {label});
  const value = (selector, suffix) => browser.eval("return document.querySelector(" + JSON.stringify(selector) + ")" + suffix + ";");
  const isFocused = selector => value(selector, "=== document.activeElement");
  const type = (selector, content) => browser.eval(`
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(content)};
    input.dispatchEvent(new Event("input", {bubbles:true}));
  `);
  async function click(selector) {
    const hittable = await browser.eval(`
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({block:"center", behavior:"instant"});
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !!hit && el.contains(hit);
    `);
    assert.equal(hittable, true, selector + " is hittable in the viewport");
    await browser.click(selector);
  }
  const reads = () => browser.eval("return noteDotsBrowserTest.calls;");
  const status = message => wait("document.querySelector('#choice-status').textContent === " + JSON.stringify(message), message);

  async function open({width = 380, locale = "", mode = "signed-in", size = "", fixture = ++fixtureId} = {}) {
    await browser.setViewport(width, 850, width < 700);
    const prefix = locale ? "/" + locale : "";
    const url = origin + prefix + "/dots/waitlist/?" + new URLSearchParams({mode, size, fixture});
    await browser.send("Page.navigate", {url});
    await wait("location.href === " + JSON.stringify(url) + " && document.readyState === 'complete' && window.noteDotsBrowserTest?.pageShow === false", "fresh waitlist document");
    await browser.settle();
    return url;
  }

  async function chooseCountry(code) {
    await browser.eval(`
      const country = document.querySelector("#waitlist-country");
      country.value = ${JSON.stringify(code)};
      country.dispatchEvent(new Event("change", {bubbles:true}));
    `);
  }

  async function send() {
    if (!await value("#opt-in", ".checked")) await click("#opt-in");
    await type("#inline-email", "visitor@example.test");
    await click("#inline-submit");
    await wait("document.activeElement === document.querySelector('#inline-code')", "verification input focus");
  }

  test("Note Dots detail prioritizes the size-specific waitlist before print links", async () => {
    const views = [
      [320, 568, "", "compact-24"], [320, 568, "", "large-72"],
      [380, 844, "", "compact-24"], [380, 844, "", "large-72"],
      [320, 568, "/es", "compact-24"], [667, 375, "", "large-72"],
      [1360, 900, "", "compact-24"],
    ];
    detailMode = "no-row";
    try {
      for (const [width, height, prefix, size] of views) {
        await browser.setViewport(width, height, width < 700);
        const route = prefix + "/dots/" + size + "/";
        await browser.send("Page.navigate", {url: origin + route});
        await wait("location.pathname === " + JSON.stringify(route) + " && document.readyState === 'complete'", "detail page");
        await browser.settle();
        const detail = await browser.eval(`
          const join = document.querySelector(".waitlist-entry");
          const rect = join.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          const actions = [...document.querySelectorAll("main .button")];
          const image = document.querySelector(".sheet-art");
          const print = document.querySelector("a[download]");
          const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
          return {
            primary: actions.length === 1 && actions[0] === join,
            ordered: follows(join, image) && follows(image, print),
            visible: scrollY === 0 && rect.top >= 0 && rect.bottom <= innerHeight && join.contains(hit),
            noOverflow: document.documentElement.scrollWidth === document.documentElement.clientWidth,
            printTargets: [...document.querySelectorAll(".sheet-print a")].every(link => link.getBoundingClientRect().height >= 44)
          };
        `);
        assert.ok(detail.primary && detail.ordered, "Waitlist is the only filled action and precedes the artwork and printing");
        if (height > 375) assert.ok(detail.visible, "Waitlist is clickable before scrolling");
        assert.ok(detail.noOverflow, "Detail fits the viewport");
        assert.ok(detail.printTargets, "The print links remain usable touch targets");
        const printHref = "/dots/assets/" + size + ".pdf";
        assert.equal(await value(".sheet-art img", ".getAttribute('src')"), "/dots/assets/" + size + ".svg");
        assert.equal(await value(".sheet-print a[download]", ".getAttribute('href')"), printHref);
        assert.equal(await value(".sheet-print a[download]", ".download"), "note-dots-" + size + ".pdf");
        assert.equal(await value(".sheet-print a:not([download])", ".getAttribute('href')"), printHref);
        if (width === 380) {
          const pdfUrl = await value(".sheet-print a:not([download])", ".href");
          const pdf = await fetch(pdfUrl);
          assert.equal(pdf.status, 200);
          assert.equal(pdf.headers.get("Content-Type"), "application/pdf");
          assert.equal((await pdf.text()).slice(0, 5), "%PDF-");
          await browser.eval("document.querySelector('.waitlist-entry').focus()");
          await browser.key("Tab", "Tab", 9);
          assert.ok(await isFocused(".sheet-print a[download]"), "Tab reaches the first print link after Join Waitlist");
        }
        await click(".waitlist-entry");
        await wait(`location.pathname === ${JSON.stringify(prefix + "/dots/waitlist/")} && location.search === "?size=${size}" && document.querySelector('input[name="size"][value="${size}"]')?.checked`, "preselected localized waitlist");
        await browser.eval("history.back()");
        await wait("location.pathname === " + JSON.stringify(route) + " && !!document.querySelector('.sheet-art')", "Back returns to detail");
      }
      detailMode = "signed-in";
      await browser.send("Page.navigate", {url: origin + "/dots/large-72/"});
      await wait('location.pathname === "/dots/large-72/" && document.readyState === "complete"', "existing-enrollment detail");
      await click(".waitlist-entry");
      await wait('location.pathname === "/dots/waitlist/" && document.querySelector(' + JSON.stringify(compact) + ')?.checked && !document.querySelector(' + JSON.stringify(large) + ')?.checked', "existing enrollment takes priority over the link");
    } finally {
      detailMode = undefined;
    }
  });

  for (const width of [320, 380, 1280]) {
    test("waitlist fresh signup, keyboard and product links at " + width + " CSS px", async () => {
      await open({width, mode: "signed-out", size: "large-72"});
      assert.equal(await browser.eval("return document.documentElement.clientWidth"), width);
      assert.equal(await browser.eval("return document.documentElement.scrollWidth"), width);
      assert.deepEqual(await reads(), ["session"]);
      assert.equal(await value(compact, ".checked"), false);
      assert.equal(await value(large, ".checked"), true);
      await browser.eval(`document.querySelector(${JSON.stringify(compact)}).focus()`);
      await wait(`document.activeElement === document.querySelector(${JSON.stringify(compact)})`, "first sheet keyboard focus");
      const space = {key: " ", code: "Space", windowsVirtualKeyCode: 32};
      await browser.send("Input.dispatchKeyEvent", {type: "rawKeyDown", ...space});
      await browser.send("Input.dispatchKeyEvent", {type: "char", text: " ", unmodifiedText: " ", ...space});
      await browser.send("Input.dispatchKeyEvent", {type: "keyUp", ...space});
      await wait(`document.querySelector(${JSON.stringify(compact)}).checked`, "Space selects the focused size");
      for (const size of ["compact-24", "large-72"]) {
        assert.equal(await value('a.sheet-image-link[href="/dots/' + size + '/"]', ".getAttribute('aria-label')"),
          "See " + (size === "compact-24" ? "Compact 24" : "Large 72") + " Note Dots details");
      }
      await send();
      assert.equal(await value("#inline-code", ".autocomplete"), "one-time-code");
      await type("#inline-code", "111111");
      await click("#inline-submit");
      await wait(`document.querySelector('#inline-status').textContent.includes("didn't match") &&
        document.activeElement === document.querySelector('#inline-code')`, "wrong code recovery focus");
      await click("#inline-change-email");
      await wait("document.activeElement === document.querySelector('#inline-email')", "Change email restores email focus");
      await send();
      await type("#inline-code", "123456");
      await click("#inline-submit");
      await status("Your email is verified.");
      const field = "#waitlist-country";
      assert.ok(await isFocused(field));
      assert.equal(await value(field, ".getAttribute('aria-invalid')"), "true");
      assert.equal(await value(field, ".getBoundingClientRect().height") >= 44, true);
      assert.equal(await value(field, " && getComputedStyle(document.querySelector('#waitlist-country')).backgroundPositionX"), "calc(100% - 16px)");
      assert.ok((await reads()).every(entry => !Array.isArray(entry)), "blank Verify does not write");
      await chooseCountry("FR");
      assert.equal(await value(field, ".getAttribute('aria-invalid')"), null);
      await click("#join");
      await status("You've joined the waitlist for Compact 24 and Large 72.");
      assert.equal(await isFocused("#choice-status"), true);
      assert.equal(await value("#practice-return", ".getAttribute('href')"), "/");
      const tab = {key: "Tab", code: "Tab", windowsVirtualKeyCode: 9};
      await browser.send("Input.dispatchKeyEvent", {type: "rawKeyDown", ...tab});
      await browser.send("Input.dispatchKeyEvent", {type: "keyUp", ...tab});
      await wait("document.activeElement === document.querySelector('#practice-return')", "return to practice follows the joined status");
      assert.deepEqual(await reads(), ["session", "send", "verify", "send", "verify", "read", ["join", ["compact-24", "large-72"], null]]);
    });
  }

  for (const [locale, enrolled, removed] of statuses) {
    test("waitlist localized announcements and clear action " + (locale || "en"), async () => {
      const url = await open({locale});
      const prefix = locale ? "/" + locale : "";
      await status(enrolled);
      assert.equal(await value("#choice-status", ".getAttribute('role')"), "status");
      assert.equal(await value("#account-status", ".textContent.includes('visitor@example.test')"), true);
      assert.equal(await value(".inline-home", ".getAttribute('href')"), prefix + "/dots/");
      const compactLink = 'a.sheet-image-link[href="' + prefix + '/dots/compact-24/"]';
      assert.ok(await value(compactLink, ".getAttribute('aria-label').includes('Compact 24')"));
      assert.ok(await value('a.sheet-image-link[href="' + prefix + '/dots/large-72/"]', ".getAttribute('aria-label').includes('Large 72')"));
      assert.equal(await value(compact, ".disabled"), true);
      await click("#join");
      assert.equal(await isFocused(compact), true);
      assert.equal(await value("#join", ".disabled"), true);
      await click(compact);
      assert.equal(await value("#clear-choices-note", ".hidden"), false);
      await click("#cancel-choices");
      assert.equal(await value(compact, ".checked"), true);
      assert.equal(await isFocused("#join"), true);
      await click("#join");
      await click(compact);
      await click("#join");
      await status(removed);
      assert.equal(await isFocused("#choice-status"), true);
      assert.equal(await value(large, ".checked"), false);
      assert.deepEqual(await reads(), ["session", "read", ["edit", [], 1]]);
      await click(compactLink);
      await wait("location.pathname === " + JSON.stringify(prefix + "/dots/compact-24/") + " && document.querySelector('a[download]')", "localized detail destination");
      assert.equal(await value("a[download]", ".getAttribute('href')"), "/dots/assets/compact-24.pdf");
      if (locale) return;
      await browser.send("Page.navigate", {url});
      await status(removed);
      assert.equal(await value(compact, ".checked"), false);
      await click(compact);
      await chooseCountry("CA");
      await click("#opt-in");
      await click("#join");
      await status(enrolled);
      assert.deepEqual(await reads(), ["session", "read", ["join", ["compact-24"], 2]]);
    });
  }

  for (const [width, locale] of [[320, ""], [375, "de"], [390, "fr"], [1440, ""]]) {
    test("waitlist explains the cleared consent box after an email edit at " + width + " CSS px " + (locale || "en"), async () => {
      await open({width, locale, mode: "signed-out", size: "compact-24"});
      await chooseCountry("CA");
      await type("#inline-email", "visitor@example.test");
      await click("#opt-in");
      assert.equal(await value("#opt-in", ".checked"), true);
      assert.equal(await value("#opt-reset", ".hidden"), true);
      await type("#inline-email", "other@example.test");
      assert.equal(await value("#opt-in", ".checked"), false);
      assert.equal(await value("#inline-submit", ".disabled"), true);
      assert.equal(await value("#opt-reset", ".hidden"), false);
      assert.notEqual(await value("#opt-reset", ".textContent.trim()"), "");
      assert.equal(await value("#opt-reset", ".parentElement.getAttribute('role')"), "status");
      assert.equal(await browser.eval("return document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true);
      assert.equal(await browser.eval("const r = document.querySelector('#opt-reset').getBoundingClientRect(); return r.right <= document.documentElement.clientWidth && r.left >= 0"), true);
      await click("#opt-in");
      assert.equal(await value("#opt-reset", ".hidden"), true);
    });
  }

  test("waitlist blank edit preserves the saved country and can restore it on Cancel", async () => {
    await open();
    await click("#join");
    assert.equal(await value("#waitlist-country", ".value"), "CA");
    assert.equal(await value("#waitlist-country", ".options[0].disabled"), false);
    await chooseCountry("");
    await click("#join");
    await status("Your saved choices haven’t changed.");
    assert.ok(await isFocused("#waitlist-country"));
    assert.deepEqual(await reads(), ["session", "read"]);
    await click("#cancel-choices");
    assert.equal(await value("#waitlist-country", ".value"), "CA");
    assert.ok(await isFocused("#join"));
    await status("You've joined the waitlist for Compact 24.");
  });

  test("waitlist Country server rejection preserves the draft and requires an explicit corrected save", async () => {
    await open();
    await click("#join");
    await click(large);
    await chooseCountry("FR");
    await browser.eval('noteDotsBrowserTest.nextSave = {kind:"invalid-country"};');
    await click("#join");
    await status("Your saved choices haven’t changed.");
    assert.equal(await value("#waitlist-country-error", ".textContent"), "This country could not be saved. Choose a different country from the list.");
    assert.ok(await isFocused("#waitlist-country"));
    assert.equal(await value(large, ".checked"), true);
    assert.deepEqual(await reads(), ["session", "read", ["edit", ["compact-24", "large-72"], 1]]);
    await chooseCountry("US");
    assert.equal(await value("#waitlist-country-error", ".hidden"), true);
    assert.equal((await reads()).length, 3);
    await click("#join");
    await status("You've joined the waitlist for Compact 24 and Large 72.");
    assert.equal((await reads()).length, 4);
  });

  test("waitlist stale consent disables actions and moves focus to disclosure", async () => {
    await open({mode: "no-row", size: "compact-24"});
    await chooseCountry("CA");
    await click("#opt-in");
    await browser.eval(`noteDotsBrowserTest.nextSave = {kind:"stale-consent", consentRevision:"note-dots-v7"};`);
    await click("#join");
    await status("The waitlist terms changed. Reload this page to review them.");
    assert.equal(await isFocused("#waitlist-disclosure"), true);
    assert.equal(await value("#join", ".disabled"), true);
    assert.deepEqual(await reads(), ["session", "read", ["join", ["compact-24"], null]]);
    assert.equal(consentRevision, await value("#country-choice-form", ".dataset.consentRevision"));
  });

  test("waitlist failed removal retains the confirmed enrollment and focuses retry", async () => {
    await open();
    assert.equal(await value("#practice-return", ".hidden"), false);
    await browser.eval(`noteDotsBrowserTest.nextSave = {kind:"uncertain"};`);
    await click("#join");
    await click(compact);
    await click("#join");
    await status("Couldn't confirm your waitlist changes. Try again.");
    assert.equal(await isFocused("#join"), true);
    await click("#cancel-choices");
    await status("You've joined the waitlist for Compact 24.");
    assert.equal(await value(compact, ".checked"), true);
    assert.equal(await value("#practice-return", ".hidden"), true);
    assert.deepEqual(await reads(), ["session", "read", ["edit", [], 1]]);
  });

  test("waitlist incompatible or missing Country controller exposes refresh without writes", async () => {
    for (const mode of ["missing-controller", "old-controller"]) {
      await open({mode, size: "compact-24"});
      assert.equal(await value("#waitlist-update", ".hidden"), false);
      assert.equal(await value("#waitlist-update a", ".textContent"), "Reload this page to update your waitlist choices.");
      assert.equal(await value("#join", ".disabled"), true);
      assert.deepEqual(await reads(), []);
    }
  });

  test("waitlist actual Back Forward Cache rejects delayed verification", async () => {
    await open({mode: "delay-verify", size: "compact-24"});
    await send();
    await type("#inline-code", "123456");
    await click("#inline-submit");
    await wait("typeof noteDotsBrowserTest.resumeVerification === 'function'", "delayed verify barrier");
    await click(".inline-home");
    await wait("location.pathname === '/dots/' && document.readyState === 'complete'", "landing page");
    let cacheMiss;
    browser.on("Page.backForwardCacheNotUsed", event => { cacheMiss = event.notRestoredExplanations; });
    await browser.eval("setTimeout(() => history.back(), 0);");
    await wait("location.pathname === '/dots/waitlist/' && window.noteDotsBrowserTest?.pageShow !== null", "history traversal to the waitlist");
    assert.equal(await browser.eval("return noteDotsBrowserTest.pageShow;"), true,
      "pageshow.persisted from native history traversal: " + JSON.stringify(cacheMiss));
    await browser.eval("noteDotsBrowserTest.resumeVerification();");
    await wait("noteDotsBrowserTest.checkedAfterRestore === false", "retired verify guard");
    assert.equal(await value("#inline-code-step", ".hidden"), true);
    assert.equal(await value("#account-status", ".textContent"), "");
    assert.deepEqual(await reads(), ["session", "send", "verify", "session"]);
  });

  test("waitlist restored checkbox requires fresh activation", async () => {
    const {join} = require("./fixtures/note-dots-opt-in.json").requests;
    const email = "visitor@example.test";
    const failures = [];
    for (const mode of ["restore-out", "held-no-row"]) {
      const out = mode === "restore-out";
      const button = out ? "#inline-submit" : "#join";
      const startup = out ? ["session"] : ["session","read"];
      for (const probe of ["country", "direct", "synthetic", "country-choice-form", "inline-sign-in"]) {
        await open({mode, width:380, size:"compact-24"});
        if (!out) {
          await wait("typeof noteDotsBrowserTest.releaseRead === 'function'", "pending account lookup");
          await browser.eval("noteDotsBrowserTest.releaseRead()");
        }
        await wait(`(() => {
          const opt = document.querySelector('#opt-in');
          opt.scrollIntoView({block:"center", behavior:"instant"});
          const r = opt.getBoundingClientRect();
          return !opt.disabled && r.width > 0 && r.height > 0 && getComputedStyle(opt).visibility === "visible"
            && document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === opt;
        })()`, "visible, enabled signup checkbox");
        assert.equal(await value(compact, ".checked"), true);
        if (out) await type("#inline-email", email);
        if (probe === "country") await browser.eval("document.querySelector('#opt-in').checked = true");
        await chooseCountry("CA");
        if (probe === "country-choice-form" || probe === "inline-sign-in") {
          await click("label.opt span");
          assert.equal(await value(button, ".disabled"), false);
        }
        // Inject the restored property and force submission in the same task as reset.
        const before = await browser.eval(`
          const opt = document.querySelector("#opt-in");
          const button = document.querySelector("${button}");
          const probe = "${probe}";
          if (probe === "direct" || probe === "synthetic") opt.checked = true;
          if (probe === "synthetic") opt.dispatchEvent(new Event("change", {bubbles:true}));
          if (probe === "country-choice-form" || probe === "inline-sign-in") {
            document.getElementById(probe).reset();
            document.querySelector('${compact}').checked = true;
            document.querySelector("#waitlist-country").value = "CA";
            document.querySelector("#inline-email").value = "${email}";
          }
          const state = {disabled:button.disabled, checked:opt.checked};
          button.disabled = false;
          button.form.dispatchEvent(new Event("submit", {bubbles:true, cancelable:true}));
          return state;
        `);
        await browser.settle();
        try {
          if (probe !== "direct") assert.deepEqual(before, {disabled:true, checked:false});
          assert.deepEqual(await reads(), startup);
          assert.equal(await value("#opt-in", ".checked"), false);
          assert.equal(await value(button, ".disabled"), true);
        } catch (error) {
          failures.push([mode, probe, await reads(), error.stack]);
          continue;
        }
        if (out) await click("label.opt span");
        else {
          await browser.eval("document.querySelector('#opt-in').focus()");
          assert.ok(await isFocused("#opt-in"));
          const space = {key: " ", code: "Space", windowsVirtualKeyCode: 32};
          await browser.send("Input.dispatchKeyEvent", {type: "rawKeyDown", ...space});
          await browser.send("Input.dispatchKeyEvent", {type: "char", text: " ", unmodifiedText: " ", ...space});
          await browser.send("Input.dispatchKeyEvent", {type: "keyUp", ...space});
        }
        assert.equal(await value("#opt-in", ".checked"), true, mode + " " + probe + " activation");
        assert.equal(await value(button, ".disabled"), false);
        await click(button);
        if (out) {
          await wait("document.activeElement === document.querySelector('#inline-code')", "verification focus");
          await type("#inline-code", "123456");
          await click(button);
        }
        await status(statuses[0][1]);
        assert.equal(await value("#choice-status", ".getClientRects().length > 0"), true);
        assert.equal(await value("#opt-in", ".checked"), false);
        assert.deepEqual(await reads(), [...startup, ...(out ? ["send","verify","read"] : []), ["join",join.sizes,null]]);
        assert.deepEqual(await browser.eval("return noteDotsBrowserTest.details"),
          [...(out ? [["send",email],["verify",email,"123456"]] : []), ["save",join]]);
      }
    }
    assert.deepEqual(failures, []);
  });
}
