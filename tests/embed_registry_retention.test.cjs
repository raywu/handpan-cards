"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const { collectSources, planArchive, readArchive, readCurrent, resolveRegistry, revisionOf } = require("../tools/embed_registry.cjs");
const original = require("../data/embed-registry/archive.v1.json");
const current = require("../data/embed-registry/current.v1.json");
const { historic, largeShare } = require("./fixtures/embed_registry_retention_v1.json");

const root = path.resolve(__dirname, "..");
const query = (id, revision = current.current[id]) => ({ kind: "registry", id, revision });
const exactArchives = () => structuredClone(original);

function currentSources(catalog = original, index = current) {
  const archive = readArchive(catalog);
  readCurrent(index, archive);
  return new Map(Object.entries(index.current).map(([id, revision]) => {
    const playback = resolveRegistry(archive, query(id, revision));
    assert.equal(playback.ok, true, id);
    return [id, { id, revision, body: playback.value }];
  }));
}

const activeSources = currentSources();
const publishedRecord = id => activeSources.get(id);

test("Full Practice registry retains all 49 ordered cards beside the unchanged v1 starter", () => {
  const id = "builtin.kurd";
  const starter = publishedRecord(id);
  const deck = require("../data/decks.json").find(deck => deck.id === "kurd");
  const picks = starter.body.cards.map(card => card.n);
  const sources = { builtins: [{ deck, picks }], guides: [] };
  const full = collectSources(sources, 2);
  const record = full.get(id);
  assert.equal(record.body.cards.length, 49, "Full Practice must keep every D Kurd 10 card");
  assert.equal(record.body.schema, 2);
  assert.deepEqual(record.body.cards.map(card => card.n), Array.from({ length: 49 }, (_, i) => i + 1));
  assert.deepEqual(picks.map(n => record.body.cards[n - 1]), starter.body.cards);

  const { archive, current: index } = planArchive(null, null, full, 2);
  const registered = readArchive(archive, 2);
  readCurrent(index, registered, 2);
  assert.deepEqual(resolveRegistry(registered, query(id, record.revision)), { ok: true, value: record.body });
  assert.throws(() => readArchive(archive), /invalid or empty registry archive/);
  assert.throws(() => readArchive(original, 2), /invalid or empty registry archive/);
  assert.deepEqual(collectSources(sources).get(id), starter);
  assert.deepEqual(resolveRegistry(readArchive(original), query(id)), { ok: true, value: starter.body });

  const reordered = withBody(record, body => { [body.cards[0], body.cards[1]] = [body.cards[1], body.cards[0]]; });
  assert.throws(() => readArchive({ schema: 2, records: [reordered] }, 2), /invalid card/);
});

test("Full Practice registry generation checks the full guide inventory without changing v1 bytes", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "embed-full-registry-"));
  const legacyNames = ["archive.v1.json", "current.v1.json"];
  const input = name => path.join(root, "data", "embed-registry", name);
  const output = name => path.join(directory, name);
  try {
    for (const name of legacyNames) fs.copyFileSync(input(name), output(name));
    function generate(...flags) {
      const result = spawnSync("python3", ["tools/gen_embed_registry.py", "--schema", "2",
        "--output", directory, ...flags], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }
    generate("--adopt");
    const archive = JSON.parse(fs.readFileSync(output("archive.v2.json"), "utf8"));
    const index = JSON.parse(fs.readFileSync(output("current.v2.json"), "utf8"));
    const records = readArchive(archive, 2);
    readCurrent(index, records, 2);
    assert.deepEqual(Object.keys(index.current), Object.keys(current.current));
    const largest = resolveRegistry(records, query("guide.e-amara-20", index.current["guide.e-amara-20"]));
    assert.equal(largest.value.cards.length, 77);
    for (const old of activeSources.values()) {
      const full = resolveRegistry(records, query(old.id, index.current[old.id]));
      assert.equal(full.ok, true, old.id);
      assert.deepEqual(old.body.cards.map(card => full.value.cards[card.n - 1]), old.body.cards, old.id);
    }
    for (const name of legacyNames) assert.deepEqual(fs.readFileSync(output(name)), fs.readFileSync(input(name)));
    generate("--adopt", "--check");

    function packageRegistry(schema) {
      return spawnSync("python3", ["-c", [
        "from pathlib import Path", "import sys", "sys.path.insert(0, 'tools')",
        "from gen_embed_snapshot_player import package_registry",
        "print(package_registry(Path(sys.argv[1]), int(sys.argv[2])))",
      ].join("\n"), output("archive.v2.json"), String(schema)], { cwd: root, encoding: "utf8" });
    }
    const packed = packageRegistry(2);
    assert.equal(packed.status, 0, packed.stderr);
    const payload = packed.stdout.match(/^<script type="application\/json" id="registry-data">([^]*?)<\/script>\s*$/);
    assert.ok(payload, "full records must use the existing inert registry wrapper");
    assert.deepEqual(JSON.parse(payload[1]), archive);
    const refused = packageRegistry(1);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /invalid or empty registry archive/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("Full Practice registry reaches the existing generated player's resolver", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "embed-full-player-"));
  try {
    const deck = require("../data/decks.json").find(deck => deck.id === "kurd");
    const id = "builtin.kurd";
    const sources = collectSources({ builtins: [{ deck, picks: [1] }], guides: [] }, 2);
    const { archive } = planArchive(null, null, sources, 2);
    const filename = path.join(directory, "archive.v2.json");
    fs.writeFileSync(filename, JSON.stringify(archive));
    const generated = spawnSync("python3", ["-c", [
      "from pathlib import Path", "import sys", "sys.path.insert(0, 'tools')",
      "from gen_embed_snapshot_player import generate",
      "print(generate(Path(sys.argv[1]), authoring_credit=True, registry_schema=2))",
    ].join("\n"), filename], { cwd: root, encoding: "utf8", maxBuffer: 2 ** 21 });
    assert.equal(generated.status, 0, generated.stderr);
    const html = generated.stdout;
    const data = html.match(/<script type="application\/json" id="registry-data">([^]*?)<\/script>/)[1];
    const runtime = [...html.matchAll(/<script>([^]*?)<\/script>/g)]
      .find(match => match[1].includes("root.HPEEmbedRegistryRuntime = api"))[1];
    const { runInNewContext } = require("node:vm");
    const globals = { TextDecoder, TextEncoder, URL, URLSearchParams, atob, btoa };
    runInNewContext(runtime, globals);
    const lookup = globals.HPEEmbedRegistryRuntime.createResolver(() => data);
    const revision = sources.get(id).revision;
    const result = lookup("?source=registry&placement=above", `#id=${id}&rev=${revision}`);
    assert.equal(result.ok, true, result.code);
    assert.equal(result.value.picks.length, 49);
    assert.equal(result.value.deck.chords.length, 49);
    assert.equal(result.value.deck.chords[48], result.value.picks[48].chord);
    assert.equal(result.value.deck.chords[48].main, deck.chords[48].main);
    assert.equal(lookup("?source=registry", `#id=${id}&rev=${current.current[id]}`).code, "UNKNOWN_REGISTRY_REVISION");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function withBody(record, change) {
  const body = structuredClone(record.body);
  change(body);
  return { id: record.id, revision: revisionOf(body), body };
}

test("archive covers every authoritative built-in and generated guide without serializing saved state", () => {
  const builtins = require("../data/decks.json");
  const primary = require("../tools/scale_pages.json");
  const expected = [
    ...builtins.map(row => "builtin." + row.id),
    ...primary.map(row => "guide." + row.slug),
    "guide.neotone", "guide.f-sharp-serenity-neotone",
  ].sort();
  for (const id of expected) assert.ok(activeSources.has(id), id);
  for (const record of activeSources.values()) {
    assert.ok(original.records.some(row => row.id === record.id && row.revision === record.revision), record.id);
  }
  assert.equal(publishedRecord("guide.d-kurd-9").body.colors.root, "#2563B0");
  assert.equal(publishedRecord("guide.neotone").body.drawing[1], "neotone");
  assert.equal(publishedRecord("guide.f-sharp-serenity-neotone").body.drawing[1], "neotone");
  const d = structuredClone(builtins.find(deck => deck.id === "kurd"));
  d.options = { replaces: "owner-private" };
  d.savedId = "owner-private";
  const picks = publishedRecord("builtin.kurd").body.cards.map(card => card.n);
  const publicDecks = collectSources({ builtins: [{ deck: d, picks }], guides: [],
    saved: [{ title: "owner-private" }] });
  assert.deepEqual(publicDecks.get("builtin.kurd"), publishedRecord("builtin.kurd"));
  assert.doesNotMatch(JSON.stringify([...publicDecks]), /owner-private/);
});

test("forward and rollback keep old and newly published exact records while switching current", () => {
  const prior = exactArchives();
  const id = "builtin.pygmy";
  const switched = withBody(publishedRecord(id), body => {
    body.drawing[2].reverse();
  });
  const updatedSources = new Map(activeSources);
  updatedSources.set(id, switched);
  const added = { ...publishedRecord("guide.d-kurd-9"), id: "guide.future-fixture" };
  updatedSources.set(added.id, added);
  const forward = planArchive(prior, prior, updatedSources);
  assert.equal(forward.archive.records.length, prior.records.length + 2);
  assert.notEqual(switched.revision, current.current[id]);
  assert.equal(forward.current.current[id], switched.revision);
  assert.equal(forward.current.current[added.id], added.revision);

  const rollback = planArchive(forward.archive, forward.archive, activeSources);
  assert.deepEqual(rollback.archive, forward.archive);
  assert.deepEqual(rollback.current, current);
  readCurrent(rollback.current, readArchive(rollback.archive));
  for (const record of [publishedRecord(id), switched, added]) {
    const installed = query(record.id, record.revision);
    for (const artifact of [forward.archive, rollback.archive]) {
      assert.deepEqual(resolveRegistry(readArchive(artifact), installed), { ok: true, value: record.body });
    }
  }
  assert.equal(rollback.current.current[added.id], undefined);
  assert.throws(() => planArchive(forward.archive, prior, activeSources), /previously published revision missing or changed/);
});

test("current source lookup ignores retired IDs and selects the pinned revision among retained records", () => {
  const exact = publishedRecord("builtin.kurd");
  const previous = withBody(exact, body => { body.label = "Earlier archive fixture"; });
  const later = withBody(exact, body => { body.label = "Later archive fixture"; });
  const retired = { ...previous, id: "guide.registry-retention-retired-fixture" };
  const expanded = exactArchives();
  expanded.records = [previous, ...expanded.records, later, retired];
  const retained = readArchive(expanded);
  for (const record of [previous, exact, later, retired]) {
    assert.deepEqual(resolveRegistry(retained, query(record.id, record.revision)), { ok: true, value: record.body });
  }
  const selected = currentSources(expanded);
  assert.deepEqual(selected, activeSources);
  assert.equal(selected.has(retired.id), false);
  const unchanged = planArchive(expanded, expanded, selected);
  assert.deepEqual(unchanged.current, current);
  assert.equal(unchanged.archive.records.length, expanded.records.length);
});

test("registry fingerprint preserves authoritative paint order independently of transient field IDs", () => {
  const stock = require("../data/decks.json").find(deck => deck.id === "pygmy");
  const picks = publishedRecord("builtin.pygmy").body.cards.map(card => card.n);
  const fromDeck = deck => collectSources({ builtins: [{ deck, picks }], guides: [] }).get("builtin.pygmy");
  const expected = fromDeck(stock);
  assert.deepEqual(expected.body.drawing[2], Object.values(stock.fields));
  assert.deepEqual(expected, publishedRecord("builtin.pygmy"));

  const rekey = keys => {
    const ids = new Map(keys.map((old, index) => [Number(old), index + 201]));
    const fields = Object.fromEntries(keys.map(old => [ids.get(Number(old)), stock.fields[old]]));
    const geom = { ...stock.geom };
    for (const key of ["place", "innerLabels"]) {
      if (geom[key]) geom[key] = Object.fromEntries(Object.entries(geom[key])
        .map(([field, position]) => [ids.get(Number(field)), position]));
    }
    const chords = stock.chords.map(chord => ({ ...chord,
      fields: chord.fields.map(field => ids.get(field)), roots: chord.roots.map(root => ids.get(root)),
    }));
    return { ...stock, fields, geom, chords };
  };
  const order = Object.keys(stock.fields);
  assert.deepEqual(fromDeck(rekey(order)), expected);
  const reversed = fromDeck(rekey(order.reverse()));
  assert.notEqual(reversed.revision, expected.revision);
  assert.deepEqual(reversed.body.drawing[2], [...expected.body.drawing[2]].reverse());
  assert.deepEqual(reversed.body.cards, expected.body.cards);
});

test("frozen historic Standard and legacy main-only Neotone records use their own geometry and chords", () => {
  const [pygmy, old] = historic;
  assert.notDeepEqual(pygmy.body.drawing, publishedRecord(pygmy.id).body.drawing);
  assert.equal(Object.hasOwn(old.body.drawing[3], "turn"), false);
  assert.equal(Object.hasOwn(publishedRecord("builtin.amara").body.drawing[3], "ext"), false);
  const prior = { schema: 1, records: historic };
  const result = planArchive(prior, prior, activeSources);
  const validated = readArchive(result.archive);
  for (const record of historic) {
    assert.deepEqual(resolveRegistry(validated, query(record.id, record.revision)), { ok: true, value: record.body });
  }
  const bad = withBody(old, body => { body.drawing[0] = 99; });
  assert.throws(() => readArchive({ schema: 1, records: [bad] }), /SNAPSHOT/);
});

test("maximum public layout retains all 256 fields and distinguishes same MIDI on opposite shells", () => {
  const { boot } = require("../tools/sandbox.js");
  const app = boot();
  const deck = JSON.parse(app.get(`JSON.stringify((() => {
    const read = HPE.share.decode(${JSON.stringify(largeShare)});
    return buildGenerated(HPE.core.formatSeed(read.value.fields), read.value.options).value;
  })())`));
  assert.equal(Object.keys(deck.fields).length, 256);
  const builtins = [{ deck: { ...deck, id: "max-fields-fixture" }, picks: [1, 2, 3] }];
  const generated = collectSources({ builtins, guides: [] });
  const indexed = planArchive(null, null, generated);
  const [record] = indexed.archive.records;
  const archived = readArchive(indexed.archive);
  const resolved = resolveRegistry(archived, query(record.id, record.revision)).value;
  const full = resolved.drawing[2];
  assert.equal(full.length, 256);
  const bottomPitches = new Set(full.filter(row => row[3] === "bottom").map(row => row[2]));
  assert.ok(full.some(row => row[3] !== "bottom" && bottomPitches.has(row[2])));
  const sameShell = withBody(record, body => {
    const notes = body.drawing[2];
    const a = notes.find(row => row[3] === "bottom");
    const b = notes.find(row => row[3] === "bottom" && row !== a);
    a.splice(0, 4, ...b.slice(0, 4));
  });
  assert.throws(() => readArchive({ schema: 1, records: [sameShell] }), /INVALID_SNAPSHOT_FIELDS/);
});

test("invalid or unauthorized archives, current references and typed queries fail closed", () => {
  const k = publishedRecord("builtin.kurd");
  assert.throws(() => readArchive({ schema: 1, records: [] }), /empty registry archive/);
  assert.throws(() => readArchive({ schema: 1, records: [k, k] }), /duplicate archived revision/);
  assert.throws(() => readArchive({ schema: 1, records: [{ ...k, id: "saved.kurd" }] }), /invalid registry identity/);
  assert.throws(() => readArchive({ schema: 1, records: [{ ...k, revision: "0".repeat(64) }] }), /digest mismatch/);
  const misplaced = withBody(k, body => { body.cards[0].notes[0] = ["Z", 7, 99, "bottom"]; });
  assert.throws(() => readArchive({ schema: 1, records: [misplaced] }), /unknown physical chord field/);
  const orphan = { ...k, id: "guide.private-orphan" };
  assert.throws(() => planArchive(original, { schema: 1, records: [...original.records, orphan] }, activeSources),
    /lacks a trusted or current public source/);
  const archive = readArchive(original);
  assert.throws(() => readCurrent({ schema: 1, current: { "builtin.kurd": "0".repeat(64) } }, archive),
    /current registry revision is missing or invalid/);
  assert.equal(resolveRegistry(archive, query("guide.d-kurd-10", k.revision)).code, "UNKNOWN_REGISTRY_REVISION");
  assert.equal(resolveRegistry(archive, query(k.id, "0".repeat(64))).code, "UNKNOWN_REGISTRY_REVISION");
  assert.equal(resolveRegistry(archive, query("guide.x/../kurd", k.revision)).code, "INVALID_REGISTRY_REQUEST");
  assert.equal(resolveRegistry(archive, { ...query(k.id), source: "catalog" }).code, "INVALID_REGISTRY_REQUEST");
});

test("CLI requires provenance, refuses stale or deleted inputs, and check makes no output writes", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "embed-registry-test-"));
  const destination = path.join(temporary, "generated");
  const baseline = path.join(temporary, "trusted.json");
  const output = name => path.join(destination, name);
  const run = (...args) => spawnSync("python3", ["tools/gen_embed_registry.py", "--output", destination, ...args],
    { cwd: root, encoding: "utf8", timeout: 10000 });
  try {
    assert.match(run().stderr, /required/);
    assert.notEqual(run("--adopt", "--check").status, 0);
    assert.equal(fs.existsSync(destination), false);
    assert.equal(run("--adopt").status, 0);
    const archive = output("archive.v1.json");
    fs.copyFileSync(archive, baseline);
    const oldTime = fs.statSync(archive, { bigint: true }).mtimeNs;
    assert.equal(run("--prior", baseline, "--check").status, 0);
    assert.equal(fs.statSync(archive, { bigint: true }).mtimeNs, oldTime);
    assert.match(run("--adopt").stderr, /already exists/);
    assert.match(run("--prior", archive, "--check").stderr, /must be separate/);
    const brokenArchive = JSON.parse(fs.readFileSync(baseline, "utf8"));
    brokenArchive.records.pop();
    fs.writeFileSync(archive, JSON.stringify(brokenArchive));
    const brokenBytes = fs.readFileSync(archive);
    assert.match(run("--prior", baseline, "--check").stderr, /previously published revision missing/);
    assert.deepEqual(fs.readFileSync(archive), brokenBytes);
    fs.copyFileSync(baseline, archive);
    const index = output("current.v1.json");
    const stale = JSON.parse(fs.readFileSync(index, "utf8"));
    delete stale.current[Object.keys(stale.current)[0]];
    fs.writeFileSync(index, JSON.stringify(stale));
    const wrongIndex = fs.readFileSync(index);
    assert.match(run("--prior", baseline, "--check").stderr, /missing or stale registry artifact/);
    assert.deepEqual(fs.readFileSync(index), wrongIndex);
    assert.equal(run("--prior", baseline).status, 0);
    assert.equal(run("--prior", baseline, "--check").status, 0);
    fs.writeFileSync(baseline, '{"schema":1,"schema":1,"records":[]}');
    assert.match(run("--prior", baseline, "--check").stderr, /duplicate JSON key/);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("registry playback preserves explicit placement without changing legacy links", () => {
  const runtime = require("../tools/embed_registry_runtime.js");
  const resolve = runtime.createResolver(() => JSON.stringify(original));
  const hash = "#id=builtin.kurd&rev=" + current.current["builtin.kurd"];
  const query = "?source=registry&brand=none&lang=zh-Hant&practice=1";
  for (const placement of ["above", "below"]) {
    const search = query + "&placement=" + placement;
    assert.equal(resolve(search, hash).value?.placement, placement);
  }
  assert.equal(Object.hasOwn(resolve(query, hash).value, "placement"), false);
});

test("registry exposes bounded presentation settings while retaining the pinned record", () => {
  const runtime = require("../tools/embed_registry_runtime.js");
  const resolve = runtime.createResolver(() => JSON.stringify(original));
  const hash = "#id=builtin.kurd&rev=" + current.current["builtin.kurd"];
  const search = "?source=registry&brand=none&lang=zh-Hant&practice=1&placement=above";
  const classic = resolve(search, hash);
  const styled = resolve(search + "&palette=10&notes=pitch", hash);
  assert.equal(styled.ok, true, styled.code);
  assert.equal(styled.value.palette, 10);
  assert.equal(styled.value.pitchColors, true);
  assert.deepEqual(styled.value.deck.colors, classic.value.deck.colors);
  assert.deepEqual(styled.value.picks, classic.value.picks);
  assert.deepEqual(resolve(search, hash), classic);
  assert.equal(Object.hasOwn(classic.value, "palette"), false);
  assert.equal(Object.hasOwn(classic.value, "pitchColors"), false);
  assert.equal(resolve(search + "&palette=10&notes=pitchx", hash).ok, false);
});
