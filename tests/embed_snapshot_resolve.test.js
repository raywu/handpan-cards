const assert = require("node:assert/strict");
const test = require("node:test");
const { boot } = require("../tools/sandbox.js");
const { resolveSnapshot } = require("../tools/embed_snapshot_resolve.js");
const { cases } = require("./fixtures/widget_snapshot_projection_v1.json");
const { entries } = require("./fixtures/share_links_v1/v6.json");

const query = "?source=snapshot";
const historic = entries.find(entry => entry.id === "pygmy-angles-one-moved").link;
const pinnedNotes = "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [C3] [Db3] [Eb3] [Bb3] [Db4] [Ab5]";
const neotoneNotes = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 [E5]";
const fixture = id => structuredClone(cases.find(item => item.id === id).projection);
const failed = code => ({ ok: false, code });
const fragment = (share, projection) =>
  `#s=${share}&p=${Buffer.from(JSON.stringify(projection), "utf8").toString("base64url")}`;

function useApp(app) {
  function json(expression) {
    return JSON.parse(app.get(`JSON.stringify(${expression})`));
  }
  return {
    json,
    decodeShare: wire => json(`HPE.share.decode(${JSON.stringify(wire)})`),
    materialize: seed => json(`buildGenerated(HPE.core.formatSeed(${JSON.stringify(seed.fields)}), ${JSON.stringify(seed.options)})`),
    pan: (deck, chord = null) => app.get(`pan(${JSON.stringify(deck)}, ${JSON.stringify(chord)})`),
  };
}

function checked(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}

function rekeyDeck(deck) {
  const shifted = id => Number(id) + 1000;
  return {
    ...deck,
    // Leave the engine's geometry map on the old IDs. The resolved snapshot
    // must replace it using matched physical identities, never that map.
    fields: Object.fromEntries(Object.entries(deck.fields).map(([id, row]) => [shifted(id), row])),
    chords: deck.chords.map(chord => ({
      ...chord, fields: chord.fields.map(shifted), roots: chord.roots.map(shifted),
    })),
  };
}

function undersideLabels(svg) {
  return [...svg.matchAll(/(<text\b[^>]*>)(U[45])<\/text>/g)].map(([, tag, label]) => ({
    label,
    x: Number(Number(tag.match(/ x="([^"]*)"/)[1]).toFixed(4)),
    y: Number(Number(tag.match(/ y="([^"]*)"/)[1]).toFixed(4)),
  }));
}

test("snapshot resolution restores historical Pygmy labels without storing or selecting a deck", () => {
  const app = boot({ indexedDB: true });
  const callbacks = useApp(app);
  const before = { store: structuredClone(app.store), operations: app.idb.operations, address: app.location.href };
  const output = resolveSnapshot("?source=snapshot&brand=co&lang=zh-Hant",
    fragment(historic, fixture("historic-pygmy-underside")), callbacks);
  const { deck, source, brand, lang } = checked(output);
  const live = checked(callbacks.materialize(checked(callbacks.decodeShare(historic))));
  assert.deepEqual({ source, brand, lang }, { source: "snapshot", brand: "co", lang: "zh-Hant" });
  assert.deepEqual(undersideLabels(callbacks.pan(deck)), [
    { label: "U4", x: 133.68, y: 3.5077 },
    { label: "U5", x: -133.68, y: 3.5077 },
  ]);
  assert.deepEqual(undersideLabels(callbacks.pan(live)), [
    { label: "U5", x: 133.68, y: 3.5077 },
    { label: "U4", x: -133.68, y: 3.5077 },
  ], "the historical fixture would be different if the overlay were bypassed");
  assert.deepEqual(deck.chords, live.chords);
  assert.deepEqual({ store: structuredClone(app.store), operations: app.idb.operations, address: app.location.href }, before);
});

test("snapshot color controls reach playback without replacing the scale's saved colors", () => {
  const callbacks = useApp(boot());
  const raw = fragment(historic, fixture("historic-pygmy-underside"));
  const classic = checked(resolveSnapshot(query, raw, callbacks));
  const styled = checked(resolveSnapshot(query + "&palette=3&notes=pitch", raw, callbacks));
  assert.equal(styled.palette, 3);
  assert.equal(styled.pitchColors, true);
  assert.deepEqual(styled.deck, classic.deck);
});

test("snapshot resolution rekeys fixed Neotone lenses and pinned Cyclops labels with the chord", () => {
  const app = boot();
  const callbacks = useApp(app);
  const neotone = checked(callbacks.json(`(() => {
    const input = ${JSON.stringify(neotoneNotes)};
    const seed = HPE.core.parseSeed(input).value;
    const { map } = HPE.layout.proposeProfile(seed.fields).value;
    return buildGenerated(input, { anchor: "between", profile: { id: "paired", rev: 3, map } });
  })()`));
  const pinned = checked(callbacks.json(`buildGenerated(${JSON.stringify(pinnedNotes)}, {angles:{inner:[180,0]}})`));
  for (const [id, original, key] of [
    ["fixed-neotone-lens", neotone, "place"],
    ["pinned-cyclops", pinned, "innerLabels"],
  ]) {
    const wire = checked(callbacks.json(`shareCode(${JSON.stringify(original)})`));
    const current = checked(callbacks.materialize(checked(callbacks.decodeShare(wire))));
    const shifted = rekeyDeck(current);
    const before = structuredClone(shifted);
    const result = checked(resolveSnapshot(query, fragment(wire, fixture(id)), {
      decodeShare: callbacks.decodeShare,
      materialize: () => ({ ok: true, value: shifted }),
    }));
    const { deck } = result;
    const index = current.chords.findIndex(chord => chord.fields.some(fieldId => Object.hasOwn(current.geom[key], fieldId)));
    assert.ok(index >= 0, "test must light a note with mapped geometry");
    assert.ok(Object.keys(deck.geom[key]).every(fieldId => Number(fieldId) >= 1000));
    assert.notDeepEqual(deck.geom[key], shifted.geom[key], id);
    assert.deepEqual(deck.chords, shifted.chords, id);
    assert.equal(callbacks.pan(deck, deck.chords[index]), callbacks.pan(current, current.chords[index]), id);

    deck.fields["1000"][0] = "C";
    deck.chords[index].roots[0] = 0;
    deck.chords[index].fields[0] = 0;
    deck.colors.root = "#000000";
    deck.geom[key][Object.keys(deck.geom[key])[0]][0] = 42;
    assert.deepEqual(shifted, before, "returned drawing does not change the materializer input");
  }
});

test("snapshot resolution rejects the envelope, projection and stale share before invoking generation", () => {
  const app = boot();
  const callbacks = useApp(app);
  const layout = fixture("historic-pygmy-underside");
  let decodeCalls = 0;
  const noBuild = {
    decodeShare(share) {
      decodeCalls += 1;
      return callbacks.decodeShare(share);
    },
    materialize() { assert.fail("invalid input reached generation"); },
  };

  assert.deepEqual(resolveSnapshot("?source=custom", fragment(historic, layout), noBuild), failed("INVALID_SNAPSHOT_QUERY"));
  assert.deepEqual(resolveSnapshot(query, "#unrelated", noBuild), failed("INVALID_SNAPSHOT_FRAGMENT"));
  const unsupported = fixture("historic-pygmy-underside");
  unsupported[0] = 999;
  assert.deepEqual(resolveSnapshot(query, fragment(historic, unsupported), noBuild), failed("UNSUPPORTED_SNAPSHOT_PROJECTION"));
  assert.equal(decodeCalls, 0);
  assert.deepEqual(resolveSnapshot(query, fragment(historic + "0", layout), noBuild), failed("INVALID_SNAPSHOT_SHARE"));
  assert.deepEqual(resolveSnapshot(query, fragment(historic, layout)), failed("SNAPSHOT_RESOLVER_UNAVAILABLE"));

  const changedSpelling = fixture("historic-pygmy-underside");
  changedSpelling[2].find(note => note[0] === "Ab")[0] = "G#";
  const changedZone = fixture("historic-pygmy-underside");
  changedZone[2].find(note => note[3] === "inner")[3] = "rim";
  const missing = fixture("historic-pygmy-underside");
  missing[2].pop();
  for (const stale of [changedSpelling, changedZone, missing]) {
    assert.deepEqual(resolveSnapshot(query, fragment(historic, stale), noBuild), failed("SNAPSHOT_FIELDS_MISMATCH"));
  }
  assert.equal(decodeCalls, 4);
});

test("snapshot resolution rejects invalid materializer fields, modes and chord references", () => {
  const app = boot();
  const callbacks = useApp(app);
  const layout = fixture("historic-pygmy-underside");
  const envelope = fragment(historic, layout);
  const raw = checked(callbacks.materialize(checked(callbacks.decodeShare(historic))));
  const patches = [
    [deck => { deck.chords = []; }, "UNPLAYABLE_SNAPSHOT_SHARE"],
    [deck => { deck.geom.place = {}; }, "SNAPSHOT_LAYOUT_MISMATCH"],
    [deck => { deck.fields["1"][0] = "E"; }, "SNAPSHOT_FIELDS_MISMATCH"],
    [deck => { deck.fields["1"] = deck.fields["2"]; }, "SNAPSHOT_FIELDS_MISMATCH"],
    [deck => { deck.fields["01"] = deck.fields["1"]; delete deck.fields["1"]; }, "SNAPSHOT_FIELDS_MISMATCH"],
    [deck => { deck.chords[0].roots = []; }, "INVALID_SNAPSHOT_CHORDS"],
    [deck => { deck.chords[0].roots = [9999]; }, "INVALID_SNAPSHOT_CHORDS"],
    [deck => { deck.chords[0].fields = [9999]; }, "INVALID_SNAPSHOT_CHORDS"],
  ];
  for (const [patch, code] of patches) {
    const bad = structuredClone(raw);
    patch(bad);
    assert.deepEqual(resolveSnapshot(query, envelope, {
      decodeShare: callbacks.decodeShare, materialize: () => ({ ok: true, value: bad }),
    }), failed(code));
  }
});

test("snapshot resolution binds all 256 playable fields without merging cross-shell pitches", () => {
  const app = boot();
  const callbacks = useApp(app);
  const { seed, pose } = require("./fixtures/widget_snapshot_envelope_256.json");
  const resolved = checked(callbacks.materialize(checked(callbacks.decodeShare(seed))));
  const byNote = new Map(Object.values(resolved.fields).map(field => [field[3] + ":" + field[2], field]));
  const fields = pose.positions.map(([midi, zone, home, label]) => {
    const [name, octave] = byNote.get(zone + ":" + midi);
    return [name, octave, midi, zone, home, label];
  });
  const { f_ding, f_bnote, f_note, f_num, ...geom } = pose.geom;
  const result = checked(resolveSnapshot(query, fragment(seed, [1, "standard", fields, geom]), callbacks));
  assert.equal(Object.keys(result.deck.fields).length, 256);
  assert.deepEqual(Object.values(result.deck.fields).filter(field => field[2] === 55).map(field => field[3]), ["rim", "bottom"]);
  assert.equal(result.deck.chords.length, 885);
  assert.deepEqual(result.deck.chords, resolved.chords);
});

test("readable legacy fallback exports the exact Standard chord player without changing the saved scale", () => {
  const { exportStandardFallback } = require("../tools/embed_snapshot_export.js");
  const app = boot({ indexedDB: true });
  const callbacks = useApp(app);
  const encodeShare = seed => callbacks.json(`HPE.share.encode(${JSON.stringify(seed)})`);
  const engine = { ...callbacks, encodeShare };
  const before = structuredClone(app.store);
  const saved = callbacks.json(`readSavedRecord({
    v: 5, s: ${JSON.stringify(pinnedNotes)}, o: {
      name: "Legacy profile fallback",
      profile: { id: "paired", rev: 1, map: [
        "r55","r56","r60","r63","r65","r67","r68","r72","r75",
        "i77","i79","b48","b49","b51","b58","b61","b80",null
      ] },
    },
  })`);
  const original = checked(saved);
  assert.equal(original.chords.length, 53);
  assert.equal(original.geom.place, undefined);

  const code = checked(exportStandardFallback(saved, engine));
  const decoded = checked(callbacks.decodeShare(code));
  assert.equal(decoded.options.profile, undefined);
  assert.equal(decoded.options.replaces, undefined);
  const replay = checked(callbacks.materialize(decoded));
  assert.deepEqual(replay.chords, original.chords);
  assert.equal(callbacks.pan(replay), callbacks.pan(original));
  assert.deepEqual(app.store, before);
});

test("fallback export refuses invalid input and mismatched playback", () => {
  const { exportStandardFallback } = require("../tools/embed_snapshot_export.js");
  const app = boot();
  const callbacks = useApp(app);
  const placed = callbacks.json(`(() => {
    const input = ${JSON.stringify(neotoneNotes)};
    const seed = HPE.core.parseSeed(input).value;
    const { map } = HPE.layout.proposeProfile(seed.fields).value;
    return buildGenerated(input, { profile: { id: "paired", rev: 3, map } });
  })()`);
  const standard = callbacks.json(`buildGenerated("(D3) A3 C4 D4 F4 G4 A4 C5")`);
  assert.equal(checked(standard).geom.place, undefined);
  assert.ok(checked(placed).geom.place);
  const unexpectedEncode = { encodeShare: () => assert.fail("uneligible input encoded") };
  for (const read of [standard, placed, failed("PROFILE_MAP_INVALID")]) {
    assert.deepEqual(exportStandardFallback(read, unexpectedEncode), failed("NOT_PLAYABLE_STANDARD_FALLBACK"));
  }

  const candidate = structuredClone(standard);
  candidate.value.options.profile = { id: "paired" };
  const differentSeed = callbacks.json('HPE.core.parseSeed("(D3) A3 Bb3 C4 D4 F4 G4 A4")');
  const engine = {
    ...callbacks,
    encodeShare: () => callbacks.json(`HPE.share.encode(${JSON.stringify(checked(differentSeed))})`),
  };
  assert.deepEqual(exportStandardFallback(candidate, engine), failed("FALLBACK_SNAPSHOT_MISMATCH"));
});
