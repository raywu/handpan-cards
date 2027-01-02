#!/usr/bin/env node
"use strict";
// G7b (plan 2026-12-25-short-links-updating.md rev 12, IR-GA). Lane T.
//
//   node tools/qa/short_links_ga_capture.cjs [--gtag-file <path>]     real gtag.js, every GA hit answered locally
//   node tools/qa/short_links_ga_capture.cjs --self-test              offline; no network, no browser
//
// Runs the app from this tree as https-less http://handpantheory.com (every request to that host is fulfilled from the repo by
// the browser's own request interception, and /api/l by the short-link model of tests/helpers/short_links_model.js), with the
// real gtag.js (fetched from Google, or --gtag-file). Preconditions are asserted first: navigator.webdriver === false and
// analyticsAllowed() === true; if either cannot hold the script prints `no_capture` and exits 3 (the owner-gated GA4 DebugView
// fallback). Every */g/collect* request is fulfilled with 204 and recorded, so no hit leaves the machine. It fails on a hit that
// carries the short id, `#l=`, `/api/l`, the payload or any hash in page_location, and on more than one page_view per load.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const REPO = path.join(__dirname, "..", "..");
const HOST = "handpantheory.com";
const ORIGIN = `http://${HOST}`;
const COLLECT_RE = /\/g\/collect|\/j\/collect|\/collect\?/;

function parseHit(request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const lines = (request.postData || "").split("\n").filter(Boolean);
  const events = lines.length ? lines.map((l) => Object.fromEntries(new URLSearchParams(l).entries())) : [{}];
  return { url: request.url, params, events: events.map((e) => ({ ...params, ...e })), raw: request.url + "\n" + (request.postData || "") };
}

// per-load verdict over the recorded hits; `secrets` are strings that must appear in no hit (the id and the payload)
function analyze(loads, secrets) {
  const problems = [];
  for (const load of loads) {
    let pageViews = 0;
    for (const hit of load.hits.map(parseHit)) {
      for (const ev of hit.events) {
        if (ev.en === "page_view") pageViews += 1;
        const loc = ev.dl || "";
        if (loc.includes("#") || /\/api\/l|#l=|#s=/.test(loc)) problems.push(`${load.name}: page_location ${loc} carries a hash or route`);
        if (loc && loc !== `${ORIGIN}/` && !loc.startsWith(`${ORIGIN}/`)) problems.push(`${load.name}: page_location ${loc} is not the origin and path`);
      }
      for (const s of secrets) if (s && decodeURIComponent(hit.raw).includes(s)) problems.push(`${load.name}: a hit carries ${s.slice(0, 12)}...`);
      if (/#l=|%23l%3D|\/api\/l/.test(hit.raw)) problems.push(`${load.name}: a hit carries #l= or /api/l`);
    }
    if (pageViews > 1) problems.push(`${load.name}: ${pageViews} page_view events in one load`);
    if (!load.hits.length) problems.push(`${load.name}: no GA hit recorded (the capture saw nothing)`);
  }
  return problems;
}

function preconditionProblems(state) {
  const problems = [];
  if (state.webdriver !== false) problems.push(`navigator.webdriver is ${state.webdriver}`);
  if (state.analyticsAllowed !== true) problems.push(`analyticsAllowed() is ${state.analyticsAllowed}`);
  return problems;
}

const mime = (f) => (f.endsWith(".html") ? "text/html; charset=utf-8" : f.endsWith(".js") ? "text/javascript" : f.endsWith(".svg") ? "image/svg+xml" : f.endsWith(".json") ? "application/json" : f.endsWith(".png") ? "image/png" : f.endsWith(".woff2") ? "font/woff2" : "application/octet-stream");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function capture({ gtagFile }) {
  const { launch } = require(path.join(REPO, "tests", "helpers", "cdp.js"));
  const Model = require(path.join(REPO, "tests", "helpers", "short_links_model.js"));
  const SCEN = JSON.parse(fs.readFileSync(path.join(REPO, "tests", "fixtures", "short_links_scenarios_v1.json"), "utf8"));
  const stub = Model.createStub({ users: SCEN.users, scales: SCEN.scales });
  const code = JSON.parse(fs.readFileSync(path.join(REPO, "tests", "fixtures", "share_links_v1", "v6.json"), "utf8")).entries[0].link;
  const id = "k" + crypto.randomBytes(8).toString("hex").slice(0, 15).replace(/[ilou]/g, "z");
  await stub.fetch(`${require(path.join(REPO, "tests", "fixtures", "short_links_contract_v2.json")).origins["https://handpantheory.com"]}/${id}`, { method: "PUT", body: JSON.stringify({ payload: code, secret: "A".repeat(43) }) });
  const b = await launch({ foregroundSettle: true });
  if (!b) return { noCapture: "no Chromium found (set CHROME_BIN)" };
  const loads = [];
  let current = null;
  try {
    await b.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    b.on("Fetch.requestPaused", async (p) => {
      const { requestId, request } = p; const url = new URL(request.url);
      const fulfill = (status, body, type) => b.send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "Content-Type", value: type }, { name: "Access-Control-Allow-Origin", value: "*" }], body: Buffer.from(body).toString("base64") });
      try {
        if (COLLECT_RE.test(request.url)) { if (current) current.hits.push({ url: request.url, postData: request.postData }); return void (await b.send("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders: [{ name: "Access-Control-Allow-Origin", value: "*" }] })); }
        if (url.hostname === HOST && url.pathname.startsWith("/api/l/")) {
          const r = await stub.fetch(request.url, { method: request.method, body: request.postData, headers: request.headers });
          return void (await fulfill(r.status, await r.text(), "application/json"));
        }
        if (url.hostname === HOST) {
          const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
          const file = path.resolve(REPO, rel);
          if (!file.startsWith(REPO + path.sep) || !fs.existsSync(file)) return void (await fulfill(404, "", "text/plain"));
          return void (await fulfill(200, fs.readFileSync(file), mime(file)));
        }
        if (/googletagmanager\.com\/gtag\/js/.test(request.url)) {
          if (gtagFile) return void (await fulfill(200, fs.readFileSync(gtagFile), "text/javascript"));
          return void (await b.send("Fetch.continueRequest", { requestId }));
        }
        return void (await fulfill(204, "", "text/plain"));
      } catch (e) { try { await b.send("Fetch.failRequest", { requestId, errorReason: "Failed" }); } catch (e2) { /* page gone */ } }
    });
    const precondition = async () => ({ webdriver: await b.eval("return navigator.webdriver"), analyticsAllowed: await b.eval("return typeof analyticsAllowed === 'function' ? analyticsAllowed() : null") });
    const load = async (name, hash, after) => {
      current = { name, hits: [] };
      loads.push(current);
      await b.goto(`${ORIGIN}/${hash}`);
      await sleep(3500);
      if (after) await after();
      await sleep(2500);
    };
    await b.goto(`${ORIGIN}/`);
    const pre = preconditionProblems(await precondition());
    if (pre.length) return { noCapture: pre.join("; ") };
    await load("boot at #l=", `#l=${id}`);
    await load("boot at #s=, then the swap", `#s=${code}`, async () => { await b.waitFor("location.hash.startsWith('#l=')", { timeout: 10000, label: "swap" }); });
    await load("Share after the swap", `#s=${code}`, async () => { await b.waitFor("location.hash.startsWith('#l=')", { timeout: 10000, label: "swap" }); await b.click("#share-copy"); });
    return { loads, secrets: [id, code] };
  } finally { await b.close(); }
}

async function selfTest() {
  const real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("self-test made a network call"); };
  const assert = require("node:assert/strict");
  const lines = []; let failed = 0;
  const t = async (name, fn) => { try { await fn(); lines.push(`ok - ${name}`); } catch (e) { failed += 1; lines.push(`not ok - ${name}: ${e.message}`); } };
  const ID = "k000000000000001", CODE = "6/(D3)_A3/*x/abcdef";
  const hit = (ev) => ({ url: `https://www.google-analytics.com/g/collect?v=2&tid=G-TEST&en=${ev.en}&dl=${encodeURIComponent(ev.dl)}`, postData: "" });
  const good = () => [{ name: "boot", hits: [hit({ en: "page_view", dl: `${ORIGIN}/` }), hit({ en: "share_copy", dl: `${ORIGIN}/` })] }];
  await t("intended hits pass", () => assert.deepEqual(analyze(good(), [ID, CODE]), []));
  await t("known-bad: page_location is location.href (carries the hash)", () => {
    const loads = [{ name: "boot", hits: [hit({ en: "page_view", dl: `${ORIGIN}/#l=${ID}` })] }];
    assert.ok(analyze(loads, [ID, CODE]).some((p) => /hash or route/.test(p)));
  });
  await t("known-bad: an injected extra page_view fails", () => {
    const loads = [{ name: "boot", hits: [hit({ en: "page_view", dl: `${ORIGIN}/` }), hit({ en: "page_view", dl: `${ORIGIN}/` })] }];
    assert.ok(analyze(loads, [ID, CODE]).some((p) => /2 page_view/.test(p)));
  });
  await t("known-bad: the id in an event parameter fails", () => {
    const loads = [{ name: "boot", hits: [{ url: `https://www.google-analytics.com/g/collect?v=2&en=share_copy&dl=${encodeURIComponent(ORIGIN + "/")}&ep.id=${ID}`, postData: "" }] }];
    assert.ok(analyze(loads, [ID, CODE]).some((p) => /carries/.test(p)));
  });
  await t("known-bad: a hit in a POST body is read too", () => {
    const loads = [{ name: "boot", hits: [{ url: "https://www.google-analytics.com/g/collect?v=2", postData: `en=page_view&dl=${encodeURIComponent(ORIGIN + "/#l=" + ID)}` }] }];
    assert.ok(analyze(loads, [ID, CODE]).length >= 1);
  });
  await t("an empty capture is a failure, never a pass", () => assert.ok(analyze([{ name: "boot", hits: [] }], [ID]).some((p) => /no GA hit/.test(p))));
  await t("preconditions: webdriver true or analyticsAllowed false means no_capture", () => {
    assert.deepEqual(preconditionProblems({ webdriver: false, analyticsAllowed: true }), []);
    assert.equal(preconditionProblems({ webdriver: true, analyticsAllowed: true }).length, 1);
    assert.equal(preconditionProblems({ webdriver: false, analyticsAllowed: false }).length, 1);
    assert.equal(preconditionProblems({ webdriver: false, analyticsAllowed: null }).length, 1);
  });
  await t("parseHit reads the query and a newline-separated POST body", () => {
    const h = parseHit({ url: "https://x.test/g/collect?v=2&dl=a", postData: "en=page_view&dl=b\nen=scroll&dl=c" });
    assert.deepEqual(h.events.map((e) => e.en), ["page_view", "scroll"]);
  });
  globalThis.fetch = real;
  for (const l of lines) console.log(l);
  console.log(`# ${lines.length - failed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

async function main(argv) {
  if (argv.includes("--self-test")) return selfTest();
  const gi = argv.indexOf("--gtag-file");
  const res = await capture({ gtagFile: gi >= 0 ? argv[gi + 1] : null });
  if (res.noCapture) { console.log(`no_capture: ${res.noCapture}`); return 3; }
  const problems = analyze(res.loads, res.secrets);
  for (const l of res.loads) console.log(`# ${l.name}: ${l.hits.length} hits`);
  for (const p of problems) console.log(`not ok - ${p}`);
  console.log(problems.length ? `# ${problems.length} problems` : "ok - no leaking hit, at most one page_view per load");
  return problems.length ? 1 : 0;
}
if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
module.exports = { analyze, parseHit, preconditionProblems };
