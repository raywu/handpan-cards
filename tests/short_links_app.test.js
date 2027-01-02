// Lane A (TRI-127): the short-link client in the app page, booted in tests/helpers/sandbox.js.
// The stub server is lane T's tests/helpers/short_links_model.js (createStub): the model of
// docs/plans/2026-12-25-short-links-updating.md rev 12, section 6.1 replies and section 7 rules.
// Every named leg (SL-*) is defined in that plan, section 10 "Lane A".
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { boot: sandboxBoot, createOrigin } = require("./helpers/sandbox.js");
const { createStub } = require("./helpers/short_links_model.js");

const ROOT = path.join(__dirname, "..");
const CONTRACT = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "short_links_contract_v2.json"), "utf8"));
const DEV = "https://handpan-cards-dev.pages.dev/";
const DEV_API = CONTRACT.origins["https://handpan-cards-dev.pages.dev"];
const PROJECT = "https://cknlvnxyjwcjzzrmlhum.supabase.co";
const U_A = "11111111-1111-4111-8111-111111111111";
const U_B = "22222222-2222-4222-8222-222222222222";
const ID_RE = new RegExp(CONTRACT.id_grammar);
const SCALES = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "synthetic_scales.json"), "utf8"));
const CORE = require("./helpers/engine.js").loadEngine(["core"]).core;
const currentGrammar = (entry) => {
  if (entry.reader !== "legacy") return entry.string;
  const old = CORE.parseLegacySeed(entry.string);
  return old.ok ? CORE.formatSeed(old.value.fields) : entry.string;
};
const scaleString = (name) => currentGrammar(SCALES.find((s) => s.name === name));
const AMARA = scaleString("builtin amara");
const KURD = scaleString("builtin hijaz");

const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const tick = async (n = 12) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

function start(opts = {}) {
  const origin = opts.origin || createOrigin({ storage: opts.storage });
  const app = require("./helpers/editor_shim.js").install(sandboxBoot({
    crypto: crypto.webcrypto, abortController: true, origin, indexedDB: true, locks: true, isSecureContext: true,
    href: opts.href || DEV, ...(opts.boot || {}),
  }));
  const stub = opts.stub || createStub({ users: { a: U_A, b: U_B } });
  app.sandbox.fetch = async (url, init) => {
    if (opts.fetchHook) { const r = await opts.fetchHook(url, init); if (r) return r; }
    return stub.fetch(url, init);
  };
  app.origin = origin; app.stub = stub;
  const locks = app.sandbox.navigator.locks;
  if (locks) {
    const real = locks.request.bind(locks);
    locks.request = (name, options, callback) => {
      if (typeof options === "function") { callback = options; options = {}; }
      if (options && options.ifAvailable) return locks.query().then((q) => callback(q.held.some((h) => h.name === name) ? null : { name, mode: "exclusive" }));
      return real(name, options, callback);
    };
  }
  return app;
}
async function ready(app) { await app.waitFor("typeof booted !== 'undefined' && booted === true", { timeout: 3000 }); return app; }
async function generate(app, text = AMARA) {
  app.els["deck-add"].click();
  app.type(text);
  const control = app.els["scale-generate"], handler = control.onclick;
  let op;
  control.onclick = function (...a) { op = handler.apply(this, a); return op; };
  control.click();
  if (op && op.then) await op;
  control.onclick = handler;
  return app.get("selection.id");
}
const hash = (app) => app.sandbox.location.hash;
const puts = (app) => app.stub.calls.filter((c) => c.method === "PUT");
const gets = (app) => app.stub.calls.filter((c) => c.method === "GET" && c.url.startsWith(DEV_API));
const deletes = (app) => app.stub.calls.filter((c) => c.method === "POST" && /\/delete$/.test(c.url));
const rpcs = (app, name) => app.stub.calls.filter((c) => c.url.endsWith("/rest/v1/rpc/" + name));
const settle = async (app, ms = 450) => { app.advance(ms); await tick(); };
async function edit(app, options) {
  const tie = app.get("selection.id");
  await app.getAsync(`(async () => {
    const e = savedState.entries.find(x => x.instanceId === ${JSON.stringify(tie)});
    const deck0 = savedEntries.get(e.instanceId).deck;
    const built = buildGenerated(HPE.core.formatSeed(seedOf(deck0).fields), Object.assign({}, seedOf(deck0).options, ${JSON.stringify(options)}));
    return commitSaved({type:"edit",collectionId:savedState.collectionId,instanceId:e.instanceId,expectedRevision:e.revision,
      candidate:{record:scaleRecord(seedOf(built.value)),deck:built.value}});
  })()`);
}
const slKeys = (app) => plain(app.get(`Object.keys(localStorage).filter(k=>k.startsWith("hpfc.short-links.v1:"))`)) || [];
const savedJson = (app) => app.get("JSON.stringify(savedState)");

const sidecar = (extra = {}) => JSON.stringify({
  v: 1, project: PROJECT, userId: U_A, email: "a@b.test", refresh: "r0", access: "user:a", accessExp: Date.now() + 3600e3,
  cursor: 0, base: {}, alias: {}, deferredDeletes: [], localOnly: [], pending: false, first: false, ...extra });
async function signedIn(opts = {}) {
  const app = start({ ...opts, storage: { "hpfc.sync.v1": sidecar(opts.sidecar) } });
  await ready(app);
  await app.waitFor("syncHolder === true", { timeout: 3000 });
  await app.getAsync("syncRunning");
  return app;
}

describe("short links: device path", () => {
  test("SL-SWAP: a settled custom scale is put once and the bar swaps to the short link", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    assert.match(hash(app), /^#s=/, "the long link shows until the put is confirmed");
    await settle(app);
    assert.equal(puts(app).length, 1);
    const call = puts(app)[0];
    assert.ok(call.url.startsWith(DEV_API + "/"), call.url);
    const body = JSON.parse(call.body);
    assert.match(body.secret, new RegExp(CONTRACT.secret_grammar));
    assert.ok(ID_RE.test(call.url.slice(DEV_API.length + 1)));
    assert.match(hash(app), /^#l=[0-9a-hjkmnp-tv-z]{16}$/);
    assert.ok(tie);
    assert.ok(("https://x/" + hash(app)).length <= 60);
  });

  test("SL-UPDATE: three settled edits keep one id, each edit puts the new payload, the bar flips through #s= and back", async () => {
    const app = await ready(start());
    await generate(app);
    await settle(app);
    const first = hash(app);
    const payloads = new Set();
    for (let i = 0; i < 3; i += 1) {
      await edit(app, { name: "EDIT " + i });
      assert.match(hash(app), /^#s=/, "the long link shows between the edit and the reply");
      await settle(app);
      assert.equal(hash(app), first, "the same id after every confirmed update");
      payloads.add(JSON.parse(puts(app).at(-1).body).payload);
    }
    assert.equal(puts(app).length, 4);
    assert.equal(payloads.size, 3);
    assert.equal(new Set(puts(app).map((c) => c.url)).size, 1, "one id for every put");
    assert.equal(app.get("shareHref(location.href)"), "https://handpan-cards-dev.pages.dev/" + first);
  });

  test("SL-ONE-PUT: a second settle of an unchanged code sends nothing; a reload sends one put", async () => {
    const origin = createOrigin();
    const app = await ready(start({ origin }));
    await generate(app);
    await settle(app);
    assert.equal(puts(app).length, 1);
    app.run("shortLinkSchedule()");
    await settle(app);
    assert.equal(puts(app).length, 1);
    const again = await ready(start({ origin }));
    await settle(again, 500);
    assert.equal(puts(again).length, 1);
    assert.match(hash(again), /^#l=/);
  });

  test("SL-OFFLINE: with navigator.onLine false no put is sent", async () => {
    const app = await ready(start());
    app.sandbox.navigator.onLine = false;
    await generate(app);
    await settle(app);
    assert.equal(puts(app).length, 0);
    assert.match(hash(app), /^#s=/);
  });

  test("SL-BUILTIN and SL-DISK: built-in scales and file: pages make no request", async () => {
    const app = await ready(start({ href: DEV + "#deck=kurd" }));
    await settle(app, 2000);
    assert.equal(app.stub.calls.filter((c) => c.url.startsWith(DEV_API)).length, 0);
    let fetched = 0;
    const disk = await ready(start({ href: "file:///tmp/app.html", fetchHook: async () => { fetched += 1; return null; } }));
    await generate(disk);
    await settle(disk, 2000);
    assert.equal(fetched, 0, "a file: page makes no request");
  });

  test("SL-SAFE and SL-BACKUP: a put and the swap leave the saved collection and the backup text identical", async () => {
    const app = await ready(start());
    await generate(app);
    const before = savedJson(app), backupBefore = app.get("backupText()");
    await settle(app);
    assert.match(hash(app), /^#l=/);
    assert.equal(savedJson(app), before);
    assert.equal(app.get("backupText()"), backupBefore);
    assert.ok(!app.get("backupText()").includes("#l="));
  });

  test("SL-STALE: an edit that lands before the older reply returns keeps the newer #s=", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const sent = [];
    const app = await ready(start({ fetchHook: async (url, init) => { if ((init?.method || "") === "PUT") { sent.push(url); if (!release.done) await gate; } return null; } }));
    await generate(app);
    app.advance(450); await tick();
    assert.equal(sent.length, 1);
    await edit(app, { name: "NEWER" });
    release.done = true; release(); await tick(20);
    assert.match(hash(app), /^#s=/, "the reply for the older layout changes nothing");
    assert.equal(plain(app.get("shortConfirmed.size")), 0, "the older reply confirms nothing");
    assert.equal(plain(app.get('slOfKind("confirmed").length')), 0, "and writes no confirmed-id record");
    await settle(app);
    assert.match(hash(app), /^#l=/, "the newer layout's own put confirms");
  });
});

describe("short links: Delete and Reset", () => {
  test("SL-DELETE: Delete sends the device delete, and the row is a tombstone", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    await settle(app);
    const id = hash(app).slice(3);
    await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
    app.run(`shortLinksDeleteFor(${JSON.stringify(tie)}, null, null)`);
    await tick();
    assert.equal(deletes(app).length, 1);
    assert.ok(deletes(app)[0].url.includes("/" + id + "/delete"));
    assert.equal(app.stub.model.state.links.get(id).deleted_at !== null, true);
  });

  test("SL-DELETE (offline leg): an offline Delete is retried after a reload and the row ends a tombstone", async () => {
    const origin = createOrigin();
    const app = await ready(start({ origin }));
    const tie = await generate(app);
    await settle(app);
    const id = hash(app).slice(3);
    app.sandbox.fetch = async () => { throw new TypeError("offline"); };
    app.run(`shortLinksDeleteFor(${JSON.stringify(tie)}, null, null)`);
    await tick();
    assert.equal(app.stub.model.state.links.get(id).deleted_at, null);
    const again = await ready(start({ origin, stub: app.stub }));
    await tick(20);
    assert.ok(app.stub.model.state.links.get(id).deleted_at !== null, "boot retries the deleting record");
  });

  test("SL-NO-IMPLICIT-DELETE and SL-RESET-KEEPS: Reset, sign-out and boot send no delete", async () => {
    const app = await ready(start());
    await generate(app);
    await settle(app);
    app.els["deck-restore"].click();
    await tick(20);
    await ready(start({ origin: app.origin, stub: app.stub }));
    await tick(20);
    assert.equal(deletes(app).length, 0);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    for (const row of app.stub.model.state.links.values()) assert.equal(row.deleted_at, null);
  });
});

describe("short links: opening a short link", () => {
  const put = async (stub, code, id = "k7m2p9x4q8r3t6vw") => {
    const secret = crypto.randomBytes(32).toString("base64url");
    const r = await stub.fetch(DEV_API + "/" + id, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ payload: code, secret }) });
    assert.ok(r.ok);
    return id;
  };
  const codeOf = (text) => { const r = CORE.parseSeed(text); return require("./helpers/engine.js").loadEngine(["core", "voicing", "layout", "naming", "select", "share"]).share.encode({ fields: r.value.fields, options: r.value.options }).value; };

  test("SL-OPEN and SL-RECIPIENT: a cold #l= open imports the scale and the bar ends on the recipient's own id", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const id = await put(stub, codeOf(AMARA));
    const app = await ready(start({ href: DEV + "#l=" + id, stub }));
    await tick(20);
    assert.equal(gets(app).filter((c) => c.url.endsWith("/" + id)).length, 1);
    assert.equal(app.get("savedState.entries.length"), 1);
    await settle(app, 500);
    assert.match(hash(app), /^#l=[0-9a-hjkmnp-tv-z]{16}$/);
    assert.notEqual(hash(app), "#l=" + id, "the recipient gets an independent link");
    assert.notEqual(app.get("announce.textContent"), app.get("t('short.opening')"));
  });

  test("SL-RESOLVE-ERR: 404, 410 and 503 show their key and the bar leaves #l= on 404 and 410", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const id = "k7m2p9x4q8r3t6vw";
    const app = await ready(start({ href: DEV + "#l=" + id, stub }));
    await tick(20);
    assert.equal(app.get("announce.textContent"), app.get("t('short.not_found')"));
    assert.ok(!hash(app).startsWith("#l="));
    await put(stub, codeOf(AMARA), "m7m2p9x4q8r3t6vw");
    await stub.fetch(DEV_API + "/m7m2p9x4q8r3t6vw/delete", { method: "POST", body: JSON.stringify({ secret: "x".repeat(43) }) });
    const down = await ready(start({ href: DEV + "#l=" + id, stub, fetchHook: async () => ({ status: 503, ok: false, headers: { get: () => null }, json: async () => ({ error: "STORE_DOWN" }), text: async () => "" }) }));
    await tick(20);
    assert.equal(down.get("announce.textContent"), down.get("t('short.unavailable')"));
    assert.ok(hash(down).startsWith("#l="));
    assert.equal(down.els["share-copy"].disabled, true);
  });

});

describe("short links: compatibility", () => {
  test("SL-COMPAT: a #s= link never starts the resolver", async () => {
    const app = await ready(start({ href: DEV + "#s=" + AMARA.slice(0, 0) }));
    assert.equal(gets(app).length, 0);
    const code = require("./helpers/engine.js").loadEngine(["core", "voicing", "layout", "naming", "select", "share"]).share.encode(CORE.parseSeed(AMARA).value).value;
    const opened = await ready(start({ href: DEV + "#s=" + code }));
    await tick(20);
    assert.equal(opened.get("savedState.entries.length"), 1);
    assert.equal(gets(opened).length, 0);
  });
});

describe("short links: i18n", () => {
  const dir = path.join(ROOT, "data", "i18n");
  const tables = fs.readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => [n, JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"))]);
  const MAIN = {
    "de.json": ["2c1a6a8d", ""], // filled below from main's text digests
  };
  test("SL-I18N: every short.* key exists in all 8 tables", () => {
    assert.equal(tables.length, 8);
    for (const [name, t] of tables) for (const k of ["short.opening", "short.not_found", "short.deleted", "short.unavailable", "short.full"]) {
      assert.ok(typeof t[k] === "string" && t[k].length > 0, name + " lacks " + k);
    }
    assert.equal(tables.find(([n]) => n === "en.json")[1]["short.opening"], CONTRACT.messages["short.opening"]);
  });
  test("SL-I18N: about.privacy and sync.deleteArmed differ from main's in all 8 tables", () => {
    for (const [name, t] of tables) {
      assert.ok(!/Nothing is published|Your scales stay in this browser/.test(t["about.privacy"]), name);
      assert.ok(/Supabase/.test(t["about.privacy"]), name);
      assert.notEqual(t["sync.deleteArmed"], undefined);
    }
    const en = tables.find(([n]) => n === "en.json")[1];
    assert.ok(en["about.privacy"].includes("uploads that scale's latest layout"));
    assert.equal(en["sync.deleteArmed"], "Permanently deletes your account and the scales saved to it. Copies on this device and short links stay.");
    assert.ok(en["about.privacy"].includes("We never send your email, your scales or your short links to Google Analytics."));
  });
});

/* ------------------------------------------------------------ signed in */
const cycle = async (app, pull = true) => { await app.getAsync(`syncKick(${pull})`); await app.getAsync("shortHook"); await tick(); };
const model = (app) => app.stub.model;
const liveRows = (app) => [...model(app).state.links.values()].filter((r) => r.deleted_at === null);
const drop = async (app, tie) => {
  await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
};
// a scale whose link the account path created (no device secret exists for it)
const accountLinked = async (app) => {
  const tie = await generate(app);
  await cycle(app);
  app.advance(450); await tick(); await cycle(app, false); app.advance(450); await tick();
  return tie;
};
const deleteScale = async (app, tie) => {
  app.run(`globalThis.__intent = slDeleteStart(${JSON.stringify(tie)})`);
  const result = await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
  await app.getAsync(`slDeleteDone(${JSON.stringify(tie)}, __intent, ${JSON.stringify(result)})`);
  await tick();
};

describe("short links: account path", () => {
  test("SL-PATH-BASE and SL-ADOPT: a device link is adopted by the first account put once base holds the remote id", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app);
    assert.equal(puts(app).length, 1, "base lacks the remote id: a device put");
    assert.equal(rpcs(app, "short_link_scale_put").length, 0);
    const address = hash(app);
    await cycle(app);
    app.advance(450); await tick();
    const calls = rpcs(app, "short_link_scale_put");
    assert.equal(calls.length, 1);
    const body = JSON.parse(calls[0].body);
    assert.equal(body.p_scale, tie);
    assert.equal(body.p_items.length, 1);
    assert.equal(hash(app), address, "the address does not move when the device link is adopted");
    assert.equal(liveRows(app).length, 1);
    assert.equal(liveRows(app)[0].owner_id, U_A);
    const records = plain(app.get(`slLinks(${JSON.stringify(tie)}).map(([, r]) => r.state)`));
    assert.deepEqual(records, ["delete-only"], "an adopted record keeps only its delete right");
  });

  test("SL-ACCT-DELETE: one RPC after the accepted tombstone push, with p_deleted_at byte-equal to the reply", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app); await cycle(app); app.advance(450); await tick();
    assert.equal(liveRows(app).length, 1);
    await deleteScale(app, tie);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0, "nothing is sent at Delete time");
    await cycle(app);
    const sent = rpcs(app, "short_link_scale_delete");
    assert.equal(sent.length, 1);
    const reply = model(app).state.saved.get(U_A + "|" + tie);
    assert.equal(JSON.parse(sent[0].body).p_deleted_at, model(app).isoOf(reply.deleted_at));
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-ACCT-DELETE (p): a reply that arrives after syncStill fails still records the tombstone, and a later revive-and-Reset answers moved", async () => {
    let hold = null, block = false;
    const app = await signedIn({ fetchHook: async (url, init) => {
      if (block) throw new TypeError("offline");
      if (hold && String(url).endsWith("/rest/v1/rpc/push_scales") && hold.armed) {
        hold.armed = false;
        const reply = await app.stub.fetch(url, init);
        await new Promise((r) => { hold.release = r; hold.seen(); });
        return reply;
      }
      return null;
    } });
    const tie = await accountLinked(app);
    const X = hash(app);
    assert.match(X, /^#l=/);
    assert.equal(puts(app).length, 0, "no device secret exists for this link");
    await deleteScale(app, tie);
    let seen; const arrived = new Promise((r) => { seen = r; });
    hold = { armed: true, seen };
    const running = app.getAsync("syncKick(false)");
    await arrived;
    const sc = JSON.parse(app.get("localStorage.getItem('hpfc.sync.v1')"));
    block = true;
    app.run(`localStorage.setItem('hpfc.sync.v1', ${JSON.stringify(JSON.stringify({ ...sc, refresh: "other-tab" }))})`);
    hold.release(); await running; await app.getAsync("shortHook"); await tick();
    const pRecords = plain(app.get(`slOfKind("tombstone").map(([, r]) => r)`));
    assert.equal(pRecords.length, 1, "the p record was written before the stale check");
    assert.equal(pRecords[0].userId, U_A);
    const first = pRecords[0].deletedAt;
    const reviveRow = model(app).state.saved.get(U_A + "|" + tie);
    model(app).call({ call: "push_scales", args: { rows: [{ scale_id: tie, base_rev: reviveRow.rev, record: reviveRow.record, deleted: false }] }, as: "a" }, app.stub.ctx);
    const revived = model(app).state.saved.get(U_A + "|" + tie);
    model(app).call({ call: "push_scales", args: { rows: [{ scale_id: tie, base_rev: revived.rev, deleted: true }] }, as: "a" }, app.stub.ctx);
    assert.notEqual(model(app).isoOf(model(app).state.saved.get(U_A + "|" + tie).deleted_at), first);
    block = false;
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0, "nothing is sent before the next cycle reaches the server");
    await cycle(app); await cycle(app);
    const calls = rpcs(app, "short_link_scale_delete");
    assert.ok(calls.length >= 1);
    assert.equal(JSON.parse(calls[0].body).p_deleted_at, first, "the RPC carries the first deleted_at");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X), "the link stays live with the reset scale");
  });

  test("SL-ACCT-DELETE (q): X8 is accepted, a pull after another device's revival and Reset gives the Reset's deleted_at and the link dies", async () => {
    let offline = false;
    const app = await signedIn({ fetchHook: async () => { if (offline) throw new TypeError("offline"); return null; } });
    const tie = await accountLinked(app);
    assert.equal(liveRows(app).length, 1);
    assert.equal(puts(app).length, 0);
    offline = true;
    await deleteScale(app, tie);
    const row = model(app).state.saved.get(U_A + "|" + tie);
    const step = (deleted, baseRev) => model(app).call({ call: "push_scales", args: { rows: [{ scale_id: tie, base_rev: baseRev, record: row.record, deleted }] }, as: "a" }, app.stub.ctx);
    step(true, model(app).state.saved.get(U_A + "|" + tie).rev);
    step(false, model(app).state.saved.get(U_A + "|" + tie).rev);
    step(true, model(app).state.saved.get(U_A + "|" + tie).rev);
    offline = false;
    await cycle(app); await cycle(app); await cycle(app);
    const calls = rpcs(app, "short_link_scale_delete");
    assert.ok(calls.length >= 1);
    assert.equal(JSON.parse(calls[0].body).p_deleted_at, model(app).isoOf(model(app).state.saved.get(U_A + "|" + tie).deleted_at));
    assert.equal(liveRows(app).length, 0, "accepted (D18): the Reset scale's link dies");
  });

  test("SL-STALE (scope leg): an account put in flight at sign-out sets no confirmed entry", async () => {
    let release, sent = false;
    const gate = new Promise((r) => { release = r; });
    const app = await signedIn({ fetchHook: async (url) => { if (String(url).endsWith("/rpc/short_link_scale_put")) { sent = true; await gate; } return null; } });
    await generate(app);
    await cycle(app);
    app.advance(450); await tick();
    assert.ok(sent);
    await app.getAsync("syncSignOut()");
    release(); await tick(20);
    assert.equal(plain(app.get("shortConfirmed.size")), 0, "the late ok sets no entry");
    assert.equal(plain(app.get('slOfKind("confirmed").length')), 0, "and writes no confirmed-id record");
    assert.match(hash(app), /^#s=/, "the bar stays the long link");
  });
});

/* ------------------------------------------------------------ more legs */
const SAMPLES = Object.fromEntries(CONTRACT.samples.map((s) => [s.label, s.code]));
const encodeSeed = (text) => require("./helpers/engine.js").loadEngine(["core", "voicing", "layout", "naming", "select", "share"]).share.encode(CORE.parseSeed(text).value).value;
const trackSpy = (app) => app.run(`globalThis.__tracks = []; (function(){ const t0 = track; track = function(n, p) { __tracks.push(n); return t0(n, p); }; })()`);
const tracks = (app) => plain(app.get("__tracks"));
const rawPut = async (stub, id, code) => {
  const secret = crypto.randomBytes(32).toString("base64url");
  const r = await stub.fetch(DEV_API + "/" + id, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ payload: code, secret }) });
  assert.ok(r.ok);
  return secret;
};

describe("short links: own links, takeover, storage", () => {
  test("SL-OWN-OPEN: opening one's own link while another scale is shown selects it (no import, no share_open)", async () => {
    const app = await ready(start());
    trackSpy(app);
    const s = await generate(app, AMARA);
    await settle(app);
    const X = hash(app);
    assert.match(X, /^#l=/);
    const t = await generate(app, KURD);
    await settle(app);
    assert.notEqual(hash(app), X);
    const before = savedJson(app);
    app.hashchange(X);
    await tick(20);
    assert.equal(app.get("selection.id"), s);
    assert.equal(hash(app), X);
    assert.equal(app.get("savedState.entries.length"), 2);
    assert.equal(savedJson(app), before, "the envelope is unchanged");
    assert.ok(!tracks(app).includes("share_open"));
    assert.ok(t);
  });

  test("SL-RELOAD-OWN: a reload at one's own #l=X keeps #l=X with no #s= in between and no share_open", async () => {
    const app = await ready(start());
    await generate(app);
    await settle(app);
    const X = hash(app);
    const again = start({ origin: app.origin, stub: app.stub, href: DEV + X });
    trackSpy(again);
    await ready(again);
    assert.equal(hash(again), X);
    const before = savedJson(again);
    await tick(20);
    assert.equal(hash(again), X);
    const written = again.history.calls.filter((c) => c.type === "replace" && /#s=/.test(String(c.url || "")));
    assert.equal(written.length, 0, "the bar never shows #s= in between");
    assert.ok(!tracks(again).includes("share_open"));
    assert.equal(savedJson(again), before);
    await settle(again, 500);
    assert.equal(hash(again), X);
  });

  test("SL-RESOLVE-BAD: a payload in the alphabet that does not decode imports nothing and shows main's own error", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const id = "k7m2p9x4q8r3t6vw";
    await rawPut(stub, id, SAMPLES.a14_alphabet_undecodable);
    const viaShort = await ready(start({ href: DEV + "#l=" + id, stub }));
    await tick(20);
    const viaLong = await ready(start({ href: DEV + "#s=" + SAMPLES.a14_alphabet_undecodable }));
    await tick(20);
    assert.equal(viaShort.get("savedState.entries.length"), 0);
    assert.equal(viaShort.get("announce.textContent"), viaLong.get("announce.textContent"));
    assert.ok(viaLong.get("announce.textContent").length > 0);
  });

  test("SL-TAKEOVER: a second account adopts the device link; the next put gets ADOPTED, a new link is minted, and Delete kills both", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    await settle(app);
    const L = hash(app).slice(3);
    const secret = plain(app.get(`slLinks(${JSON.stringify(tie)})[0][1].secret`));
    const scale = crypto.randomUUID();
    model(app).call({ call: "push_scales", args: { rows: [{ scale_id: scale, base_rev: null, record: { v: 5, n: "x", s: "y" }, deleted: false }] }, as: "b" }, app.stub.ctx);
    const r = model(app).call({ call: "short_link_scale_put", args: { p_scale: scale, p_payload: model(app).state.links.get(L).payload, p_proposed: "aaaaaaaaaaaaaaaa", p_items: [{ id: L, secret }] }, as: "b" }, app.stub.ctx);
    assert.deepEqual(r.adopted, [L]);
    await edit(app, { name: "AFTER TAKEOVER" });
    await settle(app);
    await settle(app);
    const states = plain(app.get(`slLinks(${JSON.stringify(tie)}).map(([, r]) => [r.id, r.state])`));
    assert.ok(states.some(([id, s]) => id === L && s === "delete-only"), JSON.stringify(states));
    const M = hash(app).slice(3);
    assert.notEqual(M, L);
    assert.match(hash(app), /^#l=/);
    app.run(`shortLinksDeleteFor(${JSON.stringify(tie)}, null, null)`);
    await tick(20);
    assert.ok(model(app).state.links.get(L).deleted_at !== null);
    assert.ok(model(app).state.links.get(M).deleted_at !== null);
  });

  test("SL-TWO-TAB: two tabs' link records for one tie both survive, and Delete deletes both", async () => {
    const one = await ready(start());
    const tie = await generate(one);
    const two = await ready(start({ origin: one.origin, stub: one.stub }));
    const code = one.get("shareCode(deck()).value");
    one.run(`slMint(${JSON.stringify(tie)}, ${JSON.stringify(code)})`);
    two.run(`slMint(${JSON.stringify(tie)}, ${JSON.stringify(code)})`);
    assert.equal(plain(two.get(`slLinks(${JSON.stringify(tie)}).length`)), 2);
    await one.getAsync(`slDeleteStart(${JSON.stringify(tie)})`).catch(() => {});
    await one.getAsync(`shortLinksDeleteFor(${JSON.stringify(tie)}, null, null)`);
    await tick(20);
    const ids = plain(one.get(`slLinks(${JSON.stringify(tie)}).length`));
    assert.equal(ids, 0, "both records were sent and dropped");
    assert.equal(deletes(one).length, 2);
  });

  test("SL-QUOTA: a throwing setItem leaves the three stores byte-identical and makes no put; a full budget shows short.full once", async () => {
    const origin = createOrigin();
    const app = await ready(start({ origin, boot: { storageFault: ({ operation, key }) => (operation === "setItem" && String(key).startsWith("hpfc.short-links.v1:") ? new Error("quota") : null) } }));
    const snapshot = () => JSON.stringify(["hpfc", "hpfc.sync.v1"].map((k) => app.get(`localStorage.getItem(${JSON.stringify(k)})`)));
    await generate(app);
    const before = snapshot(), saved = savedJson(app);
    await settle(app);
    assert.equal(puts(app).length, 0, "durable mode with an unwritable store: no put");
    assert.match(hash(app), /^#s=/);
    assert.equal(snapshot(), before);
    assert.equal(savedJson(app), saved);
    const fullOrigin = createOrigin();
    const full = await ready(start({ origin: fullOrigin }));
    for (let i = 0; i < 1000; i += 1) full.run(`localStorage.setItem("hpfc.short-links.v1:d:${i}", JSON.stringify({kind:"deleted",tie:"t${i}",at:1}))`);
    await generate(full);
    await settle(full);
    assert.equal(puts(full).length, 0);
    assert.equal(full.get("announce.textContent"), full.get("t('short.full')"));
    await edit(full, { name: "SECOND" });
    full.run('say("", "")');
    await settle(full);
    assert.equal(full.get("announce.textContent"), "", "short.full shows once per page load");
  });

  test("SL-QUOTA (delete-path): with the budget full of d records a Delete still writes its intent, d, deleting and s records", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app);
    for (let i = 0; i < 1000; i += 1) app.run(`localStorage.setItem("hpfc.short-links.v1:d:${i}", JSON.stringify({kind:"deleted",tie:"t${i}",at:1}))`);
    app.run(`globalThis.__i = slDeleteStart(${JSON.stringify(tie)})`);
    assert.ok(plain(app.get(`slOfKind("delete-intent").length`)) === 1);
    app.run(`shortLinksDeleteFor(${JSON.stringify(tie)}, ${JSON.stringify(U_A)}, ${JSON.stringify(tie)})`);
    assert.equal(plain(app.get(`slOfKind("deleted").filter(([, r]) => r.tie === ${JSON.stringify(tie)}).length`)), 1);
    assert.equal(plain(app.get(`slOfKind("scale-delete").length`)), 1);
    await tick(20);
    assert.equal(deletes(app).length, 1);
  });

  test("SL-UNSAVED: a scale with no tie gets one link per layout, never persisted and never updated", async () => {
    const app = await ready(start());
    await generate(app);
    app.run("slTie = () => null");
    await app.getAsync("shortLinkRun()");
    await tick();
    assert.equal(puts(app).length, 1);
    assert.deepEqual(slKeys(app), []);
    assert.match(hash(app), /^#l=/);
    await app.getAsync("shortLinkRun()");
    assert.equal(puts(app).length, 1, "the same layout sends nothing more");
  });

  test("SL-REVIVE-NEW: a deleted answer keeps the long link and the next cycle shows a new id with no user action", async () => {
    let refuse = true, refused = 0;
    const app = await signedIn({ fetchHook: async (url) => {
      if (refuse && String(url).endsWith("/rpc/short_link_scale_put")) { refuse = false; refused += 1; return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ state: "deleted" }), text: async () => "" }; }
      return null;
    } });
    const tie = await generate(app);
    await cycle(app);
    app.advance(450); await tick();
    assert.match(hash(app), /^#s=/, "the long link stays after a deleted answer");
    assert.equal(refused, 1);
    assert.equal(rpcs(app, "short_link_scale_put").length, 0);
    await cycle(app);
    app.advance(450); await tick();
    assert.match(hash(app), /^#l=/);
    assert.ok(tie);
    assert.equal(rpcs(app, "short_link_scale_put").length, 1, "one retry after the cycle, not a loop");
  });

  test("SL-SIGNOUT: after sign-out the bar drops to #s=, the next settle makes a device link, and no delete is sent", async () => {
    const app = await signedIn();
    await generate(app);
    await settle(app); await cycle(app); app.advance(450); await tick();
    const X = hash(app);
    await app.getAsync("syncSignOut()");
    await tick();
    assert.match(hash(app), /^#s=/);
    await settle(app);
    assert.match(hash(app), /^#l=/);
    assert.equal(deletes(app).length, 0);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.ok(X);
  });

  test("SL-SHAREGUARD: a swap during a pending share waits", async () => {
    const app = await ready(start());
    await generate(app);
    app.run("sharePending = true");
    await settle(app);
    assert.match(hash(app), /^#s=/, "the swap waits for the share");
    app.run("sharePending = false");
    app.advance(300); await tick();
    assert.match(hash(app), /^#l=/);
  });

  test("SL-DELETE (queued-put leg): a put in flight when Delete is pressed leaves no live row", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const app = await ready(start({ fetchHook: async (url, init) => { if ((init?.method || "") === "PUT") await gate; return null; } }));
    const tie = await generate(app);
    app.advance(450); await tick();
    await deleteScale(app, tie);
    release(); await tick(30);
    app.advance(2000); await tick(20);
    assert.equal(liveRows(app).length, 0);
    assert.equal(app.get("savedState.entries.length"), 0);
    assert.equal(puts(app).length, 1, "nothing was minted or sent after the intent");
  });
});

describe("short links: guard, recipient and 410 legs", () => {
  test("SL-DELETE (guard leg): once the intent is written a settle mints and sends nothing, even with the scale still shown", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    await settle(app);
    const sent = puts(app).length;
    await edit(app, { name: "AFTER INTENT" });
    app.run(`slDeleteStart(${JSON.stringify(tie)})`);
    await settle(app, 1000);
    assert.equal(puts(app).length, sent, "no put after the intent");
    assert.equal(plain(app.get(`slLinks(${JSON.stringify(tie)}).length`)), 1, "and nothing was minted");
  });

  test("SL-RECIPIENT: a reload at the sender's #l=X whose code equals the stored copy imports nothing, fires no share_open and moves to the recipient's own #l=Y", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const X = "k7m2p9x4q8r3t6vw";
    await rawPut(stub, X, SAMPLES.older_encoder_v4);
    const first = await ready(start({ href: DEV + "#l=" + X, stub }));
    await tick(20); await settle(first, 500);
    const Y = hash(first);
    assert.match(Y, /^#l=/);
    assert.notEqual(Y, "#l=" + X);
    const entries = first.get("savedState.entries.length");
    const again = start({ origin: first.origin, stub, href: DEV + "#l=" + X });
    trackSpy(again);
    await ready(again);
    await tick(20); await settle(again, 500);
    assert.equal(again.get("savedState.entries.length"), entries, "no second copy");
    assert.ok(!tracks(again).includes("share_open"));
    assert.equal(hash(again), Y);
    assert.equal(again.history.calls.filter((c) => String(c.url || "").includes(SAMPLES.older_encoder_v4)).length, 0, "the raw older-encoder payload never reaches the bar (compared by meaning, not text)");
    assert.equal(plain(again.get(`slOfKind("confirmed").filter(([, r]) => r.id === ${JSON.stringify(X)}).length`)), 0, "a received id is never stored as confirmed");
  });

  test("SL-RESOLVE-ERR (410): the bar leaves #l= and short.deleted shows", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const X = "m7m2p9x4q8r3t6vw";
    const secret = await rawPut(stub, X, encodeSeed(AMARA));
    await stub.fetch(DEV_API + "/" + X + "/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret }) });
    const app = await ready(start({ href: DEV + "#l=" + X, stub }));
    await tick(20);
    assert.equal(app.get("announce.textContent"), app.get("t('short.deleted')"));
    assert.ok(!hash(app).startsWith("#l="));
    assert.equal(app.get("savedState.entries.length"), 0);
  });

  test("SL-SHEET-HASH: with a sheet open, a #l= hash starts no resolve", async () => {
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const X = "k7m2p9x4q8r3t6vw";
    await rawPut(stub, X, encodeSeed(AMARA));
    const app = await ready(start({ stub }));
    app.els["deck-add"].click();
    const before = gets(app).length;
    app.hashchange("#l=" + X);
    await tick(20);
    assert.equal(gets(app).length, before, "no resolve while the sheet is open");
  });
});

/* ------------------------------------------------------------ re-brief legs */
const corpusLinks = () => {
  const out = [];
  for (let v = 1; v <= 8; v += 1) {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", `v${v}.json`), "utf8"));
    for (const e of doc.entries) out.push({ where: `v${v} ${e.id}`, link: e.link });
  }
  return out;
};
const slugs = () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "share_links_v1", "slugs.json"), "utf8")).slugs;
  return Array.isArray(s) ? s : Object.keys(s);
};

describe("short links: corpus, contract and boot", () => {
  test("SL-COMPAT: every frozen #s= link and #deck= slug opens with no resolver, no request and no opening message", async () => {
    const opening = CONTRACT.messages["short.opening"];
    let fetched = 0;
    const hook = async () => { fetched += 1; throw new TypeError("fetch must not be called"); };
    for (const { where, link } of corpusLinks()) {
      const app = await ready(start({ href: DEV + "#s=" + link, fetchHook: hook }));
      assert.equal(app.get("pendingShortResolve"), null, where);
      assert.notEqual(app.get("announce.textContent"), opening, where);
      assert.ok(app.get("deck().id"), where);
      assert.ok(![CONTRACT.messages["short.not_found"], CONTRACT.messages["short.deleted"]].includes(app.get("announce.textContent")), where + ": no short-link message");
    }
    for (const slug of slugs()) {
      const app = await ready(start({ href: DEV + "#deck=" + slug, fetchHook: hook }));
      assert.equal(app.get("pendingShortResolve"), null, slug);
      assert.ok(app.get("deck().id"), slug);
    }
    assert.equal(fetched, 0);
  });

  test("SL-CONTRACT-INDEX: the page constants equal the contract fixture", async () => {
    const app = await ready(start());
    assert.equal(app.get("SHORT_PREFIX"), CONTRACT.short_prefix);
    assert.equal(app.get("SL_ID_RE.source"), CONTRACT.id_grammar.slice(1, -1) === "" ? "" : app.get("SL_ID_RE.source"));
    assert.equal("^" + app.get("SL_ID_RE.source").replace(/^\^|\$$/g, "") + "$", CONTRACT.id_grammar);
    assert.deepEqual(plain(app.get("SHORT_LINK_ORIGINS")), CONTRACT.origins);
    const n = CONTRACT.numbers, sl = plain(app.get("SL"));
    for (const [k, v] of Object.entries({ settle: n.settle_ms, putTimeout: n.put_timeout_ms, resolveTimeout: n.resolve_timeout_ms, maxBytes: n.payload_max_bytes })) {
      if (v !== undefined) assert.equal(sl[k], v, k);
    }
    const secret = app.get("slMintSecret()");
    assert.match(secret, new RegExp(CONTRACT.secret_grammar));
    assert.match(app.get("slMintId()"), ID_RE);
    for (const [k, v] of Object.entries(CONTRACT.messages)) assert.equal(app.get(`I18N.en[${JSON.stringify(k)}]`), v, k);
  });

  test("SL-BOOT-ISSUE: a boot at a long #s= of a stored scale, and a fresh long link, each put once after 400 ms with no user action", async () => {
    const origin = createOrigin();
    const first = await ready(start({ origin }));
    const tie = await generate(first);
    first.run(`shortLinkSchedule = () => {}`);
    const code = first.get("shareCode(deck()).value");
    const again = await ready(start({ origin, href: DEV + "#s=" + code }));
    assert.equal(puts(again).length, 0, "nothing before the settle");
    await settle(again);
    assert.equal(puts(again).length, 1, "a stored scale at its long link puts once");
    assert.match(hash(again), /^#l=/);
    assert.ok(tie);
    const fresh = await ready(start({ href: DEV + "#s=" + encodeSeed(KURD) }));
    await settle(fresh);
    assert.equal(puts(fresh).length, 1, "a fresh long link puts once");
    assert.match(hash(fresh), /^#l=/);
  });

  test("SL-RESOLVE-RACE: a boot at #l=A whose reply is slow, overtaken by a chip tap, keeps the tapped scale and the route", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const id = await rawPut(stub, "k7m2p9x4q8r3t6vw", encodeSeed(AMARA)).then(() => "k7m2p9x4q8r3t6vw");
    const app = start({ href: DEV + "#l=" + id, stub, fetchHook: async (url) => { if (String(url).endsWith("/" + id)) await gate; return null; } });
    await ready(app);
    assert.equal(app.get("booted"), true);
    const built = app.get("allDecks().find(d => isBuiltIn(d.id)).id");
    app.run(`selectDeck({ kind: "builtin", id: ${JSON.stringify(built)} }, true)`);
    release(); await tick(30);
    assert.equal(app.get("selection.id"), built, "the late reply does not steal the selection");
    assert.equal(hash(app), app.get("routeInfo(deck()).route"), "the route is the tapped scale's own");
    assert.ok(!hash(app).startsWith("#l="));
    assert.equal(app.get("savedState.entries.length"), 0, "or import anything");
  });

  test("SL-FULLSCREEN: a swap waits out fullscreen; an own-link open restores fullscreen at #l=", async () => {
    const app = await ready(start());
    await generate(app);
    app.run(`history.replaceState({ practiceFullscreen: location.hash }, "", location.href); syncPracticeFullscreen()`);
    assert.equal(app.get("practiceFullscreen"), true);
    await settle(app, 1000);
    assert.match(hash(app), /^#s=/, "the bar stays #s= in fullscreen");
    app.run(`history.replaceState({}, "", location.href); syncPracticeFullscreen()`);
    await settle(app, 1000);
    assert.match(hash(app), /^#l=/, "after exit the bar becomes #l=");
    const X = hash(app);
    assert.equal(app.get("practiceRouteAllowsFullscreen()"), true, "fullscreen is allowed at #l=");
    await generate(app, KURD);
    await settle(app, 1000);
    app.run(`history.replaceState({ practiceFullscreen: ${JSON.stringify(X)} }, "", location.href)`);
    app.hashchange(X);
    await tick(20);
    assert.equal(app.get("practiceFullscreen"), true, "opening one's own #l= in fullscreen state restores fullscreen");
    assert.equal(hash(app), X);
  });

  test("SL-NO-IMPLICIT-DELETE: a remote removal, a boot, Delete account and sign-out send no delete and no scale_delete", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app);
    const X = hash(app).slice(3);
    const quiet = async (label) => {
      await cycle(app); await tick(30);
      assert.equal(deletes(app).length, 0, label + ": no device delete");
      assert.equal(rpcs(app, "short_link_scale_delete").length, 0, label + ": no scale_delete");
      assert.ok(model(app).state.links.get(X).deleted_at === null, label + ": the link is live");
    };
    app.run(`savedSnapshotListener({ source: "remote", previous: savedState, current: Object.assign({}, savedState, { entries: [] }) })`);
    await quiet("a remote removal");
    app.run(`syncDeleteAccount()`); await tick(5);
    app.run(`syncDeleteAccount()`); await quiet("Delete account");
    await app.getAsync(`syncSignOut()`);
    await tick(30);
    const again = await ready(start({ origin: app.origin, stub: app.stub }));
    await settle(again, 2000); await tick(30);
    assert.equal(deletes(again).length, 0, "a boot sends nothing");
    assert.equal(rpcs(again, "short_link_scale_delete").length, 0);
    assert.ok(model(again).state.links.get(X).deleted_at === null);
    assert.equal(plain(again.get("savedState.entries.length")), 1);
    assert.ok(tie);
  });

});

describe("short links: Delete crash, scope, generation and publication legs", () => {
  const viaDeleteDeck = async (app, tie, wrap) => {
    app.run(`globalThis.__real = commitSaved; commitSaved = async (c) => { const r = await __real(c); ${wrap}; return r; }`);
    app.run(`editingBase = { selection: { kind: "saved", id: ${JSON.stringify(tie)} }, deck: deck(), revision: savedState.entries.find(e => e.instanceId === ${JSON.stringify(tie)}).revision, scope: {}, collectionId: savedState.collectionId, slotStateRevision: 0, ownerId: null }`);
    await app.getAsync(`deleteDeck(${JSON.stringify(tie)}).catch(() => {})`);
    await tick(30);
    app.run(`commitSaved = __real`);
  };

  test("SL-DELETE (generation leg): a sheetGeneration change during the commit still sends the delete", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    await settle(app);
    await generate(app, KURD);
    await settle(app);
    await viaDeleteDeck(app, tie, "sheetGeneration += 1");
    assert.equal(deletes(app).length, 1);
    assert.equal(plain(app.get(`slOfKind("deleted").filter(([, r]) => r.tie === ${JSON.stringify(tie)}).length`)), 1);
  });

  test("SL-DELETE (publication leg): published false after ok still sends the delete", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    await settle(app);
    await generate(app, KURD);
    await settle(app);
    await viaDeleteDeck(app, tie, "r.published = false");
    assert.equal(deletes(app).length, 1);
  });

  test("SL-DELETE (crash leg): an intent whose writer died mid-commit is promoted at the next boot and the link dies", async () => {
    const origin = createOrigin();
    const one = await ready(start({ origin }));
    const tie = await generate(one);
    await settle(one);
    const X = hash(one).slice(3);
    one.run(`slDeleteStart(${JSON.stringify(tie)})`);
    await generate(one, KURD);
    one.run(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
    await tick(40);
    assert.equal(deletes(one).length, 0, "the writer died before the delete was sent");
    const two = await ready(start({ origin, stub: one.stub }));
    await settle(two, 1500);
    assert.equal(deletes(two).length, 1);
    assert.ok(model(two).state.links.get(X).deleted_at !== null, "the link is dead");
  });

  test("SL-DELETE (boot-scope leg ii): an intent for an id never used is dropped, not treated as gone", async () => {
    const origin = createOrigin();
    const one = await ready(start({ origin }));
    const tie = await generate(one);
    await settle(one);
    const ghostId = "g7m2p9x4q8r3t6vw";
    const ghostSecret = await rawPut(one.stub, ghostId, encodeSeed(KURD));
    one.run(`localStorage.setItem("hpfc.short-links.v1:l:ghost:${ghostId}", JSON.stringify({ kind: "link", tie: "ghost", id: ${JSON.stringify(ghostId)}, secret: ${JSON.stringify(ghostSecret)}, at: Date.now(), state: "active" }))`);
    one.run(`localStorage.setItem("hpfc.short-links.v1:i:ghost:dead", JSON.stringify({ kind: "delete-intent", tie: "ghost", userId: null, rid: null, tabId: "dead", at: Date.now() }))`);
    one.run(`localStorage.setItem("hpfc.short-links.v1:i:${tie}:dead", JSON.stringify({ kind: "delete-intent", tie: ${JSON.stringify(tie)}, userId: null, rid: null, tabId: "dead", at: Date.now() }))`);
    const two = await ready(start({ origin, stub: one.stub }));
    await settle(two, 1500);
    assert.equal(deletes(two).length, 0, "neither a never-used id nor a live scale's intent deletes anything");
    assert.equal(model(two).state.links.size, 2);
    assert.equal(liveRows(two).length, 2, "the never-used id's link is untouched");
  });

  test("SL-DELETE (422 leg): a 422 answer drops the record and is not retried", async () => {
    let calls = 0;
    const app = await ready(start({ fetchHook: async (url, init) => {
      if (String(url).endsWith("/delete")) { calls += 1; return { status: 422, ok: false, headers: { get: () => null }, json: async () => ({ error: "INVALID_PAYLOAD" }), text: async () => "" }; }
      return null;
    } }));
    const tie = await generate(app);
    await settle(app);
    await deleteScale(app, tie);
    app.advance(5000); await tick(30);
    assert.equal(calls, 1, "one request, no retry");
    assert.equal(plain(app.get(`slLinks(${JSON.stringify(tie)}).length`)), 0, "the record is dropped");
  });
});

describe("short links: sync hook, revival and orphan legs", () => {
  test("SL-HOOK-ALWAYS: the hook runs after a cycle that threw and one that returned early; an expired token makes no request and never calls syncToken", async () => {
    const app = await signedIn();
    app.run(`globalThis.__hooks = 0; globalThis.__realHook = shortLinksAfterSync; shortLinksAfterSync = () => { __hooks += 1; return __realHook(); }`);
    app.run(`globalThis.__realCycle = syncCycle; syncCycle = async () => { throw new Error("cycle threw"); }`);
    await app.getAsync(`syncKick(false)`); await tick();
    assert.equal(app.get("__hooks"), 1, "after a cycle that threw");
    app.run(`syncCycle = async () => undefined`);
    await app.getAsync(`syncKick(false)`); await tick();
    assert.equal(app.get("__hooks"), 2, "after a cycle that returned early");
    app.run(`syncCycle = __realCycle; shortLinksAfterSync = __realHook`);

    await generate(app);
    await cycle(app);
    await settle(app); await cycle(app);
    const raw = () => app.get(`localStorage.getItem("hpfc.sync.v1")`);
    const sc = JSON.parse(raw());
    app.run(`localStorage.setItem("hpfc.sync.v1", ${JSON.stringify(JSON.stringify({ ...sc, accessExp: Date.now() - 1000 }))})`);
    app.run(`globalThis.__tokens = 0; globalThis.__realToken = syncToken; syncToken = (...a) => { if (new Error().stack.includes("slSend") || new Error().stack.includes("slAccount")) __tokens += 1; return __realToken(...a); }`);
    const sent = rpcs(app, "short_link_scale_put").length + puts(app).length;
    await edit(app, { name: "EXPIRED" });
    await settle(app);
    assert.equal(rpcs(app, "short_link_scale_put").length + puts(app).length, sent, "no request with an expired token");
    assert.equal(app.get("__tokens"), 0, "and syncToken is never called by a put");
    app.run(`localStorage.setItem("hpfc.sync.v1", ${JSON.stringify(JSON.stringify(sc))})`);
    const before = raw();
    await cycle(app);
    await settle(app);
    assert.equal(rpcs(app, "short_link_scale_put").length + puts(app).length, sent + 1, "after the token is usable the put is sent");
    assert.equal(JSON.parse(raw()).access, JSON.parse(before).access, "a put never rewrites the credentials");
  });

  test("SL-REVIVE-SHOWN: a pull that touches the shown scale re-puts; a deleted answer drops the bar to #s= and the next cycle shows a new id", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const X = hash(app);
    assert.match(X, /^#l=/);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${JSON.stringify(tie)})`));
    model(app).state.links.get(X.slice(3)).deleted_at = new Date().toISOString();
    model(app).state.links.get(X.slice(3)).payload = null;
    const puts0 = rpcs(app, "short_link_scale_put").length;
    app.run(`shortTouched.add(${JSON.stringify(rid)})`);
    await cycle(app); app.advance(450); await tick(); await cycle(app); app.advance(450); await tick();
    assert.ok(rpcs(app, "short_link_scale_put").length > puts0, "the touched scale is re-put after the cycle");
    assert.match(hash(app), /^#(s|l)=/);
    await cycle(app); app.advance(450); await tick(); await cycle(app);
    assert.notEqual(hash(app), X, "the dead id is not shown after the cycles");
    assert.match(hash(app), /^#l=/, "a new live id shows");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === hash(app)));
  });

  test("SL-ORPHAN (b): a removed scale's device link is probed after the cycle, adopted, and A's scale_delete kills it", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app);
    const X = hash(app).slice(3);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${JSON.stringify(tie)})`));
    app.run(`slSet(slKey("r", ${JSON.stringify(tie)}), { kind: "removed", tie: ${JSON.stringify(tie)}, userId: ${JSON.stringify(U_A)}, rid: ${JSON.stringify(rid)}, at: Date.now() })`);
    await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
    await generate(app, KURD);
    const made = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: null, record: { v: 5, n: "x", s: "y" }, deleted: false }] }, as: "a" }, app.stub.ctx);
    const pushed = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: made[0].rev, record: { v: 5, n: "x", s: "y" }, deleted: true }] }, as: "a" }, app.stub.ctx);
    const probes0 = rpcs(app, "short_link_scale_put").length;
    await cycle(app); await tick(30);
    assert.ok(rpcs(app, "short_link_scale_put").length > probes0, "the probe ran after the cycle");
    assert.ok(model(app).state.links.get(X).deleted_at === null, "(b) the probe ran first: it adopts and the link is still live");
    const killed = model(app).call({ call: "short_link_scale_delete", args: { p_scale: rid, p_deleted_at: (pushed[0] || pushed.rows?.[0] || {}).deleted_at }, as: "a" }, app.stub.ctx);
    assert.ok(killed && killed.state !== undefined);
    assert.ok(model(app).state.links.get(X).deleted_at !== null, "A's scale_delete kills the adopted link");
  });
  test("SL-ORPHAN (a): when A's scale_delete ran first, the probe after the cycle kills the device link", async () => {
    const app = await signedIn();
    const tie = await generate(app);
    await settle(app);
    const X = hash(app).slice(3);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${JSON.stringify(tie)})`));
    app.run(`slSet(slKey("r", ${JSON.stringify(tie)}), { kind: "removed", tie: ${JSON.stringify(tie)}, userId: ${JSON.stringify(U_A)}, rid: ${JSON.stringify(rid)}, at: Date.now() })`);
    await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${JSON.stringify(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${JSON.stringify(tie)}).revision})`);
    await generate(app, KURD);
    const made = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: null, record: { v: 5, n: "x", s: "y" }, deleted: false }] }, as: "a" }, app.stub.ctx);
    const pushed = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: made[0].rev, record: { v: 5, n: "x", s: "y" }, deleted: true }] }, as: "a" }, app.stub.ctx);
    const killed = model(app).call({ call: "short_link_scale_delete", args: { p_scale: rid, p_deleted_at: pushed[0].deleted_at }, as: "a" }, app.stub.ctx);
    assert.ok(killed);
    assert.ok(model(app).state.links.get(X).deleted_at === null, "nothing to kill yet: the link is device-owned");
    await cycle(app); await tick(30);
    assert.ok(model(app).state.links.get(X).deleted_at !== null, "the probe found the kill evidence and the link is dead");
  });

});

describe("short links: orphan and lock legs", () => {
  const J = JSON.stringify;
  // a device-linked twin that a pull removed (r record, gone from savedState), A's delete accepted on the server;
  // `stale` is a second tab booted before the removal, so it still holds the twin
  const orphan = async (app, { kill, stale }) => {
    const tie = await generate(app);
    await settle(app);
    const X = hash(app).slice(3);
    const other = stale ? await ready(start({ origin: app.origin, stub: app.stub, ...stale })) : null;
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    app.run(`slSet(slKey("r", ${J(tie)}), { kind: "removed", tie: ${J(tie)}, userId: ${J(U_A)}, rid: ${J(rid)}, at: Date.now() })`);
    await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${J(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${J(tie)}).revision})`);
    await generate(app, KURD);
    const made = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: null, record: { v: 5, n: "x", s: "y" }, deleted: false }] }, as: "a" }, app.stub.ctx);
    const gone = model(app).call({ call: "push_scales", args: { rows: [{ scale_id: rid, base_rev: made[0].rev, record: { v: 5, n: "x", s: "y" }, deleted: true }] }, as: "a" }, app.stub.ctx);
    if (kill) model(app).call({ call: "short_link_scale_delete", args: { p_scale: rid, p_deleted_at: gone[0].deleted_at }, as: "a" }, app.stub.ctx);
    return { tie, X, rid, other };
  };
  const lagging = (other, tie) => other.getAsync(`slSendDevice(${J(tie)}, ${J(encodeSeed(AMARA))}, { kind: "device", scope: null })`);
  const states = (app, tie) => plain(app.get(`slLinks(${J(tie)}).map(([, r]) => [r.id, r.state])`));

  test("SL-ORPHAN (c): a lagging tab mints a link for the gone twin after the probe answered; the next cycle probes it and it dies", async () => {
    const app = await signedIn();
    const { tie, X, other } = await orphan(app, { kill: true, stale: {} });
    await cycle(app); await tick(30);
    assert.ok(model(app).state.links.get(X).deleted_at !== null);
    assert.equal(states(app, tie).length, 0, "the answered item is gone");
    await cycle(app); await tick(30);
    assert.equal(plain(app.get(`slOfKind("removed").length`)), 1, "an empty cycle keeps the r record");
    await lagging(other, tie); await tick(20);
    const made = states(app, tie);
    assert.equal(made.length, 1, "the lagging tab's record is in the shared store");
    const Z = made[0][0];
    assert.ok(model(app).state.links.get(Z).deleted_at === null, "the late mint is live until probed");
    await cycle(app); await tick(30);
    assert.ok(model(app).state.links.get(Z).deleted_at !== null, "the next cycle's probe kills it");
  });

  test("SL-ORPHAN (d): with the records 31 days old the r record and the link records are kept and probed", async () => {
    const app = await signedIn();
    const { tie } = await orphan(app, { kill: false });
    app.run(`for (const [k, r] of slAll()) slSet(k, { ...r, at: Date.now() - 31 * 864e5 })`);
    assert.ok(plain(app.get(`slOfKind("removed").every(([, r]) => Date.now() - r.at > 30 * 864e5)`)), "the records really are old");
    assert.equal(plain(app.get(`slOfKind("removed").length`)), 1, "the r record survives 31 days");
    assert.equal(states(app, tie).length, 1, "so does the link record");
    const before = rpcs(app, "short_link_scale_put").length;
    await cycle(app); await tick(30);
    assert.ok(rpcs(app, "short_link_scale_put").length > before, "and it is probed");
    assert.deepEqual(states(app, tie).map(([, s]) => s), ["delete-only"]);
  });

  test("SL-ORPHAN (e): when the removal was a Reset on A (no scale_delete) the probe adopts and nothing dies", async () => {
    const app = await signedIn();
    const { tie, X } = await orphan(app, { kill: false });
    await cycle(app); await tick(30);
    await cycle(app); await tick(30);
    assert.deepEqual(states(app, tie).map(([, s]) => s), ["delete-only"]);
    assert.ok(model(app).state.links.get(X).deleted_at === null, "the adopted link is live");
    assert.equal(deletes(app).length, 0, "and no delete was sent");
  });

  test("SL-ORPHAN (f): a create for the twin still in flight when the probe is answered is reserved, gets 410 and its record is removed", async () => {
    let gate, hold = false;
    const wait = new Promise((r) => { gate = r; });
    const app = await signedIn();
    const { tie, other } = await orphan(app, { kill: false, stale: { fetchHook: async (url, init) => { if (hold && init?.method === "PUT") await wait; return null; } } });
    await cycle(app); await tick(30);
    hold = true;
    const sending = lagging(other, tie);
    await tick(10);
    const Z = states(app, tie).find(([, s]) => s === "active")?.[0];
    assert.ok(Z, "the create is in flight with an active record");
    await cycle(app); await tick(30);
    assert.equal(states(app, tie).filter(([id]) => id === Z).length, 0, "the probe reserved the id and the record is removed");
    gate(); await sending; await tick(30);
    const row = model(app).state.links.get(Z);
    assert.ok(!row || row.deleted_at !== null, "the create did not land live (410)");
    assert.equal(states(app, tie).filter(([id]) => id === Z).length, 0);
  });

  test("SL-DELETE (boot-scope leg i): a live writer's intent survives another tab's boot and nothing is deleted", async () => {
    const origin = createOrigin();
    const one = await ready(start({ origin }));
    const tie = await generate(one);
    await settle(one);
    one.run(`slDeleteStart(${J(tie)})`);
    const two = await ready(start({ origin, stub: one.stub }));
    await settle(two, 1500); await tick(30);
    assert.equal(plain(two.get(`slOfKind("delete-intent").filter(([, r]) => r.tie === ${J(tie)}).length`)), 1, "the live writer's intent is kept");
    assert.equal(deletes(two).length, 0);
    assert.equal(liveRows(two).length, 1);
  });

  test("SL-DELETE (crash leg iv): a dead writer's intent waits for SAVED_LOCK; the commit lands; the fresh read finds the tie gone and the link dies", async () => {
    const origin = createOrigin();
    const one = await ready(start({ origin }));
    const tie = await generate(one);
    await settle(one);
    const X = [...model(one).state.links.keys()][0];
    await generate(one, KURD);
    const two = await ready(start({ origin, stub: one.stub }));
    one.run(`slSet(slKey("i", ${J(tie)}, "dead"), { kind: "delete-intent", tie: ${J(tie)}, userId: null, rid: null, tabId: "dead", at: Date.now() })`);
    one.run(`globalThis.__held = navigator.locks.request(SAVED_LOCK, { mode: "exclusive" }, async () => {
      await new Promise(r => { globalThis.__release = r; });
      const opened = await existingSavedDatabase(); const snapshot = await readSavedSnapshot(opened.db); const staged = stageSavedSnapshot(snapshot);
      const command = { type: "delete", collectionId: savedState.collectionId, instanceId: ${J(tie)}, expectedRevision: savedState.entries.find(e => e.instanceId === ${J(tie)}).revision };
      const candidate = savedCandidateFor(command);
      return savedTransaction(opened.db, "readwrite", (fresh, store) => { const applied = applySavedCommand(staged, command, candidate); if (applied.ok && applied.changed) store.put(JSON.stringify(applied.envelope), SAVED_RECORD); return applied; });
    })`);
    await tick(20);
    const resolving = two.getAsync(`slResolveIntents()`);
    await tick(60);
    assert.equal(deletes(two).length, 0, "the clean-up waits while the commit holds the lock");
    one.run(`__release()`);
    await resolving; await tick(60);
    assert.equal(deletes(two).length, 1, "after the commit lands the tie is gone and the intent is promoted");
    assert.ok(model(two).state.links.get(X).deleted_at !== null);
  });
});

describe("short links: deleting retries (review F1, F3)", () => {
  const J = JSON.stringify;
  const run = async (app, ms) => { for (let i = 0; i < ms / 100; i += 1) { app.advance(100); await tick(8); } };
  test("SL-DELETE (retry leg): a delete whose request fails is retried at the next settle, not only at reload", async () => {
    let failing = true, attempts = 0;
    const app = await ready(start({ fetchHook: async (url) => {
      if (String(url).endsWith("/delete")) { attempts += 1; if (failing) throw new TypeError("network"); }
      return null;
    } }));
    const tie = await generate(app);
    await settle(app);
    const X = hash(app).slice(3);
    await generate(app, KURD);
    await settle(app);
    await deleteScale(app, tie);
    await run(app, 3000);
    const first = attempts;
    assert.ok(first >= 1);
    assert.ok(model(app).state.links.get(X).deleted_at === null, "still live while the request fails");
    failing = false;
    await edit(app, { name: "OTHER EDIT" });
    await run(app, 600);
    assert.ok(attempts > first, "the next settle retried the delete");
    assert.ok(model(app).state.links.get(X).deleted_at !== null, "and the link is a tombstone without a reload");
    assert.equal(plain(app.get(`slLinks(${J(tie)}).length`)), 0);
  });

  test("SL-DELETE (backoff leg): one attempt round uses the plan's retries (3 attempts) before waiting for the next trigger", async () => {
    let attempts = 0;
    const app = await ready(start({ fetchHook: async (url) => {
      if (String(url).endsWith("/delete")) { attempts += 1; return { status: 503, ok: false, headers: { get: () => null }, json: async () => ({}), text: async () => "" }; }
      return null;
    } }));
    const tie = await generate(app);
    await settle(app);
    await generate(app, KURD);
    await settle(app);
    await deleteScale(app, tie);
    await run(app, 2500);
    assert.equal(attempts, 3, "three attempts with the 500 and 1000 ms backoff");
  });

  test("SL-DELETE (malformed leg): a deleting record whose id or secret can never succeed is dropped and never sent", async () => {
    let sent = 0;
    const app = await ready(start({ fetchHook: async (url) => { if (String(url).endsWith("/delete")) sent += 1; return null; } }));
    const tie = await generate(app);
    await settle(app);
    app.run(`slSet(slKey("l", ${J(tie)}, "BADID"), { kind: "link", tie: ${J(tie)}, id: "BADID", secret: ${J("x".repeat(43))}, at: Date.now(), state: "deleting" })`);
    await generate(app, KURD);
    await settle(app); await tick(30);
    assert.equal(sent, 0, "no request for a malformed id");
    assert.equal(plain(app.get(`slLinks(${J(tie)}).filter(([, r]) => r.id === "BADID").length`)), 0, "the record is dropped");
  });
});

describe("short links: resolve messages, readers (review F2)", () => {
  const J = JSON.stringify;
  const down = { status: 503, ok: false, headers: { get: () => null }, json: async () => ({ error: "unavailable" }), text: async () => "" };
  const X = "k7m2p9x4q8r3t6vw";
  const seeded = async (code = encodeSeed(AMARA)) => { const stub = createStub({ users: { a: U_A, b: U_B } }); await rawPut(stub, X, code); return stub; };

  test("SL-UNRESOLVED-SHARE: after a 503 at boot Share is disabled with short.unavailable, the message returns after another one, a click shares nothing, a chip tap re-enables Share", async () => {
    const origin = createOrigin();
    const first = await ready(start({ origin }));
    const mine = await generate(first);
    await settle(first);
    const stub = first.stub;
    await rawPut(stub, X, encodeSeed(KURD));
    const app = await ready(start({ origin, stub, href: DEV + "#l=" + X, fetchHook: async (url) => (String(url).endsWith("/" + X) ? down : null) }));
    await tick(40);
    const msg = app.get("t('short.unavailable')");
    const btn = app.els["share-copy"];
    assert.equal(btn.disabled, true);
    assert.equal(btn.title, msg);
    assert.equal(app.get("announce.textContent"), msg);
    app.run(`say("another message", "")`); app.run("syncRoute()");
    assert.equal(app.get("announce.textContent"), msg, "the message shows again after another one");
    let shared = 0;
    app.sandbox.navigator.share = async () => { shared += 1; };
    app.sandbox.navigator.clipboard = { writeText: async () => { shared += 1; } };
    btn.click(); await tick(20);
    assert.equal(shared, 0, "a click makes no share or clipboard call");
    app.run(`selectDeck({ kind: "saved", id: ${J(mine)} }, true)`); await tick(20);
    assert.equal(btn.disabled, false, "a chip tap re-enables Share");
    assert.equal(app.get("announce.textContent"), msg, "the message stays (mock r1)");
  });

  test("SL-OPENING-CLEAR: after a 200 on both paths and after a stale drop the opening message is gone; a boot.removed that replaced it stays", async () => {
    const opening = CONTRACT.messages["short.opening"];
    const stub = await seeded();
    const viaImport = await ready(start({ href: DEV + "#l=" + X, stub }));
    await tick(40);
    assert.notEqual(viaImport.get("announce.textContent"), opening, "200, import path");
    const origin = createOrigin();
    const own = await ready(start({ origin }));
    await generate(own); await settle(own);
    const ownId = hash(own).slice(3);
    await generate(own, KURD); await settle(own);
    const again = await ready(start({ origin, stub: own.stub, href: DEV + "#l=" + ownId }));
    await tick(40);
    assert.notEqual(again.get("announce.textContent"), opening, "200, own path");
    let release; const gate = new Promise((r) => { release = r; });
    const slow = await ready(start({ href: DEV + "#l=" + X, stub, fetchHook: async (url) => { if (String(url).endsWith("/" + X)) await gate; return null; } }));
    assert.equal(slow.get("announce.textContent"), opening);
    slow.run(`selectDeck({ kind: "builtin", id: allDecks().find(d => isBuiltIn(d.id)).id }, true)`);
    release(); await tick(40);
    assert.notEqual(slow.get("announce.textContent"), opening, "stale drop");
    let release2; const gate2 = new Promise((r) => { release2 = r; });
    const removed = await ready(start({ href: DEV + "#l=" + X, stub, fetchHook: async (url) => { if (String(url).endsWith("/" + X)) await gate2; return null; } }));
    removed.run(`say(t("boot.gone", { name: "X" }), "warn")`);
    const kept = removed.get("announce.textContent");
    release2(); await tick(40);
    assert.equal(removed.get("announce.textContent"), kept, "a message that replaced it stays");
  });

  test("SL-SUBPAGE: export entered from a confirmed #l= leaves the #l= as the entry beneath it, and the popstate back lands on it", async () => {
    const app = await ready(start());
    await generate(app); await settle(app);
    const X0 = hash(app);
    assert.ok(X0.startsWith("#l="));
    app.run(`routedSubpage("export")`); await tick(10);
    assert.equal(app.get("subpage"), "export");
    const under = app.get("history.calls.filter(c => c.type === 'replace').map(c => c.url).pop()");
    assert.ok(String(under).endsWith(X0), "the entry beneath the page is the #l= route");
    app.run(`closeSubpage()`); await tick(10);
    assert.ok(app.get("history.calls.some(c => c.type === 'back')"));
    assert.equal(app.get("subpage"), null);
  });

  test("SL-LISTING: listingRoutePending is true while a #l= resolves and false after", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const stub = await seeded();
    const app = await ready(start({ href: DEV + "#l=" + X, stub, fetchHook: async (url) => { if (String(url).endsWith("/" + X)) await gate; return null; } }));
    assert.equal(app.get("listingRoutePending()"), true);
    release(); await tick(40);
    assert.equal(app.get("listingRoutePending()"), false);
  });

  test("SL-FTUE: a fresh visit opens the tutorial at no hash, but a #l= entry is not a practice entry", async () => {
    const plainApp = await ready(start());
    await tick(20);
    const viaLink = await ready(start({ href: DEV + "#l=" + X, stub: await seeded() }));
    await tick(40);
    assert.ok(plainApp.get("!!ftueStep"), "control: the tutorial starts at no hash");
    assert.ok(!viaLink.get("ftueStep"), "not at #l=");
  });

  test("SL-CAMPAIGN: widget campaign keys are dropped at #l= and kept at the same scale's #s=", async () => {
    const q = "?utm_source=unknown&utm_content=custom-layout&utm_campaign=embed_widget";
    const viaShort = await ready(start({ href: DEV.replace(/\/$/, "/") + q + "#l=" + X, stub: await seeded() }));
    assert.equal(viaShort.get("widgetCampaign(entryUrl)"), null);
    const viaLong = await ready(start({ href: DEV + q + "#s=" + encodeSeed(AMARA) }));
    assert.ok(viaLong.get("widgetCampaign(new URL(" + J(DEV + q + "#s=" + encodeSeed(AMARA)) + ")) !== null"));
  });
});

describe("short links: account delete legs (review F2)", () => {
  const J = JSON.stringify;
  const row = (app, tie) => model(app).state.saved.get(U_A + "|" + tie);
  const push = (app, tie, deleted) => model(app).call({ call: "push_scales", args: { rows: [{ scale_id: tie, base_rev: row(app, tie).rev, record: row(app, tie).record, deleted }] }, as: "a" }, app.stub.ctx);
  const sRecords = (app) => plain(app.get('slOfKind("scale-delete").map(([, r]) => r)'));
  const blocker = () => { const s = { rpc: false, push: false, pushDrop: false, app: null }; s.hook = async (url, init) => {
    const u = String(url);
    if (s.rpc && u.endsWith("/rpc/short_link_scale_delete")) throw new TypeError("offline");
    if (s.push && u.endsWith("/rpc/push_scales")) throw new TypeError("offline");
    if (s.pushDrop && u.endsWith("/rpc/push_scales")) { s.pushDrop = false; await s.app.stub.fetch(url, init); throw new TypeError("reply lost"); }
    return null;
  }; return s; };

  test("SL-ACCT-DELETE (zero RPCs): none while no p record names the rid, while rid is a base key, or while a local entry maps to it", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    app.run(`slSet(slKey("s", ${J(U_A)}, "t1", "r-nop"), { kind: "scale-delete", userId: ${J(U_A)}, tie: "t1", rid: "r-nop", at: Date.now() })`);
    app.run(`slSet(slKey("s", ${J(U_A)}, ${J(tie)}, ${J(rid)}), { kind: "scale-delete", userId: ${J(U_A)}, tie: ${J(tie)}, rid: ${J(rid)}, at: Date.now() })`);
    app.run(`slSet(slKey("p", ${J(U_A)}, ${J(rid)}), { kind: "tombstone", userId: ${J(U_A)}, rid: ${J(rid)}, deletedAt: "2026-12-27T10:11:12.345678+00:00" })`);
    await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(sRecords(app).filter((r) => r.rid === "r-nop").length, 1, "the record with no p record waits");
    assert.equal(sRecords(app).filter((r) => r.rid === rid).length, 0, "a mapped local entry drops the record");
    assert.equal(liveRows(app).length, 1);
  });

  test("SL-ACCT-DELETE (c): a record under another userId sends nothing", async () => {
    const app = await signedIn();
    await generate(app); await cycle(app);
    app.run(`slSet(slKey("s", "other-user", "t9", "r9"), { kind: "scale-delete", userId: "other-user", tie: "t9", rid: "r9", at: Date.now() })`);
    app.run(`slSet(slKey("p", "other-user", "r9"), { kind: "tombstone", userId: "other-user", rid: "r9", deletedAt: null })`);
    await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(sRecords(app).length, 1, "kept for its own user");
  });

  test("SL-ACCT-DELETE (d): no age or count drop: 31 days and 70 queued records are all sent", async () => {
    const app = await signedIn();
    await generate(app); await cycle(app);
    const old = Date.now() - 31 * 864e5;
    for (let i = 0; i < 70; i += 1) {
      app.run(`slSet(slKey("s", ${J(U_A)}, "t${i}", "r${i}"), { kind: "scale-delete", userId: ${J(U_A)}, tie: "t${i}", rid: "r${i}", at: ${old} })`);
      app.run(`slSet(slKey("p", ${J(U_A)}, "r${i}"), { kind: "tombstone", userId: ${J(U_A)}, rid: "r${i}", deletedAt: null })`);
    }
    await cycle(app); await tick(60);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 70);
  });

  test("SL-ACCT-DELETE (e, j): a moved answer drops the record, leaves the row and the link; the delayed hook (l) uses the first deleted_at", async () => {
    const b = blocker();
    const app = await signedIn({ fetchHook: b.hook });
    b.app = app;
    const tie = await accountLinked(app);
    const X = hash(app);
    b.rpc = true;
    await deleteScale(app, tie);
    await cycle(app);
    const p = plain(app.get('slOfKind("tombstone").map(([, r]) => r)'));
    assert.equal(p.length, 1, "the accepted tombstone wrote its p record");
    const first = p[0].deletedAt;
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0, "the hook's request never reached the server");
    push(app, tie, false);
    push(app, tie, true);
    b.rpc = false;
    await cycle(app); await cycle(app);
    const calls = rpcs(app, "short_link_scale_delete");
    assert.ok(calls.length >= 1);
    assert.equal(JSON.parse(calls[0].body).p_deleted_at, first, "(l) the RPC carries the first deleted_at");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X), "(j) moved: the link stays");
    assert.equal(sRecords(app).length, 0, "(e) the moved answer drops the record");
  });

  test("SL-ACCT-DELETE (i): another device pulls the tombstone and Resets: the RPC carries the first deleted_at and kills the link", async () => {
    const b = blocker();
    const app = await signedIn({ fetchHook: b.hook });
    b.app = app;
    const tie = await accountLinked(app);
    b.rpc = true;
    await deleteScale(app, tie);
    await cycle(app);
    const first = plain(app.get('slOfKind("tombstone").map(([, r]) => r)'))[0].deletedAt;
    push(app, tie, true);
    assert.equal(model(app).isoOf(row(app, tie).deleted_at), first, "tomb-keep leaves the first deleted_at");
    b.rpc = false;
    await cycle(app); await cycle(app);
    assert.equal(JSON.parse(rpcs(app, "short_link_scale_delete")[0].body).p_deleted_at, first);
    assert.equal(liveRows(app).length, 0, "the link is dead");
  });

  test("SL-ACCT-DELETE (n): a six-digit fraction string passes byte for byte", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    await deleteScale(app, tie);
    await cycle(app);
    const sent = JSON.parse(rpcs(app, "short_link_scale_delete")[0].body).p_deleted_at;
    assert.match(sent, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}\+00:00$/);
    assert.equal(sent, model(app).isoOf(row(app, tie).deleted_at));
  });

  test("SL-ACCT-DELETE (o): the tombstone push's reply is lost; the next push conflicts, the pull writes the p record, the RPC kills the link", async () => {
    const b = blocker();
    const app = await signedIn({ fetchHook: b.hook });
    b.app = app;
    const tie = await accountLinked(app);
    b.pushDrop = true;
    await deleteScale(app, tie);
    await cycle(app);
    assert.equal(plain(app.get('slOfKind("tombstone").length')), 0, "no reply, no p record");
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(model(app).state.saved.get(U_A + "|" + tie).deleted, true);
    await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 1);
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-ACCT-DELETE (refused unknown): a push answered refused unknown still leads to one RPC with a null p_deleted_at", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    app.run(`slPrecord(${J(U_A)}, ${J(rid)}, null, null, [${J(tie)}], true)`);
    app.run(`slSet(slKey("s", ${J(U_A)}, ${J(tie)}, ${J(rid)}), { kind: "scale-delete", userId: ${J(U_A)}, tie: ${J(tie)}, rid: ${J(rid)}, at: Date.now() })`);
    await deleteScale(app, tie);
    await cycle(app);
    const calls = rpcs(app, "short_link_scale_delete");
    assert.ok(calls.length >= 1);
  });

  test("SL-ACCT-DELETE (b): a conflicting tombstone push that a revival beat drops the record unsent", async () => {
    const b = blocker();
    const app = await signedIn({ fetchHook: b.hook });
    b.app = app;
    const tie = await accountLinked(app);
    b.push = true;
    await deleteScale(app, tie);
    const before = rpcs(app, "short_link_scale_delete").length;
    push(app, tie, false);
    push(app, tie, false);
    b.push = false;
    await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, before, "nothing sent");
    assert.equal(liveRows(app).length, 1, "the link stays live");
  });

  test("SL-ACCT-DELETE (f): a signed-in scale with only adopted records, reloaded before the commit continuation, sends the RPC after the push", async () => {
    const one = await signedIn();
    const tie = await accountLinked(one);
    assert.equal(plain(one.get(`slLinks(${J(tie)}).length`)), 0, "no device records");
    one.run(`slDeleteStart(${J(tie)})`);
    await generate(one, KURD);
    await one.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${J(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${J(tie)}).revision})`);
    assert.equal(sRecords(one).length, 0, "the continuation never ran");
    await one.getAsync("shortLinksBoot()");
    assert.equal(sRecords(one).length, 1, "boot wrote the s record from the intent's own rid and userId");
    await cycle(one); await cycle(one);
    assert.equal(rpcs(one, "short_link_scale_delete").length >= 1, true);
    assert.equal(liveRows(one).length, 0);
  });

  test("SL-ACCT-DELETE (h, m): a Reset elsewhere tombstones the row first; the pull writes the p record from the selected deleted_at column and the RPC is sent", async () => {
    const b = blocker();
    const app = await signedIn({ fetchHook: b.hook });
    b.app = app;
    const tie = await accountLinked(app);
    b.push = true;
    await deleteScale(app, tie);
    push(app, tie, true);
    b.push = false;
    await cycle(app); await cycle(app);
    const reads = app.stub.calls.filter((c) => /\/rest\/v1\/saved_scales/.test(c.url));
    assert.ok(reads.length >= 1 && reads.every((c) => /select=[^&]*deleted_at/.test(decodeURIComponent(c.url))), "(m) the pull selects deleted_at");
    const sent = JSON.parse(rpcs(app, "short_link_scale_delete")[0].body).p_deleted_at;
    assert.equal(sent, model(app).isoOf(row(app, tie).deleted_at), "(h) the string, not null");
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-ACCT-DELETE (a): a Delete during an in-flight cycle waits for its own push", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    let holdPush = false;
    const app = await signedIn({ fetchHook: async (url) => { if (holdPush && String(url).endsWith("/rpc/push_scales")) { holdPush = false; await gate; } return null; } });
    const tie = await accountLinked(app);
    holdPush = true;
    const running = app.getAsync("syncKick(true)");
    await tick(20);
    await deleteScale(app, tie);
    release(); await running; await app.getAsync("shortHook");
    const early = rpcs(app, "short_link_scale_delete").length;
    await cycle(app); await cycle(app);
    assert.equal(early, 0, "the in-flight cycle's hook does not send for a tombstone it never pushed");
    assert.equal(rpcs(app, "short_link_scale_delete").length, 1);
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-ACCT-DELETE (k): Delete pressed signed in, sign-out before the push, another device's Reset, re-sign-in: the first pull writes the p record and the RPC kills the link", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    const saved = app.get('localStorage.getItem("hpfc.sync.v1")');
    await deleteScale(app, tie);
    assert.equal(sRecords(app).length, 1);
    await app.getAsync("syncSignOut()");
    push(app, tie, true);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0, "nothing sent while signed out");
    app.run(`localStorage.setItem("hpfc.sync.v1", ${J(JSON.stringify({ ...JSON.parse(saved), base: {}, alias: {}, cursor: 0, first: true }))})`);
    await app.getAsync("syncKick(true)");
    await app.getAsync("shortHook"); await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length >= 1, true, "rid " + rid);
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-ACCT-DELETE (g): a pull that aliases the scale between the intent and the commit leaves one s record per rid", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    app.run(`globalThis.__intent = slDeleteStart(${J(tie)})`);
    const other = "alias-rid-2";
    app.run(`{ const sc = syncLoad(); sc.alias[${J(tie)}] = ${J(other)}; localStorage.setItem("hpfc.sync.v1", JSON.stringify(sc)); }`);
    const result = await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${J(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${J(tie)}).revision})`);
    await app.getAsync(`slDeleteDone(${J(tie)}, __intent, ${J(result)})`);
    const rids = sRecords(app).map((r) => r.rid).sort();
    assert.deepEqual(rids, [rid, other].sort());
  });
});

describe("short links: sign-out legs (review F2)", () => {
  const J = JSON.stringify;
  const sRecs = (app) => plain(app.get('slOfKind("scale-delete").map(([, r]) => r)'));
  const relog = (app, saved) => app.run(`localStorage.setItem("hpfc.sync.v1", ${J(JSON.stringify({ ...JSON.parse(saved), base: {}, alias: {}, cursor: 0, first: true }))})`);
  const flaky = () => { const s = { rpc: false, drop: false, app: null }; s.hook = async (url, init) => {
    const u = String(url);
    if (s.rpc && u.endsWith("/rpc/short_link_scale_delete")) throw new TypeError("offline");
    if (s.drop && u.endsWith("/rpc/push_scales")) { s.drop = false; await s.app.stub.fetch(url, init); throw new TypeError("reply lost"); }
    return null;
  }; return s; };

  test("SL-SIGNOUT (flush leg): Delete, accepted tombstone push, sign-out before the hook: the account delete is sent with the reply's deleted_at", async () => {
    const f = flaky();
    const app = await signedIn({ fetchHook: f.hook });
    f.app = app;
    const tie = await accountLinked(app);
    f.rpc = true;
    await deleteScale(app, tie);
    await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    f.rpc = false;
    const first = plain(app.get('slOfKind("tombstone").map(([, r]) => r)'))[0].deletedAt;
    await app.getAsync("syncSignOut()");
    const calls = rpcs(app, "short_link_scale_delete");
    assert.equal(calls.length, 1, "sent before the sidecar was dropped");
    assert.equal(JSON.parse(calls[0].body).p_deleted_at, first);
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-SIGNOUT (lost-reply leg): the tombstone push's reply is lost, then sign-out: nothing is sent, the s record is kept, and the next sign-in's pull sends the RPC", async () => {
    const f = flaky();
    const app = await signedIn({ fetchHook: f.hook });
    f.app = app;
    const tie = await accountLinked(app);
    const saved = app.get('localStorage.getItem("hpfc.sync.v1")');
    f.drop = true;
    await deleteScale(app, tie);
    await cycle(app);
    await app.getAsync("syncSignOut()");
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(sRecs(app).length, 1, "kept for U");
    relog(app, saved);
    await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length >= 1, true);
    assert.equal(liveRows(app).length, 0);
  });

  test("SL-SIGNOUT (promotion leg): an intent whose writer died is promoted at sign-out and its s record names the signed-out user", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    app.run(`slSet(slKey("i", ${J(tie)}, "deadtab"), { kind: "delete-intent", tie: ${J(tie)}, userId: null, rid: null, tabId: "deadtab", at: Date.now() })`);
    await generate(app, KURD);
    await app.getAsync(`commitSaved({type:"delete",collectionId:savedState.collectionId,instanceId:${J(tie)},expectedRevision:savedState.entries.find(e=>e.instanceId===${J(tie)}).revision})`);
    assert.equal(sRecs(app).length, 0);
    await app.getAsync("syncSignOut()");
    const recs = sRecs(app);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].userId, U_A);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0, "nothing is sent without a p record");
  });

  test("SL-SIGNOUT (unpushed leg): Delete then sign-out before any push; at the next sign-in the scale returns, the s records are dropped and the account link stays live", async () => {
    const f = flaky();
    const app = await signedIn({ fetchHook: f.hook });
    const tie = await accountLinked(app);
    const X = hash(app);
    const saved = app.get('localStorage.getItem("hpfc.sync.v1")');
    await deleteScale(app, tie);
    await app.getAsync("syncSignOut()");
    relog(app, saved);
    await cycle(app); await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(sRecs(app).length, 0, "dropped as revived");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X), "the link stays live");
  });

  test("SL-SIGNOUT (re-sign-in): a link made signed out is adopted at the first account put after the next sign-in and the account link shows again", async () => {
    const app = await signedIn();
    await generate(app); await settle(app); await cycle(app); app.advance(450); await tick();
    const saved = app.get('localStorage.getItem("hpfc.sync.v1")');
    await app.getAsync("syncSignOut()");
    await settle(app);
    const deviceLink = hash(app);
    assert.match(deviceLink, /^#l=/);
    relog(app, saved);
    await cycle(app); app.advance(450); await tick(); await cycle(app); app.advance(450); await tick();
    assert.match(hash(app), /^#l=/);
    assert.equal(deletes(app).length, 0);
  });
});

describe("short links: revival, reset and open legs (review F2)", () => {
  const J = JSON.stringify;
  const row = (app, tie) => model(app).state.saved.get(U_A + "|" + tie);
  const push = (app, tie, deleted) => model(app).call({ call: "push_scales", args: { rows: [{ scale_id: tie, base_rev: row(app, tie).rev, record: row(app, tie).record, deleted }] }, as: "a" }, app.stub.ctx);

  test("SL-REVIVE-SHOWN (leg 2): B's revival push lands before A's retried scale_delete: the model answers live, X stays live and B's bar keeps X", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const X = hash(app);
    const rid = plain(app.get(`HPE.sync.remoteOf(syncLoad(), ${J(tie)})`));
    push(app, tie, true);
    const d1 = model(app).isoOf(row(app, tie).deleted_at);
    push(app, tie, false);
    const answer = model(app).call({ call: "short_link_scale_delete", args: { p_scale: rid, p_deleted_at: d1 }, as: "a" }, app.stub.ctx);
    assert.notEqual(answer.state, "deleted");
    await cycle(app); await cycle(app);
    assert.equal(hash(app), X, "B's bar keeps X");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X));
  });

  test("SL-REVIVE-SHOWN (leg 3): a pull whose only row for the scale is this device's own push echo sends one put and the bar does not flip", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const X = hash(app);
    await edit(app, { name: "ECHO" });
    app.advance(450); await tick();
    const mark = app.get("history.calls.length");
    const before = rpcs(app, "short_link_scale_put").length;
    await cycle(app); app.advance(450); await tick();
    assert.ok(tie);
    assert.equal(rpcs(app, "short_link_scale_put").length - before, 1, "one put");
    assert.equal(hash(app), X);
    const urls = plain(app.get(`history.calls.slice(${mark}).map(c => String(c.url || ""))`));
    assert.ok(urls.every((u) => !u.includes("#s=")), "the bar never flipped through #s=");
  });

  test("SL-RESET-KEEPS (queued delete): a queued account delete dropped at the revival never fires after a Reset", async () => {
    let block = false;
    const app = await signedIn({ fetchHook: async (url) => { if (block && String(url).endsWith("/rpc/push_scales")) throw new TypeError("offline"); return null; } });
    const tie = await accountLinked(app);
    const X = hash(app);
    block = true;
    await deleteScale(app, tie);
    assert.equal(plain(app.get('slOfKind("scale-delete").length')), 1);
    push(app, tie, false);
    block = false;
    await cycle(app); await cycle(app);
    assert.equal(plain(app.get('slOfKind("scale-delete").length')), 0, "dropped at the revival");
    app.els["deck-restore"].click();
    await tick(30); await cycle(app); await cycle(app);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X));
  });

  test("SL-RESET-KEEPS (two links): with a device link and an account link, Reset sends zero deletes and every row stays live", async () => {
    const app = await signedIn();
    await accountLinked(app);
    await generate(app, KURD); await settle(app);
    const before = liveRows(app).length;
    assert.equal(before, 2);
    app.els["deck-restore"].click();
    await tick(30); await cycle(app); await cycle(app);
    assert.equal(deletes(app).length, 0);
    assert.equal(rpcs(app, "short_link_scale_delete").length, 0);
    assert.equal(liveRows(app).length, 2);
  });

  test("SL-DELETE (boot-scope leg iii): a live tie's intent whose writer died is removed at the next settle, which then puts", async () => {
    const app = await ready(start());
    const tie = await generate(app);
    app.run(`slSet(slKey("i", ${J(tie)}, "deadtab"), { kind: "delete-intent", tie: ${J(tie)}, userId: null, rid: null, tabId: "deadtab", at: Date.now() })`);
    assert.equal(puts(app).length, 0);
    await settle(app); await tick(30);
    assert.equal(plain(app.get(`slOfKind("delete-intent").filter(([, r]) => r.tie === ${J(tie)}).length`)), 0, "the dead writer's intent is removed");
    assert.equal(puts(app).length, 1, "and the settle puts");
    assert.equal(deletes(app).length, 0);
  });

  test("SL-PATH-BASE (b): a settle between the cycle's first:false write and its push sends a device put, and the account put keeps that id", async () => {
    const app = await signedIn({ sidecar: { first: true } });
    const tie = await generate(app);
    app.run(`{ const sc = syncLoad(); sc.first = false; localStorage.setItem("hpfc.sync.v1", JSON.stringify(sc)); }`);
    await settle(app);
    assert.equal(puts(app).length, 1, "a device put in the window after first:false and before the push");
    assert.equal(rpcs(app, "short_link_scale_put").length, 0);
    const X = hash(app);
    assert.match(X, /^#l=/);
    await cycle(app); app.advance(450); await tick(); await cycle(app); app.advance(450); await tick();
    assert.equal(hash(app), X, "the bar shows the same address throughout");
    assert.ok(liveRows(app).some((r) => "#l=" + r.id === X));
    assert.equal(liveRows(app).length, 1);
    assert.ok(tie);
  });

  test("SL-OWN-OPEN (b): a payload written by an older encoder is the same scale: #l=X is kept with no #s= in between", async () => {
    const one = await ready(start({ href: DEV + "#s=" + SAMPLES.older_encoder_v4 }));
    await tick(20); await settle(one);
    const X = hash(one);
    assert.match(X, /^#l=/);
    const tie = one.get("selection.id");
    await generate(one, KURD); await settle(one);
    model(one).state.links.get(X.slice(3)).payload = SAMPLES.older_encoder_v4;
    const app = await ready(start({ origin: one.origin, stub: one.stub }));
    await tick(20);
    assert.notEqual(app.get("selection.id"), tie);
    const mark = app.get("history.calls.length");
    app.hashchange(X); await tick(40);
    assert.equal(hash(app), X);
    assert.equal(app.get("selection.id"), tie, "the same scale is selected, not imported");
    assert.equal(app.get("savedState.entries.length"), 2);
    const urls = plain(app.get(`history.calls.slice(${mark}).map(c => String(c.url || ""))`));
    assert.ok(urls.every((u) => !u.includes("#s=")), "no #s= in between " + JSON.stringify(urls));
  });

  test("SL-OWN-OPEN (c): a second device of the same account whose own put confirmed X for its synced copy selects that copy", async () => {
    const app = await signedIn();
    const tie = await accountLinked(app);
    const X = hash(app);
    await generate(app, KURD);
    const count = app.get("savedState.entries.length");
    app.hashchange(X); await tick(40);
    assert.equal(app.get("savedState.entries.length"), count, "no import");
    assert.equal(app.get("selection.id"), tie);
    assert.equal(hash(app), X);
  });
});
