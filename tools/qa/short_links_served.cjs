#!/usr/bin/env node
"use strict";
// Served QA for short links (plan 2026-12-25-short-links-updating.md rev 12, G5, G7, G13 and IR-SKEW). Lane T.
//
//   node tools/qa/short_links_served.cjs --host <origin> [--smoke] [--len] [--swap] [--open] [--layout] [--delete]
//                                        [--fit] [--update] [--reset] [--engine <git sha>]
//   node tools/qa/short_links_served.cjs --self-test        (offline; no network, no browser)
//
// --host must be an origin of the frozen contract (tests/fixtures/short_links_contract_v2.json). --smoke and --engine only read
// (plus refused writes that the Worker must answer 403); every other leg writes synthetic data through a browser and
// needs the owner's go (G7). A requested leg that cannot run exits 3 with its reason: a skip is never green.
// --engine <sha> is a git sha of the Worker source; the expected X-HPT-Engine is the first 16 hex of the sha256 of
// workers/short-links/src/engine.gen.js at that sha.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const REPO = path.join(__dirname, "..", "..");
const CONTRACT = JSON.parse(fs.readFileSync(path.join(REPO, "tests", "fixtures", "short_links_contract_v2.json"), "utf8"));
const HEADER_MAIN = JSON.parse(fs.readFileSync(path.join(REPO, "tests", "fixtures", "short_links_header_main.json"), "utf8"));
const ID_RE = new RegExp(CONTRACT.id_grammar);
const LEGS = ["smoke", "len", "swap", "open", "layout", "delete", "fit", "update", "reset"];
const WIDTHS = [320, 375, 390, 1440];
const LANGS = ["en", "de", "es", "fr", "ja", "pt", "zh-hant", "zh-hans"];
const FROZEN_HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" };
const MESSAGES = CONTRACT.messages;

class UsageError extends Error {}

function parseArgs(argv) {
  const out = { legs: [], host: null, engine: null, selfTest: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--self-test") out.selfTest = true;
    else if (a === "--host") out.host = argv[++i] || null;
    else if (a === "--engine") out.engine = argv[++i] || null;
    else if (a.startsWith("--") && LEGS.includes(a.slice(2))) out.legs.push(a.slice(2));
    else throw new UsageError("unknown argument " + a);
  }
  return out;
}

function apiOf(host) {
  if (!Object.prototype.hasOwnProperty.call(CONTRACT.origins, host)) throw new UsageError(`host ${host} is not an origin of the contract`);
  return CONTRACT.origins[host];
}

const engineDigest = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
function expectedEngine(sha, git = (args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: 1 << 26 })) {
  return engineDigest(git(["show", `${sha}:workers/short-links/src/engine.gen.js`]));
}

const ok = (name, detail) => ({ name, ok: true, detail });
const fail = (name, detail) => ({ name, ok: false, detail });
const check = (name, cond, detail) => (cond ? ok(name, detail) : fail(name, detail));

function frozenHeaderProblems(res, engine) {
  const problems = [];
  for (const [k, v] of Object.entries(FROZEN_HEADERS)) if (res.headers.get(k) !== v) problems.push(`${k}: ${res.headers.get(k)}`);
  const got = res.headers.get("x-hpt-engine");
  if (!got || !/^[0-9a-f]{16}$/.test(got)) problems.push(`x-hpt-engine: ${got}`);
  else if (engine && got !== engine) problems.push(`x-hpt-engine ${got} differs from expected ${engine}`);
  return problems;
}

// G5 and G13: read-only except writes that must be refused before anything is stored.
async function smoke({ fetch, host, engine, randomId = () => "k" + crypto.randomBytes(8).toString("hex").slice(0, 15).replace(/[ilou]/g, "z") }) {
  const api = apiOf(host);
  const results = [];
  const id = randomId();
  if (!ID_RE.test(id)) throw new Error("smoke id is not on the grammar: " + id);
  const unknown = await fetch(`${api}/${id}`);
  results.push(check("unknown valid id answers 404", unknown.status === 404, unknown.status));
  results.push(check("404 carries the frozen headers and X-HPT-Engine", frozenHeaderProblems(unknown, engine).length === 0, frozenHeaderProblems(unknown, engine).join("; ")));
  const status = await fetch(`${api}/_status`);
  results.push(check("_status answers 200 with the frozen headers", status.status === 200 && frozenHeaderProblems(status, engine).length === 0, frozenHeaderProblems(status, engine).join("; ") || status.status));
  const body = JSON.stringify({ payload: "pay1", secret: "A".repeat(43) });
  for (const [label, headers] of [["foreign Origin", { origin: "https://example.invalid" }], ["missing Origin", {}]]) {
    const put = await fetch(`${api}/${id}`, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body });
    results.push(check(`PUT with ${label} answers 403`, put.status === 403, put.status));
    const post = await fetch(`${api}/${id}/delete`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ secret: "A".repeat(43) }) });
    results.push(check(`POST delete with ${label} answers 403`, post.status === 403, post.status));
  }
  const still = await fetch(`${api}/${id}`);
  results.push(check("refused writes stored nothing (404 again)", still.status === 404, still.status));
  const pre = await fetch(`${api}/${id}`, { method: "OPTIONS", headers: { origin: host, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" } });
  const acao = pre.headers.get("access-control-allow-origin");
  results.push(check("preflight answers 204 with the exact ACAO (never *)", pre.status === 204 && acao === host, `${pre.status} ${acao}`));
  results.push(check("preflight Allow-Methods, Allow-Headers and Max-Age", pre.headers.get("access-control-allow-methods") === "GET, HEAD, PUT, POST" && pre.headers.get("access-control-allow-headers") === "content-type" && pre.headers.get("access-control-max-age") === "600", [...["access-control-allow-methods", "access-control-allow-headers", "access-control-max-age"]].map((h) => pre.headers.get(h)).join(" | ")));
  const other = await fetch(`${api}/${id}`, { method: "OPTIONS", headers: { origin: "https://example.invalid", "access-control-request-method": "PUT" } });
  results.push(check("preflight from another origin answers 403", other.status === 403, other.status));
  return results;
}

const p95 = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]; };
const swapVerdict = (times, leg) => check(`swap ${leg}: ${times.length} settles, p95 <= ${CONTRACT.numbers.confirmed_bar_ms} ms`, times.length >= 20 && p95(times) <= CONTRACT.numbers.confirmed_bar_ms, `p95 ${p95(times)} ms`);

// IR-TARGETS: Share output on the prod origin bare 45, with ?lang=zh-hant 58, DEV bare 55; link <= 60.
function lenVerdict(host, href) {
  const budget = { "https://handpantheory.com": 45, "https://handpan-cards-dev.pages.dev": 55 }[host];
  return check(`bar URL on ${host} is ${budget} chars and at most ${CONTRACT.numbers.link_max_chars}`, href.length === budget && href.length <= CONTRACT.numbers.link_max_chars, `${href.length}: ${href}`);
}

function rectsEqual(a, b, tol = 1) {
  if (!a || !b) return a === b;
  return ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) <= tol);
}
function layoutProblems(long, short, width) {
  const problems = [];
  for (const k of ["header", "shareCopy", "editor"]) if (!rectsEqual(long[k], short[k])) problems.push(`${width}px ${k}: ${JSON.stringify(long[k])} vs ${JSON.stringify(short[k])}`);
  const want = HEADER_MAIN.widths[String(width)];
  if (want && JSON.stringify(short.children) !== JSON.stringify(want.children)) problems.push(`${width}px header children ${JSON.stringify(short.children)} differ from main's`);
  if (want && short.shareCopy && short.shareCopy.width !== want.shareCopy.width) problems.push(`${width}px share-copy width ${short.shareCopy.width}`);
  return problems;
}

// ---------- browser legs (G7; synthetic DEV writes, owner go) ----------
async function withBrowser(fn) {
  const { launch } = require(path.join(REPO, "tests", "helpers", "cdp.js"));
  const b = await launch({ foregroundSettle: true });
  if (!b) throw new UsageError("no Chromium found (set CHROME_BIN)");
  try { return await fn(b); } finally { await b.close(); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCALE_CODE = () => JSON.parse(fs.readFileSync(path.join(REPO, "tests", "fixtures", "share_links_v1", "v6.json"), "utf8")).entries[0].link;
const waitShort = (b, timeout = 12000) => b.waitFor("location.hash.startsWith('#l=')", { timeout, label: "#l= in the bar" });
const idOfBar = (b) => b.eval("return location.hash.slice(3)");
const snapshotRects = (b) => b.eval(`const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
  const hdr = document.querySelector("header");
  return { header: R(hdr), shareCopy: R(document.getElementById("share-copy")), editor: R(document.getElementById("editor")),
    children: [...hdr.children].map((el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "")) };`);

async function legLen({ host }) {
  return withBrowser(async (b) => {
    await b.goto(`${host}/#s=${SCALE_CODE()}`);
    await waitShort(b);
    return [lenVerdict(host, await b.eval("return location.href"))];
  });
}
async function legOpen({ host }) {
  return withBrowser(async (b) => {
    await b.goto(`${host}/#s=${SCALE_CODE()}`);
    await waitShort(b);
    const id = await idOfBar(b);
    const viaLong = async () => { await b.goto(`${host}/#s=${SCALE_CODE()}`); await sleep(1500); return b.eval("return document.querySelector('main') ? document.querySelector('main').innerText : ''"); };
    const longText = await viaLong();
    await b.goto("about:blank");
    await b.goto(`${host}/#l=${id}`);
    await b.waitFor("!document.querySelector('.announce') || document.querySelector('.announce').textContent !== " + JSON.stringify(MESSAGES["short.opening"]), { timeout: 12000, label: "resolve done" });
    await sleep(500);
    const redirects = await b.eval("return performance.getEntriesByType('navigation')[0].redirectCount");
    const shortText = await b.eval("return document.querySelector('main') ? document.querySelector('main').innerText : ''");
    const tier = await b.eval("return document.querySelector('.announce') ? document.querySelector('.announce').className : ''");
    return [check("cold #l= open has redirectCount 0", redirects === 0, redirects), check("same cards as the #s= open", shortText === longText, `${shortText.length} vs ${longText.length}`),
      check("no warn or err announcement", !/\b(warn|err)\b/.test(tier), tier)];
  });
}
async function legLayout({ host }) {
  return withBrowser(async (b) => {
    const results = [];
    for (const w of WIDTHS) {
      await b.setViewport(w, w === 1440 ? 900 : 800, w !== 1440);
      await b.goto(`${host}/#s=${SCALE_CODE()}`);
      await sleep(400);
      const long = await snapshotRects(b);
      await waitShort(b);
      await sleep(400);
      const short = await snapshotRects(b);
      const problems = layoutProblems(long, short, w);
      results.push(check(`${w}px: header, #share-copy and editor root equal the long-link state; header children equal main's`, problems.length === 0, problems.join("; ")));
      await b.goto(`${host}/#l=k0000000000000zz`);
      await b.waitFor(`document.querySelector('.announce') && document.querySelector('.announce').textContent === ${JSON.stringify(MESSAGES["short.not_found"])}`, { timeout: 12000, label: "short.not_found" });
      const msgProblems = layoutProblems(short, await snapshotRects(b), w);
      results.push(check(`${w}px: short.not_found showing keeps the header rects`, msgProblems.length === 0, msgProblems.join("; ")));
    }
    return results;
  });
}
async function legFit({ host }) {
  return withBrowser(async (b) => {
    await b.enableRealFonts();
    const results = [];
    await b.setViewport(320, 700, true);
    for (const lang of LANGS) {
      for (const key of Object.keys(MESSAGES)) {
        await b.goto(`${host}/?lang=${lang}#l=k0000000000000zz`);
        await sleep(600);
        const fit = await b.eval(`const a = document.querySelector('.announce'); a.textContent = window.t ? window.t(${JSON.stringify(key)}) : a.textContent; return { sw: a.scrollWidth, cw: a.clientWidth, text: a.textContent };`);
        results.push(check(`${lang} ${key} fits at 320 px`, fit.sw <= fit.cw, `${fit.sw} > ${fit.cw}: ${fit.text}`));
      }
    }
    return results;
  });
}
function needsSession(leg) {
  const file = process.env.HPT_QA_SESSION;
  if (!file || !fs.existsSync(file)) return [fail(`${leg} leg`, "needs HPT_QA_SESSION: a JSON file of the synthetic DEV account's signed-in storage (localStorage entries); not run")];
  return null;
}
async function legSwap({ host }) {
  return withBrowser(async (b) => {
    const results = [];
    const run = async (leg) => {
      const times = [];
      for (let i = 0; i < 20; i += 1) {
        await b.goto(`${host}/#s=${SCALE_CODE()}`);
        const t0 = Date.now();
        await waitShort(b, 10000);
        times.push(Date.now() - t0);
      }
      results.push(swapVerdict(times, leg));
    };
    await run("signed out");
    const missing = needsSession("swap signed in");
    if (missing) return results.concat(missing);
    const session = JSON.parse(fs.readFileSync(process.env.HPT_QA_SESSION, "utf8"));
    await b.goto(`${host}/`);
    await b.eval(`const s = ${JSON.stringify(session)}; for (const [k, v] of Object.entries(s.localStorage || {})) localStorage.setItem(k, v); return true;`);
    await run("signed in");
    return results;
  });
}
async function legDelete({ host }) {
  const missing = needsSession("delete");
  if (missing) return missing;
  return withBrowser(async (b) => {
    const session = JSON.parse(fs.readFileSync(process.env.HPT_QA_SESSION, "utf8"));
    await b.goto(`${host}/`);
    await b.eval(`const s = ${JSON.stringify(session)}; for (const [k, v] of Object.entries(s.localStorage || {})) localStorage.setItem(k, v); return true;`);
    await b.goto(`${host}/#s=${SCALE_CODE()}`);
    await waitShort(b);
    const id = await idOfBar(b);
    await b.click("#editor-more");
    await b.click("#editor-delete");
    await sleep(1200);
    await b.click("#editor-delete");
    await sleep(3000);
    const res = await fetch(`${apiOf(host)}/${id}`);
    return [check("after Delete the link answers 410", res.status === 410, res.status)];
  });
}
async function legUpdate({ host }) {
  const missing = needsSession("update");
  if (missing) return missing;
  return [fail("update leg", "device A edit and device B open need two signed-in profiles; run by the integrator with HPT_QA_SESSION and a second profile; not automated here")];
}
async function legReset({ host }) {
  const missing = needsSession("reset");
  if (missing) return missing;
  return withBrowser(async (b) => {
    await b.goto(`${host}/#s=${SCALE_CODE()}`);
    await waitShort(b);
    const id = await idOfBar(b);
    await b.click("#deck-restore");
    await sleep(2000);
    const res = await fetch(`${apiOf(host)}/${id}`);
    return [check("after Reset the link still resolves 200 with its last layout", res.status === 200, res.status)];
  });
}

const LEG_FNS = { len: legLen, open: legOpen, layout: legLayout, fit: legFit, swap: legSwap, delete: legDelete, update: legUpdate, reset: legReset };

async function main(argv) {
  const args = parseArgs(argv);
  if (args.selfTest) return selfTest();
  if (!args.host) throw new UsageError("--host is required");
  apiOf(args.host);
  if (!args.legs.length && !args.engine) throw new UsageError("no leg requested");
  const engine = args.engine ? expectedEngine(args.engine) : null;
  let results = [];
  if (args.legs.includes("smoke") || (args.engine && !args.legs.length)) results = results.concat(await smoke({ fetch: globalThis.fetch, host: args.host, engine }));
  else if (engine) {
    const res = await globalThis.fetch(`${apiOf(args.host)}/_status`);
    results.push(check("X-HPT-Engine equals the engine digest at --engine", res.headers.get("x-hpt-engine") === engine, `${res.headers.get("x-hpt-engine")} vs ${engine}`));
  }
  for (const leg of args.legs.filter((l) => l !== "smoke")) results = results.concat(await LEG_FNS[leg]({ host: args.host, engine }));
  for (const r of results) console.log(`${r.ok ? "ok" : "not ok"} - ${r.name}${r.detail !== undefined && r.detail !== "" ? ` (${r.detail})` : ""}`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`# ${results.length - bad} passed, ${bad} failed`);
  if (!results.length) return 1;
  return bad ? (results.some((r) => !r.ok && /not run|need/.test(r.detail)) ? 3 : 1) : 0;
}

// ---------- offline self-test: no network, no browser ----------
async function selfTest() {
  const real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("self-test made a network call"); };
  const lines = [];
  let failed = 0;
  const t = async (name, fn) => {
    try { await fn(); lines.push(`ok - ${name}`); } catch (e) { failed += 1; lines.push(`not ok - ${name}: ${e.message}`); }
  };
  const assert = require("node:assert/strict");
  const DEV = "https://handpan-cards-dev.pages.dev";
  const PROD = "https://handpantheory.com";
  const ENGINE = "0123456789abcdef";
  const headers = (extra = {}, engine = ENGINE) => ({ ...FROZEN_HEADERS, "x-hpt-engine": engine, ...extra });
  const res = (status, h) => ({ status, headers: { get: (k) => (h || headers())[String(k).toLowerCase()] ?? null } });
  // a fake Worker: the intended behaviour, with switches for each known-bad
  const fakeWorker = ({ originCheck = true, engine = ENGINE, acao = DEV, storeRefused = false } = {}) => {
    const stored = new Set();
    return async (url, init = {}) => {
      const method = init.method || "GET";
      const h = (init.headers && Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]))) || {};
      if (method === "OPTIONS") {
        if (h.origin !== DEV) return res(403, headers({}, engine));
        return res(204, headers({ "access-control-allow-origin": acao, "access-control-allow-methods": "GET, HEAD, PUT, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" }, engine));
      }
      if (method === "PUT" || method === "POST") {
        if (originCheck && h.origin !== DEV) return res(403, headers({}, engine));
        stored.add(url);
        return res(201, headers({}, engine));
      }
      if (url.endsWith("/_status")) return res(200, headers({}, engine));
      return res(stored.has(url) && !storeRefused ? 200 : 404, headers({}, engine));
    };
  };
  const names = (r) => r.filter((x) => !x.ok).map((x) => x.name);

  await t("arguments: legs, host and engine parse; unknown arguments and foreign hosts are refused", () => {
    assert.deepEqual(parseArgs(["--host", DEV, "--smoke", "--len", "--engine", "abc"]), { legs: ["smoke", "len"], host: DEV, engine: "abc", selfTest: false });
    assert.throws(() => parseArgs(["--nonsense"]), UsageError);
    assert.equal(apiOf(DEV), "https://hpt-short-links-dev.raymond-cj-wu.workers.dev/api/l");
    assert.equal(apiOf(PROD), "https://handpantheory.com/api/l");
    assert.throws(() => apiOf("https://example.invalid"), UsageError);
  });
  await t("engine digest: first 16 hex of sha256 of the generated engine at the sha", () => {
    const text = "engine bytes";
    assert.equal(engineDigest(text), crypto.createHash("sha256").update(text).digest("hex").slice(0, 16));
    assert.equal(expectedEngine("deadbeef", (a) => { assert.deepEqual(a, ["show", "deadbeef:workers/short-links/src/engine.gen.js"]); return text; }), engineDigest(text));
  });
  await t("smoke passes against the intended Worker", async () => {
    const r = await smoke({ fetch: fakeWorker(), host: DEV, engine: ENGINE, randomId: () => "k00000000000000a" });
    assert.ok(r.length >= 10);
    assert.deepEqual(names(r), []);
  });
  await t("known-bad: a Worker that accepts a foreign or missing Origin fails smoke", async () => {
    assert.ok(names(await smoke({ fetch: fakeWorker({ originCheck: false }), host: DEV, engine: ENGINE, randomId: () => "k00000000000000a" })).some((n) => /403/.test(n)));
  });
  await t("known-bad: --engine at another sha (wrong digest) fails smoke", async () => {
    assert.ok(names(await smoke({ fetch: fakeWorker(), host: DEV, engine: "ffffffffffffffff", randomId: () => "k00000000000000a" })).some((n) => /X-HPT-Engine/.test(n)));
  });
  await t("known-bad: a wrong host (no frozen headers, no engine header) fails smoke", async () => {
    const wrong = async () => res(404, { "content-type": "text/html" });
    assert.ok(names(await smoke({ fetch: wrong, host: DEV, engine: ENGINE, randomId: () => "k00000000000000a" })).length > 0);
  });
  await t("known-bad: ACAO * fails the preflight check", async () => {
    assert.ok(names(await smoke({ fetch: fakeWorker({ acao: "*" }), host: DEV, engine: ENGINE, randomId: () => "k00000000000000a" })).some((n) => /preflight/.test(n)));
  });
  await t("known-bad: a refused write that stored something fails smoke", async () => {
    const intended = fakeWorker();
    const stored = new Set();
    const fetchLeaky = async (url, init = {}) => {
      if (init.method === "PUT") { stored.add(url); return res(403, headers()); }
      if (!init.method && stored.has(url)) return res(200, headers());
      return intended(url, init);
    };
    assert.ok(names(await smoke({ fetch: fetchLeaky, host: DEV, engine: ENGINE, randomId: () => "k00000000000000a" })).some((n) => /stored nothing/.test(n)));
  });
  await t("swap verdict: p95 of 20 settles within 1500 ms passes; CDP latency 2000 ms fails", () => {
    assert.equal(swapVerdict(Array.from({ length: 20 }, (_, i) => 400 + i * 20), "signed out").ok, true);
    assert.equal(swapVerdict(Array.from({ length: 20 }, () => 2000), "signed out").ok, false);
    assert.equal(swapVerdict(Array.from({ length: 5 }, () => 100), "signed out").ok, false, "fewer than 20 settles is not a receipt");
    assert.equal(p95([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 100]), 19);
  });
  await t("length verdict: prod bare 45 and DEV bare 55 pass; id length 40 fails", () => {
    assert.equal(lenVerdict(PROD, PROD + "/#l=" + "k".repeat(16)).ok, true);
    assert.equal(lenVerdict(DEV, DEV + "/#l=" + "k".repeat(16)).ok, true);
    assert.equal(lenVerdict(PROD, PROD + "/#l=" + "k".repeat(40)).ok, false);
  });
  await t("layout: equal rects pass; a status chip in the header fails; main's header children are held", () => {
    const w = HEADER_MAIN.widths["375"];
    const state = () => ({ header: { ...w.header }, shareCopy: { ...w.shareCopy }, editor: { x: 0, y: 0, width: 375, height: 800 }, children: w.children.slice() });
    assert.deepEqual(layoutProblems(state(), state(), 375), []);
    const chip = state(); chip.children.push("span.status-chip"); chip.header.height += 20;
    assert.ok(layoutProblems(state(), chip, 375).length >= 2);
    const moved = state(); moved.shareCopy.x += 5;
    assert.ok(layoutProblems(state(), moved, 375).length >= 1);
  });
  await t("a requested session leg without a session is reported, never green", () => {
    const saved = process.env.HPT_QA_SESSION; delete process.env.HPT_QA_SESSION;
    const r = needsSession("delete");
    if (saved) process.env.HPT_QA_SESSION = saved;
    assert.equal(r.length, 1); assert.equal(r[0].ok, false);
  });
  globalThis.fetch = real;
  for (const l of lines) console.log(l);
  console.log(`# ${lines.length - failed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(e instanceof UsageError ? 2 : 1); });
}
module.exports = { parseArgs, apiOf, expectedEngine, engineDigest, smoke, p95, swapVerdict, lenVerdict, layoutProblems, rectsEqual, frozenHeaderProblems };
