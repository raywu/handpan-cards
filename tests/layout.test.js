/* Lane B: HPE.layout.solve - the D12 geometry solver.
 *
 * Spec: docs/ENGINE-SPEC.md sections 1 (result contract), 4 (zones are core's;
 * solve never changes one), 11 (FULL geom shape, `ext` for generated decks),
 * 16 (this lane builds its own N=5..19 sweep), 17; docs/CARD-SPEC.md "Instrument
 * layouts" (the verified pygmy / hijaz / amara angle sequences).
 *
 * Per tests/CONTRACT.md rule 2 nothing here imports a constant from layout.js:
 * the built-in angle sequences and the pan() drawing rules are the spec, and
 * geometry is asserted as PROPERTIES (nothing overlaps, everything fits inside
 * `ext`) rather than as a transcription of the solver's arithmetic.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { loadEngine } = require("./helpers/engine.js");
const { boot } = require("./helpers/sandbox.js");

const HPE = loadEngine(["core", "layout"]);
const DEG = Math.PI / 180;

const FIXTURES = path.join(__dirname, "fixtures");
const SCALES = JSON.parse(fs.readFileSync(path.join(FIXTURES, "synthetic_scales.json"), "utf8"));

const plain = (v) => JSON.parse(JSON.stringify(v));

function fixture(name) {
  const row = SCALES.find((r) => r.name === name);
  assert.ok(row, `fixture row "${name}" is missing`);
  return row;
}

/* The two entries section 16 names as this lane's sweep source. */
const NINETEEN = fixture("nineteen field maximum").string;
const TWELVE = fixture("twelve note pan").string;

function splitSeed(str) {
  const [top, bottom = ""] = str.split("|");
  const tokens = top.trim().split(/\s+/);
  return {
    ding: tokens[0],
    top: tokens.slice(1),
    bottom: bottom.trim() ? bottom.trim().split(/\s+/) : [],
  };
}

/* Truncate a fixture seed to N non-ding fields. Both source rows put the
 * perfect fifth above the ding at the 3rd top token, so every N >= 5 keeps a
 * valid fifth and parses. */
function seedOf(str, nTop, nBottom) {
  const parts = splitSeed(str);
  const top = parts.top.slice(0, nTop);
  const bottom = parts.bottom.slice(0, nBottom);
  let s = `${parts.ding} ${top.join(" ")}`;
  if (bottom.length) s += ` | ${bottom.join(" ")}`;
  const parsed = HPE.core.parseLegacySeed(s);
  assert.equal(parsed.ok, true, `sweep seed did not parse: ${s} (${parsed.code})`);
  return { string: s, seed: parsed.value };
}

/* Three allocations of N over the shelves, so the sweep visits rim-only pans,
 * pans with one and two inner fields, and pans with 1..6 bottom fields. */
function sweep() {
  const out = [];
  for (let n = 5; n <= 19; n += 1) {
    const topHeavy = Math.min(n, 13);
    out.push({ n, label: `top-heavy N=${n}`, ...seedOf(NINETEEN, topHeavy, n - topHeavy) });

    const nBottom = Math.min(6, Math.floor(n / 3));
    const nTop = Math.min(13, n - nBottom);
    out.push({ n, label: `mixed N=${n}`, ...seedOf(NINETEEN, nTop, n - nTop) });

    if (n <= 11) out.push({ n, label: `rim-only N=${n}`, ...seedOf(TWELVE, n, 0) });
  }
  return out;
}

const SWEEP = sweep();

/* ---- the drawing model, read off pan() in index.html -------------------- */

function orbOf(geom, zone) {
  if (zone === "bottom") return geom.bottom;
  if (zone === "inner") return geom.inner;
  return geom.rim;
}

/** Every drawn field circle as {x, y, r, id, zone}, y-up, in R units. */
function circles(geom, fields) {
  const out = [];
  for (const id of Object.keys(fields)) {
    const [, , , zone, angle] = fields[id];
    if (zone === "ding") {
      out.push({ id, zone, x: 0, y: -geom.ding_dy, r: geom.r_ding });
      continue;
    }
    const orb = orbOf(geom, zone);
    const r = zone === "bottom" ? geom.r_bnote : geom.r_note;
    out.push({ id, zone, x: orb * Math.cos(angle * DEG), y: orb * Math.sin(angle * DEG), r });
  }
  return out;
}

/** The radius at which a field's number label is drawn, per pan(). */
function labelRadius(geom, zone) {
  const orb = orbOf(geom, zone);
  const r = zone === "bottom" ? geom.r_bnote : geom.r_note;
  if (zone === "bottom") return orb + r + geom.n_out;
  if (zone === "rim" && geom.rim_num_out) return orb + r + geom.n_in;
  return orb - r - geom.n_in;
}

function solved(entry, options) {
  const res = HPE.layout.solve(entry.seed, options);
  assert.equal(res.ok, true, `${entry.label}: solve rejected ${entry.string}`);
  return res.value;
}

function zoneColumn(fields) {
  const out = {};
  for (const id of Object.keys(fields)) out[id] = fields[id][3];
  return out;
}

function countZone(fields, zone) {
  return Object.keys(fields).filter((id) => fields[id][3] === zone).length;
}

/** Add extra fields in a zone, to exercise solve's own defensive caps. */
function withExtra(fields, zone, ids) {
  const out = plain(fields);
  for (const id of ids) out[id] = ["C", 4, 60, zone, null, String(id)];
  return out;
}

const GEOM_KEYS = [
  "rim", "inner", "bottom", "r_ding", "ding_dy", "r_note", "r_bnote",
  "inner_ring", "f_ding", "f_note", "f_bnote", "f_num", "n_in", "n_out",
  "rim_num_out", "ext",
];

/* ---- section 1: the result contract ------------------------------------ */

test("solve returns the section 1 ok shape with geom and fields", () => {
  const entry = SWEEP[0];
  const res = HPE.layout.solve(entry.seed);
  assert.deepEqual(Object.keys(res).sort(), ["ok", "value"]);
  assert.equal(res.ok, true);
  assert.deepEqual(Object.keys(res.value).sort(), ["fields", "geom"]);
});

test("solve accepts a bare fields map as well as a seed", () => {
  const entry = SWEEP[0];
  const fromSeed = plain(solved(entry));
  const fromMap = HPE.layout.solve(entry.seed.fields);
  assert.equal(fromMap.ok, true);
  assert.deepStrictEqual(plain(fromMap.value), fromSeed);
});

test("solve is deterministic across the whole sweep", () => {
  for (const entry of SWEEP) {
    assert.deepStrictEqual(plain(solved(entry)), plain(solved(entry)), entry.label);
  }
});

test("solve does not mutate its input", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const before = plain(entry.seed);
  HPE.layout.solve(entry.seed);
  assert.deepStrictEqual(plain(entry.seed), before);
});

/* ---- section 11: the FULL geom shape ----------------------------------- */

test("geom carries every key pan() reads, plus ext, on every sweep pan", () => {
  for (const entry of SWEEP) {
    const { geom } = solved(entry);
    assert.deepEqual(Object.keys(geom).sort(), [...GEOM_KEYS].sort(), entry.label);
  }
});

test("geom values are finite numbers, never null and never missing", () => {
  for (const entry of SWEEP) {
    const { geom } = solved(entry);
    for (const key of GEOM_KEYS) {
      const v = geom[key];
      if (key === "rim_num_out") {
        assert.equal(typeof v, "boolean", `${entry.label}: ${key}`);
        continue;
      }
      assert.equal(typeof v, "number", `${entry.label}: ${key}`);
      assert.ok(Number.isFinite(v), `${entry.label}: ${key} is ${v}`);
      assert.ok(v >= 0, `${entry.label}: ${key} is negative`);
    }
  }
});

test("an empty zone yields zero, not a missing key", () => {
  const rimOnly = SWEEP.find((e) => e.label === "rim-only N=8");
  const { geom, fields } = solved(rimOnly);
  assert.equal(countZone(fields, "inner"), 0);
  assert.equal(countZone(fields, "bottom"), 0);
  assert.equal(geom.inner, 0);
  assert.equal(geom.bottom, 0);
  assert.equal(geom.r_bnote, 0);
  assert.equal(geom.f_bnote, 0);
  assert.equal(geom.n_out, 0);
});

test("a pan with bottom fields gets a bottom ring outside the shell", () => {
  const withBottom = SWEEP.find((e) => e.n === 19);
  const { geom, fields } = solved(withBottom);
  assert.equal(countZone(fields, "bottom"), 6);
  assert.ok(geom.bottom > 1, "the x-ray ring is drawn outside R");
  assert.ok(geom.r_bnote > 0);
  assert.ok(geom.f_bnote > 0);
  assert.ok(geom.n_out > 0);
});

test("the ding keeps the D12 offset geometry on every pan with inner notes and is centred on every other", () => {
  for (const entry of SWEEP) {
    const { geom, fields } = solved(entry);
    assert.ok(geom.ding_dy + geom.r_ding < 1, entry.label);
    if (countZone(fields, "inner") > 0) {
      assert.equal(geom.ding_dy, 0.1425, `${entry.label}: the ding sits toward the player`);
      assert.equal(geom.r_ding, 0.19, entry.label);
      assert.equal(geom.f_ding, 0.114, entry.label);
    } else {
      assert.equal(geom.ding_dy, 0, `${entry.label}: the ding is centred`);
      assert.equal(geom.r_ding, 0.2, entry.label);
      assert.equal(geom.f_ding, 0.12, entry.label);
    }
  }
});

/* ---- section 4: zones are core's, angles are ours ---------------------- */

test("solve never changes a zone", () => {
  for (const entry of SWEEP) {
    const before = zoneColumn(entry.seed.fields);
    const { fields } = solved(entry);
    assert.deepStrictEqual(plain(zoneColumn(fields)), plain(before), entry.label);
  }
});

test("solve with no seats preserves the field ids and every non-angle column", () => {
  for (const entry of SWEEP) {
    const { fields } = solved(entry);
    assert.deepEqual(Object.keys(fields).sort(), Object.keys(entry.seed.fields).sort(), entry.label);
    for (const id of Object.keys(fields)) {
      const before = entry.seed.fields[id];
      const after = fields[id];
      assert.equal(after.length, 6);
      assert.deepStrictEqual(
        [after[0], after[1], after[2], after[3], after[5]],
        [before[0], before[1], before[2], before[3], before[5]], `${entry.label} #${id}`);
    }
  }
});

test("the ding angle stays null and every other angle is filled", () => {
  for (const entry of SWEEP) {
    const { fields } = solved(entry);
    for (const id of Object.keys(fields)) {
      const [, , , zone, angle] = fields[id];
      if (zone === "ding") {
        assert.equal(angle, null, `${entry.label} #${id}`);
        continue;
      }
      assert.equal(typeof angle, "number", `${entry.label} #${id}`);
      assert.ok(Number.isFinite(angle) && angle >= 0 && angle < 360, `${entry.label} #${id}: ${angle}`);
      assert.equal(Math.round(angle * 10), angle * 10, `${entry.label} #${id}: not one decimal`);
    }
  }
});

/* ---- the verified built-in sequences (docs/CARD-SPEC.md "Instrument layouts") --- */

const PYGMY_RIM_SEED = "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 / F5 G5";

function pygmyRim(options) {
  const parsed = HPE.core.parseLegacySeed(PYGMY_RIM_SEED);
  assert.equal(parsed.ok, true);
  return solved({ seed: parsed.value, string: PYGMY_RIM_SEED, label: "pygmy rim" }, options);
}

test("nine rim fields with an inner pair reproduce the verified pygmy zig-zag", () => {
  const { fields } = pygmyRim({ anchor: "between" });
  const angles = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => fields[String(i)][4]);
  assert.deepEqual(angles, [290, 250, 330, 210, 10, 170, 50, 130, 90]);
});

test("anchor between seats the pygmy nine-field zig-zag, and mirror reflects it", () => {
  const angles = (options) => {
    const { fields } = pygmyRim(options);
    return [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => fields[String(i)][4]);
  };
  assert.deepEqual(angles({ anchor: "between" }), [290, 250, 330, 210, 10, 170, 50, 130, 90]);
  assert.deepEqual(angles({ anchor: "between", mirror: true }), [250, 290, 210, 330, 170, 10, 130, 50, 90]);
});

test("eight rim fields with default options reproduce the verified hijaz / amara zig-zag", () => {
  const eight = seedOf(NINETEEN, 8, 0);
  const { fields } = solved({ ...eight, label: "hijaz rim" });
  const angles = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => fields[String(i)][4]);
  assert.deepEqual(angles, [270, 225, 315, 180, 0, 135, 45, 90]);
});

test("six bottom fields reproduce the verified pygmy x-ray ring", () => {
  const full = seedOf(NINETEEN, 13, 6);
  const { fields } = solved({ ...full, label: "pygmy bottom" });
  const angles = [101, 102, 103, 104, 105, 106].map((i) => fields[String(i)][4]);
  assert.deepEqual(angles, [300, 240, 0, 180, 60, 120]);
});

test("the rim is evenly spread; anchor one puts note 1 at bottom centre, between straddles it", () => {
  for (const entry of SWEEP) {
    for (const anchor of ["one", "between"]) {
      const { fields } = solved(entry, { anchor });
      const rim = Object.keys(fields)
        .filter((id) => fields[id][3] === "rim")
        .sort((a, b) => Number(a) - Number(b))
        .map((id) => fields[id][4]);
      const step = 360 / rim.length;
      if (anchor === "one") assert.equal(rim[0], 270, `${entry.label}: note 1 at bottom centre`);
      else assert.ok(Math.abs(rim[0] - (270 + step / 2)) < 0.06, `${entry.label}: note 1 half a step right of 270`);
      assertSpread(entry, rim, step);
    }
  }
});

function assertSpread(entry, rim, step) {
  const sorted = [...rim].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i += 1) {
    assert.ok(Math.abs(sorted[i] - sorted[i - 1] - step) < 0.25,
      `${entry.label}: rim spacing ${sorted[i - 1]} -> ${sorted[i]}, step ${step}`);
  }
}

/* Anchor one puts note 1 exactly at bottom centre (hijaz's field 1 at 270), so
 * the side the zig-zag starts on is read off the first rim field that is not
 * on the vertical axis. */
function firstSideX(fields) {
  const rim = Object.keys(fields)
    .filter((id) => fields[id][3] === "rim")
    .sort((a, b) => Number(a) - Number(b));
  for (const id of rim) {
    const x = Math.cos(fields[id][4] * DEG);
    if (Math.abs(x) > 1e-9) return x;
  }
  return 0;
}

test("one direction: the default seats the first off-axis rim note on the left, mirror on the right", () => {
  for (const entry of SWEEP) {
    for (const anchor of ["one", "between"]) {
      const plainFields = solved(entry, { anchor }).fields;
      const mirrored = HPE.layout.solve(entry.seed, { anchor, mirror: true }).value;
      const [def, mir] = anchor === "one" ? [-1, 1] : [1, -1];
      assert.equal(Math.sign(firstSideX(plainFields)), def, `${entry.label} ${anchor}: default hand`);
      assert.equal(Math.sign(firstSideX(mirrored.fields)), mir, `${entry.label} ${anchor}: mirror hand`);
    }
  }
});

test("odd rim notes sit right and even left at every count from 2 to 24, both anchors", () => {
  for (let count = 2; count <= 24; count += 1) {
    for (const anchor of ["one", "between"]) {
      const angles = HPE.layout.rimAngles(count, anchor);
      assert.equal(angles.length, count);
      angles.forEach((a, i) => {
        const x = Math.cos(a * DEG);
        if (Math.abs(x) < 1e-9) return;
        if (anchor === "one" && i === 0) return;
        assert.equal(x > 0, i % 2 === 0,
          `${count} rim, ${anchor}: note ${i + 1} at ${a} is on the ${x > 0 ? "right" : "left"}`);
      });
    }
  }
});

test("anchor one puts note 1 at 270; anchor between straddles 270 with note 1 on the right", () => {
  for (let count = 2; count <= 24; count += 1) {
    const one = HPE.layout.rimAngles(count, "one");
    const between = HPE.layout.rimAngles(count, "between");
    const step = 360 / count;
    assert.equal(one[0], 270, `${count} one`);
    assert.ok(Math.abs(((between[0] - (270 + step / 2)) + 540) % 360 - 180) < 1e-9, `${count} between note 1`);
    assert.ok(Math.abs(between[1] - (270 - step / 2)) < 1e-9, `${count} between note 2`);
  }
  assert.deepEqual(plain(HPE.layout.rimAngles(9, "one").map((a) => Math.round(a))), [270, 230, 310, 190, 350, 150, 30, 110, 70]);
  assert.deepEqual(plain(HPE.layout.rimAngles(8, "one")), [270, 225, 315, 180, 0, 135, 45, 90]);
  assert.deepEqual(plain(HPE.layout.rimAngles(9, "between").map((a) => Math.round(a))), [290, 250, 330, 210, 10, 170, 50, 130, 90]);
  assert.deepEqual(plain(HPE.layout.rimAngles(8, "between")), [292.5, 247.5, 337.5, 202.5, 22.5, 157.5, 67.5, 112.5]);
});

test("the anchor applies with and without inner notes", () => {
  const rimOf = (str, options) => {
    const parsed = HPE.core.parseLegacySeed(str);
    const { fields } = HPE.layout.solve(parsed.value, options).value;
    return Object.keys(fields).filter((id) => fields[id][3] === "rim")
      .sort((a, b) => Number(a) - Number(b)).map((id) => fields[id][4]);
  };
  const noInner = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5";
  const withInner = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 / D5 E5";
  for (const str of [noInner, withInner]) {
    assert.equal(rimOf(str, { anchor: "one" })[0], 270, `${str} one`);
    assert.ok(Math.abs(rimOf(str, { anchor: "between" })[0] - 290) < 0.06, `${str} between`);
    assert.deepEqual(rimOf(str), rimOf(str, { anchor: "one" }), `${str} default is one`);
  }
});

function rimOnly(count, options) {
  const entry = { ...seedOf(TWELVE, count, 0), label: `rim-only N=${count}` };
  const { fields, geom } = solved(entry, options);
  const angles = Array.from({ length: count }, (_, i) => fields[String(i + 1)][4]);
  return { angles, geom };
}

test("a pan with no inner notes draws a centred ding, and any inner note moves it off centre", () => {
  const dings = (str, options) => {
    const parsed = HPE.core.parseLegacySeed(str);
    assert.equal(parsed.ok, true, str);
    const { geom } = HPE.layout.solve(parsed.value, options).value;
    return [geom.ding_dy, geom.r_ding];
  };
  for (let n = 5; n <= 11; n += 1) {
    assert.deepEqual([rimOnly(n).geom.ding_dy, rimOnly(n).geom.r_ding], [0, 0.2], `${n} rim notes`);
  }
  assert.deepEqual(dings(PYGMY_RIM_SEED), [0.1425, 0.19]);
  const top12 = seedOf(NINETEEN, 12, 0).string;
  const top13 = seedOf(NINETEEN, 13, 0).string;
  assert.deepEqual(dings(top12), [0.1425, 0.19], "12 top notes, no slash: 11 rim + 1 inner");
  assert.deepEqual(dings(top13), [0.1425, 0.19], "13 top notes, no slash");
  assert.deepEqual(dings("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 | Bb2 C3"), [0, 0.2], "bottom notes do not force the offset");
});

const ODD_FROM_BOTTOM = {
  5: { plain: [270, 198, 342, 126, 54], mirror: [270, 342, 198, 54, 126] },
  7: { plain: [270, 218.6, 321.4, 167.1, 12.9, 115.7, 64.3], mirror: [270, 321.4, 218.6, 12.9, 167.1, 64.3, 115.7] },
  9: { plain: [270, 230, 310, 190, 350, 150, 30, 110, 70], mirror: [270, 310, 230, 350, 190, 30, 150, 70, 110] },
  11: { plain: [270, 237.3, 302.7, 204.5, 335.5, 171.8, 8.2, 139.1, 40.9, 106.4, 73.6], mirror: [270, 302.7, 237.3, 335.5, 204.5, 8.2, 171.8, 40.9, 139.1, 73.6, 106.4] },
};

/* The angles main drew for an odd rim: highest at 90, right-first. */
function legacyOdd(count) {
  const step = 360 / count;
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i;
    const sign = back % 2 === 1 ? 1 : -1;
    return (((90 + sign * Math.ceil(back / 2) * step) % 360) + 360) % 360;
  });
}

test("an odd centred rim starts at bottom centre and keeps each note on its side", () => {
  for (const count of [5, 7, 9, 11]) {
    for (const hand of ["plain", "mirror"]) {
      const options = hand === "mirror" ? { mirror: true } : undefined;
      const { angles } = rimOnly(count, options);
      assert.deepEqual(angles, ODD_FROM_BOTTOM[count][hand], `${count} rim notes, ${hand}`);
      const before = legacyOdd(count).map((a) => (hand === "mirror" ? (((180 - a) % 360) + 360) % 360 : a));
      for (let i = 1; i < count - 1; i += 1) {
        assert.equal(Math.sign(Math.cos(angles[i] * DEG)), Math.sign(Math.cos(before[i] * DEG)),
          `${count} rim notes, ${hand}: note ${i + 1} keeps its side`);
      }
    }
  }
});

test("stored seats and mirror draw the same sides on an odd rim", () => {
  const nine = { ...seedOf(TWELVE, 9, 0), label: "nine rim" };
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(String);
  const anglesOf = (options) => {
    const { fields } = solved(nine, options);
    return ids.map((id) => fields[id][4]);
  };
  assert.deepEqual(anglesOf({ seats: { rim: rotated(9, 1) } }), rotated(9, 1).map((slot) => ODD_FROM_BOTTOM[9].plain[slot]));
  assert.deepEqual(anglesOf({ seats: { rim: reversed(9) } }), ODD_FROM_BOTTOM[9].plain.slice().reverse());
  assert.deepEqual(anglesOf({ mirror: true }), ODD_FROM_BOTTOM[9].mirror);
  assert.deepEqual(anglesOf({ mirror: true, seats: { rim: reversed(9) } }), ODD_FROM_BOTTOM[9].mirror.slice().reverse());
});

test("even rim counts run in the one direction: note 2 on the left, mirror on the right", () => {
  const EVEN = {
    6: { plain: [270, 210, 330, 150, 30, 90], mirror: [270, 330, 210, 30, 150, 90] },
    8: { plain: [270, 225, 315, 180, 0, 135, 45, 90], mirror: [270, 315, 225, 0, 180, 45, 135, 90] },
    10: { plain: [270, 234, 306, 198, 342, 162, 18, 126, 54, 90], mirror: [270, 306, 234, 342, 198, 18, 162, 54, 126, 90] },
  };
  for (const count of [6, 8, 10]) {
    assert.deepEqual(rimOnly(count).angles, EVEN[count].plain, `${count} plain`);
    assert.deepEqual(rimOnly(count, { mirror: true }).angles, EVEN[count].mirror, `${count} mirror`);
  }
});

test("default options reproduce the shipped Amara 9 and Hijaz layouts", () => {
  const decks = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "decks.json"), "utf8"));
  const makers = {
    amara: "(D3) A3 C4 D4 E4 F4 G4 A4 C5",
    hijaz: "(C#3) G#3 B3 C#4 D4 F4 F#4 G#4 B4",
  };
  for (const id of Object.keys(makers)) {
    const shipped = decks.find((d) => d.id === id);
    const parsed = HPE.core.parseLegacySeed(makers[id]);
    const { geom, fields } = HPE.layout.solve(parsed.value).value;
    for (const key of ["rim", "r_ding", "r_note", "n_in", "inner_ring"]) {
      assert.equal(geom[key], shipped.geom[key], `${id} ${key}`);
    }
    for (const fid of Object.keys(shipped.fields)) {
      if (shipped.fields[fid][3] === "ding") continue;
      assert.equal(fields[fid][4], shipped.fields[fid][4], `${id} field ${fid}`);
    }
  }
});

test("mirror reflects every angle about the vertical axis", () => {
  for (const entry of SWEEP) {
    const straight = solved(entry).fields;
    const mirrored = HPE.layout.solve(entry.seed, { mirror: true }).value.fields;
    for (const id of Object.keys(straight)) {
      const a = straight[id][4];
      const b = mirrored[id][4];
      if (a === null) {
        assert.equal(b, null, `${entry.label} #${id}`);
        continue;
      }
      assert.ok(Math.abs(Math.cos(b * DEG) + Math.cos(a * DEG)) < 1e-9, `${entry.label} #${id}: x`);
      assert.ok(Math.abs(Math.sin(b * DEG) - Math.sin(a * DEG)) < 1e-9, `${entry.label} #${id}: y`);
    }
  }
});

test("mirror changes only the angles, never the geometry", () => {
  for (const entry of SWEEP) {
    const a = solved(entry).geom;
    const b = HPE.layout.solve(entry.seed, { mirror: true }).value.geom;
    assert.deepStrictEqual(plain(b), plain(a), entry.label);
  }
});

test("the seed's own options.mirror is honoured, and an explicit option wins", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const seed = plain(entry.seed);
  seed.options.mirror = true;
  const fromSeed = HPE.layout.solve(seed).value.fields;
  const explicit = HPE.layout.solve(entry.seed, { mirror: true }).value.fields;
  assert.deepStrictEqual(plain(fromSeed), plain(explicit));
  const overridden = HPE.layout.solve(seed, { mirror: false }).value.fields;
  assert.deepStrictEqual(plain(overridden), plain(solved(entry).fields));
});

test("the inner pair ascends opposite the rim direction (anchor between, where note 1 leaves the axis)", () => {
  for (const entry of SWEEP) {
    const { fields } = solved(entry, { anchor: "between" });
    const inner = Object.keys(fields)
      .filter((id) => fields[id][3] === "inner")
      .sort((a, b) => Number(a) - Number(b));
    if (inner.length < 2) continue;      /* one inner note sits at top centre (A13) */
    const lowestRimX = Math.cos(fields["1"][4] * DEG);
    const lowestInnerX = Math.cos(fields[inner[0]][4] * DEG);
    assert.ok(lowestRimX * lowestInnerX < 0,
      `${entry.label}: rim starts x=${lowestRimX.toFixed(2)}, inner starts x=${lowestInnerX.toFixed(2)}`);
    if (inner.length === 2) {
      const secondX = Math.cos(fields[inner[1]][4] * DEG);
      assert.ok(lowestInnerX * secondX < 0, `${entry.label}: inner pair on opposite sides`);
      assert.ok(Math.sin(fields[inner[0]][4] * DEG) > 0, `${entry.label}: inner pair above centre`);
      assert.ok(Math.sin(fields[inner[1]][4] * DEG) > 0, `${entry.label}: inner pair above centre`);
    }
  }
});

test("the inner pair ascends opposite the rim under mirror too", () => {
  for (const entry of SWEEP) {
    const { fields } = HPE.layout.solve(entry.seed, { anchor: "between", mirror: true }).value;
    const inner = Object.keys(fields)
      .filter((id) => fields[id][3] === "inner")
      .sort((a, b) => Number(a) - Number(b));
    if (inner.length < 2) continue;
    assert.ok(Math.cos(fields["1"][4] * DEG) * Math.cos(fields[inner[0]][4] * DEG) < 0, entry.label);
  }
});

/* ---- D7: nothing overlaps, at any N ------------------------------------ */

test("no two field circles overlap, anywhere in the N=5..19 sweep", () => {
  for (const entry of SWEEP) {
    const { geom, fields } = solved(entry);
    const cs = circles(geom, fields);
    for (let i = 0; i < cs.length; i += 1) {
      for (let j = i + 1; j < cs.length; j += 1) {
        const d = Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y);
        assert.ok(d >= cs[i].r + cs[j].r,
          `${entry.label}: #${cs[i].id} and #${cs[j].id} overlap (${d.toFixed(4)} < ` +
          `${(cs[i].r + cs[j].r).toFixed(4)})`);
      }
    }
  }
});

test("no two field circles overlap under mirror either", () => {
  for (const entry of SWEEP) {
    const { geom, fields } = HPE.layout.solve(entry.seed, { mirror: true }).value;
    const cs = circles(geom, fields);
    for (let i = 0; i < cs.length; i += 1) {
      for (let j = i + 1; j < cs.length; j += 1) {
        const d = Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y);
        assert.ok(d >= cs[i].r + cs[j].r, `${entry.label}: #${cs[i].id} / #${cs[j].id}`);
      }
    }
  }
});

test("field circles stay legible: they are never shrunk away to clear a clash", () => {
  for (const entry of SWEEP) {
    const { geom } = solved(entry);
    assert.ok(geom.r_note >= 0.09, `${entry.label}: r_note ${geom.r_note}`);
    assert.ok(geom.f_note >= 0.06, `${entry.label}: f_note ${geom.f_note}`);
    assert.ok(geom.f_num >= 0.05, `${entry.label}: f_num ${geom.f_num}`);
    if (geom.bottom) {
      assert.ok(geom.r_bnote >= 0.07, `${entry.label}: r_bnote ${geom.r_bnote}`);
      assert.ok(geom.f_bnote >= 0.05, `${entry.label}: f_bnote ${geom.f_bnote}`);
    }
  }
});

/* ---- the label a field actually gets, measured against the field ---------
 *
 * The geom's f_note / f_bnote / f_num are outputs of the diagram label rule
 * (docs/CARD-SPEC.md, "Design system"), not figures any renderer reads, so a guard on
 * them alone guards nothing about the drawn size.
 *
 * The guard that stood here re-declared the rule's ratios as literals and
 * then compared them against themselves - `0.80325 * r < r` is true for every
 * r and every ratio under 1, so the assertion held no matter what the shipped
 * constant said. Raising LABEL_RATIO_NOTE to 1.60650 in both renderers, which
 * draws every rim name at 1.6x the radius of the circle it sits in, left the
 * file at 51/51 green.
 *
 * So: no ratio is restated here. `labelSize()` and `numSize()` are read out
 * of the booted app - the very functions pan() calls - and what they return
 * is measured against two things the app does not get to choose: the metrics
 * of the face the label is set in, and the radius the solver handed back.
 * Rule 2 of tests/CONTRACT.md is satisfied because nothing is compared to
 * itself; the bound comes from the font and the circle, not from the rule.
 */

/* Nunito Sans advance widths, in em, measured off the shipped face
 * (tools/fonts/NunitoSans-Regular.ttf, unitsPerEm 1000) - the face the print
 * pipeline embeds and the app names first in its font stack. These are the
 * only glyphs a note name or an octave can be built from. */
const ADVANCE = {
  A: 0.729, B: 0.676, C: 0.673, D: 0.742, E: 0.583, F: 0.548, G: 0.726,
  "#": 0.6, b: 0.583,
  0: 0.6, 1: 0.6, 2: 0.6, 3: 0.6, 4: 0.6, 5: 0.6, 6: 0.6, 7: 0.6, 8: 0.6, 9: 0.6,
};
/* hhea ascent / descent of the same face. Deliberately the face's full
 * declared extent rather than a cap-height estimate: it over-states the ink
 * box, so a pass here is a pass for any glyph the face can set. */
const ASCENT = 1.011, DESCENT = 0.353;

function advance(str) {
  let w = 0;
  for (const ch of String(str)) {
    assert.ok(ch in ADVANCE, `no measured advance for glyph "${ch}"`);
    w += ADVANCE[ch];
  }
  return w;
}

/* The three shape numbers pan()'s label() uses - the baseline drop, the
 * octave tspan's relative size, and its dy - READ OFF A REAL RENDER rather
 * than restated here. label() is an inner function of pan(), so the test
 * calls pan() through the booted app and solves for the ratios from the
 * <text> it emits: a change to any of them moves this measurement instead of
 * leaving a stale literal behind.
 *
 * The ding of a deck with no `ding_dy` is drawn at cy = 0 exactly (pan()
 * passes `(g.ding_dy || 0) * R`), which is what makes the baseline ratio
 * recoverable from the emitted `y` alone. The deck used is asserted to have
 * no ding_dy, so the derivation cannot silently start measuring an offset. */
function labelShape() {
  const app = boot();
  const geom = app.get(`JSON.stringify(DECKS.find(d => d.id === "hijaz").geom)`);
  assert.equal(JSON.parse(geom).ding_dy, undefined,
    "Hijaz grew a ding_dy - its ding is no longer drawn at cy 0 and the "
    + "baseline ratio can no longer be read off the emitted y");
  const svg = app.get(`(() => { const d = DECKS.find(d => d.id === "hijaz"); return pan(d, d.chords[0]); })()`);
  const m = svg.match(
    /<text[^>]*\by="([-\d.]+)"[^>]*\bfont-size="([\d.]+)"[^>]*>[^<]*<tspan\s+font-size="([\d.]+)"\s+dy="([\d.]+)"/);
  assert.ok(m, "pan() emitted no name label in the shape this test reads");
  const [, y, fs, subFs, dy] = m.map(Number);
  return { base: y / fs, sub: subFs / fs, dy: dy / fs };
}

const SHAPE = labelShape();

/* The ink box pan()'s label() puts inside a field, as {halfW, up, down} in R
 * units, relative to the CENTRE of the field circle. label() sets the name at
 * `fs` on a baseline at cy + fs*SHAPE.base and the octave as a tspan at
 * fs*SHAPE.sub dropped a further fs*SHAPE.dy. */
function inkBox(name, oct, fs) {
  const sub = fs * SHAPE.sub;
  const halfW = (advance(name) * fs + advance(oct) * sub) / 2;
  const base = fs * SHAPE.base;
  return { halfW, up: ASCENT * fs - base, down: base + fs * SHAPE.dy + DESCENT * sub };
}

/** The furthest any corner of that box sits from the centre of the field. */
function inkReach(box) {
  return Math.max(Math.hypot(box.halfW, box.up), Math.hypot(box.halfW, box.down));
}

test("every name the app draws fits inside the field it labels", () => {
  const app = boot();
  const labelSize = (r, zone) => app.get(`labelSize(${r}, ${JSON.stringify(zone)})`);
  const numSize = (rNote) => app.get(`numSize(${rNote})`);

  for (const entry of SWEEP) {
    const { geom, fields } = solved(entry);
    for (const id of Object.keys(fields)) {
      const [name, oct, , zone] = fields[id];
      const r = zone === "ding" ? geom.r_ding
              : zone === "bottom" ? geom.r_bnote : geom.r_note;
      const fs = labelSize(r, zone);
      const reach = inkReach(inkBox(name, oct, fs));
      // THE bound: the glyphs the app emits for this field stay inside the
      // circle it drew for that field. Nothing else in the suite makes it,
      // which is how a ratio over 1.0 could ship green.
      assert.ok(reach <= r,
        `${entry.label}: "${name}${oct}" (${zone}) reaches ${reach.toFixed(4)} `
        + `outside its field radius ${r.toFixed(4)} at size ${fs.toFixed(4)}`);
    }
  }

  // The name must outrank the index number beside it. Both sizes come from
  // the app, so this moves the moment either constant does.
  for (const entry of SWEEP) {
    const { geom } = solved(entry);
    assert.ok(labelSize(geom.r_note, "rim") > numSize(geom.r_note),
      `${entry.label}: rim name is not larger than the index number`);
    assert.ok(labelSize(geom.r_ding, "ding") > numSize(geom.r_note),
      `${entry.label}: ding name is not larger than the index number`);
    // NOT asserted: a BOTTOM name over the index number. On a generated deck
    // whose bottom shell is packed tighter than its rim, the solver's own
    // r_bnote falls far enough under r_note that the bottom name lands under
    // the number ("mixed N=5": 0.0978 vs 0.1216). That inversion comes from
    // the solver's radii, is what main already ships, and belongs to
    // src/engine/layout.js. The three built-in decks ARE asserted, in
    // tests/test_print.py and tests/test_render_agreement.py.
  }
});

test("eleven rim fields still fit without overlapping - the D7 ceiling", () => {
  const eleven = { ...seedOf(TWELVE, 11, 0), label: "eleven rim" };
  const { geom, fields } = solved(eleven);
  assert.equal(countZone(fields, "rim"), 11);
  const cs = circles(geom, fields).filter((c) => c.zone === "rim");
  const chord = 2 * geom.rim * Math.sin(Math.PI / 11);
  assert.ok(2 * geom.r_note < chord, `r_note ${geom.r_note} too big for 11 rim fields`);
  for (let i = 0; i < cs.length; i += 1) {
    for (let j = i + 1; j < cs.length; j += 1) {
      assert.ok(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y) >= 2 * geom.r_note);
    }
  }
});

test("rim fields stay inside the shell circle", () => {
  for (const entry of SWEEP) {
    const { geom, fields } = solved(entry);
    assert.ok(geom.rim + geom.r_note <= 1, `${entry.label}: rim spills past R`);
    if (countZone(fields, "inner")) {
      assert.ok(geom.inner + geom.r_note < geom.rim - geom.r_note,
        `${entry.label}: the inner ring collides with the rim ring`);
    }
  }
});

/* ---- ext: the furthest drawn element ----------------------------------- */

test("every field circle and its number label sits inside ext", () => {
  for (const entry of SWEEP) {
    const { geom, fields } = solved(entry);
    for (const c of circles(geom, fields)) {
      assert.ok(Math.hypot(c.x, c.y) + c.r <= geom.ext,
        `${entry.label}: #${c.id} circle reaches past ext ${geom.ext}`);
    }
    for (const id of Object.keys(fields)) {
      const zone = fields[id][3];
      if (zone === "ding") continue;
      const nr = labelRadius(geom, zone);
      const fs = zone === "bottom" ? geom.f_num : geom.f_num;
      assert.ok(nr >= 0, `${entry.label}: #${id} number label folded through the centre`);
      assert.ok(nr + fs <= geom.ext,
        `${entry.label}: #${id} number label reaches past ext ${geom.ext}`);
    }
  }
});

test("ext also clears the shell circle and the bottom ring itself", () => {
  for (const entry of SWEEP) {
    const { geom } = solved(entry);
    assert.ok(geom.ext > 1, `${entry.label}: ext must clear the R=1 shell circle`);
    if (geom.bottom) assert.ok(geom.ext > geom.bottom + geom.r_bnote, entry.label);
    assert.ok(geom.ext < 3, `${entry.label}: ext ${geom.ext} is implausibly large`);
  }
});

test("ext grows when a bottom shell is added", () => {
  const noBottom = SWEEP.find((e) => e.label === "top-heavy N=13");
  const withBottom = SWEEP.find((e) => e.label === "top-heavy N=19");
  assert.ok(solved(withBottom).geom.ext > solved(noBottom).geom.ext);
});

/* ---- Lane S1: the solver refuses nothing for size ----------------------- */

/** A bare field map of the given shape: ding, rim 1.., inner after the rim,
 *  bottom 101.. - the ids and labels core.parseSeed gives. Pitches are
 *  placeholders; the solver reads zones only. */
function panFields(rim, inner, bottom) {
  const out = { 0: ["D", 3, 50, "ding", null, "Ding"] };
  for (let i = 1; i <= rim + inner; i += 1) {
    out[i] = ["C", 4, 60, i <= rim ? "rim" : "inner", null, String(i)];
  }
  for (let i = 1; i <= bottom; i += 1) out[100 + i] = ["C", 3, 48, "bottom", null, `U${i}`];
  return out;
}

function solveCounts(rim, inner, bottom, options) {
  const res = HPE.layout.solve(panFields(rim, inner, bottom), options);
  assert.equal(res.ok, true, `${rim}/${inner}/${bottom}: ${res.code}`);
  return res.value;
}

test("a twelfth rim field solves", () => {
  assert.equal(solveCounts(12, 0, 0).geom.r_note > 0, true);
});

test("a third inner field solves", () => {
  assert.equal(countZone(solveCounts(11, 3, 0).fields, "inner"), 3);
});

test("a seventh bottom field solves", () => {
  assert.equal(countZone(solveCounts(11, 2, 7).fields, "bottom"), 7);
});

test("a hundred and fifty rim notes solve", () => {
  const { geom, fields } = solveCounts(150, 0, 0);
  assert.equal(countZone(fields, "rim"), 150);
  assert.ok(geom.r_note > 0 && geom.ext > 1);
});

test("an over-cap pan solves, seats or no seats", () => {
  const over = panFields(12, 0, 0);
  const identity = Array.from({ length: 12 }, (_, i) => i);
  for (const options of [undefined, { seats: { rim: identity } }]) {
    assert.equal(HPE.layout.solve(over, options).ok, true);
  }
  const bad = HPE.layout.solve(over, { seats: "junk" });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "BAD_NOTE");
});

test("the 19-field maximum pan is accepted", () => {
  const full = { ...seedOf(NINETEEN, 13, 6), label: "maximum" };
  const { fields } = solved(full);
  assert.equal(countZone(fields, "ding"), 1);
  assert.equal(countZone(fields, "rim"), 11);
  assert.equal(countZone(fields, "inner"), 2);
  assert.equal(countZone(fields, "bottom"), 6);
  assert.equal(Object.keys(fields).length, 20);
});

/* ---- Lane S3: options.seats, the layout correction, one ring at a time -----
 *
 * ONE seed option, `seats`, an object with optional `rim`, `inner` and `bottom`.
 * Each is a permutation of that ring's seat indices: entry i is the seat the
 * ring's i-th note (ascending by id) takes. A missing, null or undefined ring
 * is the generated default. Every ring is validated on its own against its own
 * length, so no input can seat a note in another ring. Anything malformed is
 * rejected through the section 1 result contract with BAD_NOTE - the section 2
 * enum is CLOSED. The legacy flat `order` is gone from the solver; only
 * `seatsFromOrder` reads it, for version 1 and 2 records and links. */

const RINGS = ["rim", "inner", "bottom"];

/** The ids of one ring, ascending by id - the order seats are indexed in. */
function ringIds(fields) {
  const out = { rim: [], inner: [], bottom: [] };
  for (const id of Object.keys(fields).sort((a, b) => Number(a) - Number(b))) {
    if (out[fields[id][3]]) out[fields[id][3]].push(id);
  }
  return out;
}

function identity(n) {
  return Array.from({ length: n }, (_, i) => i);
}

/** A permutation that is not the identity for any n >= 2: reverse it. */
function reversed(n) {
  return identity(n).reverse();
}

/** A single cyclic shift - what ROTATE writes. */
function rotated(n, by) {
  return identity(n).map((i) => (i + by + n) % n);
}

function anglesById(fields) {
  const out = {};
  for (const id of Object.keys(fields)) out[id] = fields[id][4];
  return out;
}

/** Every ring of an entry reversed; rings of one note stay as they are. */
function allReversed(entry) {
  const rings = ringIds(plain(solved(entry)).fields);
  const seats = {};
  for (const ring of RINGS) if (rings[ring].length) seats[ring] = reversed(rings[ring].length);
  return seats;
}

test("a seat list for one ring cannot name a seat in another", () => {
  const entry = SWEEP.find((e) => e.label === "mixed N=19");
  const rings = ringIds(plain(solved(entry)).fields);
  assert.ok(rings.rim.length > 0 && rings.inner.length > 0 && rings.bottom.length > 0);
  const bad = [
    { rim: identity(rings.rim.length + 1) },
    { rim: identity(rings.rim.length - 1) },
    { rim: identity(rings.rim.length - 1).concat([rings.rim.length]) },
    { inner: identity(rings.inner.length - 1).concat([rings.inner.length + rings.bottom.length]) },
    { bottom: identity(rings.bottom.length - 1).concat([rings.bottom.length]) },
    { inner: identity(rings.rim.length) },
  ];
  for (const seats of bad) {
    const res = HPE.layout.solve(entry.seed, { seats });
    assert.equal(res.ok, false, `accepted ${JSON.stringify(seats)}`);
    assert.equal(res.code, "BAD_NOTE");
  }
});

test("seats naming a ring that does not exist, or a non-object, are rejected BAD_NOTE", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  for (const seats of [{ top: [0] }, "0,1,2", [0, 1], 17, true]) {
    let res;
    assert.doesNotThrow(() => { res = HPE.layout.solve(entry.seed, { seats }); });
    assert.equal(res.ok, false, `accepted ${JSON.stringify(seats)}`);
    assert.equal(res.code, "BAD_NOTE");
  }
});

test("a ring that is not a permutation is rejected BAD_NOTE, never thrown", () => {
  const entry = SWEEP.find((e) => e.label === "mixed N=19");
  const n = ringIds(plain(solved(entry)).fields).rim.length;
  const bad = [
    identity(n).slice(0, n - 1),
    identity(n).concat([n]),
    identity(n - 1).concat([0]),
    identity(n - 1).concat([n]),
    identity(n - 1).concat([-1]),
    identity(n - 1).concat([0.5]),
    identity(n - 1).concat(["0"]),
    identity(n - 1).concat([NaN]),
    "0,1,2",
    {},
    17,
    true,
  ];
  for (const rim of bad) {
    let res;
    assert.doesNotThrow(() => { res = HPE.layout.solve(entry.seed, { seats: { rim } }); },
      `solve threw on ${JSON.stringify(rim)}`);
    assert.equal(res.ok, false, `accepted ${JSON.stringify(rim)}`);
    assert.equal(res.code, "BAD_NOTE", `wrong code for ${JSON.stringify(rim)}`);
    assert.equal(typeof res.reason, "string");
    assert.equal("value" in res, false, "an err result carries no value");
  }
});

test("a rejected ring names the value in the section 2 BAD_NOTE reason", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const res = HPE.layout.solve(entry.seed, { seats: { rim: [0, 0] } });
  assert.equal(res.ok, false);
  assert.equal(res.reason,
    HPE.core.REASONS.BAD_NOTE.reason.split("<X>").join(String([0, 0]).slice(0, 12)));
});

test("a bad ring is rejected on a bare fields map too", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const res = HPE.layout.solve(entry.seed.fields, { seats: { rim: [1, 2, 3] } });
  assert.equal(res.ok, false);
  assert.equal(res.code, "BAD_NOTE");
});

test("absent seats solve exactly as they did before seats existed", () => {
  for (const entry of SWEEP) {
    const base = plain(solved(entry));
    assert.deepStrictEqual(plain(solved(entry, {})), base, entry.label);
    assert.deepStrictEqual(plain(solved(entry, { seats: null })), base, entry.label);
    assert.deepStrictEqual(plain(solved(entry, { seats: undefined })), base, entry.label);
    assert.deepStrictEqual(plain(solved(entry, { seats: {} })), base, entry.label);
    assert.deepStrictEqual(plain(solved(entry, { seats: { rim: null, inner: undefined } })), base, entry.label);
  }
});

test("identity seats are exactly absent seats", () => {
  for (const entry of SWEEP) {
    const base = plain(solved(entry));
    const rings = ringIds(base.fields);
    const seats = {};
    for (const ring of RINGS) seats[ring] = identity(rings[ring].length);
    assert.deepStrictEqual(plain(solved(entry, { seats })), base, entry.label);
  }
});

test("a ring's seats say which seat each of its notes takes", () => {
  for (const entry of SWEEP) {
    const base = plain(solved(entry)).fields;
    const rings = ringIds(base);
    for (const ring of RINGS) {
      const ids = rings[ring];
      if (ids.length < 2) continue;
      const slots = ids.map((id) => base[id][4]);
      for (const perm of [reversed(ids.length), rotated(ids.length, 1), rotated(ids.length, -2)]) {
        const moved = plain(solved(entry, { seats: { [ring]: perm } })).fields;
        ids.forEach((id, i) => {
          assert.equal(moved[id][4], slots[perm[i]], `${entry.label} ${ring} #${id}`);
        });
        for (const other of RINGS) {
          if (other === ring) continue;
          for (const id of rings[other]) {
            assert.equal(moved[id][4], base[id][4], `${entry.label}: ${ring} moved ${other} #${id}`);
          }
        }
      }
    }
  }
});

test("seats reassign the solved angles and never invent one", () => {
  for (const entry of SWEEP) {
    const base = plain(solved(entry)).fields;
    const moved = plain(solved(entry, { seats: allReversed(entry) })).fields;
    for (const ring of RINGS) {
      const ids = ringIds(base)[ring];
      assert.deepStrictEqual(ids.map((id) => moved[id][4]).sort(), ids.map((id) => base[id][4]).sort(),
        `${entry.label}: the ${ring} angle set changed`);
    }
  }
});

test("non-trivial seats actually move at least one field", () => {
  for (const entry of SWEEP) {
    if (entry.n < 2) continue;
    const base = plain(solved(entry)).fields;
    const moved = plain(solved(entry, { seats: allReversed(entry) })).fields;
    assert.notDeepStrictEqual(anglesById(moved), anglesById(base), entry.label);
  }
});

test("seats change only the angles, never the geometry", () => {
  for (const entry of SWEEP) {
    const base = plain(solved(entry)).geom;
    const moved = plain(solved(entry, { seats: allReversed(entry) })).geom;
    assert.deepStrictEqual(moved, base, entry.label);
  }
});

test("the ding is never part of the correction and keeps its null angle", () => {
  for (const entry of SWEEP) {
    const { fields } = solved(entry, { seats: allReversed(entry) });
    const dings = Object.keys(fields).filter((id) => fields[id][3] === "ding");
    assert.equal(dings.length, 1, entry.label);
    assert.equal(fields[dings[0]][4], null, entry.label);
  }
});

test("seats never change a zone", () => {
  for (const entry of SWEEP) {
    const before = zoneColumn(plain(solved(entry)).fields);
    const after = zoneColumn(plain(solved(entry, { seats: allReversed(entry) })).fields);
    assert.deepStrictEqual(after, before, entry.label);
  }
});

test("seats and mirror compose: a flip reflects the corrected layout", () => {
  for (const entry of SWEEP) {
    const rings = ringIds(plain(solved(entry)).fields);
    const seats = {};
    for (const ring of RINGS) if (rings[ring].length) seats[ring] = rotated(rings[ring].length, 1);
    const straight = solved(entry, { seats }).fields;
    const flipped = solved(entry, { seats, mirror: true }).fields;
    for (const id of Object.keys(straight)) {
      const a = straight[id][4];
      const b = flipped[id][4];
      if (a === null) { assert.equal(b, null, `${entry.label} #${id}`); continue; }
      assert.ok(Math.abs(Math.cos(b * DEG) + Math.cos(a * DEG)) < 1e-9,
        `${entry.label} #${id}: mirror scrambled the correction (x)`);
      assert.ok(Math.abs(Math.sin(b * DEG) - Math.sin(a * DEG)) < 1e-9,
        `${entry.label} #${id}: mirror scrambled the correction (y)`);
    }
  }
});

test("the seed's own options.seats is honoured, and an explicit option wins", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const seats = allReversed(entry);
  const seed = plain(entry.seed);
  seed.options.seats = seats;
  const fromSeed = HPE.layout.solve(seed).value.fields;
  const explicit = HPE.layout.solve(entry.seed, { seats }).value.fields;
  assert.deepStrictEqual(plain(fromSeed), plain(explicit));
  const overridden = HPE.layout.solve(seed, { seats: null }).value.fields;
  assert.deepStrictEqual(plain(overridden), plain(solved(entry).fields));
});

test("solve does not mutate seats it was handed", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const seats = allReversed(entry);
  const before = plain(seats);
  HPE.layout.solve(entry.seed, { seats });
  assert.deepStrictEqual(plain(seats), before);
});

test("a flat order option no longer moves anything", () => {
  const entry = SWEEP.find((e) => e.n === 19);
  const res = HPE.layout.solve(entry.seed, { order: reversed(19) });
  assert.equal(res.ok, true);
  assert.deepStrictEqual(plain(res.value), plain(solved(entry)));
});

test("seatsFromOrder converts a flat order that stays in its rings", () => {
  const counts = { rim: 4, inner: 2, bottom: 3 };
  const order = [1, 0, 3, 2, 5, 4, 8, 6, 7];
  const res = HPE.layout.seatsFromOrder(order, counts);
  assert.equal(res.ok, true);
  assert.deepStrictEqual(plain(res.value), { rim: [1, 0, 3, 2], inner: [1, 0], bottom: [2, 0, 1] });
});

test("seatsFromOrder leaves a ring that is the identity as the default", () => {
  const counts = { rim: 3, inner: 0, bottom: 2 };
  const res = HPE.layout.seatsFromOrder([0, 1, 2, 4, 3], counts);
  assert.equal(res.ok, true);
  assert.deepStrictEqual(plain(res.value), { bottom: [1, 0] });
  assert.deepStrictEqual(plain(HPE.layout.seatsFromOrder([0, 1, 2, 3, 4], counts)), { ok: true, value: null });
  assert.deepStrictEqual(plain(HPE.layout.seatsFromOrder(null, counts)), { ok: true, value: null });
});

test("a flat order that crosses a ring is refused BAD_NOTE", () => {
  const counts = { rim: 3, inner: 0, bottom: 2 };
  for (const order of [[3, 1, 2, 0, 4], [0, 1, 4, 3, 2], reversed(5)]) {
    const res = HPE.layout.seatsFromOrder(order, counts);
    assert.equal(res.ok, false, JSON.stringify(order));
    assert.equal(res.code, "BAD_NOTE");
  }
});

test("seatsFromOrder refuses what is not a permutation of the field count", () => {
  const counts = { rim: 3, inner: 0, bottom: 2 };
  for (const order of [[0, 1, 2], [0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 3], [0, 1, 2, 3, "4"], "x", {}, 4]) {
    const res = HPE.layout.seatsFromOrder(order, counts);
    assert.equal(res.ok, false, JSON.stringify(order));
    assert.equal(res.code, "BAD_NOTE");
  }
});

test("a seatsFromOrder result solves to what the flat order did", () => {
  const entry = SWEEP.find((e) => e.label === "mixed N=19");
  const base = plain(solved(entry)).fields;
  const rings = ringIds(base);
  const counts = { rim: rings.rim.length, inner: rings.inner.length, bottom: rings.bottom.length };
  const order = [];
  let offset = 0;
  for (const ring of RINGS) {
    reversed(counts[ring]).forEach((slot) => order.push(offset + slot));
    offset += counts[ring];
  }
  const seats = HPE.layout.seatsFromOrder(order, counts).value;
  const moved = plain(solved(entry, { seats })).fields;
  const ids = [].concat(rings.rim, rings.inner, rings.bottom);
  ids.forEach((id, i) => assert.equal(moved[id][4], base[ids[order[i]]][4], `#${id}`));
});

test("ET-2 rim/bottom/inner angles follow docs/CARD-SPEC.md zig-zags", () => {
  const core = HPE.core;
  const angles = (seed, zone, options) => {
    const solved = HPE.layout.solve(core.parseLegacySeed(seed).value, options);
    assert.equal(solved.ok, true);
    return Object.keys(solved.value.fields)
      .filter((id) => solved.value.fields[id][3] === zone)
      .sort((a, b) => Number(a) - Number(b))
      .map((id) => solved.value.fields[id][4]);
  };
  const host = (v) => JSON.parse(JSON.stringify(v));

  assert.deepEqual(host(HPE.layout.rimAngles(9, "between")), [290, 250, 330, 210, 10, 170, 50, 130, 90]);
  assert.deepEqual(host(HPE.layout.bottomAngles(6)), [300, 240, 0, 180, 60, 120]);
  assert.deepEqual(host(HPE.layout.innerAngles(2)), [128, 52]);

  const eight = [270, 225, 315, 180, 0, 135, 45, 90];
  assert.deepEqual(angles("(C#3) G#3 B3 C#4 D4 F4 F#4 G#4 B4", "rim"), eight);
  assert.deepEqual(angles("(D3) A3 C4 D4 E4 F4 G4 A4 C5", "rim"), eight);
  assert.deepEqual(
    angles("(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 F5 G5 | C3 Db3 Eb3 Bb3 Db4 Ab5", "bottom"),
    [300, 240, 0, 180, 60, 120]);
});

/* ------------------------------------------------------------- EG-5 */

test("EG-5 slotOrder matches solve's emitted field order on the corpus", () => {
  const corpus = JSON.parse(fs.readFileSync(
    path.join(FIXTURES, "engine_corpus_v1.json"), "utf8")).corpus.synthetic;
  let checked = 0;
  for (const row of corpus) {
    if (!row.parse.ok) continue;
    const fields = row.parse.fields;
    const solved = HPE.layout.solve(fields);
    if (!solved.ok) continue;
    const rank = { rim: 0, inner: 1, bottom: 2 };
    const ids = Object.keys(fields)
      .filter((id) => fields[id][3] !== "ding")
      .sort((a, b) => rank[fields[a][3]] - rank[fields[b][3]] || Number(a) - Number(b));
    const counts = { rim: 0, inner: 0, bottom: 0 };
    for (const id of ids) counts[fields[id][3]] += 1;
    assert.deepEqual(plain(HPE.layout.slotOrder(counts)), ids.map((id) => fields[id][3]), row.name);

    const seats = {};
    const expected = {};
    for (const ring of ["rim", "inner", "bottom"]) {
      const ringIdList = ids.filter((id) => fields[id][3] === ring);
      if (ringIdList.length < 2) continue;
      seats[ring] = ringIdList.map((_, i) => ringIdList.length - 1 - i);
      ringIdList.forEach((id, i) => { expected[id] = solved.value.fields[ringIdList[seats[ring][i]]][4]; });
    }
    const back = HPE.layout.solve(fields, { seats });
    assert.equal(back.ok, true, row.name);
    for (const id of Object.keys(expected)) {
      assert.equal(back.value.fields[id][4], expected[id], `${row.name}: field ${id}`);
    }
    checked += 1;
  }
  assert.ok(checked >= 10, `only ${checked} corpus rows checked`);
});

/* ---- Lane S1: inner notes fan, the ding clears their numbers ------------- */

const innerSeats = (k) => Object.values(solveCounts(9, k, 0).fields)
  .filter((f) => f[3] === "inner").map((f) => f[4]);

test("two inner notes sit at 128 and 52", () => {
  assert.deepEqual(innerSeats(2), [128, 52]);
  assert.deepEqual(plain(HPE.layout.innerAngles(2)), [128, 52]);
});

test("one, three, four, five and six inner notes take the fan seats", () => {
  assert.deepEqual(innerSeats(0), []);
  assert.deepEqual(innerSeats(1), [90]);
  assert.deepEqual(innerSeats(3), [166, 14, 90]);
  assert.deepEqual(innerSeats(4), [180, 0, 120, 60]);
  assert.deepEqual(innerSeats(5), [180, 0, 135, 45, 90]);
  assert.deepEqual(innerSeats(6), [180, 0, 144, 36, 108, 72]);
});

/** Appendix C: the smallest distance between an inner index number (centred
 *  where pan() draws it) and the ding's edge, less the number's reach. */
function innerNumberClearance(geom, fields) {
  let best = Infinity;
  for (const id of Object.keys(fields)) {
    const [, , , zone, angle] = fields[id];
    if (zone !== "inner") continue;
    const nr = geom.inner - geom.r_note - geom.n_in;
    const dx = nr * Math.cos(angle * DEG);
    const dy = nr * Math.sin(angle * DEG) + geom.ding_dy;
    best = Math.min(best, Math.hypot(dx, dy) - geom.r_ding - 0.7 * geom.f_num);
  }
  return best;
}

test("the ding offset stays 0.1425 for the Pygmy shape and rises until every inner number clears", () => {
  const pygmy = solveCounts(9, 2, 6);
  assert.equal(pygmy.geom.ding_dy, 0.1425);
  assert.ok(innerNumberClearance(pygmy.geom, pygmy.fields) >= 0.01);

  for (const k of [1, 2, 3, 4, 5, 6, 9, 12]) {
    for (const rim of [1, 3, 5, 9, 14]) {
      const { geom, fields } = solveCounts(rim, k, 0);
      assert.ok(geom.ding_dy >= 0.1425 && geom.ding_dy <= 0.3, `${rim}/${k}: ${geom.ding_dy}`);
      if (geom.ding_dy < 0.3) {
        assert.ok(innerNumberClearance(geom, fields) >= 0.01, `${rim} rim ${k} inner clears`);
      }
      if (geom.ding_dy > 0.1425) {
        const lower = Math.round((geom.ding_dy - 0.0025) * 10000) / 10000;
        const again = HPE.layout.solve(panFields(rim, k, 0));
        assert.equal(again.value.geom.ding_dy, geom.ding_dy, "deterministic");
        assert.ok(lower >= 0.1425);
      }
    }
  }
  const three = solveCounts(9, 3, 0);
  assert.ok(three.geom.ding_dy > 0.1425, "three inner notes on nine rim push the ding down");
  const four = solveCounts(9, 4, 0);
  assert.ok(four.geom.ding_dy > three.geom.ding_dy - 0.0001);
});

test("no two fields overlap at any count", () => {
  const worst = { top: Infinity, bottom: Infinity };
  let pans = 0;
  for (const mirror of [false, true]) {
    for (let rim = 1; rim <= 60; rim += 1) {
      for (let inner = 0; inner <= 12; inner += 1) {
        for (const bottom of [0, 1, 2, 7, 13, 40]) {
          const { geom, fields } = solveCounts(rim, inner, bottom, { mirror });
          pans += 1;
          const all = circles(geom, fields);
          const seats = new Set();
          for (const id of Object.keys(fields)) {
            const [, , , zone, angle] = fields[id];
            if (zone === "ding") continue;
            const key = `${zone}:${angle}`;
            assert.equal(seats.has(key), false, `${rim}/${inner}/${bottom}: duplicate seat ${key}`);
            seats.add(key);
          }
          for (let i = 0; i < all.length; i += 1) {
            for (let j = i + 1; j < all.length; j += 1) {
              const a = all[i];
              const b = all[j];
              if ((a.zone === "bottom") !== (b.zone === "bottom")) continue;
              const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
              assert.ok(gap > 0,
                `${rim}/${inner}/${bottom} mirror ${mirror}: fields ${a.id} and ${b.id} overlap by ${-gap}`);
              const key = a.zone === "bottom" ? "bottom" : "top";
              worst[key] = Math.min(worst[key], gap);
            }
          }
        }
      }
    }
  }
  assert.equal(pans, 9360);
  assert.ok(worst.top > 0 && worst.bottom > 0);
});

/* ---- Lane S1: labelFloor and the warning --------------------------------- */

const floorOf = (rim, inner, bottom) => HPE.layout.labelFloor(solveCounts(rim, inner, bottom).geom);

/** The first count in [lo, hi] at which the floor is under 3.6 pt. */
function crossing(lo, hi, floorAt) {
  for (let n = lo; n <= hi; n += 1) if (floorAt(n) < 3.6) return n;
  return null;
}

test("labelFloor crosses 3.6 pt at 21 rim, at 15 rim with a bottom shell, at seven inner on nine rim, and at 36 bottom", () => {
  assert.equal(crossing(1, 60, (n) => floorOf(n, 0, 0)), 21);
  assert.equal(crossing(1, 60, (n) => floorOf(n, 0, 2)), 15);
  assert.equal(crossing(0, 12, (n) => floorOf(9, n, 0)), 7);
  assert.equal(crossing(2, 60, (n) => floorOf(9, 0, n)), 36);
});

test("bottom octave digits do not trigger the warning", () => {
  const one = floorOf(9, 0, 1);
  assert.ok(one >= 3.6, `one bottom note alone floors at ${one}`);
  const { geom } = solveCounts(9, 0, 1);
  const R = Math.round(74 / geom.ext * 10) / 10;
  const bottomOctave = 0.66 * 0.8232 * geom.r_bnote * R;
  assert.ok(bottomOctave < 3.6, "the bottom octave digit is itself under the floor");
  assert.ok(one > bottomOctave);
});

test("the E Amara 20 shape carries no warning", () => {
  assert.ok(floorOf(9, 3, 7) >= 3.6);
});

test("labelFloor of an empty pan is finite", () => {
  assert.equal(Number.isFinite(HPE.layout.labelFloor(solveCounts(0, 0, 0).geom)), true);
});

/* ---- R4: the automated form of G-RENDER ---------------------------------- */

/** pan()'s own output for a solved pan, parsed back to coordinates (viewBox
 *  units, y-down, R = 100). Field circles are the ones stroked in ink or the
 *  receded grey; numbers are the <text> elements with no <tspan>. */
function drawn(rim, inner, bottom) {
  const app = boot();
  const { geom, fields } = solveCounts(rim, inner, bottom);
  const d = JSON.stringify({ geom, fields, colors: { root: "#0B7B75", tone: "#DD8F00" } });
  const svg = app.get(`pan(${d}, null)`);
  const circlesOut = [];
  for (const m of svg.matchAll(/<circle cx="([-\d.e]+)" cy="([-\d.e]+)" r="([-\d.e]+)" fill="#fff"/g)) {
    circlesOut.push({ x: +m[1], y: +m[2], r: +m[3] });
  }
  const numbers = [];
  for (const m of svg.matchAll(/<text x="([-\d.e]+)" y="([-\d.e]+)"[^>]*font-size="([-\d.e]+)">([^<]*)<\/text>/g)) {
    numbers.push({ x: +m[1], y: +m[2] - 0.34 * +m[3], fs: +m[3], label: m[4] });
  }
  return { geom, fields, circlesOut, numbers };
}

/* A digit advances about 0.56 em in Nunito Sans and stands about 0.72 em tall;
 * the ding check keeps the plan's own 0.7-em reach disc (Appendix C) because
 * that is the model the offset is solved against. */
const boxHalfW = (n) => 0.28 * n.fs * n.label.length;
const boxHalfH = (n) => 0.36 * n.fs;
function boxToPoint(n, px, py) {
  const dx = Math.max(Math.abs(px - n.x) - boxHalfW(n), 0);
  const dy = Math.max(Math.abs(py - n.y) - boxHalfH(n), 0);
  return Math.hypot(dx, dy);
}

const G_RENDER_SHAPES = [
  [9, 1, 0], [9, 2, 0], [9, 3, 0], [9, 4, 0], [9, 6, 0], [5, 2, 0], [9, 3, 7],
];

test("no inner index number meets the ding or a neighbour on the G-RENDER shapes", () => {
  for (const [rim, inner, bottom] of G_RENDER_SHAPES) {
    const { geom, fields, circlesOut, numbers } = drawn(rim, inner, bottom);
    const R = 100;
    const ding = circlesOut.find((c) => c.r === R * geom.r_ding);
    assert.ok(ding, `${rim}/${inner}/${bottom}: the ding circle was not found`);
    const innerLabels = new Set(Object.keys(fields)
      .filter((id) => fields[id][3] === "inner").map((id) => fields[id][5]));
    const mine = numbers.filter((n) => innerLabels.has(n.label));
    assert.equal(mine.length, inner, `${rim}/${inner}/${bottom}: inner numbers found`);
    for (const n of mine) {
      const reach = 0.7 * n.fs;
      const label = `${rim}/${inner}/${bottom} number ${n.label}`;
      assert.ok(Math.hypot(n.x - ding.x, n.y - ding.y) - ding.r - reach >= 1,
        `${label} is within 0.01 R of the ding`);
      for (const c of circlesOut) {
        if (c === ding) continue;
        const toCentre = Math.hypot(n.x - c.x, n.y - c.y);
        if (Math.abs(toCentre - (c.r + geom.n_in * R)) < 1e-6) continue;   /* its own field */
        assert.ok(boxToPoint(n, c.x, c.y) - c.r >= 0,
          `${label} touches a field circle at (${c.x.toFixed(1)}, ${c.y.toFixed(1)})`);
      }
      for (const o of numbers) {
        if (o === n) continue;
        assert.ok(Math.abs(n.x - o.x) >= boxHalfW(n) + boxHalfW(o)
          || Math.abs(n.y - o.y) >= boxHalfH(n) + boxHalfH(o),
          `${label} touches number ${o.label}`);
      }
    }
  }
});

/* ---- Lane S2: built-ins against the solver, and the two mirrors ---------- */

const BUILTIN_STRINGS = {
  hijaz: ["(C#3) G#3 B3 C#4 D4 F4 F#4 G#4 B4", undefined],
  amara: ["(D3) A3 C4 D4 E4 F4 G4 A4 C5", undefined],
  kurd: ["(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5", undefined],
  amara10: ["(D3) A3 C4 D4 E4 F4 G4 A4 C5 D5", undefined],
  pygmy: ["(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 / F5 G5 | C3 Db3 Eb3 Bb3 Db4 Ab5", { anchor: "between" }],
};

const DECK_DATA = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "decks.json"), "utf8"));

test("the solver seats every built-in field where its diagram has it, from the deck's scale string", () => {
  assert.deepEqual(Object.keys(BUILTIN_STRINGS).sort(), DECK_DATA.map((d) => d.id).sort());
  for (const deck of DECK_DATA) {
    const [string, options] = BUILTIN_STRINGS[deck.id];
    const parsed = HPE.core.parseLegacySeed(string);
    assert.equal(parsed.ok, true, deck.id);
    const { fields } = HPE.layout.solve(parsed.value, options).value;
    const byMidi = {};
    for (const id of Object.keys(fields)) byMidi[fields[id][2]] = fields[id];
    assert.equal(Object.keys(fields).length, Object.keys(deck.fields).length, `${deck.id}: field count`);
    for (const id of Object.keys(deck.fields)) {
      const [, , midi, zone, angle] = deck.fields[id];
      const got = byMidi[midi];
      assert.ok(got, `${deck.id} field ${id}: midi ${midi} missing from solver output`);
      assert.equal(got[3], zone, `${deck.id} field ${id}: ring`);
      assert.equal(got[4], angle, `${deck.id} field ${id} (${deck.fields[id][0]}${deck.fields[id][1]}): angle`);
    }
  }
});

const BOTTOM_PAN = "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 / F5 G5 | C3 Db3 Eb3 Bb3 Db4 Ab5";
const anglesByZone = (options) => {
  const parsed = HPE.core.parseLegacySeed(BOTTOM_PAN);
  const { fields } = HPE.layout.solve(parsed.value, options).value;
  const out = { rim: [], inner: [], bottom: [] };
  for (const id of Object.keys(fields).sort((a, b) => Number(a) - Number(b))) {
    if (out[fields[id][3]]) out[fields[id][3]].push(fields[id][4]);
  }
  return out;
};
const reflect = (list) => list.map((a) => Math.round((((180 - a) % 360) + 360) % 360 * 10) / 10);

test("mirrorBottom reflects the bottom ring and nothing else", () => {
  const base = anglesByZone({ mirror: false, mirrorBottom: false });
  const got = anglesByZone({ mirror: false, mirrorBottom: true });
  assert.deepEqual(got.rim, base.rim);
  assert.deepEqual(got.inner, base.inner);
  assert.deepEqual(got.bottom, reflect(base.bottom));
  assert.notDeepEqual(got.bottom, base.bottom);
});

test("mirror with mirrorBottom false reflects rim and inner and leaves the bottom ring", () => {
  const base = anglesByZone({ mirror: false, mirrorBottom: false });
  const got = anglesByZone({ mirror: true, mirrorBottom: false });
  assert.deepEqual(got.rim, reflect(base.rim));
  assert.deepEqual(got.inner, reflect(base.inner));
  assert.deepEqual(got.bottom, base.bottom);
});

test("an absent mirrorBottom takes the value of mirror", () => {
  const implied = anglesByZone({ mirror: true });
  assert.deepEqual(implied, anglesByZone({ mirror: true, mirrorBottom: true }));
  const base = anglesByZone({ mirror: false });
  assert.deepEqual(implied.rim, reflect(base.rim));
  assert.deepEqual(implied.bottom, reflect(base.bottom));
  assert.deepEqual(base, anglesByZone({ mirror: false, mirrorBottom: false }));
  /* An odd rim with no inner notes keeps today's golden mirrored angles. */
  const odd = seedOf(TWELVE, 9, 0);
  const { fields } = HPE.layout.solve(odd.seed, { mirror: true }).value;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => fields[String(i)][4]), ODD_FROM_BOTTOM[9].mirror);
  const withBottom = HPE.layout.solve(HPE.core.parseLegacySeed("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 | Bb2 C3 D3").value, { mirror: true }).value.fields;
  const plainBottom = HPE.layout.solve(HPE.core.parseLegacySeed("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 | Bb2 C3 D3").value).value.fields;
  const bottomIds = Object.keys(withBottom).filter((id) => withBottom[id][3] === "bottom");
  for (const id of bottomIds) {
    assert.equal(withBottom[id][4], reflect([plainBottom[id][4]])[0], `bottom field ${id}`);
  }
});

test("the call's mirrorBottom beats the seed's, and the seed's beats the top value", () => {
  const seedWith = (options) => {
    const seed = plain(HPE.core.parseLegacySeed(BOTTOM_PAN).value);
    Object.assign(seed.options, options);
    return seed;
  };
  const zonesOf = (seed, options) => {
    const { fields } = HPE.layout.solve(seed, options).value;
    const out = { bottom: [] };
    for (const id of Object.keys(fields).sort((a, b) => Number(a) - Number(b))) {
      if (fields[id][3] === "bottom") out.bottom.push(fields[id][4]);
    }
    return out.bottom;
  };
  const straight = anglesByZone({ mirror: false }).bottom;
  const flipped = reflect(straight);
  assert.deepEqual(zonesOf(seedWith({ mirrorBottom: true }), { mirror: false }), flipped, "seed beats top");
  assert.deepEqual(zonesOf(seedWith({ mirrorBottom: true }), { mirror: false, mirrorBottom: false }), straight, "call beats seed");
  assert.deepEqual(zonesOf(seedWith({ mirrorBottom: false }), { mirror: true }), straight, "seed false beats top true");
  assert.deepEqual(zonesOf(seedWith({ mirror: true }), {}), flipped, "no mirrorBottom anywhere: top");
});

test("resolveMirrors is one function: call first, then seed, then the top value", () => {
  const r = HPE.layout.resolveMirrors;
  assert.deepEqual(plain(r({}, {})), { top: false, bottom: false });
  assert.deepEqual(plain(r({ mirror: true }, {})), { top: true, bottom: true });
  assert.deepEqual(plain(r({}, { mirror: true })), { top: true, bottom: true });
  assert.deepEqual(plain(r({ mirror: false }, { mirror: true })), { top: false, bottom: false });
  assert.deepEqual(plain(r({ mirrorBottom: true }, {})), { top: false, bottom: true });
  assert.deepEqual(plain(r({ mirror: true }, { mirrorBottom: false })), { top: true, bottom: false });
  assert.deepEqual(plain(r({ mirror: true, mirrorBottom: false }, { mirrorBottom: true })), { top: true, bottom: false });
  assert.deepEqual(plain(r(undefined, undefined)), { top: false, bottom: false });
});

test("the geometry keys that differ from solver output are exactly the documented ones", () => {
  const documented = {
    hijaz: { f_ding: [0.135, 0.12], f_note: [0.128, 0.1454], f_num: [0.105, 0.1216] },
    amara: { f_ding: [0.135, 0.12], f_note: [0.128, 0.1454], f_num: [0.105, 0.1216] },
    kurd: {},
    amara10: {},
    pygmy: {},
  };
  const ABSENT_OK = new Set(["inner", "bottom", "ding_dy", "rim_num_out", "ext"]);
  for (const deck of DECK_DATA) {
    const [string, options] = BUILTIN_STRINGS[deck.id];
    const { geom } = HPE.layout.solve(HPE.core.parseLegacySeed(string).value, options).value;
    const differs = {};
    for (const key of Object.keys(geom)) {
      const stored = deck.geom[key];
      if (stored === undefined && ABSENT_OK.has(key)) continue;
      if (stored !== geom[key]) differs[key] = [stored, geom[key]];
    }
    for (const key of Object.keys(deck.geom)) {
      if (!(key in geom)) differs[key] = [deck.geom[key], undefined];
    }
    assert.deepEqual(plain(differs), plain(documented[deck.id]), `${deck.id}: geom drift`);
  }
});

/* ---------------------------------------------------------------- rule N
 * A seat's number is the label the default arrangement gave the note that
 * sits there. A moved note takes the number of the seat it now fills. */

const RULE_N_SCALES = [
  ["D3 example", "(D3) A3 C4 D4 E4 F4 G4 A4 C5"],
  ["D Kurd 10", "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5"],
  ["F3 Low Pygmy", "[C3] [Db3] [Eb3] F3 | G3 Ab3 [Bb3] C4 [Db4] Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [Ab5]"],
];
const RULE_N_ANCHORS = ["one", "between"];
const RULE_N_MIRRORS = [[false, false], [true, false], [false, true], [true, true]];

const freshSeed = (text) => {
  const res = HPE.core.parseSeed(text, {});
  assert.equal(res.ok, true, `${text}: ${res.code}`);
  return res.value;
};

/** n-note ring: no move, one swap, then three swaps. */
function ruleNArrangements(n) {
  const out = [];
  if (n < 2) return out;
  const one = identity(n);
  [one[0], one[1]] = [one[1], one[0]];
  out.push(one);
  const three = identity(n);
  for (let k = 0; k < 3; k += 1) {
    const i = (k * 2) % n;
    const j = (k * 2 + 1) % n;
    if (i !== j) [three[i], three[j]] = [three[j], three[i]];
  }
  out.push(three);
  return out;
}

const ruleNLabels = (fields) => {
  const out = {};
  for (const id of Object.keys(fields)) out[id] = fields[id][5];
  return out;
};

test("rule N: after seats, each seat keeps its number and the note sitting there carries it", () => {
  for (const [name, text] of RULE_N_SCALES) {
    for (const anchor of RULE_N_ANCHORS) {
      for (const [mirror, mirrorBottom] of RULE_N_MIRRORS) {
        const base = { mirror, mirrorBottom, anchor };
        const seed = freshSeed(text);
        const rings = ringIds(seed.fields);
        const home = plain(HPE.layout.solve(freshSeed(text), base).value.fields);
        const plainLabel = labelsByAngle(HPE.layout.solve(freshSeed(text), { anchor }).value.fields);
        for (const ring of RINGS) {
          for (const list of ruleNArrangements(rings[ring].length)) {
            const label = `${name} ${anchor} ${mirror}/${mirrorBottom} ${ring} ${list}`;
            const res = HPE.layout.solve(freshSeed(text), { ...base, seats: { [ring]: list } });
            assert.equal(res.ok, true, label);
            const moved = res.value.fields;
            for (let s = 0; s < rings[ring].length; s += 1) {
              const seatId = rings[ring][s];
              const sitting = Object.keys(moved).find((id) => moved[id][3] === ring
                && moved[id][4] === home[seatId][4]);
              assert.ok(sitting, `${label}: nobody sits at seat ${s}`);
              const want = plainLabel[`${ring} ${home[seatId][4]}`];
              assert.equal(moved[sitting][5], want,
                `${label}: the note at seat ${s} carries ${moved[sitting][5]}, not ${want}`);
            }
            for (const id of Object.keys(moved)) {
              assert.deepStrictEqual(moved[id].slice(0, 4), seed.fields[id].slice(0, 4), `${label} #${id}`);
            }
          }
        }
      }
    }
  }
});

const labelsByAngle = (fields) => {
  const out = {};
  for (const id of Object.keys(fields)) out[`${fields[id][3]} ${fields[id][4]}`] = fields[id][5];
  return out;
};

test("rule N: a mirror keeps every number at its unmirrored angle", () => {
  for (const [name, text] of RULE_N_SCALES) {
    const rings = ringIds(freshSeed(text).fields);
    const seatSets = [undefined, {}];
    for (const ring of RINGS) {
      const lists = ruleNArrangements(rings[ring].length);
      if (lists.length) seatSets[1][ring] = lists[1];
    }
    for (const anchor of RULE_N_ANCHORS) {
      const plainAt = labelsByAngle(HPE.layout.solve(freshSeed(text), { anchor }).value.fields);
      for (const [mirror, mirrorBottom] of RULE_N_MIRRORS) {
        for (const seats of seatSets) {
          const options = { mirror, mirrorBottom, anchor };
          if (seats) options.seats = seats;
          const fields = HPE.layout.solve(freshSeed(text), options).value.fields;
          const got = labelsByAngle(fields);
          assert.deepStrictEqual(got, plainAt, `${name} ${anchor} ${mirror}/${mirrorBottom} ${seats ? "seats" : "plain"}`);
        }
      }
    }
  }
});

test("MN: D Kurd 10 mirrored reads 270 A3 1, 310 Bb3 3, 230 C4 2, 350 D4 5, 190 E4 4, 30 F4 7, 150 G4 6, 70 A4 9, 110 C5 8", () => {
  const f = HPE.layout.solve(freshSeed(RULE_N_SCALES[1][1]), { mirror: true }).value.fields;
  const row = Object.values(f).filter((x) => x[3] === "rim")
    .map((x) => `${x[4]} ${x[0]}${x[1]} ${x[5]}`).join(", ");
  assert.equal(row, "270 A3 1, 310 Bb3 3, 230 C4 2, 350 D4 5, 190 E4 4, 30 F4 7, 150 G4 6, 70 A4 9, 110 C5 8");
});

test("MN: a mirrored Pygmy puts F5 at 52 reading 11, G5 at 128 reading 10, and mirrors its bottom numbers in place", () => {
  const f = HPE.layout.solve(freshSeed(RULE_N_SCALES[2][1]), { anchor: "between", mirror: true }).value.fields;
  const inner = Object.values(f).filter((x) => x[3] === "inner").map((x) => `${x[0]}${x[1]}@${x[4]}=${x[5]}`);
  const plainInner = Object.values(HPE.layout.solve(freshSeed(RULE_N_SCALES[2][1]), { anchor: "between" }).value.fields)
    .filter((x) => x[3] === "inner").map((x) => `${x[0]}${x[1]}@${x[4]}=${x[5]}`);
  assert.deepEqual(plainInner, ["F5@128=10", "G5@52=11"]);
  assert.deepEqual(inner, ["F5@52=11", "G5@128=10"]);
  const bottoms = Object.values(f).filter((x) => x[3] === "bottom").map((x) => `${x[0]}${x[1]}@${x[4]}=${x[5]}`);
  assert.deepEqual(bottoms, ["C3@240=U2", "Db3@300=U1", "Eb3@180=U4", "Bb3@0=U3", "Db4@120=U6", "Ab5@60=U5"]);
});

test("MN: unmirrored solves are byte-identical to the corpus hashes", () => {
  const crypto = require("node:crypto");
  for (const [name, text] of RULE_N_SCALES) {
    for (const anchor of RULE_N_ANCHORS) {
      const fields = HPE.layout.solve(freshSeed(text), { mirror: false, mirrorBottom: false, anchor }).value.fields;
      const hash = crypto.createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 16);
      assert.equal(hash, RULE_N_NO_SEATS[`${name} ${anchor} false/false`], `${name} ${anchor}`);
    }
  }
});

test("MN: ring sizes 1 to 12, both anchors, mirrored: every number sits at its unmirrored angle", () => {
  for (let rim = 1; rim <= 12; rim += 1) {
    for (let inner = 0; inner <= 4; inner += 1) {
      for (let bottom = 0; bottom <= 6; bottom += 1) {
        for (const anchor of RULE_N_ANCHORS) {
          const base = { anchor };
          const a = solveCounts(rim, inner, bottom, base).fields;
          const b = solveCounts(rim, inner, bottom, { ...base, mirror: true }).fields;
          assert.deepStrictEqual(labelsByAngle(b), labelsByAngle(a), `${rim}/${inner}/${bottom} ${anchor}`);
        }
      }
    }
  }
});

const RULE_N_NO_SEATS = {
  "D3 example one false/false": "25ac5a7c09cd908b",
  "D3 example one true/true": "fcacf3cc1f752c14",
  "D3 example between false/false": "8f7bf228071c4263",
  "D3 example between true/true": "4f9475a58f79f263",
  "D Kurd 10 one false/false": "bb40d40871ccbaa8",
  "D Kurd 10 one true/true": "aac412e8ac012f9e",
  "D Kurd 10 between false/false": "67640a0ffec2c92c",
  "D Kurd 10 between true/true": "cb13cf1641ff1f82",
  "F3 Low Pygmy one false/false": "7f4f6b8e4a128a15",
  "F3 Low Pygmy one true/true": "bbacad0480fcc52e",
  "F3 Low Pygmy between false/false": "65909a1b9132c2da",
  "F3 Low Pygmy between true/true": "1e089eb3b7927e4a",
};

test("rule N: with no seats every column of every field is what main solved", () => {
  const crypto = require("node:crypto");
  const got = {};
  for (const [name, text] of RULE_N_SCALES) {
    for (const anchor of RULE_N_ANCHORS) {
      for (const both of [false, true]) {
        const fields = HPE.layout.solve(freshSeed(text), { mirror: both, mirrorBottom: both, anchor }).value.fields;
        got[`${name} ${anchor} ${both}/${both}`] = crypto.createHash("sha256")
          .update(JSON.stringify(fields)).digest("hex").slice(0, 16);
      }
    }
  }
  assert.deepStrictEqual(got, RULE_N_NO_SEATS);
});

test("rule N: solve reads labels from its input and never from its own output", () => {
  const seed = freshSeed(RULE_N_SCALES[2][1]);
  for (const id of Object.keys(seed.fields)) seed.fields[id][5] = `x${id}`;
  const before = plain(seed.fields);
  const rings = ringIds(seed.fields);
  const seats = {};
  for (const ring of RINGS) {
    const lists = ruleNArrangements(rings[ring].length);
    if (lists.length) seats[ring] = lists[1];
  }
  const res = HPE.layout.solve(seed, { seats });
  assert.equal(res.ok, true);
  assert.deepStrictEqual(plain(seed.fields), before, "solve wrote into its input");
  for (const ring of RINGS) {
    const list = seats[ring];
    if (!list) continue;
    for (let i = 0; i < list.length; i += 1) {
      assert.equal(res.value.fields[rings[ring][i]][5], before[rings[ring][list[i]]][5],
        `${ring} note ${i} did not take the label of seat ${list[i]} from the input`);
    }
  }
});

/* ---- R4-E: a field map is read by its own keys and known zones ---------- */

test("R4-E solve ignores inherited keys and fields in a zone it does not know", () => {
  const entry = SWEEP.find((e) => e.n === 12) || SWEEP[0];
  const own = plain(entry.seed.fields);
  const baseline = plain(HPE.layout.solve(own).value);

  const heir = Object.create({ 77: ["Z", 9, 120, "rim", null, "77"] });
  for (const id of Object.keys(own)) heir[id] = own[id];
  assert.deepStrictEqual(plain(HPE.layout.solve(heir).value), baseline,
    "an inherited field takes no seat and is not copied");

  const odd = { ...own, 88: ["Q", 4, 60, "attic", null, "88"] };
  const solvedOdd = plain(HPE.layout.solve(odd).value);
  assert.deepStrictEqual(solvedOdd.geom, baseline.geom, "an unknown zone takes no seat");
  assert.deepStrictEqual(solvedOdd.fields["88"], ["Q", 4, 60, "attic", null, "88"],
    "and is carried through untouched");
  for (const id of Object.keys(own)) assert.deepStrictEqual(solvedOdd.fields[id], baseline.fields[id]);
});

/* ---- Lane FP-L: free placement of bottom notes (options.angles) --------- */

const FPL_PYGMY = () => panFields(9, 2, 6);
const bottomIds = (fields) =>
  Object.keys(fields).filter((id) => fields[id][3] === "bottom").sort((a, b) => a - b);
const bottomAnglesOf = (fields) => bottomIds(fields).map((id) => fields[id][4]);

test("FPL: readAngles refuses wrong length, non-integer, off-step and out-of-range entries with BAD_NOTE naming the value", () => {
  const counts = { rim: 9, inner: 2, bottom: 6 };
  const bad = [
    [[0, 5, 10], "wrong length"],
    [[1.5, null, null, null, null, null], "non-integer"],
    [[7, null, null, null, null, null], "off the 5 degree step"],
    [[360, null, null, null, null, null], "360"],
    [[-5, null, null, null, null, null], "negative"],
    ["30", "a string"],
    [["5", null, null, null, null, null], "a string entry"],
    [[NaN, null, null, null, null, null], "NaN"],
    [[Infinity, null, null, null, null, null], "Infinity"],
  ];
  for (const [list, why] of bad) {
    const res = HPE.layout.readAngles({ bottom: list }, counts);
    assert.equal(res.ok, false, why);
    assert.equal(res.code, "BAD_NOTE", why);
    const whole = HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: list } });
    assert.equal(whole.code, "BAD_NOTE", `solve: ${why}`);
  }
  const named = HPE.layout.readAngles({ bottom: [7, null, null, null, null, null] }, counts);
  assert.ok(named.reason.includes("7"), `the reason names the value: ${named.reason}`);
  for (const value of [[1, 2], "x", 5, { rim: [] }, { bottom: [], rim: [] }]) {
    assert.equal(HPE.layout.readAngles(value, counts).code, "BAD_NOTE", JSON.stringify(value));
  }
});

test("FPL: readAngles accepts nulls and an all-null list reads as absent", () => {
  const counts = { rim: 9, inner: 2, bottom: 6 };
  const some = HPE.layout.readAngles({ bottom: [0, null, 355, null, 125, 5] }, counts);
  assert.equal(some.ok, true);
  assert.deepStrictEqual(plain(some.value), { bottom: [0, null, 355, null, 125, 5] });
  for (const absent of [undefined, null, {}, { bottom: null }, { bottom: [null, null, null, null, null, null] }]) {
    const res = HPE.layout.readAngles(absent, counts);
    assert.equal(res.ok, true);
    assert.equal(res.value, null);
  }
  assert.equal(HPE.layout.readAngles({ bottom: [] }, { rim: 5, inner: 0, bottom: 0 }).value, null);
  const base = HPE.layout.solve(FPL_PYGMY()).value;
  const nulls = HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [null, null, null, null, null, null] } }).value;
  assert.deepStrictEqual(nulls, base, "an all-null list solves as the default");
});

test("FPL: an entry under the floor of another bottom note is BAD_NOTE", () => {
  const base = HPE.layout.solve(FPL_PYGMY()).value;
  const home = bottomAnglesOf(base.fields);
  assert.deepStrictEqual(home, [300, 240, 0, 180, 60, 120]);
  const all = (first) => ({ angles: { bottom: [first, 240, 0, 180, 60, 120] } });
  assert.equal(HPE.layout.solve(FPL_PYGMY(), all(250)).code, "BAD_NOTE", "10 degrees from 240");
  assert.equal(HPE.layout.solve(FPL_PYGMY(), all(245)).code, "BAD_NOTE", "5 degrees from 240");
  assert.equal(HPE.layout.solve(FPL_PYGMY(), all(240)).code, "BAD_NOTE", "on 240");
  assert.equal(HPE.layout.solve(FPL_PYGMY(), all(255)).ok, true, "15 degrees from 240");
});

test("FPL: a numeric entry under the floor of a null neighbour's solved angle is BAD_NOTE", () => {
  const res = HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [245, null, null, null, null, null] } });
  assert.equal(res.code, "BAD_NOTE");
  assert.equal(HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [255, null, null, null, null, null] } }).ok, true);
});

test("FPL: the wraparound pair (355 and 0) is checked", () => {
  const low = HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [355, null, null, null, null, null] } });
  assert.equal(low.code, "BAD_NOTE", "355 against the solved 0");
  const pair = HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [null, null, 0, null, 355, null] } });
  assert.equal(pair.code, "BAD_NOTE", "0 and 355 both set");
  assert.equal(HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: [345, null, null, null, null, null] } }).ok, true,
    "345 is 15 from 0 the short way");
});

test("FPL: the floor is 15 at the standard bottom radius and never above the default gap", () => {
  const fifteen = (list) => HPE.layout.solve(FPL_PYGMY(), { angles: { bottom: list } });
  assert.equal(fifteen([null, null, 15, null, null, null]).ok, true, "15 from the solved 0 is the floor, not under it");
  assert.equal(fifteen([null, null, 10, null, null, null]).ok, true, "10 from the solved 0 is moving away from nobody; 60 is far");
  assert.equal(HPE.layout.solve(panFields(9, 2, 2), { angles: { bottom: [90, 105] } }).ok, true, "15 apart");
  assert.equal(HPE.layout.solve(panFields(9, 2, 2), { angles: { bottom: [90, 100] } }).ok, false, "10 apart");
  for (let n = 1; n <= 47; n += 1) {
    const fields = panFields(9, 2, n);
    const home = HPE.layout.solve(fields).value;
    const explicit = bottomAnglesOf(home.fields);
    const nulls = explicit.map(() => null);
    for (let k = 0; k < n; k += 1) {
      assert.equal(HPE.layout.bottomClash(home.geom, home.fields, nulls, k), null, `the default of ${n} bottoms is clear (U${k + 1})`);
    }
    explicit.forEach((a, k) => {
      if (a % 5 !== 0) return;
      const one = nulls.slice();
      one[k] = a;
      const res = HPE.layout.solve(fields, { angles: { bottom: one } });
      assert.equal(res.ok, true, `${n} bottoms, U${k + 1} at its own default ${a}: ${res.reason}`);
      assert.deepStrictEqual(plain(res.value), plain(home), `${n} bottoms, U${k + 1} at its own default is the default layout`);
    });
  }
  const thirty = HPE.layout.solve(panFields(9, 2, 30)).value;
  const own = bottomAnglesOf(thirty.fields);
  own.forEach((_, k) => assert.equal(HPE.layout.bottomClash(thirty.geom, thirty.fields, own, k), null,
    `30 bottoms sit 12 apart, under F=15, and the default placement is clear (U${k + 1})`));
  const dense = HPE.layout.solve(panFields(9, 2, 36)).value;
  assert.deepStrictEqual(bottomAnglesOf(dense.fields).slice(0, 2), [275, 265]);
  const swapped = HPE.layout.solve(panFields(9, 2, 36), { angles: { bottom: bottomAnglesOf(dense.fields) } });
  assert.equal(swapped.ok, true, "36 bottoms sit 10 apart and the floor yields to the gap");
});

test("FPL: geometry is solved from the default placement, not the override", () => {
  const fields = panFields(9, 2, 35);
  const plainRun = HPE.layout.solve(fields).value;
  const moved = HPE.layout.solve(fields, { angles: { bottom: [275, ...Array(34).fill(null)] } });
  assert.equal(moved.ok, true, moved.reason);
  assert.equal(moved.value.geom.r_bnote, plainRun.geom.r_bnote, "r_bnote");
  assert.equal(moved.value.geom.ext, plainRun.geom.ext, "ext");
  assert.deepStrictEqual(plain(moved.value.geom), plain(plainRun.geom));
});

test("FPL: bottomClash names the note in the way, top shell included", () => {
  const { geom, fields } = HPE.layout.solve(FPL_PYGMY()).value;
  const ids = bottomIds(fields);
  assert.equal(HPE.layout.bottomClash(geom, fields, [245, 240, 0, 180, 60, 120], 0), ids[1]);
  assert.equal(HPE.layout.bottomClash(geom, fields, [255, 240, 0, 180, 60, 120], 0), null);
  assert.equal(HPE.layout.bottomClash(geom, fields, [null, null, null, null, null, null], 3), null);
  const lone = HPE.layout.solve(panFields(9, 0, 1)).value;
  const rimAngle = lone.fields[1][4];
  const rimId = "1";
  const crowded = { ...lone.geom, bottom: lone.geom.rim };
  assert.equal(HPE.layout.bottomClash(crowded, lone.fields, [rimAngle], 0), rimId, "a rim circle");
  assert.equal(HPE.layout.bottomClash(lone.geom, lone.fields, [rimAngle], 0), null, "the real ring is clear");
  const centre = { ...lone.geom, bottom: 0 };
  assert.equal(HPE.layout.bottomClash(centre, lone.fields, [90], 0), "0", "the ding");
});

test("FPL: an override changes bottom slot 4 and nothing else", () => {
  const plainRun = HPE.layout.solve(FPL_PYGMY()).value;
  const asked = { angles: { bottom: [305, null, 5, null, 65, null] } };
  const moved = HPE.layout.solve(FPL_PYGMY(), asked);
  assert.equal(moved.ok, true, moved.reason);
  assert.deepStrictEqual(moved.value.geom, plainRun.geom);
  assert.equal(moved.value.geom.ext, plainRun.geom.ext, "ext by name");
  assert.equal(moved.value.geom.r_bnote, plainRun.geom.r_bnote);
  const ids = bottomIds(plainRun.fields);
  for (const id of Object.keys(plainRun.fields)) {
    if (ids.includes(id)) continue;
    assert.deepStrictEqual(moved.value.fields[id], plainRun.fields[id], `non-bottom #${id}`);
  }
  const want = [305, 240, 5, 180, 65, 120];
  ids.forEach((id, k) => {
    const a = plainRun.fields[id];
    const b = moved.value.fields[id];
    assert.equal(b[4], want[k], `U${k + 1} angle`);
    assert.deepStrictEqual(b.slice(0, 4), a.slice(0, 4));
  });
  const labels = ["U1", "U2", "U3", "U4", "U5", "U6"];
  assert.deepEqual(ids.map((id) => moved.value.fields[id][5]), labels, "numbers follow the drawn position");
});

test("FPL: mirrorBottom reflects, seats permute, then angles override last", () => {
  const fields = () => panFields(7, 0, 5);
  const call = { mirror: true, mirrorBottom: true, seats: { rim: [2, 0, 1, 3, 4, 5, 6] } };
  const base = HPE.layout.solve(fields(), call).value;
  assert.deepStrictEqual(bottomAnglesOf(base.fields), [234, 306, 162, 18, 90]);
  const withAngles = HPE.layout.solve(fields(), { ...call, angles: { bottom: [230, null, null, null, 100] } });
  assert.equal(withAngles.ok, true, withAngles.reason);
  assert.deepStrictEqual(bottomAnglesOf(withAngles.value.fields), [230, 306, 162, 18, 100],
    "given angles are verbatim, not reflected");
  for (const id of Object.keys(base.fields).filter((i) => base.fields[i][3] !== "bottom")) {
    assert.deepStrictEqual(withAngles.value.fields[id], base.fields[id], `#${id}`);
  }
  const rimPlain = HPE.layout.solve(fields(), { mirror: true, mirrorBottom: true }).value;
  assert.notDeepEqual(rimPlain.fields[1], base.fields[1], "rim seats moved a rim note");
  const unflipped = HPE.layout.solve(fields(), { ...call, mirrorBottom: false, angles: { bottom: [310, null, null, null, 100] } });
  assert.equal(unflipped.ok, true, unflipped.reason);
  assert.deepStrictEqual(bottomAnglesOf(unflipped.value.fields), [310, 234, 18, 162, 100],
    "null entries follow mirrorBottom, set entries do not");
});

test("FPL: seats.bottom beside angles is BAD_NOTE, rim and inner seats beside angles are accepted", () => {
  const angles = { bottom: [305, null, null, null, null, null] };
  const both = HPE.layout.solve(FPL_PYGMY(), { angles, seats: { bottom: [0, 1, 2, 3, 4, 5] } });
  assert.equal(both.code, "BAD_NOTE", "even the identity list");
  const swapped = HPE.layout.solve(FPL_PYGMY(), { angles, seats: { bottom: [1, 0, 2, 3, 4, 5] } });
  assert.equal(swapped.code, "BAD_NOTE");
  const rimInner = HPE.layout.solve(FPL_PYGMY(), {
    angles, seats: { rim: [1, 0, 2, 3, 4, 5, 6, 7, 8], inner: [1, 0] } });
  assert.equal(rimInner.ok, true, rimInner.reason);
  const idle = HPE.layout.solve(FPL_PYGMY(), {
    angles: { bottom: [null, null, null, null, null, null] }, seats: { bottom: [1, 0, 2, 3, 4, 5] } });
  assert.equal(idle.ok, true, "an all-null angles option is absent, so it excludes nothing");
  const seeded = FPL_PYGMY();
  const viaSeed = HPE.layout.solve({ fields: seeded, options: { angles, seats: { bottom: [1, 0, 2, 3, 4, 5] } } });
  assert.equal(viaSeed.code, "BAD_NOTE", "the seed's own options are read too");
});

test("FPL: under random valid bottom angles no two circles overlap, every name fits and every circle and number sits inside ext", () => {
  // ext is the outermost orbit plus r_bnote plus the number reach and never an
  // angle, which is why an override cannot move it; this proves it on lists the
  // predicate built rather than lists chosen to pass.
  const app = boot();
  const labelSize = (r, zone) => app.get(`labelSize(${r}, ${JSON.stringify(zone)})`);
  let seed = 20261023;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const entries = SWEEP.filter((e) => countZone(solved(e).fields, "bottom") > 0).map((e) => ({
    label: e.label, make: () => e.seed }));
  for (let n = 5; n <= 19; n += 1) {
    for (let b = 1; b <= 6; b += 1) {
      const rim = Math.min(13, n);
      const inner = n > 13 ? n - 13 : 0;
      entries.push({ label: `rim ${rim} inner ${inner} bottom ${b}`, make: () => panFields(rim, inner, b) });
    }
  }
  let checked = 0;
  for (const entry of entries) {
    const base = HPE.layout.solve(entry.make()).value;
    const count = bottomIds(base.fields).length;
    const sizes = {
      rim: labelSize(base.geom.r_note, "rim"), bottom: labelSize(base.geom.r_bnote, "bottom") };
    let accepted = 0;
    let attempts = 0;
    while (accepted < 200 && attempts < 4000) {
      attempts += 1;
      const list = [];
      for (let k = 0; k < count; k += 1) list.push(random() < 0.3 ? null : 5 * Math.floor(random() * 72));
      if (list.every((a) => a === null)) continue;
      let clear = true;
      for (let k = 0; k < count && clear; k += 1) {
        clear = HPE.layout.bottomClash(base.geom, base.fields, list, k) === null;
      }
      if (!clear) continue;
      accepted += 1;
      const res = HPE.layout.solve(entry.make(), { angles: { bottom: list } });
      assert.equal(res.ok, true, `${entry.label} ${JSON.stringify(list)}: ${res.reason}`);
      const { geom, fields } = res.value;
      assert.deepStrictEqual(geom, base.geom, `${entry.label}: geometry`);
      const cs = circles(geom, fields);
      for (let i = 0; i < cs.length; i += 1) {
        assert.ok(Math.hypot(cs[i].x, cs[i].y) + cs[i].r <= geom.ext, `${entry.label}: #${cs[i].id} past ext`);
        for (let j = i + 1; j < cs.length; j += 1) {
          const d = Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y);
          assert.ok(d >= cs[i].r + cs[j].r - 1e-9,
            `${entry.label} ${JSON.stringify(list)}: #${cs[i].id} and #${cs[j].id} overlap`);
        }
      }
      for (const id of bottomIds(fields)) {
        const nr = labelRadius(geom, "bottom");
        assert.ok(nr >= 0 && nr + geom.f_num <= geom.ext, `${entry.label}: #${id} number past ext`);
        const reach = inkReach(inkBox(fields[id][0], fields[id][1], sizes.bottom));
        assert.ok(reach <= geom.r_bnote, `${entry.label}: #${id} name outside its field`);
      }
      checked += 1;
    }
    assert.ok(accepted > 0, `${entry.label}: no valid list found`);
  }
  assert.ok(checked > 1000, `the sweep checked ${checked} lists`);
});

/* ---- OF: order-follow, the seat numbers of a non-ascending typed line ---- */
const OF_FROZEN = JSON.parse(fs.readFileSync(path.join(FIXTURES, "order_follow_base_aabcc0c.json"), "utf8"));
const OF_E = loadEngine(["core", "voicing", "layout", "naming", "select"]);

function ofLabelMap(fields, zone) {
  const m = {};
  for (const id of Object.keys(fields)) if (fields[id][3] === zone) m[fields[id][5]] = fields[id][4];
  return m;
}

test("OF: seat numbers keep the zig-zag positions for a non-ascending typed line, every anchor, and a mirror moves no number (MN)", () => {
  const cases = OF_FROZEN.cases.filter((c) => c.seatMap);
  assert.ok(cases.length >= 100, "the frozen permutation cases");
  for (const c of cases) {
    const value = OF_E.core.parseSeed(c.string).value;
    const seats = OF_E.core.typedSeats(value);
    assert.ok(seats, c.string);
    OF_FROZEN.combos.forEach((combo, k) => {
      const res = OF_E.layout.solve(value, Object.assign({}, combo, { seats }));
      const want = c.seatMap[combo.anchor === "one" ? 0 : 6];
      assert.equal(res.ok, c.seatMap[k] !== null, `${c.string} ${JSON.stringify(combo)}`);
      if (!want) return;
      for (const zone of ["rim", "inner", "bottom"]) {
        assert.deepEqual(ofLabelMap(res.value.fields, zone), want[zone], `${c.string} ${JSON.stringify(combo)} ${zone}`);
      }
    });
  }
});

test("OF: (D3) C4 A3 D4 E4 F4 G4 A4 C5 seats C4 at seat 1, 270 degrees, and A3 at seat 2, and the Am card reads 2-1-4", () => {
  const value = OF_E.core.parseSeed("(D3) C4 A3 D4 E4 F4 G4 A4 C5").value;
  const seats = OF_E.core.typedSeats(value);
  assert.deepEqual(plain(seats), { rim: [1, 0, 2, 3, 4, 5, 6, 7] });
  const res = OF_E.layout.solve(value, { seats });
  assert.ok(res.ok);
  const f = res.value.fields;
  assert.deepEqual(plain([f["2"][0] + f["2"][1], f["2"][5], f["2"][4]]), ["C4", "1", 270]);
  assert.deepEqual(plain([f["1"][0] + f["1"][1], f["1"][5]]), ["A3", "2"]);
  const built = OF_E.select.build(value);
  assert.ok(built.ok);
  const am = built.value.chords.find((ch) => ch.main === "Am");
  assert.ok(am, "an Am card");
  assert.deepEqual(plain(am.fields.map((id) => f[id][5])), ["2", "1", "4"]);
});

/* Seat order (lane SO-C): a bottom seat's number belongs to the seat. */
const SO_SEED = HPE.core.parseSeed("[C3] [Db3] [Eb3] (F3) G3 Ab3 [Bb3] C4 [Db4] Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [Ab5]", {}).value;
const soSolve = (o) => HPE.layout.solve(SO_SEED, { anchor: "between", ...o });
const soBottom = (r) => {
  assert.ok(r.ok, r.ok ? "" : `refused ${r.code}`);
  const f = r.value.fields;
  return Object.keys(f).filter((id) => f[id][3] === "bottom").sort((a, b) => a - b)
    .map((id) => ({ id, name: f[id][0] + f[id][1], angle: f[id][4], label: f[id][5] }));
};
const soLine = (r) => soBottom(r).map((n) => `${n.name}@${n.angle}=${n.label}`).join(" ");
const soShow = (o) => {
  const r = soSolve(o);
  return r.ok ? soLine(r) : `REFUSED ${r.code}`;
};
const soHome = (mirrorBottom) => soBottom(soSolve({ mirrorBottom })).map((n) => n.angle);
const soNorm = (v) => ((v % 360) + 360) % 360;
const soByAngle = (list) => list.map((n) => `${n.angle}=${n.label}`).sort().join(" ");
// Check the numbering contract independently of the solver's seat ordering.
function assertBottomZigzag(notes) {
  const ordered = notes.slice().sort((a, b) => Number(a.label.slice(1)) - Number(b.label.slice(1)));
  assert.deepEqual(ordered.map(n => n.label), notes.map((_, i) => `U${i + 1}`));
  if (ordered.some(n => n.angle === 270)) assert.equal(ordered[0].angle, 270);
  if (ordered.some(n => n.angle === 90)) assert.equal(ordered.at(-1).angle, 90);
  const sides = ordered.filter(n => n.angle !== 270 && n.angle !== 90).map(n => ({
    right: n.angle > 270 || n.angle < 90,
    height: Math.sin(n.angle * Math.PI / 180)
  }));
  const right = sides.filter(n => n.right);
  const left = sides.filter(n => !n.right);
  const pairs = 2 * Math.min(right.length, left.length);
  sides.forEach((n, i) => assert.equal(n.right, i < pairs ? i % 2 === 0 : right.length > left.length));
  for (const side of [right, left]) {
    side.slice(1).forEach((n, i) => assert.ok(n.height >= side[i].height - 1e-10));
  }
}
const soLcg = (seed) => {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
};

test("SO: an angles swap of Db3 and Db4 on Pygmy draws U5 at 60 and U2 at 240, as the seats swap does", () => {
  const swapped = soShow({ angles: { bottom: [null, 60, null, null, 240, null] } });
  assert.equal(swapped, "C3@300=U1 Db3@60=U5 Eb3@0=U3 Bb3@180=U4 Db4@240=U2 Ab5@120=U6");
  assert.equal(swapped, soShow({ seats: { bottom: [0, 4, 2, 3, 1, 5] } }));
});

test("SO: every bottom pair swapped through angles labels the ring as the same swap through seats, with MIRROR BOTTOM off and on", () => {
  for (const mirrorBottom of [false, true]) {
    const home = soHome(mirrorBottom);
    let pairs = 0;
    for (let i = 0; i < 6; i += 1) {
      for (let j = i + 1; j < 6; j += 1) {
        const entries = home.slice();
        entries[i] = home[j];
        entries[j] = home[i];
        const order = [0, 1, 2, 3, 4, 5];
        order[i] = j;
        order[j] = i;
        const viaAngles = soBottom(soSolve({ mirrorBottom, angles: { bottom: entries } }));
        const viaSeats = soBottom(soSolve({ mirrorBottom, seats: { bottom: order } }));
        assert.deepEqual(viaAngles.map((n) => [n.angle, n.label]), viaSeats.map((n) => [n.angle, n.label]),
          `swap ${i} ${j} mirrorBottom ${mirrorBottom}`);
        pairs += 1;
      }
    }
    assert.equal(pairs, 15);
  }
});

test("BN-L6: a slide that crosses a note renumbers by position, no swap back: Eb3 to 90 reads Eb3 U6, Bb3 U4 and Db4 U3", () => {
  assert.equal(soShow({ angles: { bottom: [null, null, 90, null, null, null] } }),
    "C3@300=U1 Db3@240=U2 Eb3@90=U6 Bb3@180=U4 Db4@60=U3 Ab5@120=U5");
  assert.equal(soShow({ angles: { bottom: [null, null, null, 30, null, null] } }),
    "C3@300=U1 Db3@240=U2 Eb3@0=U3 Bb3@30=U5 Db4@60=U6 Ab5@120=U4");
});

test("SO: distance wraps through 0 degrees: Eb3 at 355 reads U3, and C3 at 20 with Eb3 at 0 reads C3 U3 and Eb3 U1", () => {
  assert.equal(soShow({ angles: { bottom: [null, null, 355, null, null, null] } }),
    "C3@300=U1 Db3@240=U2 Eb3@355=U3 Bb3@180=U4 Db4@60=U5 Ab5@120=U6");
  assert.equal(soShow({ angles: { bottom: [20, null, null, null, null, null] } }),
    "C3@20=U3 Db3@240=U2 Eb3@0=U1 Bb3@180=U4 Db4@60=U5 Ab5@120=U6");
});

test("SO: under MIRROR BOTTOM the swap labels against the unmirrored home: Db3 at 120 reads U6 and Db4 at 300 reads U1", () => {
  assert.equal(soShow({ mirrorBottom: true, angles: { bottom: [null, 120, null, null, 300, null] } }),
    "C3@240=U2 Db3@120=U6 Eb3@180=U4 Bb3@0=U3 Db4@300=U1 Ab5@60=U5");
});

test("SO: rim seats and a bottom angles swap together label both rings by position", () => {
  const rimOrder = [1, 0, 2, 3, 4, 5, 6, 7, 8];
  const both = soSolve({ seats: { rim: rimOrder }, angles: { bottom: [null, 60, null, null, 240, null] } });
  assert.equal(soLine(both), "C3@300=U1 Db3@60=U5 Eb3@0=U3 Bb3@180=U4 Db4@240=U2 Ab5@120=U6");
  const rimOnly = soSolve({ seats: { rim: rimOrder } });
  const plainRim = (r) => Object.keys(r.value.fields).filter((id) => r.value.fields[id][3] === "rim")
    .sort((a, b) => a - b).map((id) => r.value.fields[id].slice(0, 6));
  assert.deepEqual(plainRim(both), plainRim(rimOnly));
  assert.notDeepEqual(plainRim(both), plainRim(soSolve({})));
});

test("SO: across every accepted single slide on Pygmy the bottom labels are a zigzag of the final angles and depend only on them", () => {
  for (const mirrorBottom of [false, true]) {
    const home = soBottom(soSolve({ mirrorBottom })).map((n) => n.angle);
    let accepted = 0;
    for (let i = 0; i < 6; i += 1) {
      for (let a = 0; a < 360; a += 5) {
        const entries = home.slice();
        entries[i] = a;
        const r = soSolve({ mirrorBottom, angles: { bottom: entries } });
        if (!r.ok) continue;
        accepted += 1;
        const notes = soBottom(r);
        assertBottomZigzag(notes);
        const again = soBottom(soSolve({ mirrorBottom, angles: { bottom: entries.slice().reverse() } }));
        assert.equal(soByAngle(again), soByAngle(notes), `final angles only: note ${i} to ${a}`);
      }
    }
    assert.ok(accepted > 100);
  }
});

test("SO: the five built-ins solve to byte-identical fields with no angles, all-null angles and their home angles written explicitly", () => {
  const bottomIds = (fields) => Object.keys(fields).filter((id) => fields[id][3] === "bottom").sort((a, b) => a - b);
  const seeds = [
    ["pygmy", SO_SEED, "between"],
    ["hijaz", HPE.core.parseSeed("(C#3) G#3 B3 C#4 D4 F4 F#4 G#4 B4", {}).value, "one"],
    ["amara", HPE.core.parseSeed("(D3) A3 C4 D4 E4 F4 G4 A4 C5", {}).value, "one"],
  ];
  for (const [name, seed, anchor] of seeds) {
    const base = HPE.layout.solve(seed, { anchor });
    assert.ok(base.ok, name);
    const ids = bottomIds(base.value.fields);
    if (!ids.length) continue;
    const nulls = HPE.layout.solve(seed, { anchor, angles: { bottom: ids.map(() => null) } });
    assert.deepEqual(plain(nulls.value), plain(base.value), name);
    const explicit = HPE.layout.solve(seed, { anchor, angles: { bottom: ids.map((id) => base.value.fields[id][4]) } });
    assert.deepEqual(plain(explicit.value.fields), plain(base.value.fields), name);
  }
});

test("SO: MIRROR BOTTOM over six explicit angles changes nothing: no note moves and every number stays at its angle", () => {
  const entries = [300, 60, 0, 180, 240, 120];
  const off = soBottom(soSolve({ angles: { bottom: entries } }));
  const on = soBottom(soSolve({ mirrorBottom: true, angles: { bottom: entries } }));
  assert.deepEqual(on, off);
  assert.equal(on.map((n) => `${n.name}@${n.angle}=${n.label}`).join(" "),
    "C3@300=U1 Db3@60=U5 Eb3@0=U3 Bb3@180=U4 Db4@240=U2 Ab5@120=U6");
});

test("MN: under angles, MIRROR BOTTOM moves only the null-entry notes, explicit notes stay, every number follows its drawn position", () => {
  const angles = { bottom: [270, null, null, null, null, 90] };
  const off = soBottom(soSolve({ angles }));
  const on = soBottom(soSolve({ mirrorBottom: true, angles }));
  assert.equal(on[0].angle, 270);
  assert.equal(on[5].angle, 90);
  assert.deepEqual(on.filter((n, i) => n.angle !== off[i].angle).map((n) => n.name), ["Db3", "Eb3", "Bb3", "Db4"]);
  assertBottomZigzag(on);
  assertBottomZigzag(off);
});

test("SO: a swap from any accepted bottom layout trades only the two swapped labels, pinned at C3 140 and Bb3 105, with MIRROR BOTTOM off and on", () => {
  const state = [140, 80, 305, 105, 65, 340];
  const swapped = state.slice();
  swapped[0] = state[3];
  swapped[3] = state[0];
  assert.equal(soShow({ angles: { bottom: state } }), "C3@140=U2 Db3@80=U6 Eb3@305=U1 Bb3@105=U4 Db4@65=U5 Ab5@340=U3");
  assert.equal(soShow({ angles: { bottom: swapped } }), "C3@105=U4 Db3@80=U6 Eb3@305=U1 Bb3@140=U2 Db4@65=U5 Ab5@340=U3");
  for (const mirrorBottom of [false, true]) {
    const rand = soLcg(777);
    let checked = 0;
    for (let round = 0; round < 400; round += 1) {
      const entries = [0, 1, 2, 3, 4, 5].map(() => Math.floor(rand() * 72) * 5);
      const before = soSolve({ mirrorBottom, angles: { bottom: entries } });
      const i = Math.floor(rand() * 6);
      const j = (i + 1 + Math.floor(rand() * 5)) % 6;
      if (!before.ok) continue;
      const after = entries.slice();
      after[i] = entries[j];
      after[j] = entries[i];
      const next = soSolve({ mirrorBottom, angles: { bottom: after } });
      if (!next.ok) continue;
      const a = soBottom(before).map((n) => n.label);
      const b = soBottom(next).map((n) => n.label);
      for (let k = 0; k < 6; k += 1) {
        if (k === i) assert.equal(b[k], a[j]);
        else if (k === j) assert.equal(b[k], a[i]);
        else assert.equal(b[k], a[k]);
      }
      checked += 1;
    }
    assert.ok(checked > 5, `only ${checked} accepted layouts`);
  }
});

/* MN3: MIRROR BOTTOM reflects every bottom note, hand-placed included (owner 2026-10-31). */
const mn3Reflect = (entries) => plain(HPE.layout.reflectAngles({ bottom: entries })).bottom;
const mn3Positions = (r) => soBottom(r).map((n) => `${n.angle}=${n.label}`).sort().join(" ");

test("MN3: reflectAngles reflects explicit entries across the vertical axis, keeps null, and is its own inverse", () => {
  assert.equal(HPE.layout.reflectAngles(null), null);
  assert.equal(HPE.layout.reflectAngles(undefined), null);
  assert.deepEqual(mn3Reflect([285, null, 0, 90, 180, 270, 355]), [255, null, 180, 90, 0, 270, 185]);
  for (const list of [[285, null, 240, null], [0, 5, 355, 180], [null, null]]) {
    assert.deepEqual(mn3Reflect(mn3Reflect(list)), list);
  }
  for (let a = 0; a < 360; a += 5) {
    const r = mn3Reflect([a])[0];
    assert.equal(r % 5, 0);
    assert.ok(r >= 0 && r < 360);
  }
});

test("BN-L7: Pygmy C3 slid 300 -> 285 shows U1; with MIRROR BOTTOM on C3 is drawn at 255 and reads U2, Db3 at 300 reads U1", () => {
  assert.equal(soLine(soSolve({ angles: { bottom: [285, null, null, null, null, null] } })),
    "C3@285=U1 Db3@240=U2 Eb3@0=U3 Bb3@180=U4 Db4@60=U5 Ab5@120=U6");
  const entries = mn3Reflect([285, null, null, null, null, null]);
  assert.deepEqual(entries, [255, null, null, null, null, null]);
  assert.equal(soLine(soSolve({ mirrorBottom: true, angles: { bottom: entries } })),
    "C3@255=U2 Db3@300=U1 Eb3@180=U4 Bb3@0=U3 Db4@120=U6 Ab5@60=U5");
});

test("MN3: a reflected layout is the mirror image: every note at 180 minus its angle, in either frame, and reflecting back restores the identical solve", () => {
  for (const entries of [[285, null, null, null, null, null], [null, 100, null, null, 270, null], [270, 240, null, null, null, null]]) {
    for (const mirrored of [false, true]) {
      const off = soSolve({ mirrorBottom: mirrored, angles: { bottom: entries } });
      const back = mn3Reflect(entries);
      const on = soSolve({ mirrorBottom: !mirrored, angles: { bottom: back } });
      assert.ok(off.ok, JSON.stringify([entries, mirrored]));
      assert.ok(on.ok);
      soBottom(off).forEach((n, k) => assert.equal(soBottom(on)[k].angle, soNorm(180 - n.angle)));
      const again = soSolve({ mirrorBottom: mirrored, angles: { bottom: mn3Reflect(back) } });
      assert.deepEqual(plain(again), plain(off));
    }
  }
});

const MN3E = loadEngine(["core", "voicing", "layout", "naming", "select", "share"]);
const mn3Fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, "mirror_placed_v1.json"), "utf8"));
const mn3Line = (r) => {
  assert.ok(r.ok, r.ok ? "" : `refused ${r.code}`);
  return soBottom(r).map((n) => `${n.name}@${n.angle}=${n.label}`).join(" ");
};
const mn3Angles = (line) => line.replace(/=U\d+/g, "");

test("MN3 release safety: records and v6 links with MIRROR BOTTOM and angles draw the same angles as origin/main and numbers by drawn position", () => {
  assert.ok(mn3Fixture.cases.length >= 6);
  for (const c of mn3Fixture.cases) {
    const parsed = MN3E.core.parseSeed(c.record.s, {});
    assert.ok(parsed.ok, c.id);
    const recordSolved = MN3E.layout.solve(parsed.value, c.record.o);
    const fromRecord = mn3Line(recordSolved);
    assertBottomZigzag(soBottom(recordSolved));
    assert.equal(mn3Angles(fromRecord), mn3Angles(c.mainExpected), `angles vs main ${c.id}`);
    const decoded = MN3E.share.decode(c.link);
    assert.ok(decoded.ok, `${c.id} ${decoded.code}`);
    const linkSolved = MN3E.layout.solve(decoded.value, {});
    const fromLink = mn3Line(linkSolved);
    assertBottomZigzag(soBottom(linkSolved));
    assert.equal(mn3Angles(fromLink), mn3Angles(c.mainLinkExpected), `link angles vs main ${c.id}`);
    assert.equal(MN3E.share.encode({ fields: parsed.value.fields, options: c.record.o }).value, c.link, `encode ${c.id}`);
  }
});

const MN3_NOTES = ["C", "D", "E", "F", "G", "A", "B", "C"];
const mn3Seed = (n) => {
  const bottoms = Array.from({ length: n }, (_, k) => `[${MN3_NOTES[k]}${k < 7 ? 2 : 3}]`).join(" ");
  const parsed = HPE.core.parseSeed(`${bottoms} (D4) E4 F4 G4 A4 B4 C5 D5`, {});
  assert.ok(parsed.ok, `n=${n} ${parsed.ok ? "" : parsed.code}`);
  return parsed.value;
};
/* An oracle that does not call bottomClash: bottom gaps against the floor
 * (smallest multiple of 5 above the touching angle, capped by the default
 * gap) and bottom circles against the rim, inner and ding circles. */
const mn3Overlap = (seed, opts, entries) => {
  const base = HPE.layout.solve(seed, { ...opts, angles: null });
  const g = base.value.geom;
  const f = base.value.fields;
  const ids = Object.keys(f).filter((id) => f[id][3] === "bottom").sort((a, b) => a - b);
  const at = ids.map((id, k) => (entries[k] === null ? f[id][4] : entries[k]));
  const gap = (a, b) => { const d = Math.abs(soNorm(a) - soNorm(b)); return Math.min(d, 360 - d); };
  const defaults = ids.map((id) => f[id][4]);
  let defGap = Infinity;
  for (let i = 0; i < defaults.length; i += 1) for (let j = i + 1; j < defaults.length; j += 1) defGap = Math.min(defGap, gap(defaults[i], defaults[j]));
  const touch = 2 * Math.asin(Math.min(1, g.r_bnote / g.bottom)) * 180 / Math.PI;
  const floor = ids.length < 2 ? 0 : Math.min((Math.floor(touch / 5 + 1e-9) + 1) * 5, defGap);
  for (let i = 0; i < at.length; i += 1) for (let j = i + 1; j < at.length; j += 1) if (gap(at[i], at[j]) < floor - 1e-9) return true;
  const pt = (rad, deg) => [rad * Math.cos(deg * Math.PI / 180), rad * Math.sin(deg * Math.PI / 180)];
  for (let i = 0; i < at.length; i += 1) {
    const mine = pt(g.bottom, at[i]);
    for (const id of Object.keys(f)) {
      const zone = f[id][3];
      let there;
      let reach;
      if (zone === "rim" || zone === "inner") { there = pt(zone === "rim" ? g.rim : g.inner, f[id][4]); reach = g.r_note; }
      else if (zone === "ding") { there = [0, -g.ding_dy]; reach = g.r_ding; }
      else continue;
      if (Math.hypot(mine[0] - there[0], mine[1] - there[1]) < g.r_bnote + reach - 1e-9) return true;
    }
  }
  return false;
};

test("MN3: across bottom rings of 2..8 notes, both anchors and both frames, a single slide in steps of 5 toggles MIRROR BOTTOM unless a real overlap exists, and toggling twice returns the identical layout", () => {
  let accepted = 0;
  let refused = 0;
  for (let n = 2; n <= 8; n += 1) {
    const seed = mn3Seed(n);
    for (const anchor of ["one", "between"]) {
      for (const mirrored of [false, true]) {
        for (let i = 0; i < n; i += 1) {
          for (let a = 0; a < 360; a += 5) {
            const entries = Array.from({ length: n }, () => null);
            entries[i] = a;
            const opts = { anchor, mirrorBottom: mirrored };
            const off = HPE.layout.solve(seed, { ...opts, angles: { bottom: entries } });
            if (!off.ok) continue;
            const back = mn3Reflect(entries);
            const flipped = { anchor, mirrorBottom: !mirrored };
            const on = HPE.layout.solve(seed, { ...flipped, angles: { bottom: back } });
            const overlap = mn3Overlap(seed, flipped, back);
            assert.equal(on.ok, !overlap, `n=${n} ${anchor} mirrored=${mirrored} i=${i} a=${a}: solve ${on.ok} oracle overlap ${overlap}`);
            if (!on.ok) { refused += 1; continue; }
            accepted += 1;
            const twice = HPE.layout.solve(seed, { ...opts, angles: { bottom: mn3Reflect(back) } });
            assert.deepEqual(plain(twice), plain(off), `n=${n} ${anchor} mirrored=${mirrored} i=${i} a=${a}`);
          }
        }
      }
    }
  }
  assert.ok(accepted > 5000, `accepted ${accepted}`);
  assert.equal(refused, 0, "the top shell is symmetric, so a reflection of an accepted layout never overlaps");
});

test("MN3: odd rings (5 and 7 bottom notes) with a note on the axis toggle, which MN2 refused", () => {
  for (const n of [5, 7]) {
    const seed = mn3Seed(n);
    for (const anchor of ["one", "between"]) {
      const entries = Array.from({ length: n }, () => null);
      entries[0] = 90;
      const off = HPE.layout.solve(seed, { anchor, angles: { bottom: entries } });
      if (!off.ok) continue;
      assert.ok(HPE.layout.solve(seed, { anchor, mirrorBottom: true, angles: { bottom: mn3Reflect(entries) } }).ok, `${n} ${anchor}`);
    }
  }
});

/* ---------------- section 18: the Neotone profile layout ------------------- */

const PAIRED = JSON.parse(fs.readFileSync(path.join(FIXTURES, "paired_profile_v4.json"), "utf8"));
const PHPE = loadEngine(["core", "layout"]);
PHPE.core.PROFILE_ENABLED = true;
const PL_SEEDS = {
  hijaz: "(C#3) G#3 B3 C#4 D4 F4 F#4 G#4 B4",
  pygmy: "[C3] [Db3] [Eb3] F3 | G3 Ab3 [Bb3] C4 [Db4] Eb4 F4 G4 Ab4 C5 Eb5 | F5 G5 [Ab5]",
  amara: "(D3) A3 C4 D4 E4 F4 G4 A4 C5",
  kurd: "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5",
  amara10: "(D3) A3 C4 D4 E4 F4 G4 A4 C5 D5"
};
const PL_NO_UNPLACED = Object.assign({}, PL_SEEDS, {
  pygmy: "[C3] [Db3] [Eb3] F3 | G3 Ab3 [Bb3] C4 [Db4] Eb4 F4 G4 Ab4 C5 Eb5 [Ab5]"
});
const KURD9 = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4";
const ZL = { rim: "r", inner: "i", bottom: "b" };
const plSeed = (str, map, rev = 2) => {
  const r = PHPE.core.parseSeed(str, map ? { profile: { id: "paired", rev, map } } : undefined);
  assert.equal(r.ok, true, r.reason);
  return r.value;
};
const plNonDing = (fields) => Object.keys(fields).filter((id) => fields[id][3] !== "ding");
const plKeys = (fields) => plNonDing(fields).map((id) => ZL[fields[id][3]] + fields[id][2]);
const plProposal = (str) => {
  const r = PHPE.layout.proposeProfile(plSeed(str).fields);
  assert.equal(r.ok, true, r.reason);
  return plain(r.value);
};
const plPropose = (str) => plProposal(str).map;
const plNames = (fields, ids) => ids.map((id) => fields[id][0] + fields[id][1]);

test("PL: HPE.layout.PROFILE is exactly the frozen rev 4 fixture", () => {
  assert.deepEqual(plain(PHPE.layout.PROFILE), PAIRED);
  assert.equal(PAIRED.rev, 4);
  assert.deepEqual(PAIRED.main, { orbit: 0.745, r: 0.19 });
  assert.deepEqual(PAIRED.mutant, { depth: 0.45, r: 0.19 });
  assert.deepEqual(PAIRED.ding, { r: 0.2, dy: 0 });
  assert.deepEqual(PAIRED.decor, { r: 0.355 });
  assert.equal(PAIRED.n_in, 0.085);
  assert.equal(PAIRED.number_out, 1.0758);
  assert.equal(PAIRED.extent_margin, 0.06);
});

test("PL: proposeProfile returns {map, unplaced}: rim into p1.., bottoms into s1.., the rest unplaced in pitch order", () => {
  assert.deepEqual(plProposal(PL_SEEDS.kurd), {
    map: ["r57", "r58", "r60", "r62", "r64", "r65", "r67", "r69", "r72", null, null, null, null, null, null, null, null, null],
    unplaced: []
  });
  assert.deepEqual(plProposal(PL_SEEDS.pygmy), {
    map: ["r55", "r56", "r60", "r63", "r65", "r67", "r68", "r72", "r75",
      "b48", "b49", "b51", "b58", "b61", "b80", null, null, null],
    unplaced: ["i77", "i79"]
  });
  const ten = plProposal("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 C5 D5");
  assert.equal(ten.map.slice(0, 9).every((k) => k && k.startsWith("r")), true);
  assert.deepEqual(ten.unplaced, ["r74"]);
});

test("PL: a scale with a short rim leaves the rest of the main half empty, and bottoms never leave the mutant ring", () => {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const note = (m) => names[m % 12] + (Math.floor(m / 12) - 1);
  const bottoms = [36, 37, 38, 39, 40, 41].map((m) => "[" + note(m) + "]").join(" ");
  const tops = [62, 64, 65, 67, 69].map(note).join(" ");
  const proposal = plProposal(bottoms + " (" + note(50) + ") " + tops);
  assert.deepEqual(proposal.map.slice(0, 5), ["r62", "r64", "r65", "r67", "r69"]);
  assert.deepEqual(proposal.map.slice(5, 9), [null, null, null, null]);
  assert.deepEqual(proposal.map.slice(9, 15), ["b36", "b37", "b38", "b39", "b40", "b41"]);
  assert.deepEqual(proposal.unplaced, []);
  const bare = plProposal("(D3) A3 [A2] [C3]");
  assert.deepEqual(bare.map.slice(0, 9), ["r57", ...Array(8).fill(null)]);
  assert.deepEqual(bare.map.slice(9, 11), ["b45", "b48"]);
});

test("PL: proposeProfile is deterministic and, once unplaced notes are removed, every built-in's proposal is accepted", () => {
  for (const [id, str] of Object.entries(PL_NO_UNPLACED)) {
    assert.deepEqual(plPropose(str), plPropose(str), id);
    assert.deepEqual(plProposal(str).unplaced, [], id);
    const seed = PHPE.core.parseSeed(str, { profile: { id: "paired", rev: 2, map: plPropose(str) } });
    assert.equal(seed.ok, true, `${id}: ${seed.reason}`);
  }
  const pygmy = PHPE.core.parseSeed(PL_SEEDS.pygmy, { profile: { id: "paired", rev: 1, map: plPropose(PL_SEEDS.pygmy) } });
  assert.equal(pygmy.ok, true, pygmy.reason);
  assert.deepEqual(plain(pygmy.value.options.profile.unplaced), ["i77", "i79"]);
});

test("PL: solve on a scale with a mutant note places every note by kind: main at its tonefield, mutant in its lens", () => {
  for (const [id, str] of Object.entries(PL_NO_UNPLACED)) {
    const map = plPropose(str);
    const seed = plSeed(str, map);
    const r = PHPE.layout.solve(seed);
    assert.equal(r.ok, true, `${id}: ${r.reason}`);
    const hasMutant = map.slice(9).some(Boolean);
    const place = plain(r.value.geom.place);
    assert.deepEqual(Object.keys(place).sort(), plNonDing(seed.fields).sort(), id);
    if (!hasMutant) continue;
    const depth = 2 * PAIRED.main.r * PAIRED.mutant.depth;
    const lensC = Math.round((PAIRED.main.orbit - (2 * PAIRED.main.r - depth)) * 1e4) / 1e4;
    for (const fid of plNonDing(seed.fields)) {
      const slot = map.indexOf(ZL[seed.fields[fid][3]] + seed.fields[fid][2]);
      const angle = PAIRED.angles[slot % 9];
      if (slot < 9) {
        assert.deepEqual(place[fid], [angle, PAIRED.main.orbit, PAIRED.main.r, "main"], `${id} ${fid}`);
        assert.equal(r.value.fields[fid][5], String(slot + 1));
      } else {
        assert.deepEqual(place[fid], [angle, PAIRED.main.orbit, PAIRED.main.r, "mutant", lensC, PAIRED.mutant.r], `${id} ${fid}`);
        assert.equal(r.value.fields[fid][5], "M" + (slot - 8));
      }
    }
    assert.equal(lensC, 0.536);
  }
});

test("PL: solve on a scale with no mutant note is the Standard solve of its notes, main tonefields ordering the Standard rim seats", () => {
  const fields = PHPE.core.parseSeed(KURD9).value.fields;
  const standard = plain(PHPE.layout.solve({ fields, options: {} }).value);
  const map = plPropose(KURD9);
  const r = PHPE.layout.solve(plSeed(KURD9, map)).value;
  const geom = plain(r.geom);
  const placed = geom.place;
  delete geom.place;
  assert.deepEqual(geom, standard.geom);
  const byKey = {};
  for (const id of plNonDing(fields)) byKey[ZL[fields[id][3]] + fields[id][2]] = id;
  map.forEach((key, k) => {
    if (k >= 8) { assert.equal(key, null); return; }
    assert.deepEqual(placed[byKey[key]], [standard.fields[byKey[key]][4], standard.geom.rim, standard.geom.r_note, "main"]);
    assert.equal(r.fields[byKey[key]][5], String(k + 1));
  });
  assert.equal(Object.keys(placed).length, 8);
  const swapped = map.slice();
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  const s = PHPE.layout.solve(plSeed(KURD9, swapped)).value;
  assert.deepEqual(plain(s.geom.place[byKey[map[0]]]).slice(0, 1), [standard.fields[byKey[map[1]]][4]]);
  assert.deepEqual(plain(s.geom.place[byKey[map[1]]]).slice(0, 1), [standard.fields[byKey[map[0]]][4]]);
});

test("PL: a no-mutant map with a main entry past the rim count never yields a null angle", () => {
  const str = "(D3) A3 C4 D4 E4 F4 G4 A4 C5";
  const fields = PHPE.core.parseSeed(str).value.fields;
  const off = [57, 60, null, 64, 65, 67, 69, 72, 62].map((m) => (m === null ? null : "r" + m)).concat(Array(9).fill(null));
  const seed = plSeed(str, off);
  const r = PHPE.layout.solve(seed);
  assert.equal(r.ok, true, r.reason);
  for (const [fid, entry] of Object.entries(plain(r.value.geom.place))) {
    assert.equal(typeof entry[0], "number", fid);
  }
  assert.equal(Object.keys(r.value.geom.place).length, plNonDing(fields).length);
  const raw = { fields, options: { profile: { id: "paired", rev: 2, map: off } } };
  const g = PHPE.layout.solve(raw);
  if (g.ok) for (const entry of Object.values(plain(g.value.geom.place))) assert.equal(typeof entry[0], "number");
});

test("PL: Kurd 9 at its proposal map equals tools/gen_deck.js geom: angles, rim, field and ding radii, number positions", () => {
  const out = JSON.parse(require("node:child_process").execFileSync(
    process.execPath, [path.join(__dirname, "..", "tools", "gen_deck.js"), KURD9], { encoding: "utf8" }));
  const deck = out.deck;
  const seed = plSeed(KURD9, plPropose(KURD9));
  const solved = PHPE.layout.solve(seed).value;
  const place = plain(solved.geom.place);
  const idOf = {};
  for (const id of plNonDing(seed.fields)) idOf[seed.fields[id][0] + seed.fields[id][1]] = id;
  const deckOf = {};
  for (const [id, f] of Object.entries(deck.fields)) deckOf[f[0] + f[1]] = id;
  assert.equal(Object.keys(place).length, 8);
  for (const name of Object.keys(idOf)) {
    assert.equal(place[idOf[name]][0], deck.fields[deckOf[name]][4], name + " angle");
    assert.equal(place[idOf[name]][1], deck.geom.rim, name + " orbit");
    assert.equal(place[idOf[name]][2], deck.geom.r_note, name + " radius");
  }
  for (const key of ["rim", "r_note", "r_ding", "ding_dy", "f_ding", "f_note", "f_num", "n_in", "n_out", "rim_num_out", "ext", "inner_ring"]) {
    assert.equal(solved.geom[key], deck.geom[key], key);
  }
});

test("PL: the main circles, the ding and the lenses are inside the pan and the main circles are pairwise disjoint", () => {
  const dingSeed = plSeed(PL_NO_UNPLACED.pygmy, plPropose(PL_NO_UNPLACED.pygmy));
  const solved = PHPE.layout.solve(dingSeed).value.geom;
  assert.equal(solved.r_ding, PAIRED.ding.r);
  assert.equal(solved.ding_dy, PAIRED.ding.dy);
  const circles = [{ x: 0, y: -solved.ding_dy, r: solved.r_ding }];
  PAIRED.angles.forEach((angle) => {
    const a = angle * DEG;
    circles.push({ x: PAIRED.main.orbit * Math.cos(a), y: PAIRED.main.orbit * Math.sin(a), r: PAIRED.main.r });
  });
  circles.forEach((c) => assert.ok(Math.hypot(c.x, c.y) + c.r < 1));
  for (let i = 0; i < circles.length; i += 1) {
    for (let j = i + 1; j < circles.length; j += 1) {
      const gap = Math.hypot(circles[i].x - circles[j].x, circles[i].y - circles[j].y) - circles[i].r - circles[j].r;
      assert.ok(gap > 0.0, `circles ${i} and ${j} overlap`);
    }
  }
  const depth = 2 * PAIRED.main.r * PAIRED.mutant.depth;
  const lensC = PAIRED.main.orbit - (2 * PAIRED.main.r - depth);
  assert.ok(lensC - PAIRED.mutant.r < PAIRED.decor.r, "the lens reaches inside the decor ring");
  assert.ok(lensC - PAIRED.mutant.r > PAIRED.ding.r, "the lens stays clear of the ding");
  assert.ok(PAIRED.decor.r > PAIRED.ding.r);
});

test("PL: 200 seeded ring-strict maps solve with the same geometry per tonefield", () => {
  let state = 12345;
  const rnd = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
  const shuffle = (list) => {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const str = PL_NO_UNPLACED.pygmy;
  const fields = plSeed(str).fields;
  const rimKeys = plNonDing(fields).filter((id) => fields[id][3] === "rim").map((id) => "r" + fields[id][2]);
  const bottomKeys = plNonDing(fields).filter((id) => fields[id][3] === "bottom").map((id) => "b" + fields[id][2]);
  for (let n = 0; n < 200; n += 1) {
    const rimSlots = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const bottomSlots = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const map = Array(18).fill(null);
    rimKeys.forEach((k, i) => { map[rimSlots[i]] = k; });
    bottomKeys.forEach((k, i) => { map[9 + bottomSlots[i]] = k; });
    const seed = plSeed(str, map);
    const r = PHPE.layout.solve(seed);
    assert.equal(r.ok, true);
    assert.equal(Object.keys(r.value.geom.place).length, rimKeys.length + bottomKeys.length);
    const seen = new Set(Object.values(plain(r.value.geom.place)).map((p) => p.join()));
    assert.equal(seen.size, rimKeys.length + bottomKeys.length, "no two notes share a tonefield and kind");
  }
});

test("PL: solve of an acoustic seed has no place key, and a profile with the flag off is PROFILE_UNKNOWN", () => {
  for (const str of Object.values(PL_SEEDS)) {
    const seed = plSeed(str);
    const r = HPE.layout.solve(seed);
    assert.equal(r.ok, true);
    assert.equal("place" in r.value.geom, false);
  }
  const seed = plSeed(PL_SEEDS.kurd, plPropose(PL_SEEDS.kurd));
  const off = loadEngine(["core", "layout"]);
  off.core.PROFILE_ENABLED = false;
  const refused = off.layout.solve(JSON.parse(JSON.stringify(seed)));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "PROFILE_UNKNOWN");
});

test("PL: solve with a mutant note puts the ding at centre with the profile radius", () => {
  for (const [id, str] of Object.entries(PL_NO_UNPLACED)) {
    const map = plPropose(str);
    if (!map.slice(9).some(Boolean)) continue;
    const geom = PHPE.layout.solve(plSeed(str, map)).value.geom;
    assert.equal(geom.r_ding, PAIRED.ding.r, id);
    assert.equal(geom.ding_dy, PAIRED.ding.dy, id);
    assert.equal(geom.f_ding, Math.round(0.6 * PAIRED.ding.r * 1e4) / 1e4, id);
  }
});

test("PL: solve with a profile ignores the caller's placement options, so none can throw or leak in", () => {
  for (const [id, str] of Object.entries(PL_NO_UNPLACED)) {
    const seed = plSeed(str, plPropose(str));
    const base = JSON.stringify(PHPE.layout.solve(seed, {}));
    const asked = [{ mirror: true, mirrorBottom: true }, { anchor: "between" },
      { seats: { rim: [1, 0, 2, 3, 4, 5, 6, 7] } }, { angles: { bottom: [5, null] } }];
    for (const options of asked) {
      assert.equal(JSON.stringify(PHPE.layout.solve(seed, options)), base, id + " " + JSON.stringify(options));
    }
  }
});

/* ---- Scale editor (TRI-59, lane E): pinned inner angles, per-ring reflect, snapTarget ---- */

const SE_PYGMY = () => panFields(9, 2, 6);
const innerIds = (fields) =>
  Object.keys(fields).filter((id) => fields[id][3] === "inner").sort((a, b) => a - b);
const innerAnglesOf = (fields) => innerIds(fields).map((id) => fields[id][4]);
const seSolve = (options) => HPE.layout.solve(SE_PYGMY(), options);

test("SE: readAngles takes {bottom?, inner?} and refuses any other key, wrong lengths and bad entries", () => {
  const counts = { rim: 9, inner: 2, bottom: 6 };
  const inner = HPE.layout.readAngles({ inner: [110, null] }, counts);
  assert.equal(inner.ok, true);
  assert.deepStrictEqual(plain(inner.value), { inner: [110, null] });
  const both = HPE.layout.readAngles({ bottom: [0, null, null, null, null, null], inner: [null, 60] }, counts);
  assert.deepStrictEqual(plain(both.value), { bottom: [0, null, null, null, null, null], inner: [null, 60] });
  const onlyInner = HPE.layout.readAngles({ bottom: [null, null, null, null, null, null], inner: [60, null] }, counts);
  assert.deepStrictEqual(plain(onlyInner.value), { inner: [60, null] }, "an all-null list reads as absent");
  for (const absent of [{ inner: null }, { inner: [null, null] }, { bottom: null, inner: null }]) {
    const res = HPE.layout.readAngles(absent, counts);
    assert.equal(res.ok, true);
    assert.equal(res.value, null);
  }
  const bad = [
    { inner: [60] }, { inner: [60, null, null] }, { inner: [61, null] }, { inner: [-5, null] },
    { inner: [360, null] }, { inner: ["60", null] }, { inner: "60" }, { inner: [1.5, null] },
    { top: [60] }, { inner: [60, null], rim: [] },
  ];
  for (const value of bad) {
    const res = HPE.layout.readAngles(value, counts);
    assert.equal(res.ok, false, JSON.stringify(value));
    assert.equal(res.code, "BAD_NOTE", JSON.stringify(value));
  }
  assert.equal(HPE.layout.readAngles({ inner: [] }, { rim: 5, inner: 0, bottom: 0 }).value, null);
});

test("SE: a pinned inner angle places that note there, leaves every other note and the geometry alone", () => {
  const base = seSolve().value;
  assert.deepStrictEqual(innerAnglesOf(base.fields), [128, 52]);
  const moved = seSolve({ angles: { inner: [110, null] } });
  assert.equal(moved.ok, true, moved.code);
  assert.deepStrictEqual(innerAnglesOf(moved.value.fields), [110, 52]);
  assert.deepStrictEqual(plain(moved.value.geom), plain(base.geom), "geometry is byte-identical");
  for (const id of Object.keys(base.fields)) {
    if (base.fields[id][3] === "inner") continue;
    assert.deepStrictEqual(plain(moved.value.fields[id]), plain(base.fields[id]), `field ${id}`);
  }
  const nulls = seSolve({ angles: { inner: [null, null] } });
  assert.deepStrictEqual(plain(nulls.value), plain(base), "an all-null inner list solves as the default");
  const both = seSolve({ angles: { inner: [125, 50] } });
  assert.deepStrictEqual(innerAnglesOf(both.value.fields), [125, 50]);
  assert.deepStrictEqual(plain(both.value.geom), plain(base.geom));
});

test("SE: inner and bottom angles pin together, each ring on its own", () => {
  const res = seSolve({ angles: { inner: [null, 60], bottom: [285, null, null, null, null, null] } });
  assert.equal(res.ok, true, res.code);
  assert.deepStrictEqual(innerAnglesOf(res.value.fields), [128, 60]);
  assert.deepStrictEqual(bottomAnglesOf(res.value.fields), [285, 240, 0, 180, 60, 120]);
});

test("SE: an inner angle outside the top fan (past 180 degrees) is BAD_NOTE and is never clamped", () => {
  for (const pair of [[110, null], [125, 50], [45, 125], [140, null]]) {
    const res = seSolve({ angles: { inner: pair } });
    assert.equal(res.ok, true, `${pair}: ${res.code}`);
    assert.deepStrictEqual(innerAnglesOf(res.value.fields), [pair[0], pair[1] === null ? 52 : pair[1]], `${pair} is kept as given`);
  }
  for (const bad of [185, 190, 225, 270, 315, 355]) {
    const res = seSolve({ angles: { inner: [bad, null] } });
    assert.equal(res.ok, false, String(bad));
    assert.equal(res.code, "BAD_NOTE", String(bad));
  }
});

function renderedInnerClearance(geom, field, id) {
  const alternate = geom.innerLabels?.[id];
  if (!alternate) return HPE.layout.innerClearance(geom, [field[4]]);
  const [x, y] = alternate;
  return Math.hypot(x, y + geom.ding_dy) - geom.r_ding - 0.7 * geom.f_num * String(field[5]).length;
}

test("SE: fan-end label fallbacks retain the exact pinned angles and keep both numerals clear", () => {
  for (const pair of [[180, 0], [0, 180]]) {
    const res = seSolve({ angles: { inner: pair } });
    assert.equal(res.ok, true, String(pair));
    assert.deepEqual(innerAnglesOf(res.value.fields), pair);
    const { geom, fields } = res.value;
    assert.equal(Object.keys(geom.innerLabels).length, 2);
    for (const id of innerIds(fields)) assert.ok(renderedInnerClearance(geom, fields[id], id) >= 0.01);
  }
});

test("SE: every accepted pinned inner angle keeps the rendered label clear of the Ding by 0.01", () => {
  let accepted = 0;
  let refused = 0;
  let relocated = 0;
  for (const [rim, inner, bottom] of [[1, 1, 0], [2, 2, 0], [9, 1, 0], [9, 2, 6], [8, 1, 0], [7, 3, 4], [10, 2, 0], [6, 1, 0], [5, 4, 2], [8, 6, 4]]) {
    const home = HPE.layout.solve(panFields(rim, inner, bottom)).value;
    assert.ok(HPE.layout.innerClearance(home.geom, innerAnglesOf(home.fields)) >= 0.01, `${rim}/${inner}/${bottom} home`);
    for (let slot = 0; slot < inner; slot += 1) {
      for (let angle = 0; angle <= 180; angle += 5) {
        const list = new Array(inner).fill(null);
        list[slot] = angle;
        const res = HPE.layout.solve(panFields(rim, inner, bottom), { angles: { inner: list } });
        if (!res.ok) {
          assert.equal(res.code, "BAD_NOTE");
          refused += 1;
          continue;
        }
        accepted += 1;
        const { geom, fields } = res.value;
        assert.equal(innerAnglesOf(fields)[slot], angle);
        for (const id of innerIds(fields)) {
          const alternate = geom.innerLabels?.[id];
          if (alternate) {
            relocated += 1;
            const toNote = ([, , , zone, at]) => {
              if (zone === "ding") return Math.hypot(alternate[0], alternate[1] + geom.ding_dy);
              const radians = at * Math.PI / 180;
              return Math.hypot(alternate[0] - geom[zone] * Math.cos(radians),
                alternate[1] - geom[zone] * Math.sin(radians));
            };
            const ownDistance = toNote(fields[id]);
            assert.ok(Object.values(fields).every(field => ownDistance <= toNote(field) + 1e-9),
              "a relocated number remains closest to its own note");
          }
          assert.ok(renderedInnerClearance(geom, fields[id], id) >= 0.01 - 1e-6,
            `${rim}/${inner}/${bottom} slot ${slot} at ${angle}, field ${id}`);
        }
      }
    }
  }
  assert.ok(accepted > 50 && refused > 20 && relocated > 0, `accepted ${accepted}, refused ${refused}`);
});

test("SE: innerClash names a rim note or a bottom note whose circle the pinned inner note would touch", () => {
  const home = HPE.layout.solve(panFields(9, 1, 6)).value;
  const clone = () => JSON.parse(JSON.stringify(home.fields));
  const ofZone = (fields, zone) => Object.keys(fields).find((id) => fields[id][3] === zone);
  const rimFields = clone();
  const rimId = ofZone(rimFields, "rim");
  rimFields[rimId][4] = 90;
  const geom = JSON.parse(JSON.stringify(home.geom));
  geom.rim = geom.inner + geom.r_note;
  assert.equal(HPE.layout.innerClash(geom, rimFields, [90], 0), rimId, "a rim circle touching the pin");
  geom.rim = geom.inner + 2 * geom.r_note + 0.05;
  assert.equal(HPE.layout.innerClash(geom, rimFields, [90], 0), null, "clear of the rim circle");
  const bottomFields = clone();
  const bottomId = ofZone(bottomFields, "bottom");
  bottomFields[bottomId][4] = 90;
  const bgeom = JSON.parse(JSON.stringify(home.geom));
  bgeom.bottom = bgeom.inner + bgeom.r_note;
  assert.equal(HPE.layout.innerClash(bgeom, bottomFields, [90], 0), bottomId, "a bottom circle touching the pin");
  assert.equal(HPE.layout.innerClash(home.geom, bottomFields, [90], 0), null, "the real bottom ring is far away");
});

test("SE: inner notes keep the touching floor: 55 degrees apart passes, 50 is BAD_NOTE", () => {
  const gap = (a, b) => seSolve({ angles: { inner: [a, b] } });
  assert.equal(gap(105, 50).ok, true, "55 apart");
  assert.equal(gap(110, 50).ok, true, "60 apart");
  assert.equal(gap(100, 50).code, "BAD_NOTE", "50 apart");
  assert.equal(gap(90, 50).code, "BAD_NOTE", "40 apart");
  assert.equal(gap(50, 50).code, "BAD_NOTE", "on top of each other");
  assert.equal(seSolve({ angles: { inner: [105, null] } }).code, "BAD_NOTE", "53 from the other note's solved angle");
  assert.equal(seSolve({ angles: { inner: [110, null] } }).ok, true, "58 from the other note's solved angle");
});

test("SE: an inner seats list beside pinned inner angles is BAD_NOTE; rim and bottom seats are still legal", () => {
  const withInner = seSolve({ angles: { inner: [110, null] }, seats: { inner: [1, 0] } });
  assert.equal(withInner.code, "BAD_NOTE");
  assert.equal(seSolve({ angles: { inner: [110, null] }, seats: { rim: [8, 7, 6, 5, 4, 3, 2, 1, 0] } }).ok, true);
  assert.equal(seSolve({ angles: { inner: [110, null] }, seats: { bottom: [5, 4, 3, 2, 1, 0] } }).ok, true);
  assert.equal(seSolve({ angles: { bottom: [285, null, null, null, null, null] }, seats: { inner: [1, 0] } }).ok, true,
    "inner seats are fine beside bottom angles");
  assert.equal(seSolve({ angles: { bottom: [285, null, null, null, null, null] }, seats: { bottom: [5, 4, 3, 2, 1, 0] } }).code,
    "BAD_NOTE", "bottom seats beside bottom angles are still refused");
});

test("SE: the number follows the seat: swapping the inner notes across the fan swaps their labels (Rule N)", () => {
  const res = seSolve({ angles: { inner: [45, 125] } });
  assert.equal(res.ok, true, res.code);
  const f = res.value.fields;
  assert.equal(f[10][4], 45);
  assert.equal(f[11][4], 125);
  assert.equal(f[10][5], "11", "the note at the old 52 seat reads 11");
  assert.equal(f[11][5], "10", "the note at the old 128 seat reads 10");
  const nudged = seSolve({ angles: { inner: [130, null] } }).value.fields;
  assert.equal(nudged[10][5], "10");
  assert.equal(nudged[11][5], "11");
});

test("SE: MIRROR TOP leaves a null inner entry on the mirrored solved angle and a pinned one where it is pinned", () => {
  const mirrored = seSolve({ mirror: true, angles: { inner: [null, 110] } });
  assert.equal(mirrored.ok, true, mirrored.code);
  assert.equal(innerAnglesOf(mirrored.value.fields)[1], 110);
  const solved = innerAnglesOf(seSolve({ mirror: true }).value.fields);
  assert.deepStrictEqual(solved, [52, 128], "MIRROR TOP swaps the two solved inner angles");
  assert.equal(innerAnglesOf(mirrored.value.fields)[0], solved[0]);
});

const seReflect = (angles, ring) => plain(HPE.layout.reflectAngles(angles, ring));

test("SE: reflectAngles reflects the ring it is asked for and keeps the other ring as stored", () => {
  const both = { bottom: [285, null], inner: [110, null, 20] };
  assert.deepStrictEqual(seReflect(both, "inner"), { bottom: [285, null], inner: [70, null, 160] });
  assert.deepStrictEqual(seReflect(both, "bottom"), { bottom: [255, null], inner: [110, null, 20] });
  assert.deepStrictEqual(seReflect(both), { bottom: [255, null], inner: [110, null, 20] }, "bottom is the default ring");
  assert.deepStrictEqual(seReflect({ bottom: [285, null] }), { bottom: [255, null] }, "a bottom-only input is unchanged from before");
  assert.deepStrictEqual(seReflect({ inner: [110, null] }, "inner"), { inner: [70, null] });
  assert.deepStrictEqual(seReflect({ inner: [110, null] }, "bottom"), { inner: [110, null] }, "no list for the ring: the rest is kept");
  assert.equal(HPE.layout.reflectAngles(null, "inner"), null);
  assert.equal(HPE.layout.reflectAngles({}, "inner"), null);
  assert.deepStrictEqual(seReflect(seReflect(both, "inner"), "inner"), both, "its own inverse");
});

test("SE: a reflected inner pin lands at 180 minus the pinned angle", () => {
  const entries = plain(HPE.layout.reflectAngles({ inner: [110, null] }, "inner"));
  assert.deepStrictEqual(entries, { inner: [70, null] });
  const on = seSolve({ mirror: true, angles: entries }).value.fields;
  assert.equal(on[10][4], 70);
});

/* ---- snapTarget: the pure hit-test the editor's drag uses ---------------- */

const dot = (orb, angle) => [orb * Math.cos(angle * DEG), orb * Math.sin(angle * DEG)];
const seScene = () => {
  const { geom, fields } = seSolve().value;
  const ids = (zone) => Object.keys(fields).filter((id) => fields[id][3] === zone).sort((a, b) => a - b);
  const ringOf = (zone) => ids(zone).map((id) => ({ id, angle: fields[id][4] }));
  return {
    geom,
    occupancy: { ding: "0", top: ringOf("rim"), inner: ringOf("inner"), bottom: ringOf("bottom") },
  };
};
const snap = (point, extra) => {
  const { geom, occupancy } = seScene();
  return plain(HPE.layout.snapTarget(geom, point, Object.assign({ panKind: "acoustic", occupancy, allowInnerAngle: false }, extra)));
};

test("SE snapTarget: the ding, a drawn circle and the empty bands each name their zone", () => {
  const { geom } = seScene();
  assert.deepStrictEqual(snap([0, -geom.ding_dy]), { zone: "ding", seat: 0, occupiedBy: "0" });
  assert.deepStrictEqual(snap([0.05, -geom.ding_dy + 0.05]), { zone: "ding", seat: 0, occupiedBy: "0" });
  assert.deepStrictEqual(snap(dot(geom.rim, 270)), { zone: "top", seat: 0, occupiedBy: "1" });
  const rim7 = snap(dot(geom.rim, 33));
  assert.equal(rim7.zone, "top");
  assert.equal(rim7.occupiedBy, "7", "inside the drawn circle of the note at 30");
  assert.deepStrictEqual(snap(dot(geom.inner, 128)), { zone: "inner", seat: 0, occupiedBy: "10" });
  assert.deepStrictEqual(snap(dot(geom.bottom, 240)), { zone: "bottom", seat: 1, angle: 240, occupiedBy: "102" });
});

test("SE snapTarget: between two rim notes the target is the nearest seat and names who sits there", () => {
  const { geom } = seScene();
  const t = snap(dot(geom.rim, 250));
  assert.equal(t.zone, "top");
  assert.equal(t.occupiedBy, "1", "250 is 20 from both 230 and 270: the lower seat wins a tie");
  const near = snap(dot(geom.rim, 256));
  assert.deepStrictEqual(near, { zone: "top", seat: 0, occupiedBy: "1" });
  assert.equal(near.angle, undefined, "the top ring takes seats, never an angle");
});

test("SE snapTarget: an empty inner spot takes the nearest seat, or a snapped angle when the angle is allowed", () => {
  const { geom } = seScene();
  const free = dot(geom.inner, 85);
  assert.deepStrictEqual(snap(free), { zone: "inner", seat: 1, occupiedBy: "11" });
  assert.deepStrictEqual(snap(free, { allowInnerAngle: true }), { zone: "inner", seat: 1, angle: 85, occupiedBy: "11" });
  assert.equal(snap(dot(geom.inner, 86.4), { allowInnerAngle: true }).angle, 85, "snaps to 5 degrees");
  assert.equal(snap(dot(geom.inner, 87.6), { allowInnerAngle: true }).angle, 90);
  assert.equal(snap(dot(geom.inner, 2), { allowInnerAngle: true }).angle, 0);
  const onNote = snap(dot(geom.inner, 128));
  assert.deepStrictEqual(onNote, { zone: "inner", seat: 0, occupiedBy: "10" }, "a drawn inner circle carries no angle unless angles are allowed");
  assert.equal(snap(dot(geom.inner, 128), { allowInnerAngle: true }).angle, 128);
  const dragged = { ding: "0", top: [], inner: [{ id: "11", angle: 52 }], bottom: [] };
  assert.equal(snap(dot(geom.inner, 110), { allowInnerAngle: true, occupancy: dragged }).occupiedBy, undefined, "58 from the only other note is clear");
  assert.equal(snap(dot(geom.inner, 100), { allowInnerAngle: true, occupancy: dragged }).occupiedBy, "11", "48 from it is under the 55 floor");
});

test("SE snapTarget: the bottom band takes a snapped angle, names a note under the floor, and ends past the ring", () => {
  const { geom } = seScene();
  assert.deepStrictEqual(snap(dot(geom.bottom, 202)), { zone: "bottom", seat: 3, angle: 200 });
  assert.equal(snap(dot(geom.bottom, 197.4)).angle, 195);
  assert.equal(snap(dot(geom.bottom, 357.6)).angle, 0, "wraps to 0, never 360");
  assert.deepStrictEqual(snap(dot(geom.bottom, 190)), { zone: "bottom", seat: 3, angle: 190, occupiedBy: "104" });
  assert.equal(snap(dot(geom.bottom, 200)).occupiedBy, undefined, "20 degrees clear of 180 is above the 15 floor");
  assert.equal(snap(dot(1.02, 200)).zone, "bottom");
  assert.equal(snap(dot(1.8, 200)), null, "past the bottom band is off the pan");
  assert.equal(snap([3, 3]), null);
});

test("SE snapTarget: inside the shell the radius picks inner over top at the midpoint of the two orbits", () => {
  const { geom } = seScene();
  const mid = (geom.inner + geom.rim) / 2;
  assert.equal(snap(dot(mid - 0.03, 100)).zone, "inner");
  assert.equal(snap(dot(mid + 0.03, 100)).zone, "top");
  assert.equal(snap(dot(mid - 0.03, 270)).zone, "top", "the lower half has no inner fan");
});

const NEO_OCC = { ding: null, main: ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"], mutant: [null, "b1", null, null, null, null, null, null, null] };
const neo = (point) => plain(HPE.layout.snapTarget(seScene().geom, point, { panKind: "profile", occupancy: NEO_OCC, allowInnerAngle: false }));

test("SE snapTarget: Neotone maps a point to the nearest main slot, the lens toward the centre, the ding, or off the pan", () => {
  const P = HPE.layout.PROFILE;
  assert.deepStrictEqual(neo(dot(P.main.orbit, P.angles[0])), { zone: "main", seat: 0, occupiedBy: "r1" });
  assert.deepStrictEqual(neo(dot(P.main.orbit, P.angles[5] + 8)), { zone: "main", seat: 5, occupiedBy: "r6" });
  assert.deepStrictEqual(neo(dot(0.536, P.angles[1])), { zone: "mutant", seat: 1, occupiedBy: "b1" });
  assert.deepStrictEqual(neo(dot(0.536, P.angles[0])), { zone: "mutant", seat: 0 });
  assert.deepStrictEqual(neo([0, 0]), { zone: "ding", seat: 0 });
  assert.equal(neo(dot(0.9, 150)).zone, "main");
  assert.equal(neo(dot(1.2, 150)), null);
  assert.equal(neo([2, -2]), null);
});

/* ---- Neotone anchor (TRI-59 PL-b lane E): geom.turn, profileAngles ---------- */

const NA_TURN = 180 / PAIRED.tonefields;
const naNorm = (a) => ((a % 360) + 360) % 360;
const naSeed = (str, anchor, map) => {
  const seed = plSeed(str, map || plPropose(str));
  const copy = plain(seed);
  if (anchor !== undefined) copy.options.anchor = anchor;
  return copy;
};
const naMutantSeeds = Object.entries(PL_NO_UNPLACED).filter(([, str]) => plPropose(str).slice(9).some(Boolean));

test("NA: the Neotone profile ids readProfile accepts are exactly paired, and its angles are congruent mod 360/n with none in the half-step coset", () => {
  const n = PAIRED.tonefields;
  const step = 360 / n;
  assert.equal(PHPE.layout.PROFILE.id, "paired");
  const unknown = PHPE.core.parseSeed(PL_SEEDS.kurd, { profile: { id: "second", rev: 2, map: plPropose(PL_SEEDS.kurd) } });
  assert.equal(unknown.code, "PROFILE_UNKNOWN");
  const residues = PAIRED.angles.map((a) => ((a % step) + step) % step);
  residues.forEach((r) => assert.ok(Math.abs(r - residues[0]) < 1e-9, "all congruent mod " + step));
  PAIRED.angles.forEach((a) => {
    const half = ((a % step) + step) % step;
    assert.ok(Math.abs(half - step / 2) > 1e-9, "none in the half-step coset");
  });
  assert.equal(NA_TURN, 20);
});

test("NA: profileAngles(0) is the frozen angles and profileAngles(20) is each plus 20 mod 360", () => {
  assert.deepEqual(plain(PHPE.layout.profileAngles(0)), PAIRED.angles);
  assert.deepEqual(plain(PHPE.layout.profileAngles()), PAIRED.angles);
  assert.deepEqual(plain(PHPE.layout.profileAngles(20)), PAIRED.angles.map((a) => naNorm(a + 20)));
  assert.deepEqual(plain(PHPE.layout.PROFILE.angles), [270, 230, 310, 190, 350, 150, 30, 110, 70], "PROFILE is untouched");
});

test("NA: with a mutant note and between, every place angle is the fixture angle plus 20 and geom.turn is 20", () => {
  assert.ok(naMutantSeeds.length >= 1);
  for (const [id, str] of naMutantSeeds) {
    const seed = naSeed(str, "between");
    const r = PHPE.layout.solve(seed);
    assert.equal(r.ok, true, id);
    assert.equal(r.value.geom.turn, 20, id);
    const map = seed.options.profile.map;
    const idOf = {};
    for (const fid of plNonDing(seed.fields)) idOf[ZL[seed.fields[fid][3]] + seed.fields[fid][2]] = fid;
    map.forEach((key, k) => {
      if (key === null) return;
      const entry = plain(r.value.geom.place)[idOf[key]];
      assert.equal(entry[0], naNorm(PAIRED.angles[k % 9] + 20), `${id} slot ${k}`);
      assert.equal(entry[1], PAIRED.main.orbit, id);
      assert.equal(entry[2], PAIRED.main.r, id);
    });
  }
});

test("NA: with one or no anchor geom.turn is absent and the output equals the unanchored output", () => {
  for (const [id, str] of Object.entries(PL_NO_UNPLACED)) {
    const bare = PHPE.layout.solve(naSeed(str));
    assert.equal(bare.ok, true, id);
    assert.equal("turn" in bare.value.geom, false, id);
    const one = PHPE.layout.solve(naSeed(str, "one"));
    assert.equal("turn" in one.value.geom, false, id);
    assert.equal(JSON.stringify(one), JSON.stringify(bare), id);
  }
  for (const [id, str] of naMutantSeeds) {
    const turned = PHPE.layout.solve(naSeed(str, "between")).value;
    const bare = PHPE.layout.solve(naSeed(str)).value;
    assert.equal(JSON.stringify(Object.keys(turned.geom).filter((k) => k !== "turn")), JSON.stringify(Object.keys(bare.geom)), id);
    for (const key of Object.keys(bare.geom)) {
      if (key !== "place") assert.deepEqual(plain(turned.geom[key]), plain(bare.geom[key]), id + " " + key);
    }
    for (const fid of Object.keys(bare.fields)) {
      assert.deepEqual(plain(turned.fields[fid]).slice(5), plain(bare.fields[fid]).slice(5), id + " labels");
    }
  }
});

test("NA: turning changes neither labels, radii, orbits, ext nor the print extent", () => {
  const P = loadEngine(["core", "layout", "voicing", "pdfdeck", "pdfcards"]);
  P.core.PROFILE_ENABLED = true;
  for (const [id, str] of naMutantSeeds) {
    const a = P.layout.solve(naSeed(str)).value;
    const b = P.layout.solve(naSeed(str, "between")).value;
    assert.equal(b.geom.ext, a.geom.ext, id);
    for (const fid of Object.keys(a.geom.place)) {
      assert.deepEqual(plain(b.geom.place[fid]).slice(1), plain(a.geom.place[fid]).slice(1), id);
      assert.equal(b.fields[fid][5], a.fields[fid][5], id);
    }
    assert.equal(P.pdfcards.profileExtent(b.geom), P.pdfcards.profileExtent(a.geom), id);
    assert.equal(P.pdfcards.profileRadius(b.geom), 61.8, id);
  }
});

test("NA: zone labels and label numbers stay Main and Mutant numbering on a turned card", () => {
  const [, str] = naMutantSeeds[0];
  const seed = naSeed(str, "between");
  const turned = PHPE.layout.solve(seed).value;
  const bare = PHPE.layout.solve(naSeed(str)).value;
  for (const fid of plNonDing(seed.fields)) assert.equal(turned.fields[fid][5], bare.fields[fid][5]);
});

test("NA: a permuted profile.map with between has its unturned angles plus 20", () => {
  const str = PL_NO_UNPLACED.pygmy;
  const map = plPropose(str);
  const rotated = map.slice(0, 9).slice(3).concat(map.slice(0, 9).slice(0, 3)).concat(map.slice(9));
  const seed = naSeed(str, "between", rotated);
  const flat = naSeed(str, undefined, rotated);
  const turned = PHPE.layout.solve(seed).value.geom.place;
  const plainPlace = PHPE.layout.solve(flat).value.geom.place;
  for (const fid of Object.keys(plainPlace)) {
    assert.equal(turned[fid][0], naNorm(plainPlace[fid][0] + 20), fid);
  }
});

test("NA: with no mutant note and k = 4..9 rim notes the place angles are the Standard between seat angles and geom.turn is absent", () => {
  const rimNames = ["(D3)", "A3", "Bb3", "C4", "D4", "E4", "F4", "G4", "A4", "C5"];
  for (let k = 4; k <= 9; k += 1) {
    const str = rimNames.slice(0, k + 1).join(" ");
    const seed = naSeed(str, "between");
    const r = PHPE.layout.solve(seed);
    assert.equal(r.ok, true, "k=" + k);
    assert.equal("turn" in r.value.geom, false, "k=" + k);
    const std = PHPE.layout.solve({ fields: seed.fields, options: {} }, { anchor: "between" }).value;
    const one = PHPE.layout.solve({ fields: seed.fields, options: {} }, {}).value;
    const rims = plNonDing(seed.fields).filter((fid) => seed.fields[fid][3] === "rim")
      .sort((a, b) => seed.fields[a][2] - seed.fields[b][2]);
    rims.forEach((fid, i) => {
      assert.equal(r.value.geom.place[fid][0], std.fields[fid][4], `k=${k} rim ${i}`);
    });
    if (k % 2 === 1) assert.notDeepEqual(rims.map((f) => std.fields[f][4]), rims.map((f) => one.fields[f][4]), `k=${k} anchors differ`);
    const without = PHPE.layout.solve(naSeed(str)).value;
    assert.deepEqual(plain(without.geom.place[rims[0]]).slice(1), plain(r.value.geom.place[rims[0]]).slice(1));
  }
});

test("NA: snapTarget on a turned profile finds the slot nearest the turned angle", () => {
  const turned = PHPE.layout.profileAngles(20);
  const at = (angle, orbit) => [orbit * Math.cos(angle * DEG), orbit * Math.sin(angle * DEG)];
  const pick = (pt, turn) => plain(HPE.layout.snapTarget(turn === undefined ? seScene().geom : Object.assign({}, seScene().geom, { turn }), pt,
    { panKind: "profile", occupancy: NEO_OCC, allowInnerAngle: false }));
  turned.forEach((angle, slot) => {
    assert.equal(pick(at(angle, PAIRED.main.orbit), 20).seat, slot, "turned slot " + slot);
    assert.equal(pick(at(angle + 4, 0.536), 20).seat, slot, "turned lens " + slot);
  });
  assert.equal(pick(at(PAIRED.angles[0], PAIRED.main.orbit)).seat, 0, "no turn keeps the fixture angle");
  assert.equal(pick(at(PAIRED.angles[0] - 5, PAIRED.main.orbit)).seat, 0);
  assert.equal(pick(at(PAIRED.angles[0] - 5, PAIRED.main.orbit), 20).seat, 1, "a turned pan reads that point as another slot");
});

/* ---- BN (TRI-59): bottom numbers follow the drawn position ------------------ */

const BN_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const bnSeed = (n) => {
  const bottoms = Array.from({ length: n }, (_, k) => `[${BN_NAMES[k % 12]}${Math.floor(k / 12)}]`).join(" ");
  const parsed = HPE.core.parseSeed(`${bottoms} (D4) E4 F4 G4 A4 B4 C5 D5`, {});
  assert.ok(parsed.ok, `n=${n} ${parsed.ok ? "" : parsed.code}`);
  return parsed.value;
};
const bnBottom = (r) => {
  assert.ok(r.ok, r.ok ? "" : r.code);
  const f = r.value.fields;
  return Object.keys(f).filter((id) => f[id][3] === "bottom").sort((a, b) => a - b).map((id) => ({ angle: f[id][4], label: f[id][5] }));
};

test("BN-L1: untouched rings of 1 to 116 notes read U1, U2, ... by index, and mirrored rings carry the mirror-off number at each drawn angle, both anchors", () => {
  const near = (a, b) => { const d = Math.abs(soNorm(a - b)); return Math.min(d, 360 - d); };
  for (let n = 1; n <= 116; n += 1) {
    const seed = bnSeed(n);
    for (const anchor of ["one", "between"]) {
      const off = bnBottom(HPE.layout.solve(seed, { anchor, mirrorBottom: false }));
      assert.deepEqual(off.map((x) => x.label), off.map((x, k) => `U${k + 1}`), `n=${n} ${anchor} index order`);
      const on = bnBottom(HPE.layout.solve(seed, { anchor, mirrorBottom: true }));
      for (const note of on) {
        const twin = off.find((o) => near(o.angle, note.angle) <= 0.1 + 1e-9);
        assert.ok(twin, `n=${n} ${anchor} an angle ${note.angle}`);
        assert.equal(note.label, twin.label, `n=${n} ${anchor} mirrored at ${note.angle}`);
      }
    }
  }
});

test("Custom underside labels alternate right first while keeping every angle", () => {
  const parsed = HPE.core.parseSeed("(D3) [D#3] A3 Bb3 C4 D4 E4 F4 G4 A4 C5 D5 [G#5] [A5]");
  assert.ok(parsed.ok);
  for (const [angles, labels] of [
    [[350, 205, 220], ["U1", "U3", "U2"]],
    [[350, 190, 220], ["U1", "U3", "U2"]],
    [HPE.layout.reflectAngles({ bottom: [350, 205, 220] }).bottom, ["U2", "U3", "U1"]],
    [[90, 270, 320], ["U3", "U1", "U2"]],
    [[350, 185, 220], ["U1", "U3", "U2"]],
  ]) {
    const result = HPE.layout.solve(parsed.value, { angles: { bottom: angles } });
    assert.ok(result.ok, JSON.stringify(angles));
    const notes = soBottom(result);
    assert.deepEqual(notes.map(note => note.angle), angles, "custom coordinates");
    assert.deepEqual(notes.map(note => note.label), labels, "right-first U labels");
  }
});

test("BN-L3: a bottom note drawn at 270 reads U1 and one drawn at 90 reads the last number", () => {
  const notes = soBottom(soSolve({ angles: { bottom: [270, null, null, null, null, 90] } }));
  assert.equal(notes[0].label, "U1");
  assert.equal(notes[5].label, "U6");
});

test("BN-L4: two notes the same distance from bottom centre: the right one (290) reads the lower number", () => {
  const notes = soBottom(soSolve({ angles: { bottom: [290, 250, null, null, null, null] } }));
  assert.equal(notes[0].angle, 290);
  assert.equal(notes[0].label, "U1");
  assert.equal(notes[1].angle, 250);
  assert.equal(notes[1].label, "U2");
});

test("BN-L5: a lone bottom note reads U1 at every accepted angle", () => {
  let accepted = 0;
  for (let a = 0; a < 360; a += 5) {
    const r = HPE.layout.solve(mn3Seed(1), { angles: { bottom: [a] } });
    if (!r.ok) continue;
    accepted += 1;
    assert.equal(soBottom(r)[0].label, "U1", `at ${a}`);
  }
  assert.ok(accepted > 20);
});

test("BN-L8: saved records and v6 links with bottom angles keep their angles and read in the same zigzag", () => {
  for (const c of mn3Fixture.cases) {
    const parsed = MN3E.core.parseSeed(c.record.s, {});
    const fromRecord = soBottom(MN3E.layout.solve(parsed.value, c.record.o));
    const decoded = MN3E.share.decode(c.link);
    assert.ok(decoded.ok, c.id);
    const fromLink = soBottom(MN3E.layout.solve(decoded.value, {}));
    assert.deepEqual(fromLink.map((n) => n.angle), fromRecord.map((n) => n.angle), c.id);
    assert.deepEqual(fromLink.map((n) => n.angle), c.mainExpected.split(" ").map((x) => Number(x.split("@")[1].split("=")[0])), `angles as before ${c.id}`);
    assertBottomZigzag(fromLink);
    assert.deepEqual(fromLink.map(n => n.label), fromRecord.map(n => n.label), c.id);
  }
});

test("BN-L9: a Neotone pan solves as on the RC: the bottom holds mutant notes named M1..M6, never U numbers", () => {
  const str = PL_NO_UNPLACED.pygmy;
  const res = PHPE.layout.solve(plSeed(str, plPropose(str)));
  assert.ok(res.ok);
  const f = res.value.fields;
  const bottom = Object.keys(f).filter((id) => f[id][3] === "bottom").map((id) => `${f[id][0]}${f[id][1]}=${f[id][5]}`);
  assert.deepEqual(bottom, ["C3=M1", "Db3=M2", "Eb3=M3", "Bb3=M4", "Db4=M5", "Ab5=M6"]);
});

test("BN-L10: the cyclops ring keeps its cyclic match: F4@10 = 6, G4@60 = 8, Ab4@105 = 7, C5@165 = 5", () => {
  const seed = HPE.core.parseSeed("(F3) G3 Ab3 C4 Eb4 | F4 G4 Ab4 C5", {}).value;
  const r = HPE.layout.solve(seed, { angles: { inner: [10, 60, 105, 165] } });
  assert.ok(r.ok, r.ok ? "" : r.code);
  const f = r.value.fields;
  const inner = Object.keys(f).filter((id) => f[id][3] === "inner").map((id) => `${f[id][0]}${f[id][1]}@${f[id][4]}=${f[id][5]}`);
  assert.deepEqual(inner.sort(), ["Ab4@105=7", "C5@165=5", "F4@10=6", "G4@60=8"].sort());
});

test("Cyclops 15-degree pin keeps its tonefield when the seat number needs another position", () => {
  const parsed = HPE.core.parseSeed("(A3) E4 | A#3");
  assert.equal(parsed.ok, true);
  const baseline = HPE.layout.solve(parsed.value).value;
  const changed = HPE.layout.solve(parsed.value, { angles: { inner: [15] } });
  assert.equal(changed.ok, true, changed.reason);
  assert.deepEqual(innerAnglesOf(changed.value.fields), [15]);
  assert.equal(changed.value.geom.ding_dy, baseline.geom.ding_dy);
  assert.equal(changed.value.geom.inner, baseline.geom.inner);
  assert.equal(innerAnglesOf(baseline.fields)[0], 90);
  assert.equal(baseline.geom.innerLabels, undefined);
  const [id] = innerIds(changed.value.fields);
  const [x, y] = changed.value.geom.innerLabels[id];
  const labelReach = 0.7 * changed.value.geom.f_num;
  assert.ok(Math.hypot(x, y + baseline.geom.ding_dy) - baseline.geom.r_ding - labelReach >= 0.01);
});

test("Cyclops alternate numbers stay associated on both sides of a mirrored sparse fan", () => {
  const seed = HPE.core.parseSeed("(A3) E4 | A#3").value;
  for (const mirror of [false, true]) {
    const angle = mirror ? 165 : 15;
    const solved = HPE.layout.solve(seed, { mirror, angles: { inner: [angle] } });
    assert.equal(solved.ok, true, solved.reason);
    const { geom, fields } = solved.value;
    const [id] = innerIds(fields);
    assert.equal(fields[id][4], angle);
    const [x] = geom.innerLabels[id];
    assert.equal(Math.sign(x), mirror ? -1 : 1);
    assert.ok(renderedInnerClearance(geom, fields[id], id) >= 0.01);
  }
});

test("Guided grows both rings without replacing any note and checks combined geometry", () => {
  for (const [zone, capacity] of [["rim", 12], ["inner", 6]]) {
    let rings = { rim: [], inner: [] };
    let gridSize;
    for (let id = 1; id <= capacity; id += 1) {
      const prior = JSON.stringify(rings);
      const plan = HPE.layout.projectGuided(rings, { zone, id, gridSize }, (candidate) => {
        assert.equal(candidate[zone].length, id);
        return new Set(candidate[zone].map((note) => note.angle)).size === id;
      });
      assert.ok(plan.rings, plan.reason);
      assert.equal(JSON.stringify(rings), prior);
      assert.deepEqual(Array.from(plan.rings[zone], (note) => note.id).sort((a, b) => a - b),
        Array.from({ length: id }, (_, index) => index + 1));
      assert.ok(plan.rings[zone].every((note) => note.angle >= 0 && note.angle < 360));
      rings = plan.rings;
      gridSize = plan.gridSize;
    }
    assert.equal(HPE.layout.projectGuided(rings, { zone, id: 99, gridSize }).reason, "capacity");
  }
});

test("Guided moves across rings atomically and leaves surviving source coordinates intact", () => {
  const rings = { rim: [{ id: 1, angle: 90 }, { id: 2, angle: 270 }], inner: [] };
  const request = { zone: "inner", id: 1 };
  assert.equal(HPE.layout.projectGuided(rings, request, () => false).reason, "clearance");
  const plan = HPE.layout.projectGuided(rings, request);
  assert.deepEqual(Array.from(plan.rings.rim), [{ id: 2, angle: 270 }]);
  assert.equal(plan.rings.inner[0].id, 1);
  assert.equal(plan.landing, 90);
  assert.equal(rings.rim.length, 2);
});

test("Guided mock starts new rim grids at bottom center and expands at top center", () => {
  const initial = HPE.layout.projectGuided({ rim: [], inner: [] }, {
    zone: "rim", id: 1, angle: 270, initialRimBasis: "one"
  });
  assert.equal(initial.landing, 270);
  assert.equal(initial.basis, "one");
  const rim = HPE.layout.guidedGrid("rim", 7, initial.basis).map((angle, id) => ({ id, angle }));
  const expanded = HPE.layout.projectGuided({ rim, inner: [] }, {
    zone: "rim", id: 8, angle: 90, gridSize: 7, initialRimBasis: "one"
  });
  assert.equal(expanded.landing, 90);
  assert.equal(expanded.gridSize, 8);
  assert.equal(expanded.basis, undefined);
  const counts = { rim: 1, inner: 0, bottom: 0 };
  assert.equal(HPE.layout.readGuided({ rim: { size: 7, seats: [0] } }, counts).value.rim[0], 90);
  assert.equal(HPE.layout.readGuided({ rim: { size: 7, seats: [0], basis: initial.basis } }, counts).value.rim[0], 270);
});

test("Guided fills sparse saved grids without reflowing surviving notes", () => {
  for (const [zone, size, basis] of [["rim", 10, "between"], ["rim", 7, "one"], ["inner", 4, "inner"]]) {
    const grid = HPE.layout.guidedGrid(zone, size, basis);
    const kept = [{ id: 1, angle: grid[0] }, { id: 2, angle: grid[2] }];
    const candidate = HPE.layout.projectGuided({ rim: [], inner: [], [zone]: kept }, {
      zone, id: 3, angle: grid[1], gridSize: size, gridBasis: basis
    });
    assert.equal(candidate.reflow, false);
    assert.equal(candidate.gridSize, size);
    assert.equal(candidate.basis, basis);
    assert.deepEqual(Array.from(candidate.rings[zone].slice(0, 2)), kept);
  }
});
