// Lane T, frozen contract and server oracle (plan 2026-12-25-short-links-updating.md rev 12, 6.1 and 10 "Lane T").
//
// Oracle rules: the literals below are copied from the plan's 6.1 table, never read back out of the fixture or a module.
// tests/fixtures/short_links_contract_v2.json is held to them; the A14 alphabet is derived from the encoder in
// src/engine/share.js and held against the link corpus; the scenario fixture is replayed through the in-memory
// server model (tests/helpers/short_links_model.js), which lane A (stub server), lane S (Worker store) and
// tools/sync/check-short-links-local.sh (Postgres runner) also replay.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.join(__dirname, "..");
const APP_ROOT = process.env.HPFC_APP_ROOT ? path.resolve(process.env.HPFC_APP_ROOT) : REPO;
const FIX = path.join(REPO, "tests", "fixtures");
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(...p), "utf8"));
const CONTRACT = readJson(FIX, "short_links_contract_v2.json");

function loadEngine() {
  const sb = { console, URL, URLSearchParams, TextEncoder, TextDecoder, structuredClone, btoa, atob };
  vm.createContext(sb);
  for (const m of ["core", "voicing", "layout", "naming", "select", "share"]) {
    const file = path.join(APP_ROOT, "src", "engine", m + ".js");
    vm.runInContext(fs.readFileSync(file, "utf8"), sb, { filename: file });
  }
  sb.HPE.core.PROFILE_ENABLED = true;
  return sb.HPE;
}
const HPE = loadEngine();
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

test("SL-CONTRACT: prefix, grammars, origins, numbers, messages equal plan 6.1", () => {
  assert.equal(CONTRACT.short_prefix, "#l=");
  assert.equal(CONTRACT.id_grammar, "^[0-9a-hjkmnp-tv-z]{16}$");
  assert.equal(CONTRACT.secret_grammar, "^[A-Za-z0-9_-]{43}$");
  assert.deepEqual(CONTRACT.origins, {
    "https://handpantheory.com": "https://handpantheory.com/api/l",
    "https://handpan-cards-dev.pages.dev": "https://hpt-short-links-dev.raymond-cj-wu.workers.dev/api/l",
  });
  assert.deepEqual(CONTRACT.numbers, {
    link_max_chars: 60, confirmed_bar_ms: 1500, settle_debounce_ms: 400, put_timeout_ms: 4000, put_attempts: 3,
    put_backoff_ms: [500, 1000], resolve_timeout_ms: 8000, adopt_items_per_put: 20,
    queued_account_deletes: "no count cap and no age limit", payload_max: 4096, body_max_bytes: 8192,
    local_store_max_records: 1000, local_store_max_bytes: 262144, per_ip_daily_creates: 200,
    per_account_daily_creates: 500, per_account_daily_payload_changes: 5000, global_daily_creates: 20000,
    sign_out_flush_ms: 2000, worker_per_ip_per_60s: { put: 60, delete: 20, resolve: 120 },
  });
  assert.deepEqual(CONTRACT.messages, {
    "short.opening": "Opening shared scale…",
    "short.not_found": "This short link does not exist.",
    "short.deleted": "This link was deleted.",
    "short.unavailable": "Could not open this short link right now. Check your connection and reload.",
    "short.full": "Short links are paused on this device. Long links still work.",
  });
  assert.deepEqual(CONTRACT.response_headers, {
    "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer",
    "X-HPT-Engine": "first 16 hex of sha256(engine.gen.js)",
  });
  for (const origin of Object.keys(CONTRACT.origins)) {
    assert.ok((origin + "/" + CONTRACT.short_prefix + "0".repeat(16)).length <= 60, origin);
  }
});

test("SL-CONTRACT: the DEV API URL is a literal, not a placeholder", () => {
  const dev = CONTRACT.origins["https://handpan-cards-dev.pages.dev"];
  assert.ok(!/[<>{}]/.test(dev), dev);
  assert.match(dev, /^https:\/\/hpt-short-links-dev\.[a-z0-9-]+\.workers\.dev\/api\/l$/);
});

test("SL-CONTRACT: device and account reply tables", () => {
  const put = CONTRACT.device_put.replies.map((r) => [r.status, r.code || (r.body && r.body.state) || null]);
  assert.deepEqual(put, [[201, "created"], [200, "updated"], [200, "same"], [403, "FORBIDDEN"], [403, "ADOPTED"], [409, "ID_TAKEN"],
    [410, "DELETED"], [422, "INVALID_PAYLOAD"], [413, null], [429, null], [503, "STORE_DOWN"], [503, "ISSUE_CLOSED"]]);
  assert.deepEqual(CONTRACT.device_delete.replies.map((r) => r.status), [200, 403, 422, 429, 503]);
  assert.deepEqual(CONTRACT.resolve.replies.map((r) => r.status), [200, 404, 410, 429, 503]);
  assert.deepEqual(CONTRACT.account_rpcs.short_link_scale_delete.replies.map((r) => r.state), ["deleted", "live", "moved"]);
  assert.deepEqual(CONTRACT.account_rpcs.short_link_scale_put.replies.map((r) => r.state), ["ok", "deleted", "limit", "closed"]);
  assert.deepEqual(CONTRACT.account_rpcs.short_link_scale_put.probe_mode.replies.map((r) => r.state), ["ok", "deleted", "limit"]);
  assert.equal(CONTRACT.account_rpcs.pull, "GET rest/v1/saved_scales?select=scale_id,rev,record,deleted,deleted_at&...  (main's syncRemotePages select plus deleted_at); no other read");
});

test("SL-CONTRACT: every 6.5 record kind has a frozen field list", () => {
  const f = CONTRACT.records;
  assert.equal(f.key_prefix, "hpfc.short-links.v1:");
  assert.deepEqual(f.link.fields, ["kind", "tie", "id", "secret", "at", "state"]);
  assert.deepEqual(f.link.states, ["active", "delete-only", "deleting"]);
  assert.deepEqual(f.confirmed.fields, ["kind", "tie", "id", "at"]);
  assert.deepEqual(f.intent.fields, ["kind", "tie", "userId", "rid", "tabId", "at"]);
  assert.deepEqual(f.deleted_tie.fields, ["kind", "tie", "at"]);
  assert.deepEqual(f.account_delete.fields, ["kind", "userId", "tie", "rid", "at"]);
  assert.deepEqual(f.observed_tombstone.fields, ["kind", "userId", "rid", "rev", "deletedAt", "ties"]);
  assert.deepEqual(f.sync_removal.fields, ["kind", "tie", "rid", "userId", "at"]);
  assert.equal(f.confirmed.max_per_tie, 8);
});

test("SL-HASH-VECTOR: the frozen encoding hashes the 43 ASCII bytes of the secret", () => {
  const v = CONTRACT.secret_hash.vector;
  assert.equal(v.secret, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
  assert.match(v.secret, new RegExp(CONTRACT.secret_grammar));
  assert.equal(v.digest, "ea866a757e4c38babfa8127cbe9a409d3e1f93a00ff1488ff735fcf917afffd0");
  assert.equal(sha256(Buffer.from(v.secret, "ascii")), v.digest);
  const decoded = Buffer.from(v.secret, "base64url");
  assert.deepEqual([...decoded], Array.from({ length: 32 }, (_, i) => i));
  assert.equal(CONTRACT.secret_hash.known_bad_decoded_bytes_digest, "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd");
  assert.equal(sha256(decoded), CONTRACT.secret_hash.known_bad_decoded_bytes_digest);
  assert.notEqual(v.digest, CONTRACT.secret_hash.known_bad_decoded_bytes_digest);
  assert.equal(CONTRACT.secret_hash.sql, "encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')");
});

// A14: the code alphabet. Derived from the encoder, never typed from the fixture.
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const corpusLinks = () => {
  const links = [];
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) for (const e of readJson(FIX, "share_links_v1", `v${n}.json`).entries) links.push(e.link);
  const guided = JSON.stringify(readJson(FIX, "scale_pages_v1.json")).match(/"(B\/[^"]*grid-rim[^"]*)"/);
  links.push(guided[1]);
  return links;
};
function derivedAlphabet() {
  const chars = new Set(BASE64URL);
  const names = [];
  let every = "";
  for (let c = 0x20; c < 0x7f; c += 1) every += String.fromCharCode(c);
  names.push(every, "é中\u{1f3b5}", "a b");
  for (const link of corpusLinks()) {
    const r = HPE.share.decode(link);
    assert.equal(r.ok, true, link);
    for (const c of link) chars.add(c);
    const again = HPE.share.encode(r.value);
    assert.equal(again.ok, true, link);
    for (const c of again.value) chars.add(c);
    for (const name of names) {
      const named = JSON.parse(JSON.stringify(r.value));
      named.options.name = name;
      const out = HPE.share.encode(named);
      if (out.ok) for (const c of out.value) chars.add(c);
    }
  }
  return [...chars].sort().join("");
}

test("A14: the fixture's alphabet equals the alphabet derived from the encoder and the corpus", () => {
  const derived = derivedAlphabet();
  assert.equal([...CONTRACT.a14.chars].sort().join(""), derived);
  assert.equal(new Set(CONTRACT.a14.chars).size, CONTRACT.a14.chars.length, "no repeated character");
  for (const c of "-._~%+/*(),;") assert.ok(derived.includes(c), c);
  for (const c of ` !"#$&'<=>?@[\\]^\`{|}:`) assert.ok(!derived.includes(c), JSON.stringify(c));
});

const a14Regex = (chars) => new RegExp("^[" + chars.replace(/[\\\]^-]/g, "\\$&") + "]+$");

test("A14: every corpus code matches the alphabet, and dropping any used character breaks some code", () => {
  const re = a14Regex(CONTRACT.a14.chars);
  const links = corpusLinks();
  assert.ok(links.length >= 100, "corpus size " + links.length);
  for (const link of links) assert.match(link, re);
  const used = new Set(links.join(""));
  for (const drop of used) {
    const weaker = a14Regex([...CONTRACT.a14.chars].filter((c) => c !== drop).join(""));
    assert.ok(links.some((l) => !weaker.test(l)), `dropping ${JSON.stringify(drop)} breaks no corpus code`);
  }
});

const SAMPLE_EXPECT = {
  canonical_v6: ["ok", true, "accepted"],
  canonical_v7_neotone: ["ok", true, "accepted"],
  canonical_v8: ["ok", true, "accepted"],
  canonical_v11_guided: ["ok", true, "accepted"],
  older_encoder_v4: ["ok", true, "accepted"],
  over_cap: ["BAD_NOTE", true, "refused"],
  bad_checksum: ["BAD_NOTE", true, "accepted"],
  needs_newer_app: ["NEEDS_NEWER_APP", true, "accepted"],
  outside_a14_alphabet: ["BAD_NOTE", false, "refused"],
  a14_alphabet_undecodable: ["BAD_NOTE", true, "accepted"],
};

test("SL-SAMPLES: each sample decodes on main as labelled and is classified by the SQL check", () => {
  const re = a14Regex(CONTRACT.a14.chars);
  assert.deepEqual(CONTRACT.samples.map((s) => s.label), Object.keys(SAMPLE_EXPECT));
  for (const s of CONTRACT.samples) {
    const [decode, inAlphabet, sql] = SAMPLE_EXPECT[s.label];
    const res = HPE.share.decode(s.code);
    assert.equal(res.ok ? "ok" : res.code, decode, s.label);
    assert.equal(s.decode, decode, s.label);
    assert.equal(re.test(s.code), inAlphabet, s.label);
    assert.equal(s.in_a14_alphabet, inAlphabet, s.label);
    assert.equal(s.length, s.code.length, s.label);
    const sqlVerdict = s.code.length <= 4096 && re.test(s.code) ? "accepted" : "refused";
    assert.equal(sqlVerdict, sql, s.label);
    assert.equal(s.sql, sql, s.label);
  }
  const bySample = Object.fromEntries(CONTRACT.samples.map((s) => [s.label, s]));
  assert.equal(bySample.over_cap.length, 4097);
  assert.deepEqual(bySample.needs_newer_app.worker, { status: 422, code: "NEEDS_NEWER_APP" });
  const v4 = HPE.share.decode(bySample.older_encoder_v4.code);
  assert.notEqual(HPE.share.encode(v4.value).value, bySample.older_encoder_v4.code, "older-encoder sample is not canonical today");
  assert.equal(bySample.canonical_v6.code, HPE.share.encode(HPE.share.decode(bySample.canonical_v6.code).value).value);
});

// ---------- the scenario fixture and the server model ----------
const Model = require("./helpers/short_links_model.js");
const SCEN = readJson(FIX, "short_links_scenarios_v1.json");

// The SQL-* ids of plan 10 (lane S's list), typed here from the plan, never read from the fixture.
const SQL_IDS = ["SQL-HASH", "SQL-PUT", "SQL-RESERVE", "SQL-ONE-LINK", "SQL-RESET-LIVE", "SQL-GUARD", "SQL-DELETE-RACE", "SQL-DELETE-LIVE",
  "SQL-PUSH-REPLY", "SQL-DELETE-MOVED", "SQL-PROBE", "SQL-REVIVE-NEW", "SQL-ADOPT", "SQL-ADOPT-RACE", "SQL-ISOLATION", "SQL-ACCOUNT-GONE",
  "SQL-BUDGET", "SQL-GRANTS"];

test("SL-SCENARIOS: the fixture holds every SQL-* case of plan 10 by id, and its count is stated", () => {
  const have = new Set(SCEN.scenarios.map((s) => s.sql_case));
  const missing = SQL_IDS.filter((id) => !have.has(id));
  assert.deepEqual(missing, [], "missing SQL-* ids: " + missing.join(", "));
  assert.deepEqual([...have].filter((id) => !SQL_IDS.includes(id)), [], "unknown sql_case");
  assert.equal(SCEN.scenario_count, SCEN.scenarios.length);
  assert.equal(new Set(SCEN.scenarios.map((s) => s.id)).size, SCEN.scenarios.length, "scenario ids are unique");
  assert.ok(SCEN.scenarios.length >= SQL_IDS.length);
  assert.deepEqual(SCEN.sql_cases, SQL_IDS);
});

test("SL-SCENARIOS: the named legs exist (SQL-PROBE a to f and both races, reservation, W5, D17 refusals, global counter)", () => {
  const ids = new Set(SCEN.scenarios.map((s) => s.id));
  for (const id of ["SQL-PROBE-a", "SQL-PROBE-b", "SQL-PROBE-c", "SQL-PROBE-d", "SQL-PROBE-e", "SQL-PROBE-f", "SQL-PROBE-race-probe-first",
    "SQL-PROBE-race-delete-first", "SQL-PROBE-reservation", "SQL-DELETE-LIVE-no-row-null", "SQL-DELETE-LIVE-no-row-dated", "SQL-DELETE-MOVED-a",
    "SQL-DELETE-MOVED-b", "SQL-DELETE-MOVED-c", "SQL-DELETE-RACE-create-first", "SQL-DELETE-RACE-delete-first", "SQL-PUSH-REPLY-rows",
    "SQL-PUSH-REPLY-cap", "SQL-PUSH-REPLY-rate", "SQL-PUSH-REPLY-roundtrip", "SQL-BUDGET-global", "SQL-BUDGET-issue-closed",
    "SQL-PROBE-closed", "SQL-PROBE-global-counter", "SQL-PROBE-budget-all-or-nothing", "SQL-GUARD-tombstone-before-hash"]) {
    assert.ok(ids.has(id), id);
  }
});

test("SL-SCENARIOS: secrets and hashes follow the frozen encoding; the vector is the contract's", () => {
  assert.equal(SCEN.secrets.VEC.secret, CONTRACT.secret_hash.vector.secret);
  assert.equal(SCEN.secrets.VEC.hash, CONTRACT.secret_hash.vector.digest);
  for (const [name, s] of Object.entries(SCEN.secrets)) {
    assert.match(s.secret, new RegExp(CONTRACT.secret_grammar), name);
    assert.equal(s.hash, sha256(Buffer.from(s.secret, "ascii")), name);
  }
});

for (const scenario of SCEN.scenarios) {
  test(`SL-MODEL: ${scenario.id} (${scenario.sql_case})`, () => {
    assert.deepEqual(Model.replayScenario(SCEN, scenario), []);
  });
}

// Known-bads of the model (plan 10): each switch must make the named scenario fail, so the scenario can tell the rule.
const MODEL_BADS = [
  ["ignoreRuleL", "SQL-DELETE-LIVE-revived"],
  ["ignoreDeletedAt", "SQL-DELETE-MOVED-a"],
  ["compareRev", "SQL-DELETE-MOVED-b"],
  ["skipRuleG", "SQL-GUARD-deleted-and-missing"],
  ["probeKillsWithoutEvidence", "SQL-PROBE-b"],
  ["probeKillsStale", "SQL-PROBE-d"],
  ["noReservation", "SQL-PROBE-reservation"],
  ["probeIgnoresBreaker", "SQL-PROBE-closed"],
  ["probeNoGlobal", "SQL-PROBE-global-counter"],
  ["probePartial", "SQL-PROBE-budget-all-or-nothing"],
  ["hashFirst", "SQL-GUARD-tombstone-before-hash"],
];
for (const [bad, id] of MODEL_BADS) {
  test(`SL-MODEL known-bad ${bad} fails ${id}`, () => {
    const scenario = SCEN.scenarios.find((s) => s.id === id);
    assert.ok(scenario, id);
    assert.deepEqual(Model.replayScenario(SCEN, scenario), []);
    assert.notDeepEqual(Model.replayScenario(SCEN, scenario, { bad: [bad] }), [], `${bad} passes ${id}`);
  });
}

test("SL-MODEL: push_scales answers deleted_at as an ISO string with a sub-millisecond part, and the pull honours select= (D17, V2)", async () => {
  const stub = Model.createStub({ users: SCEN.users, scales: SCEN.scales });
  const R = SCEN.scales.R;
  const call = async (fn, body, as = "U") => (await stub.fetch("https://db.example.test/rest/v1/rpc/" + fn, { method: "POST", headers: { authorization: "Bearer user:" + as }, body: JSON.stringify(body) })).json();
  assert.deepEqual(await call("push_scales", { rows: [{ scale_id: R, base_rev: null, record: { n: 1 }, deleted: false }] }), [{ scale_id: R, rev: 1, deleted_at: null }]);
  const [tomb] = await call("push_scales", { rows: [{ scale_id: R, base_rev: 1, record: null, deleted: true }] });
  assert.match(tomb.deleted_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{4,6}\+00:00$/);
  assert.ok(!/0\+00:00$/.test(tomb.deleted_at), "trailing zeros trimmed like to_jsonb");
  const pull = await (await stub.fetch("https://db.example.test/rest/v1/saved_scales?select=scale_id,rev,deleted,deleted_at", { headers: { authorization: "Bearer user:U" } })).json();
  assert.deepEqual(pull, [{ scale_id: R, rev: 2, deleted: true, deleted_at: tomb.deleted_at }]);
  const narrow = await (await stub.fetch("https://db.example.test/rest/v1/saved_scales?select=scale_id,rev", { headers: { authorization: "Bearer user:U" } })).json();
  assert.deepEqual(narrow, [{ scale_id: R, rev: 2 }]);
  const noauth = await stub.fetch("https://db.example.test/rest/v1/saved_scales?select=scale_id", {});
  assert.equal(noauth.status, 401);
});

test("SL-MODEL: the fetch stub answers the 6.1 device routes with the frozen replies and headers", async () => {
  const stub = Model.createStub({ users: SCEN.users, scales: SCEN.scales, engine: "0123456789abcdef" });
  const api = CONTRACT.origins["https://handpan-cards-dev.pages.dev"];
  const id = "k000000000000001";
  const secret = SCEN.secrets.S1.secret;
  const put = (body, path = id) => stub.fetch(`${api}/${path}`, { method: "PUT", body: JSON.stringify(body) });
  const r1 = await put({ payload: "pay1", secret });
  assert.equal(r1.status, 201);
  assert.deepEqual(await r1.json(), { id, state: "created" });
  assert.equal(r1.headers.get("Cache-Control"), "no-store");
  assert.equal(r1.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(r1.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(r1.headers.get("X-HPT-Engine"), "0123456789abcdef");
  assert.deepEqual(await (await put({ payload: "pay2", secret })).json(), { id, state: "updated" });
  assert.deepEqual(await (await put({ payload: "pay2", secret })).json(), { id, state: "same" });
  assert.equal((await put({ payload: "pay3", secret: SCEN.secrets.S2.secret })).status, 403);
  assert.equal((await put({ payload: "bad!", secret })).status, 422);
  assert.equal((await put({ payload: "pay1", secret: "short" })).status, 422);
  assert.equal((await stub.fetch(`${api}/${id}`)).status, 200);
  assert.deepEqual(await (await stub.fetch(`${api}/${id}`)).json(), { v: 1, payload: "pay2" });
  assert.equal((await stub.fetch(`${api}/k000000000000002`)).status, 404);
  assert.equal((await stub.fetch(`${api}/not-an-id`)).status, 404);
  assert.deepEqual(await (await stub.fetch(`${api}/_status`)).json(), { issue_open: true, cap_hit_on: null });
  assert.equal((await stub.fetch(`${api}/${id}/delete`, { method: "POST", body: JSON.stringify({ secret }) })).status, 200);
  assert.equal((await stub.fetch(`${api}/${id}`)).status, 410);
  assert.equal((await put({ payload: "pay1", secret })).status, 410);
  assert.equal((await put({ payload: "pay1", secret: SCEN.secrets.S2.secret })).status, 410);
  assert.equal((await stub.fetch(`${api}/${id}/delete`, { method: "POST", body: JSON.stringify({ secret: SCEN.secrets.S2.secret }) })).status, 200);
  assert.equal((await put({ payload: "x".repeat(9000), secret })).status, 413);
});

// ---------- main's header, measured from origin/main (plan 10, IR-TARGETS SL-LAYOUT fixture) ----------
test("SL-LAYOUT fixture: main's header child list and rects at 320, 375, 390 and 1440", () => {
  const h = readJson(FIX, "short_links_header_main.json");
  assert.deepEqual(Object.keys(h.widths), ["320", "375", "390", "1440"]);
  const html = fs.readFileSync(path.join(APP_ROOT, "index.html"), "utf8");
  const block = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));
  for (const w of Object.keys(h.widths)) {
    const d = h.widths[w];
    assert.deepEqual(d.children, ["div.hrow", "input#share-url", "nav#decks.decks", "p#saved-status", "button#saved-temporary-use.mode"]);
    assert.deepEqual(d.hrowChildren, ["button#share-copy.mode", "h1", "button#settings-trigger.mode"]);
    for (const c of d.children) assert.ok(block.includes(c.includes("#") ? `id="${c.split("#")[1].split(".")[0]}"` : `class="${c.split(".")[1]}"`), c);
    for (const r of [d.header, d.shareCopy, d.addState.header, d.addState.editor]) {
      assert.ok(r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0, w);
    }
    assert.equal(d.shareCopy.width, 44, w);
    assert.equal(d.shareDisabled, false);
    assert.equal(d.hash, "#s=6/(");
    assert.equal(d.addState.hash, "#add");
    assert.ok(d.header.x + d.header.width <= Number(w), w);
  }
  assert.equal(h.long_link, readJson(FIX, "share_links_v1", "v6.json").entries[0].link);
});

// ---------- served QA scripts: their offline self-tests (never a network host; plan G5, G7, G7b) ----------
const { spawnSync } = require("node:child_process");
for (const [script, minimum] of [["short_links_served.cjs", 12], ["short_links_ga_capture.cjs", 8]]) {
  test(`SL-QA: tools/qa/${script} --self-test passes offline, with its known-bads`, () => {
    const r = spawnSync(process.execPath, [path.join(REPO, "tools", "qa", script), "--self-test"], { encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const okLines = r.stdout.split("\n").filter((l) => l.startsWith("ok - "));
    assert.ok(okLines.length >= minimum, `only ${okLines.length} ok lines`);
    assert.ok(okLines.some((l) => /known-bad/.test(l)), "no known-bad case");
    assert.ok(!/not ok/.test(r.stdout), r.stdout);
    assert.match(r.stdout, new RegExp(`# ${okLines.length} passed, 0 failed`));
  });
}

test("SL-QA: a served leg that cannot run, or a host outside the contract, exits non-zero", () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(REPO, "tools", "qa", "short_links_served.cjs"), ...args], { encoding: "utf8", timeout: 20000, env: { ...process.env, HPT_QA_SESSION: "" } });
  assert.equal(run("--host", "https://example.invalid", "--smoke").status, 2);
  assert.equal(run("--smoke").status, 2);
  assert.equal(run("--host", "https://handpantheory.com").status, 2);
  assert.equal(run("--bogus").status, 2);
});
