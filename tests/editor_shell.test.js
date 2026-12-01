// Scale editor lane U2b, the logic half of the shell: the pure primitives the
// panel is built on (text commit, pan type, the opening model, the dirty check),
// run in the sandbox. The DOM half is tests/editor_e2e.test.js.
// Assertions derive from docs/plans/2026-11-06-scale-editor-u2-split.md (U2b),
// D10, D12, SE-2, SE-15 and D15 in docs/plans/2026-11-05-scale-editor-reinvent.md.
const { test, describe } = require("node:test");
const assert = require("node:assert");
const { boot } = require("./helpers/sandbox.js");

const plain = (v) => JSON.parse(JSON.stringify(v));
const SCALE = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
const app = () => boot();
const withModel = (a, text, options = "undefined") => a.run(`globalThis.__m = editorLoad(${JSON.stringify(text)}, ${options}).value; true`);

test("fresh Standard text seeds legal Guided rows without changing explicit order or reopened layouts", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const seed = "(D3) A3 C4 [E3] | D4";
    const empty = editorEmptyModel();
    const plain = editorLoad(seed).value;
    const typed = editorCommitText(empty, seed).value;
    const mirror = editorCommitText({ ...empty, options: { mirror: true } }, seed).value;
    const draft = editorReplaceDing(empty, "D3").value;
    const fromDraft = editorCommitText(draft, seed).value;
    const ordered = editorCommitText(empty, "(D3) C4 A3").value;
    const angles = m => {
      const solved = editorSolve(m);
      return Object.fromEntries(["rim","inner","bottom"].map(ring => [ring, editorAnglesOf(solved, ring)]));
    };
    return { stock: angles(plain), typed: angles(typed), mirrored: angles(mirror),
      guided: typed.options.guided, fromDraft: fromDraft.options.guided,
      ordered: { line: editorLineText(ordered), seats: ordered.options.seats, guided: ordered.options.guided },
      unchangedTyped: editorCommitText(typed, editorLineText(typed)).value === typed,
      unchangedStock: editorCommitText(plain, editorLineText(plain)).value === plain };
  })()`));
  assert.deepStrictEqual(result.guided, { rim: { size: 7, seats: [0, 1], basis: "one" }, inner: { size: 1, seats: [0], basis: "inner" } });
  assert.deepStrictEqual(result.fromDraft, result.guided);
  assert.deepStrictEqual(result.stock.bottom, [90]);
  assert.deepStrictEqual(result.typed, { rim: [270, 218.6], inner: [90], bottom: [290] });
  assert.deepStrictEqual(result.mirrored.rim, [270, 321.4]);
  assert.deepStrictEqual(result.ordered, { line: "(D3) C4 A3", seats: { rim: [1, 0] } });
  assert.ok(result.unchangedTyped);
  assert.ok(result.unchangedStock);
});

test("typed underside starts bottom-right, alternates by pitch and preserves existing manual angles", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const top = "(D3) A3 C4 | D4";
    const notes = ["A2","B2","C3","Db3","E3","F3","G3","Bb3","C#4"];
    const line = count => notes.slice(0, count).map(note => "[" + note + "]").join(" ") + " " + top;
    const commit = (model, text) => {
      const result = editorCommitText(model, text);
      if (!result.ok) throw Error(result.reason);
      return result.value;
    };
    const layout = model => {
      const { fields } = editorSolve(model).value;
      return ringIds(fields, "bottom").map(id => [fields[id][4], fields[id][5]]);
    };
    const empty = editorEmptyModel();
    const fresh = notes.map((_, i) => commit(empty, line(i + 1)));
    const topOnly = commit(empty, top);
    const firstBottom = commit(topOnly, line(1));
    const withLower = commit(commit(empty, "[B2] [C3] " + top), line(3));
    const mirrored = commit({ ...empty, options: { mirrorBottom: true } }, line(2));
    const manual = editorLoad(line(2), { angles: { bottom: [135, 225] } }).value;
    const addToManual = commit(manual, line(3));
    const movedBack = editorWithAngle(editorWithAngle(fresh[1], "bottom", 0, 305), "bottom", 0, 290);
    const extendedManual = commit(movedBack, "[G2] " + line(2));
    return { ranked: fresh.slice(0, 8).map(layout), overflow: fresh[8].options.angles?.bottom ?? null,
      first: layout(firstBottom), shorter: layout(commit(fresh[2], line(2))), insertedLower: layout(withLower),
      stableUpper: JSON.stringify(firstBottom.options.guided) === JSON.stringify(topOnly.options.guided),
      mirrored: layout(mirrored), manual: layout(addToManual), movedBack: layout(extendedManual) };
  })()`));
  const eight = [[290, "U1"], [250, "U2"], [340, "U3"], [200, "U4"],
    [20, "U5"], [160, "U6"], [70, "U7"], [110, "U8"]];
  assert.deepEqual(result.ranked, eight.map((_, index) => eight.slice(0, index + 1)));
  assert.equal(result.overflow, null);
  assert.deepEqual(result.first, eight.slice(0, 1));
  assert.equal(result.stableUpper, true);
  assert.deepEqual(result.shorter, eight.slice(0, 2));
  assert.deepEqual(result.insertedLower, eight.slice(0, 3));
  assert.deepEqual(result.mirrored, [[250, "U2"], [290, "U1"]]);
  assert.deepEqual(result.manual.slice(0, 2).map(([angle]) => angle), [135, 225]);
  assert.deepEqual(result.movedBack.slice(1).map(([angle]) => angle), [290, 250]);
});

test("typed rim fills pitch ranks in order through twelve notes", () => {
  const a = app();
  const layouts = plain(a.get(`(() => {
    const notes = ["A3","B3","C4","D4","E4","F4","G4","A4","B4","C5","D5","E5"];
    return notes.map((_, index) => {
      const result = editorCommitText(editorEmptyModel(), "(D3) " + notes.slice(0, index + 1).join(" "));
      if (!result.ok) throw Error(result.reason);
      return editorAnglesOf(editorSolve(result.value), "rim");
    });
  })()`));
  assert.deepEqual(layouts.slice(0, 7).map(angles => angles.length), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(layouts[6], [270, 218.6, 321.4, 167.1, 12.9, 115.7, 64.3]);
  assert.deepEqual(layouts[7], [270, 225, 315, 180, 0, 135, 45, 90]);
  assert.deepEqual(layouts[8], [250, 290, 210, 330, 170, 10, 130, 50, 90]);
  assert.equal(layouts[9].length, 10);
  assert.equal(layouts[10].length, 11);
  assert.deepEqual(layouts[11], [270, 240, 300, 210, 330, 180, 0, 150, 30, 120, 60, 90]);
});

test("typed Cyclops ranks every compact fan and growth uses the visible opening", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const pitches = ["F4", "G4", "A4", "B4", "C5", "D5"];
    const start = count => editorCommitText(editorEmptyModel(), "(D3) A3 C4 | " + pitches.slice(0, count).join(" ")).value;
    const angles = m => editorAnglesOf(editorSolve(m), "inner");
    const growth = [[1, "E4"], [2, "A4"], [3, "E4"], [3, "B4"]].map(([count, name]) => {
      const before = start(count);
      const plan = editorGuidedPlan(before, {from:"tray", name}, {kind:"spot", ring:"inner", angle:90});
      const history = editorApply(editorHistoryNew(before), plan.step).history;
      const after = history.present;
      const index = editorNames(after, "inner").indexOf(name);
      const removed = editorRemove(after, "inner", index);
      return { landing: plan.guided.projection.landing, committed: angles(after)[index],
        angles: angles(after), removed: angles(removed.value), undo: angles(editorUndo(history).present),
        reopened: editorLoadShare(editorExport(after).code).value.orderedGuides ?? null };
    });
    const mirror = editorCommitText({ ...editorEmptyModel(), options: { mirror: true } }, "(D3) A3 C4 | F4 G4 A4").value;
    const mirrored = editorGuidedPlan(mirror, {from:"tray", name:"B4"}, {kind:"spot", ring:"inner", angle:90});
    return { typed: pitches.map((_, i) => angles(start(i + 1))), growth, mirroredLanding: mirrored.guided.projection.landing };
  })()`));
  assert.deepEqual(result.typed, [[90], [128, 52], [90, 166, 14], [120, 60, 180, 0],
    [90, 135, 45, 180, 0], [108, 72, 144, 36, 180, 0]]);
  assert.deepEqual(result.growth.map(row => row.landing), [128, 14, 120, 120]);
  assert.equal(result.mirroredLanding, 60);
  for (const row of result.growth) {
    assert.equal(row.committed, row.landing);
    assert.deepEqual(row.removed, row.undo);
    assert.equal(row.reopened, null);
  }
});

test("automatic ordering is limited to the draft and explicit moves clear it for that ring", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const model = editorCommitText(editorEmptyModel(), "(D3) A3 C4 [E4] | F4 G4 A4").value;
    const plan = editorGuidedPlan(model, {from:"pan",ref:{ring:"bottom",i:0}}, {kind:"spot",ring:"rim",angle:321.4});
    const history = editorApply(editorHistoryNew(model), plan.step).history;
    const undo = editorUndo(history);
    const retyped = editorCommitText(model, "(D3) A3 C4 [E4] | E5 F5 G5 A5");
    const snap = editorGuidedPlan(model, {from:"pan",ref:{ring:"inner",i:2}}, {kind:"spot",ring:"inner",angle:120});
    return { snap: snap.step(model).value === model, ordered: [history.present.orderedGuides, undo.present.orderedGuides, editorRedo(undo).present.orderedGuides],
      seats: history.present.options.guided.rim.seats,
      retyped: editorAnglesOf(editorSolve(retyped.value), "inner") };
  })()`));
  assert.equal(result.snap, true, "a snap to the starting seat preserves automatic placement");
  assert.deepEqual(result.ordered, [["inner"], ["rim", "inner"], ["inner"]]);
  assert.deepEqual(result.seats, [0, 1, 2], "automatic order matches the chosen manual positions");
  assert.deepEqual(result.retyped, [120, 60, 180, 0]);
});

test("a crowded typed arrangement leaves the previous draft intact", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const m = editorCommitText(editorEmptyModel(), "(D3) A3 C4 | F4 G4 A4").value;
    const seed = "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5 F5 G5";
    const history = editorHistoryNew(m);
    const result = editorApply(history, model => editorCommitText(model, seed));
    return { stock: editorSolve(editorLoad(seed).value).ok, code: result.code, same: result.history === history };
  })()`));
  assert.deepEqual(result, {stock:true,code:"NO_ROOM",same:true});
});

test("typed Guided rim anchor moves the labeled first notes while preserving the other rings", () => {
  const a = app();
  const results = plain(a.get(`[false, true].map(mirror => {
    const empty = editorEmptyModel();
    const typed = editorCommitText({ ...empty, options: { mirror } },
      "[E3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | D5").value;
    const odd = editorCommitText(empty, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 B4").value;
    const oddCenter = editorSetAnchor(odd, "one").value;
    const history = editorHistoryNew(typed);
    const split = editorApply(history, m => editorSetAnchor(m, "between")).history;
    const centered = editorSetAnchor(split.present, "one").value;
    function firstNotes(model) {
      const fields = editorSolve(model).value.fields;
      return ringIds(fields, "rim").slice(0, 2).map(id => [Number(fields[id][5]), fields[id][4]])
        .sort((left, right) => left[0] - right[0]);
    }
    return { split: firstNotes(split.present), center: firstNotes(centered),
      odd: [editorEffectiveAnchor(odd), editorEffectiveAnchor(oddCenter), firstNotes(oddCenter)[0]],
      same: editorSetAnchor(split.present, "between").value === split.present,
      other: ["inner", "bottom"].every(ring => JSON.stringify(editorAnglesOf(editorSolve(split.present), ring))
        === JSON.stringify(editorAnglesOf(editorSolve(typed), ring))),
      undo: editorUndo(split).present === typed };
  })`));
  assert.deepStrictEqual(results.map(result => result.split), [
    [[1, 292.5], [2, 247.5]], [[1, 292.5], [2, 247.5]]
  ]);
  for (const result of results) {
    assert.deepStrictEqual(result.center[0], [1, 270]);
    assert.deepStrictEqual(result.odd, [null, "one", [1, 270]]);
    assert.ok(result.same && result.other && result.undo);
  }
});

test("typed Guided growth expands the affected ring and keeps valid over-cap notation", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const seed = "(D3) A3 B3 C4 D4 E4 F4 G4";
    const extended = seed + " A4 | D5";
    const overCap = seed + " A4 B4 C5 D5 E5 F5";
    const text = line => editorCommitText(editorEmptyModel(), line);
    const first = text(seed + " | D5").value;
    const history = editorHistoryNew(first);
    const changed = editorApply(history, m => editorCommitText(m, extended));
    const next = changed.history.present;
    const dense = text(extended).value;
    const over = text(overCap).value;
    const invalid = editorApply(changed.history, m => editorCommitText(m, "(D3) not a scale"));
    return { before: first.options.guided, expanded: next.options.guided, dense: dense.options.guided,
      history: changed.history.past.length, after: editorLineText(next),
      overCap: { count: editorNames(over, "rim").length, guided: !!over.options.guided, legal: editorSolve(over).ok },
      refused: !invalid.ok && invalid.history === changed.history };
  })()`));
  assert.equal(result.before.rim.size, 7);
  assert.equal(result.expanded.rim.size, 8);
  assert.equal(result.expanded.rim.seats.length, 8);
  assert.equal(result.dense.rim.size, 8);
  assert.deepStrictEqual(result.expanded.inner, result.before.inner);
  assert.equal(result.history, 1);
  assert.equal(result.after, "(D3) A3 B3 C4 D4 E4 F4 G4 A4 | D5");
  assert.deepStrictEqual(result.overCap, { count: 13, guided: false, legal: true });
  assert.ok(result.refused);
});

test("fixed Neotone keeps surviving slots through typed and visual edits", () => {
  const a = app();
  const results = plain(a.get(`(() => {
    const map = Array(18).fill(null);
    map[2] = "r57";
    map[5] = "r60";
    const m = editorLoad("(D3) A3 C4", { profile: { id: "paired", rev: 3, map } }).value;
    const visual = editorNeoPut(m, 7, "E4");
    const typed = editorCommitText(m, "(D3) A3 C4 E4");
    return {
      visual: visual.value.options.profile,
      landed: visual.notice.landed,
      typed: typed.value.options.profile,
      same: editorCommitText(m, "(D3) C4 A3").value === m,
    };
  })()`));
  const expected = Array(18).fill(null);
  expected[2] = "r57";
  expected[5] = "r60";
  expected[7] = "r64";
  assert.deepStrictEqual(results.visual, { id: "paired", rev: 3, map: expected });
  assert.strictEqual(results.landed, 7);
  expected[7] = null;
  expected[0] = "r64";
  assert.deepStrictEqual(results.typed, { id: "paired", rev: 3, map: expected });
  assert.strictEqual(results.same, true);
});

test("fixed Neotone drafts preserve sparse slots and unpaired mutants", () => {
  const a = app();
  const result = plain(a.get(`(() => {
    const profile = { id: "paired", rev: 3, map: Array(18).fill(null) };
    const empty = editorEmptyModel();
    let m = editorWithStage({ ...empty, options: { ...empty.options, profile } }, editorBlankStage("neotone"));
    m = editorNeoPut(m, 6, "A3").value;
    m = editorNeoPut(m, 13, "E3").value;
    const first = m.options.profile.map;
    m = editorNeoMove(m, 6, 3).value;
    const moved = m.options.profile.map;
    const solved = editorSolve(m).ok;
    m = editorRemove(m, "rim", 0).value;
    return { first, moved, remaining: m.options.profile.map, solved };
  })()`));
  const expected = Array(18).fill(null);
  expected[6] = "r57";
  expected[13] = "b52";
  assert.deepStrictEqual(result.first, expected);
  expected[6] = null;
  expected[3] = "r57";
  assert.deepStrictEqual(result.moved, expected);
  assert.strictEqual(result.solved, true);
  expected[3] = null;
  assert.deepStrictEqual(result.remaining, expected);
});

test("mode round trips preserve Guided seats and legacy Neotone share layouts", () => {
  const a = app();
  const codes = plain(a.get(`(() => {
    const text = "(D3) A3 C4 E4";
    const guided = editorLoad(text, { guided: { rim: { size: 7, seats: [1, 3, 0] } } }).value;
    const map = ["r57", "r60", "r64", ...Array(15).fill(null)];
    const legacy = editorLoad(text, { anchor: "between", profile: { id: "paired", rev: 2, map } }).value;
    const code = m => HPE.share.encode({ fields: m.fields, options: editorCommitOptions(m) }).value;
    const twoSwitches = (m, other, original) =>
      editorPanType(editorPanType(m, other).value, original).value;
    return {
      standard: [code(guided), code(twoSwitches(guided, "neotone", "standard"))],
      legacy: [code(legacy), code(twoSwitches(legacy, "standard", "neotone"))],
    };
  })()`));
  assert.match(codes.standard[0], /^B/);
  assert.match(codes.legacy[0], /^9/);
  assert.strictEqual(codes.standard[0], codes.standard[1]);
  assert.strictEqual(codes.legacy[0], codes.legacy[1]);
});

// CARD-SPEC Pan type and Mirror: conversion is one Undo step, Neotone owns
// placement, and Undo restores the original mirrored Standard scale exactly.
for (const flags of [{ mirror: true }, { mirrorBottom: false }, { mirrorBottom: true }]) {
  test(`Neotone conversion E4: ${JSON.stringify(flags)} permits placement, export and exact Undo`, () => {
    const a = app();
    const input = "(D3) D#3 A3 C4 D4 D#4 G#4 [E3] [E4] [F4] [F#4]";
    const options = { ...flags, anchor: "between", palette: 3 };
    withModel(a, input, JSON.stringify(options));
    const original = plain(a.get("__m"));
    for (const [key, value] of Object.entries(flags)) assert.strictEqual(original.options[key], value, "fixture retains " + key);
    a.run(`globalThis.__original = __m; globalThis.__h = editorHistoryNew(__m);
      globalThis.__switched = editorApply(__h, (m) => editorPanType(m, "neotone")); true`);
    assert.strictEqual(a.get("__switched.ok"), true);
    assert.strictEqual(a.get("__switched.history.past.length"), 1);
    const neo = plain(a.get("__switched.history.present"));
    assert.deepStrictEqual(plain(a.get('editorNames(__switched.history.present, "rim")')), ["D#3", "A3", "C4", "D4", "D#4", "G#4"]);
    assert.deepStrictEqual(plain(a.get('editorNames(__switched.history.present, "bottom")')), ["E3", "E4", "F4", "F#4"]);
    assert.deepStrictEqual([neo.options.anchor, neo.options.palette], ["between", 3]);
    a.run(`globalThis.__added = editorApply(__switched.history, (m) => editorAdd(m, "rim", "E4")); true`);
    assert.strictEqual(a.get("__added.ok"), true, "a valid E4 addition must not be refused as a layout conflict: " + a.get("JSON.stringify(__added)"));
    const added = plain(a.get("__added.history.present"));
    assert.deepStrictEqual(plain(a.get('editorNames(__added.history.present, "rim")')), ["D#3", "A3", "C4", "D4", "D#4", "E4", "G#4"]);
    assert.deepStrictEqual(plain(a.get('editorNames(__added.history.present, "bottom")')), ["E3", "E4", "F4", "F#4"], "the bottom E4 is a separate tonefield");
    assert.deepStrictEqual(added.options.profile.map.slice(0, 6), neo.options.profile.map.slice(0, 6), "existing main fields keep their notes");
    assert.strictEqual(added.options.profile.map[6], "r64");
    assert.deepStrictEqual(added.options.profile.map.slice(9), neo.options.profile.map.slice(9), "mutant pairing is unchanged");
    assert.deepStrictEqual([added.options.anchor, added.options.palette], ["between", 3]);
    assert.strictEqual(a.get("editorLoadRecord(editorExport(__added.history.present).record).ok"), true, "the edited Neotone record is valid");
    assert.strictEqual(a.get("editorLoadShare(editorExport(__added.history.present).code).ok"), true, "the edited scale has a valid share link");
    assert.deepStrictEqual(plain(a.get("editorUndo(__added.history).present")), neo);
    assert.deepStrictEqual(plain(a.get("editorUndo(editorUndo(__added.history)).present")), original, "Undo restores the original mirror flags and notes");
    assert.deepStrictEqual(plain(a.get("__original")), original, "conversion and placement never mutate the original model");
    assert.deepStrictEqual(plain(a.get("editorRedo(editorRedo(editorUndo(editorUndo(__added.history)))).present")), added);
  });
}

test("U2b-1: the empty model has no notes and Save is not allowed on it", () => {
  const a = app();
  assert.deepStrictEqual(plain(a.get("editorEmptyModel()")), { fields: {}, options: {}, pins: [] });
  assert.strictEqual(a.get("editorCanSave(editorEmptyModel())"), false);
  withModel(a, SCALE);
  assert.strictEqual(a.get("editorCanSave(__m)"), true);
});

test("U2b-2: committing the same notes and zones keeps the pins, with no notice", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [125, null] } }`);
  const res = plain(a.get(`editorCommitText(__m, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | D5 C5")`));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.notice, undefined);
  assert.deepStrictEqual(res.value.pins, [{ ring: "inner", i: 0 }]);
  assert.deepStrictEqual(res.value.options.angles, { inner: [125, null] });
});

test("U2b-3: changing the notes while pins exist resets them and says so", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [125, null] }, palette: 3 }`);
  const res = plain(a.get(`editorCommitText(__m, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5")`));
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.notice, { pinsReset: true });
  assert.deepStrictEqual(res.value.pins, []);
  assert.strictEqual(res.value.options.angles, undefined);
  assert.strictEqual(res.value.options.seats, undefined);
  assert.strictEqual(res.value.options.palette, 3, "options that are not placement survive");
  assert.match(a.get("HPE.core.formatSeed(editorCommitText(__m, \"(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5\").value.fields)"), /E5/);
});

test("U2b-4: changing the notes with no pins carries no notice", () => {
  const a = app();
  withModel(a, SCALE);
  const res = plain(a.get(`editorCommitText(__m, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5")`));
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.notice, undefined);
});

test("U2b-5: text the parser refuses is an engine refusal with its reason, and the model is not touched", () => {
  const a = app();
  withModel(a, SCALE);
  const before = JSON.stringify(plain(a.get("__m")));
  const res = plain(a.get(`editorCommitText(__m, "(D3) A3 Q9 C4")`));
  assert.strictEqual(res.ok, false);
  assert.ok(typeof res.reason === "string" && res.reason.length > 0 || typeof res.code === "string");
  assert.strictEqual(JSON.stringify(plain(a.get("__m"))), before);
});

test("U2b-6: empty text commits the empty model, and clearing pins counts as a reset", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [125, null] } }`);
  const res = plain(a.get(`editorCommitText(__m, "   ")`));
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.value.fields, {});
  assert.deepStrictEqual(res.notice, { pinsReset: true });
});

test("U2b-7: a commit is one history step and Undo restores the model that was current", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [125, null] } }`);
  a.run(`globalThis.__h = editorHistoryNew(__m); globalThis.__r = editorApply(__h, (m) => editorCommitText(m, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5")); true`);
  assert.strictEqual(a.get("__r.history.past.length"), 1);
  assert.deepStrictEqual(plain(a.get("__r.notice")), { pinsReset: true });
  assert.strictEqual(JSON.stringify(plain(a.get("editorUndo(__r.history).present"))), JSON.stringify(plain(a.get("__m"))));
  a.run(`globalThis.__r2 = editorApply(__h, (m) => editorCommitText(m, "(D3) A3 Q9")); true`);
  assert.strictEqual(a.get("__r2.history.past.length"), 0, "a refused commit adds no step");
});

test("U2b-8: pan type Standard to Neotone proposes the profile and back removes it, each one history step", () => {
  const a = app();
  withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4");
  a.run(`globalThis.__h = editorHistoryNew(__m); true`);
  assert.strictEqual(a.get("editorKindOf(__m)"), "standard");
  a.run(`globalThis.__n = editorApply(__h, (m) => editorPanType(m, "neotone")); true`);
  assert.strictEqual(a.get("__n.history.past.length"), 1);
  assert.strictEqual(a.get("editorKindOf(__n.history.present)"), "neotone");
  const profile = plain(a.get("__n.history.present.options.profile"));
  assert.strictEqual(profile.id, "paired");
  assert.strictEqual(profile.rev, 3);
  assert.strictEqual(profile.map.length, 18);
  assert.strictEqual(a.get("editorSolve(__n.history.present).ok"), true, "the Neotone model solves");
  a.run(`globalThis.__s = editorApply(__n.history, (m) => editorPanType(m, "standard")); true`);
  assert.strictEqual(a.get("__s.history.past.length"), 2);
  assert.strictEqual(a.get("__s.history.present.options.profile"), undefined);
  assert.strictEqual(a.get("JSON.stringify(editorUndo(editorUndo(__s.history)).present) === JSON.stringify(__m)"), true);
  a.run(`globalThis.__same = editorApply(__h, (m) => editorPanType(m, "standard")); true`);
  assert.strictEqual(a.get("__same.history.past.length"), 0, "choosing the type already chosen adds no step");
});

test("U2b-9: switching to Standard drops the profile without touching the seats; unpinning is not involved", () => {
  const a = app();
  withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4", `{ palette: 2, seats: { rim: [1, 0, 2, 3, 4, 5, 6] } }`);
  const before = solvedOf(a);
  a.run(`globalThis.__n = editorPanType(__m, "neotone").value; globalThis.__s = editorPanType(__n, "standard").value; true`);
  assert.strictEqual(a.get("__n.options.profile.rev"), 3);
  assert.deepStrictEqual(solvedOf(a, "__s"), before);
  assert.deepStrictEqual(plain(a.get("editorBare(__s)")), plain(a.get("editorBare(__m)")));
});

test("U2b-10: a new scale opens as the empty model and a built-in opens with its notes, anchor and palette, no name and no replaces (D15)", () => {
  const a = app();
  assert.deepStrictEqual(plain(a.get("editorModelFor(null)")), { fields: {}, options: {}, pins: [] });
  a.run(`globalThis.__d = DECKS[0]; globalThis.__bm = editorModelFor(__d, "builtin"); true`);
  assert.strictEqual(a.get("HPE.core.formatSeed(__bm.fields) === HPE.core.formatSeed(__d.fields)"), true);
  assert.strictEqual(a.get("!__bm.options.name"), true);
  assert.strictEqual(a.get("__bm.options.replaces"), undefined);
  assert.strictEqual(a.get("__bm.options.palette || 0"), a.get("seedPalette(__d.colors)"));
  assert.deepStrictEqual(plain(a.get("__bm.pins")), []);
});

test("U2b-11: a saved scale opens with its options, name and pins carried", () => {
  const a = app();
  a.run(`globalThis.__d = { fields: editorLoad(${JSON.stringify(SCALE)}).value.fields,
    options: { name: "Mine", palette: 4, angles: { inner: [125, null] }, replaces: "x" }, colors: {} }; globalThis.__m = editorModelFor(__d, "saved"); true`);
  assert.strictEqual(a.get("__m.options.name"), "Mine");
  assert.strictEqual(a.get("__m.options.palette"), 4);
  assert.strictEqual(a.get("__m.options.replaces"), "x");
  assert.deepStrictEqual(plain(a.get("__m.pins")), [{ ring: "inner", i: 0 }]);
});

test("U2b-12: dirty means the model differs from the one the panel opened with", () => {
  const a = app();
  withModel(a, SCALE);
  a.run(`globalThis.__h = editorHistoryNew(__m); globalThis.__e = editorApply(__h, (m) => editorCommitText(m, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5")).history; true`);
  assert.strictEqual(a.get("editorIsDirty(__m, __h.present)"), false);
  assert.strictEqual(a.get("editorIsDirty(__m, __e.present)"), true);
  assert.strictEqual(a.get("editorIsDirty(__m, editorUndo(__e).present)"), false, "undone back to the start is clean");
});

test("U2b-13: the commit options of a Standard model are its options; a Neotone model keeps palette, name and the profile only", () => {
  const a = app();
  withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4", `{ palette: 2, name: "Mine", replaces: "x" }`);
  assert.deepStrictEqual(plain(a.get("editorCommitOptions(__m)")), plain(a.get("__m.options")));
  a.run(`globalThis.__n = editorPanType(__m, "neotone").value; true`);
  const o = plain(a.get("editorCommitOptions(__n)"));
  assert.deepStrictEqual(Object.keys(o).sort(), ["name", "palette", "profile"]);
  assert.strictEqual(o.palette, 2);
  assert.strictEqual(o.name, "Mine");
});

test("U2b-14: the save command is separate for a built-in, an edit for a saved scale, an import for a new one (D15)", () => {
  const a = app();
  const cmd = (kind) => plain(a.get(`editorSaveCommand(${kind}, false)`));
  assert.deepStrictEqual(cmd(`{ selection: { kind: "builtin", id: "k" } }`), { type: "save-as-separate" });
  assert.deepStrictEqual(cmd(`{ selection: { kind: "saved", id: "u1" }, revision: 3 }`), { type: "edit", instanceId: "u1", expectedRevision: 3 });
  assert.deepStrictEqual(plain(a.get(`editorSaveCommand(null, false)`)).type, "import");
  assert.deepStrictEqual(plain(a.get(`editorSaveCommand({ selection: { kind: "saved", id: "u1" }, revision: 3 }, true, true)`)), { type: "save-as-separate" },
    "a Neotone conversion of a scale that owns a built-in slot saves separately");
});

// ---- U2c: the tray, tap placement, ding rules and the carried nits ----
// Assertions derive from the U2c row of docs/plans/2026-11-06-scale-editor-u2-split.md
// and D2, D4, D9, D22, D23, SE-4, SE-9, SE-11, SE-12, SE-14, SE-15 of
// docs/plans/2026-11-05-scale-editor-reinvent.md.
const solvedOf = (a, expr = "__m") => plain(a.get(`(() => { const s = editorSolve(${expr}); return s.ok ? Object.fromEntries(Object.entries(s.value.fields).map(([id, f]) => [f[0] + f[1], { zone: f[3], angle: f[4], label: f[5] }])) : s; })()`));
const FAR = "[A2] [B2] [C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";

test("U2c-1 (U2a nit 2): swapping two pinned cyclops notes trades their angles instead of refusing '1,0 is not a note'", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [125, 55] } }`);
  const res = plain(a.get(`editorSwapSeats(__m, "inner", 0, 1)`));
  assert.strictEqual(res.ok, true, JSON.stringify(res));
  assert.deepStrictEqual(res.value.options.angles, { inner: [55, 125] });
  assert.deepStrictEqual(res.value.pins.map((p) => p.ring), ["inner", "inner"]);
});

test("U2c-2 (U2a nit 3): pins are oldest first; an exchange pins the unpinned note last, a fold re-pins the set note last", () => {
  const a = app();
  withModel(a, SCALE, `{ angles: { inner: [null, 55] } }`);
  assert.deepStrictEqual(plain(a.get(`editorSwapSeats(__m, "inner", 0, 1).value.pins`)), [{ ring: "inner", i: 1 }, { ring: "inner", i: 0 }]);
  withModel(a, SCALE, `{ seats: { inner: [1, 0] } }`);
  const folded = plain(a.get(`editorSetAngle(__m, "inner", 0, 60).value`));
  assert.deepStrictEqual(folded.pins, [{ ring: "inner", i: 1 }, { ring: "inner", i: 0 }], "the fold pins every note, the one set is newest");
  assert.strictEqual(folded.options.seats, undefined, "a fold drops the seat order");
});

test("U2c-3 (U2b nit 3): a typed seat order is honoured by a commit, as the legacy path does", () => {
  const a = app();
  withModel(a, SCALE);
  const swapped = plain(a.get(`editorCommitText(__m, "(D3) Bb3 A3 C4 D4 E4 F4 G4 A4 | C5 D5")`));
  assert.strictEqual(swapped.ok, true);
  assert.deepStrictEqual(swapped.value.options.seats, { rim: [1, 0, 2, 3, 4, 5, 6, 7] }, "same notes, new order: the seats follow the typing");
  const sol = solvedOf(a, `editorCommitText(__m, "(D3) Bb3 A3 C4 D4 E4 F4 G4 A4 | C5 D5").value`);
  assert.deepStrictEqual([sol.A3.angle, sol.Bb3.angle], [225, 270]);
  a.run(`globalThis.__s = editorCommitText(__m, "(D3) Bb3 A3 C4 D4 E4 F4 G4 A4 | C5 D5").value; true`);
  assert.strictEqual(a.get(`editorCommitText(__s, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5").value.options.seats`), undefined, "typing pitch order again drops the seats");
  assert.strictEqual(a.get(`editorCommitText(__s, "(D3) Bb3 A3 C4 D4 E4 F4 G4 A4 | C5 D5") .value === __s`), true, "the same order is the same model");
  const more = plain(a.get(`editorCommitText(__m, "(D3) Bb3 A3 C4 D4 E4 F4 G4 A4 | C5 D5 E5")`));
  assert.deepStrictEqual(more.value.options.seats, { rim: [1, 0, 2, 3, 4, 5, 6, 7] }, "changed notes take the typed order too");
});

test("U2c-4: the tray's octave and flats are model view state, one Undo step each, and never make the scale dirty (SE-14)", () => {
  const a = app();
  withModel(a, SCALE);
  assert.deepStrictEqual(plain(a.get("editorView(__m)")), { flats: false, oct: 3 });
  a.run(`globalThis.__h = editorHistoryNew(__m); globalThis.__r = editorApply(__h, (m) => editorSetView(m, { flats: true })); true`);
  assert.strictEqual(a.get("__r.history.past.length"), 1);
  assert.deepStrictEqual(plain(a.get("editorView(__r.history.present)")), { flats: true, oct: 3 });
  assert.strictEqual(a.get("editorIsDirty(__m, __r.history.present)"), false);
  assert.deepStrictEqual(plain(a.get("editorView(editorUndo(__r.history).present)")), { flats: false, oct: 3 });
  a.run(`globalThis.__o = editorApply(__r.history, (m) => editorSetView(m, { oct: 5 })).history; true`);
  assert.strictEqual(a.get("__o.past.length"), 2);
  assert.strictEqual(a.get("editorExport(__o.present).s"), a.get("editorExport(__m).s"), "the export never carries the view");
  assert.strictEqual(a.get("editorApply(__o, (m) => editorSetView(m, { oct: 5 })).history.past.length"), 2, "no change, no step");
});

test("U2c-5: the octave range comes from the engine (SE-15)", () => {
  const a = app();
  assert.deepStrictEqual(plain(a.get("editorOctaveRange()")), { min: -1, max: 9 });
});

test("U2c-6: placing a note puts a rim note in pitch order, and a cyclops or bottom note at its 5 degree angle, pinned", () => {
  const a = app();
  withModel(a, SCALE);
  const rim = plain(a.get(`editorPlace(__m, "rim", "B4")`));
  assert.strictEqual(rim.ok, true);
  assert.match(a.get(`editorLineText(editorPlace(__m, "rim", "B4").value)`), /A4 B4/);
  const cy = plain(a.get(`editorPlace(__m, "inner", "E5", 92)`));
  assert.strictEqual(cy.ok, true, JSON.stringify(cy));
  assert.deepStrictEqual(cy.value.options.angles.inner.filter((v) => v !== null), [90], "92 snaps to the 5 degree step and pins");
  assert.strictEqual(cy.value.pins.length, 1);
  const bo = plain(a.get(`editorPlace(__m, "bottom", "E3", 101)`));
  assert.deepStrictEqual(bo.value.options.angles.bottom, [100]);
});

test("U2c-7 (SE-9): an add next to a pinned bottom note is refused by the engine's clash check and never overlaps", () => {
  const a = app();
  withModel(a, FAR, `{ angles: { bottom: [90, null, null] } }`);
  const near = plain(a.get(`editorPlace(__m, "bottom", "G2", 95)`));
  assert.strictEqual(near.ok, false, "5 degrees from a pinned note overlaps it");
  assert.ok(near.reason && near.reason.length > 0);
  const clear = plain(a.get(`editorPlace(__m, "bottom", "G2", 160)`));
  assert.strictEqual(clear.ok, true, JSON.stringify(clear));
  assert.strictEqual(a.get(`editorSolve(editorPlace(__m, "bottom", "G2", 160).value).ok`), true);
});

test("U2c-8 (D9 / SE-12): an add that resets a custom rim seat order says so in its notice", () => {
  const a = app();
  withModel(a, SCALE, `{ seats: { rim: [1, 0, 2, 3, 4, 5, 6, 7] } }`);
  const res = plain(a.get(`editorPlace(__m, "rim", "B4")`));
  assert.deepStrictEqual(res.notice, { seatsReset: "rim" });
  assert.strictEqual(res.value.options.seats, undefined);
  withModel(a, SCALE);
  assert.strictEqual(plain(a.get(`editorPlace(__m, "rim", "B4")`)).notice, undefined, "no custom order, no notice");
});

test("U2c-9 (D4): a tray note replaces a placed note and takes its seat, zone and angle", () => {
  const a = app();
  withModel(a, SCALE);
  const res = plain(a.get(`editorReplace(__m, "rim", 2, "B4")`));
  assert.strictEqual(res.ok, true);
  const sol = solvedOf(a, `editorReplace(__m, "rim", 2, "B4").value`);
  assert.strictEqual(sol.C4, undefined, "C4 is gone");
  assert.strictEqual(sol.B4.angle, 315, "B4 sits where C4 sat");
  assert.strictEqual(sol.D4.angle, 180, "no other note moved");
  assert.strictEqual(plain(a.get(`editorReplace(__m, "rim", 2, "A3")`)).ok, false, "a note already on the pan cannot be added twice");
});

test("U2c-10 (D23): a tray note replaces the ding; a placed note swaps seats with it", () => {
  const a = app();
  withModel(a, SCALE);
  const rep = solvedOf(a, `editorReplaceDing(__m, "G3").value`);
  assert.strictEqual(rep.G3.zone, "ding");
  assert.strictEqual(rep.D3, undefined);
  assert.strictEqual(rep.C4.angle, 315, "the rim did not move");
  withModel(a, "[A2] " + SCALE);
  const swap = solvedOf(a, `editorSwapNames(__m, { ring: "bottom", i: 0 }, { ring: "ding", i: 0 }).value`);
  assert.strictEqual(swap.A2.zone, "ding", "the dropped note is the ding");
  assert.strictEqual(swap.D3.zone, "bottom");
  assert.strictEqual(swap.D3.angle, 90, "the old root took the dropped note's seat");
  const before = plain(a.get("__m"));
  const staged = plain(a.get(`(() => {
    const changed = editorApply(editorHistoryNew(__m),
      m => editorSwapNames(m, { ring: "rim", i: 2 }, { ring: "ding", i: 0 }));
    const draft = changed.history.present;
    return { ok: changed.ok, saveable: editorCanSave(draft), ding: editorDingOf(draft),
      rim: editorNames(draft, "rim"), bottom: editorNames(draft, "bottom"),
      depth: changed.history.past.length, undoRestores: editorUndo(changed.history).present === __m };
  })()`));
  assert.deepStrictEqual(staged, {
    ok: true, saveable: false, ding: "C4",
    rim: ["A3", "Bb3", "D3", "D4", "E4", "F4", "G4", "A4"], bottom: ["A2"],
    depth: 1, undoRestores: true
  }, "a high Ding swap is editable until the top pitches are repaired");
  assert.deepStrictEqual(plain(a.get("__m")), before);
});

test("U2c-11 (D4): a cross-zone swap trades zones and keeps each seat when both stay legal", () => {
  const a = app();
  withModel(a, SCALE);
  const sol = solvedOf(a, `editorSwapNames(__m, { ring: "rim", i: 2 }, { ring: "inner", i: 0 }).value`);
  assert.deepStrictEqual([sol.C5.zone, sol.C5.angle], ["rim", 315]);
  assert.strictEqual(sol.C4.zone, "inner");
  assert.strictEqual(sol.C4.angle, 128);
});

test("U2c-12b (FPD): moving a bottom note to an angle inside another note's floor is refused as NO_ROOM, with the note and angle in the words, and changes nothing", () => {
  const a = app();
  withModel(a, "[C3] [D3] [E3] [F3] [G3] (A3) C4 D4 E4 F4");
  a.run(`globalThis.__m = editorSetAngle(__m, "bottom", 4, 90, true).value; true`);
  for (const [i, angle, name] of [[0, 90, "C3"], [1, 95, "D3"], [2, 85, "E3"]]) {
    const res = plain(a.get(`editorSetAngle(__m, "bottom", ${i}, ${angle}, true)`));
    assert.strictEqual(res.ok, false, name);
    assert.strictEqual(res.code, "NO_ROOM", name);
    assert.strictEqual(res.reason, a.get(`t("editor.say.no_room", { name: ${JSON.stringify(name)}, angle: ${angle} })`), name);
    assert.ok(res.reason.includes(name) && res.reason.includes(String(angle)), name + ": the words name the note and the angle");
  }
  assert.deepStrictEqual(plain(a.get(`__m.options.angles`)), { bottom: [null, null, null, null, 90] }, "a refusal leaves the model alone");
});

test("U2c-12 (SE-11): a bottom exchange that would clash a third note is refused by the engine", () => {
  const a = app();
  const n = 23;
  const notes = Array.from({ length: n }, (_, k) => `[${"CDEFGAB"[k % 7]}${1 + Math.floor(k / 7)}]`).join(" ");
  const angles = JSON.stringify({ bottom: Array.from({ length: n }, (_, k) => (k === 22 ? 90 : null)) });
  withModel(a, notes + " (A3) C4 D4 E4 F4", `{ angles: ${angles} }`);
  assert.strictEqual(plain(a.get(`editorSwapSeats(__m, "bottom", 0, 2)`)).ok, false);
});

test("U2c-13 (SE-15): note aria labels carry the zone and the seat", () => {
  const a = app();
  withModel(a, "[A2] " + SCALE);
  const labels = plain(a.get(`editorNoteLabels(__m)`));
  const byName = Object.fromEntries(Object.entries(labels).map(([id, text]) => [text.split(",")[0], text]));
  assert.strictEqual(byName.A3, "A3, rim seat 1");
  assert.strictEqual(byName.Bb3, "Bb3, rim seat 2");
  assert.strictEqual(byName.C5, "C5, cyclops seat 1");
  assert.strictEqual(byName.A2, "A2, bottom seat 1");
  assert.strictEqual(byName.D3, "D3, ding");
});

test("U2c-14 (D22 / SE-4): a point inside a drawn circle hits that note first; outside it the zone wins, held or not (OQA: the 43 unit areas are gone from the standard pan)", () => {
  const a = app();
  withModel(a, "[E3] " + SCALE);
  a.run(`globalThis.__v = editorSolve(__m).value; globalThis.__g = __v.geom; true`);
  const hit = (x, y, holding = false) => plain(a.get(`editorHitAt(__v, [${x}, ${y}], ${holding})`));
  const bottomAt = plain(a.get(`(() => { const id = ringIds(__v.fields, "bottom")[0]; const ang = __v.fields[id][4] * Math.PI / 180; return [__g.bottom * Math.cos(ang), __g.bottom * Math.sin(ang), __v.fields[id][4]]; })()`));
  assert.deepStrictEqual(hit(bottomAt[0], bottomAt[1]), { kind: "note", ring: "bottom", i: 0 });
  const turn = bottomAt[2] * Math.PI / 180 + 0.2 / 1.15;
  const off = [1.15 * Math.cos(turn), 1.15 * Math.sin(turn)];
  const outside = hit(off[0], off[1]);
  assert.strictEqual(outside.kind, "spot", "0.2 R along the ring is outside the drawn circle: the zone, not the note");
  assert.strictEqual(outside.ring, "bottom");
  const held = hit(off[0], off[1], true);
  assert.strictEqual(held.kind, "spot");
  assert.strictEqual(held.ring, "bottom", "holding, the zone under the pointer wins");
  assert.strictEqual(typeof held.angle, "number");
  assert.deepStrictEqual(hit(0, 0), { kind: "ding" }, "the ding edge stays the ding although a cyclops area laps it");
  assert.strictEqual(hit(0, 0, true).kind, "ding");
  const rimAt = plain(a.get(`(() => { const id = ringIds(__v.fields, "rim")[0]; const ang = __v.fields[id][4] * Math.PI / 180; return [__g.rim * Math.cos(ang), __g.rim * Math.sin(ang)]; })()`));
  assert.deepStrictEqual(hit(rimAt[0], rimAt[1]), { kind: "note", ring: "rim", i: 0 });
  assert.deepStrictEqual(hit(5, 5), { kind: "off" });
});

test("U2c-15 (parity 2): add, remove, swap, root replace and a pinned bottom angle land on the same record and share link as the same edit through today's tabs", () => {
  const a = app();
  const BASE = "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
  const via = (text, options) => plain(a.get(`(() => { const e = editorExport(editorLoad(${JSON.stringify(text)}, ${JSON.stringify(options)}).value); return { code: e.code, link: e.link, record: e.record }; })()`));
  const model = (call) => plain(a.get(`(() => { const m0 = editorLoad(${JSON.stringify(BASE)}, undefined).value; const r = ${call}; if (!r.ok) return { refused: r.code }; const e = editorExport(r.value); return { code: e.code, link: e.link, record: e.record }; })()`));
  const cases = [
    ["add rim", `editorAdd(m0, "rim", "B4")`, "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 B4 | C5 D5"],
    ["add inner", `editorAdd(m0, "inner", "E5")`, "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5"],
    ["add bottom (the rest stay put)", `editorAdd(m0, "bottom", "C3")`, "[A2] [B2] [C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", { angles: { bottom: [0, 180, 270] } }],
    ["remove rim", `editorRemove(m0, "rim", 7)`, "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 | C5 D5"],
    ["remove inner", `editorRemove(m0, "inner", 1)`, "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5"],
    ["remove bottom (the rest stay put)", `editorRemove(m0, "bottom", 0)`, "[B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", { angles: { bottom: [180] } }],
    ["swap rim seats", `editorSwapSeats(m0, "rim", 0, 1)`, BASE, { seats: { rim: [1, 0, 2, 3, 4, 5, 6, 7] } }],
    ["root replace", `editorReplaceDing(m0, "C3")`, "[A2] [B2] (C3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5"],
    ["pinned bottom angle", `editorSetAngle(m0, "bottom", 0, 60, true)`, BASE, { angles: { bottom: [60, null] } }],
  ];
  for (const [label, call, text, options] of cases) {
    const got = model(call);
    assert.strictEqual(got.refused, undefined, label + " is accepted");
    assert.deepStrictEqual(got, via(text, options), label + ": same record and share link as the tabs");
  }
});

test("U2c-16 (ENGINE-SPEC, D10): a bottom copy of a top note is legal, so replace, ding replace and a cross-zone swap all succeed on it; a same-shell repeat is still refused by the engine", () => {
  const a = app();
  const BASE = "[C4] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
  const model = (call) => plain(a.get(`(() => { const m0 = editorLoad(${JSON.stringify(BASE)}, undefined).value; const r = ${call}; if (!r.ok) return { refused: r.code, reason: r.reason }; const e = editorExport(r.value); return { code: e.code, link: e.link, record: e.record }; })()`));
  const via = (text) => plain(a.get(`(() => { const e = editorExport(editorLoad(${JSON.stringify(text)}).value); return { code: e.code, link: e.link, record: e.record }; })()`));
  const cases = [
    ["replace a rim note (hold G3, tap A3)", `editorReplace(m0, "rim", 0, "G3")`, "[C4] (D3) G3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5"],
    ["replace the ding", `editorReplaceDing(m0, "C3")`, "[C4] (C3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5"],
    ["swap across zones", `editorSwapNames(m0, { ring: "rim", i: 7 }, { ring: "inner", i: 0 })`, "[C4] (D3) A3 Bb3 C4 D4 E4 F4 G4 C5 | A4 D5"],
    ["replace the bottom copy", `editorReplace(m0, "bottom", 0, "C3")`, "[C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5"],
  ];
  for (const [label, call, text] of cases) {
    const got = model(call);
    assert.strictEqual(got.refused, undefined, label + " is accepted: " + got.reason);
    assert.deepStrictEqual(got, via(text), label + ": same record and share link as the typed scale");
  }
  const repeat = model(`editorReplace(m0, "rim", 0, "C4")`);
  assert.strictEqual(repeat.refused, "NOTE_REPEATED", "a repeat inside one shell keeps the engine's reason");
  assert.doesNotMatch(repeat.reason, /is not a note/);
});

test("U2c-17 (nit 4): placing a pinned note keeps the add's notice and the pin's notice", () => {
  const a = app();
  withModel(a, "[A2] [B2] " + SCALE, `{ seats: { inner: [1, 0] } }`);
  a.run(`globalThis.__real = editorSetAngle; editorSetAngle = (...args) => { const r = __real(...args); return r.ok ? { ...r, notice: { unpinned: [{ ring: "inner", i: 0 }] } } : r; }; true`);
  const res = plain(a.get(`editorPlace(__m, "inner", "E5", 120)`));
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.notice, { seatsReset: "inner", unpinned: [{ ring: "inner", i: 0 }] });
  assert.deepStrictEqual(res.value.options.angles, { inner: [null, null, 120] });
  withModel(a, "[A2] [B2] " + SCALE, `{ seats: { bottom: [1, 0] } }`);
  const frozen = plain(a.get(`editorPlace(__m, "bottom", "C3", 120)`));
  assert.strictEqual(frozen.ok, true);
  assert.strictEqual(frozen.notice, undefined, "the freeze drops the bottom seats with no notice");
  assert.strictEqual(frozen.value.options.seats, undefined);
  assert.deepStrictEqual(frozen.value.options.angles.bottom, [180, 0, 120]);
  assert.deepStrictEqual(frozen.value.pins, [{ ring: "bottom", i: 0 }, { ring: "bottom", i: 1 }, { ring: "bottom", i: 2 }]);
});

// ---- U2d: caps, crowded refusal, Reset spacing (D14, D16, D17, D18, parity 6 and 9) ----
const RIM8 = "A3 Bb3 C4 D4 E4 F4 G4 A4";
const CYC = ["C5", "D5", "E5", "F5", "G5", "A5", "B5"];
const BOT = ["A2", "B2", "C3", "E3", "F3", "G3", "Bb2", "Db3", "Eb3", "Gb3", "Ab3", "B3"];
const scaleOf = (rim, cyc, bot) => (bot ? BOT.slice(0, bot).map((n) => "[" + n + "]").join(" ") + " " : "") + "(D3) " + rim + (cyc ? " | " + CYC.slice(0, cyc).join(" ") : "");
const todays = (a, text, options = "undefined") => plain(a.get(`(() => { const s = HPE.core.parseSeed(${JSON.stringify(text)}, ${options}); const seed = { fields: s.value.fields, options: s.value.options };
  return { code: shareCode(seed).value, link: shareLink(seed), record: scaleRecord(seed) }; })()`));
const exported = (a, expr) => plain(a.get(`(() => { const r = ${expr}; if (!r.ok) return { refused: r.code, reason: r.reason }; const e = editorExport(r.value); return { code: e.code, link: e.link, record: e.record }; })()`));

test("U2d-1 (U2c nit 1): a bottom copy of a rim note placed on a scale lands on the record and share link of the typed text", () => {
  const a = app();
  const BASE = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
  withModel(a, BASE);
  const placed = exported(a, `editorPlace(__m, "bottom", "C4")`);
  assert.strictEqual(placed.refused, undefined, "the copy is accepted: " + placed.reason);
  assert.deepStrictEqual(placed, todays(a, "[C4] " + BASE));
  const viaTyped = exported(a, `editorLoad("[C4] " + ${JSON.stringify(BASE)})`);
  assert.deepStrictEqual(placed, viaTyped);
});

test("U2d-2 (D16): the caps are 12 rim, 6 cyclops, 12 bottom; the add that would pass one is refused with the exact copy, one under is accepted", () => {
  const a = app();
  assert.deepStrictEqual(plain(a.get("EDITOR_CAPS")), { rim: 12, inner: 6, bottom: 12 });
  withModel(a, scaleOf("A3 Bb3 C4 D4 E4 F4 G4 A4 B4 C5 D5 E5", 0, 0));
  const full = plain(a.get(`editorPlace(__m, "rim", "F5")`));
  assert.strictEqual(full.ok, false);
  assert.strictEqual(full.code, "AREA_FULL");
  assert.strictEqual(full.reason, "The rim is full at 12 notes. Remove one first.");
  withModel(a, scaleOf("A3 Bb3 C4 D4 E4 F4 G4 A4 B4 C5 D5", 0, 0));
  assert.strictEqual(plain(a.get(`editorPlace(__m, "rim", "E5")`)).ok, true, "the 12th rim note is accepted");
  withModel(a, scaleOf(RIM8, 6, 0));
  assert.strictEqual(plain(a.get(`editorPlace(__m, "inner", "C6")`)).reason, "The cyclops is full at 6 notes. Remove one first.");
  withModel(a, scaleOf(RIM8, 0, 12));
  assert.strictEqual(plain(a.get(`editorPlace(__m, "bottom", "A1")`)).reason, "The bottom is full at 12 notes. Remove one first.");
});

test("U2d-3 (D16): the crowded check is the final word; 6th cyclops with a bottom note is refused with the pt figures, the 12th bottom with 4 cyclops is accepted", () => {
  const a = app();
  withModel(a, scaleOf(RIM8, 5, 1));
  const crowded = plain(a.get(`editorPlace(__m, "inner", "C6")`));
  assert.strictEqual(crowded.ok, false);
  assert.strictEqual(crowded.code, "TOO_CROWDED");
  assert.strictEqual(crowded.reason, "Too crowded: labels would print at 2.71 pt, under 3.6 pt. Remove a note first.");
  withModel(a, scaleOf(RIM8, 4, 11));
  const twelfth = plain(a.get(`editorPlace(__m, "bottom", "A1")`));
  assert.strictEqual(twelfth.ok, true, "12 bottom with 4 cyclops fits: " + twelfth.reason);
  assert.strictEqual(plain(a.get(`editorNames(editorPlace(__m, "bottom", "A1").value, "bottom").length`)), 12);
});

test("U2d-4 (D16): a refused add changes nothing, and removing from a crowded scale is never refused", () => {
  const a = app();
  withModel(a, scaleOf(RIM8, 5, 1));
  const before = JSON.stringify(plain(a.get("__m")));
  a.run(`editorPlace(__m, "inner", "C6"); true`);
  assert.strictEqual(JSON.stringify(plain(a.get("__m"))), before);
  assert.strictEqual(plain(a.get(`editorRemove(__m, "inner", 0)`)).ok, true);
});

test("U2d-5 (parity 9): an over-cap scale loads, renders and exports as today; only a further add into that area is refused", () => {
  const a = app();
  const RIM13 = "A3 Bb3 C4 D4 E4 F4 G4 A4 B4 C5 D5 E5 F5";
  withModel(a, scaleOf(RIM13, 0, 0));
  assert.deepStrictEqual(exported(a, "{ ok: true, value: __m }"), todays(a, scaleOf(RIM13, 0, 0)));
  assert.strictEqual(plain(a.get(`editorPlace(__m, "rim", "G5")`)).code, "AREA_FULL");
  assert.strictEqual(plain(a.get(`editorPlace(__m, "bottom", "A2")`)).ok, true, "another area still accepts");
  assert.strictEqual(plain(a.get(`editorRemove(__m, "rim", 0)`)).ok, true);
  withModel(a, scaleOf(RIM8, 5, 0));
  assert.deepStrictEqual(exported(a, "{ ok: true, value: __m }"), todays(a, scaleOf(RIM8, 5, 0)), "5 cyclops (over the saved 4) is untouched");
});

test("U2d-6 (D17): a rim join takes its pitch-order seat and an auto cyclops or bottom join stays unpinned", () => {
  const a = app();
  withModel(a, scaleOf(RIM8, 2, 1));
  const rim = plain(a.get(`editorPlace(__m, "rim", "B3")`));
  assert.deepStrictEqual(plain(a.get(`editorNames(editorPlace(__m, "rim", "B3").value, "rim")`)), ["A3", "Bb3", "B3", "C4", "D4", "E4", "F4", "G4", "A4"]);
  assert.strictEqual(rim.value.options.angles, undefined);
  assert.deepStrictEqual(exported(a, `editorPlace(__m, "rim", "B3")`), todays(a, scaleOf("A3 Bb3 B3 C4 D4 E4 F4 G4 A4", 2, 1)));
  const inner = plain(a.get(`editorPlace(__m, "inner", "E5")`));
  assert.deepStrictEqual(inner.value.pins, []);
});

test("U2d-7 (D5): a cyclops note placed at an exact angle writes angles.inner and saves as record v6 and a v8 link", () => {
  const a = app();
  withModel(a, scaleOf(RIM8, 2, 0));
  const res = exported(a, `editorPlace(__m, "inner", "E5", 90)`);
  assert.strictEqual(res.refused, undefined);
  assert.strictEqual(res.record.v, 6);
  assert.deepStrictEqual(res.record.o.angles.inner.filter((x) => x !== null), [90]);
  assert.match(res.link.value, /#s=8/);
  assert.strictEqual(exported(a, `{ ok: true, value: __m }`).record.v, 4, "the unpinned scale stays record v4");
});

const pinned = (a) => {
  withModel(a, scaleOf(RIM8, 3, 3));
  a.run(`globalThis.__m = [["bottom", 0, 60], ["bottom", 1, 120], ["inner", 2, 120]].reduce((m, [r, i, g]) => editorSetAngle(m, r, i, g, true).value, __m); true`);
};

test("U2d-8 (D18): the reset scope is the selected note's zone, else the selected zone, else every pinned zone; a rim note or the ding gives none", () => {
  const a = app();
  pinned(a);
  const scope = (sel, zone) => plain(a.get(`editorResetRings(__m, ${JSON.stringify(sel)}, ${JSON.stringify(zone)})`));
  assert.deepStrictEqual(scope({ ring: "bottom", i: 2 }, null), ["bottom"], "an unpinned bottom note still scopes its zone");
  assert.deepStrictEqual(scope({ ring: "inner", i: 2 }, "bottom"), ["inner"], "the note beats the selected zone");
  assert.deepStrictEqual(scope(null, "bottom"), ["bottom"]);
  assert.deepStrictEqual(scope(null, null), ["inner", "bottom"]);
  assert.deepStrictEqual(scope({ ring: "rim", i: 0 }, null), []);
  assert.deepStrictEqual(scope({ ring: "ding", i: 0 }, "bottom"), []);
  withModel(a, scaleOf(RIM8, 3, 3));
  assert.deepStrictEqual(plain(a.get(`editorResetRings(__m, null, null)`)), [], "no pins, no scope");
});

test("U2d-9 (D18): the Reset labels name the scope, the phone label is always Reset spacing, and Neotone disables it", () => {
  const a = app();
  pinned(a);
  const label = (sel, zone) => plain(a.get(`editorResetLabel(__m, ${JSON.stringify(sel)}, ${JSON.stringify(zone)})`));
  assert.deepStrictEqual(label({ ring: "inner", i: 0 }, null), { text: "Reset cyclops spacing", aria: "Reset cyclops spacing", enabled: true });
  assert.deepStrictEqual(label(null, "bottom"), { text: "Reset bottom spacing", aria: "Reset bottom spacing", enabled: true });
  assert.deepStrictEqual(label(null, null), { text: "Reset spacing (2)", aria: "Reset cyclops and bottom spacing", enabled: true });
  assert.deepStrictEqual(label({ ring: "rim", i: 0 }, null), { text: "Reset spacing", aria: "Reset spacing", enabled: false });
  assert.strictEqual(label({ ring: "bottom", i: 2 }, null).enabled, true, "an unpinned note scopes its zone, which holds pins");
  a.run(`globalThis.__m = editorResetSpacing(__m, ["bottom"]).value; true`);
  assert.strictEqual(label({ ring: "bottom", i: 2 }, null).enabled, false, "no pin in the scope");
  pinned(a);
  withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4");
  a.run(`globalThis.__m = editorPanType(__m, "neotone").value; true`);
  assert.ok(a.get("!!__m.options.profile"), "the fixture is on a Neotone profile");
  assert.strictEqual(label(null, null).enabled, false);
  a.run(`__m.pins = [{ ring: "bottom", i: 0 }]; true`);
  assert.strictEqual(label({ ring: "bottom", i: 0 }, null).enabled, false, "Neotone disables Reset even with a stray pin");
});

test("U2d-10 (parity 6): Reset bottom spacing gives today's bytes, Reset cyclops spacing drops the v8 link, Reset (2) clears both in one step", () => {
  const a = app();
  const TEXT = scaleOf(RIM8, 3, 3);
  withModel(a, TEXT, `{ angles: { bottom: [60, 120, null] } }`);
  assert.deepStrictEqual(exported(a, `editorResetSpacing(__m, ["bottom"])`), todays(a, TEXT), "bottom reset: no at- option");
  withModel(a, TEXT, `{ angles: { inner: [null, null, 120] } }`);
  assert.match(exported(a, "{ ok: true, value: __m }").link.value, /#s=8/);
  const back = exported(a, `editorResetSpacing(__m, ["inner"])`);
  assert.deepStrictEqual(back, todays(a, TEXT));
  assert.doesNotMatch(back.link.value, /#s=8/);
  pinned(a);
  const both = plain(a.get(`editorResetSpacing(__m, ["inner", "bottom"])`));
  assert.strictEqual(both.ok, true);
  assert.deepStrictEqual(both.value.pins, []);
  assert.strictEqual(both.value.options.angles, undefined);
  assert.deepStrictEqual(exported(a, `editorResetSpacing(__m, ["inner", "bottom"])`), todays(a, TEXT));
  const hist = plain(a.get(`(() => { const h = editorApply(editorHistoryNew(__m), (m) => editorResetSpacing(m, ["inner", "bottom"])); return { past: h.history.past.length, undone: JSON.stringify(editorUndo(h.history).present) === JSON.stringify(__m) }; })()`));
  assert.deepStrictEqual(hist, { past: 1, undone: true }, "one Undo step restores both");
});

test("U2d-11 (D18): the reset sets the angles to the engine's count-rule spacing and leaves the other zone's pins alone", () => {
  const a = app();
  pinned(a);
  const res = plain(a.get(`(() => { const m = editorResetSpacing(__m, ["bottom"]).value; const s = editorSolve(m).value;
    const fresh = editorSolve(editorLoad(${JSON.stringify(scaleOf(RIM8, 3, 3))}, { angles: { inner: [null, null, 120] } }).value).value;
    return { got: editorAnglesOf({ value: s }, "bottom"), want: editorAnglesOf({ value: fresh }, "bottom"), pins: m.pins, angles: m.options.angles }; })()`));
  assert.deepStrictEqual(res.got, res.want);
  assert.deepStrictEqual(res.pins, [{ ring: "inner", i: 2 }]);
  assert.deepStrictEqual(res.angles, { inner: [null, null, 120] });
  assert.deepStrictEqual(plain(a.get(`editorResetSpacing(editorResetSpacing(__m, ["bottom"]).value, ["bottom"]).value.pins`)), [{ ring: "inner", i: 2 }], "nothing to reset is a no-op");
});

describe("U2f drag classifier and drop plan", () => {
  const rimOf = (a, x) => plain(a.get(`editorNames(${x}, "rim")`));
  const plan = (a, src, target) => a.run(`globalThis.__p = editorDropPlan(__m, ${JSON.stringify(src)}, ${JSON.stringify(target)}); true`);
  const after = (a) => a.run(`globalThis.__r = __p.step ? __p.step(__m) : null; true`);

  test("U2f-1 (D3): more than 8px of movement is a drag, 8px or less is a tap", () => {
    const a = app();
    for (const [dx, dy, want] of [[0, 0, "tap"], [8, 0, "tap"], [5, 5, "tap"], [0, 9, "drag"], [6, 6, "drag"], [-9, 0, "drag"]]) {
      assert.strictEqual(a.get(`editorDragKind(${dx}, ${dy})`), want, `${dx},${dy}`);
    }
  });

  test("U2f-2 (SE-6): a tray note on a spot places it, on a placed note replaces it, on the ding replaces the root; off the pan snaps back", () => {
    const a = app();
    withModel(a, SCALE);
    plan(a, { from: "tray", name: "B4" }, { kind: "spot", ring: "rim" });
    after(a);
    assert.ok(rimOf(a, "__r.value").includes("B4"));
    plan(a, { from: "tray", name: "B4" }, { kind: "note", ring: "rim", i: 2 });
    after(a);
    assert.deepStrictEqual(rimOf(a, "__r.value"), ["A3", "Bb3", "D4", "E4", "F4", "G4", "A4", "B4"]);
    assert.strictEqual(a.get("__p.say"), "C4 replaced by B4.");
    plan(a, { from: "tray", name: "G3" }, { kind: "ding" });
    after(a);
    assert.strictEqual(a.get("editorDingOf(__r.value)"), "G3");
    for (const kind of ["off", "outside"]) assert.strictEqual(a.get(`(() => { const p = editorDropPlan(__m, { from: "tray", name: "B4" }, { kind: ${JSON.stringify(kind)} }); return p.snap === true && !p.step && !p.trade; })()`), true, kind);
  });

  test("U2f-3 (D4, OQA): a placed note released outside the pan is removed; a missing Ding or rim stays editable; a covered drop snaps back", () => {
    const a = app();
    withModel(a, SCALE);
    plan(a, { from: "pan", ref: { ring: "rim", i: 3 } }, { kind: "outside" });
    after(a);
    assert.ok(!rimOf(a, "__r.value").includes("D4"));
    assert.strictEqual(a.get("__p.say"), "D4 removed.");
    plan(a, { from: "pan", ref: { ring: "ding", i: 0 } }, { kind: "outside" });
    after(a);
    assert.strictEqual(a.get("__r.ok"), true);
    assert.strictEqual(a.get("editorDingOf(__r.value)"), "");
    assert.strictEqual(a.get("editorCanSave(__r.value)"), false);
    assert.deepStrictEqual(rimOf(a, "__r.value"), rimOf(a, "__m"));
    withModel(a, "(D3) A3");
    plan(a, { from: "pan", ref: { ring: "rim", i: 0 } }, { kind: "outside" });
    after(a);
    assert.strictEqual(a.get("__r.ok"), true);
    assert.strictEqual(a.get("editorDingOf(__r.value)"), "D3");
    assert.strictEqual(a.get("editorCanSave(__r.value)"), false);
    assert.deepStrictEqual(rimOf(a, "__r.value"), []);
    withModel(a, SCALE);
    plan(a, { from: "pan", ref: { ring: "rim", i: 3 } }, { kind: "off" });
    assert.deepStrictEqual(plain(a.get("__p")), { snap: true });
  });

  test("U2f-4 (D4, D23): a placed note on another note trades; on itself snaps back; the ding trades through the same path", () => {
    const a = app();
    withModel(a, "[A2] " + SCALE);
    plan(a, { from: "pan", ref: { ring: "rim", i: 0 } }, { kind: "note", ring: "rim", i: 1 });
    assert.deepStrictEqual(plain(a.get("__p.trade")), [{ ring: "rim", i: 0 }, { ring: "rim", i: 1 }]);
    plan(a, { from: "pan", ref: { ring: "rim", i: 0 } }, { kind: "note", ring: "rim", i: 0 });
    assert.strictEqual(a.get("__p.snap"), true);
    plan(a, { from: "pan", ref: { ring: "bottom", i: 0 } }, { kind: "ding" });
    assert.deepStrictEqual(plain(a.get("__p.trade")), [{ ring: "bottom", i: 0 }, { ring: "ding", i: 0 }]);
  });

  test("U2f-5: a placed Cyclops note snaps to the projected seat; rim notes move to Guided rim or exact bottom spots", () => {
    const a = app();
    withModel(a, SCALE);
    plan(a, { from: "pan", ref: { ring: "inner", i: 0 } }, { kind: "spot", ring: "inner", angle: 110 });
    after(a);
    assert.strictEqual(a.get("__p.guided.projection.landing"), 90);
    assert.strictEqual(solvedOf(a, "__r.value").C5.angle, 90);
    assert.strictEqual(a.get("__r.value.options.angles?.inner"), undefined);
    assert.deepStrictEqual(plain(a.get("__r.value.options.guided.inner")), { size: 3, seats: [2, 1] });
    plan(a, { from: "pan", ref: { ring: "rim", i: 3 } }, { kind: "spot", ring: "bottom", angle: 270 });
    after(a);
    assert.strictEqual(a.get("__r.ok"), true);
    assert.ok(!rimOf(a, "__r.value").includes("D4"));
    assert.deepStrictEqual(plain(a.get(`editorNames(__r.value, "bottom")`)), ["D4"]);
    plan(a, { from: "pan", ref: { ring: "rim", i: 3 } }, { kind: "spot", ring: "rim" });
    after(a);
    assert.strictEqual(a.get("__p.guided.projection.landing"), 90);
    assert.strictEqual(solvedOf(a, "__r.value").D4.angle, 90);
    assert.deepStrictEqual(rimOf(a, "__r.value"), rimOf(a, "__m"));
  });

  test("U2f-8 (row 24): a tray note announces Guided reflow or an exact underside placement as appropriate", () => {
    const a = app();
    withModel(a, SCALE);
    plan(a, { from: "tray", name: "G5" }, { kind: "spot", ring: "inner", angle: -40 });
    after(a);
    assert.strictEqual(a.get("__p.say"), "G5 placed. Spacing redistributed for cyclops notes.");
    assert.strictEqual(solvedOf(a, "__r.value").G5.angle, 14);
    plan(a, { from: "tray", name: "G2" }, { kind: "spot", ring: "bottom", angle: 270 });
    assert.strictEqual(a.get("__p.say"), "G2 placed on the bottom at 270 degrees. It stays there.");
    plan(a, { from: "tray", name: "B4" }, { kind: "spot", ring: "rim" });
    after(a);
    assert.strictEqual(a.get("__p.say"), "B4 placed. Spacing redistributed for rim notes.");
    assert.strictEqual(solvedOf(a, "__r.value").B4.angle, 90);
    plan(a, { from: "tray", name: "G2" }, { kind: "spot", ring: "bottom" });
    assert.strictEqual(a.get("__p.say"), "G2 added to the bottom.");
  });

  test("U2f-6 (D8): DRAG_ON_TOUCH is one constant, on by default", () => {
    const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
    assert.strictEqual((html.match(/const DRAG_ON_TOUCH = true;/g) || []).length, 1);
    assert.strictEqual((html.match(/DRAG_ON_TOUCH/g) || []).length >= 2, true, "the flag is read, not only declared");
  });
});

test("U2f-7 (U2d nit N3): the area caps do not apply to a model with a profile; a 13th rim note there is not refused as rim full", () => {
  const a = app();
  withModel(a, scaleOf("A3 Bb3 C4 D4 E4 F4 G4 A4 B4 C5 D5 E5", 0, 0));
  a.run(`globalThis.__p = editorClone(__m); __p.options.profile = { id: "paired", rev: 2, map: [] }; globalThis.__r = editorPlace(__p, "rim", "F5"); true`);
  assert.strictEqual(a.get("editorPlace(__m, 'rim', 'F5').code"), "AREA_FULL", "the same add on a Standard pan is refused");
  assert.notStrictEqual(a.get("__r.code"), "AREA_FULL");
  assert.notStrictEqual(a.get("__r.code"), "TOO_CROWDED");
});

const openSession = (a, text, extra = "") => a.run(`globalThis.__m = editorLoad(${JSON.stringify(text)}, undefined).value; editorRender = () => {}; editorSession = { history: editorHistoryNew(__m), base: __m, editing: false, error: "", notice: false, saving: false, dialog: false, held: null, sel: null, zone: null, say: "", plainSay: "" }; ${extra} true`);

describe("OQA-A zone-first, zone state and copy", () => {
  test("OQA zone split midpoint: radius picks the zone, an empty cyclops included; past the bottom reach is off", () => {
    const a = app();
    withModel(a, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4");
    a.run(`globalThis.__g = editorSolve(__m).value.geom; true`);
    const zone = (r) => a.get(`editorZoneAt(__g, [${r}, 0])`);
    const mid = a.get(`(editorOrbit(__g, "inner") + __g.rim) / 2`);
    assert.strictEqual(zone(mid - 0.01), "inner");
    assert.strictEqual(zone(mid + 0.01), "rim");
    const mid2 = a.get(`(__g.rim + editorOrbit(__g, "bottom")) / 2`);
    assert.strictEqual(zone(mid2 - 0.01), "rim");
    assert.strictEqual(zone(mid2 + 0.01), "bottom");
    const edge = a.get(`editorOrbit(__g, "bottom") + editorNoteReach(__g, "bottom") + 0.08`);
    assert.strictEqual(zone(edge - 0.01), "bottom");
    assert.strictEqual(zone(edge + 0.01), "off");
    const hit = plain(a.get(`(() => { const v = editorSolve(__m).value; return editorHitAt(v, [${mid - 0.01}, 0], false); })()`));
    assert.strictEqual(hit.kind, "spot");
    assert.strictEqual(hit.ring, "inner");
    assert.strictEqual(plain(a.get(`editorHitAt(editorSolve(__m).value, [${mid + 0.01}, 0], false)`)).ring, "rim");
  });

  test("OQA zone clear on lift and pan switch: s.zone is null after a pan-type switch (N1; the drag lift is in the e2e suite)", () => {
    const a = app();
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4", `editorSession.zone = "bottom";`);
    a.run(`editorSetPanType("neotone");`);
    assert.strictEqual(a.get(`editorSession.zone`), null);
  });

  test("OQA N3 N4 N5 copy: ding stays, same zone, zone is full, each a status line and no silent deselect", () => {
    const a = app();
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4", `editorSession.sel = { ring: "ding", i: 0 };`);
    a.run(`editorSelectTap({ kind: "spot", ring: "ding" }, editorSession.history.present);`);
    assert.strictEqual(a.get(`editorSession.say`), a.get(`t("editor.say.ding_stays")`));
    assert.strictEqual(a.get(`editorSession.history.past.length`), 0);
    assert.deepStrictEqual(plain(a.get(`editorSession.sel`)), { ring: "ding", i: 0 }, "the selection stays");
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4", `editorSession.sel = { ring: "rim", i: 1 };`);
    a.run(`editorSelectTap({ kind: "spot", ring: "rim" }, editorSession.history.present);`);
    assert.strictEqual(a.get(`editorSession.say`), a.get(`t("editor.say.same_zone", { name: "Bb3", zone: t("editor.zone.rim") })`));
    openSession(a, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 B4 C5 D5 E5", `editorSession.held = { k: 0 };`);
    a.run(`editorPlaceHeld({ kind: "spot", ring: "rim" }, editorSession.history.present);`);
    assert.strictEqual(a.get(`editorSession.error`), a.get(`t("editor.full.rim", { max: EDITOR_CAPS.rim })`), "a held note on a full rim says the rim is full");
    assert.notStrictEqual(a.get(`editorSession.held`), null, "and the note stays held");
    assert.strictEqual(a.get(`editorSession.history.past.length`), 0, "refusal creates no Undo entry");
    assert.strictEqual(a.get(`editorSession.history.present === __m`), true, "refusal keeps the model");
  });

  test("OQA neotone untouched: Neotone editorHitAt on a fixture grid equals the recorded base result", () => {
    const a = app();
    withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4");
    a.run(`globalThis.__n = editorPanType(__m, "neotone").value; globalThis.__v = editorSolve(__n).value; true`);
    assert.strictEqual(a.get(`!!__v.geom.place`), true);
    const grid = [];
    for (let x = -1.6; x <= 1.61; x += 0.2) for (let y = -1.6; y <= 1.61; y += 0.2) {
      for (const h of [false, true]) grid.push([+x.toFixed(2), +y.toFixed(2), h, plain(a.get(`editorHitAt(__v, [${x}, ${y}], ${h}, __n)`))]);
    }
    assert.strictEqual(require("node:crypto").createHash("sha1").update(JSON.stringify(grid)).digest("hex"), "86edb3c2a7ef03a154c10899d3f94dcdc9814937");
  });
});

describe("OQB owner QA gap 8", () => {
  const PINNED = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
  const clean = (text) => !/,,|^,|,\s/.test(text) && !/\d,\d/.test(text);

  test("OQB bad note copy clean: a refused angle or place names the note and the angle in one sentence, in en and de", () => {
    for (const lang of [null, "de"]) {
      const a = app();
      if (lang) a.run(`setLang(${JSON.stringify(lang)})`);
      withModel(a, PINNED, `{ angles: { inner: [125, null] } }`);
      const place = plain(a.get(`editorPlace(__m, "inner", "B4", 90)`));
      const set = plain(a.get(`editorSetAngle(__m, "inner", 1, 90, true)`));
      for (const res of [place, set]) {
        assert.strictEqual(res.ok, false);
        const text = a.get(`reasonText(${JSON.stringify(res)})`);
        assert.ok(clean(text), "no stringified angle list in: " + text);
        assert.ok(text.includes("90"), "names the angle: " + text);
        assert.ok(!/is not a note|ist keine Note/.test(text), "not the note-name copy: " + text);
      }
      assert.ok(a.get(`reasonText(${JSON.stringify(place)})`).includes("B4"), "names the note");
      assert.ok(a.get(`reasonText(${JSON.stringify(set)})`).includes("D5"), "names the note");
    }
  });
});

// ---- U2e-1: Neotone in the panel (D19, SE-13) ----
describe("U2e Neotone panel paths", () => {
  const NEO = "[A2] [C3] (D3) A3 C4 D4 E4 F4 G4 A4";
  const neo = (a, text = NEO) => a.run(`{
    const legacyText = ${JSON.stringify(text)};
    const legacySeed = editorLoad(legacyText).value;
    globalThis.__m = editorLoad(legacyText, { profile: editorProfileFor(legacySeed.fields) }).value;
    true
  }`);
  const mapOf = (a) => plain(a.get("__m.options.profile.map"));
  const names = (a, ring) => plain(a.get(`editorNames(__m, ${JSON.stringify(ring)})`));
  const apply = (a, call) => { const res = plain(a.get(call)); if (res.ok) a.run(`globalThis.__m = ${call}.value; true`); return res; };

  test("U2e-1: insert fills the first empty field, then main compaction; the landing is the post-compaction slot (D9)", () => {
    const a = app();
    neo(a);
    assert.strictEqual(apply(a, `editorRemove(__m, "rim", 2)`).ok, true);
    assert.deepStrictEqual(mapOf(a).slice(0, 8), ["r57", "r60", null, "r64", "r65", "r67", "r69", null], "mutants exist: the hole stays");
    const res = apply(a, `editorAdd(__m, "rim", "B4")`);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.notice.landed, 2, "the first empty field takes the insert");
    assert.strictEqual(mapOf(a)[2], "r71");
    const bare = app();
    neo(bare, "(D3) A3 C4 D4 E4 F4");
    assert.strictEqual(apply(bare, `editorRemove(__m, "rim", 1)`).ok, true);
    assert.deepStrictEqual(mapOf(bare).slice(0, 6), ["r57", "r65", "r62", "r64", null, null], "no mutants: compactMain fills the hole from the tail");
    const add = apply(bare, `editorAdd(__m, "rim", "G4")`);
    assert.strictEqual(add.notice.landed, 4, "the highlight names the slot after compaction");
    const moved = apply(bare, `editorNeoMove(__m, 0, 7)`);
    assert.strictEqual(moved.ok, true);
    assert.strictEqual(moved.notice.landed, 0, "a move to a trailing empty field lands where compaction put it");
    const first = app();
    neo(first);
    assert.strictEqual(apply(first, `editorRemove(__m, "rim", 0)`).ok, true);
    assert.strictEqual(apply(first, `editorAdd(__m, "rim", "B4")`).notice.landed, 0, "the first empty field is slot 0");
  });

  test("U2e-2: a mutant into an empty field is refused with the field number, and the model is not touched", () => {
    const a = app();
    neo(a);
    apply(a, `editorRemove(__m, "rim", 2)`);
    const before = JSON.stringify(plain(a.get("__m")));
    const res = plain(a.get(`editorNeoPut(__m, 11, "G3")`));
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, "FIELD_EMPTY");
    assert.strictEqual(res.reason, "Field 3 is empty. Fill the field before its mutant.");
    assert.strictEqual(JSON.stringify(plain(a.get("__m"))), before);
    assert.strictEqual(plain(a.get(`editorNeoPut(__m, 12, "G3")`)).ok, true, "field 4 is filled, so its mutant is accepted");
  });

  test("U2e-3: add and remove only fill or empty fields; no field moves", () => {
    const a = app();
    neo(a);
    const base = mapOf(a);
    apply(a, `editorAdd(__m, "bottom", "D3")`);
    const after = mapOf(a);
    assert.deepStrictEqual(after.map((k, i) => (k === base[i] ? null : i)).filter((v) => v !== null), [11], "only the first empty mutant field changed");
    apply(a, `editorRemove(__m, "bottom", 0)`);
    assert.strictEqual(mapOf(a)[9], null, "removing empties the field and leaves the rest");
    assert.strictEqual(mapOf(a)[10], "b48");
  });

  test("U2e-4: move and swap stay inside one half; a cross-half drop is refused with copy", () => {
    const a = app();
    neo(a);
    assert.strictEqual(apply(a, `editorNeoMove(__m, 0, 8)`).ok, true);
    assert.strictEqual(mapOf(a)[8], "r57");
    assert.strictEqual(mapOf(a)[0], null);
    assert.strictEqual(apply(a, `editorNeoMove(__m, 1, 2)`).ok, true);
    assert.deepStrictEqual(mapOf(a).slice(1, 3), ["r62", "r60"], "a drop on a filled field swaps");
    const cross = plain(a.get(`editorNeoMove(__m, 1, 10)`));
    assert.strictEqual(cross.ok, false);
    assert.match(cross.reason, /own row/);
  });

  test("U2e-5: a tray note dropped on a filled field replaces that note and keeps its field", () => {
    const a = app();
    neo(a);
    const res = apply(a, `editorNeoPut(__m, 1, "B4")`);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(mapOf(a)[1], "r71");
    assert.deepStrictEqual(names(a, "rim").sort(), ["A3", "A4", "B4", "D4", "E4", "F4", "G4"].sort());
  });

  test("U2e-6: seat and angle edits on Neotone keep the engine's PROFILE_CONFLICT copy; Reset is disabled; no pin is made", () => {
    const a = app();
    neo(a);
    const res = plain(a.get(`editorSetAngle(__m, "bottom", 0, 60, true)`));
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, "PROFILE_CONFLICT");
    assert.match(a.get(`reasonText(${JSON.stringify(res)})`), /Neotone sets its own placement/);
    assert.strictEqual(plain(a.get("editorResetLabel(__m, null, null)")).enabled, false);
    assert.deepStrictEqual(plain(a.get("__m.pins")), []);
  });

  test("U2e-7: the drop plan on Neotone routes tray, move and remove through the slot primitives", () => {
    const a = app();
    neo(a);
    const plan = (src, target) => a.get(`(() => { const p = editorDropPlan(__m, ${JSON.stringify(src)}, ${JSON.stringify(target)}); const r = p.step ? p.step(__m) : null; return { has: !!p.step, trade: p.trade || null, snap: !!p.snap, refuse: p.refuse || null, ok: r && r.ok, landed: r && r.notice && r.notice.landed }; })()`);
    const put = plain(plan({ from: "tray", name: "B4" }, { kind: "spot", ring: "rim", slot: 7 }));
    assert.strictEqual(put.ok, true);
    assert.strictEqual(put.landed, 7);
    const move = plain(plan({ from: "pan", ref: { ring: "rim", i: 0 } }, { kind: "spot", ring: "rim", slot: 8 }));
    assert.strictEqual(move.landed, 8);
    const refuse = plain(plan({ from: "pan", ref: { ring: "rim", i: 0 } }, { kind: "spot", ring: "bottom", slot: 12 }));
    assert.strictEqual(refuse.has, false);
    assert.match(refuse.refuse, /own row/);
    const gone = plain(plan({ from: "pan", ref: { ring: "bottom", i: 0 } }, { kind: "outside" }));
    assert.strictEqual(gone.ok, true);
  });

  test("U2e-11 (D3): on Neotone a tap-swap of two main notes and a tap-move to an empty main field take the drag's path", () => {
    const a = app();
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4");
    a.run(`editorSetPanType("neotone"); true`);
    const at = (slot) => a.get(`(() => { const m = editorSession.history.present; const r = editorNeoRef(m, ${slot}); return r ? editorNameAt(m, r) : null; })()`);
    const rimIndex = (name) => a.get(`editorNames(editorSession.history.present, "rim").indexOf(${JSON.stringify(name)})`);
    const tap = (sel, hit) => a.run(`editorSession.sel = ${JSON.stringify(sel)}; editorSelectTap(${JSON.stringify(hit)}, editorSession.history.present); true`);
    const past = () => a.get(`editorSession.history.past.length`);
    const slotA3 = [...Array(9).keys()].find((k) => at(k) === "A3");
    const slotBb3 = [...Array(9).keys()].find((k) => at(k) === "Bb3");
    const start = past();
    tap({ ring: "rim", i: rimIndex("A3") }, { kind: "note", ring: "rim", i: rimIndex("Bb3") });
    assert.strictEqual(a.get(`editorSession.error`), "", "the swap is not refused");
    assert.deepStrictEqual([at(slotA3), at(slotBb3)], ["Bb3", "A3"], "the two notes traded fields");
    assert.strictEqual(past(), start + 1, "one Undo step");
    const empty = [...Array(9).keys()].find((k) => at(k) === null);
    assert.notStrictEqual(empty, undefined);
    tap({ ring: "rim", i: rimIndex("A3") }, { kind: "spot", ring: "rim", slot: empty });
    assert.strictEqual(a.get(`editorSession.error`), "");
    assert.strictEqual(at(empty), "A3", "A3 moved to the empty field");
    assert.strictEqual(past(), start + 2, "one Undo step");
  });

  test("U2e-8: the hit test on Neotone names the field under the pointer through snapTarget", () => {
    const a = app();
    neo(a);
    a.run(`globalThis.__v = editorSolve(__m).value; true`);
    const hit = (slot) => plain(a.get(`(() => { const ref = editorNeoRef(__m, ${slot}); const pt = neoSlotPoint(${slot}, ref ? __v.geom.place[ringIds(__v.fields, ref.ring)[ref.i]] : null); return editorHitAt(__v, [pt.x / 100, -pt.y / 100], true, __m); })()`));
    assert.deepStrictEqual(hit(0), { kind: "note", ring: "rim", i: 0 });
    assert.deepStrictEqual(hit(9), { kind: "note", ring: "bottom", i: 0 });
    assert.deepStrictEqual(hit(7), { kind: "spot", ring: "rim", slot: 7 }, "an empty main field");
    assert.deepStrictEqual(hit(12), { kind: "spot", ring: "bottom", slot: 12 }, "an empty mutant field");
    assert.deepStrictEqual(plain(a.get(`editorHitAt(__v, [0, 0.0], true, __m)`)), { kind: "ding" });
    assert.deepStrictEqual(plain(a.get(`editorHitAt(__v, [3, 3], true, __m)`)), { kind: "off" });
  });

  test("U2e-9 (parity 2): Neotone insert, remove, move, swap and replace land on the same record and link as the same Neotone through today's tabs", () => {
    const a = app();
    neo(a);
    const via = (text, map) => plain(a.get(`(() => { const e = editorExport(editorLoad(${JSON.stringify(text)}, { profile: { id: "paired", rev: 2, map: ${JSON.stringify(map)} } }).value); return { code: e.code, link: e.link, record: e.record }; })()`));
    const model = (call) => plain(a.get(`(() => { const m0 = __m; const r = ${call}; if (!r.ok) return { refused: r.code }; const e = editorExport(r.value); return { code: e.code, link: e.link, record: e.record }; })()`));
    const base = ["r57", "r60", "r62", "r64", "r65", "r67", "r69", null, null, "b45", "b48", null, null, null, null, null, null, null];
    const edit = (f) => { const m = base.slice(); f(m); return m; };
    const cases = [
      ["insert rim", `editorAdd(m0, "rim", "B4")`, "[A2] [C3] (D3) A3 C4 D4 E4 F4 G4 A4 B4", edit((m) => { m[7] = "r71"; })],
      ["insert bottom", `editorAdd(m0, "bottom", "D3")`, "[A2] [C3] [D3] (D3) A3 C4 D4 E4 F4 G4 A4", edit((m) => { m[11] = "b50"; })],
      ["remove bottom", `editorRemove(m0, "bottom", 0)`, "[C3] (D3) A3 C4 D4 E4 F4 G4 A4", edit((m) => { m[9] = null; })],
      ["move", `editorNeoMove(m0, 0, 8)`, NEO, edit((m) => { m[8] = "r57"; m[0] = null; })],
      ["swap", `editorNeoMove(m0, 1, 2)`, NEO, edit((m) => { m[1] = "r62"; m[2] = "r60"; })],
      ["replace", `editorNeoPut(m0, 1, "B4")`, "[A2] [C3] (D3) A3 B4 D4 E4 F4 G4 A4", edit((m) => { m[1] = "r71"; })],
    ];
    for (const [label, call, text, map] of cases) {
      const got = model(call);
      assert.strictEqual(got.refused, undefined, label + " is accepted");
      assert.deepStrictEqual(got, via(text, map), label + ": same record and share link as the tabs");
    }
  });

  test("U2e-10: v7 Neotone share links decode in the panel and re-export identically", () => {
    const a = app();
    for (const text of [NEO, "[A2] (D3) A3 C4 D4 E4 F4", "[A2] [B2] [C3] (D3) A3 C4 D4 E4 F4 G4 A4 B4 C5"]) {
      neo(a, text);
      const out = plain(a.get(`(() => { const e = editorExport(__m); const back = editorLoadShare(e.code); const f = editorExport(back.value); return { v: e.code.charAt(0), same: f.code === e.code && JSON.stringify(f.link) === JSON.stringify(e.link) && JSON.stringify(f.record) === JSON.stringify(e.record), ok: back.ok }; })()`));
      assert.strictEqual(out.ok, true, text);
      assert.strictEqual(out.v, "7", text + " is a v7 link");
      assert.strictEqual(out.same, true, text + " re-exports identically");
    }
  });
});

// ---- U2e-2: palette chip, mirror and anchor in the panel (D20, MIRROR kept) ----
describe("U2e-2 palette, mirror and anchor", () => {
  const WITH_BOTTOM = "[A2] [B2] [C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4";
  const CYCLOPS = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
  const load = (a, text, options = "undefined") => a.run(`globalThis.__m = editorLoad(${JSON.stringify(text)}, ${options}).value; true`);
  const apply = (a, call) => { const res = plain(a.get(call)); if (res.ok) a.run(`globalThis.__m = ${call}.value; true`); return res; };
  const solvedAngles = (a, ring, extra = "") => plain(a.get(`(() => { const s = editorSolve(__m); ${extra} return ringIds(s.value.fields, ${JSON.stringify(ring)}).map((id) => s.value.fields[id][4]); })()`));
  const legacyCode = (a, text, opts) => a.get(`(() => { const b = buildGenerated(${JSON.stringify(text)}, ${JSON.stringify(opts)}); return shareCode(seedOf(b.value)).value; })()`);

  test("U2e2-1 (parity 8): all ten palette indices land on the code today's tabs build, and palette 0 writes no option", () => {
    const a = app();
    for (let p = 0; p <= 9; p += 1) {
      load(a, WITH_BOTTOM);
      assert.strictEqual(apply(a, `editorSetPalette(__m, ${p})`).ok, true, "palette " + p);
      const code = a.get("editorExport(__m).code");
      assert.strictEqual(code, legacyCode(a, WITH_BOTTOM, { palette: p }), "palette " + p + " same code as the tabs");
      assert.strictEqual(code.includes("palette-"), p !== 0, "palette " + p + (p === 0 ? " writes no palette option" : " writes one"));
    }
    load(a, WITH_BOTTOM);
    apply(a, "editorSetPalette(__m, 9)");
    assert.match(a.get("editorExport(__m).code"), /\/palette-10\//);
    apply(a, "editorSetPalette(__m, 0)");
    assert.strictEqual(a.get("editorExport(__m).code.includes('palette-')"), false, "back to 0 drops the option");
    assert.strictEqual(plain(a.get("editorSetPalette(__m, 10)")).ok, false);
  });

  test("U2e2-2: a palette pick is one Undo step, picking the current palette adds none, and Undo restores the colours", () => {
    const a = app();
    load(a, WITH_BOTTOM);
    a.run("globalThis.__h = editorHistoryNew(__m); true");
    assert.strictEqual(a.get("editorApply(__h, (m) => editorSetPalette(m, 4)).history.past.length"), 1);
    assert.strictEqual(a.get("editorApply(__h, (m) => editorSetPalette(m, 0)).history.past.length"), 0, "palette 0 is already current");
    assert.strictEqual(a.get("editorUndo(editorApply(__h, (m) => editorSetPalette(m, 4)).history).present.options.palette"), 0);
  });

  test("U2e2-7: the anchor picks note 1 centred or notes 1 and 2 split, on the code today's tabs build, one Undo step each", () => {
    const a = app();
    load(a, WITH_BOTTOM);
    const one = solvedAngles(a, "rim");
    assert.strictEqual(apply(a, `editorSetAnchor(__m, "between")`).ok, true);
    const between = solvedAngles(a, "rim");
    assert.notDeepStrictEqual(between, one);
    assert.strictEqual(a.get("editorExport(__m).code"), legacyCode(a, WITH_BOTTOM, { anchor: "between" }));
    a.run("globalThis.__h = editorHistoryNew(__m); true");
    assert.strictEqual(a.get(`editorApply(__h, (m) => editorSetAnchor(m, "between")).history.past.length`), 0, "already split");
    assert.strictEqual(a.get(`editorApply(__h, (m) => editorSetAnchor(m, "one")).history.past.length`), 1);
    assert.strictEqual(plain(a.get(`editorSetAnchor(__m, "left")`)).ok, false, "only the two named anchors");
    load(a, WITH_BOTTOM);
    a.run("globalThis.__h = editorHistoryNew(__m); true");
    assert.strictEqual(a.get(`editorApply(__h, (m) => editorSetAnchor(m, "one")).history.past.length`), 0, "centred is already the default");
    assert.strictEqual(apply(a, `editorSetAnchor(__m, "one")`).ok, true);
    assert.deepStrictEqual(solvedAngles(a, "rim"), one);
  });

  test("U2e2-8: toggling the anchor there and back is not an edit", () => {
    const a = app();
    load(a, WITH_BOTTOM);
    a.run(`globalThis.__base = __m; true`);
    const call = `editorSetAnchor(editorSetAnchor(__m, "between").value, "one")`;
    assert.strictEqual(a.get(`editorIsDirty(__base, ${call}.value)`), false, call);
    assert.strictEqual(a.get(`editorIsDirty(__base, editorSetAnchor(__m, "between").value)`), true);
  });

  test("TRI59d A2: a Neotone model takes the anchor like Standard, one is the absent default, and the pan type carries it", () => {
    const a = app();
    load(a, WITH_BOTTOM);
    a.run(`globalThis.__m = editorPanType(__m, "neotone").value; true`);
    assert.strictEqual(a.get(`__m.options.anchor`), undefined);
    const neo = `editorSetAnchor(__m, "between")`;
    assert.strictEqual(plain(a.get(neo)).ok, true);
    assert.strictEqual(a.get(`${neo}.value === __m`), false, "between changes a Neotone model");
    assert.strictEqual(a.get(`${neo}.value.options.anchor`), "between");
    a.run(`globalThis.__t = editorSetAnchor(__m, "between").value; true`);
    assert.strictEqual(a.get(`"anchor" in editorSetAnchor(__t, "one").value.options`), false, "one deletes the option on a profile");
    assert.strictEqual(a.get(`editorSetAnchor(__t, "between").value === __t`), true, "a repeat changes nothing");
    assert.strictEqual(a.get(`editorSetAnchor(__m, "one").value === __m`), true, "one on a default model changes nothing");
    assert.strictEqual(a.get(`editorPanType(__t, "standard").value.options.anchor`), "between", "Neotone to Standard carries between");
    a.run(`globalThis.__s = editorSetAnchor(editorPanType(__t, "standard").value, "between").value; true`);
    assert.strictEqual(a.get(`editorPanType(editorLoad(${JSON.stringify(WITH_BOTTOM)}, { anchor: "between" }).value, "neotone").value.options.anchor`), "between", "Standard to Neotone carries between");
    assert.strictEqual(a.get(`"anchor" in editorPanType(editorLoad(${JSON.stringify(WITH_BOTTOM)}, { anchor: "one" }).value, "neotone").value.options`), false, "an explicit one is dropped on a profile");
  });

  test("U2e2-8b (FPD): an anchor toggle the solver cannot hold is refused with the plain reason, changes nothing and adds no Undo step", () => {
    const a = app();
    load(a, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5 E5");
    a.run(`globalThis.__m = editorSetAngle(__m, "inner", 2, 120, true).value; globalThis.__h = editorHistoryNew(__m); true`);
    const res = plain(a.get(`editorSetAnchor(__m, "between")`));
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, "TOGGLE_REFUSED");
    assert.match(res.reason, /too close/);
    assert.strictEqual(res.reason, a.get(`t("sheet.toggle_refused")`));
    assert.strictEqual(plain(a.get(`editorSolve(editorSetAnchor(editorClone(__m), "one").value)`)).ok, true, "the model itself still solves");
    assert.strictEqual(a.get(`editorApply(__h, (m) => editorSetAnchor(m, "between")).history.past.length`), 0, "a refused toggle is not an Undo step");
    assert.strictEqual(a.get(`(__m.options.anchor || "one")`), "one", "the model keeps its anchor");
  });

  const RIM_ONLY = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4";

  test("U2e2-10: a saved rim-only mirror-top scale is not dirty and keeps its link", () => {
    const a = app();
    load(a, RIM_ONLY, `{ mirror: true, mirrorBottom: false }`);
    a.run(`globalThis.__base = __m; true`);
    const code = a.get("editorExport(__m).code");
    assert.strictEqual(code, legacyCode(a, RIM_ONLY, { mirror: true, mirrorBottom: false }));
    assert.strictEqual(a.get("editorIsDirty(__base, __m)"), false);
    assert.strictEqual(a.get("editorExport(__m).code"), code);
  });

  test("U2e2-11: a bottom note added to a mirror-top scale keeps the bottom unmirrored, as the tabs do", () => {
    const a = app();
    load(a, RIM_ONLY, `{ mirror: true, mirrorBottom: false }`);
    a.run(`globalThis.__m = editorLoad(${JSON.stringify(WITH_BOTTOM)}, __m.options).value; true`);
    assert.strictEqual(a.get("editorExport(__m).code"), legacyCode(a, WITH_BOTTOM, { mirror: true, mirrorBottom: false }));
  });

  test("PLa-1: a mirrored scale stays editable by swap, remove and save, with the mirror flags unchanged", () => {
    const a = app();
    load(a, WITH_BOTTOM, `{ mirror: true, mirrorBottom: true }`);
    const flags = () => plain(a.get("({ m: __m.options.mirror, b: __m.options.mirrorBottom })"));
    assert.deepStrictEqual(flags(), { m: true, b: true });
    assert.strictEqual(apply(a, `editorSwapSeats(__m, "rim", 0, 1)`).ok, true);
    assert.strictEqual(apply(a, `editorRemove(__m, "bottom", 0)`).ok, true);
    assert.deepStrictEqual(flags(), { m: true, b: true });
    assert.strictEqual(a.get("editorExport(__m).solve.ok"), true);
    const rec = plain(a.get("editorExport(__m).record.o"));
    assert.deepStrictEqual([rec.mirror, rec.mirrorBottom], [true, true]);
  });
});

describe("U2e3 ding zone and Replace ding", () => {
  const plan = (a, expr) => plain(a.get(`(() => { const p = ${expr}; return { step: !!p.step, say: p.say, trade: p.trade, refuse: p.refuse, info: p.info }; })()`));

  test("U2e3-1: hovering the ding names the ding zone alone; a small move off it names the cyclops, and back", () => {
    const a = app();
    withModel(a, SCALE);
    const zone = (x, y) => a.get(`(() => { const s = editorSolve(__m).value; return editorHoverZone(s, [${x}, ${y}], __m); })()`);
    const g = plain(a.get(`(() => { const g = editorSolve(__m).value.geom; return { dy: g.ding_dy, r: g.r_ding }; })()`));
    assert.strictEqual(zone(0, -g.dy), "ding");
    assert.strictEqual(zone(g.r * 0.9, -g.dy), "ding");
    assert.strictEqual(zone(g.r * 1.3, -g.dy), "inner", "a small move leaves the ding for the cyclops");
    assert.strictEqual(zone(0, -g.dy), "ding", "and back");
    assert.strictEqual(zone(0, 0.38), "inner");
  });

  test("U2e3-2: the ding zone shape is the drawn ding circle, and the cyclops zone carries it as a hole", () => {
    const a = app();
    withModel(a, SCALE);
    const g = plain(a.get(`(() => { const g = editorSolve(__m).value.geom; return { dy: g.ding_dy, r: g.r_ding }; })()`));
    assert.deepStrictEqual(plain(a.get(`editorDingZone(editorSolve(__m).value.geom)`)), { cx: 0, cy: g.dy * 100, r: g.r * 100 });
    const d = a.get(`editorZonePath(editorSolve(__m).value.geom, "inner")`);
    assert.ok(d.includes(`M${-(g.r * 100)} ${g.dy * 100}`), "the ding circle is a subpath of the cyclops zone: " + d);
    assert.strictEqual(a.get(`editorZonePath(editorSolve(__m).value.geom, "rim").split("Z").length`), 3, "the rim ring has no hole");
  });

  test("U2e3-3: the ding is reached without a button: a held note dropped on it replaces it, a selected note swaps with it", () => {
    const a = app();
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", `editorSession.held = { k: 7 }; editorSession.history.present.view = { ...(editorSession.history.present.view || {}), oct: 3 };`);
    assert.strictEqual(a.get(`editorHeldName()`), "G3");
    a.run(`editorPlaceHeld({ kind: "ding" }, editorSession.history.present);`);
    assert.strictEqual(a.get(`editorDingOf(editorSession.history.present)`), "G3");
    assert.strictEqual(a.get(`editorSession.say`), "D3 removed. G3 is the ding.");
    assert.strictEqual(a.get(`editorSession.held`), null);
    openSession(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", `editorSession.sel = { ring: "bottom", i: 0 };`);
    a.run(`editorSelectTap({ kind: "ding" }, editorSession.history.present);`);
    assert.strictEqual(a.get(`editorNameAt(editorSession.history.present, { ring: "bottom", i: 0 })`), "D3");
    assert.strictEqual(a.get(`editorSession.sel`), null);
  });
});

describe("U2g keyboard and accessibility", () => {
  const FULL = "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";

  test("U2g-1: a nudge is 5 degrees, Left counter-clockwise (+) and Right clockwise (-), through the pin path", () => {
    const a = app();
    assert.strictEqual(a.get("EDITOR_NUDGE"), 5);
    assert.strictEqual(a.get("editorNudgeTarget(180, 1)"), 185);
    assert.strictEqual(a.get("editorNudgeTarget(180, -1)"), 175);
    withModel(a, FULL);
    a.run(`globalThis.__r = editorSetAngle(__m, "bottom", 0, editorNudgeTarget(editorAnglesOf(editorSolve(__m), "bottom")[0], 1), true); true`);
    assert.strictEqual(a.get("__r.ok"), true);
    assert.deepStrictEqual(plain(a.get("__r.value.pins")), [{ ring: "bottom", i: 0 }]);
    const was = a.get(`editorAnglesOf(editorSolve(__m), "bottom")[0]`);
    assert.strictEqual(a.get(`editorAnglesOf(editorSolve(__r.value), "bottom")[0]`), (was + 5) % 360);
  });

  test("U2g-2: the focus order is the ding, the rim by seat, the cyclops area then its notes, the bottom ring then its notes", () => {
    const a = app();
    withModel(a, FULL);
    assert.deepStrictEqual(plain(a.get("editorFocusKeys(__m)")), [
      "ding:0", "rim:0", "rim:1", "rim:2", "rim:3", "rim:4", "rim:5", "rim:6", "rim:7",
      "zone:inner", "inner:0", "inner:1", "zone:bottom", "bottom:0", "bottom:1"]);
  });

  test("U2g-3: Neotone has no area stops, only its notes", () => {
    const a = app();
    a.run(`globalThis.__m = editorPanType(editorLoad("[A2] [C3] (D3) A3 C4 D4 E4 F4 G4 A4").value, "neotone").value; true`);
    const keys = plain(a.get("editorFocusKeys(__m)"));
    assert.ok(keys.length > 0 && keys.every((k) => !k.startsWith("zone:")), keys.join());
  });

  test("U2g-4: arrows step through the order and wrap at both ends", () => {
    const a = app();
    assert.strictEqual(a.get(`editorStepFocus(["a", "b", "c"], "a", 1)`), "b");
    assert.strictEqual(a.get(`editorStepFocus(["a", "b", "c"], "c", 1)`), "a");
    assert.strictEqual(a.get(`editorStepFocus(["a", "b", "c"], "a", -1)`), "c");
    assert.strictEqual(a.get(`editorStepFocus(["a", "b", "c"], "gone", 1)`), "a");
  });

  test("U2g-5: Cmd or Ctrl+Z is Undo, with Shift it is Redo, and nothing else is", () => {
    const a = app();
    const k = (e) => a.get(`editorUndoKey(${JSON.stringify(e)})`);
    assert.strictEqual(k({ key: "z", ctrlKey: true }), "undo");
    assert.strictEqual(k({ key: "z", metaKey: true }), "undo");
    assert.strictEqual(k({ key: "Z", ctrlKey: true, shiftKey: true }), "redo");
    assert.strictEqual(k({ key: "z", metaKey: true, shiftKey: true }), "redo");
    assert.strictEqual(k({ key: "z" }), null);
    assert.strictEqual(k({ key: "y", ctrlKey: true }), null);
    assert.strictEqual(k({ key: "z", ctrlKey: true, altKey: true }), null);
  });

  test("U2g-6: a focus key maps to the same hit a tap makes", () => {
    const a = app();
    assert.deepStrictEqual(plain(a.get(`editorKeyHit("ding:0")`)), { kind: "ding" });
    assert.deepStrictEqual(plain(a.get(`editorKeyHit("rim:3")`)), { kind: "note", ring: "rim", i: 3 });
    assert.deepStrictEqual(plain(a.get(`editorKeyHit("zone:bottom")`)), { kind: "spot", ring: "bottom" });
  });

  test("U2g-7: an area is named with its count, a nudge says the angle it landed on", () => {
    const a = app();
    withModel(a, FULL);
    assert.strictEqual(a.get(`editorAreaLabel(__m, "inner")`), "Cyclops area, 2 of 6");
    assert.strictEqual(a.get(`editorAreaLabel(__m, "bottom")`), "Bottom area, 2 of 12");
    assert.strictEqual(a.get(`t("editor.say.nudged", { name: "A2", angle: 235 })`), "A2 at 235 degrees.");
  });
});

describe("U2h: the keyboard shortcut leaves a live drag alone", () => {
  test("U2h-1: Undo and Redo keys act only when no edit, dialog or live drag holds the panel", () => {
    const a = app();
    const ok = (s, drag) => a.get(`editorUndoAllowed(${JSON.stringify(s)}, ${JSON.stringify(drag)})`);
    assert.strictEqual(ok({ editing: false, dialog: false }, null), true);
    assert.strictEqual(ok({ editing: false, dialog: false }, { live: false }), true);
    assert.strictEqual(ok({ editing: false, dialog: false }, { live: true }), false);
    assert.strictEqual(ok({ editing: true, dialog: false }, null), false);
    assert.strictEqual(ok({ editing: false, dialog: true }, null), false);
    assert.strictEqual(ok(null, null), false);
  });
});

describe("drag ux: the magnify factor and the placed-note flash", () => {
  const mag = (a, rect, freed, vw) => a.get(`editorMagnify(${JSON.stringify(rect)}, ${freed}, { width: ${vw} })`);
  test("drag ux unit 1: the magnify factor grows into the freed space, capped at 1.35, the viewport width, and never below 1", () => {
    const a = app();
    assert.strictEqual(mag(a, { width: 300, height: 300 }, 60, 390), 1.2);
    assert.strictEqual(mag(a, { width: 300, height: 300 }, 400, 1000), 1.35);
    assert.strictEqual(mag(a, { width: 300, height: 300 }, 400, 360), 1.2);
    assert.strictEqual(mag(a, { width: 300, height: 300 }, 0, 390), 1);
    assert.strictEqual(mag(a, { width: 300, height: 300 }, -20, 390), 1);
    assert.strictEqual(mag(a, { width: 400, height: 300 }, 100, 390), 1);
    assert.strictEqual(mag(a, { width: 0, height: 0 }, 100, 390), 1);
  });

  const flash = (a, before, after) => plain(a.get(`editorFlashOf(editorLoad(${JSON.stringify(before)}).value, editorLoad(${JSON.stringify(after)}).value)`));
  test("drag ux unit 2: a note added to the rim flashes its rim seat; a replaced ding flashes the ding", () => {
    const a = app();
    assert.deepStrictEqual(flash(a, "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 B4 | C5 D5"), [{ ring: "rim", i: 8 }]);
    assert.deepStrictEqual(flash(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", "[A2] (G3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5"), [{ ring: "ding", i: 0 }]);
  });
  test("drag ux unit 3: a swap flashes both ends, a cross-ring trade flashes the note in each ring, no change flashes nothing", () => {
    const a = app();
    const rim = "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5";
    const swapped = (ring) => plain(a.get(`(() => { const m = editorLoad(${JSON.stringify(rim)}).value; return editorFlashOf(m, editorSwapSeats(m, ${JSON.stringify(ring)}, 0, 1).value); })()`));
    assert.deepStrictEqual(swapped("rim").map((f) => f.ring + f.i), ["rim0", "rim1"]);
    assert.deepStrictEqual(swapped("inner").map((f) => f.ring + f.i), ["inner0", "inner1"]);
    assert.deepStrictEqual(plain(a.get(`(() => { const m = editorLoad(${JSON.stringify(rim)}).value; return editorFlashOf(m, editorSwapNames(m, { ring: "rim", i: 0 }, { ring: "inner", i: 0 }).value); })()`)).map((f) => f.ring + f.i), ["rim7", "inner0"]);
    assert.deepStrictEqual(flash(a, rim, rim), []);
  });
  test("drag ux unit 4: a pinned note moved along its arc flashes at its new place; a Neotone model flashes nothing", () => {
    const a = app();
    a.run(`globalThis.__a = editorLoad("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", { angles: { inner: [null, null] } }).value;
      globalThis.__b = editorLoad("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5", { angles: { inner: [null, 120] } }).value; true`);
    assert.deepStrictEqual(plain(a.get(`editorFlashOf(__a, __b)`)), [{ ring: "inner", i: 1 }]);
    assert.deepStrictEqual(plain(a.get(`editorFlashOf({ fields: {}, options: { profile: {} }, pins: [] }, __b)`)), []);
  });
});

// Empty-state staging (TRI-59, plan 2026-11-13-editor-empty-state.md, lane G1): an empty pan
// holds its notes on the model's in-memory `stage` until a ding and a fifth make a scale.
describe("empty-state staging", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const CORPUS = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "engine_corpus_v1.json"), "utf8"));
  const NEO_MAP = (entries) => { const map = new Array(18).fill(null); for (const [k, v] of Object.entries(entries)) map[k] = v; return map; };
  const js = (v) => JSON.stringify(v);
  const put = (a, expr) => { a.run(`globalThis.__r = ${expr}; true`); return plain(a.get("__r")); };
  const stagedStd = (a) => a.run(`globalThis.__m = editorEmptyModel(); true`);
  const names = (a, expr, ring) => plain(a.get(`editorNames(${expr}, ${js(ring)})`));

  test("empty stage: a ding then a fifth on the rim commit in one history step, and undo returns to the staged model", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__h = editorHistoryNew(__m);
      for (const step of [(m) => editorPlace(m, "rim", "A3"), (m) => editorReplaceDing(m, "D3")]) { const r = editorApply(__h, step); __h = r.history; }
      true`);
    assert.strictEqual(a.get("__h.past.length"), 2);
    assert.strictEqual(a.get("editorIsEmpty(__h.present)"), false);
    assert.strictEqual(a.get("editorLineText(__h.present)"), "(D3) A3");
    assert.strictEqual(a.get(`"stage" in __h.present`), false);
    assert.strictEqual(a.get("editorIsEmpty(editorUndo(__h).present)"), true);
    assert.deepStrictEqual(names(a, "editorUndo(__h).present", "rim"), ["A3"]);
  });

  test("empty stage: the rim with no ding stays staged, a note that is no fifth stays staged, and so do inner and bottom before the ding", () => {
    const a = app();
    stagedStd(a);
    const rim = put(a, `editorPlace(__m, "rim", "A3")`);
    assert.strictEqual(rim.ok, true);
    assert.deepStrictEqual(rim.value.fields, {});
    assert.deepStrictEqual(rim.value.stage.rim, ["A3"]);
    const noFifth = put(a, `editorReplaceDing(editorPlace(__m, "rim", "B3").value, "D3")`);
    assert.strictEqual(noFifth.ok, true);
    assert.deepStrictEqual(noFifth.value.fields, {});
    assert.strictEqual(noFifth.value.stage.ding, "D3");
    const fifth = put(a, `editorPlace(editorReplaceDing(editorPlace(__m, "rim", "B3").value, "D3").value, "rim", "A3")`);
    assert.strictEqual(Object.keys(fifth.value.fields).length, 3);
    const inner = put(a, `editorPlace(editorReplaceDing(__m, "D3").value, "inner", "E4")`);
    assert.deepStrictEqual([inner.value.fields, inner.value.stage.inner], [{}, ["E4"]]);
    const bottom = put(a, `editorPlace(editorReplaceDing(__m, "D3").value, "bottom", "A2")`);
    assert.deepStrictEqual([bottom.value.fields, bottom.value.stage.bottom], [{}, ["A2"]]);
  });

  test("empty stage: notes placed before the ding are kept and all land when the ding arrives", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__s = editorPlace(editorPlace(editorPlace(__m, "rim", "A3").value, "inner", "E4").value, "bottom", "A2").value;
      globalThis.__c = editorReplaceDing(__s, "D3"); true`);
    assert.strictEqual(a.get("__c.ok"), true);
    assert.strictEqual(a.get("editorLineText(__c.value)"), "[A2] (D3) A3 | E4");
  });

  test("empty stage: an engine refusal is returned and the staged model it came from is unchanged", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__s = editorPlace(__m, "rim", "A3").value; globalThis.__before = JSON.stringify(__s); true`);
    const same = put(a, `editorCheckPitchEdit(__s, editorReplaceDing(__s, "A3"))`);
    assert.strictEqual(same.ok, false);
    assert.strictEqual(same.code, "PITCH_REPEATED");
    const bad = put(a, `editorPlace(__s, "rim", "H9")`);
    assert.deepStrictEqual([bad.ok, bad.code], [false, "BAD_NOTE"]);
    const dupe = put(a, `editorPlace(__s, "rim", "A3")`);
    assert.strictEqual(dupe.ok, false);
    assert.strictEqual(a.get("JSON.stringify(__s) === __before"), true);
  });

  test("empty stage: Neotone stages main notes densely, a mutant waits for its main field, and the commit equals the engine's own build", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__n = editorWithStage({ ...__m, options: { profile: { id: "paired", rev: 2 } } }, editorBlankStage("neotone")); true`);
    const dense = put(a, `editorNeoPut(__n, 3, "A3")`);
    assert.deepStrictEqual(dense.value.stage.main, ["A3"]);
    assert.strictEqual(dense.value.options.profile.map[0], "r57");
    const refused = put(a, `editorNeoPut(__n, 9, "A2")`);
    assert.deepStrictEqual([refused.ok, refused.code], [false, "FIELD_EMPTY"]);
    a.run(`globalThis.__s = editorNeoPut(editorNeoPut(__n, 0, "A3").value, 9, "A2").value; true`);
    assert.deepStrictEqual(plain(a.get("__s.stage")), { kind: "neotone", main: ["A3"], mutant: ["A2"] });
    const done = put(a, `editorReplaceDing(__s, "D3")`);
    assert.strictEqual(done.ok, true);
    const want = put(a, `editorLoad("[A2] (D3) A3", { profile: { id: "paired", rev: 2, map: ${js(NEO_MAP({ 0: "r57", 9: "b45" }))} } })`);
    assert.deepStrictEqual(done.value.fields, want.value.fields);
    assert.deepStrictEqual(done.value.options.profile, want.value.options.profile);
    assert.strictEqual("stage" in done.value, false);
  });

  test("empty stage: Neotone staging with mutants first keeps main fields dense after a removal", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__n = editorWithStage({ ...__m, options: { profile: { id: "paired", rev: 2 } } }, editorBlankStage("neotone"));
      globalThis.__s = editorNeoPut(editorNeoPut(editorNeoPut(editorNeoPut(__n, 0, "A3").value, 1, "B3").value, 9, "A2").value, 10, "B2").value; true`);
    assert.deepStrictEqual(plain(a.get("__s.stage")), { kind: "neotone", main: ["A3", "B3"], mutant: ["A2", "B2"] });
    assert.deepStrictEqual(plain(a.get(`editorRemove(__s, "rim", 0).value.stage`)), { kind: "neotone", main: ["B3"], mutant: ["B2"] });
    assert.deepStrictEqual(plain(a.get(`editorRemove(__s, "bottom", 0).value.stage`)), { kind: "neotone", main: ["A3", "B3"], mutant: [null, "B2"] });
  });

  test("empty stage: editorStageOf is a blank stage of the model's kind when none is stored", () => {
    const a = app();
    stagedStd(a);
    assert.deepStrictEqual(plain(a.get("editorStageOf(__m)")), { kind: "standard", rim: [], inner: [], bottom: [] });
    assert.deepStrictEqual(plain(a.get(`editorStageOf(editorPanType(__m, "neotone").value)`)), { kind: "neotone", main: [], mutant: [] });
    assert.deepStrictEqual(plain(a.get(`editorStageOf({ ...__m, stage: { kind: "neotone", main: ["A3"], mutant: [] } })`)), { kind: "standard", rim: [], inner: [], bottom: [] });
  });

  test("empty stage: options and the view are carried across the commit", () => {
    const a = app();
    a.run(`globalThis.__m = { ...editorEmptyModel(), options: { palette: 3 }, view: { zoom: 2 } };
      globalThis.__c = editorReplaceDing(editorPlace(__m, "rim", "A3").value, "D3"); true`);
    assert.strictEqual(a.get("__c.value.options.palette"), 3);
    assert.deepStrictEqual(plain(a.get("__c.value.view")), { zoom: 2 });
  });

  test("empty stage: the stage never reaches the export, and a staged model cannot be saved", () => {
    const a = app();
    let n = 0;
    for (const row of CORPUS.corpus.synthetic) {
      if (!row.parse || !row.parse.ok || n >= 20) continue;
      n += 1;
      const same = a.get(`(() => {
        const m = editorLoad(HPE.core.formatSeed(${js(row.parse.fields)}));
        if (!m.ok) return true;
        const staged = { ...m.value, stage: { kind: "standard", rim: ["A3"], inner: [], bottom: [] } };
        return JSON.stringify(editorExport(m.value)) === JSON.stringify(editorExport(staged));
      })()`);
      assert.strictEqual(same, true, row.name);
    }
    assert.ok(n >= 10);
    stagedStd(a);
    assert.strictEqual(a.get(`editorCanSave(editorReplaceDing(editorPlace(__m, "rim", "B3").value, "D3").value)`), false);
    assert.strictEqual(a.get(`editorCanSave(editorPanType(__m, "neotone").value)`), false);
  });

  test("empty stage: placed notes are dirty and a pan type change on an empty model stays clean", () => {
    const a = app();
    stagedStd(a);
    assert.strictEqual(a.get(`editorIsDirty(__m, editorPlace(__m, "rim", "A3").value)`), true);
    assert.strictEqual(a.get(`editorIsDirty(__m, editorPanType(__m, "neotone").value)`), false);
    const partial = a.get(`(() => {
      let m = editorPlace(__m, "bottom", "G#3").value;
      m = editorPlace(m, "rim", "C4").value;
      m = editorPlace(m, "rim", "G3").value;
      return editorLineText(editorReplaceDing(m, "D3").value);
    })()`);
    assert.strictEqual(partial, "(D3) G3 [G#3] C4");

    assert.strictEqual(a.get(`editorIsDirty(__m, editorPlace(editorReplaceDing(__m, "D3").value, "rim", "A3").value)`), true);
  });

  const stagedBoth = (a) => a.run(`globalThis.__s = [(m) => editorReplaceDing(m, "D3"), (m) => editorPlace(m, "rim", "E4"), (m) => editorPlace(m, "inner", "G4"), (m) => editorPlace(m, "bottom", "A2")].reduce((m, f) => f(m).value, __m);
    globalThis.__n = editorNeoPut(editorNeoPut(editorPanType(editorEmptyModel(), "neotone").value, 0, "A3").value, 9, "A2").value; true`);
  const kindsOf = (st) => ({ kind: st.kind, ding: st.ding, notes: Object.fromEntries(Object.entries(st).filter(([, v]) => Array.isArray(v))) });

  test("empty stage: switching to the current kind keeps the exact Standard draft even when it has Cyclops notes", () => {
    const a = app();
    stagedStd(a);
    stagedBoth(a);
    assert.strictEqual(a.get(`editorPanType(__s, "standard").value === __s`), true);
    const before = a.get("JSON.stringify(__s)");
    const result = put(a, `editorPanType(__s, "neotone")`);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, "FIELDS_FULL");
    assert.strictEqual(a.get("JSON.stringify(__s)"), before);
  });

  test("empty stage: a Neotone stage maps its notes across to Standard and back, with no ding set", () => {
    const a = app();
    stagedStd(a);
    stagedBoth(a);
    a.run(`globalThis.__std = editorPanType(__n, "standard").value; globalThis.__again = editorPanType(__std, "neotone").value; true`);
    assert.deepStrictEqual(kindsOf(plain(a.get("__std.stage"))), { kind: "standard", ding: undefined, notes: { rim: ["A3"], inner: [], bottom: ["A2"] } });
    assert.deepStrictEqual(kindsOf(plain(a.get("__again.stage"))), { kind: "neotone", ding: undefined, notes: { main: ["A3"], mutant: ["A2"] } });
    assert.deepStrictEqual(plain(a.get("__again.options.profile.map")).map((k, i) => (k === null ? null : i)).filter((i) => i !== null), [0, 9]);
  });

  test("empty stage: the current ding goes both ways when the pan type of an empty model switches, and the last ding set wins", () => {
    const a = app();
    stagedStd(a);
    stagedMap(a, ["E4"], ["A2"]);
    a.run(`globalThis.__x = editorReplaceDing(editorPanType(__sm, "neotone").value, "C3").value; globalThis.__y = editorPanType(__x, "standard").value; true`);
    assert.strictEqual(a.get("editorDingOf(__x)"), "C3");
    assert.strictEqual(a.get("editorDingOf(__y)"), "C3");
    assert.deepStrictEqual([names(a, "__y", "rim"), names(a, "__y", "inner"), names(a, "__y", "bottom")], [["E4"], [], ["A2"]]);
    a.run(`globalThis.__p = editorReplaceDing(__m, "D3").value; globalThis.__q = editorReplaceDing(editorPanType(__p, "neotone").value, "F3").value; globalThis.__r = editorPanType(__q, "standard").value; true`);
    assert.strictEqual(a.get("editorDingOf(__r)"), "F3");
    assert.strictEqual(a.get(`editorDingOf(editorPanType(__r, "neotone").value)`), "F3");
  });

  test("empty stage: a kind with nothing remembered switches to a blank stage with the ding, and the same kind is a no-op", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__s = editorReplaceDing(__m, "D3").value; true`);
    const neo = put(a, `editorPanType(__s, "neotone")`);
    assert.deepStrictEqual(neo.value.stage, { kind: "neotone", ding: "D3", main: [], mutant: [] });
    const back = put(a, `editorPanType(editorPanType(__s, "neotone").value, "standard")`);
    assert.deepStrictEqual(back.value.stage, { kind: "standard", ding: "D3", rim: [], inner: [], bottom: [] });
    assert.deepStrictEqual(put(a, `editorPanType(__m, "neotone")`).value.stage, { kind: "neotone", main: [], mutant: [] });
    stagedBoth(a);
    assert.strictEqual(a.get(`editorPanType(__n, "neotone").value === __n`), true);
  });

  // Owner 2026-11-15 Q1 (editor RC phone QA): on a staged pan the switch maps like main's setNeotone.
  const stagedMap = (a, rim, bottom, extra = "") => a.run(`globalThis.__sm = [(m) => editorReplaceDing(m, "D3"), ${rim.map((n) => `(m) => editorPlace(m, "rim", "${n}")`).join(", ")}${rim.length ? "," : ""} ${bottom.map((n) => `(m) => editorPlace(m, "bottom", "${n}")`).join(", ")}${extra}].reduce((m, f) => f(m).value, editorEmptyModel()); true`);
  const stageOf = (a, expr) => { const { other, ...st } = plain(a.get(`${expr}.stage`)); return st; };

  test("empty stage: Standard to Neotone maps the rim to the main fields and the bottom to the mutants, in order, with the ding", () => {
    const a = app();
    stagedMap(a, ["E4", "F4"], ["A2"]);
    a.run(`globalThis.__r = editorPanType(__sm, "neotone"); true`);
    assert.strictEqual(a.get("__r.ok"), true);
    assert.deepStrictEqual(stageOf(a, "__r.value"), { kind: "neotone", ding: "D3", main: ["E4", "F4"], mutant: ["A2"] });
    assert.deepStrictEqual(names(a, "__r.value", "rim"), ["E4", "F4"]);
    assert.deepStrictEqual(names(a, "__r.value", "bottom"), ["A2"]);
    assert.deepStrictEqual(plain(a.get("__r.value.options.profile.map")).map((k, i) => (k === null ? null : i)).filter((i) => i !== null), [0, 1, 9]);
  });

  const nrNeo = (a, stage) => a.run(`globalThis.__nr = editorWithStage(editorEmptyModel(), ${JSON.stringify({ kind: "neotone", ding: "D3", ...stage })}); true`);
  const nrStage = (a, expr) => { const { other, ...st } = plain(a.get(`${expr}.stage`)); return JSON.stringify(Object.fromEntries(Object.entries(st).sort())); };

  test("NR: Neotone to Standard to Neotone with no edit restores every placement, sparse mutant slots included", () => {
    const a = app();
    nrNeo(a, { main: ["E4", "F4"], mutant: [null, "A2"] });
    a.run(`globalThis.__st = editorPanType(__nr, "standard").value; globalThis.__bk = editorPanType(__st, "neotone").value; true`);
    assert.strictEqual(nrStage(a, "__bk"), nrStage(a, "__nr"));
    assert.deepStrictEqual(plain(a.get("__bk.options.profile.map")), plain(a.get("__nr.options.profile.map")));
  });

  test("NR: a ding change on the other pan type then a switch back restores the notes with the new ding", () => {
    const a = app();
    nrNeo(a, { main: ["E4", "F4"], mutant: [null, "A2"] });
    a.run(`globalThis.__st = editorReplaceDing(editorPanType(__nr, "standard").value, "C3").value;
      globalThis.__bk = editorPanType(__st, "neotone").value; true`);
    assert.strictEqual(nrStage(a, "__bk"), JSON.stringify({ ding: "C3", kind: "neotone", main: ["E4", "F4"], mutant: [null, "A2"] }));
  });

  test("NR: Standard to Neotone to Standard with no edit restores the Standard stage exactly", () => {
    const a = app();
    stagedMap(a, ["E4", "F4"], ["A2"]);
    a.run(`globalThis.__nn = editorPanType(__sm, "neotone").value; globalThis.__bk = editorPanType(__nn, "standard").value; true`);
    assert.strictEqual(nrStage(a, "__bk"), nrStage(a, "__sm"));
  });

  test("NR: an added rim note travels back while unchanged sparse mutant slots are preserved", () => {
    const a = app();
    nrNeo(a, { main: ["E4", "F4"], mutant: [null, "A2"] });
    a.run(`globalThis.__st = editorPlace(editorPanType(__nr, "standard").value, "rim", "G4").value;
      globalThis.__bk = editorPanType(__st, "neotone").value; true`);
    assert.deepStrictEqual(names(a, "__bk", "rim"), ["E4", "F4", "G4"]);
    assert.strictEqual(a.get("__bk.options.profile.map[10]"), "b45");
  });

  test("NR: adding a Cyclops note after switching blocks conversion and preserves the Standard draft", () => {
    const a = app();
    nrNeo(a, { main: ["E4", "F4"], mutant: [null, "A2"] });
    a.run(`globalThis.__st = editorPlace(editorPanType(__nr, "standard").value, "inner", "G4").value; true`);
    const before = a.get("JSON.stringify(__st)");
    const result = put(a, `editorPanType(__st, "neotone")`);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, "FIELDS_FULL");
    assert.strictEqual(a.get("JSON.stringify(__st)"), before);
    assert.deepStrictEqual(names(a, "__st", "inner"), ["G4"]);
  });

  test("NR: underside notes added in Standard do not need corresponding Neotone main notes", () => {
    const a = app();
    nrNeo(a, { main: ["E4", "F4"], mutant: [null, "A2"] });
    a.run(`globalThis.__st = editorPanType(__nr, "standard").value;
      for (const n of ["G2", "A3"]) __st = editorPlace(__st, "bottom", n).value;
      globalThis.__bk = editorPanType(__st, "neotone").value; true`);
    assert.deepStrictEqual(names(a, "__bk", "rim"), ["E4", "F4"]);
    assert.deepStrictEqual(names(a, "__bk", "bottom").sort(), ["A2", "A3", "G2"]);
    assert.strictEqual(a.get("__bk.options.profile.map[10]"), "b45");
  });

  test("NR: a blocked Cyclops conversion adds no Undo step", () => {
    const a = app();
    stagedStd(a);
    stagedBoth(a);
    const result = put(a, `editorApply(editorHistoryNew(__s), m => editorPanType(m, "neotone"))`);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.history.past.length, 0);
    assert.deepStrictEqual(result.history.present.stage.inner, ["G4"]);
  });

  test("empty stage: a blocked Cyclops conversion succeeds after the Cyclops note is removed", () => {
    const a = app();
    stagedMap(a, ["E4"], ["A2"], `, (m) => editorPlace(m, "inner", "G4")`);
    const before = a.get("JSON.stringify(__sm)");
    const result = put(a, `editorPanType(__sm, "neotone")`);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, "FIELDS_FULL");
    assert.strictEqual(a.get("JSON.stringify(__sm)"), before);
    const converted = put(a, `editorPanType(editorRemove(__sm, "inner", 0).value, "neotone")`);
    assert.strictEqual(converted.ok, true);
    assert.deepStrictEqual(converted.value.stage.main, ["E4"]);
    assert.deepStrictEqual(converted.value.stage.mutant, ["A2"]);
  });

  test("empty stage: more than nine rim notes block Neotone but unpaired underside notes carry across", () => {
    const a = app();
    stagedMap(a, "B3 C4 D4 E4 F4 G4 B4 C5 D5 E5".split(" "), []);
    assert.strictEqual(names(a, "__sm", "rim").length, 10);
    const before = a.get("JSON.stringify(__sm)");
    const result = put(a, `editorPanType(__sm, "neotone")`);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, "FIELDS_FULL");
    assert.strictEqual(a.get("JSON.stringify(__sm)"), before);
    stagedMap(a, ["E4"], ["A2", "B2"]);
    const converted = put(a, `editorPanType(__sm, "neotone")`);
    assert.strictEqual(converted.ok, true);
    assert.deepStrictEqual(converted.value.stage.main, ["E4"]);
    assert.deepStrictEqual(converted.value.stage.mutant, ["A2", "B2"]);
  });

  test("empty stage: Neotone to Standard maps the main fields to the rim and the mutants to the bottom, and the round trip returns the same rim and bottom", () => {
    const a = app();
    stagedMap(a, ["E4", "F4"], ["A2"]);
    a.run(`globalThis.__n2 = editorPanType(__sm, "neotone").value; globalThis.__s2 = editorPanType(__n2, "standard").value; true`);
    assert.deepStrictEqual(stageOf(a, "__s2"), { kind: "standard", ding: "D3", rim: ["E4", "F4"], inner: [], bottom: ["A2"] });
    assert.strictEqual(a.get("__s2.options.profile"), undefined);
    assert.deepStrictEqual(["rim", "bottom"].map((r) => names(a, "__s2", r)), [["E4", "F4"], ["A2"]]);
  });

  test("empty stage: a mapped switch is one Undo step and Undo restores the exact prior stage; the mapped stage never reaches the export or a save", () => {
    const a = app();
    stagedMap(a, ["E4", "F4"], ["A2"]);
    a.run(`globalThis.__h = editorHistoryNew(__sm); __h = editorApply(__h, (m) => editorPanType(m, "neotone")).history; true`);
    assert.strictEqual(a.get("__h.past.length"), 1);
    assert.deepStrictEqual(names(a, "__h.present", "rim"), ["E4", "F4"]);
    assert.strictEqual(a.get("editorCanSave(__h.present)"), false);
    a.run(`globalThis.__u = editorUndo(__h); true`);
    assert.strictEqual(js(plain(a.get("__u.present.stage"))), js(plain(a.get("__sm.stage"))));
    assert.strictEqual(a.get(`"standard" in __h.present.modeLayouts`), true);
    assert.strictEqual(a.get(`JSON.stringify(editorBare(__h.present)).includes("stage") || JSON.stringify(editorBare(__h.present)).includes("other")`), false);
  });

  test("empty stage: each switch of an empty model is one Undo step, and Undo and Redo restore the stage with its remembered notes", () => {
    const a = app();
    stagedMap(a, ["E4"], ["A2"]);
    a.run(`globalThis.__h = editorHistoryNew(__sm); __h = editorApply(__h, (m) => editorPanType(m, "neotone")).history; __h = editorApply(__h, (m) => editorPanType(m, "standard")).history; true`);
    assert.strictEqual(a.get("__h.past.length"), 2);
    assert.deepStrictEqual(names(a, "__h.present", "rim"), ["E4"]);
    a.run(`globalThis.__u = editorUndo(__h); true`);
    assert.strictEqual(a.get("editorKindOf(__u.present)"), "neotone");
    assert.deepStrictEqual(names(a, "editorPanType(__u.present, \"standard\").value", "rim"), ["E4"]);
    assert.deepStrictEqual(names(a, "editorRedo(__u).present", "rim"), ["E4"]);
  });

  test("empty stage: remembered mode layout stays out of the saved model and dirty comparison", () => {
    const a = app();
    stagedMap(a, ["E4"], ["A2"]);
    a.run(`globalThis.__k = editorPanType(__sm, "neotone").value; true`);
    assert.strictEqual(a.get(`"standard" in __k.modeLayouts`), true);
    assert.strictEqual(a.get("editorCanSave(__k)"), false);
    assert.strictEqual(a.get("editorIsDirty(__sm, editorPanType(__k, 'standard').value)"), false);
    assert.strictEqual(a.get(`"modeLayouts" in editorBare(__k)`), false);
    const result = put(a, `editorPlace(editorPanType(__k, "standard").value, "rim", "A4")`);
    assert.strictEqual(result.ok, true);
    assert.strictEqual("stage" in result.value, false);
  });

  test("empty stage: changing the ding on a linked draft completes it in one Undo step", () => {
    const a = app();
    stagedMap(a, ["G3"], []);
    a.run(`globalThis.__nn = editorPanType(__sm, "neotone").value;
      globalThis.__h = editorApply(editorHistoryNew(__nn), m => editorReplaceDing(m, "C3")).history; true`);
    assert.strictEqual(a.get("editorCanSave(__h.present)"), true);
    assert.strictEqual(a.get("editorDingOf(__h.present)"), "C3");
    assert.deepStrictEqual(names(a, "__h.present", "rim"), ["G3"]);
    assert.strictEqual(a.get("__h.past.length"), 1);
    assert.strictEqual(a.get("editorCanSave(editorUndo(__h).present)"), false);
  });

  test("empty stage: a linked Neotone draft refuses a ding that repeats its existing rim note", () => {
    const a = app();
    stagedMap(a, ["G3"], []);
    a.run(`globalThis.__nn = editorPanType(__sm, "neotone").value; true`);
    const result = put(a, `editorCheckPitchEdit(__nn, editorReplaceDing(__nn, "G3"))`);
    assert.deepStrictEqual([result.ok, result.code], [false, "PITCH_REPEATED"]);
    assert.strictEqual(a.get("editorDingOf(__nn)"), "D3");
    assert.deepStrictEqual(names(a, "__nn", "rim"), ["G3"]);
  });

  test("empty stage: a refused Cyclops conversion explains the blocker in status and a clean switch clears it", () => {
    const a = app();
    stagedStd(a);
    stagedBoth(a);
    openSession(a, "(D3) A3 Bb3 C4 D4 E4 F4 G4", `editorSession.history = editorHistoryNew(__s); editorSession.error = "";`);
    a.run(`globalThis.__ok = editorDo(m => editorPanType(m, "neotone")); true`);
    assert.strictEqual(a.get("__ok"), false);
    assert.match(a.get("editorSession.error"), /Cyclops/);
    a.run(`editorDo(m => editorRemove(m, "inner", 0)); globalThis.__ok = editorDo(m => editorPanType(m, "neotone")); true`);
    assert.strictEqual(a.get("__ok"), true);
    assert.strictEqual(a.get("editorSession.error"), "");
  });

  test("empty stage: the pan type of a non-empty model behaves as before", () => {
    const a = app();
    withModel(a, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4");
    const neo = put(a, `editorPanType(__m, "neotone")`);
    assert.strictEqual(neo.ok, true);
    assert.ok(neo.value.options.profile.map.some((k) => k !== null));
    assert.strictEqual("stage" in neo.value, false);
    assert.strictEqual(a.get(`editorPanType(editorPanType(__m, "neotone").value, "standard").value.options.profile`), undefined);
  });

  test("empty stage: every primitive reads and writes the stage, and no say string reads undefined", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__s = editorPlace(editorPlace(editorPlace(__m, "rim", "A3").value, "rim", "B3").value, "inner", "E4").value; true`);
    assert.deepStrictEqual(names(a, "__s", "rim"), ["A3", "B3"]);
    assert.strictEqual(a.get("editorDingOf(__s)"), "");
    assert.strictEqual(a.get(`editorNameAt(__s, { ring: "rim", i: 1 })`), "B3");
    assert.strictEqual(a.get(`editorNameAt(__s, { ring: "ding", i: 0 })`), "");
    assert.deepStrictEqual(names(a, "editorReplace(__s, 'rim', 0, 'C4').value", "rim"), ["C4", "B3"]);
    assert.deepStrictEqual(names(a, "editorRemove(__s, 'rim', 0).value", "rim"), ["B3"]);
    assert.deepStrictEqual(names(a, "editorSwapNames(__s, { ring: 'rim', i: 0 }, { ring: 'inner', i: 0 }).value", "inner"), ["A3"]);
    assert.deepStrictEqual(names(a, "editorSwapNames(__s, { ring: 'rim', i: 0 }, { ring: 'inner', i: 0 }).value", "rim"), ["E4", "B3"]);
    assert.strictEqual(a.get(`editorSwapSeats(__s, "rim", 0, 1).ok`), true);
    assert.strictEqual(a.get(`editorSetAngle(__s, "inner", 0, 90, true).ok`), true);
    assert.strictEqual(a.get(`editorRemove(__s, "rim", 5).ok`), false);
    assert.strictEqual(a.get(`editorPlace(__s, "bottom", "A2").value.stage.bottom[0]`), "A2");
    assert.strictEqual(a.get(`editorPlace(__s, "rim", "B3").ok`), false);
    assert.strictEqual(a.get(`editorDingOf(editorReplaceDing(__s, "D3").value)`), "D3");
    assert.strictEqual(a.get(`String(editorNameAt(__s, { ring: "ding", i: 0 })).includes("undefined")`), false);
  });

  test("empty stage: the rim cap counts staged notes", () => {
    const a = app();
    const full = a.get(`(() => { let m = editorEmptyModel(); const n = "A3 B3 C4 D4 E4 F4 G4 A4 B4 C5 D5 E5".split(" ");
      for (const x of n) m = editorPlace(m, "rim", x).value; const r = editorPlace(m, "rim", "F5"); return { ok: r.ok, code: r.code }; })()`);
    assert.deepStrictEqual(plain(full), { ok: false, code: "AREA_FULL" });
  });

  test("empty stage: a staged angle edit pins the Cyclops note, and duplicate pitches are refused", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__s = editorPlace(editorPlace(__m, "inner", "E4").value, "bottom", "A2").value; true`);
    const angled = put(a, `editorSetAngle(__s, "inner", 0, 90, true)`);
    assert.strictEqual(angled.ok, true);
    assert.deepStrictEqual(angled.value.stage.angles.inner, [90]);
    assert.strictEqual(a.get("__s.stage.angles"), undefined);
    assert.strictEqual(a.get(`editorPlace(__s, "bottom", "A2").code`), "NOTE_REPEATED");
    assert.strictEqual(a.get(`editorCheckPitchEdit(__s, editorPlace(__s, "bottom", "E4")).code`), "PITCH_REPEATED");
    assert.strictEqual(a.get(`editorPlace(__s, "rim", "E4").code`), "NOTE_REPEATED");
  });

  test("empty stage: a Neotone empty pan places, replaces, moves and removes through the same primitives", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__n = editorWithStage({ ...__m, options: { profile: { id: "paired", rev: 2 } } }, editorBlankStage("neotone"));
      globalThis.__s = editorAdd(editorAdd(editorAdd(__n, "rim", "A3").value, "rim", "B3").value, "rim", "C4").value; true`);
    assert.deepStrictEqual(names(a, "__s", "rim"), ["A3", "B3", "C4"]);
    assert.strictEqual(a.get(`editorAdd(__s, "inner", "E4").code`), "PROFILE_FULL");
    assert.deepStrictEqual(names(a, `editorNeoMove(__s, 0, 2).value`, "rim"), ["C4", "B3", "A3"]);
    assert.deepStrictEqual(names(a, `editorNeoMove(__s, 0, 5).value`, "rim"), ["A3", "B3", "C4"]);
    assert.strictEqual(a.get(`editorNeoMove(__s, 0, 9).code`), "OWN_ROW");
    a.run(`globalThis.__t = editorNeoPut(__s, 10, "B2").value; true`);
    assert.deepStrictEqual(names(a, "__t", "bottom"), ["B2"]);
    assert.strictEqual(a.get(`editorNeoSlotOf(__t, { ring: "bottom", i: 0 })`), 10);
    assert.strictEqual(a.get(`editorNeoSlotOf(__t, { ring: "rim", i: 2 })`), 2);
    assert.deepStrictEqual(names(a, `editorRemove(__t, "rim", 1).value`, "rim"), ["A3", "C4"]);
    assert.deepStrictEqual(names(a, `editorRemove(__t, "bottom", 0).value`, "bottom"), []);
    assert.deepStrictEqual(names(a, `editorReplace(__t, "bottom", 0, "C3").value`, "bottom"), ["C3"]);
  });

  test("empty stage: the empty Standard solve is the ghost geometry with only the ding and the staged notes", () => {
    const a = app();
    stagedStd(a);
    const bare = plain(a.get(`(() => { const s = editorSolve(__m); return { ok: s.ok, ids: Object.keys(s.value.fields), rim: s.value.geom.rim, hasDing: s.value.hasDing }; })()`));
    assert.deepStrictEqual([bare.ok, bare.ids, bare.hasDing], [true, ["0"], false]);
    assert.ok(bare.rim > 0.7 && bare.rim < 0.8);
    const lone = plain(a.get(`(() => { const m = editorPlace(editorPlace(editorReplaceDing(__m, "G3").value, "rim", "A4").value, "inner", "E4").value; const s = editorSolve(m); return { ids: Object.keys(s.value.fields).length, ding: s.value.fields["0"].slice(0, 3), hasDing: s.value.hasDing }; })()`));
    assert.deepStrictEqual([lone.ids, lone.ding, lone.hasDing], [3, ["G", 3, 55], true]);
  });

  test("empty stage: the ghost hit table resolves the ding, a rim spot, an inner spot and the outside", () => {
    const a = app();
    stagedStd(a);
    a.run(`globalThis.__g = editorSolve(editorPlace(editorPlace(__m, "inner", "E4").value, "bottom", "A2").value).value; true`);
    const hit = (pt) => plain(a.get(`editorHitAt(__g, ${js(pt)}, true, __m)`));
    const geom = plain(a.get("__g.geom"));
    assert.deepStrictEqual(hit([0, 0]), { kind: "ding" });
    assert.deepStrictEqual(hit([geom.rim, 0]), { kind: "spot", ring: "rim" });
    assert.strictEqual(hit([0, 0.3]).ring, "inner");
    assert.strictEqual(hit([2, 2]).kind, "off");
  });
});

describe("SO-R inventory", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { ROWS, DRIFT, EXCLUDED, CODES, RAW_FALLBACK } = require("./helpers/so_status_inventory.js");
  const I18N_DIR = path.join(__dirname, "..", "data", "i18n");
  const LOCALES = fs.readdirSync(I18N_DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  const flat = (o, p = "", out = {}) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v && typeof v === "object") flat(v, p + k + ".", out); else if (typeof v === "string") out[p + k] = v;
    }
    return out;
  };
  const tables = Object.fromEntries(LOCALES.map((l) => [l, flat(JSON.parse(fs.readFileSync(path.join(I18N_DIR, l + ".json"), "utf8")))]));

  test("SO-R inventory: every key the drift regex matches is a table row or a listed exclusion", () => {
    assert.strictEqual(LOCALES.length, 8);
    const rowKeys = new Set(ROWS.map((r) => r.k));
    const matched = Object.keys(tables.en).filter((k) => DRIFT.test(k));
    const missing = matched.filter((k) => !rowKeys.has(k) && !(k in EXCLUDED));
    assert.deepStrictEqual(missing, [], "a new editor message key needs a ROWS row or an EXCLUDED reason");
    assert.deepStrictEqual(matched.filter((k) => rowKeys.has(k) && k in EXCLUDED), [], "a key is a row or an exclusion, never both");
    assert.deepStrictEqual(Object.keys(EXCLUDED).filter((k) => !(k in tables.en)), [], "an exclusion names a real key");
    for (const k of matched.filter((key) => key.startsWith("reason."))) {
      assert.ok(ROWS.some((r) => r.k === k && r.mode === "error"), k + " is an error row");
    }
    const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/^<script>const I18N = .*$/m, "");
    const found = new Set([...source.matchAll(/(?:\bcode: *|\b(?:err|fail|editorAreaRefusal)\()"([A-Z][A-Z_]+)"/g)].map((m) => m[1]));
    for (const c of found) assert.ok(CODES.includes(c), c + " is a refusal code the inventory lists");
    for (const c of CODES) {
      const hasKey = Object.keys(tables.en).some((k) => k === "reason." + c || k.startsWith("reason." + c + "."));
      assert.ok(hasKey || RAW_FALLBACK[c], c + " has a reason key or a RAW_FALLBACK reason");
      assert.ok(!(hasKey && RAW_FALLBACK[c]), c + " is not both");
    }
    assert.deepStrictEqual(Object.keys(RAW_FALLBACK).filter((c) => !CODES.includes(c)), []);
  });

  test("SO-R inventory: every table row names a key present in all 8 tables with every placeholder filled", () => {
    assert.ok(ROWS.length >= 70, "the table is not empty: " + ROWS.length);
    for (const r of ROWS) {
      for (const l of LOCALES) {
        const text = tables[l][r.k];
        assert.strictEqual(typeof text, "string", `${r.k} exists in ${l}`);
        const left = text.replace(/\{(\w+)\}/g, (m, name) => (Object.prototype.hasOwnProperty.call(r.vars, name) ? String(r.vars[name]) : m));
        assert.ok(!/\{\w+\}/.test(left), `${r.k} in ${l} has an unfilled placeholder: ${left}`);
      }
    }
  });
});

/* ---- RCF: a new scale opens at octave 3 and its first bottom note keeps its place (TRI-59 rc-fixes) ---- */
const asSession = (a, kind) => a.run(`editorSession = ${kind ? `{ kind: ${JSON.stringify(kind)} }` : "null"}; true`);
const stageOf = (a, expr) => plain(a.get(`(${expr}).value.stage`));
const placeAll = (a, calls) => a.run(`globalThis.__m = editorEmptyModel(); ${calls.map(([ring, name, angle]) => `__m = editorPlace(__m, ${JSON.stringify(ring)}, ${JSON.stringify(name)}${angle === undefined ? "" : ", " + angle}).value;`).join(" ")} true`);
const RIM = ["A3", "Bb3", "C4", "D4", "E4"].map((n) => ["rim", n]);

test("RCF-1: the editor's octave stepper opens on 3 for every model", () => {
  const a = app();
  assert.strictEqual(a.get("EDITOR_VIEW.oct"), 3);
  assert.strictEqual(a.get("editorView(editorEmptyModel()).oct"), 3);
  withModel(a, SCALE);
  assert.strictEqual(a.get("editorView(__m).oct"), 3);
});

test("RCF-2: a new scale's first bottom note on the empty stage is staged at 270 and the stage carries the angle", () => {
  const a = app();
  asSession(a, "new");
  placeAll(a, [["bottom", "A2"]]);
  assert.deepStrictEqual(plain(a.get("__m.stage")), { kind: "standard", rim: [], inner: [], bottom: ["A2"], angles: { bottom: [270] } });
  assert.strictEqual(solvedOf(a).A2.angle, 270, "the ghost draws it at 270");
  placeAll(a, [["bottom", "A2"], ["bottom", "B2"]]);
  assert.deepStrictEqual(plain(a.get("__m.stage.angles")), { bottom: [270, null] }, "only the first pushed bottom note carries the default");
});

test("RCF-3: committing a staged new scale pins the 270 note, keeps it U1 and registers the pin", () => {
  const a = app();
  asSession(a, "new");
  placeAll(a, [["bottom", "A2"], ["bottom", "B2"], ["ding", "D3"], ...RIM].filter(([r]) => r !== "ding"));
  a.run(`__m = editorReplaceDing(__m, "D3").value; true`);
  assert.strictEqual(plain(a.get("editorIsEmpty(__m)")), false);
  assert.deepStrictEqual(plain(a.get("__m.options.angles")), { bottom: [270, null] });
  assert.deepStrictEqual(plain(a.get("__m.pins")), [{ ring: "bottom", i: 0 }]);
  assert.strictEqual(a.get("__m.stage"), undefined);
  const sol = solvedOf(a);
  assert.strictEqual(sol.A2.angle, 270);
  assert.strictEqual(sol.A2.label, "U1");
});

test("RCF-4: a committed new scale with no bottom notes takes the 270 default on its first bottom placement only", () => {
  const a = app();
  asSession(a, "new");
  withModel(a, SCALE);
  a.run(`globalThis.__p = editorPlace(__m, "bottom", "A2"); true`);
  assert.deepStrictEqual(plain(a.get("__p.value.options.angles")), { bottom: [270] });
  assert.deepStrictEqual(plain(a.get("__p.value.pins")), [{ ring: "bottom", i: 0 }]);
  a.run(`globalThis.__q = editorPlace(__p.value, "bottom", "B2"); true`);
  const sol = solvedOf(a, "__q.value");
  assert.strictEqual(sol.A2.angle, 270, "the second note leaves the 270 note where it is");
  assert.strictEqual(sol.A2.label, "U1", "and the 270 note stays U1");
  assert.notStrictEqual(sol.B2.angle, 270);
});

test("RCF-5: the default is for a NEW scale only, in both directions", () => {
  for (const kind of ["saved", "builtin", null]) {
    const a = app();
    asSession(a, kind);
    withModel(a, SCALE);
    assert.strictEqual(a.get(`editorPlace(__m, "bottom", "A2").value.options.angles`), undefined, String(kind));
    a.run(`globalThis.__m = editorEmptyModel(); __m = editorPlace(__m, "bottom", "A2").value; true`);
    assert.strictEqual(a.get("__m.stage.angles"), undefined, "no stage angles for " + kind);
  }
  const a = app();
  asSession(a, "new");
  withModel(a, SCALE);
  assert.deepStrictEqual(plain(a.get(`editorPlace(__m, "bottom", "A2").value.options.angles`)), { bottom: [270] });
});

test("RCF-6: typed-then-tapped, a loaded scale and the typed line never get the default", () => {
  const a = app();
  asSession(a, "new");
  withModel(a, "[A2] [B2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 | C5 D5");
  const tapped = plain(a.get(`editorPlace(__m, "bottom", "C3")`));
  asSession(a, null);
  assert.deepStrictEqual(tapped, plain(a.get(`editorPlace(__m, "bottom", "C3")`)), "same as with no session at all");
  asSession(a, "new");
  a.run(`globalThis.__m = editorCommitText(editorEmptyModel(), "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4").value; true`);
  assert.deepStrictEqual(plain(a.get("__m.options.angles")), { bottom: [290] }, "direct text starts at the bottom-right guide");
});

test("RCF-7: a tapped or dragged bottom angle is kept on the empty stage and wins over the default, in every session", () => {
  for (const kind of ["new", "saved", null]) {
    const a = app();
    asSession(a, kind);
    placeAll(a, [["bottom", "A2", 100], ["bottom", "B2"]]);
    assert.deepStrictEqual(plain(a.get("__m.stage.angles")), { bottom: [100, null] }, String(kind));
    placeAll(a, [["bottom", "A2", 100], ["bottom", "B2", 200], ["rim", "A3"], ["rim", "Bb3"], ["rim", "C4"], ["rim", "D4"]]);
    a.run(`__m = editorReplaceDing(__m, "D3").value; true`);
    assert.deepStrictEqual(plain(a.get("__m.options.angles")), { bottom: [100, 200] }, String(kind));
  }
});

test("RCF-12: staged bottom notes tapped out of pitch order keep their own angles through the commit", () => {
  const a = app();
  asSession(a, "new");
  placeAll(a, [["bottom", "A2", 100], ["bottom", "C2", 200], ["rim", "A3"], ["rim", "Bb3"], ["rim", "C4"], ["rim", "D4"]]);
  const before = solvedOf(a);
  assert.deepStrictEqual([before.A2.angle, before.C2.angle], [100, 200], "the preview");
  a.run(`__m = editorReplaceDing(__m, "D3").value; true`);
  assert.strictEqual(a.get("editorIsEmpty(__m)"), false);
  assert.deepStrictEqual(plain(a.get("__m.options.angles")), { bottom: [200, 100] }, "stored in the engine's pitch order");
  const after = solvedOf(a);
  assert.deepStrictEqual([after.A2.angle, after.C2.angle], [100, 200], "the committed scale");
});

test("RCF-13: the 270 default stays on the note pushed first when a lower note follows it", () => {
  const a = app();
  asSession(a, "new");
  placeAll(a, [["bottom", "A2"], ["bottom", "C2"], ["rim", "A3"], ["rim", "Bb3"], ["rim", "C4"], ["rim", "D4"]]);
  const before = solvedOf(a);
  assert.deepStrictEqual([before.A2.angle, before.A2.label], [270, "U1"], "the preview");
  a.run(`__m = editorReplaceDing(__m, "D3").value; true`);
  const after = solvedOf(a);
  assert.deepStrictEqual([after.A2.angle, after.A2.label], [270, "U1"], "the committed scale");
  assert.deepStrictEqual(plain(a.get("__m.pins")), [{ ring: "bottom", i: 1 }]);
});

test("RCF-8: staged bottom angles stay aligned through set, swap and remove", () => {
  const a = app();
  asSession(a, "new");
  placeAll(a, [["bottom", "A2", 100], ["bottom", "B2", 200], ["bottom", "C3", 300]]);
  a.run(`__m = editorReplace(__m, "bottom", 1, "G2").value; true`);
  assert.deepStrictEqual(plain(a.get("[__m.stage.bottom, __m.stage.angles]")), [["A2", "G2", "C3"], { bottom: [100, 200, 300] }], "set keeps the slot's angle");
  a.run(`__m = editorSwapNames(__m, { ring: "bottom", i: 0 }, { ring: "bottom", i: 2 }).value; true`);
  assert.deepStrictEqual(plain(a.get("[__m.stage.bottom, __m.stage.angles]")), [["C3", "G2", "A2"], { bottom: [100, 200, 300] }], "swap trades names, each slot keeps its angle");
  a.run(`__m = editorRemove(__m, "bottom", 0).value; true`);
  assert.deepStrictEqual(plain(a.get("[__m.stage.bottom, __m.stage.angles]")), [["G2", "A2"], { bottom: [200, 300] }]);
  a.run(`__m = editorRemove(editorRemove(__m, "bottom", 0).value, "bottom", 0).value; true`);
  assert.strictEqual(a.get("__m.stage.angles"), undefined, "the key is omitted when no angle is left");
});

test("RCF-9: Neotone is excluded, and a staged Neotone switched back to Standard gets no default", () => {
  const a = app();
  asSession(a, "new");
  a.run(`globalThis.__m = editorPanType(editorEmptyModel(), "neotone").value; for (const n of ["A3", "B3"]) __m = editorPlace(__m, "rim", n).value; __m = editorPlace(__m, "bottom", "A2").value; true`);
  assert.strictEqual(a.get("__m.stage.angles"), undefined);
  assert.strictEqual(a.get("editorSetAngle(__m, 'bottom', 0, 100).ok"), false, "editorSetAngle refuses a Neotone model");
  a.run(`__m = editorPanType(__m, "standard").value; true`);
  assert.strictEqual(a.get("__m.stage.angles"), undefined, "switched back: no default");
  assert.deepStrictEqual(plain(a.get("__m.stage.bottom")), ["A2"]);
});

test("RCF-10: Reset spacing undoes the default, and retyping the line says Pins reset", () => {
  const a = app();
  asSession(a, "new");
  withModel(a, SCALE);
  a.run(`globalThis.__m = editorPlace(__m, "bottom", "A2").value; true`);
  assert.strictEqual(plain(a.get("editorResetLabel(__m, null, null).enabled")), true);
  a.run(`globalThis.__r = editorResetSpacing(__m, ["bottom"]).value; true`);
  assert.strictEqual(a.get("__r.options.angles"), undefined);
  assert.strictEqual(solvedOf(a, "__r").A2.angle, 90);
  const retyped = plain(a.get(`editorCommitText(__m, "[A2] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4 B4 | C5 D5")`));
  assert.deepStrictEqual(retyped.notice, { pinsReset: true });
});

test("RCF-11: an add the pinned angle has no room for is refused, never silently unpinned", () => {
  const a = app();
  asSession(a, "new");
  a.run(`globalThis.__m = editorEmptyModel(); __m = editorPlace(__m, "bottom", "A2", 270).value; globalThis.__x = editorPlace(__m, "bottom", "B2", 270); true`);
  assert.strictEqual(a.get("__x.code"), "NO_ROOM");
  assert.match(a.get("__x.reason"), /^B2 has no room at 270 degrees/);
  a.run(`__m = editorPlace(__m, "bottom", "B2", 100).value; true`);
  const before = JSON.stringify(plain(a.get("__m")));
  const moved = plain(a.get('editorSetAngle(__m, "bottom", 0, 100, true)'));
  assert.strictEqual(moved.code, "NO_ROOM");
  assert.match(moved.reason, /^A2 has no room at 100 degrees/);
  assert.strictEqual(JSON.stringify(plain(a.get("__m"))), before);
});

const STAGE_SCENARIO = [["bottom", "A2"], ["bottom", "B2", 100], ["bottom", "C3"]];

test("RCF-14: a free bottom note that would drop a staged pin is refused up front with the no-room words and nothing added", () => {
  const a = app();
  asSession(a, "new");
  a.run(`globalThis.__m = editorReplaceDing(editorEmptyModel(), "D3").value; for (const [r, n, g] of ${JSON.stringify(STAGE_SCENARIO.slice(0, 2))}) __m = editorPlace(__m, r, n, g).value; globalThis.__r = editorPlace(__m, "bottom", "C3"); true`);
  assert.strictEqual(a.get("__r.ok"), false);
  assert.strictEqual(a.get("__r.code"), "NO_ROOM");
  assert.deepStrictEqual(plain(a.get("__m.stage.bottom")), ["A2", "B2"], "nothing added");
  assert.deepStrictEqual(plain(a.get("__m.stage.angles.bottom")), [270, 100]);
});

test("RCF-14: the preview of every accepted stage edit shows the stored pins, so the fifth note commits", () => {
  const a = app();
  asSession(a, "new");
  a.run(`globalThis.__m = editorReplaceDing(editorEmptyModel(), "D3").value; for (const [r, n, g] of ${JSON.stringify(STAGE_SCENARIO)}) { const p = editorPlace(__m, r, n, g); if (p.ok) __m = p.value; } true`);
  const shown = solvedOf(a);
  assert.strictEqual(shown.A2.angle, 270);
  assert.strictEqual(shown.B2.angle, 100);
  a.run(`globalThis.__f = editorPlace(__m, "rim", "A3"); true`);
  assert.strictEqual(a.get("__f.ok"), true, "no refusal at the fifth note");
});

test("RCF-14: over every tap order and angle choice of three bottom notes, setting the Ding either refuses atomically or allows completion", () => {
  const a = app();
  asSession(a, "new");
  const result = plain(a.get(`(() => {
    const names = ["A2", "B2", "C3"], choices = [undefined, 100, 200];
    const perms = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
    const bad = [];
    let completed = 0, refused = 0;
    for (const p of perms) for (const c0 of choices) for (const c1 of choices) for (const c2 of choices) {
      const cs = [c0, c1, c2];
      for (const dingFirst of [true, false]) {
        let m = dingFirst ? editorReplaceDing(editorEmptyModel(), "D3").value : editorEmptyModel(), ok = true;
      for (const k of p) { const r = editorPlace(m, "bottom", names[k], cs[k]); if (!r.ok) { ok = false; break; } m = r.value; }
      if (!ok) continue;
      if (!dingFirst) {
        const before = JSON.stringify(m), r = editorReplaceDing(m, "D3");
        if (!r.ok) {
          refused++;
          if (r.code !== "NO_ROOM" || JSON.stringify(m) !== before)
            bad.push(p.join("") + ":" + cs.join(",") + ":ding " + r.code);
          continue;
        }
        m = r.value;
      }
      for (const n of ["A3", "Bb3", "C4", "D4"]) { const r = editorPlace(m, "rim", n); if (!r.ok) { ok = false; bad.push(p.join("") + ":" + cs.join(",") + ":" + n); break; } m = r.value; }
        if (ok && !editorIsEmpty(m)) completed++;
      }
    }
    return { bad, completed, refused };
  })()`));
  assert.deepStrictEqual(result.bad, []);
  assert.ok(result.completed > 0 && result.refused > 0, JSON.stringify(result));
});

const RCF15_RUN = `globalThis.__rcf15 = (ops) => { let m = editorEmptyModel(); const log = [];
  for (const [k, ...a] of ops) { const q = k === "ding" ? editorReplaceDing(m, a[0]) : editorPlace(m, k, ...a); log.push(q.ok ? "ok" : q.code); if (q.ok) m = q.value; }
  return { log, m }; }; true`;

// Every staged edit is tried on every accepted staged state of a lockstep walk. A fifth
// pushed with the ding already set must never be refused (a late refusal); a remove is never
// refused; a refused replace, swap or ding set leaves the model byte for byte as it was.
const RCF15_SCAN = (cfg) => `(() => {
  const cfg = ${JSON.stringify(cfg)};
  const PCS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const midi = (n) => editorNameEntry(n, "bottom")[2];
  const nameOf = (x) => PCS[x % 12] + (Math.floor(x / 12) - 1);
  const out = { nodes: 0, committed: 0, late: [], removeRefused: [], bad: [], replaceRefused: 0, swapRefused: 0, dingSetRefused: 0, roundTripRefused: 0, roundTrips: 0, codes: {} };
  const baseCommit = editorStageCommit;
  editorStageCommit = (...a) => { const r = baseCommit(...a); const c = r.ok ? "ok" : r.code; out.codes[c] = (out.codes[c] || 0) + 1; return r; };
  const same = (m, q, what, path) => { if (JSON.stringify(m) !== JSON.stringify(q.keep)) out.bad.push(what + " changed the model: " + path); };
  for (const ding of cfg.dings) {
    const pool = cfg.pool.filter((n) => n !== ding).slice(0, cfg.width);
    const fifth = nameOf(midi(ding) + 7), up = nameOf(midi(ding) + 19);
    const walk = (m, path, depth, dingIn) => {
      out.nodes++;
      const st = editorStageOf(m);
      const keep = JSON.stringify(m);
      const refusal = (q, what) => { if (JSON.stringify(m) !== keep) out.bad.push(what + " changed the model: " + path); if (q.code !== "NO_ROOM") out.bad.push(what + " refused with " + q.code + ": " + path); };
      st.bottom.forEach((n, i) => {
        const r = editorRemove(m, "bottom", i);
        if (!r.ok) out.removeRefused.push(path + " rm " + n);
        for (const p of pool) if (!st.bottom.includes(p)) { const q = editorReplace(m, "bottom", i, p); if (!q.ok) { out.replaceRefused++; refusal(q, "replace"); } }
        for (let j = i + 1; j < st.bottom.length; j++) { const q = editorSwapNames(m, { ring: "bottom", i }, { ring: "bottom", i: j }); if (!q.ok) { out.swapRefused++; refusal(q, "swap"); } }
      });
      st.rim.forEach((n, i) => { if (!editorRemove(m, "rim", i).ok) out.removeRefused.push(path + " rm rim " + n); });
      st.inner.forEach((n, i) => { if (!editorRemove(m, "inner", i).ok) out.removeRefused.push(path + " rm inner " + n); });
      const others = cfg.dings.filter((d) => d !== (st.ding || ding));
      const swapDing = others.length && st.ding ? editorReplaceDing(m, others[0]) : null;
      if (swapDing && !swapDing.ok) { out.dingSetRefused++; refusal(swapDing, "ding replace"); }
      for (const [ring, name] of [["rim", fifth], ["rim", up], ["inner", fifth], ["inner", up]]) {
        if (st[ring].includes(name) || st.rim.includes(name) || st.inner.includes(name)) continue;
        const q = editorPlace(m, ring, name);
        if (!q.ok) { if (dingIn && q.code === "NO_ROOM") out.late.push(path + " " + ring + " " + name + " => " + q.reason); else if (q.code === "NO_ROOM") out.dingSetRefused++; refusal(q, "fifth"); continue; }
        if (dingIn && !editorIsEmpty(q.value)) out.committed++;
      }
      if (dingIn && st.bottom.length) {
        out.roundTrips++;
        const neo = editorPanType(m, "neotone");
        const back = neo.ok ? editorPanType(editorReplaceDing(neo.value, "F3").value, "standard") : neo;
        if (!back.ok || (back.notice && back.notice.stageRefused)) { out.roundTripRefused++; if (back.ok !== false && editorKindOf(back.value) !== "standard") out.bad.push("round trip left the kind wrong: " + path); }
      }
      if (depth < cfg.depth) for (const b of pool) if (!st.bottom.includes(b)) for (const g of cfg.angles) {
        const q = editorPlace(m, "bottom", b, g === 0 ? undefined : g);
        if (q.ok && editorIsEmpty(q.value)) walk(q.value, path + " " + b + "@" + g, depth + 1, dingIn);
      }
      if (!dingIn && depth < cfg.depth) { const q = editorReplaceDing(m, ding); if (!q.ok) { out.dingSetRefused++; refusal(q, "ding set"); } else if (editorIsEmpty(q.value)) walk(q.value, path + " ding", depth, true); }
    };
    walk(editorEmptyModel(), "(" + ding + ")", 0, false);
  }
  editorStageCommit = baseCommit;
  return { ...out, late: out.late.slice(0, 5), removeRefused: out.removeRefused.slice(0, 5), bad: out.bad.slice(0, 5), badTotal: out.bad.length, lateTotal: out.late.length };
})()`;

const RCF15_DINGS = "C3 C#3 D3 D#3 E3 F3 F#3 G3 G#3 A3 A#3 B3 C4 D4".split(" ");

test("RCF-15: FAIL scenarios by name: tap-order angles, a free note after a pin, and the fifth after ding F3 or E3 is never refused", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF15_RUN);
  const run = (ops) => plain(a.get(`(() => { const r = __rcf15(${JSON.stringify(ops)}); return { log: r.log, empty: editorIsEmpty(r.m), stage: r.m.stage && r.m.stage.bottom }; })()`));
  const f1 = run([["bottom", "A2", 100], ["bottom", "C2", 200], ["rim", "A3"], ["ding", "D3"]]);
  assert.deepStrictEqual(f1.log, ["ok", "ok", "ok", "ok"], "b5be4338 order: committed, no refusal");
  assert.strictEqual(f1.empty, false);
  const f2 = run([["ding", "D3"], ["bottom", "A2"], ["bottom", "B2", 100], ["bottom", "C3"], ["rim", "A3"]]);
  assert.deepStrictEqual(f2.log, ["ok", "ok", "ok", "NO_ROOM", "ok"], "b1a5a828: the free note is refused up front, the fifth commits");
  const f3 = run([["ding", "F3"], ["bottom", "B2", 135], ["bottom", "A3"], ["bottom", "G3", 100], ["rim", "C4"]]);
  assert.deepStrictEqual(f3.log, ["ok", "ok", "ok", "NO_ROOM", "ok"], "42d4b5b7 F3: the note is refused up front, the fifth commits");
  assert.strictEqual(f3.empty, false);
  const e3 = run([["ding", "E3"], ["bottom", "A3", 200], ["bottom", "B2", 0], ["bottom", "C3"], ["rim", "B3"]]);
  assert.strictEqual(e3.log[4], "ok", "42d4b5b7 E3: the fifth is never refused: " + e3.log);
  assert.strictEqual(e3.empty, false);
});

test("RCF-15: the fifth on the cyclops, or a rim note at or below D3 with no ding, is tried too, and a refusal changes nothing", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF15_RUN);
  const run = (ops) => plain(a.get(`(() => { const r = __rcf15(${JSON.stringify(ops)}); return { log: r.log, stage: JSON.stringify(r.m.stage) }; })()`));
  const inner = run([["ding", "C3"], ["inner", "G3"], ["bottom", "A2"], ["bottom", "D3"], ["bottom", "B2", 100]]);
  assert.deepStrictEqual(inner.log, ["ok", "ok", "ok", "ok", "NO_ROOM"], "the fifth sits on the cyclops at the stand-in octave: a rim stand-in is tried");
  assert.deepStrictEqual(JSON.parse(inner.stage).bottom, ["A2", "D3"], "the refusal changed nothing");
  const low = run([["rim", "G2"], ["bottom", "A2"], ["bottom", "B2", 100], ["bottom", "C3"]]);
  assert.deepStrictEqual(low.log, ["ok", "ok", "ok", "NO_ROOM"], "the low rim note stages, but the last placement cannot keep both underside pins");
  assert.deepStrictEqual(JSON.parse(low.stage).rim, ["G2"]);
  assert.deepStrictEqual(JSON.parse(low.stage).bottom, ["A2", "B2"]);
  assert.deepStrictEqual(JSON.parse(low.stage).angles.bottom, [270, 100]);
  const alone = run([["ding", "D3"], ["bottom", "A2"], ["bottom", "B2", 100], ["bottom", "C3"]]);
  assert.deepStrictEqual(alone.log, ["ok", "ok", "ok", "NO_ROOM"], "the free note after a pin is refused");
  assert.deepStrictEqual(JSON.parse(alone.stage).bottom, ["A2", "B2"], "the refusal changed nothing");
});

test("RCF-15: over 14 dings, every tap order and angle choice, a fifth is never refused late, a remove never refused, and every refusal leaves the model as it was", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(RCF15_SCAN({ dings: RCF15_DINGS, pool: ["A2", "B2", "C3", "D3", "E3", "G3"], width: 4, depth: 3, angles: [0, 100, 200, 135] })));
  assert.deepStrictEqual(r.late, [], "late refusals: " + r.lateTotal);
  assert.deepStrictEqual(r.removeRefused, [], "refused removes");
  assert.deepStrictEqual(r.bad, [], "refusals that changed the model or carried another code: " + r.badTotal);
  assert.ok(r.committed > 1000, "the walk reached the commit: " + r.committed);
  assert.deepStrictEqual(Object.keys(r.codes).filter((c) => c !== "ok" && c !== "NO_ROOM"), [], "every trial commit is ok or NO_ROOM: " + JSON.stringify(r.codes));
});

test("RCF-15: a pan-type switch back to a stage that cannot commit is refused for NO_ROOM only, with both stages as they were", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF15_RUN);
  const r = plain(a.get(`(() => {
    const m = __rcf15([["ding", "F3"], ["bottom", "B2", 135], ["bottom", "A3"]]).m;
    m.stage = { ...m.stage, bottom: [...m.stage.bottom, "G3"], angles: { bottom: [135, null, 100] } };
    const neo = editorPanType(m, "neotone");
    const neoDinged = editorReplaceDing(neo.value, "F3").value;
    const before = JSON.stringify(neoDinged);
    const back = editorPanType(neoDinged, "standard");
    return { neo: neo.ok, ok: back.ok, code: back.code, same: JSON.stringify(neoDinged) === before, notice: back.notice };
  })()`));
  assert.strictEqual(r.neo, true);
  assert.strictEqual(r.ok, false, "refused: " + JSON.stringify(r));
  assert.strictEqual(r.code, "NO_ROOM");
  assert.strictEqual(r.same, true, "the Neotone stage and the parked Standard stage are untouched");
});

test("RCF-15: moving a staged bottom note keeps its exact accepted angle or refuses atomically", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(`(() => {
    const pool = ["A2", "B2", "C3", "E3"], ANG = [undefined, 100, 200, 135], out = { moves: 0, accepted: 0, refused: 0, bad: [], changed: 0 };
    for (const ding of ["D3", "F3"]) {
      const walk = (m, path, d) => {
        const st = editorStageOf(m);
        const keep = JSON.stringify(m);
        if (st.bottom.length >= 2) for (let i = 0; i < st.bottom.length; i++) for (let ang = 0; ang < 360; ang += 30) {
          const plan = editorDropPlan(m, { from: "pan", ref: { ring: "bottom", i } }, { kind: "spot", ring: "bottom", angle: ang });
          if (!plan.step) continue;
          out.moves++;
          const res = plan.step(m);
          if (!res.ok) {
            out.refused++;
            if (res.code !== "NO_ROOM" && out.bad.length < 5) out.bad.push(ding + path + " " + i + "->" + ang + " " + res.code);
          } else {
            out.accepted++;
            const placed = editorStageOf(res.value);
            if (placed.angles?.bottom?.[i] !== ang && out.bad.length < 5)
              out.bad.push(ding + path + " " + i + "->" + ang + " moved to " + placed.angles?.bottom?.[i]);
          }
          if (JSON.stringify(m) !== keep) out.changed++;
        }
        if (d < 3) for (const b of pool.filter((x) => x !== ding)) if (!st.bottom.includes(b)) for (const g of ANG) { const q = editorPlace(m, "bottom", b, g); if (q.ok && editorIsEmpty(q.value)) walk(q.value, path + " " + b + "@" + g, d + 1); }
      };
      walk(editorReplaceDing(editorEmptyModel(), ding).value, "", 0);
    }
    return out;
  })()`));
  assert.ok(r.moves > 1000, "the drags ran: " + r.moves);
  assert.ok(r.accepted > 1000 && r.refused > 0, "both accepted and crowded moves were tried");
  assert.deepStrictEqual(r.bad, []);
  assert.strictEqual(r.changed, 0);
});

const RCF16_RUN = `globalThis.__rcf16 = (ops) => { let m = editorEmptyModel(); const log = [];
  for (const [k, ...a] of ops) { const q = k === "ding" ? editorReplaceDing(m, a[0]) : k === "rm" ? editorRemove(m, a[0], a[1]) : editorPlace(m, k, ...a); log.push(q.ok ? "ok" : q.code); if (q.ok) m = q.value; }
  return { log, m }; }; true`;

// A lockstep walk of staged bottom pushes and removes. Per state: the fifth after a remove must commit
// (a late refusal is NO_ROOM after setting the Ding), a remove is never
// refused, the non-strict preview pins the angles the commit gets, every preview field's hit ref names the
// drawn note, and each clear is minimal under the settle-only rule. A newly selected Ding
// can refuse a draft before those checks and must leave it intact.
const RCF16_SCAN = (cfg) => `(() => {
  const cfg = ${JSON.stringify(cfg)};
  const PCS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const midi = (n) => editorNameEntry(n, "bottom")[2];
  const nameOf = (x) => PCS[x % 12] + (Math.floor(x / 12) - 1);
  const out = { states: 0, removes: 0, cleared: 0, late: [], removeRefused: [], mismatch: [], hitBad: [], hits: 0, throws: 0, noGeom: 0, nonMinimal: [], promoted: [], rimInnerRm: 0, dingSet: 0, dingRefused: [], strictFailPost: 0 };
  const pinned = (m, fields) => { const st = editorStageOf(m); const names = (st.angles?.bottom || []).map((g, k) => (g === null ? null : st.bottom[k])).filter(Boolean);
    return ringIds(fields, "bottom").map((id) => [fields[id][0] + fields[id][1], fields[id][4]]).filter(([n]) => names.includes(n)).sort().join(); };
  const pinCount = (m) => (editorStageOf(m).angles?.bottom || []).filter((x) => x !== null).length;
  const hitCheck = (m) => { const g = editorGhostSolve(m); if (!g.ok) return; const v = g.value;
    if (!v.geom) { out.noGeom++; return; }
    for (const id of Object.keys(v.fields)) { const f = v.fields[id]; if (f[3] === "ding") continue; const a = f[4] * Math.PI / 180;
      let ref; try { ref = editorHitAt(v, [v.geom[f[3]] * Math.cos(a), v.geom[f[3]] * Math.sin(a)], null, m); } catch (e) { out.throws++; continue; }
      if (ref.kind !== "note") continue; out.hits++;
      const nm = editorNames(m, ref.ring)[ref.i]; if (nm !== f[0] + f[1] && out.hitBad.length < 5) out.hitBad.push(f[0] + f[1] + " hit as " + nm); } };
  for (const ding of cfg.dings) {
    const pool = cfg.pool.filter((b) => b !== ding);
    const fifth = nameOf(midi(ding) + 7);
    const seen = new Set();
    const afterRemove = (m, path, ring) => {
      const q = editorPlace(m, "rim", fifth);
      if (!q.ok && q.code === "NO_ROOM" && out.late.length < 5) out.late.push(path + " => " + q.reason);
      if (q.ok && !editorIsEmpty(q.value)) {
        const ns = editorGhostSolve(m);
        const sol = editorSolve(q.value);
        if (ns.ok && sol.ok && pinned(m, ns.value.fields) !== pinned(m, sol.value.fields) && out.mismatch.length < 5) out.mismatch.push(path);
      }
      if (!editorGhostSolve(m, true).ok) out.strictFailPost++;
    };
    const walk = (m, path, depth) => {
      const key = JSON.stringify(m.stage); if (seen.has(key)) return; seen.add(key);
      out.states++;
      hitCheck(m);
      const st = editorStageOf(m);
      st.bottom.forEach((n, i) => {
        out.removes++;
        const q = editorRemove(m, "bottom", i);
        if (!q.ok) { if (out.removeRefused.length < 5) out.removeRefused.push(path + " rm " + n); return; }
        const pre = editorClone(st); pre.bottom.splice(i, 1); if (pre.angles?.bottom) { pre.angles.bottom.splice(i, 1); editorStageTidyAngles(pre); }
        const got = (pre.angles?.bottom || []).filter((x) => x !== null).length - pinCount(q.value);
        if (got > 0) out.cleared++;
        if (cfg.minimal && pre.angles?.bottom) {
          const pins = pre.angles.bottom.map((x, k) => (x === null ? -1 : k)).filter((k) => k >= 0);
          let best = pins.length;
          for (let mask = 0; mask < (1 << pins.length); mask++) { const t = editorClone(pre); let c = 0; pins.forEach((k, j) => { if (mask >> j & 1) { t.angles.bottom[k] = null; c++; } }); if (c >= best) continue; editorStageTidyAngles(t); if (editorStageSettle(m, t).code !== "NO_ROOM") best = c; }
          if (got !== best && out.nonMinimal.length < 5) out.nonMinimal.push(path + " rm " + n + " cleared " + got + " best " + best);
          const after = editorStageOf(q.value).angles?.bottom || [];
          after.forEach((x) => { if (x !== null && !(pre.angles?.bottom || []).includes(x) && out.promoted.length < 5) out.promoted.push(path + " rm " + n + " gained " + x); });
        }
        if (editorIsEmpty(q.value)) { afterRemove(q.value, path + " rm " + n); hitCheck(q.value); walk(q.value, path + " rm " + n, depth + 1); }
      });
      if (cfg.ringInner) { st.rim.forEach((n, i) => { out.rimInnerRm++; if (!editorRemove(m, "rim", i).ok) out.removeRefused.push(path + " rm rim " + n); }); st.inner.forEach((n, i) => { out.rimInnerRm++; if (!editorRemove(m, "inner", i).ok) out.removeRefused.push(path + " rm inner " + n); }); }
      if (depth < cfg.depth) for (const b of pool) if (!st.bottom.includes(b)) for (const g of cfg.angles) {
        const q = editorPlace(m, "bottom", b, g === null ? undefined : g);
        if (q.ok && editorIsEmpty(q.value)) walk(q.value, path + " " + b + "@" + g, depth + 1);
      }
    };
    walk(editorReplaceDing(editorEmptyModel(), ding).value, "(" + ding + ")", 0);
    if (cfg.dingUnset) {
      const tryDing = (m, path) => {
        out.dingSet++;
        const before = JSON.stringify(m);
        const done = editorReplaceDing(m, ding);
        if (!done.ok && (done.code !== "NO_ROOM" || JSON.stringify(m) !== before) && out.dingRefused.length < 5)
          out.dingRefused.push(path + " ding " + ding + " => " + done.code);
      };
      const wk = (m, path, depth) => {
        const st = editorStageOf(m);
        st.bottom.forEach((n, i) => { const q = editorRemove(m, "bottom", i); if (!q.ok) { out.removeRefused.push(path + " rm " + n); return; }
          if (editorIsEmpty(q.value)) tryDing(q.value, path + " rm " + n); });
        for (const ring of ["rim", "inner"]) st[ring].forEach((n, i) => { out.rimInnerRm++; const q = editorRemove(m, ring, i); if (!q.ok) { out.removeRefused.push(path + " rm " + ring + " " + n); return; }
          if (editorIsEmpty(q.value)) tryDing(q.value, path + " rm " + ring + " " + n); });
        if (depth < cfg.dingUnset) for (const [ring, n] of [["rim", "E4"], ["rim", "A4"], ["inner", "F5"]]) if (!st.rim.includes(n) && !st.inner.includes(n)) { const q = editorPlace(m, ring, n); if (q.ok && editorIsEmpty(q.value)) wk(q.value, path + " " + ring + " " + n, depth + 1); }
        if (depth < cfg.dingUnset) for (const b of pool) if (!st.bottom.includes(b)) for (const g of cfg.angles) { const q = editorPlace(m, "bottom", b, g === null ? undefined : g); if (q.ok && editorIsEmpty(q.value)) wk(q.value, path + " " + b + "@" + g, depth + 1); }
      };
      wk(editorEmptyModel(), "(unset " + ding + ")", 0);
    }
  }
  return out;
})()`;

test("RCF-16: remove the 270 note and the fifth still commits", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF16_RUN);
  const r = plain(a.get(`(() => { const r = __rcf16([["ding", "D3"], ["bottom", "A2"], ["bottom", "B2"], ["bottom", "C3"], ["bottom", "E3", 200], ["rm", "bottom", 0], ["rim", "A3"]]);
    return { log: r.log, empty: editorIsEmpty(r.m) }; })()`));
  assert.deepStrictEqual(r.log, ["ok", "ok", "ok", "ok", "ok", "ok", "ok"], "the remove and the fifth are both accepted: " + r.log);
  assert.strictEqual(r.empty, false, "the fifth committed");
  const pins = plain(a.get(`(() => { const r = __rcf16([["ding", "D3"], ["bottom", "A2"], ["bottom", "B2"], ["bottom", "C3"], ["bottom", "E3", 200], ["rm", "bottom", 0]]); const st = editorStageOf(r.m); return { bottom: st.bottom, angles: st.angles?.bottom || null }; })()`));
  assert.strictEqual(pins.angles, null, "the pin that would have refused the fifth is cleared: " + JSON.stringify(pins));
});

test("RCF-16: a pin the commit keeps is kept, and the preview shows the angles the commit gets", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF16_RUN);
  const r = plain(a.get(`(() => {
    const run = __rcf16([["ding", "D3"], ["bottom", "A2"], ["bottom", "E3", 135], ["bottom", "B2"], ["bottom", "C3", 200], ["rm", "bottom", 0]]);
    const m = run.m, st = editorStageOf(m);
    const strict = editorGhostSolve(m, true), pre = editorGhostSolve(m);
    const q = editorPlace(m, "rim", "A3");
    const sol = q.ok && !editorIsEmpty(q.value) ? editorSolve(q.value) : null;
    const angs = (fields) => ringIds(fields, "bottom").map((id) => fields[id][0] + fields[id][1] + "@" + fields[id][4]).sort();
    const pinnedOf = (fields) => angs(fields).filter((s) => /^(E3|C3)@/.test(s));
    let thrown = null; try { editorHitAt(pre.value, [0, 0], null, m); } catch (e) { thrown = String(e); }
    return { log: run.log, angles: st.angles?.bottom, bottom: st.bottom, strictOk: strict.ok, preOk: pre.ok, geom: !!(pre.ok && pre.value.geom), thrown,
      committed: !!sol, preview: pre.ok ? pinnedOf(pre.value.fields) : null, commit: sol && sol.ok ? pinnedOf(sol.value.fields) : null };
  })()`));
  assert.deepStrictEqual(r.log.slice(1), ["ok", "ok", "ok", "ok", "ok"], "every step accepted: " + r.log);
  assert.deepStrictEqual(r.angles, [135, null, 200], "both pins kept: " + JSON.stringify(r));
  assert.strictEqual(r.strictOk, false, "the strict ghost cannot show this state");
  assert.strictEqual(r.preOk, true);
  assert.strictEqual(r.geom, true, "the preview carries geom");
  assert.strictEqual(r.thrown, null, "editorHitAt on the preview: " + r.thrown);
  assert.strictEqual(r.committed, true);
  assert.deepStrictEqual(r.preview, r.commit, "the preview pins the angles the commit gets");
});

test("RCF-16: preview fallback hits the drawn underside note", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF16_RUN);
  const result = plain(a.get(`(() => {
    const { m, log } = __rcf16([
      ["ding", "D3"], ["bottom", "B2"], ["bottom", "A2"],
      ["bottom", "C3"], ["bottom", "E3", 200], ["rm", "bottom", 2],
    ]);
    const strict = editorGhostSolve(m, true);
    const preview = editorGhostSolve(m);
    if (!preview.ok || !preview.value.geom) {
      return { log, strict: strict.ok, geometry: false };
    }

    const { fields, geom } = preview.value;
    const names = editorNames(m, "bottom");
    const hits = ringIds(fields, "bottom").map(id => {
      const field = fields[id];
      const radians = field[4] * Math.PI / 180;
      const center = [geom.bottom * Math.cos(radians), geom.bottom * Math.sin(radians)];
      const ref = editorHitAt(preview.value, center, null, m);
      return [field[0] + field[1], ref.kind === "note" && ref.ring === "bottom" ? names[ref.i] : null];
    });
    hits.sort((left, right) => left[0].localeCompare(right[0]));
    return { log, strict: strict.ok, geometry: true, hits };
  })()`));

  assert.deepStrictEqual(result.log, ["ok", "ok", "ok", "ok", "ok", "ok"], "Ding, placements and removal succeed");
  assert.strictEqual(result.strict, false, "the strict preview cannot draw this draft");
  assert.strictEqual(result.geometry, true, "the fallback draws the draft with geometry");
  assert.deepStrictEqual(result.hits, [["A2", "A2"], ["B2", "B2"], ["E3", "E3"]],
    "each drawn underside note resolves to its own pitch");
});

test("RCF-16: every preview field's hit ref names the drawn note", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(RCF16_SCAN({ dings: ["D3", "F3", "E3"], pool: ["A2", "B2", "C3", "D3", "E3", "G3"], depth: 5, angles: [null, 100, 200, 135] })));
  assert.ok(r.hits > 10000, "hit probes ran: " + r.hits);
  assert.deepStrictEqual(r.hitBad, [], "drawn note and hit ref disagree");
  assert.strictEqual(r.noGeom, 0, "every preview has geom");
  assert.strictEqual(r.throws, 0, "editorHitAt never throws on a preview");
  assert.ok(r.strictFailPost > 100, "states the strict ghost cannot show were reached: " + r.strictFailPost);
});

test("RCF-16: over 14 dings and every push and remove path to depth 5, a remove is never refused, no refusal comes late, and preview equals commit", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(RCF16_SCAN({ dings: RCF15_DINGS, pool: ["A2", "B2", "C3", "D3", "E3", "G3"], depth: 5, angles: [null, 100, 200, 135], ringInner: true, dingUnset: 3 })));
  assert.deepStrictEqual(r.late, [], "late refusals once the Ding is set");
  assert.deepStrictEqual(r.dingRefused, [], "new Ding refusals are atomic and report NO_ROOM");
  assert.deepStrictEqual(r.removeRefused, [], "refused removes");
  assert.deepStrictEqual(r.mismatch, [], "preview and commit disagree on a pinned angle");
  assert.ok(r.cleared >= 1000, "removes that cleared a pin: " + r.cleared);
  assert.ok(r.dingSet > 100, "ding-unset removes reached a ding set: " + r.dingSet);
  assert.ok(r.rimInnerRm > 100, "rim and inner removes ran: " + r.rimInnerRm);
});

// A staged push is accepted exactly when the commit the stage must later reach accepts it
// (editorStageEdit, i.e. settle plus trial); the tap-order strict ghost refuses nothing.
const RCF5_SCAN = (cfg) => `(() => {
  const cfg = ${JSON.stringify(cfg)};
  const PCS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const midi = (n) => editorNameEntry(n, "bottom")[2];
  const nameOf = (x) => PCS[x % 12] + (Math.floor(x / 12) - 1);
  const out = { states: 0, pushes: 0, refused: 0, strictOnly: 0, late: [], removeRefused: [], previewBad: 0, noGeom: 0, throws: 0, hits: 0, hitBad: [], ex: [] };
  const hitCheck = (m) => { const g = editorGhostSolve(m); if (!g.ok) { out.previewBad++; return; } const v = g.value;
    if (!v.geom) { out.noGeom++; return; }
    for (const id of Object.keys(v.fields)) { const f = v.fields[id]; if (f[3] === "ding") continue; const a = f[4] * Math.PI / 180;
      let ref; try { ref = editorHitAt(v, [v.geom[f[3]] * Math.cos(a), v.geom[f[3]] * Math.sin(a)], null, m); } catch (e) { out.throws++; continue; }
      if (ref.kind !== "note") continue; out.hits++;
      const nm = editorNames(m, ref.ring)[ref.i]; if (nm !== f[0] + f[1] && out.hitBad.length < 5) out.hitBad.push(f[0] + f[1] + " hit as " + nm); } };
  for (const ding of cfg.dings) {
    const pool = cfg.pool.filter((b) => b !== ding);
    const fifth = nameOf(midi(ding) + 7);
    const seen = new Set();
    const walk = (m, path, d) => {
      const key = JSON.stringify(m.stage); if (seen.has(key)) return; seen.add(key); out.states++;
      hitCheck(m);
      const st = editorStageOf(m);
      const f = editorPlace(m, "rim", fifth);
      if (!f.ok && f.code === "NO_ROOM" && out.late.length < 5) out.late.push(path + " => " + f.reason);
      for (const b of pool) if (!st.bottom.includes(b)) for (const g of cfg.angles) { const ang = g === null ? undefined : g;
        const q = editorPlace(m, "bottom", b, ang); out.pushes++;
        if (!q.ok) {
          out.refused++;
          const trial = editorStageEdit(m, (s) => editorStagePush(s, "bottom", b, ang));
          if (trial.ok) {
            out.strictOnly++;
            if (out.ex.length < 4) out.ex.push(path + " +" + b + "@" + g);
          }
        }
        else if (editorIsEmpty(q.value) && d < cfg.depth) walk(q.value, path + " " + b + "@" + g, d + 1); }
      if (d < cfg.depth) st.bottom.forEach((n, i) => { const q = editorRemove(m, "bottom", i); if (!q.ok) { if (out.removeRefused.length < 5) out.removeRefused.push(path + " rm " + n); } else if (editorIsEmpty(q.value)) walk(q.value, path + " rm " + n, d + 1); });
    };
    walk(editorReplaceDing(editorEmptyModel(), ding).value, "(" + ding + ")", 0);
  }
  return out;
})()`;

test("RCF-F5: a staged push the commit accepts is accepted, and its pins are kept through the commit", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF16_RUN);
  const r = plain(a.get(`(() => {
    const one = __rcf16([["ding", "D3"], ["bottom", "A2"], ["bottom", "E3", 135], ["bottom", "B2"], ["bottom", "C3", 200], ["rm", "bottom", 0], ["bottom", "A2"]]);
    const two = __rcf16([["ding", "D3"], ["bottom", "E3", 135], ["bottom", "B2"], ["bottom", "C3", 200]]);
    const fin = (run) => { const q = editorPlace(run.m, "rim", "A3"); const sol = q.ok && !editorIsEmpty(q.value) ? editorSolve(q.value) : null;
      const angs = sol && sol.ok ? ringIds(sol.value.fields, "bottom").map((id) => sol.value.fields[id][0] + sol.value.fields[id][1] + "@" + sol.value.fields[id][4]).sort() : null;
      return { fifth: q.ok, angs }; };
    return { one: one.log, oneAngles: editorStageOf(one.m).angles?.bottom, oneFinal: fin(one), two: two.log, twoAngles: editorStageOf(two.m).angles?.bottom, twoFinal: fin(two) };
  })()`));
  assert.deepStrictEqual(r.one.slice(1), ["ok", "ok", "ok", "ok", "ok", "ok"], "remove then a free A2 accepted: " + r.one);
  assert.deepStrictEqual(r.two.slice(1), ["ok", "ok", "ok"], "push-only C3 accepted: " + r.two);
  assert.deepStrictEqual(r.twoAngles, [135, null, 200], "the pins stay as tapped");
  assert.strictEqual(r.twoFinal.fifth, true, "the fifth commits");
  assert.ok(r.twoFinal.angs.includes("E3@135") && r.twoFinal.angs.includes("C3@200"), "the commit keeps both pins: " + r.twoFinal.angs);
  assert.strictEqual(r.oneFinal.fifth, true, "the fifth commits after the remove path");
  assert.ok(r.oneAngles.includes(135), "the remove path keeps its pin: " + r.oneAngles);
});

for (let g = 0; g < 4; g++) {
  test(`RCF-F5: staged push agrees with the staged commit over every state, and the preview of every new state hit-names its drawn note (group ${g + 1} of 4)`, () => {
    const a = app();
    asSession(a, "new");
    const dings = RCF15_DINGS.filter((_, k) => k % 4 === g);
    const r = plain(a.get(RCF5_SCAN({ dings, pool: ["A2", "B2", "C3", "D3", "E3", "G3"], depth: 5, angles: [null, 100, 200, 135] })));
    assert.ok(r.pushes > 5000, "pushes tried: " + r.pushes);
    assert.ok(r.refused > 100, "refusals exist (the settle still refuses): " + r.refused);
    assert.strictEqual(r.strictOnly, 0, "pushes refused although the commit accepts them: " + JSON.stringify(r.ex));
    assert.deepStrictEqual(r.late, [], "late refusals at the fifth");
    assert.deepStrictEqual(r.removeRefused, [], "refused removes");
    assert.strictEqual(r.previewBad, 0, "preview not ok");
    assert.strictEqual(r.noGeom, 0, "preview without geom");
    assert.strictEqual(r.throws, 0, "editorHitAt throws");
    assert.deepStrictEqual(r.hitBad, [], "drawn note and hit ref disagree");
    assert.ok(r.hits > 1000, "hit probes ran: " + r.hits);
  });
}

test("RCF-F5: fallback preview keeps hit geometry for a pinned bottom note", () => {
  const a = app();
  asSession(a, "new");
  a.run(`const focusedGhostCase = (() => {
    let model = editorReplaceDing(editorEmptyModel(), "C3").value;
    const accepted = [];
    for (const [note, angle] of [["A2"], ["B2"], ["D3"], ["G3", 100], ["E3"]]) {
      const next = editorPlace(model, "bottom", note, angle);
      accepted.push(next.ok);
      if (next.ok) model = next.value;
    }
    return { model, accepted, strict: editorGhostSolve(model, true), preview: editorGhostSolve(model) };
  })()`);
  assert.deepStrictEqual(plain(a.get("focusedGhostCase.accepted")), [true, true, true, true, true],
    "all five bottom placements are accepted");
  assert.strictEqual(a.get("focusedGhostCase.strict.ok"), false, "strict preview must need the fallback");
  assert.strictEqual(a.get("focusedGhostCase.preview.ok"), true, "the fallback preview succeeds");
  assert.ok(a.get("focusedGhostCase.preview.value.geom"), "fallback preview is missing hit geometry");

  const pin = plain(a.get(`(() => {
    const { model, preview } = focusedGhostCase;
    const value = preview.value;
    const field = Object.values(value.fields).find(f => f[0] + f[1] === "G3");
    if (!field) return null;
    const radians = field[4] * Math.PI / 180;
    const radius = value.geom.bottom;
    const hit = editorHitAt(value, [radius * Math.cos(radians), radius * Math.sin(radians)], null, model);
    const name = hit.kind === "note" ? editorNames(model, hit.ring)[hit.i] : null;
    return { angle: field[4], kind: hit.kind, ring: hit.ring, name };
  })()`));
  assert.deepStrictEqual(pin, { angle: 100, kind: "note", ring: "bottom", name: "G3" });
});

const RCF6_ANGLES = `
  const drawn = (m) => { const g = editorGhostSolve(m); return g.ok ? Object.values(g.value.fields).filter((f) => f[3] === "bottom").map((f) => f[0] + f[1] + "@" + Math.round(f[4])) : null; };
  const want = (m) => { const st = editorStageOf(m); return (st.angles?.bottom || []).map((x, i) => (x === null || x === undefined ? null : st.bottom[i] + "@" + x)).filter(Boolean); };`;

const RCF6_PROBE = (pinned) => `(() => {
  ${RCF6_ANGLES}
  let m = editorEmptyModel(); const log = [];
  for (const [n, g] of [["A2", undefined], ["B2", undefined], [${JSON.stringify(pinned)}, 135], ["C3", undefined]]) {
    const q = editorPlace(m, "bottom", n, g); log.push(q.ok ? "ok" : "NO");
    if (q.ok) m = q.value;
  }
  return { log, want: want(m), drawn: drawn(m) };
})()`;

const RCF6_SCAN = `(() => {
  editorSession = { kind: "new" };
  ${RCF6_ANGLES}
  const walk = { states: 0, bad: [] }, seen = new Set();
  const go = (mm, p, d) => { const k = JSON.stringify(mm.stage); if (seen.has(k)) return; seen.add(k); walk.states++;
    const st = editorStageOf(mm);
    if (st.angles) { const d0 = drawn(mm), w0 = want(mm); if (!d0 || w0.some((w) => !d0.includes(w))) { if (walk.bad.length < 4) walk.bad.push(p + " want " + w0 + " drawn " + d0); } }
    if (d >= 4) return;
    for (const b of ["A2", "B2", "C3", "D3", "E3", "G3", "F3"]) if (!st.bottom.includes(b)) for (const g of [undefined, 100, 135, 200, 270]) { const q = editorPlace(mm, "bottom", b, g); if (q.ok && editorIsEmpty(q.value)) go(q.value, p + " " + b + "@" + g, d + 1); } };
  go(editorEmptyModel(), "(no ding)", 0);
  return walk;
})()`;

// The scan always starts from the same empty draft, independent of the named pin.
let rcf6Walk;
for (const pinned of ["D3", "E3", "G3"]) {
  test(`RCF-F6: with no ding set, the preview draws every pinned bottom note at its stored angle (${pinned} at 135)`, () => {
    const a = app();
    asSession(a, "new");
    const r = plain(a.get(RCF6_PROBE(pinned)));
    const walk = rcf6Walk ??= plain(app().get(RCF6_SCAN));
    assert.deepStrictEqual(r.log, ["ok", "ok", "ok", "ok"], "all four taps accepted: " + r.log);
    assert.ok(r.want.includes("A2@270") && r.want.includes(pinned + "@135"), "pins stored: " + r.want);
    assert.ok(r.drawn && r.want.every((w) => r.drawn.includes(w)), "drawn at pin: want " + r.want + " drawn " + r.drawn);
    assert.deepStrictEqual(walk.bad, [], "no-ding scan, drawn note off its pin");
    assert.ok(walk.states > 50, "states scanned: " + walk.states);
  });
}

test("RCF-F5: a push the settle refuses is still refused and names the pin", () => {
  const a = app();
  asSession(a, "new");
  a.run(RCF16_RUN);
  const r = plain(a.get(`(() => { const run = __rcf16([["ding", "D3"], ["bottom", "A2", 270], ["bottom", "B2", 100], ["bottom", "C3", 200], ["bottom", "E3", 200]]);
    const st = editorStageOf(run.m); return { log: run.log, bottom: st.bottom }; })()`));
  assert.deepStrictEqual(r.log.slice(1), ["ok", "ok", "ok", "NO_ROOM"], "the fourth note is refused: " + r.log);
  assert.deepStrictEqual(r.bottom, ["A2", "B2", "C3"], "the refusal changed nothing");
  const msg = plain(a.get(`(() => { let m = editorEmptyModel(); for (const [n, g] of [["A2", 270], ["B2", 100], ["C3", 200]]) m = editorPlace(m, "bottom", n, g).value; m = editorReplaceDing(m, "D3").value; return editorPlace(m, "bottom", "E3", 200).reason; })()`));
  assert.match(msg, /E3 has no room at 200 degrees/);
});

test("RCF-16: the clear is minimal and never clears a pin the commit would keep", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(RCF16_SCAN({ dings: ["D3", "F3"], pool: ["A2", "B2", "C3", "E3", "G3"], depth: 5, angles: [null, 100, 200, 135], minimal: true })));
  assert.ok(r.cleared > 100, "clearing removes were checked: " + r.cleared);
  assert.deepStrictEqual(r.nonMinimal, [], "a clear that is not the minimum");
});

test("RCF-16: removing the 270 note promotes no other note to 270", () => {
  const a = app();
  asSession(a, "new");
  const r = plain(a.get(RCF16_SCAN({ dings: ["D3", "F3"], pool: ["A2", "B2", "C3", "E3", "G3"], depth: 4, angles: [null, 100, 200, 135], minimal: true })));
  assert.deepStrictEqual(r.promoted, []);
});

test("Guided circle hit boundaries include the edge and extend only the insertion circle", () => {
  const a = app();
  a.els["editor-pan"] = {};
  const hits = plain(a.get(`(() => {
    const attributes = { cx: 30, cy: -32, r: 10 };
    const marks = [];
    const pan = document.getElementById("editor-pan");
    pan.querySelectorAll = () => marks;
    const circle = { getAttribute: name => attributes[name] };
    const mark = (attribute, dataset) => ({
      classList: { contains: () => false },
      dataset,
      hasAttribute: name => name === attribute,
      querySelector: () => circle
    });
    const insertion = mark("data-insert", { guidedZone: "inner", angle: "120", growth: "true" });
    const replacement = mark("data-replace", { guidedZone: "inner", replace: "2" });
    const rows = [
      [insertion, [0.395, 0.32], 0],
      [insertion, [0.4, 0.32], 0],
      [insertion, [0.405, 0.32], 0],
      [insertion, [0.3, 0.495], 8],
      [insertion, [0.3, 0.5], 8],
      [insertion, [0.3, 0.505], 8],
      [replacement, [0.395, 0.32], 8],
      [replacement, [0.405, 0.32], 8]
    ];
    return rows.map(([target, point, margin]) => {
      marks[0] = target;
      const hit = editorGuidedHit(point, false, true, margin);
      if (!hit) return null;
      return hit.kind === "spot" ? [hit.kind, hit.guidedAngle, hit.locked] : [hit.kind, hit.i];
    });
  })()`));
  const insertion = ["spot", 120, true];
  assert.deepStrictEqual(hits, [
    insertion, insertion, null,
    insertion, insertion, null,
    ["note", 2], null
  ]);
});
