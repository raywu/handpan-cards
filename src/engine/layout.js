/* HPE.layout - the D12 geometry solver for generated pans.
 *
 * Plain script, no module wrapper: index.html is a single self-contained file
 * by contract, so this text has to be inlinable verbatim. `var`, not `const`,
 * so the namespace lands on the global object of a node:vm context too.
 *
 * Normative source: docs/ENGINE-SPEC.md sections 1, 4, 11, 13, 16, 17;
 * docs/SCALE_ENGINE_PLAN.md D7, D12 and "pan() does not generalise";
 * CLAUDE.md "Instrument layouts".
 *
 * `solve` never changes a zone (spec section 4, D14 as amended) and always
 * emits the FULL geom shape - every key pan() reads, zeroes and false where a
 * zone is empty, never a missing key and never null - because pan() yields NaN
 * for a missing key. Built-in decks bypass this module entirely.
 *
 * Generated pans run one direction on every rim, odd or even: odd-numbered
 * notes on the right, even-numbered on the left. `anchor` ("one", the default,
 * or "between") only chooses where note 1 sits: at bottom centre, or half a
 * step to its right. The ding sits in the centre (r_ding 0.2, ding_dy 0) and
 * moves toward the player, Pygmy style (r_ding 0.19, ding_dy 0.1425), only
 * when the pan has inner notes. Two reflections, `mirror` (rim and inner
 * rings) and `mirrorBottom` (bottom ring), are resolved by `resolveMirrors`.
 *
 * `options.seats` is the user's correction of the generated layout: one
 * permutation per ring (`rim`, `inner`, `bottom`), each validated against its
 * own ring, so no input can seat a note in another ring. Absent is the
 * generated default; see readSeats below. The legacy flat `order` of versions
 * 1 and 2 is read only by `seatsFromOrder`.
 */
var HPE = (typeof HPE !== "undefined") ? HPE : {};

(function (HPE) {
  "use strict";

  /* ---- D12 fixed geometry, anchored on the built-in literals ------------- */

  var R_DING = 0.19;          /* pygmy literal: the enlarged, offset ding    */
  var DING_DY = 0.1425;       /* offset toward the player                    */
  var R_DING_CENTRED = 0.2;   /* amara / hijaz literal: the centred ding     */
  var RIM_PLAIN = 0.745;      /* hijaz / amara literal, no inner ring        */
  var RIM_WITH_INNER = 0.722; /* pygmy literal, inner fields present         */
  var INNER_ORB = 0.38;       /* pygmy literal                               */
  var BOTTOM_ORB = 1.15;      /* pygmy literal, x-ray ring outside the shell */
  var INNER_RING_DECOR = 0.355; /* hijaz / amara decorative circle           */

  /* The inner fan (A13): k notes spread over INNER_SPAN degrees about top
   * centre, INNER_STEP_MAX apart at most, dealt from the two ends inward. One
   * note sits at 90 and two at 128 and 52 (Pygmy's pair) without a special
   * case. The ding offset (A14) starts at DING_DY and rises by DING_DY_STEP
   * until every inner index number is INNER_CLEARANCE clear of the ding, to
   * DING_DY_MAX. These four, with the step cap, are what G-RENDER retunes. */
  var INNER_SPAN = 180;
  var INNER_STEP_MAX = 76;
  var DING_DY_STEP = 0.0025;
  var INNER_CLEARANCE = 0.01;
  var DING_DY_MAX = 0.30;

  /* The legibility floor (A16, D15): print scale is R = round(PRINT_HALF /
   * ext, 1) points, and a label under LABEL_FLOOR_PT is crowded. The ratios
   * are HPE.core.LABEL_RULE's, read at call time in labelFloor, and
   * tests/test_pdf_parity.py pins them to tools/hifi.py. */
  var PRINT_HALF = 74;
  var LABEL_FLOOR_PT = 3.6;

  var R_NOTE_MAX = 0.19;      /* hijaz / amara literal                       */
  var R_BNOTE_MAX = 0.1188;   /* pygmy literal                               */
  var N_IN_PLAIN = 0.085;     /* hijaz / amara literal (numbers inward)      */
  var N_IN_OUT = 0.052;       /* pygmy literal (rim numbers outward)         */
  var N_OUT = 0.068;          /* pygmy literal                               */

  var F_DING_RATIO = 0.6;     /* 0.114 / 0.19   (pygmy)                      */
  var F_NOTE_RATIO = 0.765;   /* 0.109 / 0.1425 (pygmy)                      */
  var F_NUM_RATIO = 0.64;     /* 0.0912 / 0.1425 (pygmy)                     */
  var F_BNOTE_RATIO = 0.784;  /* 0.0931 / 0.1188 (pygmy)                     */

  var PACK = 0.85;            /* clearance factor on the tightest pair       */
  var DING_PACK = 0.9;        /* clearance factor against the ding           */
  var LABEL_REACH = 0.7;      /* how far a number glyph reaches from its box */
  var EXT_PAD = 0.06;         /* 1.0 + 0.06 reproduces pan()'s plain 1.06    */

  var DEG = Math.PI / 180;

  /* ---- small helpers ---------------------------------------------------- */

  function norm(angle) {
    return ((angle % 360) + 360) % 360;
  }

  function round(value, places) {
    var f = Math.pow(10, places);
    return Math.round(value * f) / f;
  }

  // Finding 10 (2026-09-30 quality-refactor plan): fieldsOf is
  // HPE.core's own helper; layout.js always loads after core.js (every
  // caller's loadEngine list includes "core" ahead of "layout"), so this
  // module just delegates rather than keeping its own copy.
  function fieldsOf(seedOrFields) {
    return HPE.core.fieldsOf(seedOrFields);
  }

  /* Section 2's enum is CLOSED and carries no code for "that correction is not
   * a permutation", so a rejected `order` is BAD_NOTE naming the value, exactly
   * as core.parseSeed names an unparseable token. */
  function badNote(token) {
    return HPE.core.badNote(token);
  }

  function point(orb, angle) {
    return [orb * Math.cos(angle * DEG), orb * Math.sin(angle * DEG)];
  }

  function distance(a, b) {
    var dx = a[0] - b[0];
    var dy = a[1] - b[1];
    return Math.sqrt(dx * dx + dy * dy);
  }

  function minPairDistance(points) {
    var best = Infinity;
    var i;
    var j;
    for (i = 0; i < points.length; i += 1) {
      for (j = i + 1; j < points.length; j += 1) {
        best = Math.min(best, distance(points[i], points[j]));
      }
    }
    return best;
  }

  /* ---- the zig-zag (CLAUDE.md "Instrument layouts") ---------------------- */

  /* The rim, one rule for both parities (plan 7.1). With step = 360 / count
   * and i counting from 0, anchor "one" seats note i at
   * 270 + s * ceil(i / 2) * step and anchor "between" at
   * 270 + s * (floor(i / 2) + 0.5) * step, s being +1 for even i and -1 for
   * odd i: odd-numbered notes on the right, even-numbered on the left. "one"
   * puts note 1 at bottom centre (hijaz, amara, kurd); "between" straddles it
   * with note 1 on the right (pygmy: 290, 250, 330, ... 90). */
  function rimAngles(count, anchor) {
    var step = count > 0 ? 360 / count : 0;
    var between = anchor === "between";
    var out = [];
    var i;
    for (i = 0; i < count; i += 1) {
      var sign = (i % 2 === 1) ? -1 : 1;
      var magnitude = between ? Math.floor(i / 2) + 0.5 : Math.ceil(i / 2);
      out.push(norm(270 + sign * magnitude * step));
    }
    return out;
  }

  /* The bottom shell in x-ray view: an evenly spread ring that starts just
   * right of bottom centre and alternates, reproducing the verified pygmy
   * sequence (300, 240, 0, 180, 60, 120) at N = 6. */
  function bottomAngles(count) {
    var step = count > 0 ? 360 / count : 0;
    var anchor = 270 + step / 2;
    var out = [];
    var i;
    for (i = 0; i < count; i += 1) {
      var magnitude = Math.ceil(i / 2);
      var sign = (i % 2 === 1) ? -1 : 1;
      out.push(norm(anchor + sign * magnitude * step));
    }
    return out;
  }

  function isCentred(counts) {
    return counts.inner === 0;
  }

  function innerAngles(count) {
    var out = [];
    if (count < 1) return out;
    var step = count > 1 ? Math.min(INNER_STEP_MAX, INNER_SPAN / (count - 1)) : 0;
    var left = 90 + step * (count - 1) / 2;
    var i;
    for (i = 0; i < count; i += 1) {
      var j = Math.floor(i / 2);
      out.push(i % 2 === 0 ? left - j * step : left - (count - 1 - j) * step);
    }
    return out;
  }

  function angularDistance(first, second) {
    return Math.abs(norm(first - second + 180) - 180);
  }

  function guidedGrid(zone, count, basis) {
    if (basis) {
      var home = zone === "inner" ? innerAngles(count) : rimAngles(count, basis);
      return mirrored(home, false);
    }
    if (zone === "inner") return innerAngles(count);
    return Array.from({ length: count }, function (_, index) {
      return 90 + index * 360 / count;
    });
  }

  // Store the grid size and seat IDs so sparse grids keep exact positions.
  function readGuided(value, counts, reflect) {
    if (value === undefined || value === null) return { ok: true, value: null };
    if (typeof value !== "object" || isArray(value)) return badNote(value);
    var keys = Object.keys(value);
    if (!keys.length) return { ok: true, value: null };
    var decoded = {};
    for (var i = 0; i < keys.length; i += 1) {
      var zone = keys[i];
      if (zone !== "rim" && zone !== "inner") return badNote(value);
      var row = value[zone];
      var basis = row && row.basis;
      if (basis !== undefined && (zone === "rim" ? basis !== "one" && basis !== "between" : basis !== "inner"))
        return badNote(value);
      var min = basis ? 1 : zone === "rim" ? 7 : 3;
      var max = zone === "rim" ? 12 : 6;
      if (!row || !Number.isInteger(row.size) || row.size < min || row.size > max ||
          !isArray(row.seats) || !row.seats.length || row.seats.length !== counts[zone]) return badNote(value);
      var grid = guidedGrid(zone, row.size, basis);
      var seen = {};
      var angles = [];
      for (var j = 0; j < row.seats.length; j += 1) {
        var seat = row.seats[j];
        if (!Number.isInteger(seat) || seat < 0 || seat >= grid.length || seen[seat]) return badNote(value);
        seen[seat] = true;
        var angle = reflect ? norm(180 - grid[seat]) : grid[seat];
        if (angle >= 360) angle -= 360;
        angles.push(basis ? round(angle, 1) : angle);
      }
      decoded[zone] = angles;
    }
    return { ok: true, value: decoded };
  }

  // Preview and commit can consume the same proposal. The acceptance callback
  // checks the combined layout, including circles and numbers on the other ring.
  function projectGuided(rings, request, accepts) {
    var zone = request.zone;
    if (zone !== "rim" && zone !== "inner") return { reason: "zone" };
    var limits = zone === "rim" ? [7, 12] : [3, 6];
    var carry = { rim: rings.rim, inner: rings.inner };
    ["rim", "inner"].forEach(function (ring) {
      carry[ring] = rings[ring].filter(function (note) { return note.id !== request.id; });
    });
    var existing = carry[zone];
    if (existing.length >= limits[1]) return { reason: "capacity" };
    var currentSize = request.gridSize || limits[0];
    var growing = existing.length >= currentSize;
    var size = growing ? Math.max(limits[0], existing.length + 1) : currentSize;
    var basis = growing ? undefined : request.gridBasis ||
      (zone === "rim" && size === 7 && request.initialRimBasis === "one" ? "one" : undefined);
    var slots = guidedGrid(zone, size, basis);
    var aim = Number.isFinite(request.angle) ? request.angle : 90;
    var ranked = slots.slice().sort(function (a, b) {
      return angularDistance(a, aim) - angularDistance(b, aim);
    });
    var occupied = function (angle) {
      return existing.some(function (note) { return angularDistance(note.angle, angle) < 1e-7; });
    };
    var landing = growing ? ranked[0] : ranked.find(function (angle) { return !occupied(angle); });
    if (landing === undefined) return { reason: "clearance" };
    var newNote = { id: request.id, angle: norm(landing), pinned: false };
    function candidate(notes) {
      var result = Object.assign({}, carry);
      result[zone] = notes.concat(newNote);
      return result;
    }
    if (!growing) {
      // Legacy automatic layouts can start off-grid. Keep notes already on
      // the new grid, then assign each remaining note its nearest free seat.
      var available = slots.filter(function (angle) {
        return angle !== landing && !occupied(angle);
      });
      var shifted = false;
      var pinConflict = false;
      var mapped = existing.map(function (note) {
        if (slots.some(function (angle) { return angularDistance(note.angle, angle) < 1e-7; })) return note;
        if (note.pinned) { pinConflict = true; return note; }
        available.sort(function (a, b) {
          return angularDistance(a, note.angle) - angularDistance(b, note.angle);
        });
        shifted = true;
        return Object.assign({}, note, { angle: norm(available.shift()) });
      });
      if (pinConflict) return { reason: "pins" };
      var direct = candidate(mapped);
      if (accepts && !accepts(direct, slots.length, basis)) return { reason: "clearance" };
      return { rings: direct, landing: newNote.angle, gridSize: slots.length, basis: basis, expanded: false, reflow: shifted };
    }
    var order = existing.slice().sort(function (a, b) { return norm(a.angle) - norm(b.angle); });
    var seats = slots.filter(function (angle) { return angle !== landing; }).map(norm).sort(function (a, b) {
      return a - b;
    });
    var best;
    var bestCost = Infinity;
    // Cyclops is an arc. Only the rim may rotate its existing note sequence.
    var rotations = zone === "rim" ? order.length : 1;
    var pinCompatible = false;
    for (var offset = 0; offset < rotations; offset += 1) {
      var moved = order.map(function (note, index) {
        return Object.assign({}, note, { angle: seats[(index + offset) % seats.length] });
      });
      if (moved.some(function (note, index) {
        return note.pinned && angularDistance(note.angle, order[index].angle) > 1e-7;
      })) continue;
      pinCompatible = true;
      var cost = moved.reduce(function (sum, note, index) {
        return sum + angularDistance(note.angle, order[index].angle);
      }, 0);
      if (cost >= bestCost) continue;
      var next = candidate(moved);
      if (accepts && !accepts(next, slots.length, basis)) continue;
      best = next;
      bestCost = cost;
    }
    if (!best) return { reason: pinCompatible ? "clearance" : "pins" };
    return { rings: best, landing: newNote.angle, gridSize: slots.length, basis: basis, expanded: true, reflow: bestCost > 1e-7 };
  }

  /* ---- the solver -------------------------------------------------------- */

  function byNumber(a, b) { return Number(a) - Number(b); }

  function collect(fields) {
    var zones = { ding: [], rim: [], inner: [], bottom: [] };
    var id;
    for (id in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, id)) continue;
      var zone = fields[id][3];
      if (!Object.prototype.hasOwnProperty.call(zones, zone)) continue;
      zones[zone].push(id);
    }
    zones.ding.sort(byNumber);
    zones.rim.sort(byNumber);
    zones.inner.sort(byNumber);
    zones.bottom.sort(byNumber);
    return zones;
  }

  /* ---- the D5 layout correction ----------------------------------------- */

  /* `options.seats` is the ONE layout-correction option: an object with
   * optional `rim`, `inner` and `bottom`, each a permutation of that ring's
   * seat indices [0 .. n-1], where entry i is the seat the ring's i-th note
   * (ascending by id) takes. A missing, null or undefined ring is the
   * generated default, so every deck that never opened the layout editor
   * solves byte-identically to how it always did. Every ring is checked
   * against its OWN length: a seat in another ring does not exist.
   *
   * Returns a result, never a throw: seats that are not exactly that are
   * BAD_NOTE. `value` is null when no ring carries a list. */
  function readSeats(value, counts) {
    if (value === undefined || value === null) return { ok: true, value: null };
    if (typeof value !== "object" || isArray(value)) return badNote(value);
    var key;
    for (key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key) && ZONES.indexOf(key) < 0) {
        return badNote(value);
      }
    }
    var out = {};
    var any = false;
    for (var z = 0; z < ZONES.length; z += 1) {
      var ring = ZONES[z];
      var list = value[ring];
      if (list === undefined || list === null) continue;
      if (!isPermutation(list, counts[ring])) return badNote(list);
      out[ring] = list.slice();
      any = true;
    }
    return { ok: true, value: any ? out : null };
  }

  var ZONES = ["rim", "inner", "bottom"];

  function isPermutation(list, n) {
    if (!isArray(list) || list.length !== n) return false;
    var seen = {};
    for (var i = 0; i < n; i += 1) {
      var seat = list[i];
      if (typeof seat !== "number" || !isFinite(seat) ||
          seat !== Math.floor(seat) || seat < 0 || seat >= n ||
          Object.prototype.hasOwnProperty.call(seen, String(seat))) {
        return false;
      }
      seen[String(seat)] = true;
    }
    return true;
  }

  /* The ONE converter from the legacy flat `order` (versions 1 and 2): a
   * permutation of [0 .. n-1] over the non-ding fields in the order collect()
   * yields them (rim, then inner, then bottom), where order[i] is the solved
   * slot field i takes. It converts only when every index stays inside the
   * ring it started in; one that leaves its ring is BAD_NOTE. A ring that
   * comes out as the identity is left out, and an order with nothing to say
   * converts to null (the default arrangement). */
  function seatsFromOrder(order, counts) {
    if (order === undefined || order === null) return { ok: true, value: null };
    var n = counts.rim + counts.inner + counts.bottom;
    if (!isPermutation(order, n)) return badNote(order);
    var out = {};
    var any = false;
    var offset = 0;
    for (var z = 0; z < ZONES.length; z += 1) {
      var ring = ZONES[z];
      var size = counts[ring];
      var list = [];
      var identity = true;
      for (var i = 0; i < size; i += 1) {
        var seat = order[offset + i] - offset;
        if (seat < 0 || seat >= size) return badNote(order);
        if (seat !== i) identity = false;
        list.push(seat);
      }
      if (!identity) { out[ring] = list; any = true; }
      offset += size;
    }
    return { ok: true, value: any ? out : null };
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === "[object Array]";
  }

  /* The solved slot of every non-ding field, in the order collect() yields
   * them: rim slots, then inner, then bottom. `seatsFromOrder` reads over
   * exactly this sequence. */
  function slotOrder(zoneCounts) {
    var out = [];
    var i;
    for (i = 0; i < zoneCounts.rim; i += 1) out.push("rim");
    for (i = 0; i < zoneCounts.inner; i += 1) out.push("inner");
    for (i = 0; i < zoneCounts.bottom; i += 1) out.push("bottom");
    return out;
  }

  function countsOf(zones) {
    return { rim: zones.rim.length, inner: zones.inner.length, bottom: zones.bottom.length };
  }

  function mirrored(list, mirror) {
    var out = [];
    var i;
    for (i = 0; i < list.length; i += 1) {
      out.push(round(mirror ? norm(180 - list[i]) : list[i], 1));
    }
    return out;
  }

  /* Per-zone placement: each zone's evenly spread angles, mirrored and rounded. */
  function placeZones(counts, top, bottom, anchor) {
    return {
      rims: mirrored(rimAngles(counts.rim, anchor), top),
      inners: mirrored(innerAngles(counts.inner), top),
      bottoms: mirrored(bottomAngles(counts.bottom), bottom)
    };
  }

  /* M(i): the index of the unmirrored angle a reflected note lands on, so a
   * mirrored position reads the number it shows unmirrored (owner 2026-10-30).
   * Identity when the ring is not mirrored. */
  function mirrorPartner(list, mirror) {
    var out = [];
    var i;
    var j;
    for (i = 0; i < list.length; i += 1) {
      var found = i;
      if (mirror) {
        for (j = 0; j < list.length; j += 1) {
          var d = Math.abs(norm(180 - list[i]) - norm(list[j]));
          if (Math.min(d, 360 - d) < 1e-6) { found = j; break; }
        }
      }
      out.push(found);
    }
    return out;
  }

  function partnersOf(counts, top, bottom, anchor) {
    return {
      rim: mirrorPartner(rimAngles(counts.rim, anchor), top),
      inner: mirrorPartner(innerAngles(counts.inner), top),
      bottom: mirrorPartner(bottomAngles(counts.bottom), bottom)
    };
  }

  /* The one place the two reflections are resolved (plan 20.5, AM-5). TOP is
   * the call's `mirror` if the key is present, else the seed's. BOTTOM is the
   * call's `mirrorBottom` if present, else the seed's `mirrorBottom` if
   * present, else the top value. */
  function resolveMirrors(options, seedOptions) {
    var call = options || {};
    var seed = seedOptions || {};
    var top = !!(("mirror" in call) ? call.mirror : seed.mirror);
    var bottom = ("mirrorBottom" in call) ? !!call.mirrorBottom :
      (("mirrorBottom" in seed) ? !!seed.mirrorBottom : top);
    return { top: top, bottom: bottom };
  }

  function resolveAnchor(options, seedOptions) {
    var call = options || {};
    var seed = seedOptions || {};
    var anchor = ("anchor" in call) ? call.anchor : seed.anchor;
    return anchor === "between" ? "between" : "one";
  }

  function geometryAt(counts, placed, dingDy) {
    var rims = placed.rims;
    var inners = placed.inners;
    var bottoms = placed.bottoms;
    var hasRim = counts.rim > 0;
    var hasInner = counts.inner > 0;
    var hasBottom = counts.bottom > 0;
    var rDing = isCentred(counts) ? R_DING_CENTRED : R_DING;

    var rimOrb = hasRim ? (hasInner ? RIM_WITH_INNER : RIM_PLAIN) : 0;
    var innerOrb = hasInner ? INNER_ORB : 0;
    var bottomOrb = hasBottom ? BOTTOM_ORB : 0;

    /* r_note: the largest circle that keeps every top field clear of every
     * other top field and of the ding, never larger than the built-in max.
     * The packing bound, not a cap on the count, sets the radius. */
    var topPoints = [];
    var i;
    for (i = 0; i < rims.length; i += 1) topPoints.push(point(rimOrb, rims[i]));
    for (i = 0; i < inners.length; i += 1) topPoints.push(point(innerOrb, inners[i]));

    var dingPoint = [0, -dingDy];
    var dingClear = Infinity;
    for (i = 0; i < topPoints.length; i += 1) {
      dingClear = Math.min(dingClear, distance(topPoints[i], dingPoint) - rDing);
    }

    var rNote = R_NOTE_MAX;
    var pairs = minPairDistance(topPoints);
    if (isFinite(pairs)) rNote = Math.min(rNote, PACK * pairs / 2);
    if (isFinite(dingClear)) rNote = Math.min(rNote, DING_PACK * dingClear);
    rNote = topPoints.length ? round(rNote, 4) : 0;

    var bottomPoints = [];
    for (i = 0; i < bottoms.length; i += 1) bottomPoints.push(point(bottomOrb, bottoms[i]));
    var rBnote = 0;
    if (hasBottom) {
      rBnote = R_BNOTE_MAX;
      var bottomPairs = minPairDistance(bottomPoints);
      if (isFinite(bottomPairs)) rBnote = Math.min(rBnote, PACK * bottomPairs / 2);
      rBnote = round(rBnote, 4);
    }

    var fNote = round(F_NOTE_RATIO * rNote, 4);
    var fNum = round(F_NUM_RATIO * rNote, 4);
    var fBnote = round(F_BNOTE_RATIO * rBnote, 4);
    var rimNumOut = hasInner;
    var nIn = topPoints.length ? (rimNumOut ? N_IN_OUT : N_IN_PLAIN) : 0;
    var nOut = hasBottom ? N_OUT : 0;

    /* ext: the furthest drawn element, in R units - the outermost circle edge
     * plus its number-label reach, padded. Generated decks only (section 11). */
    var reach = 1;                                   /* the shell circle itself */
    reach = Math.max(reach, dingDy + rDing);
    if (hasRim) {
      reach = Math.max(reach, rimOrb + rNote);
      if (rimNumOut) reach = Math.max(reach, rimOrb + rNote + nIn + fNum * LABEL_REACH);
    }
    if (hasInner) reach = Math.max(reach, innerOrb + rNote);
    if (hasBottom) {
      reach = Math.max(reach, bottomOrb + rBnote);
      reach = Math.max(reach, bottomOrb + rBnote + nOut + fNum * LABEL_REACH);
    }
    var ext = round(reach + EXT_PAD, 4);

    return {
      rim: round(rimOrb, 4),
      inner: round(innerOrb, 4),
      bottom: round(bottomOrb, 4),
      r_ding: rDing,
      ding_dy: dingDy,
      r_note: rNote,
      r_bnote: rBnote,
      inner_ring: hasInner ? 0 : INNER_RING_DECOR,
      f_ding: round(F_DING_RATIO * rDing, 4),
      f_note: fNote,
      f_bnote: fBnote,
      f_num: fNum,
      n_in: round(nIn, 4),
      n_out: round(nOut, 4),
      rim_num_out: rimNumOut,
      ext: ext
    };
  }

  /* A14: the ding offset is adaptive. Solve at DING_DY, then raise it one step
   * at a time while an inner index number (centred where pan() draws it,
   * `inner - r_note - n_in` along its seat, reaching LABEL_REACH x f_num)
   * sits closer than INNER_CLEARANCE to the ding's edge, up to DING_DY_MAX.
   * A pan with no inner notes has a centred ding and never loops. */
  function innerClearance(geom, inners) {
    var best = Infinity;
    var radius = geom.inner - geom.r_note - geom.n_in;
    var i;
    for (i = 0; i < inners.length; i += 1) {
      var at = point(radius, inners[i]);
      var gap = distance(at, [0, -geom.ding_dy]) - geom.r_ding - LABEL_REACH * geom.f_num;
      best = Math.min(best, gap);
    }
    return best;
  }

  function geometry(counts, placed) {
    if (isCentred(counts)) return geometryAt(counts, placed, 0);
    var step = 0;
    var geom = geometryAt(counts, placed, DING_DY);
    while (geom.ding_dy < DING_DY_MAX &&
           innerClearance(geom, placed.inners) < INNER_CLEARANCE) {
      step += 1;
      geom = geometryAt(counts, placed, round(DING_DY + step * DING_DY_STEP, 4));
    }
    return geom;
  }

  /* The smallest of the four glyph classes the warning counts (A16), in
   * points at print scale: top name, top octave digit, index number, bottom
   * name. The bottom octave digit is excluded (D15). A pan with nothing to
   * label has no floor; it reports PRINT_HALF, far above LABEL_FLOOR_PT. */
  function labelFloor(geom) {
    var rule = HPE.core.LABEL_RULE;
    var PRINT_NOTE_RATIO = rule.LABEL_RATIO_NOTE;
    var PRINT_BNOTE_RATIO = rule.LABEL_RATIO_BNOTE;
    var PRINT_NUM_RATIO = rule.NUM_RATIO;
    var PRINT_OCTAVE_RATIO = rule.OCTAVE_RATIO;
    var R = round(PRINT_HALF / geom.ext, 1);
    var sizes = [];
    if (geom.r_note > 0) {
      sizes.push(PRINT_NOTE_RATIO * geom.r_note * R * PRINT_OCTAVE_RATIO);
      sizes.push(PRINT_NOTE_RATIO * geom.r_note * R);
      sizes.push(PRINT_NUM_RATIO * geom.r_note * R);
    }
    if (geom.r_bnote > 0) sizes.push(PRINT_BNOTE_RATIO * geom.r_bnote * R);
    return sizes.length ? Math.min.apply(null, sizes) : PRINT_HALF;
  }

  /* The correction is applied LAST, to the note-to-seat assignment of each
   * ring on its own. The SET of solved angles is unchanged - seats say who
   * sits where, not where the seats are - so every geom value is untouched
   * and mirror, which reflects the ANGLES, composes with it either way. */
  function reseat(placed, seats) {
    var key = { rim: "rims", inner: "inners", bottom: "bottoms" };
    var out = { rims: placed.rims, inners: placed.inners, bottoms: placed.bottoms };
    for (var z = 0; z < ZONES.length; z += 1) {
      var list = seats[ZONES[z]];
      if (!list) continue;
      var slots = placed[key[ZONES[z]]];
      var moved = [];
      for (var i = 0; i < list.length; i += 1) moved.push(slots[list[i]]);
      out[key[ZONES[z]]] = moved;
    }
    return out;
  }

  /* `options.angles` is the free-placement option: an object whose keys are
   * `bottom` and `inner`, each a list with one entry per note of that ring
   * (ascending by id), each an integer multiple of ANGLE_STEP in [0, 360) or
   * null for the solved angle. Shape only is checked here; the floor needs
   * the geometry and the effective placement, so `solve` checks it through
   * bottomClash and innerClash. A missing, null or all-null list reads as
   * absent, and both absent reads as no option. */
  var ANGLE_STEP = 5;
  var ANGLE_RINGS = ["bottom", "inner"];

  function readAngleList(list, count) {
    if (list === undefined || list === null) return { ok: true, value: null };
    if (!isArray(list) || list.length !== count) return badNote(list);
    var any = false;
    for (var i = 0; i < list.length; i += 1) {
      var entry = list[i];
      if (entry === null) continue;
      if (typeof entry !== "number" || !isFinite(entry) ||
          entry !== Math.floor(entry) || entry % ANGLE_STEP !== 0 ||
          entry < 0 || entry >= 360) {
        return badNote(entry);
      }
      any = true;
    }
    return { ok: true, value: any ? list.slice() : null };
  }

  function readAngles(value, counts) {
    if (value === undefined || value === null) return { ok: true, value: null };
    if (typeof value !== "object" || isArray(value)) return badNote(value);
    var key;
    for (key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key) && ANGLE_RINGS.indexOf(key) < 0) {
        return badNote(value);
      }
    }
    var out = {};
    var any = false;
    for (var r = 0; r < ANGLE_RINGS.length; r += 1) {
      var read = readAngleList(value[ANGLE_RINGS[r]], counts[ANGLE_RINGS[r]]);
      if (!read.ok) return read;
      if (read.value) {
        out[ANGLE_RINGS[r]] = read.value;
        any = true;
      }
    }
    return { ok: true, value: any ? out : null };
  }

  /* The short way round between two angles, in degrees. */
  function angleGap(a, b) {
    var d = Math.abs(norm(a) - norm(b));
    return Math.min(d, 360 - d);
  }

  /* The smallest short-way gap between bottom notes at the given angles - the
   * default placement as solve rounds and mirrors it: infinite for one note. */
  function defaultBottomGap(angles) {
    var best = Infinity;
    for (var i = 0; i < angles.length; i += 1) {
      for (var j = i + 1; j < angles.length; j += 1) {
        best = Math.min(best, angleGap(angles[i], angles[j]));
      }
    }
    return best;
  }

  /* The floor between two bottom notes, in degrees: the smallest multiple of
   * ANGLE_STEP strictly above the angle at which two bottom circles touch,
   * capped by the default gap so the default placement always passes. */
  function bottomFloor(geom, defaults) {
    var count = defaults.length;
    if (count < 2) return 0;
    var touch = 2 * Math.asin(Math.min(1, geom.r_bnote / geom.bottom)) / DEG;
    var strict = (Math.floor(touch / ANGLE_STEP + 1e-9) + 1) * ANGLE_STEP;
    return Math.min(strict, defaultBottomGap(defaults));
  }

  var CLASH_EPS = 1e-9;

  /* The one floor predicate. `list` holds the effective angle of each bottom
   * note in ascending id order (a null entry keeps the field's own angle).
   * Returns the id of the first field note `i` at `list[i]` is too close to -
   * another bottom note under the floor, or a top-shell circle (rim, inner,
   * ding, at the angles `fields` carries and the default radii) it would
   * meet - or null. */
  function bottomClash(geom, fields, list, i) {
    var ids = collect(fields).bottom;
    var angleOf = function (k) {
      return list[k] === null || list[k] === undefined ? fields[ids[k]][4] : list[k];
    };
    var at = angleOf(i);
    var floor = bottomFloor(geom, ids.map(function (id) { return fields[id][4]; }));
    var k;
    for (k = 0; k < ids.length; k += 1) {
      if (k === i) continue;
      if (angleGap(at, angleOf(k)) < floor - CLASH_EPS) return ids[k];
    }
    var mine = point(geom.bottom, at);
    var id;
    for (id in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, id)) continue;
      var zone = fields[id][3];
      var there;
      var reach;
      if (zone === "rim" || zone === "inner") {
        there = point(zone === "rim" ? geom.rim : geom.inner, fields[id][4]);
        reach = geom.r_note;
      } else if (zone === "ding") {
        there = [0, -geom.ding_dy];
        reach = geom.r_ding;
      } else {
        continue;
      }
      if (distance(mine, there) < geom.r_bnote + reach - CLASH_EPS) return id;
    }
    return null;
  }

  /* The inner fan spans INNER_SPAN degrees about top centre, so a pinned inner
   * angle must lie within it. */
  function innerInSpan(angle) {
    return angleGap(angle, 90) <= INNER_SPAN / 2;
  }

  function innerFloor(geom, defaults) {
    var count = defaults.length;
    if (count < 2) return 0;
    var touch = 2 * Math.asin(Math.min(1, geom.r_note / geom.inner)) / DEG;
    var strict = (Math.floor(touch / ANGLE_STEP + 1e-9) + 1) * ANGLE_STEP;
    return Math.min(strict, defaultBottomGap(defaults));
  }

  /* The inner ring's floor predicate, bottomClash's twin: `list` holds the
   * effective angle of each inner note in ascending id order. An angle outside
   * the fan, or a pinned one whose number would sit under INNER_CLEARANCE
   * from the ding (the ding offset is not re-solved for a pin), is refused
   * (the id is the note itself), another inner note under
   * the floor, a rim or bottom circle it would meet, or the ding, is named. */
  function innerClash(geom, fields, list, i, deferLabel) {
    var ids = collect(fields).inner;
    var angleOf = function (k) {
      return list[k] === null || list[k] === undefined ? fields[ids[k]][4] : list[k];
    };
    var at = angleOf(i);
    if (!innerInSpan(at)) return ids[i];
    if (!deferLabel && at !== fields[ids[i]][4] && innerClearance(geom, [at]) < INNER_CLEARANCE) return ids[i];
    var floor = innerFloor(geom, ids.map(function (id) { return fields[id][4]; }));
    var k;
    for (k = 0; k < ids.length; k += 1) {
      if (k === i) continue;
      if (angleGap(at, angleOf(k)) < floor - CLASH_EPS) return ids[k];
    }
    var mine = point(geom.inner, at);
    var id;
    for (id in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, id)) continue;
      var zone = fields[id][3];
      var there;
      var reach;
      if (zone === "rim") {
        there = point(geom.rim, fields[id][4]);
        reach = geom.r_note;
      } else if (zone === "bottom") {
        there = point(geom.bottom, fields[id][4]);
        reach = geom.r_bnote;
      } else if (zone === "ding") {
        there = [0, -geom.ding_dy];
        reach = geom.r_ding;
      } else {
        continue;
      }
      if (distance(mine, there) < geom.r_note + reach - CLASH_EPS) return id;
    }
    return null;
  }

  /* The layout corrections of one call: `seats` (readSeats) and `angles`
   * (readAngles). With no angles this IS readSeats' result. With angles it is
   * the seats value (or an empty one) carrying `angles`, the EFFECTIVE bottom
   * list - given entries verbatim, null entries the solved angle after
   * mirrorBottom - which `merge` writes last, after reseat. Geometry is
   * computed from the default placement, so it is byte-identical with and
   * without the option. A bottom seats list beside angles is refused, and so
   * is any entry the floor (bottomClash) rejects. */
  function readCorrections(source, zones, mirrors, anchor, seatsValue, anglesValue, counts, grid) {
    var seats = readSeats(seatsValue, counts);
    if (!seats.ok) return seats;
    var angles = readAngles(anglesValue, counts);
    if (!angles.ok) return angles;
    if (!angles.value) return seats;
    var asked = angles.value;
    if (asked.bottom && seats.value && seats.value.bottom && seats.value.bottom.length) {
      return badNote(seats.value.bottom);
    }
    if (asked.inner && seats.value && seats.value.inner && seats.value.inner.length) {
      return badNote(seats.value.inner);
    }
    var home = placeZones(counts, mirrors.top, mirrors.bottom, anchor);
    var plainHome = placeZones(counts, false, false, anchor);
    if (grid) {
      if (grid.rim) home.rims = grid.rim;
      if (grid.inner) home.inners = grid.inner;
    }
    var geom = geometry(counts, home);
    var effective = function (given, solved) {
      return solved.map(function (angle, i) { return given[i] === null ? angle : given[i]; });
    };
    var bottoms = asked.bottom ? effective(asked.bottom, home.bottoms) : null;
    var inners = asked.inner ? effective(asked.inner, home.inners) : null;
    var homeFields = merge(source, zones, home, null);
    var i;
    if (bottoms) {
      var withInner = merge(source, zones, { rims: home.rims, inners: inners || home.inners, bottoms: home.bottoms }, null);
      for (i = 0; i < bottoms.length; i += 1) {
        if (bottomClash(geom, withInner, bottoms, i) !== null) return badNote(asked.bottom);
      }
    }
    if (inners) {
      var withBottom = merge(source, zones, { rims: home.rims, inners: home.inners, bottoms: bottoms || home.bottoms }, null);
      for (i = 0; i < inners.length; i += 1) {
        if (innerClash(geom, withBottom, inners, i, true) !== null) return badNote(asked.inner);
      }
    }
    var out = {};
    var key;
    for (key in (seats.value || {})) {
      if (Object.prototype.hasOwnProperty.call(seats.value, key)) out[key] = seats.value[key];
    }
    if (bottoms) {
      out.angles = bottoms;
    }
    if (inners) {
      out.innerAngles = inners;
      out.innerHome = plainHome.inners;
    }
    return { ok: true, value: out };
  }

  /* Merge: copy the source fields and write each zone's angle into slot 4.
   * Rule N: a seat's number is the default label of the note that sits there by
   * default, so the note in seat s carries seat s's label (slot 5). Labels are
   * read from `source`, never from the fields being written. */
  function merge(source, zones, placed, seats, partners) {
    if (seats && (seats.angles || seats.innerAngles)) {
      placed = { rims: placed.rims, inners: seats.innerAngles || placed.inners, bottoms: seats.angles || placed.bottoms };
    }
    var fields = {};
    var id;
    var i;
    for (id in source) {
      if (!Object.prototype.hasOwnProperty.call(source, id)) continue;
      fields[id] = source[id].slice();
    }
    for (i = 0; i < zones.ding.length; i += 1) fields[zones.ding[i]][4] = null;
    for (i = 0; i < zones.rim.length; i += 1) fields[zones.rim[i]][4] = placed.rims[i];
    for (i = 0; i < zones.inner.length; i += 1) fields[zones.inner[i]][4] = placed.inners[i];
    for (i = 0; i < zones.bottom.length; i += 1) fields[zones.bottom[i]][4] = placed.bottoms[i];
    for (var z = 0; z < ZONES.length; z += 1) {
      var list = seats && seats[ZONES[z]];
      var map = partners && partners[ZONES[z]];
      if (!list && !map) continue;
      var ids = zones[ZONES[z]];
      for (i = 0; i < ids.length; i += 1) {
        var seat = list ? list[i] : i;
        fields[ids[i]][5] = source[ids[map ? map[seat] : seat]][5];
      }
    }
    positionLabels(source, zones.bottom, fields, seats && seats.angles);
    if (seats && seats.innerAngles && seats.innerHome) {
      cyclicLabels(source, zones.inner, seats.innerHome, seats.innerAngles, fields);
    }
    return fields;
  }

  function turnOf(from, to) {
    var d = norm(to - from);
    return d > 180 ? d - 360 : d;
  }

  // Custom labels alternate from the player’s right, starting at the bottom.
  function bottomZigzagOrder(ids, fields) {
    var bottom = [], right = [], left = [], top = [];
    ids.forEach(function (id, i) {
      var sweep = norm(fields[id][4] - 270);
      if (sweep === 0) bottom.push(i);
      else if (sweep === 180) top.push(i);
      else if (sweep < 180) right.push({ i: i, distance: sweep });
      else left.push({ i: i, distance: 360 - sweep });
    });
    var upwards = function (a, b) { return a.distance - b.distance || a.i - b.i; };
    right.sort(upwards);
    left.sort(upwards);
    for (var n = 0; n < Math.max(right.length, left.length); n += 1) {
      if (n < right.length) bottom.push(right[n].i);
      if (n < left.length) bottom.push(left[n].i);
    }
    return bottom.concat(top);
  }

  /* Bottom numbers follow the drawn position: U1 is the note nearest bottom
   * centre (270), then upward by distance, right first on a tie. Distances
   * within 0.11 degrees tie (solved angles round to 0.1). */
  function positionLabels(source, ids, fields, custom) {
    if (custom) {
      var zigzag = bottomZigzagOrder(ids, fields);
      for (var j = 0; j < zigzag.length; j += 1) fields[ids[zigzag[j]]][5] = source[ids[j]][5];
      return;
    }
    var order = ids.map(function (id, i) { return i; });
    var key = function (i) {
      var a = fields[ids[i]][4];
      return { d: angleGap(a, 270), right: norm(a - 270) < 180 };
    };
    order.sort(function (x, y) {
      var kx = key(x);
      var ky = key(y);
      if (Math.abs(kx.d - ky.d) > 0.11) return kx.d - ky.d;
      if (kx.right !== ky.right) return kx.right ? -1 : 1;
      return x - y;
    });
    for (var k = 0; k < order.length; k += 1) fields[ids[order[k]]][5] = source[ids[k]][5];
  }

  function cyclicLabels(source, ids, home, placed, fields) {
    var n = ids.length;
    var H = [];
    var P = [];
    var i;
    for (i = 0; i < n; i += 1) H.push({ a: norm(home[i]), label: source[ids[i]][5] });
    for (i = 0; i < n; i += 1) P.push({ a: norm(placed[i]), i: i });
    H.sort(function (x, y) { return x.a - y.a; });
    P.sort(function (x, y) { return x.a - y.a || x.i - y.i; });
    var bestR = 0;
    var bestCost = null;
    var bestTurn = 0;
    for (var r = 0; r < n; r += 1) {
      var cost = 0;
      var turn = 0;
      for (i = 0; i < n; i += 1) {
        var d = turnOf(H[i].a, P[(i + r) % n].a);
        cost += Math.abs(d);
        turn += d;
      }
      if (bestCost === null || cost < bestCost - 1e-9 ||
          (cost < bestCost + 1e-9 && turn > bestTurn + 1e-9)) {
        bestCost = cost;
        bestTurn = turn;
        bestR = r;
      }
    }
    for (i = 0; i < n; i += 1) fields[ids[P[(i + bestR) % n].i]][5] = H[i].label;
  }

  /* ---- the Neotone profile (ENGINE-SPEC 18) ------------------------------ *
   * The frozen generic profile, a literal copy of
   * tests/fixtures/paired_profile_v4.json (a test holds them equal). Tonefield
   * k sits at angles[k-1]; slot pk is the main tonefield there, sk the mutant
   * tonefield (a lens) toward the centre of it. Fractions of R.
   */
  var PROFILE = {
    id: "paired", rev: 4, tonefields: 9,
    angles: [270, 230, 310, 190, 350, 150, 30, 110, 70],
    main: { orbit: 0.745, r: 0.19 },
    mutant: { depth: 0.45, r: 0.19 },
    ding: { r: 0.2, dy: 0 },
    decor: { r: 0.355 },
    n_in: 0.085, number_out: 1.0758, extent_margin: 0.06,
    slots: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9",
            "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"]
  };

  var ZONE_LETTER = { rim: "r", inner: "i", bottom: "b" };

  // The turn of "#1 / #2" on a pan with mutant notes: half a tonefield step.
  var PROFILE_TURN = 180 / PROFILE.tonefields;

  // The tonefield angles of a pan turned by `turn` degrees (0 or absent: the
  // frozen angles). PROFILE.angles itself is never changed.
  function profileAngles(turn) {
    var by = turn || 0;
    return PROFILE.angles.map(function (a) { return norm(a + by); });
  }

  function occurrenceKey(rec) {
    return ZONE_LETTER[rec[3]] + rec[2];
  }

  // {map, unplaced}: rim notes in pitch order into p1.., bottom notes in pitch
  // order into s1..; a note without a tonefield is unplaced, in pitch order.
  function proposeProfile(seedOrFields) {
    return { ok: true, value: HPE.core.proposeProfileMap(fieldsOf(seedOrFields)) };
  }

  // The lens centre: the main orbit less the main diameter plus the overlap.
  function lensCentre() {
    var depth = 2 * PROFILE.main.r * PROFILE.mutant.depth;
    return round(PROFILE.main.orbit - (2 * PROFILE.main.r - depth), 4);
  }

  function hasMutants(profile) {
    return profile.map.slice(PROFILE.tonefields).some(function (entry) { return entry !== null; });
  }

  // geom.place: {fieldId: [angle, orbitFrac, rFrac, kind, ...]} for every mapped
  // non-ding field. A mutant field also carries its lens centre and radius.
  function placeProfile(fields, profile, geom, plain, turn) {
    var byKey = {};
    var id;
    for (id in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, id) && fields[id][3] !== "ding") {
        byKey[occurrenceKey(fields[id])] = id;
      }
    }
    var fixed = profile.rev === 3 || hasMutants(profile);
    var seatAngles = [];
    if (!fixed) {
      Object.keys(plain).filter(function (fid) { return plain[fid][3] === "rim"; })
        .sort(function (a, b) { return plain[a][2] - plain[b][2]; })
        .forEach(function (fid) { seatAngles.push(plain[fid][4]); });
    }
    var angles = profileAngles(turn);
    var place = {};
    var labels = {};
    for (var k = 0; k < profile.map.length; k += 1) {
      if (profile.map[k] === null) continue;
      var fid = byKey[profile.map[k]];
      var slot = k % PROFILE.tonefields;
      if (k < PROFILE.tonefields) {
        if (!fixed && k >= seatAngles.length) return HPE.core.err("PROFILE_MAP_INVALID");
        labels[fid] = String(k + 1);
        place[fid] = fixed
          ? [angles[slot], PROFILE.main.orbit, PROFILE.main.r, "main"]
          : [seatAngles[k], geom.rim, geom.r_note, "main"];
      } else {
        labels[fid] = "M" + (slot + 1);
        place[fid] = [angles[slot], PROFILE.main.orbit, PROFILE.main.r, "mutant",
                      lensCentre(), PROFILE.mutant.r];
      }
    }
    return { place: place, labels: labels, fixed: fixed };
  }

  // Keep the pitch fields fixed. Only pins whose default number would crowd the Ding
  // need a derived number position, in the same up-positive frame as point().
  function alternateInnerNumbers(geom, fields, home) {
    var marks = [];
    var notes = [];
    var ids = collect(fields).inner;
    Object.keys(fields).forEach(function (id) {
      var f = fields[id], zone = f[3], at = f[4];
      if (zone === "ding") {
        notes.push({ center: [0, -geom.ding_dy], radius: geom.r_ding });
        return;
      }
      var out = zone === "bottom" || zone === "rim" && geom.rim_num_out;
      var radius = zone === "bottom" ? geom.r_bnote : geom.r_note;
      var gap = zone === "bottom" ? geom.n_out : geom.n_in;
      var shift = out ? radius + gap : -(radius + gap);
      var needsAlternate = zone === "inner" && at !== home[ids.indexOf(id)] &&
        innerClearance(geom, [at]) < INNER_CLEARANCE;
      var center = point(geom[zone], at);
      notes.push({ center: center, radius: radius });
      marks.push({ id: id, center: center, home: point(geom[zone] + shift, at), angle: at,
        radius: radius, reach: LABEL_REACH * geom.f_num * String(f[5]).length, alternate: needsAlternate });
    });
    var used = marks.filter(function (mark) { return !mark.alternate; }).map(function (mark) {
      return { center: mark.home, radius: mark.reach };
    });
    var output = {};
    for (var i = 0; i < marks.length; i += 1) {
      var mark = marks[i];
      if (!mark.alternate) continue;
      var avoid = notes.concat(used);
      var candidates = [-120, 120, -90, 90, -60, 60, 0].map(function (offset) {
        var step = point(mark.radius + mark.reach + 2 * INNER_CLEARANCE, mark.angle + offset);
        return [round(mark.center[0] + step[0], 4), round(mark.center[1] + step[1], 4)];
      }).sort(function (a, b) {
        return distance(a, mark.home) - distance(b, mark.home) || b[1] - a[1];
      });
      var fit = candidates.find(function (candidate) {
        var ownDistance = distance(candidate, mark.center);
        return distance(candidate, [0, 0]) + mark.reach <= 1 - INNER_CLEARANCE &&
          notes.every(function (note) {
            return note.center === mark.center || ownDistance <= distance(candidate, note.center);
          }) && avoid.every(function (obstacle) {
            return distance(candidate, obstacle.center) >= mark.reach + obstacle.radius + INNER_CLEARANCE;
          });
      });
      if (!fit) {
        return { ok: false, code: "BAD_NOTE", variant: "innerLabelRoom",
          reason: "No room for the Cyclops number at this angle. Try a nearby spot." };
      }
      output[mark.id] = fit;
      used.push({ center: fit, radius: mark.reach });
    }
    return { ok: true, value: output };
  }

  function solve(seedOrFields, options) {
    var source = fieldsOf(seedOrFields);
    var zones = collect(source);

    var seedOptions = (seedOrFields && seedOrFields.options) || {};
    if (seedOptions.profile !== undefined && seedOptions.profile !== null) {
      if (seedOptions.guided != null) return badNote(seedOptions.guided);
      var profile = HPE.core.readProfile(seedOptions.profile, {}, source);
      if (!profile.ok) return profile;
      var between = seedOptions.anchor === "between";
      var plain = solve({ fields: source, options: {} }, between ? { anchor: "between" } : {});
      var turn = between && (profile.value.rev === 3 || hasMutants(profile.value)) ? PROFILE_TURN : 0;
      var placed = placeProfile(source, profile.value, plain.value.geom, plain.value.fields, turn);
      if (placed.ok === false) return placed;
      if (turn) plain.value.geom.turn = turn;
      if (placed.fixed) {
        plain.value.geom.r_ding = PROFILE.ding.r;
        plain.value.geom.ding_dy = PROFILE.ding.dy;
        plain.value.geom.f_ding = round(F_DING_RATIO * PROFILE.ding.r, 4);
      }
      plain.value.geom.place = placed.place;
      Object.keys(placed.labels).forEach(function (fid) {
        plain.value.fields[fid][5] = placed.labels[fid];
      });
      return plain;
    }
    var mirrors = resolveMirrors(options, seedOptions);
    var anchor = resolveAnchor(options, seedOptions);

    var counts = countsOf(zones);
    var guided = readGuided(seedOptions.guided, counts, mirrors.top);
    if (!guided.ok) return guided;
    var grid = guided.value;
    var wanted = readCorrections(source, zones, mirrors, anchor,
      (options && "seats" in options) ? options.seats : seedOptions.seats,
      (options && "angles" in options) ? options.angles : seedOptions.angles,
      counts, grid);
    if (!wanted.ok) return wanted;
    var correction = wanted.value || {};
    if (grid && ((grid.rim && correction.rim) ||
        (grid.inner && (correction.inner || correction.innerAngles)))) return badNote(seedOptions.guided);

    var placed = placeZones(counts, mirrors.top, mirrors.bottom, anchor);
    if (grid) {
      if (grid.rim) placed.rims = grid.rim;
      if (grid.inner) placed.inners = grid.inner;
    }
    var geom = geometry(counts, placed);
    var innerHome = placed.inners;
    if (wanted.value) placed = reseat(placed, wanted.value);
    var fields = merge(source, zones, placed, wanted.value, partnersOf(counts, mirrors.top, mirrors.bottom, anchor));
    if (grid) {
      if (labelFloor(geom) < LABEL_FLOOR_PT) return badNote(seedOptions.guided);
      if (counts.inner) {
        var innerEffective = correction.innerAngles || placed.inners;
        for (var j = 0; j < innerEffective.length; j += 1) {
          if (innerClash(geom, fields, innerEffective, j, true) !== null) return badNote(seedOptions.guided);
        }
      }
      var bottomEffective = correction.angles || placed.bottoms;
      for (var i = 0; i < bottomEffective.length; i += 1) {
        if (bottomClash(geom, fields, bottomEffective, i) !== null) return badNote(seedOptions.guided);
      }
    }
    if (wanted.value && wanted.value.innerAngles) {
      var labels = alternateInnerNumbers(geom, fields, innerHome);
      if (!labels.ok) return labels;
      if (Object.keys(labels.value).length) geom.innerLabels = labels.value;
    }
    return { ok: true, value: { geom: geom, fields: fields } };
  }

  /* MN3 (owner 2026-10-31): MIRROR BOTTOM reflects every bottom note across
   * the vertical axis, hand-placed ones included, and MIRROR TOP does the same
   * for the inner fan. An explicit entry `a` of the asked ring (`bottom`, the
   * default, or `inner`) becomes `norm(180 - a)`; a null entry stays null,
   * because `solve` already reflects it, and the other ring is kept as stored.
   * The toggle writes this list; `solve` itself is unchanged, so a stored
   * `angles` keeps meaning "the drawn angle". Returns null when there is no
   * list. A multiple of 5 stays one. */
  function reflectAngles(angles, ring) {
    if (!angles || typeof angles !== "object") return null;
    var which = ring === "inner" ? "inner" : "bottom";
    var out = {};
    var any = false;
    for (var r = 0; r < ANGLE_RINGS.length; r += 1) {
      var list = angles[ANGLE_RINGS[r]];
      if (!isArray(list)) continue;
      any = true;
      out[ANGLE_RINGS[r]] = ANGLE_RINGS[r] === which
        ? list.map(function (a) { return a === null ? null : norm(180 - a); })
        : list.slice();
    }
    return any ? out : null;
  }

  /* ---- snapTarget: the editor's drag hit-test ----------------------------- *
   * A pure function of the geometry, a point in the pan's own frame (R units,
   * x right, y up, angles counter-clockwise from +x, the ding toward 270) and
   * the current occupancy. `occupancy` is {ding, top, inner, bottom} for a
   * generated pan - `top`, `inner` and `bottom` each a list of {id, angle} in
   * seat order - or {ding, main, mutant} for Neotone, lists of ids by slot.
   * Returns {zone, seat, angle?, occupiedBy?} or null off the pan. A drawn
   * circle is tested first, then the ding, then the bands: past the shell the
   * bottom band, inside it the inner fan, otherwise the rim. */
  function nearestSeat(list, angle) {
    var best = 0;
    var bestGap = Infinity;
    for (var i = 0; i < list.length; i += 1) {
      var gap = angleGap(list[i].angle, angle);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    return best;
  }

  function targetOf(zone, seat, id, angle) {
    var out = { zone: zone, seat: seat };
    if (angle !== undefined) out.angle = angle;
    if (id !== null && id !== undefined) out.occupiedBy = id;
    return out;
  }

  function snapGeneric(geom, pt, occupancy, allowInnerAngle) {
    var rings = [
      ["top", geom.rim || RIM_PLAIN, geom.r_note || R_NOTE_MAX, false],
      ["inner", geom.inner || INNER_ORB, geom.r_note || R_NOTE_MAX, allowInnerAngle],
      ["bottom", geom.bottom || BOTTOM_ORB, geom.r_bnote || R_BNOTE_MAX, true]
    ];
    var i;
    var r;
    for (r = 0; r < rings.length; r += 1) {
      var list = occupancy[rings[r][0]] || [];
      for (i = 0; i < list.length; i += 1) {
        if (distance(pt, point(rings[r][1], list[i].angle)) <= rings[r][2]) {
          return targetOf(rings[r][0], i, list[i].id, rings[r][3] ? list[i].angle : undefined);
        }
      }
    }
    if (distance(pt, [0, -geom.ding_dy]) <= (geom.r_ding || R_DING)) {
      return targetOf("ding", 0, occupancy.ding);
    }
    var radius = Math.sqrt(pt[0] * pt[0] + pt[1] * pt[1]);
    var angle = norm(Math.round(Math.atan2(pt[1], pt[0]) / DEG / ANGLE_STEP) * ANGLE_STEP);
    var zone;
    if (radius > 1) {
      if (radius > (geom.bottom || BOTTOM_ORB) + (geom.r_bnote || R_BNOTE_MAX) + EXT_PAD) return null;
      zone = "bottom";
    } else {
      var rimOrb = geom.rim || RIM_PLAIN;
      var innerOrb = geom.inner || INNER_ORB;
      var onFan = (occupancy.inner || []).length > 0 || allowInnerAngle;
      zone = onFan && radius < (rimOrb + innerOrb) / 2 && innerInSpan(norm(Math.atan2(pt[1], pt[0]) / DEG))
        ? "inner" : "top";
    }
    var ring = occupancy[zone] || [];
    var seat = ring.length ? nearestSeat(ring, norm(Math.atan2(pt[1], pt[0]) / DEG)) : 0;
    var holder = ring.length ? ring[seat].id : null;
    if (zone === "top") return targetOf("top", seat, holder);
    if (zone === "inner" && !allowInnerAngle) return targetOf("inner", seat, holder);
    var orbit = zone === "inner" ? geom.inner || INNER_ORB : geom.bottom || BOTTOM_ORB;
    var reach = zone === "inner" ? geom.r_note || R_NOTE_MAX : geom.r_bnote || R_BNOTE_MAX;
    var touch = 2 * Math.asin(Math.min(1, reach / orbit)) / DEG;
    var floor = (Math.floor(touch / ANGLE_STEP + 1e-9) + 1) * ANGLE_STEP;
    if (ring.length >= 2) floor = Math.min(floor, defaultBottomGap(ring.map(function (n) { return n.angle; })));
    var crowd = angleGap(angle, ring[seat] ? ring[seat].angle : 0);
    return targetOf(zone, seat, ring.length && crowd < floor - CLASH_EPS ? ring[seat].id : null, angle);
  }

  function snapProfile(pt, occupancy, turn) {
    var radius = Math.sqrt(pt[0] * pt[0] + pt[1] * pt[1]);
    if (radius <= PROFILE.ding.r) return targetOf("ding", 0, occupancy.ding);
    if (radius > 1) return null;
    var angle = norm(Math.atan2(pt[1], pt[0]) / DEG);
    var slot = nearestSeat(profileAngles(turn).map(function (a) { return { angle: a }; }), angle);
    var lens = radius < (PROFILE.main.orbit + lensCentre()) / 2;
    var ids = (lens ? occupancy.mutant : occupancy.main) || [];
    return targetOf(lens ? "mutant" : "main", slot, ids[slot]);
  }

  function snapTarget(geom, pt, options) {
    var occupancy = (options && options.occupancy) || {};
    var kind = options && options.panKind !== undefined ? options.panKind : "acoustic";
    if (kind === "profile") return snapProfile(pt, occupancy, geom && geom.turn);
    if (kind !== "acoustic") throw new Error("snapTarget: unknown panKind " + String(kind));
    return snapGeneric(geom, pt, occupancy, !!(options && options.allowInnerAngle));
  }

  HPE.layout = {
    solve: solve,
    reflectAngles: reflectAngles,
    snapTarget: snapTarget,
    proposeProfile: proposeProfile,
    profileAngles: profileAngles,
    PROFILE: PROFILE,
    slotOrder: slotOrder,
    seatsFromOrder: seatsFromOrder,
    readSeats: readSeats,
    readAngles: readAngles,
    bottomClash: bottomClash,
    innerClash: innerClash,
    innerClearance: innerClearance,
    rimAngles: rimAngles,
    projectGuided: projectGuided,
    guidedGrid: guidedGrid,
    readGuided: readGuided,
    resolveMirrors: resolveMirrors,
    bottomAngles: bottomAngles,
    innerAngles: innerAngles,
    labelFloor: labelFloor,
    LABEL_FLOOR_PT: LABEL_FLOOR_PT,
    GEOM_KEYS: [
      "rim", "inner", "bottom", "r_ding", "ding_dy", "r_note", "r_bnote",
      "inner_ring", "f_ding", "f_note", "f_bnote", "f_num", "n_in", "n_out",
      "rim_num_out", "ext"
    ]
  };
})(HPE);
