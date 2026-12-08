((root) => {
  "use strict";

  const PROJECTION_VERSION = 1;
  // At most 128 MIDI positions per shell. Ding and top positions share a shell.
  const MAX_FIELDS = 256;
  const ZONES = new Set(["ding", "rim", "inner", "bottom"]);
  // Version 1 carries the exact fixed drawing from PROFILE_DRAW and placeProfile.
  const FIXED_NEOTONE = {
    angles: [270, 230, 310, 190, 350, 150, 30, 110, 70],
    orbit: 0.745,
    radius: 0.19,
    lensCentre: 0.536,
    lensRadius: 0.19,
    numberOut: 1.0758,
    extentMargin: 0.06,
    outline: 0.012,
    numberGlyph: 0.62,
  };
  // NUM_RATIO and LABEL_REACH used by the Standard solver's extent calculation.
  const NUMBER_SCALE = 0.64;
  const LABEL_REACH = 0.7;

  // These are bounds on the portable drawing, rather than the solver's
  // current defaults. Fractions are relative to the pan radius.
  const COMMON_GEOMETRY = {
    r_ding: radius,
    ding_dy: value => numberIn(value, -1, 1),
    n_in: value => numberIn(value, 0, 1),
  };
  const STANDARD_GEOMETRY = {
    ...COMMON_GEOMETRY,
    rim: value => numberIn(value, 0, 1),
    inner: value => numberIn(value, 0, 1),
    bottom: value => numberIn(value, 0, 2),
    r_note: radius,
    r_bnote: value => numberIn(value, 0, 1),
    inner_ring: value => numberIn(value, 0, 1),
    n_out: value => numberIn(value, 0, 1),
    rim_num_out: value => typeof value === "boolean",
    ext: value => numberIn(value, 1, 3),
  };
  const NEOTONE_GEOMETRY = { ...COMMON_GEOMETRY, turn: angle };

  function failure(code) {
    return { ok: false, code };
  }

  function numberIn(value, min, max) {
    return Number.isFinite(value) && value >= min && value <= max;
  }

  function integerIn(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  function radius(value) {
    return numberIn(value, 0, 1) && value > 0;
  }

  function angle(value) {
    return numberIn(value, 0, 360) && value < 360;
  }

  function identity(value) {
    if (!Array.isArray(value) || value.length !== 4) return null;
    const [name, octave, midi, zone] = value;
    if (typeof name !== "string" || !/^[A-G](?:#|b)?$/.test(name) ||
        !integerIn(octave, -1, 9) || !integerIn(midi, 0, 127) || !ZONES.has(zone)) {
      return null;
    }
    // The materializer checks correspondence to the native share, including
    // enharmonic spelling. This adapter validates the projection independently.
    return [name, octave, midi, zone];
  }

  function labelFits(zone, label, kind) {
    if (typeof label !== "string") return false;
    if (zone === "ding") return label === "Ding";
    if (kind === "neotone") return zone === "rim" ? /^[1-9]$/.test(label) : zone === "bottom" && /^M[1-9]$/.test(label);
    if (zone === "bottom") return /^U[1-9][0-9]{0,2}$/.test(label) && Number(label.slice(1)) <= 128;
    return /^[1-9][0-9]{0,2}$/.test(label) && Number(label) <= 127;
  }

  function readFields(raw, kind) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_FIELDS) return null;
    const fields = new Map();
    const labels = new Set();
    const pitches = new Set();
    const counts = { ding: 0, rim: 0, inner: 0, bottom: 0 };
    for (const row of raw) {
      if (!Array.isArray(row) || row.length !== 6) return null;
      const note = identity(row.slice(0, 4));
      if (!note) return null;
      const [, , midi, zone] = note;
      const [, , , , home, label] = row;
      if ((zone === "ding" ? home !== null : !angle(home)) || !labelFits(zone, label, kind)) return null;
      const shell = zone === "bottom" ? "bottom" : "top";
      const pitchKey = shell + ":" + midi;
      if (pitches.has(pitchKey) || labels.has(label)) return null;
      pitches.add(pitchKey);
      labels.add(label);
      fields.set(JSON.stringify(note), [...note, home, label]);
      counts[zone] += 1;
    }
    return counts.ding === 1 ? { fields, counts } : null;
  }

  function readGeometry(raw, rules, mapKey) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const geometry = {};
    for (const [key, value] of Object.entries(raw)) {
      if (key === mapKey) continue;
      if (!Object.hasOwn(rules, key) || !rules[key](value)) return null;
      geometry[key] = value;
    }
    return geometry.r_ding !== undefined && geometry.n_in !== undefined ? geometry : null;
  }

  function readKeyedPositions(rows, fields, limit, checkPosition) {
    if (!Array.isArray(rows) || rows.length > limit) return null;
    const positions = [];
    const seen = new Set();
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2 || !Array.isArray(row[1])) return null;
      const note = identity(row[0]);
      if (!note) return null;
      const key = JSON.stringify(note);
      const field = fields.get(key);
      if (!field || seen.has(key) || !checkPosition(row[1], field)) return null;
      positions.push([note, row[1].slice()]);
      seen.add(key);
    }
    return positions;
  }

  function fitsStandardExtent(geometry, counts) {
    const g = geometry;
    // The extent and legacy fallback match pan() in units of its radius.
    const extent = g.ext ?? (g.bottom ? g.bottom + g.r_bnote + g.n_out + 0.14 : 1.06);
    const labelReach = g.r_note * NUMBER_SCALE * LABEL_REACH;
    const reaches = [1.01, Math.abs(g.ding_dy ?? 0) + g.r_ding + 0.006];
    if (g.inner_ring) reaches.push(g.inner_ring + 0.005);
    if (g.bottom) reaches.push(g.bottom + 0.007);
    if (counts.rim) {
      const label = g.rim_num_out ? g.rim + g.r_note + g.n_in : g.rim - g.r_note - g.n_in;
      reaches.push(g.rim + g.r_note + 0.006, Math.abs(label) + labelReach);
    }
    if (counts.inner) {
      reaches.push(g.inner + g.r_note + 0.006, Math.abs(g.inner - g.r_note - g.n_in) + labelReach);
    }
    if (counts.bottom) {
      reaches.push(g.bottom + g.r_bnote + 0.006, g.bottom + g.r_bnote + g.n_out + labelReach);
    }
    for (const [, xy] of g.innerLabels ?? []) reaches.push(Math.hypot(xy[0], xy[1]) + labelReach);
    return extent >= Math.max(...reaches);
  }

  function readStandard(raw, { fields, counts }) {
    const geometry = readGeometry(raw, STANDARD_GEOMETRY, "innerLabels");
    if (!geometry || geometry.r_note === undefined ||
        (counts.rim && !(geometry.rim > 0)) ||
        (counts.inner && !(geometry.inner > 0)) ||
        (counts.bottom && (!(geometry.bottom > 0) || !(geometry.r_bnote > 0) || geometry.n_out === undefined))) {
      return null;
    }
    if (Object.hasOwn(raw, "innerLabels")) {
      const labels = readKeyedPositions(raw.innerLabels, fields, counts.inner, (xy, field) =>
        field[3] === "inner" && xy.length === 2 && xy.every(value => numberIn(value, -1, 1)) &&
        Math.hypot(xy[0], xy[1]) <= 1);
      if (!labels) return null;
      geometry.innerLabels = labels;
    }
    return fitsStandardExtent(geometry, counts) ? geometry : null;
  }

  function fitsMainOnlyNeotoneExtent(geometry, positions) {
    const draw = FIXED_NEOTONE;
    // profileExtent does not expand for supplied main circles. Check them
    // against the same square viewBox and inward number position as neoSvg.
    const ding = geometry.r_ding + Math.abs(geometry.ding_dy ?? 0);
    const extent = Math.max(draw.numberOut + NUMBER_SCALE * draw.radius / 2, ding) + draw.extentMargin;
    return positions.every(([, [degrees, orbit, r]]) => {
      const radians = degrees * Math.PI / 180;
      const axis = Math.max(Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians)));
      const circleReach = orbit * axis + r + draw.outline / 2;
      const numberOrbit = orbit - r - geometry.n_in;
      const numberSize = Math.max(NUMBER_SCALE * draw.numberGlyph * r, 0.036);
      const numberReach = Math.abs(numberOrbit) * axis + numberSize * LABEL_REACH;
      return Math.max(circleReach, numberReach) <= extent;
    });
  }

  function readNeotone(raw, { fields, counts }) {
    const geometry = readGeometry(raw, NEOTONE_GEOMETRY, "place");
    const count = counts.rim + counts.bottom;
    if (!geometry || !Object.hasOwn(raw, "place")) return null;
    const occupied = new Set();
    const positions = readKeyedPositions(raw.place, fields, count, (slot, field) => {
      const [, , , zone, , label] = field;
      const [degrees, orbit, r, role, lensCentre, lensRadius] = slot;
      const main = zone === "rim" && role === "main";
      const mutant = zone === "bottom" && role === "mutant";
      if ((!main && !mutant) || !angle(degrees) || !radius(orbit) || !radius(r) ||
          slot.length !== (mutant ? 6 : 4)) return false;
      const lane = role + ":" + degrees;
      if (occupied.has(lane)) return false;
      if (counts.bottom) {
        // With a mutant present neoPlan uses a fixed shape, with occupancy
        // looked up by exact angle. Reject a competing geometry declaration.
        const draw = FIXED_NEOTONE;
        const index = Number(main ? label : label.slice(1)) - 1;
        if (degrees !== (draw.angles[index] + (geometry.turn ?? 0)) % 360 ||
            orbit !== draw.orbit || r !== draw.radius ||
            (mutant && (lensCentre !== draw.lensCentre || lensRadius !== draw.lensRadius))) return false;
      }
      occupied.add(lane);
      return true;
    });
    if (!positions || positions.length !== count || (!counts.bottom && !fitsMainOnlyNeotoneExtent(geometry, positions))) {
      return null;
    }
    geometry.place = positions;
    return geometry;
  }

  function readSnapshotProjection(raw) {
    if (!Array.isArray(raw) || raw.length !== 4) return failure("INVALID_SNAPSHOT_PROJECTION");
    const [version, kind, fieldRows, rawGeometry] = raw;
    if (version !== PROJECTION_VERSION) return failure("UNSUPPORTED_SNAPSHOT_PROJECTION");
    if (kind !== "standard" && kind !== "neotone") return failure("INVALID_SNAPSHOT_LAYOUT");
    const result = readFields(fieldRows, kind);
    if (!result) return failure("INVALID_SNAPSHOT_FIELDS");
    const geometry = kind === "standard" ? readStandard(rawGeometry, result) : readNeotone(rawGeometry, result);
    if (!geometry) return failure("INVALID_SNAPSHOT_GEOMETRY");
    return { ok: true, value: [version, kind, [...result.fields.values()], geometry] };
  }

  function compareIdentity(a, b) {
    const left = JSON.stringify(a.slice(0, 4));
    const right = JSON.stringify(b.slice(0, 4));
    return left < right ? -1 : Number(left > right);
  }

  function projectSnapshotDeck(deck) {
    const rawFields = deck?.fields;
    if (!rawFields || typeof rawFields !== "object" || Array.isArray(rawFields)) {
      return failure("INVALID_SNAPSHOT_FIELDS");
    }
    const entries = Object.entries(rawFields);
    if (entries.length > MAX_FIELDS) return failure("INVALID_SNAPSHOT_FIELDS");
    const byId = new Map();
    for (const [id, row] of entries) {
      const numericId = Number(id);
      if (!Number.isSafeInteger(numericId) || numericId < 0 || String(numericId) !== id ||
          !Array.isArray(row) || row.length !== 6) return failure("INVALID_SNAPSHOT_FIELDS");
      byId.set(id, row);
    }

    const raw = deck.geom;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return failure("INVALID_SNAPSHOT_GEOMETRY");
    const kind = raw.place ? "neotone" : "standard";
    const rules = kind === "neotone" ? NEOTONE_GEOMETRY : STANDARD_GEOMETRY;
    const mapKey = kind === "neotone" ? "place" : "innerLabels";
    const geometry = {};
    // Walk the whitelist rather than the app object's insertion order. Preserve
    // actual omissions, including the built-in Standard viewBox fallback.
    for (const key of Object.keys(rules)) {
      if (Object.hasOwn(raw, key)) geometry[key] = raw[key];
    }
    if (Object.hasOwn(raw, mapKey)) {
      const map = raw[mapKey];
      if (!map || typeof map !== "object" || Array.isArray(map)) return failure("INVALID_SNAPSHOT_GEOMETRY");
      const positions = [];
      for (const [id, value] of Object.entries(map)) {
        const field = byId.get(id);
        if (!field) return failure("INVALID_SNAPSHOT_GEOMETRY");
        positions.push([field.slice(0, 4), value]);
      }
      geometry[mapKey] = positions;
    }
    const checked = readSnapshotProjection([PROJECTION_VERSION, kind, [...byId.values()], geometry]);
    if (!checked.ok) return checked;
    const [, , fields, validatedGeometry] = checked.value;
    fields.sort(compareIdentity);
    validatedGeometry[mapKey]?.sort(([left], [right]) => compareIdentity(left, right));
    return checked;
  }

  const api = { readSnapshotProjection, projectSnapshotDeck };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HPEEmbedSnapshotProjection = api;
})(globalThis);
