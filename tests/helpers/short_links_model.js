"use strict";
// Lane T: in-memory model of the short-link server (plan 2026-12-25-short-links-updating.md rev 12, 6.1 replies and 7 rules).
// Three consumers replay the scenario fixture (tests/fixtures/short_links_scenarios_v1.json) against it or its real
// counterpart: lane A's tests use `fetch` as the stub server, lane S's Worker tests use the service calls as the store,
// tools/sync/check-short-links-local.sh replays every scenario against real Postgres. Rules modelled: rule G (create
// form), rule L, the deleted_at check, adoption (single conditional claim), canonical id, probe mode and its kill
// evidence, reservations, budgets, the global counter and breaker, push_scales (D17 deleted_at reply), grants.
//
// `bad` switches exist only so the contract test can prove each named rule is load-bearing (plan 10, known-bads).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CONTRACT = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "short_links_contract_v2.json"), "utf8"));
const ID_RE = new RegExp(CONTRACT.id_grammar);
const SECRET_RE = new RegExp(CONTRACT.secret_grammar);
const A14_RE = new RegExp("^[" + CONTRACT.a14.chars.replace(/[\\\]^-]/g, "\\$&") + "]+$");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const N = CONTRACT.numbers;

const START_US = Date.UTC(2026, 0, 15, 10, 0, 0) * 1000;
const TICK_US = 1001001;
const pad = (n, w) => String(n).padStart(w, "0");
function isoOf(us) {
  const ms = Math.floor(us / 1000);
  const frac = pad(us - ms * 1000, 3);
  const d = new Date(ms).toISOString();
  const micro = (d.slice(20, 23) + frac).replace(/0+$/, "");
  return d.slice(0, 19) + (micro ? "." + micro : "") + "+00:00";
}
const dayOf = (us) => new Date(Math.floor(us / 1000)).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

const SERVICE_FNS = ["short_link_put", "short_link_delete", "short_link_resolve", "short_link_status"];
const ACCOUNT_FNS = ["short_link_scale_put", "short_link_scale_delete", "push_scales"];
const TABLES = ["short_links", "short_link_config", "short_link_budget", "short_link_scale_kills"];
const hashSecret = (secret) => crypto.createHash("sha256").update(Buffer.from(secret, "utf8")).digest("hex");

class SqlError extends Error {
  constructor(name) { super(name); this.sqlError = name; }
}

function createModel(opts = {}) {
  const bad = new Set(opts.bad || []);
  const st = {
    clock: START_US, links: new Map(), config: { issue_open: true, daily_cap: N.global_daily_creates, cap_hit_on: null },
    budget: new Map(), saved: new Map(), syncUsers: new Map(), history: new Map(), kills: new Map(), users: new Set(opts.users || []),
    issuedRev: new Map(), minted: 0,
  };
  const now = () => st.clock;
  const today = () => dayOf(now());
  const bkey = (day, key, kind) => day + "|" + key + "|" + kind;
  const bget = (key, kind) => st.budget.get(bkey(today(), key, kind)) || 0;
  const badd = (key, kind, n = 1) => st.budget.set(bkey(today(), key, kind), bget(key, kind) + n);
  const purge = () => {
    const oldest = addDays(today(), -1);
    for (const k of [...st.budget.keys()]) if (k.split("|")[0] < oldest) st.budget.delete(k);
  };
  const liveOf = (owner, scale) => [...st.links.values()].filter((r) => r.deleted_at === null && r.owner_id === owner && r.scale_id === scale);
  const tombstone = (r) => { r.payload = null; r.deleted_at = now(); r.updated_at = now(); };
  const savedKey = (u, s) => u + "|" + s;

  function checkPayload(p) {
    if (p !== null && (typeof p !== "string" || p.length > N.payload_max || !A14_RE.test(p))) throw new SqlError("check_violation");
  }
  // refusal of a create: "limit" (per-key cap) or "closed" (breaker or global cap); sets cap_hit_on when the global cap refuses
  function createGate(keys) {
    if (!st.config.issue_open) return "closed";
    if (bget("global", "create") >= st.config.daily_cap) { st.config.cap_hit_on = today(); return "closed"; }
    for (const [key, cap] of keys) if (bget(key, "create") >= cap) return "limit";
    return null;
  }
  const countCreate = (keys) => { for (const k of keys) badd(k, "create"); badd("global", "create"); };

  // ---------- service functions ----------
  function short_link_put({ p_id, p_payload, p_secret_hash, p_ip_key }) {
    purge();
    checkPayload(p_payload);
    const r = st.links.get(p_id);
    if (!r) {
      const refused = createGate([[p_ip_key, N.per_ip_daily_creates]]);
      if (refused) return { state: refused };
      st.links.set(p_id, { id: p_id, payload: p_payload, secret_hash: p_secret_hash, owner_id: null, scale_id: null, attached_at: null, created_at: now(), updated_at: now(), deleted_at: null });
      countCreate([p_ip_key]);
      return { state: "created" };
    }
    if (bad.has("hashFirst") && r.secret_hash !== p_secret_hash) return { state: "forbidden" };
    if (r.deleted_at !== null) return { state: "deleted" };
    if (r.secret_hash !== p_secret_hash) return { state: "forbidden" };
    if (r.owner_id !== null) return { state: "adopted" };
    if (r.payload === p_payload) return { state: "same" };
    r.payload = p_payload; r.updated_at = now();
    return { state: "updated" };
  }
  function short_link_delete({ p_id, p_secret_hash, p_ip_key }) {
    purge();
    const r = st.links.get(p_id);
    if (!r) {
      const refused = createGate([[p_ip_key, N.per_ip_daily_creates]]);
      if (refused) return { state: refused };
      st.links.set(p_id, { id: p_id, payload: null, secret_hash: p_secret_hash, owner_id: null, scale_id: null, attached_at: null, created_at: now(), updated_at: now(), deleted_at: now() });
      countCreate([p_ip_key]);
      return { state: "deleted" };
    }
    if (r.deleted_at !== null && !bad.has("hashFirst")) return { state: "deleted" };
    if (r.secret_hash !== p_secret_hash) return { state: "forbidden" };
    if (r.deleted_at === null) tombstone(r);
    return { state: "deleted" };
  }
  function short_link_resolve({ p_id }) {
    const r = st.links.get(p_id);
    if (!r) return { state: "not_found" };
    if (r.deleted_at !== null) return { state: "deleted" };
    return { state: "ok", payload: r.payload };
  }
  const short_link_status = () => ({ issue_open: st.config.issue_open, cap_hit_on: st.config.cap_hit_on });

  // ---------- account functions ----------
  const auth = (uid) => { if (!uid || !st.users.has(uid)) throw new SqlError("raise_exception"); };
  const itemsOf = (items) => (Array.isArray(items) ? items : []).filter((it) => it && typeof it.id === "string" && typeof it.secret === "string" && SECRET_RE.test(it.secret)).map((it) => ({ id: it.id, hash: hashSecret(it.secret) }));

  // the single conditional update of 6.4 step 2, under the scale lock
  function claim(uid, scale, it) {
    const r = st.links.get(it.id);
    if (r && r.secret_hash === it.hash && r.deleted_at === null && (r.owner_id === null || (r.owner_id === uid && r.scale_id === scale))) {
      r.owner_id = uid; r.scale_id = scale; r.attached_at = r.attached_at === null ? now() : r.attached_at; r.updated_at = now();
      return "adopted";
    }
    if (r && r.secret_hash === it.hash && r.deleted_at === null && (r.owner_id !== uid || r.scale_id !== scale)) return "foreign";
    return "skipped";
  }
  const canonical = (rows) => rows.slice().sort((a, b) => (a.attached_at - b.attached_at) || (a.created_at - b.created_at) || (a.id < b.id ? -1 : 1))[0];

  function short_link_scale_put(args, uid) {
    auth(uid);
    purge();
    const { p_scale, p_payload, p_proposed } = args;
    const items = itemsOf(args.p_items).slice(0, N.adopt_items_per_put);
    const sv = st.saved.get(savedKey(uid, p_scale));
    if (p_payload === null && p_proposed === null) return probe(uid, p_scale, items, sv);
    checkPayload(p_payload);
    if (liveOf(uid, p_scale).length === 0 && !bad.has("skipRuleG")) {
      if (!sv || sv.deleted) return { state: "deleted" };
    }
    const adopted = []; const foreign = [];
    for (const it of items) { const c = claim(uid, p_scale, it); if (c === "adopted") adopted.push(it.id); else if (c === "foreign") foreign.push(it.id); }
    let created = false;
    if (liveOf(uid, p_scale).length === 0) {
      const refused = createGate([["u:" + uid, N.per_account_daily_creates]]);
      if (refused) return { state: refused };
      let id = p_proposed;
      if (st.links.has(id) || typeof id !== "string" || !ID_RE.test(id)) { st.minted += 1; id = "z" + pad(st.minted, 15); }
      checkPayload(p_payload);
      st.links.set(id, { id, payload: p_payload, secret_hash: null, owner_id: uid, scale_id: p_scale, attached_at: now(), created_at: now(), updated_at: now(), deleted_at: null });
      countCreate(["u:" + uid]);
      created = true;
    }
    const live = liveOf(uid, p_scale);
    const differing = created ? [] : live.filter((r) => r.payload !== p_payload);
    if (differing.length) {
      if (bget("u:" + uid, "change") + differing.length > N.per_account_daily_payload_changes) return { state: "limit" };
      for (const r of differing) { r.payload = p_payload; r.updated_at = now(); }
      badd("u:" + uid, "change", differing.length);
    }
    return { state: "ok", id: canonical(live).id, changed: created || differing.length > 0, adopted, foreign };
  }
  function probe(uid, scale, items, sv) {
    const reserved = [];
    const absent = [...new Set(items.filter((it) => !st.links.has(it.id)).map((it) => it.id))];
    const hashOf = new Map(items.map((it) => [it.id, it.hash]));
    if (absent.length && !bad.has("noReservation")) {
      const n = bad.has("probePartial") ? 1 : absent.length;
      const closed = !bad.has("probeIgnoresBreaker") && !st.config.issue_open;
      const overGlobal = bget("global", "create") + n > st.config.daily_cap;
      if (overGlobal) st.config.cap_hit_on = today();
      if (closed || overGlobal || bget("u:" + uid, "create") + n > N.per_account_daily_creates) {
        if (!bad.has("probePartial")) return { state: "limit" };
      }
      for (const id of absent) {
        if (bad.has("probePartial") && (closed || bget("global", "create") >= st.config.daily_cap || bget("u:" + uid, "create") >= N.per_account_daily_creates)) return { state: "limit" };
        st.links.set(id, { id, payload: null, secret_hash: hashOf.get(id), owner_id: null, scale_id: null, attached_at: null, created_at: now(), updated_at: now(), deleted_at: now() });
        if (bad.has("probeNoGlobal")) badd("u:" + uid, "create"); else countCreate(["u:" + uid]);
        reserved.push(id);
      }
    }
    if (!sv) return { state: "deleted", killed: [], reserved };
    const kill = st.kills.get(savedKey(uid, scale));
    const evidence = kill && sv.deleted && kill.saved_deleted_at === sv.deleted_at;
    if (evidence || (bad.has("probeKillsWithoutEvidence") && sv.deleted) || (bad.has("probeKillsStale") && sv.deleted && kill)) {
      const killed = [];
      for (const it of items) {
        const r = st.links.get(it.id);
        if (r && r.deleted_at === null && r.secret_hash === it.hash && r.owner_id === null) { tombstone(r); killed.push(it.id); }
      }
      return { state: "deleted", killed, reserved };
    }
    const adopted = [];
    for (const it of items) if (claim(uid, scale, it) === "adopted") adopted.push(it.id);
    return { state: "ok", adopted, reserved };
  }
  function short_link_scale_delete({ p_scale, p_deleted_at }, uid) {
    auth(uid);
    purge();
    const sv = st.saved.get(savedKey(uid, p_scale));
    if (sv) {
      if (!sv.deleted && !bad.has("ignoreRuleL")) return { state: "live" };
      if (p_deleted_at !== null && p_deleted_at !== undefined) {
        if (bad.has("compareRev")) { if (st.issuedRev.get(p_deleted_at) !== sv.rev) return { state: "moved" }; }
        else if (!bad.has("ignoreDeletedAt") && (sv.deleted_at === null ? null : isoOf(sv.deleted_at)) !== p_deleted_at) return { state: "moved" };
      }
    }
    const rows = liveOf(uid, p_scale);
    for (const r of rows) tombstone(r);
    if (sv && sv.deleted) st.kills.set(savedKey(uid, p_scale), { owner_id: uid, scale_id: p_scale, saved_deleted_at: sv.deleted_at, killed_at: now() });
    return { state: "deleted", n: rows.length };
  }
  function push_scales({ rows }, uid) {
    auth(uid);
    if (!Array.isArray(rows)) throw new SqlError("raise_exception");
    if (rows.length > 200) throw new SqlError("raise_exception");
    if (!st.syncUsers.has(uid)) st.syncUsers.set(uid, 0);
    let rev = st.syncUsers.get(uid);
    const mine = [...st.saved.entries()].filter(([k]) => k.startsWith(uid + "|")).map(([, v]) => v);
    let live = mine.filter((v) => !v.deleted).length; let total = mine.length;
    let hist = st.history.get(uid) || 0;
    const out = [];
    for (const item of rows) {
      const sid = item && item.scale_id;
      if (typeof sid !== "string" || !UUID_RE.test(sid)) { out.push({ scale_id: null, refused: "invalid" }); continue; }
      const base = item.base_rev === undefined || item.base_rev === null ? null : Number(item.base_rev);
      const del = item.deleted === true;
      const rec = item.record && typeof item.record === "object" && !Array.isArray(item.record) ? item.record : null;
      const cur = st.saved.get(savedKey(uid, sid));
      let res;
      if (!del && rec === null) res = { scale_id: sid, refused: "invalid" };
      else if (rec !== null && Buffer.byteLength(JSON.stringify(rec)) > 8192) res = { scale_id: sid, refused: "size" };
      else if (!cur) {
        if (del) res = { scale_id: sid, refused: "unknown" };
        else if (base !== null) res = { scale_id: sid, conflict: true };
        else if (live >= 500 || total >= 5000) res = { scale_id: sid, refused: "cap" };
        else {
          rev += 1; st.saved.set(savedKey(uid, sid), { rev, record: rec, deleted: false, deleted_at: null });
          live += 1; total += 1; res = { scale_id: sid, rev, deleted_at: null };
        }
      } else if (base === null && !cur.deleted) res = { scale_id: sid, conflict: true };
      else if (base !== null && base !== cur.rev) res = { scale_id: sid, conflict: true };
      else if (rec !== null && cur.record !== null && hist >= 2000) res = { scale_id: sid, refused: "rate" };
      else if (!del && cur.deleted && live >= 500) res = { scale_id: sid, refused: "cap" };
      else {
        if (rec !== null && cur.record !== null) hist += 1;
        rev += 1;
        const wasDeleted = cur.deleted;
        if (del) {
          cur.rev = rev; cur.record = rec !== null ? rec : cur.record; cur.deleted = true;
          if (!wasDeleted) { cur.deleted_at = now(); live -= 1; }
          res = { scale_id: sid, rev, deleted_at: isoOf(cur.deleted_at) };
          if (!st.issuedRev.has(res.deleted_at)) st.issuedRev.set(res.deleted_at, rev);
        } else {
          cur.rev = rev; cur.record = rec; cur.deleted = false; cur.deleted_at = null;
          if (wasDeleted) live += 1;
          res = { scale_id: sid, rev, deleted_at: null };
        }
      }
      out.push(res);
    }
    st.syncUsers.set(uid, rev);
    st.history.set(uid, hist);
    return out;
  }

  // ---------- grants (7 "Grants") ----------
  function granted(role, fn) {
    if (role === "postgres") return true;
    if (SERVICE_FNS.includes(fn)) return role === "service_role";
    if (fn === "short_link_scale_put" || fn === "short_link_scale_delete" || fn === "push_scales") return role === "authenticated";
    if (fn === "short_link_takedown") return false;
    return false;
  }

  // ---------- harness: one step of the scenario fixture ----------
  function call(step, ctx = {}) {
    const fn = step.call;
    const role = step.as_role || (SERVICE_FNS.includes(fn) ? "service_role" : ACCOUNT_FNS.includes(fn) ? "authenticated" : "postgres");
    const uid = step.as ? ctx.users[step.as] : null;
    if (!(txnSame(step, ctx))) st.clock += TICK_US;
    ctx.lastTxn = step.txn || null;
    try {
      if (fn === "table_select" || fn === "table_insert") {
        if (role !== "postgres") throw new SqlError("insufficient_privilege");
        return { rows: (snapshot(ctx)[step.args.table] || []).length };
      }
      if ([...SERVICE_FNS, ...ACCOUNT_FNS, "short_link_takedown"].includes(fn) && !granted(role, fn)) throw new SqlError("insufficient_privilege");
      const a = resolveArgs(step.args || {}, ctx);
      switch (fn) {
        case "short_link_put": return short_link_put(a);
        case "short_link_delete": return short_link_delete(a);
        case "short_link_resolve": return short_link_resolve(a);
        case "short_link_status": return short_link_status();
        case "short_link_scale_put": return short_link_scale_put(a, uid);
        case "short_link_scale_delete": return short_link_scale_delete(a, uid);
        case "push_scales": return push_scales(a, uid);
        case "short_link_takedown": { const r = st.links.get(a.id); if (r && r.deleted_at === null) tombstone(r); return { state: "ok" }; }
        case "secret_hash": return { hash: hashSecret(a.secret) };
        case "rows_checksum": return { checksum: crypto.createHash("md5").update(JSON.stringify(snapshotCore(ctx))).digest("hex") };
        case "delete_user": {
          const u = ctx.users[step.args.user];
          st.users.delete(u);
          for (const k of [...st.saved.keys()]) if (k.startsWith(u + "|")) st.saved.delete(k);
          for (const k of [...st.kills.keys()]) if (k.startsWith(u + "|")) st.kills.delete(k);
          st.syncUsers.delete(u); st.history.delete(u);
          for (const r of st.links.values()) if (r.owner_id === u) r.owner_id = null;
          return { state: "ok" };
        }
        default: throw new Error("unknown call " + fn);
      }
    } catch (e) {
      if (e instanceof SqlError) return { error: e.sqlError };
      throw e;
    }
  }
  const txnSame = (step, ctx) => !!step.txn && ctx.lastTxn === step.txn;
  const resolveArgs = (o, ctx) => JSON.parse(JSON.stringify(o), (k, v) => {
    if (typeof v === "string" && ctx.refs && v.startsWith("$ref:")) return ctx.refs[v.slice(5)];
    if (v && typeof v === "object" && typeof v.$pad === "number") return "x".repeat(v.$pad);
    return v;
  });

  // ---------- fixture setup and snapshot ----------
  const labelOf = (ctx, table, v) => (v === null || v === undefined ? null : Object.keys(ctx[table] || {}).find((k) => ctx[table][k] === v) || v);
  function applySetup(setup, ctx) {
    for (const u of Object.values(ctx.users)) st.users.add(u);
    if (setup.config) Object.assign(st.config, setup.config);
    for (const b of setup.budget || []) {
      const day = b.day === "today" ? today() : b.day === "yesterday" ? addDays(today(), -1) : addDays(today(), -Number(b.day.replace("today-", "")));
      st.budget.set(bkey(day, b.key, b.kind), b.n);
    }
    for (const r of setup.short_links || []) {
      const dead = r.state === "tombstone";
      st.links.set(r.id, {
        id: r.id, payload: dead ? null : r.payload, secret_hash: r.secret_hash, owner_id: r.owner ? ctx.users[r.owner] : null,
        scale_id: r.scale ? ctx.scales[r.scale] : null, attached_at: r.owner ? now() + (r.attached_s || 0) * 1e6 : null,
        created_at: now() + (r.created_s || 0) * 1e6, updated_at: now(), deleted_at: dead ? now() : null,
      });
    }
    for (const b of setup.saved_bulk || []) for (let i = 0; i < b.live; i += 1) st.saved.set(savedKey(ctx.users[b.user], crypto.randomUUID()), { rev: 0, record: {}, deleted: false, deleted_at: null });
    for (const b of setup.history_bulk || []) st.history.set(ctx.users[b.user], b.n);
  }
  function snapshotCore(ctx) {
    const lab = (t, v) => labelOf(ctx, t, v);
    const rows = [...st.links.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => ({
      id: r.id, state: r.deleted_at === null ? "live" : "tombstone", payload: r.payload, owner: lab("users", r.owner_id), scale: lab("scales", r.scale_id), secret_hash: r.secret_hash,
    }));
    const kills = [...st.kills.values()].sort((a, b) => ((a.owner_id + a.scale_id) < (b.owner_id + b.scale_id) ? -1 : 1))
      .map((k) => ({ owner: lab("users", k.owner_id), scale: lab("scales", k.scale_id), saved_deleted_at: isoOf(k.saved_deleted_at) }));
    return { short_links: rows, short_link_scale_kills: kills };
  }
  function snapshot(ctx) {
    const core = snapshotCore(ctx);
    core.short_link_config = [{ issue_open: st.config.issue_open, daily_cap: st.config.daily_cap, cap_hit_on: st.config.cap_hit_on }];
    const rel = (day) => (day === today() ? "today" : day === addDays(today(), -1) ? "yesterday" : day);
    core.short_link_budget = [...st.budget.entries()].map(([k, n]) => { const [day, key, kind] = k.split("|"); return { day: rel(day), key, kind, n }; })
      .sort((a, b) => ((a.day + a.key + a.kind) < (b.day + b.key + b.kind) ? -1 : 1));
    return core;
  }
  return { call, applySetup, snapshot, state: st, isoOf, hashSecret, bad };
}


// ---------- scenario replay (the same semantics the Postgres runner implements) ----------
const TS_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?\+00:00$/;
function match(exp, act, refs, where, today) {
  if (typeof exp === "string" && exp.startsWith("$")) {
    if (exp === "$any") return act === undefined ? where + ": missing" : null;
    if (exp === "$today") return act === today ? null : `${where}: ${JSON.stringify(act)} is not today ${today}`;
    if (exp === "$id16") return typeof act === "string" && ID_RE.test(act) ? null : `${where}: ${JSON.stringify(act)} is not an id`;
    const m = /^\$(ts|save|ref):(\w+)$/.exec(exp);
    if (m) {
      if (m[1] === "ref") return act === refs[m[2]] ? null : `${where}: ${JSON.stringify(act)} differs from $${m[2]} = ${JSON.stringify(refs[m[2]])}`;
      if (typeof act !== "string" || (m[1] === "ts" && !TS_RE.test(act))) return `${where}: ${JSON.stringify(act)} is not ${m[1] === "ts" ? "a timestamp string" : "a string"}`;
      refs[m[2]] = act;
      return null;
    }
  }
  if (Array.isArray(exp)) {
    if (!Array.isArray(act) || act.length !== exp.length) return `${where}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`;
    for (let i = 0; i < exp.length; i += 1) { const e = match(exp[i], act[i], refs, `${where}[${i}]`, today); if (e) return e; }
    return null;
  }
  if (exp && typeof exp === "object") {
    if (!act || typeof act !== "object" || Array.isArray(act)) return `${where}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`;
    const ek = Object.keys(exp).sort(); const ak = Object.keys(act).sort();
    if (JSON.stringify(ek) !== JSON.stringify(ak)) return `${where}: keys ${JSON.stringify(ak)} differ from ${JSON.stringify(ek)}`;
    for (const k of ek) { const e = match(exp[k], act[k], refs, `${where}.${k}`, today); if (e) return e; }
    return null;
  }
  return exp === act ? null : `${where}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`;
}

function replayScenario(fixture, scenario, opts = {}) {
  const ctx = { users: fixture.users, scales: fixture.scales, refs: {} };
  const model = createModel({ bad: opts.bad });
  const failures = [];
  const setup = scenario.setup || {};
  model.applySetup(setup, ctx);
  const today = () => dayOf(model.state.clock);
  const run = (steps, label) => steps.forEach((step, i) => {
    const reply = model.call(step, ctx);
    const err = match(step.expect, reply, ctx.refs, `${label}[${i}] ${step.call}`, today());
    if (err) failures.push(err);
  });
  run(setup.steps || [], "setup");
  run(scenario.steps, "step");
  const snap = model.snapshot(ctx);
  const fin = scenario.final;
  for (const table of Object.keys(fin)) {
    const err = match(fin[table], snap[table], ctx.refs, "final." + table, today());
    if (err) failures.push(err);
  }
  return failures;
}

// ---------- fetch stub (lane A's stub server; lane S's Worker tests use the service calls as their store) ----------
// createStub({ model, users }) answers the 6.1 device routes on any of the contract's API origins and the account RPCs and
// the saved_scales pull on any host under /rest/v1/. Users are named by the bearer token "user:<label>". `calls` records
// every request. The pull honours `select=` and returns only the selected columns (V2).
function createStub(opts) {
  const model = opts.model || createModel({ users: Object.values(opts.users) });
  const ctx = { users: opts.users, scales: opts.scales || {}, refs: {} };
  const apis = Object.values(CONTRACT.origins);
  const calls = [];
  const engine = opts.engine || "0".repeat(16);
  const headers = () => ({ "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer", "x-hpt-engine": engine, "content-type": "application/json" });
  const reply = (status, body, extra) => ({
    status, ok: status >= 200 && status < 300, headers: { get: (k) => (extra || headers())[String(k).toLowerCase()] ?? null },
    json: async () => (body === undefined ? null : JSON.parse(JSON.stringify(body))), text: async () => (body === undefined ? "" : JSON.stringify(body)),
  });
  const err = (status, code) => reply(status, { error: code });
  async function workerRoute(method, rest, init) {
    const parts = rest.split("/").filter(Boolean);
    if (parts.length === 1 && parts[0] === "_status" && method === "GET") return reply(200, model.call({ call: "short_link_status", args: {} }, ctx));
    if (!parts.length || !CONTRACT.id_grammar || !new RegExp(CONTRACT.id_grammar).test(parts[0])) return reply(404, { error: "NOT_FOUND" });
    const id = parts[0];
    const ip = "ip:" + ((init.headers && (init.headers["cf-connecting-ip"] || init.headers["CF-Connecting-IP"])) || "stub");
    if (parts.length === 1 && (method === "GET" || method === "HEAD")) {
      const r = model.call({ call: "short_link_resolve", args: { p_id: id } }, ctx);
      if (r.state === "ok") return reply(200, method === "HEAD" ? undefined : { v: 1, payload: r.payload });
      return r.state === "deleted" ? err(410, "DELETED") : err(404, "NOT_FOUND");
    }
    const raw = typeof init.body === "string" ? init.body : "";
    if (raw.length > CONTRACT.numbers.body_max_bytes) return err(413, "TOO_LARGE");
    let body; try { body = JSON.parse(raw); } catch (e) { return err(422, "INVALID_PAYLOAD"); }
    if (!body || typeof body.secret !== "string" || !SECRET_RE.test(body.secret)) return err(422, "INVALID_PAYLOAD");
    const hash = hashSecret(body.secret);
    if (parts.length === 1 && method === "PUT") {
      if (typeof body.payload !== "string" || body.payload.length > CONTRACT.numbers.payload_max || !A14_RE.test(body.payload)) return err(422, "INVALID_PAYLOAD");
      if (opts.validatePayload && !opts.validatePayload(body.payload)) return err(422, "INVALID_PAYLOAD");
      const r = model.call({ call: "short_link_put", args: { p_id: id, p_payload: body.payload, p_secret_hash: hash, p_ip_key: ip } }, ctx);
      const map = { created: [201, { id, state: "created" }], updated: [200, { id, state: "updated" }], same: [200, { id, state: "same" }], forbidden: [403, { error: "FORBIDDEN" }],
        adopted: [403, { error: "ADOPTED" }], deleted: [410, { error: "DELETED" }], limit: [429, { error: "RATE_LIMITED" }], closed: [503, { error: "ISSUE_CLOSED" }] };
      return reply(...map[r.state]);
    }
    if (parts.length === 2 && parts[1] === "delete" && method === "POST") {
      const r = model.call({ call: "short_link_delete", args: { p_id: id, p_secret_hash: hash, p_ip_key: ip } }, ctx);
      const map = { deleted: [200, { id, state: "deleted" }], forbidden: [403, { error: "FORBIDDEN" }], limit: [429, { error: "RATE_LIMITED" }], closed: [503, { error: "ISSUE_CLOSED" }] };
      return reply(...map[r.state]);
    }
    return err(404, "NOT_FOUND");
  }
  function userOf(init) {
    const h = init.headers || {};
    const auth = h.authorization || h.Authorization || "";
    const m = /^Bearer user:(\w+)$/.exec(auth);
    return m && ctx.users[m[1]] ? m[1] : null;
  }
  async function restRoute(method, url, init) {
    const label = userOf(init);
    if (!label) return reply(401, { message: "JWT expired or missing" });
    const rpc = /\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (rpc && method === "POST") {
      if (!["short_link_scale_put", "short_link_scale_delete", "push_scales"].includes(rpc[1])) return err(404, "NOT_FOUND");
      const r = model.call({ call: rpc[1], args: JSON.parse(init.body || "{}"), as: label }, ctx);
      return r && r.error ? reply(400, { message: r.error }) : reply(200, r);
    }
    if (/\/rest\/v1\/saved_scales$/.test(url.pathname) && method === "GET") {
      const cols = (url.searchParams.get("select") || "").split(",").filter(Boolean);
      const uid = ctx.users[label];
      const rows = [...model.state.saved.entries()].filter(([k]) => k.startsWith(uid + "|")).map(([k, v]) => ({
        scale_id: k.split("|")[1], rev: v.rev, record: v.record, deleted: v.deleted, deleted_at: v.deleted_at === null ? null : model.isoOf(v.deleted_at), updated_at: null, user_id: uid }));
      return reply(200, rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))));
    }
    return err(404, "NOT_FOUND");
  }
  async function fetchStub(input, init = {}) {
    const url = new URL(String(input));
    const method = (init.method || "GET").toUpperCase();
    calls.push({ method, url: url.href, body: init.body, headers: init.headers });
    const api = apis.find((a) => url.href === a || url.href.startsWith(a + "/") || url.href.startsWith(a + "?"));
    if (api) return workerRoute(method, url.pathname.slice(new URL(api).pathname.length), init);
    if (url.pathname.startsWith("/rest/v1/")) return restRoute(method, url, init);
    return err(404, "NOT_FOUND");
  }
  return { fetch: fetchStub, calls, model, ctx };
}

module.exports = { createStub, replayScenario, match, createModel, hashSecret, isoOf, SERVICE_FNS, ACCOUNT_FNS, TABLES, A14_RE, ID_RE, SECRET_RE };
