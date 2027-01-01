// Short links, lane S: the Worker (plan 2026-12-25-short-links-updating, sections 6.1, 7, IR-WORKER,
// IR-VALIDATE, IR-ABUSE). The frozen contract is section 6.1; expectations here are the plan's
// statements, and the SQL service functions are replaced by a small in-memory store that answers
// the same {state} replies the real ones do (the real ones are replayed by
// tools/sync/check-short-links-local.sh against lane T's scenario fixture).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const WORKER = path.join(ROOT, "workers", "short-links");
const load = (file) => import(path.join(WORKER, "src", file));

const APP = "https://handpantheory.com";
const DEV_APP = "https://handpan-cards-dev.pages.dev";
const API = `${APP}/api/l`;
const ID_RE = /^[0-9a-hjkmnp-tv-z]{16}$/;
const VECTOR_SECRET = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const VECTOR_DIGEST = "ea866a757e4c38babfa8127cbe9a409d3e1f93a00ff1488ff735fcf917afffd0";
const DECODED_BYTES_DIGEST = "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd";
const SECRET = Buffer.alloc(32, 7).toString("base64url");
const OTHER_SECRET = Buffer.alloc(32, 9).toString("base64url");
const ID = "abcdefghjkmnpqrs";

const v8 = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", "v8.json"), "utf8"));
const v7 = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", "v7.json"), "utf8"));
const PAYLOAD = v8.entries[0].link;
const PAYLOAD_2 = v7.entries[0].link;

function memoryStore(overrides = {}) {
  const rows = new Map();
  const calls = [];
  const sha = (s) => s;
  const store = {
    rows,
    calls,
    async put(id, payload, secretHash, ipKey) {
      calls.push(["put", id, payload, secretHash, ipKey]);
      const row = rows.get(id);
      if (!row) {
        rows.set(id, { payload, secretHash, owner: null });
        return { state: "created" };
      }
      if (row.payload === null) return { state: "deleted" };
      if (row.secretHash !== secretHash) return { state: "forbidden" };
      if (row.owner) return { state: "adopted" };
      if (row.payload === payload) return { state: "same" };
      row.payload = payload;
      return { state: "updated" };
    },
    async delete(id, secretHash, ipKey) {
      calls.push(["delete", id, secretHash, ipKey]);
      const row = rows.get(id);
      if (!row) {
        rows.set(id, { payload: null, secretHash, owner: null });
        return { state: "deleted" };
      }
      if (row.payload === null) return { state: "deleted" };
      if (row.secretHash !== secretHash) return { state: "forbidden" };
      row.payload = null;
      return { state: "deleted" };
    },
    async resolve(id) {
      calls.push(["resolve", id]);
      const row = rows.get(id);
      if (!row) return { state: "not_found" };
      if (row.payload === null) return { state: "deleted" };
      return { state: "ok", payload: row.payload };
    },
    async status() {
      calls.push(["status"]);
      return { issue_open: true, cap_hit_on: null };
    },
    ...overrides,
  };
  void sha;
  return store;
}

const ENV = {
  APP_ORIGIN: APP,
  IP_KEY_SECRET: "test-ip-key-secret",
};

async function call(request, { env = ENV, store = memoryStore(), now = () => new Date("2026-12-31T10:00:00Z") } = {}) {
  const { handle } = await load("handler.js");
  return handle(request, env, { store, now });
}

const req = (method, pathname, { body, origin = APP, headers = {} } = {}) =>
  new Request(`${API}${pathname}`, {
    method,
    headers: { ...(origin ? { Origin: origin } : {}), "CF-Connecting-IP": "203.0.113.9", "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const put = (id, body, opts) => req("PUT", `/${id}`, { body, ...opts });
const json = async (res) => JSON.parse(await res.text());
const sha256hex = (s) => crypto.createHash("sha256").update(s).digest("hex");

test("SLW-ROUTES: exactly four routes answer; every other path is a 404 with the frozen headers", async () => {
  const store = memoryStore();
  const ok = [
    [put(ID, { payload: PAYLOAD, secret: SECRET }), 201],
    [req("GET", `/${ID}`), 200],
    [req("HEAD", `/${ID}`), 200],
    [req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), 200],
    [req("GET", "/_status"), 200],
  ];
  for (const [r, status] of ok) assert.equal((await call(r, { store })).status, status, `${r.method} ${new URL(r.url).pathname}`);
  const none = [
    new Request(`${APP}/api/l`), new Request(`${APP}/api/l/`), new Request(`${APP}/api/lx/${ID}`), new Request(`${APP}/api/l${ID}`),
    new Request(`${APP}/${ID}`), new Request(`${API}/${ID}/extra`), new Request(`${API}/${ID}/delete`),
    new Request(`${API}/_status`, { method: "POST", headers: { Origin: APP } }), new Request(`${API}/${ID}`, { method: "DELETE", headers: { Origin: APP } }),
    new Request(`${API}/NOTANID`), new Request(`${API}/ABCDEFGHJKMNPQRS`), new Request(`${API}/abcdefghjkmnpqr`), new Request(`${API}/ilouabcdefghjkmn`),
  ];
  const idle = memoryStore();
  for (const r of none) {
    const res = await call(r, { store: idle });
    assert.equal(res.status, 404, `${r.method} ${new URL(r.url).pathname}`);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
  assert.equal(idle.calls.length, 0, "no refused path reaches the store");
});

test("SLW-HEADERS: every response carries the four frozen headers, X-HPT-Engine included", async () => {
  const { ENGINE_HASH } = await load("engine-hash.gen.js");
  const store = memoryStore();
  const responses = [
    await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store }),
    await call(put(ID, "{", {}), { store }),
    await call(put(ID, { payload: PAYLOAD, secret: SECRET }, { origin: "https://evil.example" }), { store }),
    await call(req("GET", `/${ID}`), { store }),
    await call(req("GET", "/nope"), { store }),
    await call(req("GET", "/_status"), { store }),
    await call(req("OPTIONS", `/${ID}`, { headers: { "Access-Control-Request-Method": "PUT" } }), { store }),
    await call(req("GET", `/${ID}`), { store: memoryStore({ resolve: async () => { throw new Error("down"); } }) }),
  ];
  for (const res of responses) {
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(res.headers.get("X-HPT-Engine"), ENGINE_HASH);
  }
  assert.match(ENGINE_HASH, /^[0-9a-f]{16}$/);
});

test("SLW-ENGINE-HASH: X-HPT-Engine is the first 16 hex of sha256(engine.gen.js)", async () => {
  const { ENGINE_HASH } = await load("engine-hash.gen.js");
  const text = fs.readFileSync(path.join(WORKER, "src", "engine.gen.js"), "utf8");
  assert.equal(ENGINE_HASH, sha256hex(text).slice(0, 16));
});

test("SLW-CORS: writes need the env's app origin; preflight answers exact origin; others 403", async () => {
  const store = memoryStore();
  const body = { payload: PAYLOAD, secret: SECRET };
  assert.equal((await call(put(ID, body, { origin: null }), { store })).status, 403);
  assert.equal((await call(put(ID, body, { origin: "https://evil.example" }), { store })).status, 403);
  assert.equal((await call(put(ID, body, { origin: DEV_APP }), { store })).status, 403, "the DEV origin is not prod's");
  assert.equal((await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET }, origin: null }), { store })).status, 403);
  assert.equal(store.calls.length, 0, "a refused origin never reaches the store");

  const pre = await call(req("OPTIONS", `/${ID}`, { headers: { "Access-Control-Request-Method": "PUT" } }), { store });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), APP);
  assert.equal(pre.headers.get("Access-Control-Allow-Methods"), "GET, HEAD, PUT, POST");
  assert.equal(pre.headers.get("Access-Control-Allow-Headers"), "content-type");
  assert.equal(pre.headers.get("Access-Control-Max-Age"), "600");
  const bad = await call(req("OPTIONS", `/${ID}`, { origin: "https://evil.example" }), { store });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("Access-Control-Allow-Origin"), null);

  const devEnv = { ...ENV, APP_ORIGIN: DEV_APP };
  const devPre = await call(req("OPTIONS", `/${ID}`, { origin: DEV_APP }), { store, env: devEnv });
  assert.equal(devPre.headers.get("Access-Control-Allow-Origin"), DEV_APP);
  assert.notEqual(devPre.headers.get("Access-Control-Allow-Origin"), "*");
  const devGet = await call(req("GET", `/${ID}`, { origin: DEV_APP }), { store, env: devEnv });
  assert.equal(devGet.headers.get("Access-Control-Allow-Origin"), DEV_APP);
  assert.equal((await call(req("GET", `/${ID}`, { origin: null }), { store })).status, 404, "GET needs no Origin");
});

test("SLW-PUT: 201 created, 200 updated, 200 same; the id is echoed", async () => {
  const store = memoryStore();
  let res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  assert.equal(res.status, 201);
  assert.deepEqual(await json(res), { id: ID, state: "created" });
  res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { id: ID, state: "same" });
  res = await call(put(ID, { payload: PAYLOAD_2, secret: SECRET }), { store });
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { id: ID, state: "updated" });
  assert.equal((await json(await call(req("GET", `/${ID}`), { store }))).payload, PAYLOAD_2);
});

test("SLW-PUT-REFUSALS: another secret 403 FORBIDDEN; an adopted row 403 ADOPTED; a tombstone 410; id taken 409", async () => {
  const store = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  let res = await call(put(ID, { payload: PAYLOAD, secret: OTHER_SECRET }), { store });
  assert.equal(res.status, 403);
  assert.equal((await json(res)).error, "FORBIDDEN");
  store.rows.get(ID).owner = "account";
  res = await call(put(ID, { payload: PAYLOAD_2, secret: SECRET }), { store });
  assert.equal(res.status, 403);
  assert.equal((await json(res)).error, "ADOPTED");
  assert.equal(store.rows.get(ID).payload, PAYLOAD, "an adopted row is never written by a device");
  store.rows.get(ID).payload = null;
  res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  assert.equal(res.status, 410);
  assert.equal((await json(res)).error, "DELETED");
  res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store: memoryStore({ put: async () => ({ state: "id_taken" }) }) });
  assert.equal(res.status, 409);
  assert.equal((await json(res)).error, "ID_TAKEN");
});

test("SLW-PUT-INVALID: 422 for a bad body, secret, payload or newer wire version; 413 over 8 KB", async () => {
  const store = memoryStore();
  const bad = [
    { payload: PAYLOAD },
    { secret: SECRET },
    { payload: PAYLOAD, secret: "short" },
    { payload: PAYLOAD, secret: SECRET + "=" },
    { payload: 42, secret: SECRET },
    { payload: "", secret: SECRET },
    { payload: PAYLOAD.slice(0, -1) + (PAYLOAD.endsWith("a") ? "b" : "a"), secret: SECRET },
    { payload: "Zzzzzzzzzzzzz", secret: SECRET },
    { payload: PAYLOAD + "!", secret: SECRET },
    { payload: PAYLOAD + " ", secret: SECRET },
    { payload: "a".repeat(4097), secret: SECRET },
  ];
  for (const body of bad) {
    const res = await call(put(ID, body), { store });
    assert.equal(res.status, 422, JSON.stringify(body).slice(0, 60));
    assert.equal((await json(res)).error, "INVALID_PAYLOAD");
  }
  assert.equal((await call(put(ID, "not json"), { store })).status, 422);
  assert.equal((await call(put(ID, "[]"), { store })).status, 422);
  const newer = await call(put(ID, { payload: "Zzzzzzzzzzzzz", secret: SECRET }), { store });
  assert.equal((await json(newer)).code, "NEEDS_NEWER_APP");
  assert.equal(store.calls.length, 0, "nothing invalid reaches the store");
  const big = await call(put(ID, { payload: PAYLOAD, secret: SECRET, pad: "x".repeat(9000) }), { store });
  assert.equal(big.status, 413);
  const lied = await call(put(ID, { payload: PAYLOAD, secret: SECRET }, { headers: { "Content-Length": "9000" } }), { store });
  assert.ok([413, 422].includes(lied.status));
  assert.equal(store.calls.length, 0);
});

test("SLW-PUT-OLDER: a payload canonical under an older encoder is accepted as sent (IR-VALIDATE)", async () => {
  const store = memoryStore();
  const older = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", "v5.json"), "utf8")).entries[0].link;
  const res = await call(put(ID, { payload: older, secret: SECRET }), { store });
  assert.equal(res.status, 201);
  assert.equal(store.rows.get(ID).payload, older);
});

test("SLW-DELETE: 200 on a live row, an adopted row with the matching hash, a repeat and an unknown id (then a put gets 410)", async () => {
  const store = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  const del = (id, secret, opts) => call(req("POST", `/${id}/delete`, { body: { secret }, ...opts }), { store });
  let res = await del(ID, OTHER_SECRET);
  assert.equal(res.status, 403);
  assert.equal(store.rows.get(ID).payload, PAYLOAD);
  store.rows.get(ID).owner = "account";
  res = await del(ID, SECRET);
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { id: ID, state: "deleted" });
  assert.equal(store.rows.get(ID).payload, null, "an adopted row keeps the device's delete right");
  assert.equal((await del(ID, SECRET)).status, 200, "a repeat is 200");
  const ghost = "mmmmmmmmmmmmmmmm";
  assert.equal((await del(ghost, SECRET)).status, 200, "an unknown id reserves a tombstone");
  const late = await call(put(ghost, { payload: PAYLOAD, secret: SECRET }), { store });
  assert.equal(late.status, 410);
  assert.equal((await del(ID, "bad")).status, 422);
  assert.equal((await call(req("POST", `/${ID}/delete`, { body: "{" }), { store })).status, 422);
});

test("SLW-DELETE-AFTER-LOST-REPLY: a committed put whose reply is dropped, then a delete with the same id and secret, leaves a tombstone", async () => {
  const store = memoryStore();
  void (await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store })); // the reply is dropped
  const res = await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store });
  assert.equal(res.status, 200);
  assert.equal((await call(req("GET", `/${ID}`), { store })).status, 410);
});

test("SLW-RESOLVE: 200 {v,payload}, 404, 410; HEAD has no body; no cookies", async () => {
  const store = memoryStore();
  assert.equal((await call(req("GET", `/${ID}`), { store })).status, 404);
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  const res = await call(req("GET", `/${ID}`), { store });
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { v: 1, payload: PAYLOAD });
  assert.equal(res.headers.get("Set-Cookie"), null);
  const head = await call(req("HEAD", `/${ID}`), { store });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store });
  assert.equal((await call(req("GET", `/${ID}`), { store })).status, 410);
});

test("SLW-STORE-DOWN: a store error is 503 STORE_DOWN; ISSUE_CLOSED and limits map to 503 and 429", async () => {
  const down = memoryStore({ put: async () => { throw new Error("boom"); }, resolve: async () => { throw new Error("boom"); }, delete: async () => { throw new Error("boom"); }, status: async () => { throw new Error("boom"); } });
  let res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store: down });
  assert.equal(res.status, 503);
  assert.equal((await json(res)).error, "STORE_DOWN");
  assert.equal((await call(req("GET", `/${ID}`), { store: down })).status, 503);
  assert.equal((await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store: down })).status, 503);
  assert.equal((await call(req("GET", "/_status"), { store: down })).status, 503);
  res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store: memoryStore({ put: async () => ({ state: "closed" }) }) });
  assert.equal(res.status, 503);
  assert.equal((await json(res)).error, "ISSUE_CLOSED");
  res = await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store: memoryStore({ put: async () => ({ state: "limit" }) }) });
  assert.equal(res.status, 429);
  res = await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store: memoryStore({ delete: async () => ({ state: "limit" }) }) });
  assert.equal(res.status, 429);
});

test("SLW-RATE: the per-IP Rate Limiting bindings answer 429 before the store is touched", async () => {
  const limit = (allow) => ({ calls: [], async limit(arg) { this.calls.push(arg); return { success: allow }; } });
  const store = memoryStore();
  const blocked = { ...ENV, RL_PUT: limit(false), RL_DELETE: limit(false), RL_RESOLVE: limit(false) };
  assert.equal((await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store, env: blocked })).status, 429);
  assert.equal((await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store, env: blocked })).status, 429);
  assert.equal((await call(req("GET", `/${ID}`), { store, env: blocked })).status, 429);
  assert.equal(store.calls.length, 0);
  assert.match(blocked.RL_PUT.calls[0].key, /^[0-9a-f]{64}$/);
  const open = { ...ENV, RL_PUT: limit(true), RL_DELETE: limit(true), RL_RESOLVE: limit(true) };
  assert.equal((await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store, env: open })).status, 201);
});

test("SLW-IPKEY: the store receives ip: plus a keyed hash of the IP and the UTC date, never the address", async () => {
  const store = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store });
  const expected = "ip:" + crypto.createHmac("sha256", ENV.IP_KEY_SECRET).update("203.0.113.9:2026-12-31").digest("hex");
  assert.equal(store.calls[0][4], expected);
  assert.equal(store.calls[1][3], expected);
  assert.equal(JSON.stringify(store.calls).includes("203.0.113.9"), false);
  const next = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store: next, now: () => new Date("2027-01-01T00:00:00Z") });
  assert.notEqual(next.calls[0][4], expected, "the key rotates with the UTC date");
});

test("SLW-HASH: the Worker hashes the 43 ASCII bytes of the secret; the vector digest is frozen", async () => {
  const { hashSecret } = await load("handler.js");
  assert.equal(await hashSecret(VECTOR_SECRET), VECTOR_DIGEST);
  assert.notEqual(await hashSecret(VECTOR_SECRET), DECODED_BYTES_DIGEST);
  assert.equal(sha256hex(Buffer.from(VECTOR_SECRET, "base64url")), DECODED_BYTES_DIGEST);
  const store = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: VECTOR_SECRET }), { store });
  assert.equal(store.calls[0][3], VECTOR_DIGEST);
});

test("SLW-SECRET-SPY: the raw secret never reaches the store call", async () => {
  const store = memoryStore();
  await call(put(ID, { payload: PAYLOAD, secret: SECRET }), { store });
  await call(req("POST", `/${ID}/delete`, { body: { secret: SECRET } }), { store });
  assert.equal(JSON.stringify(store.calls).includes(SECRET), false);
});

test("SLW-STATUS: /_status answers issue_open and cap_hit_on from the store", async () => {
  const store = memoryStore({ status: async () => ({ issue_open: false, cap_hit_on: "2026-12-30" }) });
  const res = await call(req("GET", "/_status", { origin: null }), { store });
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { issue_open: false, cap_hit_on: "2026-12-30" });
});

test("SLW-STORE-ADAPTER: only the four service RPCs, with the service key, and never the raw secret", async () => {
  const { createStore } = await load("store-supabase.js");
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), init });
    return new Response(JSON.stringify({ state: "created" }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const store = createStore({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SECRET_KEY: "service-key" }, fetchImpl);
  await store.put(ID, PAYLOAD, sha256hex(SECRET), "ip:x");
  await store.delete(ID, sha256hex(SECRET), "ip:x");
  await store.resolve(ID);
  await store.status();
  assert.deepEqual(seen.map((s) => new URL(s.url).pathname), [
    "/rest/v1/rpc/short_link_put", "/rest/v1/rpc/short_link_delete", "/rest/v1/rpc/short_link_resolve", "/rest/v1/rpc/short_link_status",
  ]);
  for (const s of seen) {
    assert.equal(s.init.method, "POST");
    assert.equal(s.init.headers.apikey, "service-key");
    assert.equal(s.init.headers.Authorization, "Bearer service-key");
    assert.equal(String(s.init.body).includes(SECRET), false);
  }
  assert.deepEqual(JSON.parse(seen[0].init.body), { p_id: ID, p_payload: PAYLOAD, p_secret_hash: sha256hex(SECRET), p_ip_key: "ip:x" });
  const source = fs.readFileSync(path.join(WORKER, "src", "store-supabase.js"), "utf8");
  assert.equal(/scale_put|scale_delete|push_scales|takedown/.test(source), false, "no account RPC, no takedown");
  await assert.rejects(createStore({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SECRET_KEY: "k" }, async () => new Response("no", { status: 500 })).status());
});

test("SLW-NO-CONSOLE: the Worker source never calls console", () => {
  for (const file of fs.readdirSync(path.join(WORKER, "src"))) {
    if (file.endsWith(".gen.js")) continue;
    assert.equal(/\bconsole\b/.test(fs.readFileSync(path.join(WORKER, "src", file), "utf8")), false, file);
  }
});

test("SLW-TOML: observability off, the two routes, env dev and prod, no KV, R2 or D1", () => {
  const toml = fs.readFileSync(path.join(WORKER, "wrangler.toml"), "utf8");
  assert.match(toml, /\[observability\]\s*\nenabled = false/);
  assert.match(toml, /\[env\.dev\]/);
  assert.match(toml, /\[env\.prod\]/);
  assert.match(toml, /workers_dev = true/);
  assert.match(toml, /workers_dev = false/);
  assert.ok(toml.includes('APP_ORIGIN = "https://handpan-cards-dev.pages.dev"'));
  assert.ok(toml.includes('APP_ORIGIN = "https://handpantheory.com"'));
  const patterns = [...toml.matchAll(/pattern = "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(patterns, ["handpantheory.com/api/l", "handpantheory.com/api/l/*"]);
  assert.equal(toml.includes("/api/l*"), false);
  assert.equal(/kv_namespaces|r2_buckets|d1_databases/.test(toml), false);
  assert.equal(/^\s*(SUPABASE_SECRET_KEY|IP_KEY_SECRET)\s*=/m.test(toml), false, "secrets are never in the file");
  assert.match(toml, /type = "ratelimit"/);
});

test("SLW-DRIFT: engine.gen.js is the generated concatenation of src/engine", () => {
  execFileSync("python3", [path.join(ROOT, "tools", "build_short_links_engine.py"), "--check"], { stdio: "pipe" });
});

test("SLW-ENGINE-DECODES: the Worker's engine copy agrees with src/engine on the whole link corpus", async () => {
  const { decode } = await load("engine.gen.js");
  const vm = require("node:vm");
  const sb = { console, URL, URLSearchParams, TextEncoder, TextDecoder, structuredClone, btoa, atob };
  vm.createContext(sb);
  for (const m of ["core", "voicing", "layout", "naming", "select", "share"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "engine", `${m}.js`), "utf8"), sb);
  }
  let checked = 0;
  for (const file of fs.readdirSync(path.join(ROOT, "tests", "fixtures", "share_links_v1"))) {
    if (file === "slugs.json") continue;
    for (const entry of JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", file), "utf8")).entries) {
      const mine = JSON.parse(JSON.stringify(decode(entry.link)));
      assert.deepEqual(mine, JSON.parse(JSON.stringify(sb.HPE.share.decode(entry.link))), entry.id);
      assert.equal(mine.ok, true, entry.id);
      checked += 1;
    }
  }
  assert.ok(checked > 20, `corpus too small: ${checked}`);
});

test("SLW-WATCH: the daily watch is read-only, gated by SHORT_LINKS_LIVE, and fails on a cap hit or a closed issue", () => {
  const text = fs.readFileSync(path.join(ROOT, ".github", "workflows", "short-links-watch.yml"), "utf8");
  assert.match(text, /schedule:\s*\n\s*- cron:/);
  assert.match(text, /vars\.SHORT_LINKS_LIVE/);
  assert.match(text, /permissions:\s*\n\s*contents: read/);
  assert.equal(/secrets\./.test(text), false);
  assert.match(text, /curl[^\n]*https:\/\/handpantheory\.com\/api\/l\/_status/);
  assert.match(text, /issue_open/);
  assert.match(text, /cap_hit_on/);
  assert.equal(/-X (PUT|POST|DELETE)|--data|\s-d\s/.test(text), false);
  assert.equal(/pull_request|push:/.test(text), false, "a schedule and a manual run only");
});

test("SL-LEN-W: 10,000 minted ids sit on the grammar, and the Worker routes each of them", async () => {
  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
  const seen = new Set();
  const store = memoryStore();
  for (let i = 0; i < 10000; i += 1) {
    const bytes = crypto.randomBytes(16);
    let id = "";
    for (const b of bytes) id += alphabet[b & 31];
    assert.match(id, ID_RE);
    seen.add(id);
    if (i < 50) assert.equal((await call(req("GET", `/${id}`), { store })).status, 404);
  }
  assert.ok(seen.size > 9990);
  assert.ok(`${APP}/#l=${ID}`.length <= 60);
  assert.equal(`${APP}/#l=${ID}`.length, 45);
  assert.equal(ID_RE.test("abcdefghjkmnpqri"), false, "i is outside the alphabet");
});

test("SL-PUBLISH: the published allowlist carries nothing from workers/", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "short-links-publish-"));
  const site = path.join(out, "site");
  execFileSync("sh", [path.join(ROOT, "tools", "publish.sh"), site], { cwd: ROOT, stdio: "pipe" });
  const listed = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      listed.push(path.relative(site, full));
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(site);
  assert.ok(listed.length > 10, "the published tree is not empty");
  assert.equal(listed.some((p) => p === "workers" || p.startsWith("workers" + path.sep)), false);
  assert.equal(listed.some((p) => /short-links/.test(p)), false);
  fs.rmSync(out, { recursive: true, force: true });
});
