const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEngine } = require("./helpers/engine.js");
const { readSnapshotProjection } = require("../tools/embed_snapshot_projection.js");
const { cases } = require("./fixtures/widget_snapshot_projection_v1.json");

const failed = code => ({ ok: false, code });
const fixture = id => structuredClone(cases.find(item => item.id === id).projection);

test("snapshot drawing preserves the frozen Standard and Neotone physical projections", () => {
  for (const { id, projection } of cases) {
    assert.deepEqual(readSnapshotProjection(projection), { ok: true, value: projection }, id);
  }
  const old = fixture("historic-pygmy-underside");
  assert.deepEqual(old[2].filter(row => ["U4", "U5"].includes(row[5])), [
    ["Eb", 3, 51, "bottom", 0, "U4"],
    ["Bb", 3, 58, "bottom", 180, "U5"],
  ]);
  assert.equal(fixture("pinned-cyclops")[3].innerLabels.length, 2);
  assert.equal(fixture("fixed-neotone-lens")[3].place.filter(([, slot]) => slot[3] === "mutant").length, 1);
  assert.equal(fixture("legacy-neotone-main-only")[3].place.length, 8);
  assert.equal(Object.hasOwn(fixture("built-in-amara-9")[3], "ext"), false);
});

test("snapshot drawing has room for the verified 256-field cross-shell transport", () => {
  const { seed, pose } = require("./fixtures/widget_snapshot_envelope_256.json");
  const HPE = loadEngine(["core", "voicing", "layout", "naming", "select", "share"]);
  const read = HPE.share.decode(seed);
  assert.equal(read.ok, true);
  const byNote = new Map(Object.values(read.value.fields).map(field => [field[3] + ":" + field[2], field]));
  const fields = pose.positions.map(([midi, zone, home, label]) => {
    const [name, octave] = byNote.get(zone + ":" + midi);
    return [name, octave, midi, zone, home, label];
  });
  const { f_ding, f_bnote, f_note, f_num, ...geom } = pose.geom;
  const projection = [1, "standard", fields, geom];
  assert.equal(fields.length, 256);
  assert.deepEqual(fields.filter(field => field[2] === 55).map(field => field[3]).sort(), ["bottom", "rim"]);
  assert.deepEqual(readSnapshotProjection(projection), { ok: true, value: projection });
  fields.push(fields[1]);
  assert.deepEqual(readSnapshotProjection(projection), failed("INVALID_SNAPSHOT_FIELDS"));
});

test("snapshot drawing builds fresh whitelisted field, scalar and placement objects", () => {
  for (const [id, key] of [["pinned-cyclops", "innerLabels"], ["fixed-neotone-lens", "place"]]) {
    const input = fixture(id);
    const copy = structuredClone(input);
    const safe = readSnapshotProjection(input);
    assert.equal(safe.ok, true);
    safe.value[2][0][0] = "B";
    safe.value[3].r_ding = 0.9;
    safe.value[3][key][0][0][0] = "G";
    safe.value[3][key][0][1][0] = 89;
    assert.deepEqual(input, copy);
  }
});

test("snapshot drawing rejects wrong versions, layouts and physical field syntax", () => {
  assert.deepEqual(readSnapshotProjection({}), failed("INVALID_SNAPSHOT_PROJECTION"));
  assert.deepEqual(readSnapshotProjection(fixture("pinned-cyclops").slice(0, 3)), failed("INVALID_SNAPSHOT_PROJECTION"));
  const template = fixture("pinned-cyclops");
  assert.deepEqual(readSnapshotProjection([2, ...template.slice(1)]), failed("UNSUPPORTED_SNAPSHOT_PROJECTION"));
  assert.deepEqual(readSnapshotProjection([1, "other", ...template.slice(2)]), failed("INVALID_SNAPSHOT_LAYOUT"));
  for (const change of [
    rows => rows[0].pop(),
    rows => { rows[0][0] = "<path>"; },
    rows => { rows[0][1] = 10; },
    rows => { rows[0][2] = -1; },
    rows => { rows[0][3] = "outside"; },
    rows => { rows[0][4] = 0; },
    rows => { rows[0][5] = "ding"; },
    rows => { rows[1][4] = 360; },
    rows => { rows[1][4] = NaN; },
    rows => { rows[1][4] = "-1"; },
    rows => { rows[1][5] = "01"; },
    rows => { rows[1][5] = "128"; },
    rows => { rows[1][5] = rows[2][5]; },
    rows => { rows[1][2] = rows[2][2]; },
    rows => { rows[1][5] = "<script>"; },
    rows => rows.push(rows[0]),
    rows => rows.shift(),
  ]) {
    const input = fixture("pinned-cyclops");
    change(input[2]);
    assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_FIELDS"));
  }
});

test("snapshot Standard drawing checks bounded consumed geometry and inner-label keys", () => {
  for (const change of [
    geometry => { geometry.rim = 0; },
    geometry => { geometry.inner = 1.1; },
    geometry => { geometry.ding_dy = Infinity; },
    geometry => { geometry.r_ding = 0; },
    geometry => { geometry.r_bnote = 0; },
    geometry => { geometry.bottom = 3; },
    geometry => { geometry.n_out = "0.068"; },
    geometry => { geometry.rim_num_out = 1; },
    geometry => { geometry.ext = 0.9; },
    geometry => { geometry.f_note = 0.14; },
    geometry => { geometry.place = []; },
    geometry => { geometry.innerLabels = {}; },
    geometry => { geometry.innerLabels[0][0][3] = "rim"; },
    geometry => { geometry.innerLabels[0][0][0] = "C"; },
    geometry => { geometry.innerLabels[0][1][0] = Infinity; },
    geometry => { geometry.innerLabels[0][1] = [0.9, 0.9]; },
    geometry => { geometry.innerLabels[0][1] = [0.5]; },
    geometry => { geometry.innerLabels[0] = geometry.innerLabels[1]; },
    geometry => { geometry.innerLabels.push(geometry.innerLabels[0]); },
    geometry => { delete geometry.n_in; },
    geometry => Object.defineProperty(geometry, "__proto__", { enumerable: true, value: {} }),
  ]) {
    const input = fixture("pinned-cyclops");
    change(input[3]);
    assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_GEOMETRY"));
  }
});

test("snapshot Neotone drawing requires a valid mapped main or mutant slot for every non-Ding field", () => {
  for (const change of [
    geometry => { delete geometry.place; },
    geometry => { geometry.place.pop(); },
    geometry => { geometry.place.push(geometry.place[0]); },
    geometry => { geometry.place[0] = geometry.place[1]; },
    geometry => { geometry.place[0][0][1] -= 1; },
    geometry => { geometry.place[0][0][3] = "ding"; },
    geometry => { geometry.place[0][1].pop(); },
    geometry => { geometry.place[0][1][1] = 0; },
    geometry => { geometry.place[0][1][2] = Infinity; },
    geometry => { geometry.place[0][1][3] = "bottom"; },
    geometry => { geometry.place[0][1][0] += 1; },
    geometry => { geometry.place.at(-1)[1].pop(); },
    geometry => { geometry.place.at(-1)[1][4] = 0.1; },
    geometry => { geometry.turn = 360; },
    geometry => { geometry.turn = 0; },
    geometry => { geometry.innerLabels = []; },
    geometry => { geometry.r_note = 0.19; },
  ]) {
    const input = fixture("fixed-neotone-lens");
    change(input[3]);
    assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_GEOMETRY"));
  }
  const input = fixture("fixed-neotone-lens");
  const bottom = input[2].find(field => field[3] === "bottom");
  bottom[5] = "U1";
  assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_FIELDS"));
  const plain = fixture("legacy-neotone-main-only");
  plain[3].place[0][1][0] = plain[3].place[1][1][0];
  assert.deepEqual(readSnapshotProjection(plain), failed("INVALID_SNAPSHOT_GEOMETRY"));
});

test("snapshot Standard viewBox must contain the bottom circles and outward labels", () => {
  for (const ext of [1, 1.3]) {
    const input = fixture("historic-pygmy-underside");
    input[3].ext = ext;
    assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_GEOMETRY"));
  }
});

test("snapshot fixed Neotone placements cannot contradict the baked lens drawing", () => {
  const input = fixture("fixed-neotone-lens");
  const [, mutant] = input[3].place.find(([note]) => note[3] === "bottom");
  mutant.splice(1, 5, 0.84, 0.195, "mutant", 0.66, 0.22);
  assert.deepEqual(readSnapshotProjection(input), failed("INVALID_SNAPSHOT_GEOMETRY"));
  const mainInput = fixture("fixed-neotone-lens");
  mainInput[3].place[0][1][2] = 0.195;
  assert.deepEqual(readSnapshotProjection(mainInput), failed("INVALID_SNAPSHOT_GEOMETRY"));
});

test("snapshot main-only Neotone circles fit their actual fixed viewBox", () => {
  const circleInput = fixture("legacy-neotone-main-only");
  circleInput[3].place[0][1].splice(1, 2, 0.95, 0.95);
  assert.deepEqual(readSnapshotProjection(circleInput), failed("INVALID_SNAPSHOT_GEOMETRY"));

  const diagonalInput = fixture("legacy-neotone-main-only");
  diagonalInput[3].place[0][1].splice(0, 3, 46, 0.95, 0.45);
  assert.deepEqual(readSnapshotProjection(diagonalInput), { ok: true, value: diagonalInput });
});

test("snapshot main-only Neotone numbers fit their actual fixed viewBox", () => {
  const labelInput = fixture("legacy-neotone-main-only");
  labelInput[3].n_in = 0.99;
  labelInput[3].place[0][1].splice(1, 2, 0.01, 0.24);
  assert.deepEqual(readSnapshotProjection(labelInput), failed("INVALID_SNAPSHOT_GEOMETRY"));
});
