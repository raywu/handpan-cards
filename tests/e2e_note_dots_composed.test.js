"use strict";

const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {readFileSync} = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {test} = require("node:test");
const {APP_READY_EXPR, assertNoUncaught, findBrowser, launch} = require("./helpers/cdp.js");

const root = process.env.NOTE_DOTS_PUBLISHED_ROOT || path.join(__dirname, "..");
const email = "waitlist-owner@example.test";
const version = "note-dots-v6";
const countryRevision = "note-dots-country-v1";
const access = "isolated-waitlist-access";
const sizes = ['compact-24', 'large-72'];
const compact = 'input[name="size"][value="compact-24"]';

async function input(browser, selector, value) {
  await browser.eval(`
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', {bubbles: true}));
  `);
}

async function chooseCountry(browser, code) {
  await browser.eval(`
    const country = document.querySelector("#waitlist-country");
    country.value = ${JSON.stringify(code)};
    country.dispatchEvent(new Event("change", {bubbles:true}));
  `);
}

async function click(browser, selector) {
  await browser.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'});`);
  await browser.click(selector);
}

test("Note Dots composed Account joins, clears and rejoins through exact operation RPCs", {skip: !findBrowser()}, async () => {
  const candidate = readFileSync(path.join(root, "dots/waitlist/index.html"), "utf8");
  const digest = candidate.match(/<script data-note-dots-account-sha256="([a-f0-9]{64})">\n([\s\S]+?)<\/script>/);
  assert.ok(digest, "the route ships the real composed Account");
  assert.equal(createHash("sha256").update(digest[2]).digest("hex"), digest[1]);

  const user = {id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email};
  const auth = [];
  const operations = [];
  const tickets = new Map();
  const receipts = new Map();
  const receiptReads = [];
  const invalidCountryReads = [];
  const errors = [];
  const measurementRequests = [];
  let row = null;
  let origin;
  let browser;

  function json(response, body) {
    response.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(body));
  }

  async function requestBody(request) {
    const bytes = [];
    for await (const chunk of request) bytes.push(chunk);
    return JSON.parse(Buffer.concat(bytes).toString());
  }

  const server = http.createServer(async (request, response) => {
    try {
      const {pathname} = new URL(request.url, origin);
      if (pathname === "/dots/waitlist/") {
        const binding = /^const SYNC_ORIGINS = .*;$/gm;
        assert.equal(Array.from(candidate.matchAll(binding)).length, 1);
        // The only changed production byte region is the local fixture provider binding.
        const html = candidate.replace(binding, () =>
          "const SYNC_ORIGINS = " + JSON.stringify({"127.0.0.1": {url: origin, key: "fixture-only"}}) + ";");
        return response.writeHead(200, {"content-type": "text/html; charset=utf-8"}).end(html);
      }
      if (pathname === "/" || pathname === "/dots/") {
        return response.writeHead(200, {"content-type": "text/html; charset=utf-8"})
          .end(readFileSync(path.join(root, pathname, "index.html")));
      }
      if (pathname === "/auth/v1/otp" || pathname === "/auth/v1/verify") {
        assert.equal(request.method, "POST");
        const body = await requestBody(request);
        assert.equal(body.email, email);
        auth.push(pathname);
        if (pathname.endsWith("/otp")) {
          if (auth.filter(route => route === pathname).length === 2)
            return response.writeHead(429, { "content-type": "application/json" }).end("{}");
          return json(response, {});
        }
        assert.equal(body.token, "123456");
        return json(response, {user, access_token: access, refresh_token: "fixture-refresh", expires_in: 3600});
      }
      if (pathname === "/auth/v1/user") {
        assert.equal(request.headers.authorization, "Bearer " + access);
        return json(response, user);
      }
      if (pathname.startsWith("/rest/v1/rpc/note_dots_")) {
        assert.equal(request.method, "POST");
        assert.equal(request.headers.authorization, "Bearer " + access);
        const data = await requestBody(request);
        if (pathname.endsWith("_enrollment_country")) {
          assert.deepEqual(data, {});
          return json(response, {kind: "ready", row, open: true, consentRevision: version, countryRequired: true, countryDisclosureRevision: countryRevision});
        }
        if (pathname.endsWith("_issue_country")) {
          if (data.request.countryCode === "FR" && !row) {
            invalidCountryReads.push(data.request.countryCode);
            return json(response, {kind: "invalid-country"});
          }
          const operationId = "00000000-0000-4000-8000-" + String(tickets.size + 1).padStart(12, "0");
          tickets.set(operationId, data.request);
          return json(response, {kind: "issued", operationId});
        }
        if (pathname.endsWith("_receipt_country")) {
          receiptReads.push(data.operation_id);
          return json(response, {kind: "saved", row: receipts.get(data.operation_id)});
        }
        assert.ok(pathname.endsWith("_apply_country"), "no unexpected RPC");
        assert.deepEqual(data.request, tickets.get(data.operation_id));
        assert.equal(data.request.consentRevision, version);
        assert.equal(data.request.expectedVersion, row?.version ?? null);
        operations.push(data.request);
        row = {sizes: data.request.sizes, version: (row?.version ?? 0) + 1, consentRevision: version,
          countryCode: data.request.countryCode, countryDisclosureRevision: data.request.countryDisclosureRevision};
        receipts.set(data.operation_id, row);
        if (operations.length === 1) return response.writeHead(503).end();
        return json(response, {kind: "saved", row});
      }
      if (pathname === "/dots/waitlist-analytics.js") {
        const source = readFileSync(path.join(root, pathname), "utf8");
        const productionGuard = 'location.origin !== "https://handpantheory.com" || navigator.webdriver';
        assert.ok(source.includes(productionGuard), "enable measurement only in this intercepted fixture");
        const fixture = source.replace(productionGuard, `location.origin !== ${JSON.stringify(origin)}`)
          .replace("https://www.googletagmanager.com/gtag/js?id=", origin + "/__qa/gtag.js?id=");
        return response.writeHead(200, {"content-type": "text/javascript"}).end(fixture);
      }
      if (pathname === "/__qa/gtag.js") {
        measurementRequests.push(request.url);
        return response.writeHead(200, {"content-type": "text/javascript"}).end("");
      }
      const match = /^(?:\/dots\/(?:(?:language|waitlist(?:-country-[0-9a-f]{64})?)\.js|[\w-]+\.css|assets\/[\w.-]+)|\/brand\/[\w.-]+|\/fonts\/[\w.-]+)$/.test(pathname);
      if (!match) return response.writeHead(404).end();
      const type = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp"};
      return response.writeHead(200, {"content-type": type[path.extname(pathname)] || "application/octet-stream"})
        .end(readFileSync(path.join(root, pathname)));
    } catch (error) {
      errors.push(error);
      response.writeHead(500).end();
    }
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    origin = "http://127.0.0.1:" + server.address().port;
    browser = await launch({foregroundSettle: true});
    await browser.setViewport(380, 850, true);
    const measurementEvents = () => browser.eval(
      'return (window.dataLayer || []).filter(entry => entry[0] === "event").map(entry => [entry[1], entry[2]])'
    );
    const measuredPage = {page_location: origin + "/dots/waitlist/", page_referrer: origin};
    await browser.send("Page.navigate", {url: origin + "/dots/waitlist/?size=compact-24&q=synthetic-canary#fixture-fragment"});
    await browser.waitFor('location.pathname === "/dots/waitlist/" && document.readyState === "complete" && document.querySelector("#inline-sign-in")?.hidden === false',
      {label: "fresh signed-out waitlist"});
    assert.deepEqual(await measurementEvents(), [], "unrecognized browser query and hash never load the tag");
    assert.deepEqual(measurementRequests, []);
    const currentDestinations = await browser.eval('return [...document.forms].map(form => form.action)');
    assert.deepEqual(currentDestinations, [measuredPage.page_location, measuredPage.page_location]);

    const destinations = await browser.eval('return [...document.forms].map(form => form.action)');
    assert.deepEqual(destinations, [measuredPage.page_location, measuredPage.page_location],
      "enhanced form collection cannot read query or fragment from either form destination");
    assert.deepEqual(await browser.eval("return indexedDB.databases();"), [], "opening waitlist does not create a durable collection");
    assert.deepEqual(auth, []);
    await browser.eval(`
      navigator.locks.request("handpan-cards:saved-scales:v1", () => new Promise(resolve => {
        window.releaseSavedTestLock = resolve;
      }));
    `);
    await browser.waitFor('typeof window.releaseSavedTestLock === "function"', { label: "held saved-store lock" });
    try {
      assert.equal(await browser.eval('return document.querySelector("#opt-in").checked'), false);
      assert.equal(await browser.eval('return document.querySelector("#inline-submit").disabled'), true);
      await click(browser, "#opt-in");
      await input(browser, "#inline-email", email);
      await click(browser, "#inline-submit");
      await browser.waitFor('!document.querySelector("#waitlist-retry").hidden', { label: "retry after Send timeout" });
      assert.deepEqual(auth, []);
    } finally {
      await browser.eval("window.releaseSavedTestLock();");
    }
    await click(browser, "#waitlist-retry");
    await browser.waitFor('!document.querySelector("#inline-sign-in").hidden', { label: "signed-out form after Retry" });
    assert.deepEqual(auth, []);
    await browser.send("Page.navigate", {url: origin + "/"});
    await browser.waitFor(`(${APP_READY_EXPR}) && !!document.querySelector("#settings-trigger")`, {label: "ready Practice entry"});
    if (await browser.eval('return !!document.querySelector("#ftue-skip")?.getClientRects().length;')) {
      await click(browser, "#ftue-skip");
    }
    await click(browser, "#settings-trigger");
    await browser.waitFor('!document.querySelector("#settings-panel").hidden');
    await click(browser, "#res-note-dots");
    await browser.waitFor('location.pathname === "/dots/" && document.readyState === "complete"');
    await click(browser, ".hero .waitlist-entry");
    await browser.waitFor('document.readyState === "complete" && !document.querySelector("#inline-sign-in").hidden');
    if (!await browser.eval(`return document.querySelector(${JSON.stringify(compact)}).checked;`)) await click(browser, compact);
    assert.equal(await browser.eval('return document.querySelector("#opt-in").checked'), false);
    assert.equal(await browser.eval('return document.querySelector("#inline-submit").disabled'), true);
    await click(browser, "#opt-in");
    await input(browser, "#inline-email", email);
    await click(browser, "#inline-submit");
    await browser.waitFor('!document.querySelector("#inline-code-step").hidden');
    await browser.eval("const now = Date.now; Date.now = () => now() + 61000;");
    await click(browser, "#inline-resend");
    await browser.waitFor(`document.querySelector("#inline-status").textContent.includes("Couldn't send a code")`);
    assert.equal(await browser.eval('return document.querySelector("#inline-code-step").hidden;'), false);
    await input(browser, "#inline-code", "123456");
    await click(browser, "#inline-submit");
    await browser.waitFor('document.querySelector("#choice-status").textContent === "Your email is verified."');
    assert.equal(tickets.size, 0);
    await chooseCountry(browser, "FR");
    await click(browser, "#join");
    await browser.waitFor('document.querySelector("#waitlist-country-error").textContent === "This country could not be saved. Choose a different country from the list."',
      {label: "typed RPC rejection is shown on the country picker"});
    assert.deepEqual(invalidCountryReads, ["FR"]);
    assert.equal(tickets.size, 0);
    assert.equal(operations.length, 0);
    assert.equal(await browser.eval('return document.activeElement.id;'), "waitlist-country");
    assert.equal(await browser.eval('return document.querySelector("#join").disabled;'), true);
    await chooseCountry(browser, "CA");
    await click(browser, "#join");
    await browser.waitFor('document.querySelector("#choice-status").textContent.includes("joined the waitlist")');
    await browser.eval(`
      window.composedNoteDotsRestored = null;
      addEventListener("pageshow", event => { window.composedNoteDotsRestored = event.persisted; });
    `);
    await click(browser, ".inline-home");
    await browser.waitFor('location.pathname === "/dots/" && document.readyState === "complete"');
    let cacheMiss;
    browser.on("Page.backForwardCacheNotUsed", event => { cacheMiss = event.notRestoredExplanations; });
    await browser.eval("setTimeout(() => history.back(), 0);");
    await browser.waitFor('location.pathname === "/dots/waitlist/" && document.readyState === "complete"');
    assert.equal(await browser.eval("return window.composedNoteDotsRestored;"), true,
      "composed Account permits native cache restoration: " + JSON.stringify(cacheMiss));
    await browser.waitFor('document.querySelector("#choice-status").textContent.includes("joined the waitlist")');
    assert.equal(operations.length, 1, "history restore does not resubmit enrollment");
    assert.deepEqual(await measurementEvents(), [
      ["page_view", measuredPage], ["note_dots_waitlist_join", measuredPage],
    ], "accepted operation receipt emits once, including after history restore");
    await click(browser, "#join");
    await click(browser, compact);
    await click(browser, "#join");
    await browser.waitFor('document.querySelector("#choice-status").textContent.includes("no longer")');
    assert.equal((await measurementEvents()).length, 2, "leaving produces no conversion");
    await click(browser, compact);
    await chooseCountry(browser, "FR");
    await click(browser, "#opt-in");
    await click(browser, "#join");
    await browser.waitFor('document.querySelector("#choice-status").textContent.includes("joined the waitlist")');
    assert.deepEqual(await measurementEvents(), [
      ["page_view", measuredPage], ["note_dots_waitlist_join", measuredPage], ["note_dots_waitlist_join", measuredPage],
    ], "explicit rejoin from a versioned empty row is a second conversion");
    assert.ok(measurementRequests.length > 0, "loader exercised through the fixture-only transport");
    assert.ok(measurementRequests.every(url => url === "/__qa/gtag.js?id=G-QTYWB2HSSV"));
    assert.deepEqual(auth, ["/auth/v1/otp", "/auth/v1/otp", "/auth/v1/verify"]);
    assert.deepEqual(operations, [
      {action: "join", emailOptIn:true, locale:"en", sizes: sizes.slice(0, 1), consentRevision: version, expectedVersion: null, countryCode: "CA", countryDisclosureRevision: countryRevision},
      {action: "edit", sizes: [], consentRevision: version, expectedVersion: 1, countryCode: null, countryDisclosureRevision: null},
      {action: "join", emailOptIn:true, locale:"en", sizes: sizes.slice(0, 1), consentRevision: version, expectedVersion: 2, countryCode: "FR", countryDisclosureRevision: countryRevision},
    ]);
    await browser.waitFor('document.querySelector("#practice-return")?.hidden === false', {label: "joined action"});
    await click(browser, "#practice-return");
    await browser.waitFor('location.pathname === "/" && document.readyState === "complete" && !!document.querySelector("#settings-trigger")');
    assert.equal(tickets.size, 3);
    assert.deepEqual(receiptReads, [[...tickets.keys()][0]]);
    assert.equal(errors.length, 0, String(errors[0] || ""));
    assertNoUncaught();
  } finally {
    if (browser) await browser.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
});
