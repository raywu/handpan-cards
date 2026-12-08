"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { boot } = require("../tools/sandbox.js");
const { prepareEmbedHandoff } = require("../tools/embed_handoff.js");
const { readSnapshotFragment } = require("../tools/embed_snapshot.js");
const { resolveSnapshot } = require("../tools/embed_snapshot_resolve.js");
const { seed: largestSeed } = require("./fixtures/widget_snapshot_envelope_256.json");
const presets = require("../data/decks.json");
const { current } = require("../data/embed-registry/current.v1.json");

const PREVIEW = "/embed/v1/scale-preview/";
const ORIGIN = "https://handpan-theory.test";
const NOTES = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5";
const PYG = "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [C3] [Db3] [Eb3] [Bb3] [Db4] [Ab5]";
const INSTANCE = "private-saved-instance-fixture";
const COPY_MARKERS = [
  INSTANCE, "private-collection-id", "private-display-ordinal",
  "private-profile-meta", "private-record-owner", "private-deck-metadata",
];

const failure = code => ({ ok: false, code });
const checked = result => {
  assert.equal(result.ok, true, result.code || result.reason);
  return result.value;
};
const saved = (read, extra = {}) => ({
  state: "ready", authorityEpoch: 4, navigationGeneration: 8, lang: "en",
  selection: { kind: "saved", id: INSTANCE },
  saved: { instanceId: INSTANCE, revision: 17, read },
  ...extra,
});
const builtin = (id = "kurd", lang = "en") => ({
  state: "ready", authorityEpoch: 4, navigationGeneration: 8, lang,
  selection: { kind: "builtin", id },
});
const action = (readView, snapshotCallbacks, currentRevisions = current) =>
  prepareEmbedHandoff({ readView, currentRevisions, snapshotCallbacks });
const claim = prepared => checked(checked(prepared).claim());
const parse = href => {
  const url = new URL(href, ORIGIN);
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, PREVIEW);
  assert.equal(url.pathname + url.search + url.hash, href);
  return url;
};

function appAdapter() {
  const app = boot({ indexedDB: true });
  const json = expression => JSON.parse(app.get("JSON.stringify(" + expression + ")"));
  const args = items => items.map(value => JSON.stringify(value)).join(",");
  const result = (text, options = {}) => json("buildGenerated(" + args([text,options]) + ")");
  const render = (deck, chord) => app.get("pan(" + args([deck,chord]) + ")");
  const callbacks = {
    encodeShare(seed) { return json("HPE.share.encode(" + args([seed]) + ")"); },
    decodeShare(wire) { return json("HPE.share.decode(" + args([wire]) + ")"); },
    materialize(seed) {
      return json("buildGenerated(HPE.core.formatSeed(" + args([seed.fields]) + ")," + args([seed.options]) + ")");
    },
  };
  return { app, json, result, render, callbacks };
}

test("private handoff pins every canonical preset revision and keeps the current locale out of storage", () => {
  assert.ok(presets.length > 0, "the authoritative preset inventory is present");
  const future = { id: "future-preset-fixture" };
  const revisions = { ...current, ["builtin." + future.id]: "ab".repeat(32) };
  const languages = ["en", "de", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant"];
  for (const { id } of [...presets, future]) {
    const key = "builtin." + id;
    assert.ok(Object.hasOwn(revisions, key), id + " has a current registry revision");
    for (const lang of languages) {
      const ready = action(() => builtin(id,lang), { encodeShare() { assert.fail("preset encoded as a saved scale"); } }, revisions);
      const link = claim(ready);
      assert.equal(link.source,"registry");
      const url = parse(link.href);
      assert.equal(url.search, "?source=registry" + (lang === "en" ? "" : "&lang=" + lang), id);
      assert.equal(url.hash,"#id=" + key + "&rev=" + revisions[key]);
      assert.deepEqual(ready.value.claim(),failure("EMBED_HANDOFF_STALE"),"an action is consumed exactly once");
    }
  }
});

test("private handoff treats a same-title replacement as saved and exposes only approved snapshot data", () => {
  const api = appAdapter();
  const exact = checked(api.result(NOTES,{ name:"D KURD 10", palette:2 }));
  exact.options.replaces = "kurd";
  exact.options.owner = COPY_MARKERS[3];
  exact.account = COPY_MARKERS[5];
  const view = saved({ok:true,value:exact}, {lang:"zh-Hant", collectionId:COPY_MARKERS[1], slotId:"kurd"});
  view.saved.recordOwner = COPY_MARKERS[4];
  view.saved.displayOrdinal = COPY_MARKERS[2];
  const storageBefore = structuredClone(api.app.store);
  const operationsBefore = structuredClone(api.app.idb.operations);
  let reads = 0;
  let encoded = 0;
  const callbacks = { ...api.callbacks, encodeShare(seed) { encoded++; return api.callbacks.encodeShare(seed); } };
  const link = claim(action(() => { reads++; return view; }, callbacks));
  assert.equal(reads,2,"read the exact selection on activation and at handoff");
  assert.equal(encoded,1,"one explicit handoff owns one snapshot encoding");
  assert.equal(link.source,"snapshot");
  const url = parse(link.href);
  assert.equal(url.search,"?source=snapshot&lang=zh-Hant");
  assert.doesNotMatch(url.search,/instance|collection|style|campaign|utm/i);
  const wire = checked(readSnapshotFragment(url.hash));
  const seed = checked(api.callbacks.decodeShare(wire.share));
  assert.equal(seed.options.name,exact.name);
  assert.equal(Object.hasOwn(seed.options,"replaces"),false);
  for (const marker of COPY_MARKERS) {
    assert.ok(!link.href.includes(marker) && !JSON.stringify(wire).includes(marker) &&
      !JSON.stringify(seed).includes(marker), marker);
  }
  const replay = checked(resolveSnapshot(url.search,url.hash,api.callbacks)).deck;
  assert.equal(api.render(replay,replay.chords[0]),api.render(exact,exact.chords[0]));
  assert.deepEqual(api.app.store, storageBefore);
  assert.deepEqual(api.app.idb.operations, operationsBefore);
});

test("private handoff preserves Unicode, placed Neotone, historical fallback and 256-field saved layouts", () => {
  const api = appAdapter();
  const name = '盤 🪘 + & = # % <card> "quote"';
  const standard = api.result(NOTES,{ name });
  const text = NOTES + " [E5]";
  const mapped = api.json("HPE.layout.proposeProfile(HPE.core.parseSeed(" + JSON.stringify(text) + ").value.fields)");
  const placed = api.result(text,{ profile:{ id:"paired", rev:3, map:checked(mapped).map } });
  const profile = { id:"paired", rev:1, map:[
    "r55","r56","r60","r63","r65","r67","r68","r72","r75","i77","i79","b48","b49","b51","b58","b61","b80",null,
  ] };
  const old = api.json("readSavedRecord(" + JSON.stringify({v:5,s:PYG,o:{profile}}) + ")");
  const large = api.callbacks.materialize(checked(api.callbacks.decodeShare(largestSeed)));

  const cases = [
    ["Unicode",standard,"zh-Hans"],["placed",placed,"ja"],["legacy",old,"de"],["large",large,"en"],
  ];
  assert.equal(checked(standard).name,name);
  assert.equal(Boolean(checked(placed).geom.place),true);
  assert.equal(Boolean(checked(old).geom.place),false);
  assert.equal(Boolean(checked(old).options.profile),true);
  assert.equal(Object.keys(checked(large).fields).length,256);
  for (const [label, read, lang] of cases) {
    const original = checked(read);
    const url = parse(claim(action(() => saved(read,{lang}),api.callbacks)).href);
    const source = checked(resolveSnapshot(url.search,url.hash,api.callbacks));
    assert.equal(source.lang, lang, label);
    assert.equal(source.deck.name, original.name, label);
    assert.equal(api.render(source.deck,source.deck.chords[0]),api.render(original,original.chords[0]),label);
    assert.doesNotMatch(url.search,/name|note|auth/i,label);
    if (label === "Unicode") {
      assert.match(url.hash,/%2B\+%26\+%3D\+%23\+%25/);
      assert.ok(!url.hash.includes("<card>"));
    }
  }
});

test("private handoff does not expose a URL after same-ID revision, authority, locale or active selection changes", () => {
  const api = appAdapter();
  const read = api.result(NOTES);
  for (const [name,change] of [
    ["saved edit",v => {v.saved.revision++;}],
    ["authority",v => {v.authorityEpoch++;}],
    ["navigation",v => {v.navigationGeneration++;}],
    ["locale",v => {v.lang = "de";}],
    ["selection",v => {v.selection = {kind:"builtin",id:"kurd"};}],
    ["draft",v => {v.state = "draft";}],
    ["protected",v => {v.state = "protected";}],
    ["opaque",v => {v.saved.read = {ok:false};}],
  ]) {
    const view = saved(read);
    const prepared = checked(action(() => view,api.callbacks));
    assert.deepEqual(Object.keys(prepared),["claim"],name);
    change(view);
    assert.deepEqual(prepared.claim(),failure("EMBED_HANDOFF_STALE"),name);
    assert.deepEqual(prepared.claim(),failure("EMBED_HANDOFF_STALE"),name + " stays spent");
  }
  const revisions = { ...current };
  const prepared = checked(action(() => builtin(),api.callbacks,revisions));
  revisions["builtin.kurd"] = "0".repeat(64);
  assert.deepEqual(prepared.claim(),failure("EMBED_HANDOFF_STALE"));
});

test("private handoff refuses starting, draft, opaque, mismatched, unsupported and malformed inputs", () => {
  const fail = (view, code, revisions) => {
    const result = action(() => view, { encodeShare() { assert.fail("invalid input reached serialization"); } }, revisions);
    assert.deepEqual(result, failure(code));
  };
  fail({state:"starting"},"EMBED_SELECTION_BUSY");
  fail({state:"draft"},"EMBED_SELECTION_DRAFT");
  fail({state:"protected"},"EMBED_SELECTION_UNAVAILABLE");
  fail(undefined,"EMBED_SELECTION_UNAVAILABLE");
  fail({...builtin(), authorityEpoch:-1},"EMBED_SELECTION_UNAVAILABLE");
  fail({...builtin(), navigationGeneration:"2"},"EMBED_SELECTION_UNAVAILABLE");
  fail(saved({ok:false}),"EMBED_SELECTION_UNAVAILABLE");
  fail(saved({ok:true,value:null}),"EMBED_SELECTION_UNAVAILABLE");
  fail(saved(null, {saved:{instanceId:"not-current",revision:1,read:{ok:true,value:{}}}}),"EMBED_SELECTION_UNAVAILABLE");
  for (const locale of ["", "zh-hant", "en&brand=co", "en#evil", "%65n", "en\n"]) {
    fail(builtin("kurd",locale),"EMBED_LANGUAGE_INVALID");
  }
  for (const id of ["", "toString", "__proto__", "kurd\n", "kurd&rev=forged", "kurd%2Fpath", "../preview"]) {
    fail(builtin(id),id ? "EMBED_PRESET_UNAVAILABLE" : "EMBED_SELECTION_UNAVAILABLE");
  }
  const id = "builtin.kurd";
  fail(builtin(),"EMBED_PRESET_UNAVAILABLE",Object.create({[id]:current[id]}));
  fail(builtin(),"EMBED_PRESET_UNAVAILABLE",{[id]:current[id].toUpperCase()});
  fail(builtin(),"EMBED_PRESET_UNAVAILABLE",{[id]:current[id].slice(1)+"\n"});
  const api=appAdapter();
  const unplayable = api.result("(D3) C4 E4");
  fail(saved(unplayable),"EMBED_SELECTION_UNAVAILABLE");
  const notPortable = structuredClone(checked(api.result(NOTES)));
  notPortable.geom.ext = 10;
  assert.equal(action(() => saved({ok:true,value:notPortable}),api.callbacks).ok,false);
});

test("private handoff runs without browser state and refuses changed snapshot wire framing", () => {
  const modules = [
    "embed_snapshot", "embed_snapshot_projection", "embed_snapshot_resolve",
    "embed_snapshot_export", "embed_snapshot_serialize", "embed_handoff",
  ];
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder, TextDecoder, btoa, atob });
  for (const module of modules) {
    const file = path.join(__dirname,"..","tools",module + ".js");
    vm.runInContext(fs.readFileSync(file,"utf8"),context,{filename:file});
  }
  assert.equal(vm.runInContext("[typeof document, typeof location, typeof localStorage, typeof fetch].join(',')",context),
    "undefined,undefined,undefined,undefined");

  const api = appAdapter();
  const view = saved(api.result(NOTES), {lang:"de"});
  const input = {readView:() => view,snapshotCallbacks:api.callbacks};
  const run = () => context.HPEEmbedHandoff.prepareEmbedHandoff(input);
  const actual = claim(run());
  const official = claim(action(() => view,api.callbacks));
  assert.equal(actual.href,official.href);
  const valid = parse(actual.href);

  for (const [search,hash] of [
    [valid.search + "&brand=co",valid.hash],
    ["?source=snapshot&lang=ja",valid.hash],
    [valid.search,valid.hash + "&id=builtin.kurd"],
    [valid.search,"#id=builtin.kurd&rev=" + current["builtin.kurd"]],
    [valid.search,valid.hash + "\\n"],
  ]) {
    context.HPEEmbedSnapshotSerialize.serializeSnapshot = () => ({ok:true,value:{search,hash}});
    assert.equal(run().code,"EMBED_HANDOFF_INVALID");
  }
});
