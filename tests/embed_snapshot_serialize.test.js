const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { boot } = require("../tools/sandbox.js");
const { readSnapshotFragment } = require("../tools/embed_snapshot.js");
const { projectSnapshotDeck } = require("../tools/embed_snapshot_projection.js");
const { resolveSnapshot } = require("../tools/embed_snapshot_resolve.js");
const { serializeSnapshot } = require("../tools/embed_snapshot_serialize.js");
const { cases } = require("./fixtures/widget_snapshot_projection_v1.json");
const { entries } = require("./fixtures/share_links_v1/v6.json");

const oldWire = entries.find(entry => entry.id === "pygmy-angles-one-moved").link;
const oldDrawing = cases.find(item => item.id === "historic-pygmy-underside").projection;
const standardNotes = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4";
const pinnedNotes = "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [C3] [Db3] [Eb3] [Bb3] [Db4] [Ab5]";
const neotoneNotes = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 [E5]";
const failed = code => ({ ok: false, code });
const readDeck = deck => ({ ok: true, value: deck });
const pack = (share, drawing) =>
  "#s=" + share + "&p=" + Buffer.from(JSON.stringify(drawing), "utf8").toString("base64url");

function checked(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}

function adapter(app) {
  const json = expression => JSON.parse(app.get(`JSON.stringify(${expression})`));
  return {
    json,
    encodeShare: seed => json(`HPE.share.encode(${JSON.stringify(seed)})`),
    decodeShare: wire => json(`HPE.share.decode(${JSON.stringify(wire)})`),
    materialize: seed => json(`buildGenerated(HPE.core.formatSeed(${JSON.stringify(seed.fields)}),${JSON.stringify(seed.options)})`),
    draw: (deck, chord = null) => app.get(`pan(${JSON.stringify(deck)}, ${JSON.stringify(chord)})`),
  };
}

function roundTrip(deck, options, api) {
  const wire = checked(serializeSnapshot(readDeck(deck), options, api));
  const { deck: replay } = checked(resolveSnapshot(wire.search, wire.hash, api));
  assert.deepEqual(projectSnapshotDeck(replay), projectSnapshotDeck(deck));
  assert.equal(replay.name, deck.name);
  assert.deepEqual(replay.chords, deck.chords);
  return { wire, replay };
}

test("snapshot serializer replays archived Standard geometry and an omitted viewBox extent", () => {
  const api = adapter(boot());
  const archive = checked(resolveSnapshot("?source=snapshot", pack(oldWire, oldDrawing), api)).deck;
  const current = checked(api.materialize(checked(api.decodeShare(oldWire))));
  assert.notEqual(api.draw(archive), api.draw(current), "precondition: a native share by itself moves the historical labels");
  const historical = { ...current, fields: archive.fields, geom: archive.geom };
  const { wire, replay } = roundTrip(historical, {}, api);
  assert.equal(wire.search, "?source=snapshot");
  assert.equal(api.draw(replay), api.draw(archive));

  const noExtent = checked(api.json(`buildGenerated(${JSON.stringify(standardNotes)})`));
  delete noExtent.geom.ext;
  const replayWithFallback = roundTrip(noExtent, { brand: "credit", lang: "en" }, api).replay;
  assert.equal(Object.hasOwn(replayWithFallback.geom, "ext"), false);
  assert.equal(api.draw(replayWithFallback), api.draw(noExtent));
});

test("practice requires the native share to reopen the exact published layout", () => {
  const api = adapter(boot());
  const current = checked(api.json(`buildGenerated(${JSON.stringify(standardNotes)})`));
  const { wire } = roundTrip(current, {}, api);
  const hash = checked(readSnapshotFragment(wire.hash)).share;
  const accepted = checked(resolveSnapshot("?source=snapshot&brand=none&practice=1", wire.hash, api));
  assert.equal(accepted.practice, true);
  assert.equal(accepted.practicePath, "/#s=" + hash);

  const stale = checked(resolveSnapshot("?source=snapshot&brand=none&practice=1", pack(oldWire, oldDrawing), api));
  assert.equal(stale.practicePath, undefined);
  assert.deepEqual(resolveSnapshot("?source=snapshot&brand=credit&practice=1", wire.hash, api), failed("INVALID_SNAPSHOT_QUERY"));
});

test("snapshot serializer preserves placed Neotone lenses and pinned Cyclops label maps", () => {
  const api = adapter(boot());
  const fixed = checked(api.json(`(() => {
    const text = ${JSON.stringify(neotoneNotes)};
    const { fields } = HPE.core.parseSeed(text).value;
    const { map } = HPE.layout.proposeProfile(fields).value;
    return buildGenerated(text, { anchor: "between", profile: { id:"paired", rev:3, map } });
  })()`));
  const pinned = checked(api.json(`buildGenerated(${JSON.stringify(pinnedNotes)}, {angles:{inner:[180,0]}})`));
  for (const [source, key] of [[fixed, "place"], [pinned, "innerLabels"]]) {
    const { wire, replay } = roundTrip(source, { brand: "co", lang: "zh-Hant" }, api);
    assert.equal(wire.search, "?source=snapshot&brand=co&lang=zh-Hant");
    assert.deepEqual(replay.geom[key], source.geom[key]);
    const index = source.chords.findIndex(chord => chord.fields.some(id => Object.hasOwn(source.geom[key], id)));
    assert.ok(index >= 0, key);
    assert.equal(api.draw(replay, replay.chords[index]), api.draw(source, source.chords[index]));
  }
});

test("snapshot serializer uses the checked Standard adapter for a readable historical fallback", () => {
  const app = boot({ indexedDB: true });
  const api = adapter(app);
  const profile = { id:"paired", rev:1, map:[
    "r55","r56","r60","r63","r65","r67","r68","r72","r75","i77","i79","b48","b49","b51","b58","b61","b80",null,
  ] };
  const record = { v:5, s:pinnedNotes, o:{ profile } };
  const saved = api.json(`readSavedRecord(${JSON.stringify(record)})`);
  const source = checked(saved);
  assert.equal(source.chords.length, 53);
  assert.equal(Object.hasOwn(source.geom, "place"), false);
  const native = checked(api.encodeShare({ fields: source.fields, options: source.options }));
  assert.equal(api.materialize(checked(api.decodeShare(native))).ok, false);

  const before = { saved: structuredClone(saved), store: structuredClone(app.store), ops: app.idb.operations };
  const wire = checked(serializeSnapshot(saved, { brand: "none" }, api));
  const { share } = checked(readSnapshotFragment(wire.hash));
  assert.equal(share.startsWith("6/"), true);
  const replay = checked(resolveSnapshot(wire.search, wire.hash, api)).deck;
  assert.equal(api.draw(replay, replay.chords[0]), api.draw(source, source.chords[0]));
  assert.deepEqual({ saved, store: app.store, ops: app.idb.operations }, before);
});

test("snapshot serializer preserves exact Unicode share bytes and excludes private options", () => {
  const api = adapter(boot());
  const name = "盤 🪘 + & = # %";
  const deck = checked(api.json(`buildGenerated(${JSON.stringify(standardNotes)}, ${JSON.stringify({ name })})`));
  deck.options.replaces = "kurd";
  deck.options.accountId = "private-repo-option";
  deck.accountId = "private-record";
  deck.geom.solverDiagnostic = "private-diagnostic";
  let encodedSeed;
  const callbacks = { ...api, encodeShare(seed) { encodedSeed = seed; return api.encodeShare(seed); } };

  // Run standalone with only the Web APIs provided to these widget scripts.
  const browser = vm.createContext({ TextEncoder, TextDecoder, atob, btoa, URLSearchParams });
  for (const name of ["embed_snapshot", "embed_snapshot_projection", "embed_snapshot_export", "embed_snapshot_resolve", "embed_snapshot_serialize"]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "tools", name + ".js"), "utf8");
    vm.runInContext(source, browser);
  }
  assert.equal(vm.runInContext("typeof Buffer", browser), "undefined");
  const wire = checked(browser.HPEEmbedSnapshotSerialize.serializeSnapshot(readDeck(deck), {}, callbacks));
  const { share, projection } = checked(readSnapshotFragment(wire.hash));
  const native = checked(api.encodeShare(encodedSeed));
  assert.equal(share, native);
  assert.ok(wire.hash.startsWith("#s=" + native + "&p="));
  assert.match(share, /%2B\+%26\+%3D\+%23\+%25/);
  assert.equal(checked(resolveSnapshot(wire.search, wire.hash, api)).deck.name, name);
  assert.equal(Object.hasOwn(encodedSeed.options, "replaces"), false);
  assert.equal(Object.hasOwn(encodedSeed.options, "accountId"), false);
  assert.doesNotMatch(JSON.stringify(projection), /private-/);
  assert.deepEqual(checked(serializeSnapshot(readDeck(deck), {}, api)), { search: wire.search, hash: wire.hash });
});

test("snapshot serializer compares ordered chord identities independently of transient playback IDs", () => {
  const api = adapter(boot());
  const source = checked(api.json(`buildGenerated(${JSON.stringify(standardNotes)})`));
  const ordinary = checked(serializeSnapshot(readDeck(source), {}, api));
  const shifted = {
    ...api,
    materialize(seed) {
      const built = checked(api.materialize(seed));
      const address = id => Number(id) + 1000;
      return readDeck({
        ...built,
        fields: Object.fromEntries(Object.entries(built.fields).map(([id, row]) => [address(id), row])),
        chords: built.chords.map(chord => ({
          ...chord, fields: chord.fields.map(address), roots: chord.roots.map(address),
        })),
      });
    },
  };
  assert.deepEqual(checked(serializeSnapshot(readDeck(source), {}, shifted)), ordinary);

  const changes = [
    deck => { deck.name = "different"; },
    deck => { deck.colors.root = "#112233"; },
    deck => { deck.degrees[0] = "unexpected"; },
    deck => { deck.chords[0].fields.reverse(); },
    deck => { deck.chords[0].roots[0] = deck.chords[0].roots[0] === 1 ? 2 : 1; },
    deck => { deck.chords.reverse(); },
  ];
  assert.ok(source.chords[0].fields.length > 1);
  assert.ok(source.chords.length > 1);
  for (const change of changes) {
    const wrong = { ...api, materialize(seed) {
      const deck = checked(api.materialize(seed));
      change(deck);
      return readDeck(deck);
    } };
    assert.deepEqual(serializeSnapshot(readDeck(source), {}, wrong), failed("SNAPSHOT_REPLAY_MISMATCH"));
  }
});

test("snapshot serializer refuses unsafe source, query, references and encodings", () => {
  const api = adapter(boot());
  const source = checked(api.json(`buildGenerated(${JSON.stringify(standardNotes)})`));
  assert.deepEqual(serializeSnapshot({ ok: false, code: "NOT_FOUND" }, {}, api), failed("INVALID_SNAPSHOT_SOURCE"));
  for (const controls of [
    { source: "snapshot" }, { source: "catalog" }, { brand: "co&lang=de" }, { practice: "1" }, { lang: "zh-hant" },
  ]) {
    assert.deepEqual(serializeSnapshot(readDeck(source), controls, api), failed("INVALID_SNAPSHOT_QUERY"));
  }
  assert.deepEqual(serializeSnapshot(readDeck(source), {}, { ...api, encodeShare: () => failed("NOTE_BAD") }), failed("SNAPSHOT_ENCODE_FAILED"));
  assert.deepEqual(serializeSnapshot(readDeck(source), {}, { ...api, encodeShare: () => readDeck("6/raw&x=leak") }), failed("INVALID_SNAPSHOT_FRAGMENT"));
  assert.deepEqual(serializeSnapshot(readDeck(source), {}, { ...api, encodeShare: () => readDeck("x".repeat(4097)) }), failed("SNAPSHOT_SHARE_TOO_LONG"));

  const unknownRoot = structuredClone(source);
  unknownRoot.chords[0].roots = [9999];
  assert.deepEqual(serializeSnapshot(readDeck(unknownRoot), {}, api), failed("INVALID_SNAPSHOT_SOURCE"));
  const duplicate = structuredClone(source);
  duplicate.fields["300"] = duplicate.fields["1"];
  assert.deepEqual(serializeSnapshot(readDeck(duplicate), {}, api), failed("INVALID_SNAPSHOT_FIELDS"));
  const invalid = structuredClone(source);
  invalid.geom.innerLabels = { "999": [0, 0] };
  assert.deepEqual(serializeSnapshot(readDeck(invalid), {}, api), failed("INVALID_SNAPSHOT_GEOMETRY"));
});

test("snapshot serializer preserves 256 cross-shell fields and checks decoded projection bytes", () => {
  const api = adapter(boot());
  const { seed } = require("./fixtures/widget_snapshot_envelope_256.json");
  const source = checked(api.materialize(checked(api.decodeShare(seed))));
  const { wire, replay } = roundTrip(source, {}, api);
  assert.equal(Object.keys(replay.fields).length, 256);
  assert.equal(replay.chords.length, 885);
  assert.ok(wire.hash.length > 9000);

  const dense = structuredClone(source);
  dense.geom.inner = 0.38;
  dense.geom.innerLabels = {};
  for (const [id, row] of Object.entries(dense.fields)) {
    if (row[3] === "rim" && id !== "1") {
      row[3] = "inner";
      dense.geom.innerLabels[id] = [0.17587198764102476, -0.16587198764102476];
    }
    if (row[3] !== "ding") row[4] = 0.11698764187663241;
  }
  const draft = checked(projectSnapshotDeck(dense));
  assert.ok(Buffer.byteLength(JSON.stringify(draft)) > 16 * 1024, "shape-valid but too large to transport");
  assert.deepEqual(serializeSnapshot(readDeck(dense), {}, {
    ...api, encodeShare() { assert.fail("over-cap projection reached the share encoder"); },
  }), failed("SNAPSHOT_PROJECTION_TOO_LONG"));
});
