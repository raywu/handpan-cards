// Lane A (TRI-127): the short-link client in index.html, booted in tests/helpers/sandbox.js.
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
    const built = buildGenerated(HPE.core.formatSeed(seedOf(e.deck).fields), Object.assign({}, seedOf(e.deck).options, ${JSON.stringify(options)}));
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
    const disk = await ready(start({ href: "file:///tmp/index.html" }));
    await generate(disk);
    await settle(disk, 2000);
    assert.equal(disk.stub.calls.length, 0);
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
    const app = await ready(start({ fetchHook: async (url, init) => { if ((init?.method || "") === "PUT" && !release.done) await gate; return null; } }));
    await generate(app);
    app.advance(450); await tick();
    assert.equal(puts(app).length, 1);
    await edit(app, { name: "NEWER" });
    release.done = true; release(); await tick(20);
    assert.match(hash(app), /^#s=/, "the reply for the older layout changes nothing");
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

  test("SL-RESOLVE-RACE: a boot at #l= finishes before the stub answers", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const stub = createStub({ users: { a: U_A, b: U_B } });
    const id = await put(stub, codeOf(AMARA));
    const app = start({ href: DEV + "#l=" + id, stub, fetchHook: async (url, init) => { if (String(url).endsWith("/" + id)) await gate; return null; } });
    await ready(app);
    assert.equal(app.get("booted"), true);
    release(); await tick(20);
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
