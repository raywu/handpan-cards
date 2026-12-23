// HPE.sync - the pure merge core for login sync (docs/plans/2026-11-05-login-sync-v2.md
// sections 8, 9 and 15; docs/ENGINE-SPEC.md section 20). No I/O: every test drives
// plain data. A tiny in-test device and server model plays out multi-device cycles.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadEngine } = require("./helpers/engine.js");
const { applyOps, replaceStore } = require("./sync_model.js");

const HPE = loadEngine(["sync"]);
// The engine runs in its own node:vm realm, so returned objects carry that realm's
// prototypes and deepStrictEqual against host literals fails; normalise every return.
const normalise = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const sync = Object.fromEntries(Object.entries(HPE.sync).map(([k, v]) =>
  [k, typeof v === "function" ? (...args) => normalise(v(...args)) : v]));
const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "engine", "sync.js"), "utf8");

const deepFreeze = v => {
  if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(deepFreeze); }
  return v;
};
const clone = v => JSON.parse(JSON.stringify(v));
const rec = (name, v = 5) => ({ v, n: name, s: "D3 A4" });
const describe = record => record && record.n ? { meaning: "m:" + record.n.replace(/ \(\d+\)$/, ""), deckId: "d:" + record.n.replace(/ \(\d+\)$/, ""), identity: record.s } : null;
const copyName = record => ({ ...clone(record), n: record.n + " (2)" });

let idCounter = 0;
const uid = () => "id-" + String(++idCounter).padStart(4, "0");

function makeCtx(device, extra = {}) {
  return {
    newId: uid,
    usedIds: [...device.used],
    builtinVisible: 0,
    describe,
    copyName,
    ...extra
  };
}

class Server {
  constructor() { this.rows = new Map(); this.rev = 0; this.pushes = []; }
  pull(cursor) {
    return [...this.rows.values()].filter(r => r.rev > cursor).sort((a, b) => a.rev - b.rev).map(clone);
  }
  push(rows) {
    this.pushes.push(clone(rows));
    return rows.map(r => {
      const cur = this.rows.get(r.scale_id);
      if (r.deleted && !cur) return { scale_id: r.scale_id, refused: "unknown" };
      if (r.base_rev === null ? (cur && !cur.deleted) : (!cur || cur.rev !== r.base_rev)) return { scale_id: r.scale_id, conflict: true };
      const rev = ++this.rev;
      this.rows.set(r.scale_id, { scale_id: r.scale_id, rev, deleted: r.deleted, record: r.deleted ? (cur ? cur.record : null) : clone(r.record) });
      return { scale_id: r.scale_id, rev };
    });
  }
}

class Device {
  constructor(entries = []) {
    this.entries = entries.map(e => ({ revision: 1, ...clone(e) }));
    this.used = new Set(this.entries.map(e => e.id));
    this.sidecar = sync.emptySidecar();
    this.ctxExtra = {};
    this.pulls = 0;
  }
  add(name, id = uid()) { this.entries.push({ id, revision: 1, record: rec(name) }); this.used.add(id); return id; }
  edit(id, name) { const e = this.entries.find(x => x.id === id); e.record = { ...e.record, n: name }; e.revision++; }
  del(id) { this.entries = this.entries.filter(e => e.id !== id); }
  names() { return this.entries.map(e => e.record.n).sort(); }
  find(name) { return this.entries.find(e => e.record.n === name); }
  apply(plan) {
    for (const op of plan.ops) {
      if (op.op === "insert") { this.entries.push({ id: op.id, revision: 1, record: clone(op.record) }); this.used.add(op.id); }
      else if (op.op === "overwrite") { const e = this.entries.find(x => x.id === op.id); e.record = clone(op.record); e.revision++; }
      else if (op.op === "remove") this.entries = this.entries.filter(e => e.id !== op.id);
    }
  }
  pull(server, ctxExtra = this.ctxExtra) {
    const plan = sync.planPull({ remote: server.pull(this.sidecar.cursor), local: this.entries, sidecar: this.sidecar, ctx: makeCtx(this, ctxExtra) });
    this.apply(plan);
    this.sidecar = sync.settlePull(this.sidecar, plan, this.entries.map(e => ({ id: e.id, revision: e.revision })));
    this.retryDeferred();
    return plan;
  }
  retryDeferred() {
    const plan = sync.planDeferred({ local: this.entries, sidecar: this.sidecar, ctx: makeCtx(this, this.ctxExtra) });
    this.apply(plan);
    this.sidecar = sync.settlePull(this.sidecar, plan, this.entries.map(e => ({ id: e.id, revision: e.revision })));
  }
  push(server) {
    const plan = sync.planPush({ local: this.entries, sidecar: this.sidecar, ctx: makeCtx(this, this.ctxExtra) });
    const results = plan.batches.flatMap(b => server.push(b));
    const settled = sync.settlePush(this.sidecar, plan, results);
    this.sidecar = settled.sidecar;
    return { plan, ...settled };
  }
  cycle(server) {
    let loops = 0, conflicts = 0;
    for (;;) {
      this.pull(server);
      const r = this.push(server);
      loops++;
      if (!r.conflict) return { loops, conflicts };
      conflicts++;
      assert.ok(loops < 3, "conflict loop");
    }
  }
}

test("sync: signed-out defaults and the module is pure data (no I/O, no clock)", () => {
  assert.deepEqual(sync.emptySidecar(), { v: 1, cursor: 0, base: {}, alias: {}, deferredDeletes: [], localOnly: [], pending: false });
  for (const banned of ["fetch", "XMLHttpRequest", "localStorage", "indexedDB", "document", "window", "Date", "Math.random", "crypto", "setTimeout"])
    assert.ok(!new RegExp("\\b" + banned.replace(".", "\\.") + "\\b").test(SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), banned);
});

test("sync: planning never mutates its inputs", () => {
  const dev = new Device([{ id: "a", record: rec("Alpha") }]);
  dev.sidecar = sync.emptySidecar();
  const remote = [{ scale_id: "r1", rev: 1, deleted: false, record: rec("Beta") }];
  const args = deepFreeze({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: { ...makeCtx(dev), usedIds: ["a"] } });
  const plan = sync.planPull(args);
  deepFreeze(plan);
  sync.settlePull(args.sidecar, plan, [{ id: "a", revision: 1 }, { id: plan.ops[0].id, revision: 1 }]);
  sync.planPush({ local: args.local, sidecar: args.sidecar, ctx: args.ctx });
});

test("sync: a remote row with no local copy is inserted with its remote id", () => {
  const dev = new Device([{ id: "a", record: rec("Alpha") }]);
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 3, deleted: false, record: rec("Beta") });
  const plan = dev.pull(server);
  assert.equal(plan.ops.length, 1);
  assert.deepEqual({ op: plan.ops[0].op, id: plan.ops[0].id, remoteId: plan.ops[0].remoteId }, { op: "insert", id: "r1", remoteId: "r1" });
  assert.equal(dev.sidecar.cursor, 3);
  assert.deepEqual(dev.sidecar.base.r1, { rev: 3, localRevision: 1 });
});

test("sync: pull then push sends 0 rows (R1-5, base is the post-apply revision)", () => {
  const dev = new Device();
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: rec("Beta") });
  server.rows.set("r2", { scale_id: "r2", rev: 2, deleted: false, record: rec("Gamma") });
  dev.pull(server);
  server.rows.set("r1", { scale_id: "r1", rev: 3, deleted: false, record: rec("Beta2") });
  dev.pull(server);
  assert.deepEqual(dev.names(), ["Beta2", "Gamma"]);
  assert.equal(dev.entries.find(e => e.id === "r1").revision, 2);
  const plan = sync.planPush({ local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.rows, []);
  assert.deepEqual(plan.batches, []);
});

test("sync: a local edit pushes with base_rev and settles to no further rows", () => {
  const dev = new Device();
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: rec("Beta") });
  server.rev = 1;
  dev.pull(server);
  dev.edit("r1", "Beta!");
  const r = dev.push(server);
  assert.deepEqual(r.plan.rows, [{ scale_id: "r1", base_rev: 1, record: rec("Beta!"), deleted: false }]);
  assert.equal(dev.sidecar.base.r1.rev, 2);
  assert.deepEqual(dev.push(server).plan.rows, []);
});

test("sync: a new local scale pushes as a new row keyed by its instance id", () => {
  const dev = new Device();
  const server = new Server();
  const id = dev.add("Fresh");
  const r = dev.push(server);
  assert.deepEqual(r.plan.rows, [{ scale_id: id, base_rev: null, record: rec("Fresh"), deleted: false }]);
  assert.equal(dev.sidecar.base[id].rev, 1);
});

test("sync: a local delete pushes a tombstone and propagates to another device (D3)", () => {
  const a = new Device(), b = new Device(), server = new Server();
  const id = a.add("Keep"); a.add("Gone");
  const gone = a.find("Gone").id;
  a.cycle(server); b.cycle(server);
  assert.deepEqual(b.names(), ["Gone", "Keep"]);
  a.del(gone);
  const r = a.push(server);
  assert.deepEqual(r.plan.rows, [{ scale_id: gone, base_rev: 2, record: null, deleted: true }]);
  b.cycle(server);
  assert.deepEqual(b.names(), ["Keep"]);
  assert.ok(id);
  assert.equal(b.sidecar.base[gone], undefined);
});

test("sync: delete on both devices is a no-op for the second tombstone", () => {
  const a = new Device(), b = new Device(), server = new Server();
  a.add("Keep"); const x = a.add("X");
  a.cycle(server); b.cycle(server);
  a.del(x); b.del(x);
  a.push(server);
  b.pull(server);
  assert.deepEqual(b.push(server).plan.rows, []);
  assert.deepEqual(b.names(), ["Keep"]);
});

test("sync: a tombstone for an id the device never knew is never sent", () => {
  const dev = new Device();
  dev.sidecar = { ...sync.emptySidecar(), cursor: 5 };
  assert.deepEqual(sync.planPush({ local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) }).rows, []);
});

test("sync: revival on a device that used the id gets a fresh local id plus alias and pushes to the remote id (R1-1)", () => {
  const a = new Device(), b = new Device(), server = new Server();
  a.add("Keep"); const x = a.add("Shared");
  a.cycle(server); b.cycle(server);
  b.del(x);
  a.edit(x, "Shared edited");
  a.push(server);
  const plan = b.pull(server);
  const ins = plan.ops.find(o => o.op === "insert");
  assert.ok(ins && ins.reason === "revive" && ins.remoteId === x && ins.id !== x);
  assert.equal(b.sidecar.alias[ins.id], x);
  assert.ok(b.used.has(x), "the deleted id stays used");
  assert.deepEqual(b.names(), ["Keep", "Shared edited"]);
  b.edit(ins.id, "Shared again");
  const r = b.push(server);
  assert.deepEqual(r.plan.rows.map(x2 => [x2.scale_id, x2.deleted]), [[x, false]]);
  a.cycle(server);
  assert.deepEqual(a.names(), ["Keep", "Shared again"]);
});

test("sync: revive on A, edit on B, A pulls twice -> exactly one scale on A, updated in place (R2-1)", () => {
  const a = new Device(), b = new Device(), server = new Server();
  a.add("Keep"); const x = a.add("Shared");
  a.cycle(server); b.cycle(server);
  a.del(x);
  b.edit(x, "B1");
  b.push(server);
  const first = a.pull(server);
  const revived = first.ops.find(o => o.reason === "revive");
  assert.ok(revived);
  a.push(server);
  b.edit(x, "B2");
  b.cycle(server);
  a.pull(server);
  a.pull(server);
  assert.deepEqual(a.names(), ["B2", "Keep"]);
  assert.equal(a.entries.filter(e => sync.remoteOf(a.sidecar, e.id) === x).length, 1);
  assert.equal(a.entries.find(e => e.record.n === "B2").id, revived.id);
});

test("sync: edit on A beats delete on B and no bytes are lost", () => {
  const a = new Device(), b = new Device(), server = new Server();
  a.add("Keep"); const x = a.add("Shared");
  a.cycle(server); b.cycle(server);
  b.del(x); b.push(server);
  a.edit(x, "A edit");
  a.cycle(server);
  b.cycle(server);
  assert.deepEqual(a.names(), ["A edit", "Keep"]);
  assert.deepEqual(b.names(), ["A edit", "Keep"]);
});

test("sync: remote delete vs unedited local removes it; vs edited local keeps and revives it", () => {
  const a = new Device(), b = new Device(), server = new Server();
  a.add("Keep"); const x = a.add("X"); const y = a.add("Y");
  a.cycle(server); b.cycle(server);
  a.del(x); a.del(y); a.push(server);
  b.edit(y, "Y edited");
  const plan = b.pull(server);
  assert.deepEqual(plan.ops.map(o => [o.op, o.id]), [["remove", x]]);
  assert.equal(plan.ops[0].expectedRevision, 1);
  b.push(server);
  assert.deepEqual(b.names(), ["Keep", "Y edited"]);
  a.cycle(server);
  assert.deepEqual(a.names(), ["Keep", "Y edited"]);
  assert.equal(server.rows.get(y).deleted, false);
});

test("sync: edit-vs-edit converges to exactly two scales on both devices in one pull+push cycle (R1-4)", () => {
  const a = new Device(), b = new Device(), server = new Server();
  const x = a.add("Base");
  a.cycle(server); b.cycle(server);
  a.edit(x, "Base A"); b.edit(x, "Base B");
  a.cycle(server);
  const rb = b.cycle(server);
  assert.equal(rb.conflicts, 0, "no conflict loop");
  a.cycle(server); b.cycle(server);
  assert.equal(a.names().length, 2);
  assert.deepEqual(a.names(), b.names());
  assert.deepEqual(b.entries.map(e => e.record.n).sort().map(n => n.replace(/ \(2\)$/, "")), ["Base A", "Base B"]);
  for (const d of [a, b]) {
    const again = d.push(server);
    assert.deepEqual(again.plan.rows, []);
  }
});

test("sync: edit-vs-edit with equal bodies just advances the base", () => {
  const a = new Device(), b = new Device(), server = new Server();
  const x = a.add("Base");
  a.cycle(server); b.cycle(server);
  a.edit(x, "Same"); b.edit(x, "Same");
  a.cycle(server);
  const plan = b.pull(server);
  assert.deepEqual(plan.ops, []);
  assert.deepEqual(b.push(server).plan.rows, []);
  assert.deepEqual(b.names(), ["Same"]);
});

test("sync: first sign-in meaning match adopts the remote id, no duplicate (R1-6)", () => {
  const dev = new Device([{ id: "local-1", record: { ...rec("Kurd"), s: "same" } }]);
  const server = new Server();
  server.rows.set("remote-1", { scale_id: "remote-1", rev: 4, deleted: false, record: { ...rec("Kurd"), s: "same" } });
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops, []);
  assert.equal(dev.sidecar.alias["local-1"], "remote-1");
  assert.deepEqual(dev.sidecar.base["remote-1"], { rev: 4, localRevision: 1 });
  assert.deepEqual(dev.push(server).plan.rows, []);
  assert.equal(dev.entries.length, 1);
});

test("sync: meaning match with a different body treats the local copy as edited and pushes it once", () => {
  const dev = new Device([{ id: "local-1", record: { ...rec("Kurd"), s: "mine" } }]);
  const server = new Server();
  server.rows.set("remote-1", { scale_id: "remote-1", rev: 4, deleted: false, record: { ...rec("Kurd"), s: "theirs" } });
  dev.pull(server);
  const r = dev.push(server);
  assert.deepEqual(r.plan.rows.map(x => [x.scale_id, x.base_rev]), [["remote-1", 4]]);
  assert.equal(dev.entries.length, 1);
  assert.deepEqual(dev.push(server).plan.rows, []);
});

test("sync: an identity collision without a meaning match makes a renamed copy under a fresh id (R1-6)", () => {
  const ctxDescribe = record => ({ meaning: "m:" + record.n + record.s, deckId: "shared-deck", identity: "i:" + record.s });
  const dev = new Device([{ id: "local-1", record: { ...rec("Local"), s: "one" } }]);
  dev.ctxExtra = { describe: ctxDescribe };
  const server = new Server();
  server.rows.set("remote-1", { scale_id: "remote-1", rev: 2, deleted: false, record: { ...rec("Remote"), s: "two" } });
  const plan = dev.pull(server);
  const ins = plan.ops[0];
  assert.equal(ins.op, "insert");
  assert.equal(ins.reason, "collision-copy");
  assert.notEqual(ins.id, "remote-1");
  assert.equal(ins.record.n, "Remote (2)");
  assert.equal(dev.sidecar.alias[ins.id], "remote-1");
  assert.deepEqual(dev.sidecar.base["remote-1"], { rev: 2, localRevision: null });
  assert.equal(dev.entries.length, 2);
});

test("sync: a delete that would empty the device is deferred, never applied alone (R1-7)", () => {
  const dev = new Device([{ id: "x", record: rec("Only") }]);
  dev.sidecar = { ...sync.emptySidecar(), base: { x: { rev: 1, localRevision: 1 } } };
  const remote = [{ scale_id: "x", rev: 2, deleted: true, record: rec("Only") }];
  const plan = sync.planPull({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.ops, []);
  const sc = sync.settlePull(dev.sidecar, plan, [{ id: "x", revision: 1 }]);
  assert.deepEqual(sc.deferredDeletes, ["x"]);
  assert.deepEqual(sync.planPush({ local: dev.entries, sidecar: sc, ctx: makeCtx(dev) }).rows, [], "never pushed as live while deferred");
  const still = sync.planDeferred({ local: dev.entries, sidecar: sc, ctx: makeCtx(dev) });
  assert.deepEqual(still.ops, []);
  const withOther = [...dev.entries, { id: "y", revision: 1, record: rec("Other") }];
  const applied = sync.planDeferred({ local: withOther, sidecar: sc, ctx: makeCtx(dev) });
  assert.deepEqual(applied.ops.map(o => [o.op, o.id]), [["remove", "x"]]);
  assert.equal(applied.ops[0].expectedRevision, 1);
  const sc2 = sync.settlePull(sc, applied, [{ id: "y", revision: 1 }]);
  assert.deepEqual(sc2.deferredDeletes, []);
  assert.equal(sc2.base.x, undefined);
});

test("sync: a deferred delete is dropped when the scale is edited meanwhile, and the edit revives the row (R1-7)", () => {
  const dev = new Device([{ id: "x", record: rec("Only") }]);
  const server = new Server();
  server.rows.set("x", { scale_id: "x", rev: 1, deleted: false, record: rec("Only") });
  dev.pull(server);
  server.rows.set("x", { scale_id: "x", rev: 2, deleted: true, record: rec("Only") });
  dev.pull(server);
  assert.deepEqual(dev.sidecar.deferredDeletes, ["x"]);
  dev.edit("x", "Only edited");
  dev.retryDeferred();
  assert.deepEqual(dev.sidecar.deferredDeletes, []);
  assert.equal(dev.entries.length, 1);
  const r = dev.push(server);
  assert.deepEqual(r.plan.rows.map(x => [x.scale_id, x.base_rev, x.deleted]), [["x", 2, false]]);
  assert.equal(server.rows.get("x").deleted, false);
});

test("sync: builtin scales count as visible for the last-visible guard", () => {
  const dev = new Device([{ id: "x", record: rec("Only") }]);
  dev.sidecar = { ...sync.emptySidecar(), base: { x: { rev: 1, localRevision: 1 } } };
  const remote = [{ scale_id: "x", rev: 2, deleted: true, record: rec("Only") }];
  const plan = sync.planPull({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev, { builtinVisible: 1 }) });
  assert.deepEqual(plan.ops.map(o => o.op), ["remove"]);
  assert.equal(plan.ops[0].expectedRevision, 1);
});

test("sync: localOnly entries are never in a push plan or a delete (R1-8)", () => {
  const dev = new Device([{ id: "l1", record: rec("Mine") }, { id: "l2", record: rec("Also") }]);
  dev.sidecar = { ...sync.emptySidecar(), localOnly: ["l1"] };
  const plan = sync.planPush({ local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.rows.map(r => r.scale_id), ["l2"]);
  const gone = sync.planPush({ local: [dev.entries[1]], sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.ok(gone.rows.every(r => !r.deleted), "deleting a localOnly scale sends nothing");
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: true, record: rec("Mine") });
  const pulled = sync.planPull({ remote: server.pull(0), local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(pulled.ops, []);
});

test("sync: a localOnly scale is not matched by meaning to a remote row", () => {
  const dev = new Device([{ id: "l1", record: rec("Kurd") }]);
  dev.sidecar = { ...sync.emptySidecar(), localOnly: ["l1"] };
  const remote = [{ scale_id: "r1", rev: 1, deleted: false, record: rec("Kurd") }];
  const plan = sync.planPull({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.equal(plan.ops.length, 1);
  assert.equal(plan.ops[0].op, "insert");
  assert.equal(plan.ops[0].remoteId, "r1");
  assert.deepEqual(plan.alias, {});
});

test("sync: first-sync audit counts only scales unmatched after matching; re-sign-in to the same account gives N=0 (R3-6)", () => {
  const server = new Server();
  const a = new Device();
  a.add("One"); a.add("Two");
  a.sidecar = sync.emptySidecar();
  a.cycle(server);
  const reSign = new Device(a.entries.map(e => ({ id: e.id, record: e.record, revision: e.revision + 3 })));
  reSign.cycle(server);
  const audit = sync.firstSyncAudit({ local: reSign.entries, sidecar: reSign.sidecar });
  assert.deepEqual(audit.ids, []);
  assert.equal(server.rows.size, 2);

  const dev = new Device([{ id: "l1", record: rec("Mine") }, { id: "l2", record: rec("Kurd") }]);
  server.rows.set("r1", { scale_id: "r1", rev: 9, deleted: false, record: rec("Kurd") });
  dev.pull(server);
  const held = sync.firstSyncAudit({ local: dev.entries, sidecar: dev.sidecar });
  assert.deepEqual(held.ids, ["l1"]);
  assert.deepEqual(held.sidecar.localOnly, ["l1"]);
  const rows = sync.planPush({ local: dev.entries, sidecar: held.sidecar, ctx: makeCtx(dev) }).rows;
  assert.deepEqual(rows, [], "held scales wait for the prompt");
  const released = sync.releaseLocal(held.sidecar, ["l1"]);
  assert.deepEqual(released.localOnly, []);
  assert.deepEqual(sync.planPush({ local: dev.entries, sidecar: released, ctx: makeCtx(dev) }).rows.map(r => r.scale_id), ["l1"]);
});

test("sync: pendingLocalIds lists localOnly scales that still exist", () => {
  const sc = { ...sync.emptySidecar(), localOnly: ["a", "gone"] };
  assert.deepEqual(sync.pendingLocalIds({ local: [{ id: "a", revision: 1, record: {} }], sidecar: sc }), ["a"]);
});

test("sync: a RECORD_VERSION bump keeps identity (id-keyed, never content-keyed)", () => {
  const dev = new Device();
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: rec("Beta", 5) });
  dev.pull(server);
  server.rows.set("r1", { scale_id: "r1", rev: 2, deleted: false, record: { ...rec("Beta", 6), extra: true } });
  const planned = dev.entries[0].revision;
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops.map(o => [o.op, o.id]), [["overwrite", "r1"]]);
  assert.equal(plan.ops[0].expectedRevision, planned);
  assert.equal(dev.entries.length, 1);
  assert.deepEqual(dev.push(server).plan.rows, []);
});

test("sync: an unreadable remote record is applied opaque and never pushed back rewritten", () => {
  const dev = new Device();
  const readable = record => record.v <= 5;
  dev.ctxExtra = { readable };
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: rec("Future", 9) });
  const plan = dev.pull(server);
  assert.equal(plan.ops[0].opaque, true);
  assert.deepEqual(dev.push(server).plan.rows, []);
  const local = [{ id: "z", revision: 1, record: rec("Future2", 9) }];
  assert.deepEqual(sync.planPush({ local, sidecar: sync.emptySidecar(), ctx: makeCtx(dev, { readable }) }).rows, []);
});

const bump = (dev, id, name, v) => { const e = dev.entries.find(x => x.id === id); e.record = { ...e.record, n: name, v }; e.revision++; };
const serverNames = server => [...server.rows.values()].filter(r => !r.deleted).map(r => r.record.n).sort();

test("sync: edit-vs-edit with an unreadable remote keeps both bodies on the server and on the newer build, no loop", () => {
  const server = new Server();
  const a = new Device(), b = new Device();
  a.ctxExtra = { readable: record => record.v <= 5 };
  const x = a.add("Base");
  a.cycle(server); b.cycle(server);
  bump(b, x, "B edit", 9);
  b.cycle(server);
  a.edit(x, "A edit");
  a.cycle(server); b.cycle(server); a.cycle(server); b.cycle(server);
  assert.deepEqual(serverNames(server), ["A edit", "B edit"]);
  assert.deepEqual(b.names(), ["A edit", "B edit"]);
  assert.equal(b.find("B edit").id, x);
  assert.equal(server.rows.get(x).record.v, 9);
  assert.deepEqual(a.push(server).plan.rows, []);
  assert.deepEqual(b.push(server).plan.rows, []);
});

test("sync: no-base same-id divergence with an unreadable remote keeps both bodies on the server and on the newer build, no loop", () => {
  const server = new Server();
  const b = new Device(), a = new Device([{ id: "x", record: rec("A edit") }]);
  a.ctxExtra = { readable: record => record.v <= 5 };
  server.rows.set("x", { scale_id: "x", rev: 1, deleted: false, record: rec("B edit", 9) });
  server.rev = 1;
  b.cycle(server);
  a.cycle(server); b.cycle(server); a.cycle(server); b.cycle(server);
  assert.deepEqual(serverNames(server), ["A edit", "B edit"]);
  assert.deepEqual(b.names(), ["A edit", "B edit"]);
  assert.equal(server.rows.get("x").record.v, 9);
  assert.deepEqual(a.push(server).plan.rows, []);
  assert.deepEqual(b.push(server).plan.rows, []);
});

test("sync: a deferred delete with no base is kept as committed and is never pushed live", () => {
  const dev = new Device([{ id: "x", record: rec("Only") }]);
  const server = new Server();
  server.rows.set("x", { scale_id: "x", rev: 2, deleted: true, record: rec("Only") });
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops, []);
  assert.deepEqual(dev.sidecar.deferredDeletes, ["x"]);
  assert.equal(dev.sidecar.base.x.localRevision, dev.entries[0].revision);
  assert.deepEqual(dev.push(server).plan.rows, []);
});

test("sync: a localOnly entry is never removed or overwritten by a remote row with its id", () => {
  const dev = new Device([{ id: "x", record: rec("Mine") }, { id: "y", record: rec("Other") }]);
  dev.sidecar = { ...sync.emptySidecar(), localOnly: ["x"] };
  const tomb = [{ scale_id: "x", rev: 1, deleted: true, record: rec("Mine") }];
  const t = sync.planPull({ remote: tomb, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(t.ops, []);
  assert.deepEqual(t.baseUpdates, []);
  const live = [{ scale_id: "x", rev: 1, deleted: false, record: rec("Theirs") }];
  const l = sync.planPull({ remote: live, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(l.ops, []);
  assert.deepEqual(l.baseUpdates, []);
});

test("sync: a local scale with no base whose id is also a remote row is not adopted by another remote row of the same meaning", () => {
  const dev = new Device([{ id: "x", record: rec("Kurd") }]);
  const remote = [
    { scale_id: "r1", rev: 1, deleted: false, record: rec("Kurd") },
    { scale_id: "x", rev: 2, deleted: false, record: rec("Kurd") }
  ];
  const plan = sync.planPull({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.alias, {});
  assert.deepEqual(plan.ops.map(o => [o.op, o.id]), [["insert", "r1"]]);
});

test("sync: replaces is dropped when the seed slot is held or hidden locally", () => {
  const dev = new Device();
  const taken = new Set(["seed-a"]);
  dev.ctxExtra = { slotTaken: seed => taken.has(seed) };
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: { ...rec("A"), o: { replaces: "seed-a", palette: 2 } } });
  server.rows.set("r2", { scale_id: "r2", rev: 2, deleted: false, record: { ...rec("B"), o: { replaces: "seed-b" } } });
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops[0].record.o, { palette: 2 });
  assert.deepEqual(plan.ops[1].record.o, { replaces: "seed-b" });
});

test("sync: two replaces claims on one seed in the same pull keep only the first", () => {
  const dev = new Device();
  dev.ctxExtra = { slotTaken: () => false };
  const server = new Server();
  server.rows.set("r1", { scale_id: "r1", rev: 1, deleted: false, record: { ...rec("A"), o: { replaces: "s" } } });
  server.rows.set("r2", { scale_id: "r2", rev: 2, deleted: false, record: { ...rec("B"), o: { replaces: "s" } } });
  const plan = dev.pull(server);
  assert.deepEqual([plan.ops[0].record.o, plan.ops[1].record.o], [{ replaces: "s" }, {}]);
});

test("sync: sidecar lost but scales kept: a remote tombstone applies only when bodies are equal; otherwise the local copy revives it (F22)", () => {
  const server = new Server();
  server.rows.set("same", { scale_id: "same", rev: 3, deleted: true, record: rec("Same") });
  server.rows.set("diff", { scale_id: "diff", rev: 4, deleted: true, record: rec("Diff") });
  server.rows.set("purged", { scale_id: "purged", rev: 5, deleted: true, record: null });
  const dev = new Device([
    { id: "same", record: rec("Same") }, { id: "diff", record: rec("Diff changed") },
    { id: "purged", record: rec("Purged") }, { id: "keep", record: rec("Keep") }
  ]);
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops.map(o => [o.op, o.id]), [["remove", "same"]]);
  assert.deepEqual(dev.names(), ["Diff changed", "Keep", "Purged"]);
  const r = dev.push(server);
  assert.deepEqual(r.plan.rows.map(x => [x.scale_id, x.base_rev]).sort(), [["diff", 4], ["keep", null], ["purged", 5]]);
  assert.equal(server.rows.get("diff").deleted, false);
});

test("sync: sidecar lost with a live remote of the same id and a different body keeps both bodies, local at the remote rev, remote as a conflict copy", () => {
  const server = new Server();
  server.rows.set("x", { scale_id: "x", rev: 2, deleted: false, record: rec("Theirs") });
  const dev = new Device([{ id: "x", record: rec("Mine") }]);
  const plan = dev.pull(server);
  assert.deepEqual(plan.ops.map(o => [o.op, o.reason]), [["insert", "conflict-copy"]]);
  assert.deepEqual(dev.names(), ["Mine", "Theirs (2)"]);
  assert.deepEqual(dev.sidecar.base.x, { rev: 2, localRevision: null });
  const rows = dev.push(server).plan.rows;
  assert.deepEqual(rows.map(r => r.base_rev).sort(), [2, null]);
  assert.equal(server.rows.get("x").record.n, "Mine");
});

test("sync: re-sign-in after the other device edited meanwhile keeps both bodies on both devices with no conflict loop", () => {
  const server = new Server();
  const a = new Device([{ id: "x", record: rec("Orig") }]);
  const b = new Device([{ id: "x", record: rec("Orig") }]);
  a.cycle(server); b.cycle(server);
  a.sidecar = sync.emptySidecar();
  b.edit("x", "Edited on B");
  b.cycle(server);
  const r = a.cycle(server);
  assert.equal(r.conflicts, 0);
  b.cycle(server); a.cycle(server);
  assert.ok(a.names().includes("Orig") && a.names().some(n => n.startsWith("Edited on B")));
  assert.equal(a.entries.length, 2);
  assert.equal(b.entries.length, 2);
  assert.deepEqual(a.names(), b.names());
  assert.deepEqual(a.push(server).plan.rows, []);
  assert.deepEqual(b.push(server).plan.rows, []);
});

test("sync: rows pushed in batches of at most 200", () => {
  const dev = new Device();
  for (let i = 0; i < 450; i++) dev.add("S" + i);
  const plan = sync.planPush({ local: dev.entries, sidecar: sync.emptySidecar(), ctx: makeCtx(dev) });
  assert.equal(sync.MAX_ROWS_PER_PUSH, 200);
  assert.equal(plan.rows.length, 450);
  assert.deepEqual(plan.batches.map(b => b.length), [200, 200, 50]);
});

test("sync: settlePush records refusals and conflicts without touching base, and a refused unknown tombstone drops its base", () => {
  const dev = new Device([{ id: "a", record: rec("A") }]);
  dev.sidecar = { ...sync.emptySidecar(), base: { a: { rev: 1, localRevision: 0 }, gone: { rev: 2, localRevision: 1 } } };
  dev.used.add("gone");
  const plan = sync.planPush({ local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.rows.map(r => r.scale_id).sort(), ["a", "gone"]);
  const out = sync.settlePush(dev.sidecar, plan, [{ scale_id: "a", refused: "cap" }, { scale_id: "gone", refused: "unknown" }]);
  assert.deepEqual(out.refused, [{ scale_id: "a", refused: "cap" }, { scale_id: "gone", refused: "unknown" }]);
  assert.equal(out.sidecar.base.gone, undefined);
  assert.deepEqual(out.sidecar.base.a, { rev: 1, localRevision: 0 });
  assert.equal(out.sidecar.pending, true);
  const conflict = sync.settlePush(dev.sidecar, plan, [{ scale_id: "a", conflict: true }]);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.sidecar.pending, true);
});

test("sync: the cursor advances to the highest rev seen and never goes back", () => {
  const dev = new Device();
  dev.sidecar = { ...sync.emptySidecar(), cursor: 10 };
  const plan = sync.planPull({ remote: [{ scale_id: "r", rev: 7, deleted: true, record: null }], local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.equal(plan.cursor, 10);
  const plan2 = sync.planPull({ remote: [{ scale_id: "r", rev: 12, deleted: true, record: null }], local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.equal(plan2.cursor, 12);
});

test("sync: a remote tombstone with no local copy changes nothing and drops a stale base", () => {
  const dev = new Device();
  dev.sidecar = { ...sync.emptySidecar(), base: { r: { rev: 1, localRevision: 1 } } };
  dev.used.add("r");
  const plan = sync.planPull({ remote: [{ scale_id: "r", rev: 2, deleted: true, record: null }], local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.ops, []);
  assert.equal(sync.settlePull(dev.sidecar, plan, []).base.r, undefined);
});

test("sync: a local delete not yet pushed is kept deleted when the remote row has not moved", () => {
  const dev = new Device();
  dev.sidecar = { ...sync.emptySidecar(), base: { r: { rev: 3, localRevision: 1 } } };
  dev.used.add("r");
  const plan = sync.planPull({ remote: [{ scale_id: "r", rev: 3, deleted: false, record: rec("R") }], local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.deepEqual(plan.ops, []);
  assert.deepEqual(sync.planPush({ local: [], sidecar: dev.sidecar, ctx: makeCtx(dev) }).rows, [{ scale_id: "r", base_rev: 3, record: null, deleted: true }]);
});

test("sync: three devices converge after edits, deletes and adds (smoke)", () => {
  const server = new Server();
  const [a, b, c] = [new Device(), new Device(), new Device()];
  const ids = ["One", "Two", "Three"].map(n => a.add(n));
  a.cycle(server); b.cycle(server); c.cycle(server);
  a.edit(ids[0], "One a");
  b.del(ids[1]);
  c.add("Four");
  for (let i = 0; i < 2; i++) for (const d of [a, b, c]) d.cycle(server);
  assert.deepEqual(a.names(), b.names());
  assert.deepEqual(b.names(), c.names());
  assert.deepEqual(a.names(), ["Four", "One a", "Three"]);
});

const hold = dev => { dev.sidecar = sync.firstSyncAudit({ local: dev.entries, sidecar: dev.sidecar }).sidecar; };
const release = dev => { dev.sidecar = sync.releaseLocal(dev.sidecar, dev.sidecar.localOnly); };

test("sync: a localOnly scale released after the account gained the same id converges with both bodies and no conflict loop", () => {
  const server = new Server();
  const a = new Device([{ id: "x", record: rec("Mine A") }]), b = new Device([{ id: "x", record: rec("Mine B") }]);
  hold(a);
  b.cycle(server);
  a.pull(server);
  a.edit("x", "Mine A edited");
  release(a);
  assert.ok(a.cycle(server).loops <= 2);
  b.cycle(server); a.cycle(server);
  assert.deepEqual(serverNames(server), ["Mine A edited", "Mine B (2)"]);
  assert.deepEqual(a.names(), ["Mine A edited", "Mine B (2)"]);
  assert.deepEqual(b.names(), ["Mine A edited", "Mine B (2)"]);
  assert.equal(a.sidecar.pending, false);
});

test("sync: a held localOnly row does not move the cursor past it; rows before it do", () => {
  const dev = new Device([{ id: "x", record: rec("Mine") }]);
  dev.sidecar = { ...sync.emptySidecar(), localOnly: ["x"] };
  const remote = [
    { scale_id: "r1", rev: 1, deleted: false, record: rec("One") },
    { scale_id: "x", rev: 2, deleted: false, record: rec("Theirs") },
    { scale_id: "r3", rev: 3, deleted: false, record: rec("Three") }
  ];
  const plan = sync.planPull({ remote, local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) });
  assert.equal(plan.cursor, 1);
  assert.deepEqual(plan.ops.map(o => o.id).sort(), ["r1", "r3"]);
  const free = sync.planPull({ remote, local: dev.entries, sidecar: sync.emptySidecar(), ctx: makeCtx(dev) });
  assert.equal(free.cursor, 3);
});

test("sync: a localOnly scale deleted before release still receives the account's row", () => {
  const server = new Server();
  const a = new Device([{ id: "x", record: rec("Theirs") }]), b = new Device([{ id: "x", record: rec("Mine") }]);
  a.cycle(server);
  hold(b);
  b.cycle(server);
  b.del("x");
  release(b);
  b.cycle(server);
  assert.deepEqual(b.names(), ["Theirs"]);
});

test("sync: an unreadable revived scale is matched by body after a sign-out and sign-in, no duplicate", () => {
  const server = new Server();
  const a = new Device(), b = new Device();
  a.ctxExtra = { readable: record => record.v <= 5 };
  const x = a.add("Base");
  a.cycle(server); b.cycle(server);
  a.del(x);
  bump(b, x, "B v6", 6);
  b.cycle(server);
  a.cycle(server);
  assert.equal(a.entries.length, 1);
  a.sidecar = sync.emptySidecar();
  a.cycle(server);
  assert.equal(a.entries.length, 1);
  assert.deepEqual(a.names(), ["B v6"]);
  assert.deepEqual(serverNames(server), ["B v6"]);
});

test("sync: bounded two-device model holds no-loss, convergence and no endless conflict (depth 3)", () => {
  const strip = n => n.replace(/( \(\d+\))+$/, "");
  const modelDescribe = r => r && r.n ? { meaning: "m:" + strip(r.n), deckId: "d:" + strip(r.n), identity: r.s } : null;
  const modelCopy = r => ({ ...clone(r), n: r.n + " (2)" });
  let idc = 0;
  const mid = () => "id-" + (++idc);
  const world = { parent: new Map(), deleted: new Set() };
  class Dev {
    constructor(tag, entries, old) { this.tag = tag; this.entries = clone(entries); this.used = new Set(entries.map(e => e.id)); this.sc = sync.emptySidecar(); this.old = old; this.k = 0; this.race = null; }
    ctx() { return { newId: mid, usedIds: [...this.used], builtinVisible: 0, describe: modelDescribe, copyName: modelCopy, readable: this.old ? r => !(r && r.v > 5) : undefined }; }
    raceNow(newName) {
      const e = this.entries[0], kind = this.race;
      this.race = null;
      if (!e) return;
      if (kind === "edit") {
        if (this.old && e.record.v > 5) return;
        e.record = { ...e.record, n: newName(this, e.record.n) };
        e.revision++;
      } else { world.deleted.add(strip(e.record.n)); this.entries.shift(); }
    }
    land(p, raceable) {
      if (raceable && this.race && (p.ops.length || p.baseUpdates.length)) this.raceNow(newName);
      const r = applyOps(this.entries, p.ops, { anyId: true, used: [...this.used], builtinVisible: 0 });
      if (r.conflict) return;
      this.entries = r.live;
      for (const id of r.inserted) this.used.add(id);
      this.sc = sync.settlePull(this.sc, p, r.committed, r.skipped);
    }
    pull(s) {
      this.land(sync.planPull({ remote: s.pull(this.sc.cursor), local: this.entries, sidecar: this.sc, ctx: this.ctx() }), true);
      this.land(sync.planDeferred({ local: this.entries, sidecar: this.sc, ctx: this.ctx() }), false);
    }
    push(s) {
      const p = sync.planPush({ local: this.entries, sidecar: this.sc, ctx: this.ctx() });
      const st = sync.settlePush(this.sc, p, p.batches.flatMap(b => s.push(b)));
      this.sc = st.sidecar;
      return st;
    }
    cycle(s) {
      for (let i = 0; i < 3; i++) { this.pull(s); if (!this.push(s).conflict) return true; }
      return false;
    }
  }
  const newName = (d, from) => {
    const n = d.tag + (++d.k) + "." + world.parent.size;
    world.parent.set(n, from ? strip(from) : null);
    return n;
  };
  const step = (d, op, s) => {
    if (op === "add") { const id = mid(); d.entries.push({ id, revision: 1, record: { v: 5, n: newName(d), s: "D3" } }); d.used.add(id); }
    else if (op === "edit" || op === "editV6") {
      const e = d.entries[0];
      if (!e || (d.old && (e.record.v > 5 || op === "editV6"))) return false;
      e.record = { ...e.record, n: newName(d, e.record.n), v: op === "editV6" ? 6 : e.record.v };
      e.revision++;
    } else if (op === "del") { const e = d.entries[0]; if (!e) return false; world.deleted.add(strip(e.record.n)); d.entries.shift(); }
    else if (op === "cycle") { if (!d.cycle(s)) throw new Error("conflict loop"); }
    else if (op === "notNow") d.sc = sync.firstSyncAudit({ local: d.entries, sidecar: d.sc }).sidecar;
    else if (op === "release") { if (!d.sc.localOnly.length) return false; d.sc = sync.releaseLocal(d.sc, d.sc.localOnly); }
    else if (op === "reset") d.sc = sync.emptySidecar();
    else if (op === "raceEdit") d.race = "edit";
    else if (op === "raceDel") d.race = "del";
    return true;
  };
  const X = (n, s) => [{ id: "X", revision: 1, record: { v: 5, n, s } }];
  const CONFIGS = {
    sameIdDiff: () => [X("a0", "D3"), X("b0", "E3")],
    aOnly: () => [X("a0", "D3"), []],
    sameIdSame: () => [X("a0", "D3"), X("a0", "D3")]
  };
  const OPS = ["add", "edit", "editV6", "del", "cycle", "notNow", "release", "reset", "raceEdit", "raceDel"];
  const moves = [0, 1].flatMap(dv => OPS.map(op => [dv, op]));
  const failures = [];
  let runs = 0;
  const run = (cfg, seq) => {
    idc = 0;
    world.parent = new Map([["a0", null], ["b0", null]]); world.deleted = new Set();
    const [ea, eb] = CONFIGS[cfg]();
    const s = new Server(), devs = [new Dev("a", ea, true), new Dev("b", eb, false)];
    const label = seq.map(m => "ab"[m[0]] + "." + m[1]).join(" ");
    try {
      for (const [dv, op] of seq) if (step(devs[dv], op, s) === false) return;
      runs++;
      for (const d of devs) if (d.sc.localOnly.length) d.sc = sync.releaseLocal(d.sc, d.sc.localOnly);
      for (let r = 0; r < 3; r++) for (const d of devs) if (!d.cycle(s)) throw new Error("conflict loop");
      const live = [...s.rows.values()].filter(r => !r.deleted).map(r => r.record.n).sort();
      for (const d of devs) {
        if (d.sc.pending) throw new Error("pending forever");
        const held = d.entries.filter(e => !d.sc.deferredDeletes.includes(d.sc.alias[e.id] || e.id)).map(e => e.record.n).sort();
        if (JSON.stringify(held) !== JSON.stringify(live)) throw new Error("no convergence");
      }
      const present = new Set(live.map(strip)), hasChild = new Set([...world.parent.values()].filter(Boolean));
      for (const n of world.parent.keys()) {
        if (present.has(n) || world.deleted.has(n) || hasChild.has(n)) continue;
        if (cfg !== "sameIdDiff" && n === "b0") continue;
        throw new Error("lost body " + n);
      }
    } catch (e) { failures.push(cfg + ": " + e.message + " | " + label); }
  };
  const walk = (cfg, seq) => { run(cfg, seq); if (seq.length < 3) for (const m of moves) walk(cfg, [...seq, m]); };
  for (const cfg of Object.keys(CONFIGS)) walk(cfg, []);
  assert.ok(runs > 5000);
  assert.deepEqual(failures.slice(0, 3), []);
});

/* ------------------------------------------------------- settle with skipped ops */
/* docs/ENGINE-SPEC.md section 20 (settle contract): the caller passes sync-apply's
   `skipped` list to settlePull; a skipped op leaves its base, alias and cursor alone. */
{
  const ctx = () => ({ newId: uid, usedIds: ["a", "b", "ra", "x"], describe, copyName });
  const row = (id, rev, n, deleted = false) => ({ scale_id: id, rev, deleted, record: deleted ? null : rec(n) });
  const committedOf = local => local.map(e => ({ id: e.id, revision: e.revision }));

  test("settle: a skipped stale overwrite keeps the base and the cursor so the local edit pushes", () => {
    let local = [{ id: "a", revision: 1, record: rec("A") }, { id: "b", revision: 1, record: rec("B") }];
    let sc = { ...sync.emptySidecar(), cursor: 1, base: { a: { rev: 1, localRevision: 1 }, b: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("a", 2, "A-remote")], local, sidecar: sc, ctx: ctx() });
    assert.deepEqual(plan.ops.map(o => [o.op, o.id, o.expectedRevision]), [["overwrite", "a", 1]]);
    local = [{ id: "a", revision: 2, record: rec("A-local-edit") }, local[1]];
    sc = sync.settlePull(sc, plan, committedOf(local), [{ id: "a", reason: "revision" }]);
    assert.deepEqual(sc.base.a, { rev: 1, localRevision: 1 });
    assert.equal(sc.cursor, 1);
    const push = sync.planPush({ local, sidecar: sc, ctx: ctx() });
    assert.deepEqual(push.rows.map(r => [r.scale_id, r.base_rev, r.record.n]), [["a", 1, "A-local-edit"]]);
    const again = sync.planPull({ remote: [row("a", 3, "A-remote-2")], local, sidecar: sc, ctx: ctx() });
    assert.deepEqual(again.ops.map(o => o.op), ["insert"], "a conflict copy, never an overwrite of the edit");
    assert.equal(again.ops[0].reason, "conflict-copy");
  });

  test("settle: without the skipped list the old stranding is what the contract forbids", () => {
    const local = [{ id: "a", revision: 2, record: rec("A-local-edit") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, base: { a: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("a", 2, "A-remote")], local: [{ id: "a", revision: 1, record: rec("A") }], sidecar: sc, ctx: ctx() });
    const sloppy = sync.settlePull(sc, plan, committedOf(local));
    assert.deepEqual(sloppy.base.a, { rev: 2, localRevision: 2 });
    const careful = sync.settlePull(sc, plan, committedOf(local), [{ id: "a", reason: "revision" }]);
    assert.deepEqual(careful.base.a, { rev: 1, localRevision: 1 });
  });

  test("settle: a skipped last-visible remove is deferred, keeping base and alias", () => {
    const local = [{ id: "a", revision: 1, record: rec("A") }, { id: "b", revision: 1, record: rec("B") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, alias: { a: "ra" }, base: { ra: { rev: 1, localRevision: 1 }, b: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("ra", 2, null, true)], local, sidecar: sc, ctx: ctx() });
    assert.deepEqual(plan.ops.map(o => [o.op, o.id]), [["remove", "a"]]);
    assert.deepEqual(plan.alias, {});
    const next = sync.settlePull(sc, plan, committedOf(local), [{ id: "a", reason: "last-visible" }]);
    assert.deepEqual(next.base.ra, { rev: 2, localRevision: 1 });
    assert.deepEqual(next.alias, { a: "ra" });
    assert.deepEqual(next.deferredDeletes, ["ra"]);
    assert.equal(next.cursor, 2);
    assert.deepEqual(sync.planPush({ local, sidecar: next, ctx: ctx() }).rows, [], "the remote delete is not reversed");
    const later = sync.planDeferred({ local, sidecar: next, ctx: { ...ctx(), builtinVisible: 1 } });
    assert.deepEqual(later.ops.map(o => [o.op, o.id, o.expectedRevision]), [["remove", "a", 1]]);
  });

  test("settle: a skipped stale remove keeps base, alias and holds the cursor", () => {
    let local = [{ id: "a", revision: 1, record: rec("A") }, { id: "b", revision: 1, record: rec("B") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, alias: { a: "ra" }, base: { ra: { rev: 1, localRevision: 1 }, b: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("ra", 2, null, true)], local, sidecar: sc, ctx: ctx() });
    local = [{ id: "a", revision: 2, record: rec("A-edit") }, local[1]];
    const next = sync.settlePull(sc, plan, committedOf(local), [{ id: "a", reason: "revision" }]);
    assert.deepEqual(next.base.ra, { rev: 1, localRevision: 1 });
    assert.deepEqual(next.alias, { a: "ra" });
    assert.equal(next.cursor, 1);
    const replay = sync.planPull({ remote: [row("ra", 2, null, true)], local, sidecar: next, ctx: ctx() });
    assert.deepEqual(replay.ops, [], "the edited scale is kept, not removed");
    assert.equal(replay.baseUpdates[0].mode, "keep");
  });

  test("settle: a remove that is already missing settles as a normal remove", () => {
    const local = [{ id: "b", revision: 1, record: rec("B") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, alias: { a: "ra" }, base: { ra: { rev: 1, localRevision: 1 }, b: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("ra", 2, null, true)], local: [{ id: "a", revision: 1, record: rec("A") }, ...local], sidecar: sc, ctx: ctx() });
    const next = sync.settlePull(sc, plan, committedOf(local), [{ id: "a", reason: "missing" }]);
    assert.equal(next.base.ra, undefined);
    assert.equal(next.cursor, 2);
  });

  test("settle: a skipped insert leaves no base, no alias and holds the cursor", () => {
    const local = [{ id: "b", revision: 1, record: rec("B") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, base: { b: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("rn", 2, "New")], local, sidecar: sc, ctx: ctx() });
    assert.equal(plan.ops[0].op, "insert");
    const next = sync.settlePull(sc, plan, committedOf(local), [{ id: plan.ops[0].id, reason: "id" }]);
    assert.equal(next.base.rn, undefined);
    assert.equal(next.cursor, 1);
  });

  test("settle: the opaque overwrite requires its paired moved copy", () => {
    const local = [{ id: "a", revision: 1, record: rec("Mine") }];
    const sc = { ...sync.emptySidecar() };
    const plan = sync.planPull({ remote: [{ scale_id: "a", rev: 1, deleted: false, record: rec("Theirs") }], local, sidecar: sc, ctx: { ...ctx(), readable: r => r.n !== "Theirs" } });
    const [moved, over] = plan.ops;
    assert.equal(moved.op, "insert");
    assert.equal(over.op, "overwrite");
    assert.equal(over.requires, moved.id);
  });

  test("settle: skipped ops never mutate their inputs", () => {
    const local = [{ id: "a", revision: 2, record: rec("E") }];
    const sc = { ...sync.emptySidecar(), cursor: 1, base: { a: { rev: 1, localRevision: 1 } } };
    const plan = sync.planPull({ remote: [row("a", 2, "R")], local: [{ id: "a", revision: 1, record: rec("A") }], sidecar: sc, ctx: ctx() });
    deepFreeze(sc); deepFreeze(plan);
    sync.settlePull(sc, plan, committedOf(local), deepFreeze([{ id: "a", reason: "revision" }]));
  });
}

{
  const ctx = (extra = {}) => ({ newId: uid, usedIds: ["a", "b", "ra", "x"], describe, copyName, ...extra });
  const row = (id, rev, n, deleted = false) => ({ scale_id: id, rev, deleted, record: deleted ? null : rec(n) });
  const ent = (id, n, revision = 1) => ({ id, revision, record: rec(n) });
  const bs = (rev, localRevision) => ({ rev, localRevision });
  const unreadable = { readable: r => r.n !== "Theirs" };

  const fixtures = [
    { site: "keepOpaque", local: [ent("a", "Mine")], remote: [row("a", 1, "Theirs")], ctx: unreadable },
    { site: "revive-base", local: [ent("b", "B")], remote: [row("ra", 2, "R")], sc: { cursor: 1, base: { ra: bs(1, 1), b: bs(1, 1) } } },
    { site: "first-sync-match", local: [ent("x", "A")], remote: [row("ra", 3, "A")] },
    { site: "new-or-collision", local: [ent("b", "B")], remote: [row("rn", 2, "New")], sc: { cursor: 1, base: { b: bs(1, 1) } } },
    { site: "nobase-equal", local: [ent("a", "A")], remote: [row("a", 3, "A")] },
    { site: "nobase-conflict", local: [ent("a", "A")], remote: [row("a", 3, "Other")] },
    { site: "based-equal", local: [ent("a", "A"), ent("b", "B")], remote: [row("a", 5, "A")], sc: { cursor: 1, base: { a: bs(1, 1), b: bs(1, 1) } } },
    { site: "based-overwrite", local: [ent("a", "A"), ent("b", "B")], remote: [row("a", 2, "A2")], sc: { cursor: 1, base: { a: bs(1, 1), b: bs(1, 1) } } },
    { site: "based-conflict", local: [ent("a", "A-edit", 2), ent("b", "B")], remote: [row("a", 3, "A3")], sc: { cursor: 1, base: { a: bs(1, 1), b: bs(1, 1) } } },
    { site: "tomb-nobase", local: [ent("a", "A"), ent("b", "B")], remote: [row("a", 1, null, true)] },
    { site: "tomb-keep", local: [ent("a", "A-edit", 2), ent("b", "B")], remote: [row("a", 2, null, true)], sc: { cursor: 1, base: { a: bs(1, 1), b: bs(1, 1) } } },
    { site: "defer-lastvisible", local: [ent("a", "A")], remote: [row("a", 2, null, true)], sc: { cursor: 1, base: { a: bs(1, 1) } } },
    { site: "remove-op", local: [ent("a", "A"), ent("b", "B")], remote: [row("a", 2, null, true)], sc: { cursor: 1, base: { a: bs(1, 1), b: bs(1, 1) } } }
  ];

  const planOf = (fx, extra) => { let n = 0; return sync.planPull({ remote: fx.remote, local: fx.local, sidecar: { ...sync.emptySidecar(), ...(fx.sc || {}) }, ctx: ctx({ ...fx.ctx, ...extra, newId: () => "nid-" + (++n) }) }); };
  const scOf = fx => ({ ...sync.emptySidecar(), ...(fx.sc || {}) });
  const stripReplaces = r => { const c = clone(r); if (c.o) { delete c.o.replaces; if (!Object.keys(c.o).length) delete c.o; } return c; };
  const tagReplaces = plan => ({ ...plan, ops: plan.ops.map(o => o.record ? { ...o, record: { ...o.record, o: { replaces: "seed-1" } } } : o) });

  const races = {
    none: { entries: e => e },
    edit: { entries: (entries, id) => entries.map(e => e.id === id ? { ...e, revision: e.revision + 1, record: { ...e.record, n: e.record.n + "-race" } } : e) },
    delete: { entries: (entries, id) => entries.filter(e => e.id !== id) },
    hide: { entries: e => e, planCtx: { builtinVisible: 1 }, commit: { builtinVisible: 0 } },
    claim: { entries: e => e, tag: tagReplaces, commit: { slotTaken: () => true } },
    replace: { entries: e => [...e, { id: "zz-rb", revision: 1, record: { ...rec("Z"), o: { replaces: "seed-2" } } }], tag: tagReplaces },
    import: { entries: e => [...e, ent("zz-i1", "Z1"), ent("zz-i2", "Z2")] },
    reset: { entries: e => e }
  };
  const quiet = new Set(["based-equal", "nobase-equal", "first-sync-match"]);
  const seedServer = fx => {
    const server = new Server();
    const base = fx.sc && fx.sc.base || {};
    const synthetic = Object.entries(base).filter(([rid]) => !fx.remote.some(r => r.scale_id === rid) && fx.local.some(e => e.id === rid))
      .map(([rid, b]) => ({ scale_id: rid, rev: b.rev, deleted: false, record: fx.local.find(e => e.id === rid).record }));
    for (const r of [...synthetic, ...fx.remote]) { server.rows.set(r.scale_id, clone(r)); server.rev = Math.max(server.rev, r.rev); }
    return server;
  };
  const liveNames = server => [...server.rows.values()].filter(r => !r.deleted).map(r => r.record.n).sort();
  const heldNames = d => d.entries.filter(e => !d.sidecar.deferredDeletes.includes(d.sidecar.alias[e.id] || e.id)).map(e => e.record.n).sort();

  test("race matrix: every baseUpdates site is tagged and exercised", () => {
    const planFn = SRC.slice(SRC.indexOf("function planPull"), SRC.indexOf("function planDeferred"));
    const pushes = (planFn.match(/baseUpdates\.push\(/g) || []).length;
    const tags = new Set([...planFn.matchAll(/site: "([a-z-]+)"/gi)].map(m => m[1]));
    assert.equal(pushes, tags.size, "every baseUpdates.push in planPull needs a unique site tag; add a fixture for a new one");
    const seen = new Set();
    for (const fx of fixtures) for (const u of planOf(fx).baseUpdates) seen.add(u.site);
    for (const t of tags) assert.ok(seen.has(t), "no race-matrix fixture exercises site " + t);
    assert.equal((SRC.match(/baseDrops\.push\(/g) || []).length, 4, "baseDrops writers changed; add a fixture and update this pin");
    assert.equal((SRC.match(/deferred\.add\(/g) || []).length, 1, "deferred.add writers changed; add a fixture and update this pin");
    assert.equal((SRC.match(/\bops\.push\(/g) || []).length, 5, "op emitters changed; add a fixture and update this pin");
    assert.equal((SRC.match(/\binsert\(/g) || []).length, 7, "insert emitters changed; add a fixture and update this pin");
  });

  const writerCounts = src => {
    const settle = src.slice(src.indexOf("function settlePull"), src.indexOf("function planPush"));
    const count = (t, r) => (t.match(r) || []).length;
    return {
      aliasSet: count(src, /\balias\[[^\]]+\]\s*=[^=]/g),
      aliasDelete: count(src, /delete\s+(?:next\.)?alias\[/g),
      aliasWhole: count(src, /next\.alias\s*=[^=]/g),
      sourcesSet: count(src, /\bsources\[[^\]]+\]\s*=[^=]/g),
      cursorSet: count(src, /\bcursor\s*=[^=]/g),
      settleBaseSet: count(settle, /next\.base\[[^\]]+\]\s*=[^=]/g),
      settleBaseDelete: count(settle, /delete\s+next\.base\[/g),
      deferredSet: count(src, /deferredDeletes\s*=[^=]/g)
    };
  };
  const WRITERS = { aliasSet: 4, aliasDelete: 4, aliasWhole: 1, sourcesSet: 6, cursorSet: 3, settleBaseSet: 2, settleBaseDelete: 1, deferredSet: 2 };

  test("race matrix: every alias, sources, cursor, base and deferral writer is pinned", () => {
    assert.deepEqual(writerCounts(SRC), WRITERS, "a sidecar or plan writer was added or removed; add a race-matrix fixture that exercises it, then update WRITERS");
  });

  test("race matrix: the writer pin counts a new writer", () => {
    const extra = SRC.replace("function planPush", "function planPush_x() { next.alias[k] = 1; sources[k] = 1; next.cursor = 1; }\n  function planPush");
    const grown = writerCounts(extra);
    assert.equal(grown.aliasSet, WRITERS.aliasSet + 1);
    assert.equal(grown.sourcesSet, WRITERS.sourcesSet + 1);
    assert.equal(grown.cursorSet, WRITERS.cursorSet + 1);
  });

  test("race matrix: observed updates carry the plan-read revision", () => {
    for (const fx of fixtures) {
      const plan = planOf(fx);
      for (const u of plan.baseUpdates) {
        if (u.mode === "observed") assert.equal(typeof u.localRevision, "number", u.site);
        if (u.mode === "committed") assert.ok(plan.ops.some(o => o.id === u.localId), u.site + " has a committed update with no op");
      }
    }
  });

  for (const fx of fixtures) for (const raceName of Object.keys(races)) {
    test("race matrix: " + fx.site + " / " + raceName, () => {
      const race = races[raceName], sc = scOf(fx);
      const plan0 = planOf(fx, race.planCtx), plan = race.tag ? race.tag(plan0) : plan0;
      if (raceName === "reset") {
        deepFreeze(sc);
        assert.deepEqual(planOf(fx, race.planCtx), plan0, "a replan after a refused command is the same plan");
        return;
      }
      const target = (plan.baseUpdates[0] && plan.baseUpdates[0].localId) || (plan.ops[0] && plan.ops[0].id) || fx.local[0].id;
      const raced = race.entries(fx.local, target);
      const r = applyOps(raced, plan.ops, { anyId: true, builtinVisible: 0, ...race.commit });
      if (r.conflict) return;
      const next = sync.settlePull(sc, plan, r.committed, r.skipped);
      assert.ok(Number.isFinite(next.cursor), "cursor finite");
      for (const k of r.skipped) {
        if (k.reason === "last-visible" || (k.reason === "missing" && plan.ops.some(o => o.id === k.id && o.op === "remove"))) continue;
        const src = plan.sources[k.id];
        if (src) assert.ok(next.cursor < src.rev, "cursor " + next.cursor + " is past unsettled rev " + src.rev + " of " + k.id);
      }
      for (const [rid, b] of Object.entries(next.base)) {
        const e = r.live.find(x => (next.alias[x.id] || x.id) === rid);
        const row = fx.remote.find(x => x.scale_id === rid);
        if (!e || !row || row.deleted || b.localRevision === null || b.rev !== row.rev) continue;
        if (e.revision === b.localRevision) assert.deepEqual(stripReplaces(e.record), stripReplaces(row.record), "base claim for " + rid + " must be true");
      }
      const dev = new Device();
      dev.entries = r.live; dev.used = new Set([...fx.local.map(e => e.id), ...Object.keys(sc.base), ...Object.keys(sc.alias), ...r.live.map(e => e.id)]); dev.sidecar = next;
      if (quiet.has(fx.site) && raceName === "none") assert.equal(sync.planPush({ local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) }).rows.length, 0, "a quiet pull pushes nothing");
      const server = seedServer(fx), other = new Device();
      const cycles = () => { for (let i = 0; i < 3; i++) for (const d of [dev, other]) d.cycle(server); };
      cycles();
      const racedHeld = raceName === "edit" && r.live.some(e => e.record.n.includes("-race"));
      if (racedHeld) assert.ok(liveNames(server).some(n => n.includes("-race")) || dev.entries.some(e => e.record.n.includes("-race")), "the raced edit is lost");
      if (racedHeld) assert.ok(liveNames(server).some(n => n.includes("-race")), "the raced edit never reached the server");
      for (const d of [dev, other]) {
        assert.equal(d.sidecar.pending, false, "pending forever");
        assert.deepEqual(heldNames(d), liveNames(server), "no convergence");
      }
      if (raceName === "delete" && fx.remote.some(x => x.scale_id === target && x.deleted)) assert.ok(server.rows.get(target).deleted, "a tombstone was resurrected");
    });
  }

  test("settle R3a: an equal-body pull with a concurrent edit stamps the plan-read revision", () => {
    const fx = fixtures.find(f => f.site === "based-equal");
    const plan = planOf(fx), sc = scOf(fx);
    const edited = [{ id: "a", revision: 2, record: rec("A-edit") }, fx.local[1]];
    const next = sync.settlePull(sc, plan, edited.map(e => ({ id: e.id, revision: e.revision })), []);
    assert.deepEqual(next.base.a, { rev: 5, localRevision: 1 });
    const push = sync.planPush({ local: edited, sidecar: next, ctx: ctx() });
    assert.deepEqual(push.rows.map(r => [r.scale_id, r.base_rev]), [["a", 5]]);
  });

  test("settle R3b: a deferred last-visible delete is not removed after a concurrent edit", () => {
    const fx = fixtures.find(f => f.site === "defer-lastvisible");
    const plan = planOf(fx), sc = scOf(fx);
    const edited = [{ id: "a", revision: 2, record: rec("A-edit") }];
    const next = sync.settlePull(sc, plan, edited.map(e => ({ id: e.id, revision: e.revision })), []);
    assert.deepEqual(next.deferredDeletes, ["a"]);
    const later = sync.planDeferred({ local: edited, sidecar: next, ctx: { ...ctx(), builtinVisible: 1 } });
    assert.deepEqual(later.ops, [], "the edited scale survives");
  });

  test("settle R3c: a first-sync equal-body match with a concurrent edit pushes the edit", () => {
    const fx = fixtures.find(f => f.site === "first-sync-match");
    const plan = planOf(fx), sc = scOf(fx);
    const edited = [{ id: "x", revision: 2, record: rec("A-edit") }];
    const next = sync.settlePull(sc, plan, edited.map(e => ({ id: e.id, revision: e.revision })), []);
    assert.equal(next.base.ra.localRevision, 1);
    const push = sync.planPush({ local: edited, sidecar: next, ctx: ctx() });
    assert.deepEqual(push.rows.map(r => r.scale_id), ["ra"]);
  });

  test("settle N1: a skipped moved-copy insert keeps a finite cursor and names the remote id", () => {
    const local = [ent("x", "Mine")];
    const sc = { ...sync.emptySidecar(), alias: { x: "ra" } };
    const plan = sync.planPull({ remote: [row("ra", 4, "Theirs")], local, sidecar: sc, ctx: ctx(unreadable) });
    const moved = plan.ops.find(o => o.op === "insert");
    assert.deepEqual(plan.sources[moved.id], { rid: "ra", rev: 4 });
    const next = sync.settlePull(sc, plan, [{ id: "x", revision: 1 }], [{ id: moved.id, reason: "id" }, { id: "x", reason: "dependency" }]);
    assert.equal(next.cursor, 3);
    assert.equal(next.base.ra, undefined);
  });

  test("settle N2: a committed update whose entry is gone is held, not thrown", () => {
    const fx = fixtures.find(f => f.site === "based-overwrite");
    const plan = planOf(fx), sc = scOf(fx);
    const next = sync.settlePull(sc, plan, [{ id: "b", revision: 1 }], []);
    assert.deepEqual(next.base.a, { rev: 1, localRevision: 1 });
    assert.equal(next.cursor, 1);
  });

  test("race matrix: a concurrent add changes nothing planned", () => {
    for (const fx of fixtures) {
      const plan = planOf(fx), sc = scOf(fx);
      const opts = { anyId: true, builtinVisible: 0 };
      const withAdd = applyOps([...fx.local, ent("zz-new", "Z")], plan.ops, opts);
      if (withAdd.conflict) continue;
      const a = sync.settlePull(sc, plan, withAdd.committed, withAdd.skipped);
      const plain = applyOps(fx.local, plan.ops, opts);
      const b = sync.settlePull(sc, plan, plain.committed, plain.skipped);
      assert.deepEqual(a, b, fx.site);
    }
  });
}


test.describe("store safety", () => {
  const base = { r1: { rev: 1, localRevision: 1 }, r2: { rev: 2, localRevision: 1 } };
  const sidecar = () => ({ ...sync.emptySidecar(), base: clone(base) });
  test("T-ENG-S3-fresh-store: unheld base cannot infer deletion", () => {
    const sc = deepFreeze(sidecar());
    assert.deepEqual(sync.planPush({ local: [], sidecar: sc, ctx: { usedIds: [] } }).rows, []);
  });
  test("T-ENG-S3-held-delete: held deleted ids still tombstone after reset", () => {
    const dev = new Device([{ id: "r1", record: rec("A") }, { id: "r2", record: rec("B") }]);
    dev.sidecar = sidecar();
    dev.del("r1"); dev.del("r2");
    assert.deepEqual(sync.planPush({ local: dev.entries, sidecar: dev.sidecar, ctx: makeCtx(dev) }).rows.map(r => [r.scale_id, r.deleted]), [["r1", true], ["r2", true]]);
  });
  test("T-ENG-S3-alias: aliased base needs the local alias key", () => {
    const sc = { ...sidecar(), base: { r1: base.r1 }, alias: { l1: "r1" } };
    assert.deepEqual(sync.planPush({ local: [], sidecar: sc, ctx: { usedIds: ["l1"] } }).rows.map(r => [r.scale_id, r.deleted]), [["r1", true]]);
    assert.deepEqual(sync.planPush({ local: [], sidecar: sc, ctx: { usedIds: ["r1"] } }).rows, []);
  });
  test("T-ENG-S4-void-base: live remote inserts and stale stored base stays untouched", () => {
    const sc = deepFreeze(sidecar());
    const plan = sync.planPull({ local: [], sidecar: sc, remote: [{ scale_id: "r1", rev: 1, record: rec("A"), deleted: false }], ctx: { usedIds: [], newId: uid } });
    assert.deepEqual(plan.ops.map(o => [o.op, o.id, o.reason]), [["insert", "r1", "new"]]);
    assert.deepEqual(plan.baseDrops, []);
    assert.deepEqual(sync.settlePull(sc, plan, [{ id: "r1", revision: 1 }], []).base.r2, base.r2);
  });
  test("T-ENG-S4-deferred: unheld deferred deletion has no base drop or alias", () => {
    const sc = deepFreeze({ ...sidecar(), deferredDeletes: ["r1"], alias: { old: "r1" } });
    const plan = sync.planDeferred({ local: [], sidecar: sc, ctx: { usedIds: [] } });
    assert.deepEqual(plan.ops, []);
    assert.deepEqual(plan.baseDrops, []);
    assert.deepEqual(plan.deferredDeletes, []);
    assert.deepEqual(plan.alias, {});
  });
  test("T-ENG-S5-no-usedIds: missing history fails closed in every planner", () => {
    const sc = { ...sidecar(), deferredDeletes: ["r1"] };
    assert.deepEqual(sync.planPush({ local: [], sidecar: sc }).rows, []);
    const remote = [{ scale_id: "r1", rev: 3, record: null, deleted: true }];
    const pull = sync.planPull({ local: [], sidecar: sc, remote });
    assert.deepEqual(pull.ops, []);
    assert.deepEqual(pull.baseDrops, []);
    assert.deepEqual(sync.planDeferred({ local: [], sidecar: sc }).baseDrops, []);
  });
  test("T-ENG-S8-two-alias: either alias and live entries prove the base", () => {
    const sc = { ...sidecar(), base: { r1: base.r1 }, alias: { l1: "r1", l2: "r1" } };
    assert.deepEqual(sync.planPush({ local: [], sidecar: sc, ctx: { usedIds: ["l2"] } }).rows.map(r => r.scale_id), ["r1"]);
    const local = [{ id: "l1", revision: 1, record: rec("A") }];
    assert.deepEqual(sync.planPush({ local, sidecar: sc, ctx: { usedIds: [] } }).rows, []);
    const pull = sync.planPull({ local, sidecar: sc, ctx: { usedIds: [] }, remote: [{ scale_id: "r1", rev: 2, record: rec("B"), deleted: false }] });
    assert.deepEqual(pull.ops.map(o => [o.op, o.id]), [["overwrite", "l1"]]);
  });
  test("T-ENG-model: bounded store replacement never deletes another device's scales", () => {
    for (const order of ["push", "pull"]) for (const edited of [false, true]) {
      const a = new Device(), b = new Device(), server = new Server();
      const id = a.add("Shared"); a.add("Keep"); a.cycle(server); b.cycle(server);
      const sc = clone(b.sidecar);
      replaceStore(b, "replacement");
      assert.equal(b.collectionId, "replacement");
      assert.deepEqual(b.sidecar, sc);
      if (edited) { a.edit(id, "Edited"); a.push(server); }
      b[order](server); b.cycle(server); a.cycle(server);
      assert.deepEqual(a.names(), edited ? ["Edited", "Keep"] : ["Keep", "Shared"]);
      assert.deepEqual(serverNames(server), a.names());
    }
  });
});

// Account coordination uses the actual inline Main runtime and shared origin
// stores. Provider responses and lock scheduling are local fixture controls.
const { boot: bootAccountRuntime, createOrigin: createAccountOrigin } = require("../tools/sandbox.js");
const accountCrypto = require("node:crypto").webcrypto;
const accountOrigin = "https://handpan-cards-dev.pages.dev";
const accountProvider = "https://cknlvnxyjwcjzzrmlhum.supabase.co";
const accountSidecarKey = "hpfc.sync.v1";
const accountDatabase = "hpfc.saved-scales.v1";
const accountCommitLock = "hpfc.sync.commit";
const accountElection = "hpfc.sync";
const accountDelete = "/rest/v1/rpc/delete_my_account";
const accountUser = { id: "test-user", email: "account@example.test" };
const accountChoices = { action: "join", sizes: ["compact-24"], consentRevision: "note-dots-v5", expectedVersion: null };
const accountRow = { sizes: accountChoices.sizes, version: 1, consentRevision: accountChoices.consentRevision };
const dedicatedAccountHtml = (() => {
  const template = `<html data-note-dots-account><body><script>
    document.documentElement.setAttribute("data-note-dots-account", "");
    const accountFixtureListeners = new Map();
    const accountFixtureRegister = window.addEventListener;
    window.addEventListener = (type, listener) => {
      const handlers = accountFixtureListeners.get(type) || [];
      handlers.push(listener);
      accountFixtureListeners.set(type, handlers);
      accountFixtureRegister(type, listener);
    };
    window.dispatchEvent = event => {
      for (const listener of accountFixtureListeners.get(event.type) || []) listener(event);
    };
  </script><!-- NOTE_DOTS_ACCOUNT_RUNTIME --></body></html>`;
  const result = require("node:child_process").spawnSync("python3", ["-c",
    'import sys; from pathlib import Path; from tools.note_dots_account import compose; print(compose(sys.stdin.read(), Path("index.html").read_text()))'
  ], { input: template, encoding: "utf8", cwd: path.join(__dirname, ".."), maxBuffer: 2 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
})();

function accountSidecar(access = "initial", expires = Date.now() + 3600000, refresh = "initial-refresh") {
  return { v: 1, project: accountProvider, userId: accountUser.id, email: accountUser.email,
    access, refresh, credentialId: refresh === "different-refresh" ? "replacement-login" : "initial-login", accessExp: expires, first: false, cursor: 0, base: {}, localOnly: [], deferredDeletes: [] };
}

function accountBarrier() {
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  return { entered, release, pause: () => { enter(); return released; } };
}

function accountFixture(origin, { dedicated = false, provider = {}, countryAware = false, storageFault } = {}) {
  const calls = [];
  if (dedicated) assert.ok(dedicatedAccountHtml, "the canonical dedicated Account runtime must compose");
  const html = !dedicated ? undefined : !countryAware ? dedicatedAccountHtml : dedicatedAccountHtml.replace(
    'document.documentElement.setAttribute("data-note-dots-account", "");',
    'document.documentElement.setAttribute("data-note-dots-account", ""); document.documentElement.setAttribute("data-note-dots-country", "");');
  const app = bootAccountRuntime({ html, origin, href: accountOrigin + (dedicated ? "/dots/waitlist/" : "/"),
    indexedDB: true, locks: true, isSecureContext: true, crypto: accountCrypto, abortController: true, storageFault });
  assert.equal(dedicated, app.get('document.documentElement.hasAttribute("data-note-dots-account")'), "mount precondition");
  app.sandbox.fetch = async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, accountProvider, "fixture refuses external calls");
    const route = target.pathname;
    const body = options.body ? JSON.parse(options.body) : null;
    const token = options.headers.authorization?.slice("Bearer ".length);
    calls.push({ route, body, token });
    const defaults = {
      "/auth/v1/otp": {},
      "/auth/v1/verify": { user: accountUser, access_token: "verified", refresh_token: "verified-refresh" },
      "/auth/v1/user": accountUser,
      "/auth/v1/logout": {},
      "/auth/v1/token": { access_token: "rotated", refresh_token: "rotated-refresh" },
      "/rest/v1/rpc/note_dots_issue": { kind: "issued", operationId: "e045d187-d5c9-443d-8fb6-fb91c5e91014" },
      "/rest/v1/rpc/note_dots_apply": { kind: "saved", row: accountRow },
      "/rest/v1/rpc/note_dots_enrollment": { kind: "ready", row: null, consentRevision: "note-dots-v5", open: true },
      [accountDelete]: {},
      "/rest/v1/saved_scales": [],
      "/rest/v1/rpc/push_scales": () => body.rows.map(row => ({ scale_id: row.scale_id, rev: 1 }))
    };
    assert.ok(Object.hasOwn(defaults, route) || Object.hasOwn(provider, route), "unexpected provider request " + route);
    const respond = provider[route] ?? defaults[route];
    const result = typeof respond === "function" ? await respond({ body, token }) : respond;
    const status = typeof result === "number" ? result : result.status ?? 200;
    return { status, ok: status === 200, json: async () => result };
  };
  const replace = sidecar => app.sandbox.localStorage.setItem(accountSidecarKey, JSON.stringify(sidecar));
  const snapshot = () => JSON.parse(app.sandbox.localStorage.getItem(accountSidecarKey));
  const session = async () => {
    assert.ok(app.sandbox.HandpanNoteDotsAccount, "dedicated mount must expose the Account adapter");
    return app.sandbox.HandpanNoteDotsAccount.session();
  };
  return { app, calls, replace, snapshot, session };
}

async function accountWithSidecar(sidecar = accountSidecar(), options = {}, mainOptions = {}) {
  const origin = createAccountOrigin({ storage: { [accountSidecarKey]: JSON.stringify(sidecar) } });
  const main = accountFixture(origin, mainOptions);
  await main.app.getAsync("savedReady");
  await main.app.getAsync("syncRunning");
  assert.ok(main.app.get("syncHolder"), "ordinary Main holds the saved-scale election");
  return { origin, main, dedicated: () => accountFixture(origin, { dedicated: true, ...options }) };
}

for (const ordering of ["bookkeeping-first", "rotation-first"]) {
  test(`ND-ACCOUNT-COMMIT-${ordering} queues both writers and preserves both changes`, { timeout: 6000 }, async () => {
    const { origin, main } = await accountWithSidecar();
    const refresh = accountBarrier();
    const peer = accountFixture(origin, { provider: { "/auth/v1/token": async () => {
      await refresh.pause();
      return { access_token: "rotated", refresh_token: "rotated-refresh" };
    } } });
    await peer.app.getAsync("savedReady");
    main.replace(accountSidecar("initial", 0));
    const rotation = peer.app.getAsync("syncToken()");
    await refresh.entered;
    const hold = accountBarrier();
    const lock = main.app.sandbox.navigator.locks.request(accountCommitLock, hold.pause);
    await hold.entered;
    const book = () => main.app.getAsync("syncPatch(syncLoad().userId, cur => ({...cur,cursor:42}))");
    let bookkeeping;
    try {
      if (ordering === "bookkeeping-first") {
        bookkeeping = book();
        refresh.release();
      } else {
        refresh.release();
        await new Promise(resolve => setImmediate(resolve));
        bookkeeping = book();
      }
      await new Promise(resolve => setImmediate(resolve));
      const queued = (await main.app.sandbox.navigator.locks.query()).pending.filter(lock => lock.name === accountCommitLock);
      assert.equal(queued.length, 2, "both live writers must queue behind the same held commit lock");
      assert.equal(main.snapshot().cursor, 0, "bookkeeping did not bypass the lock");
      assert.equal(main.snapshot().access, "initial", "rotation did not bypass the lock");
    } finally {
      hold.release();
      refresh.release();
      await Promise.all([lock, rotation, bookkeeping]);
    }
    assert.equal(main.snapshot().cursor, 42);
    assert.equal(main.snapshot().access, "rotated");
    assert.equal(main.snapshot().refresh, "rotated-refresh");
    assert.ok(main.app.get("syncHolder"), "credential work did not disturb the Main sync election");
  });
}

test("ND-ACCOUNT-HANDOFF waits past ordinary commit contention", { timeout: 6000 }, async () => {
  const { main } = await accountWithSidecar();
  const locks = main.app.sandbox.navigator.locks;
  const commit = accountBarrier();
  const held = locks.request(accountCommitLock, commit.pause);
  await commit.entered;
  let successorPending;
  const successor = locks.request(accountElection, () => {
    successorPending = main.snapshot().pending === true;
  });
  try {
    main.app.get(`savedState.entries.push({ instanceId: "62c48020-6473-4412-8ac6-305b5a5fbfb3",
      revision: 1, record: { v: 4, s: "(E3) B3 D4 E4 F#4 G4 A4 B4 D5", o: { palette: 0, mirror: false, mirrorBottom: false, anchor: "one", parent: null } } })`);
    assert.equal(main.app.get("HPE.sync.planPush({ local: syncLocal(), sidecar: syncLoad(), ctx: syncCtx() }).rows.length"), 1, "one readable local save is pending");
    main.app.get("syncHide()");
    assert.ok((await locks.query()).pending.some(lock => lock.name === accountCommitLock), "the handoff requested the busy commit lock");
    main.app.advance(1600);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(successorPending, undefined, "the successor cannot acquire the election with the save unmarked");
  } finally {
    commit.release();
    await Promise.all([held, successor]);
  }
  assert.equal(successorPending, true, "the successor observes a durable pending save");
});

const accountPush = "/rest/v1/rpc/push_scales";
const accountTick = () => new Promise(resolve => setImmediate(resolve));
const accountSave = async main => {
  const result = await main.app.getAsync(`commitSaved({
    type: "sync-apply", collectionId: savedState.collectionId, ops: [{
      op: "insert", id: "62c48020-6473-4412-8ac6-305b5a5fbfb3",
      record: { v: 4, s: "(E3) B3 D4 E4 F#4 G4 A4 B4 D5",
        o: { palette: 0, mirror: false, mirrorBottom: false, anchor: "one", parent: null } }
    }]
  })`);
  assert.equal(result.ok, true, "the unsent scale has a durable save acknowledgement");
};

test("ND-ACCOUNT-HANDOFF-LEASE the resumed cycle owns its eventual release", { timeout: 6000 }, async () => {
  const provider = accountBarrier();
  const { main } = await accountWithSidecar(accountSidecar(), {}, { provider: { [accountPush]: async ({ body }) => {
    await provider.pause();
    return body.rows.map(row => ({ scale_id: row.scale_id, rev: 1 }));
  } } });
  await accountSave(main);
  const locks = main.app.sandbox.navigator.locks;
  const commit = accountBarrier();
  const held = locks.request(accountCommitLock, commit.pause);
  await commit.entered;
  let granted = false;
  const successor = locks.request(accountElection, () => { granted = true; });
  try {
    main.app.run("document.hidden=true; syncHide()");
    await accountTick();
    main.app.run("document.hidden=false; syncShow()");
    await provider.entered;
    main.app.run("document.hidden=true; syncHide()");
    commit.release();
    await held;
    await accountTick();
    assert.equal(granted, false, "the first hide must not release the resumed cycle's election");
  } finally {
    commit.release();
    provider.release();
    await Promise.all([held, successor]);
  }
  assert.equal(granted, true);
});

for (const delay of [0, 20_000]) {
  const recovery = delay ? "expires" : "wakes";
  test(`ND-ACCOUNT-HANDOFF-${recovery} bounds the next visible holder's retry`, { timeout: 6000 }, async () => {
    const { main, origin } = await accountWithSidecar();
    await accountSave(main);
    const peer = accountFixture(origin);
    await peer.app.getAsync("savedReady");
    const locks = main.app.sandbox.navigator.locks;
    const commit = accountBarrier();
    const held = locks.request(accountCommitLock, commit.pause);
    await commit.entered;
    try {
      main.app.run("document.hidden=true; syncHide()");
      for (let n = 0; n < 2; n++) { main.app.advance(1600); await accountTick(); }
      assert.equal(peer.app.get("syncHolder"), true, "successor won the election while the commit was still contended");
      for (let n = 0; n < 4; n++) { peer.app.advance(1600); await accountTick(); }
      if (delay) {
        peer.app.advance(delay);
        await accountTick();
        assert.equal((await locks.query()).pending.filter(l => l.name === accountCommitLock).length, 0,
          "an exhausted wake does not leave queued work behind");
      }
    } finally { commit.release(); await held; }
    for (let attempt = 0; attempt < 30 && !peer.calls.some(call => call.route === accountPush); attempt++)
      await accountTick();
    if (delay) {
      assert.equal(peer.calls.filter(call => call.route === accountPush).length, 0, "exhaustion leaves no automatic retry");
      assert.equal(peer.app.get("savedState.entries.length"), 1, "the durable unsent scale survives");
      await peer.app.getAsync("syncKick(false)");
    }
    assert.equal(peer.calls.filter(call => call.route === accountPush).length, 1,
      "the visible successor pushes the durable save exactly once");
  });
}

for (const response of [400, 200]) {
  test(`ND-ACCOUNT-DELETE-${response} recovers the same deletion without a provider replay`, { timeout: 6000 }, async () => {
    const reply = accountBarrier();
    const { main } = await accountWithSidecar(accountSidecar(), {}, { provider: { [accountDelete]: async () => {
      await reply.pause();
      return response === 400 ? { status: 400, code: "P0001", message: "not authenticated" } : response;
    } } });
    const locks = main.app.sandbox.navigator.locks;
    await main.app.getAsync("syncDeleteAccount()");
    const deletion = main.app.getAsync("syncDeleteAccount()");
    await reply.entered;
    const hold = accountBarrier();
    const held = locks.request(accountCommitLock, hold.pause);
    await hold.entered;
    const mark = main.snapshot().deleting;
    try {
      assert.ok(mark, "the deletion marker was committed before provider dispatch");
      reply.release();
      await new Promise(resolve => setImmediate(resolve));
      assert.ok((await locks.query()).pending.some(lock => lock.name === accountCommitLock), "cleanup requested the busy commit lock");
      main.app.advance(1600);
      await deletion;
      assert.equal(main.snapshot().deleting, mark, "local cleanup could not commit");
    } finally {
      hold.release();
      reply.release();
      await held;
    }
    await main.app.getAsync("syncDeleteAccount()");
    assert.equal(main.calls.filter(call => call.route === accountDelete).length, 1, "recovery never resends the operation");
    if (response === 400) {
      assert.equal(main.snapshot().deleting, undefined, "a failed delete restores the same login");
      assert.equal(main.snapshot().credentialId, "initial-login");
      assert.equal(main.app.get("syncMsg?.key"), "sync.err.deleteFailed");
    } else assert.equal(main.snapshot(), null, "a successful delete removes the old local session");
  });
}

test("ND-ACCOUNT-DELETE waits until credentials finish rotating", { timeout: 6000 }, async () => {
  const { main } = await accountWithSidecar();
  const usable = main.snapshot();
  const pending = { ...usable, refreshing: "pending-rotation" };
  main.replace(pending);
  await main.app.getAsync("syncDeleteAccount()");
  assert.equal(main.app.get("Boolean(syncDeleteArmed)"), false,
    "a pending credential refresh must not arm account deletion");
  assert.deepEqual(main.snapshot(), pending);
  assert.equal(main.calls.filter(call => call.route === accountDelete).length, 0);
  main.replace({ ...usable, access: "rotated", refresh: "rotated-refresh" });
  await main.app.getAsync("syncDeleteAccount()");
  assert.equal(main.app.get("Boolean(syncDeleteArmed)"), true,
    "a current login can begin a new confirmation");
});

test("ND-ACCOUNT-DELETE-unknown retires only the stranded local session", { timeout: 6000 }, async () => {
  const { main } = await accountWithSidecar();
  // Install the abandoned attempt after startup so the Account action owns recovery.
  main.replace({ ...main.snapshot(), deleting: "stranded-attempt" });
  assert.equal(main.snapshot().deleting, "stranded-attempt", "recovery starts with a stranded delete marker");
  await main.app.getAsync("syncDeleteAccount()");
  assert.equal(main.snapshot(), null, "recovering an unknown attempt cannot restore possibly deleted credentials");
  assert.equal(main.calls.filter(call => call.route === accountDelete).length, 0, "an unknown attempt cannot replay provider deletion");
  assert.equal(main.app.get("syncMsg?.key"), "sync.err.signedOut");
});

test("ND-ACCOUNT-EXPIRED-ONE-TAP refreshes before issue and apply", { timeout: 6000 }, async () => {
  const { main, dedicated } = await accountWithSidecar();
  const tab = dedicated();
  const session = await tab.session();
  assert.equal(session.kind, "ready");
  assert.equal(session.email, accountUser.email);
  assert.deepEqual(Object.keys(session.scope), [], "the scope contains no display or credential fields");
  main.replace({ ...main.snapshot(), accessExp: 0 });
  const result = await tab.app.sandbox.HandpanNoteDotsAccount.saveEnrollment(session.scope, accountChoices, () => true);
  assert.equal(result.kind, "saved");
  assert.deepEqual(tab.calls.filter(call => call.route.includes("note_dots")).map(call => call.token), ["rotated", "rotated"]);
  assert.equal(tab.calls.filter(call => call.route === "/auth/v1/token").length, 1);
});

test("ND-ACCOUNT-EXPIRED-REPLACEMENT refuses one-tap write when a same-user session wins the refresh barrier", { timeout: 6000 }, async () => {
  const gate = accountBarrier();
  const { main, dedicated } = await accountWithSidecar(accountSidecar(), { provider: { "/auth/v1/token": async () => {
    await gate.pause();
    return { access_token: "rotated", refresh_token: "rotated-refresh" };
  } } });
  const tab = dedicated();
  const session = await tab.session();
  assert.equal(session.kind, "ready");
  main.replace({ ...main.snapshot(), accessExp: 0 });
  const save = tab.app.sandbox.HandpanNoteDotsAccount.saveEnrollment(session.scope, accountChoices, () => true);
  await gate.entered;
  main.replace(accountSidecar("replacement", Date.now() + 3600000, "different-refresh"));
  gate.release();
  assert.equal((await save).kind, "stale");
  assert.equal(tab.calls.filter(call => call.route.includes("note_dots")).length, 0);
  assert.equal(main.snapshot().access, "replacement");
});

test("ND-ACCOUNT-FRESH-ACK initializes only on explicit send and never sends a retired action", { timeout: 6000 }, async () => {
  const origin = createAccountOrigin();
  const tab = accountFixture(origin, { dedicated: true });
  const session = await tab.session();
  assert.equal(tab.app.idb.inspect(accountDatabase), undefined, "ordinary dedicated visit leaves the database absent");
  assert.equal(session.kind, "signed-out");
  assert.equal(tab.calls.length, 0);
  tab.app.idb.hold("put");
  let current = true;
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const pending = adapter.sendCode(accountUser.email, () => current);
  try {
    for (let attempt = 0; attempt < 25 && !tab.app.idb.pending("put"); attempt++)
      await new Promise(resolve => setImmediate(resolve));
    assert.equal(tab.app.idb.pending("put"), 1, "the canonical initializer reached the held write");
    tab.app.idb.hold("complete");
    tab.app.idb.release("put");
    for (let attempt = 0; attempt < 25 && !tab.app.idb.pending("complete"); attempt++)
      await new Promise(resolve => setImmediate(resolve));
    assert.equal(tab.app.idb.pending("complete"), 1, "the transaction completed internally but its ACK is held");
    assert.equal(tab.calls.length, 0, "OTP is still gated by the durable acknowledgement");
    current = false;
  } finally {
    tab.app.idb.release("put");
    tab.app.idb.release("complete");
  }
  assert.equal((await pending).kind, "stale");
  assert.equal(tab.calls.length, 0);
  assert.equal((await adapter.sendCode(accountUser.email, () => true)).kind, "sent");
  assert.ok(tab.app.idb.inspect(accountDatabase)?.stores[0]?.entries.length, "explicit Send initialized the durable collection");
  const verified = await adapter.verifyCode(accountUser.email, "123456", () => true);
  assert.equal(verified.kind, "ready");
  assert.deepEqual(tab.calls.map(call => call.route), ["/auth/v1/otp", "/auth/v1/verify", "/auth/v1/user"]);
});

for (const retired of [false, true]) {
  test(`ND-ACCOUNT-FRESH-RETRY ${retired ? "after leaving the page" : "resumes after a pre-lock Send timeout"}`, { timeout: 6000 }, async () => {
    const origin = createAccountOrigin();
    const tab = accountFixture(origin, { dedicated: true });
    const peer = accountFixture(origin, { dedicated: true });
    const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
    assert.equal((await tab.session()).kind, "signed-out");
    const lockName = "handpan-cards:saved-scales:v1";
    const locks = peer.app.sandbox.navigator.locks;
    const barrier = accountBarrier();
    const held = locks.request(lockName, barrier.pause);
    await barrier.entered;
    try {
      const pending = adapter.sendCode(accountUser.email, () => true);
      let queued = false;
      for (let attempt = 0; attempt < 25 && !queued; attempt++) {
        await new Promise(resolve => setImmediate(resolve));
        queued = (await locks.query()).pending.some(lock => lock.name === lockName);
      }
      assert.equal(queued, true, "the Send is waiting before its saved-store lock callback");
      if (retired) tab.app.get('window.dispatchEvent({ type: "pagehide" })');
      tab.app.advance(1500);
      assert.equal((await pending).kind, retired ? "stale" : "unavailable");
      assert.deepEqual(tab.calls, [], "the timed-out Send cannot reach the provider");
      assert.equal(tab.app.idb.inspect(accountDatabase), undefined);
    } finally {
      barrier.release();
      await held;
    }
    if (retired) tab.app.get('window.dispatchEvent({ type: "pageshow", persisted: true })');
    assert.equal((await tab.session()).kind, "signed-out", "Retry returns to the signed-out form");
    assert.deepEqual(tab.calls, [], "Retry itself does not send a code");
    assert.equal(tab.app.idb.inspect(accountDatabase), undefined, "Retry remains read-only");
    assert.equal((await adapter.sendCode(accountUser.email, () => true)).kind, "sent");
    assert.ok(tab.app.idb.inspect(accountDatabase)?.stores[0]?.entries.length, "fresh Send publishes the durable collection");
    assert.deepEqual(tab.calls.map(call => call.route), ["/auth/v1/otp"]);
  });
}

test("ND-ACCOUNT-FRESH-RETRY recovers when the second lock wait times out", { timeout: 6000 }, async () => {
  const origin = createAccountOrigin();
  const tab = accountFixture(origin, { dedicated: true });
  const peer = accountFixture(origin, { dedicated: true });
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const lock = "handpan-cards:saved-scales:v1";
  const locks = peer.app.sandbox.navigator.locks;
  async function waitForPending(count) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const pending = (await locks.query()).pending.filter(entry => entry.name === lock);
      if (pending.length === count) return;
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail(`Expected ${count} saved-store requests in the queue`);
  }

  assert.equal((await tab.session()).kind, "signed-out");
  const first = accountBarrier();
  const held = locks.request(lock, first.pause);
  await first.entered;
  const second = accountBarrier();
  let heldAgain;
  try {
    const main = accountFixture(origin);
    await waitForPending(1);
    const sending = adapter.sendCode(accountUser.email, () => true);
    await waitForPending(2);
    heldAgain = locks.request(lock, second.pause);
    await waitForPending(3);
    first.release();
    await held;
    await second.entered;
    await main.app.getAsync("savedReady");
    const published = normalise(tab.app.idb.inspect(accountDatabase)?.stores[0]?.entries);
    assert.ok(published?.length, "the peer published a durable collection before the second wait");
    await waitForPending(1);
    tab.app.advance(1500);
    assert.equal((await sending).kind, "unavailable");
    assert.deepEqual(tab.calls, []);
    second.release();
    await heldAgain;
    assert.equal((await tab.session()).kind, "signed-out", "Retry recovers after a subsequent lock abort");
    assert.deepEqual(normalise(tab.app.idb.inspect(accountDatabase)?.stores[0]?.entries), published);
    assert.deepEqual(tab.calls, [], "Retry itself does not send a code");
    assert.equal((await adapter.sendCode(accountUser.email, () => true)).kind, "sent");
    assert.deepEqual(tab.calls.map(call => call.route), ["/auth/v1/otp"]);
    assert.deepEqual(normalise(tab.app.idb.inspect(accountDatabase)?.stores[0]?.entries), published);
  } finally {
    first.release();
    second.release();
    await Promise.all([held, heldAgain]);
  }
});

for (const isResend of [true, false]) {
  test(`ND-ACCOUNT-${isResend ? "RESEND" : "FRESH-SEND"}-failure keeps only the displayed code`, { timeout: 6000 }, async () => {
    let sends = 0;
    const tab = accountFixture(createAccountOrigin(), { dedicated: true, provider: {
      "/auth/v1/otp": () => ++sends === 1 ? {} : 429,
    } });
    const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
    const current = () => true;
    assert.equal((await adapter.sendCode(accountUser.email, current)).kind, "sent");
    assert.equal((await adapter.sendCode(accountUser.email, current, isResend)).kind, "error");
    const result = await adapter.verifyCode(accountUser.email, "123456", current);
    assert.equal(result.kind, isResend ? "ready" : "stale");
    assert.equal(tab.calls.filter(call => call.route === "/auth/v1/verify").length, isResend ? 1 : 0);
  });
}

test("ND-ACCOUNT-RESEND-pending blocks Verify before a new code replaces the first", { timeout: 6000 }, async () => {
  const reply = accountBarrier();
  let sends = 0;
  let acceptedCode = "123456";
  const tab = accountFixture(createAccountOrigin(), { dedicated: true, provider: {
    "/auth/v1/otp": async () => {
      if (++sends > 1) { await reply.pause(); acceptedCode = "654321"; }
      return {};
    },
    "/auth/v1/verify": ({ body }) => body.token === acceptedCode
      ? { user: accountUser, access_token: "verified", refresh_token: "verified-refresh" }
      : 400,
  } });
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const current = () => true;
  assert.equal((await adapter.sendCode(accountUser.email, current)).kind, "sent");
  const resend = adapter.sendCode(accountUser.email, current, true);
  await reply.entered;
  try {
    assert.equal((await adapter.verifyCode(accountUser.email, "123456", current)).kind, "stale");
    assert.equal(tab.calls.some(call => call.route === "/auth/v1/verify"), false);
  } finally { reply.release(); }
  assert.equal((await resend).kind, "sent");
  assert.equal((await adapter.verifyCode(accountUser.email, "123456", current)).kind, "error");
  assert.equal((await adapter.verifyCode(accountUser.email, "654321", current)).kind, "ready");
});

test("ND-ACCOUNT-RESEND-late failure cannot outlive a newer send", { timeout: 6000 }, async () => {
  const reply = accountBarrier();
  let sends = 0;
  const tab = accountFixture(createAccountOrigin(), { dedicated: true, provider: {
    "/auth/v1/otp": async () => {
      if (++sends === 2) { await reply.pause(); return 429; }
      return {};
    },
  } });
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const current = () => true;
  assert.equal((await adapter.sendCode(accountUser.email, current)).kind, "sent");
  const resend = adapter.sendCode(accountUser.email, current, true);
  await reply.entered;
  try {
    assert.equal((await adapter.sendCode(accountUser.email, current)).kind, "sent");
  } finally { reply.release(); }
  assert.equal((await resend).kind, "stale");
  assert.equal((await adapter.verifyCode(accountUser.email, "654321", current)).kind, "ready");
});

test("ND-ACCOUNT-RESEND-fence change cannot revive the previous code", { timeout: 6000 }, async () => {
  const reply = accountBarrier();
  let sends = 0;
  const origin = createAccountOrigin();
  const tab = accountFixture(origin, { dedicated: true, provider: {
    "/auth/v1/otp": async () => {
      if (++sends === 2) { await reply.pause(); return 429; }
      return {};
    },
  } });
  const peer = accountFixture(origin);
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const current = () => true;
  assert.equal((await adapter.sendCode(accountUser.email, current)).kind, "sent");
  const resend = adapter.sendCode(accountUser.email, current, true);
  await reply.entered;
  try {
    peer.replace(accountSidecar("replacement", Date.now() + 3600000, "different-refresh"));
  } finally { reply.release(); }
  assert.equal((await resend).kind, "stale");
  assert.equal((await adapter.verifyCode(accountUser.email, "123456", current)).kind, "stale");
  assert.equal(tab.calls.some(call => call.route === "/auth/v1/verify"), false);
});

test("ND-ACCOUNT-REJOIN passes the retained empty-row version to both RPCs", { timeout: 6000 }, async () => {
  const { dedicated } = await accountWithSidecar();
  const tab = dedicated();
  const session = await tab.session();
  assert.equal(session.kind, "ready");
  const rejoin = { ...accountChoices, expectedVersion: 3 };
  const result = await tab.app.sandbox.HandpanNoteDotsAccount.saveEnrollment(session.scope, rejoin, () => true);
  assert.equal(result.kind, "saved");
  const writes = tab.calls.filter(call => call.route.includes("note_dots"));
  assert.deepEqual(writes.map(call => call.route.split("/").at(-1)), ["note_dots_issue", "note_dots_apply"]);
  for (const { body } of writes) assert.deepEqual(body.request, rejoin);
});

test("ND-ACCOUNT-ADOPTED-REPLACEMENT refuses stale identity when the same user signs in again after OTP adoption", { timeout: 6000 }, async () => {
  const gate = accountBarrier();
  const origin = createAccountOrigin();
  const tab = accountFixture(origin, { dedicated: true, provider: { "/auth/v1/user": async () => {
    await gate.pause();
    return accountUser;
  } } });
  const peer = accountFixture(origin);
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  assert.equal((await adapter.sendCode(accountUser.email, () => true)).kind, "sent");
  const verified = adapter.verifyCode(accountUser.email, "123456", () => true);
  await gate.entered;
  assert.equal(peer.snapshot().access, "verified", "the first OTP credential was adopted before identity verification");
  peer.replace(accountSidecar("replacement", Date.now() + 3600000, "different-refresh"));
  gate.release();
  assert.equal((await verified).kind, "stale");
  assert.equal(peer.snapshot().access, "replacement");
  assert.equal(tab.calls.filter(call => call.route.includes("note_dots")).length, 0);
});

test("ND-ACCOUNT-PROTECTED refuses OTP and enrollment when a saved collection cannot be read", { timeout: 6000 }, async () => {
  const { main, dedicated } = await accountWithSidecar();
  await main.app.getAsync(`(async () => {
    const { db } = await existingSavedDatabase();
    await savedTransaction(db, "readwrite", (snapshot, store) => {
      store.put("unreadable collection", "current");
      return { ok: true };
    });
  })()`);
  const tab = dedicated();
  assert.equal((await tab.session()).kind, "unavailable");
  assert.equal((await tab.app.sandbox.HandpanNoteDotsAccount.sendCode(accountUser.email, () => true)).kind, "unavailable");
  assert.deepEqual(tab.calls, []);

  const readable = await accountWithSidecar();
  readable.main.app.sandbox.localStorage.setItem(accountSidecarKey, "{");
  const malformed = readable.dedicated();
  assert.equal((await malformed.session()).kind, "unavailable");
  assert.equal((await malformed.app.sandbox.HandpanNoteDotsAccount.sendCode(accountUser.email, () => true)).kind, "unavailable");
  assert.deepEqual(malformed.calls, []);
  assert.equal(readable.main.app.sandbox.localStorage.getItem(accountSidecarKey), "{");
});

test("ND-ACCOUNT-REPLACED-COLLECTION refuses dispatch when storage authority changes during a refresh", { timeout: 6000 }, async () => {
  const gate = accountBarrier();
  const { main, dedicated } = await accountWithSidecar(accountSidecar(), { provider: { "/auth/v1/token": async () => {
    await gate.pause();
    return { access_token: "rotated", refresh_token: "rotated-refresh" };
  } } });
  const tab = dedicated();
  const session = await tab.session();
  assert.equal(session.kind, "ready");
  main.replace({ ...main.snapshot(), accessExp: 0 });
  const save = tab.app.sandbox.HandpanNoteDotsAccount.saveEnrollment(session.scope, accountChoices, () => true);
  await gate.entered;
  try {
    await main.app.getAsync(`(async () => {
      const { db } = await existingSavedDatabase();
      await savedTransaction(db, "readwrite", (snapshot, store) => {
        const replacement = JSON.parse(snapshot.raw);
        replacement.collectionId = crypto.randomUUID();
        store.put(JSON.stringify(replacement), "current");
        return { ok: true };
      });
    })()`);
  } finally { gate.release(); }
  assert.equal((await save).kind, "stale");
  assert.equal(tab.calls.filter(call => call.route.includes("note_dots")).length, 0);
  assert.equal(main.snapshot().access, "initial", "the old collection could not commit a credential rotation");
});

test("ND-ACCOUNT-VERIFY-DURABLE requires current saved collection at adoption", { timeout: 6000 }, async () => {
  const verify = accountBarrier();
  const origin = createAccountOrigin();
  const tab = accountFixture(origin, { dedicated: true, provider: { "/auth/v1/verify": async () => {
    await verify.pause();
    return { user: accountUser, access_token: "verified", refresh_token: "verified-refresh" };
  } } });
  const peer = accountFixture(origin);
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  assert.equal((await adapter.sendCode(accountUser.email, () => true)).kind, "sent");
  const result = adapter.verifyCode(accountUser.email, "123456", () => true);
  await verify.entered;
  try {
    await peer.app.getAsync(`(async () => {
      const { db } = await existingSavedDatabase();
      await navigator.locks.request(SAVED_LOCK, () => savedTransaction(db, "readwrite", (snapshot, store) => {
        const replacement = JSON.parse(snapshot.raw);
        replacement.collectionId = crypto.randomUUID();
        store.put(JSON.stringify(replacement), "current");
        return { ok: true };
      }));
    })()`);
  } finally { verify.release(); }
  assert.notEqual((await result).kind, "ready");
  assert.equal(peer.snapshot(), null, "only the durable current collection may adopt an Account");
  assert.deepEqual(tab.calls.map(call => call.route), ["/auth/v1/otp", "/auth/v1/verify"]);
});

for (const reader of ["Main", "waitlist"]) {
  test(`ND-ACCOUNT-ROTATION-ABANDONED fresh ${reader} can sign in again`, { timeout: 6000 }, async () => {
    const gate = accountBarrier();
    const { main, origin } = await accountWithSidecar(accountSidecar(), {}, { provider: { "/auth/v1/token": async () => {
      await gate.pause();
      return { access_token: "rotated", refresh_token: "rotated-refresh" };
    } } });
    main.replace({ ...main.snapshot(), accessExp: 0 });
    const refresh = main.app.getAsync("syncToken()");
    await gate.entered;
    const hold = accountBarrier();
    const locked = main.app.sandbox.navigator.locks.request(accountCommitLock, hold.pause);
    await hold.entered;
    try {
      gate.release();
      await new Promise(resolve => setImmediate(resolve));
      main.app.advance(1600);
      assert.equal(await refresh, null);
    } finally { hold.release(); await locked; }
    main.app.run("document.hidden=true; syncHide()");
    if (reader === "Main") {
      const peer = accountFixture(origin);
      await peer.app.getAsync("savedReady");
      await peer.app.getAsync("syncRunning");
      assert.deepEqual(peer.calls, []);
    } else {
      const tab = accountFixture(origin, { dedicated: true });
      assert.equal((await tab.session()).kind, "signed-out");
      assert.deepEqual(tab.calls, []);
      assert.equal((await tab.app.sandbox.HandpanNoteDotsAccount.sendCode(accountUser.email, () => true)).kind, "sent");
    }
    assert.equal(main.snapshot(), null, "a fresh context clears its retired local Account");
  });
}

test("ND-ACCOUNT-ROTATION-DURABILITY a failed retirement write prevents dispatch", { timeout: 6000 }, async () => {
  let refuse = false;
  const storageFault = ({ operation, key }) => refuse && operation === "setItem" && key === accountSidecarKey
    ? new Error("fixture storage unavailable") : null;
  const { main } = await accountWithSidecar(accountSidecar(), {}, { storageFault });
  main.replace({ ...main.snapshot(), accessExp: 0 });
  refuse = true;
  assert.equal(await main.app.getAsync("syncToken()"), null);
  assert.equal(main.calls.filter(call => call.route === "/auth/v1/token").length, 0);
  assert.equal(main.snapshot().access, "initial");
});

test("ND-ACCOUNT-ROTATION-REJECTED definitive rejection returns to sign-in", { timeout: 6000 }, async () => {
  const { main } = await accountWithSidecar(accountSidecar(), {}, { provider: { "/auth/v1/token": () => 401 } });
  main.replace({ ...main.snapshot(), accessExp: 0 });
  assert.equal(await main.app.getAsync("syncToken()"), null);
  assert.equal(main.calls.filter(call => call.route === "/auth/v1/token").length, 1);
  assert.equal(main.snapshot(), null);
  assert.equal(main.app.get("syncMsg?.key"), "sync.err.signedOut");
});

test("ND-ACCOUNT-SIGNOUT-RETIRED removes only local Account state", { timeout: 6000 }, async () => {
  const { main } = await accountWithSidecar();
  main.replace({ ...main.snapshot(), deleting: "fixture-retirement" });
  await main.app.getAsync("syncSignOut()");
  assert.equal(main.snapshot(), null);
  assert.equal(main.calls.filter(call => call.route === "/auth/v1/logout").length, 0);
});

test("ND-ACCOUNT-DELETE-UNCERTAIN recovers locally and preserves saved scales", { timeout: 6000 }, async () => {
  const { main, dedicated } = await accountWithSidecar(accountSidecar(), {}, { provider: { [accountDelete]: () => 502 } });
  const saved = main.app.get("savedState.collectionId");
  await main.app.getAsync("syncDeleteAccount()");
  await main.app.getAsync("syncDeleteAccount()");
  const tab = dedicated();
  assert.notEqual((await tab.session()).kind, "ready");
  assert.equal(main.snapshot(), null, "recovery signs out locally on an uncertain result");
  assert.equal(main.app.get("savedState.collectionId"), saved);
  assert.equal(main.calls.filter(call => call.route === accountDelete).length, 1);
  assert.deepEqual(tab.calls, []);
});

test("ND-ACCOUNT-PAGEHIDE retires the leaving scope without notifying its subscribers", { timeout: 6000 }, async () => {
  const { main, dedicated } = await accountWithSidecar();
  const tab = dedicated();
  const adapter = tab.app.sandbox.HandpanNoteDotsAccount;
  const initial = await tab.session();
  assert.equal(initial.kind, "ready");
  let replacements = 0;
  const unsubscribe = adapter.subscribe(() => { replacements++; });
  tab.app.run('window.dispatchEvent({ type: "pagehide", persisted: true })');
  assert.equal(replacements, 0, "the leaving controller must not start a new account probe");
  assert.equal((await adapter.saveEnrollment(initial.scope, accountChoices, () => true)).kind, "stale");
  tab.app.run('window.dispatchEvent({ type: "pageshow", persisted: true })');
  const restored = await tab.session();
  assert.equal(restored.kind, "ready");
  assert.notEqual(restored.scope, initial.scope, "BFCache restores a new authorized scope");
  main.replace(accountSidecar("replacement", Date.now() + 3600000, "different-refresh"));
  tab.app.run('window.dispatchEvent({ type: "storage", key: "hpfc.sync.v1" })');
  assert.equal(replacements, 1, "external changes still notify the active controller");
  unsubscribe();
});

test("ND-CONSENT binds a strict opt-in and locale to both country operations", {timeout:6000}, async () => {
  const { join } = require("./fixtures/note-dots-opt-in.json").requests;
  const { dedicated } = await accountWithSidecar(accountSidecar(), { countryAware:true, provider:{
    "/rest/v1/rpc/note_dots_issue_country":{kind:"issued",operationId:"e045d187-d5c9-443d-8fb6-fb91c5e91014"},
    "/rest/v1/rpc/note_dots_apply_country":{kind:"saved",row:{...accountRow,consentRevision:"note-dots-v6",countryCode:"CA",countryDisclosureRevision:"note-dots-country-v1"}}
  }});
  const tab=dedicated(), session=await tab.session();
  const save = request=>tab.app.sandbox.HandpanNoteDotsAccount.saveEnrollment(session.scope, request, ()=>true);
  for (const emailOptIn of [null, false, "true", undefined, 1]) {
    assert.equal((await save({...join,emailOptIn})).kind,"invalid");
  }
  assert.equal((await save({...join,locale:"unknown"})).kind,"invalid");
  assert.equal((await save(join)).kind,"saved");
  assert.deepEqual(tab.calls.filter(x=>x.route.includes("note_dots_")).map(x=>x.body.request),[join,join]);
});
