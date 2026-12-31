// TRI-124 sharing fixture regenerator: a CommonJS port of the reviewed seal.mjs (node only, no network).
// Usage:
//   node tools/regen_sharing_examples.js --engine <X> --out tests/fixtures/tri124_sharing_examples.json
//   node tools/regen_sharing_examples.js --engine <X> --check tests/fixtures/tri124_sharing_examples.json
// <X> is a `git archive 2da84f7584a60babe564a0a2a4162b7423f40ba1 src tests/helpers tools index.html` tree.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert");

const BASE = "2da84f7584a60babe564a0a2a4162b7423f40ba1";

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const X = opt("--engine"), OUT = opt("--out"), CHECK = opt("--check");
if (!X || (!OUT && !CHECK)) { console.error("usage: --engine <X> (--out <file> | --check <file>)"); process.exit(2); }

const { loadEngine } = require(path.join(path.resolve(X), "tests/helpers/engine.js"));
const HPE = loadEngine(["core", "voicing", "layout", "naming", "select", "share"]);

const fail = (msg) => { console.error("SEAL REFUSED: " + msg); process.exit(1); };
const plain = (v) => JSON.parse(JSON.stringify(v));
const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
const canon = (v) => JSON.stringify(sortKeys(v), null, 2) + "\n";

// ---- options the editor passes (sources: index.html at BASE; see inputs.md) ----
const turnTo = (a) => ((a % 360) + 360) % 360; // index.html turnTo
// index.html editorOrderedGuidedRow + editorGuidedSeatRow
function orderedGuidedRow(ring, count, options) {
  const size = ring === "rim" ? Math.max(7, count) : count;
  const basis = ring === "rim" && size === 7 ? options.anchor ?? "one"
    : ring === "inner" && size < 3 ? "inner" : undefined;
  const grid = HPE.layout.guidedGrid(ring, size, basis);
  const signed = (angle) => turnTo(angle - (ring === "rim" ? 270 : 90) + 180) - 180;
  const seats = grid.map((_, i) => i).sort((a, b) => {
    const l = signed(grid[a]), r = signed(grid[b]);
    const d = Math.abs(l) - Math.abs(r);
    if (Math.abs(d) > 1e-7) return d;
    return ring === "rim" ? l - r : r - l;
  });
  const s = seats.slice(0, count);
  return basis ? { size, seats: s, basis } : { size, seats: s };
}
const ringCount = (fields, ring) => Object.values(fields).filter((f) => f[3] === ring).length;

// Standard: editorCommitText on the empty model (unarranged, no typed seats) ->
// editorLoad options + editorOrderTypedGuides guided rows for rim/inner (caps 12/6),
// then editorCommitName adds `name`; editorCommitOptions returns m.options.
function standardCommitOptions(line, name) {
  const seed = HPE.core.parseSeed(line, { seats: null, angles: null });
  if (!seed.ok) fail("standard parse: " + seed.code);
  if (HPE.core.typedSeats(seed.value)) fail("standard line has typed seats; derivation does not cover it");
  const o = { ...seed.value.options };
  const guided = {};
  for (const [ring, cap] of [["rim", 12], ["inner", 6]]) {
    const n = ringCount(seed.value.fields, ring);
    if (n && n <= cap) guided[ring] = orderedGuidedRow(ring, n, o);
  }
  if (ringCount(seed.value.fields, "bottom")) fail("standard line has bottom notes; derivation does not cover it");
  if (Object.keys(guided).length) o.guided = guided;
  o.name = name;
  return o;
}
// Neotone: editorPanType(empty, "neotone") -> editorWithStage gives profile {id:"paired", rev:3, map: 18 nulls};
// editorCommitText rev-3 branch fills editorProfileFor(fields).map keys into the first free slot of their ring;
// editorCommitOptions keeps {palette: palette || 0, name, profile[, anchor:"between"]}.
function neotoneCommitOptions(line, name) {
  const seed = HPE.core.parseSeed(line, { seats: null, angles: null });
  if (!seed.ok) fail("neotone parse: " + seed.code);
  if (ringCount(seed.value.fields, "inner")) fail("neotone line has inner notes");
  const p = HPE.layout.proposeProfile(seed.value.fields);
  if (!p.ok || p.value.unplaced.length) fail("neotone proposeProfile refused or left notes unplaced");
  const map = Array(18).fill(null);
  for (const key of p.value.map) {
    if (!key || map.includes(key)) continue;
    const start = key[0] === "r" ? 0 : 9;
    const slot = map.findIndex((v, i) => v === null && i >= start && i < start + 9);
    if (slot < 0) fail("neotone slot fill full");
    map[slot] = key;
  }
  const kept = { palette: seed.value.options.palette || 0, name, profile: { id: "paired", rev: 3, map } };
  if (seed.value.options.anchor === "between") kept.anchor = "between";
  return kept;
}

const FAMILIES = [
  { id: "standard", name: "Practice A \u00b7 Standard", line: "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4",
    add: [
      { click: "#strip-add" },
      { click: "#editor-type-standard" },
      { click: "#editor-line" }, { type: "#editor-line", text: "(D3) A3 Bb3 C4 D4 E4 F4 G4 A4" },
      { click: "#editor-name" }, { type: "#editor-name", text: "Practice A \u00b7 Standard" },
      { click: "#editor-save" },
    ], derive: standardCommitOptions },
  { id: "neotone", name: "Practice B \u00b7 Neotone", line: "[Bb2] [C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4",
    add: [
      { click: "#strip-add" },
      { click: "#editor-type-neotone" },
      { click: "#editor-line" }, { type: "#editor-line", text: "[Bb2] [C3] (D3) A3 Bb3 C4 D4 E4 F4 G4 A4" },
      { click: "#editor-name" }, { type: "#editor-name", text: "Practice B \u00b7 Neotone" },
      { click: "#editor-save" },
    ], derive: neotoneCommitOptions },
];

const recordOf = (seed) => ({ v: HPE.share.recordVersion(seed), s: HPE.core.formatSeed(seed.fields), o: seed.options });
function diff(a, b, p = "") {
  if (JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))) return [];
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) => diff(a[k], b[k], p ? p + "." + k : k));
  }
  return [{ path: p, sender: a === undefined ? null : a, recipient: b === undefined ? null : b }];
}

function sealOne(f) {
  const commitOptions = f.derive(f.line, f.name);
  const built = HPE.select.materialize(f.line, commitOptions);
  if (!built.ok) fail(f.id + " materialize: " + (built.code || built.reason));
  const seed = plain({ fields: built.value.fields, options: built.value.options });
  const enc = HPE.share.encode(seed);
  if (!enc.ok) fail(f.id + " encode: " + enc.code);
  const fragment = "#s=" + enc.value;
  const senderRecord = plain(recordOf(seed));
  const decoded = HPE.share.decode(fragment.slice(3));
  if (!decoded.ok) fail(f.id + " decode: " + decoded.code);
  const reenc = HPE.share.encode(decoded.value);
  if (!reenc.ok || reenc.value !== fragment.slice(3)) fail(f.id + " re-encode of decoded is not byte-identical");
  const recipientBuilt = HPE.select.materialize(HPE.core.formatSeed(decoded.value.fields), decoded.value.options);
  if (!recipientBuilt.ok) fail(f.id + " recipient materialize: " + (recipientBuilt.code || recipientBuilt.reason));
  const rseed = plain({ fields: recipientBuilt.value.fields, options: recipientBuilt.value.options });
  const renc = HPE.share.encode(rseed);
  if (!renc.ok || renc.value !== fragment.slice(3)) fail(f.id + " recipient re-encode differs from fragment");
  const recipientRecord = plain(recordOf(rseed));
  const again = HPE.select.materialize(HPE.core.formatSeed(seed.fields), seed.options);
  if (!again.ok) fail(f.id + " formatSeed rematerialize: " + (again.code || again.reason));
  try { assert.deepStrictEqual(plain({ fields: again.value.fields, options: again.value.options }), seed); }
  catch { fail(f.id + " materialize(formatSeed(seed.fields), seed.options) does not reproduce seed"); }
  const dn = decoded.value.options.name;
  if (typeof dn !== "string" || [...dn].length !== [...f.name].length || [...dn].some((c, i) => c.codePointAt(0) !== [...f.name][i].codePointAt(0)))
    fail(f.id + " decoded name differs from sealed name");
  for (const r of [senderRecord, recipientRecord]) if (!(r.v <= HPE.share.GUIDED_RECORD_VERSION)) fail(f.id + " record version above GUIDED_RECORD_VERSION");
  const d = diff(senderRecord, recipientRecord);
  return { id: f.id, name: f.name, add: f.add, commitOptions: plain(commitOptions), seed, fragment, senderRecord, recipientRecord,
    recordDelta: d.length ? d : null, chords: built.value.chords.length };
}

const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(path.join(X, file))).digest("hex");
const pinned = [...fs.readdirSync(path.join(X, "src/engine")).filter((f) => f.endsWith(".js")).sort().map((f) => "src/engine/" + f),
  "tests/helpers/engine.js", "tools/engine_loader.js", "index.html"];
const engineSha = crypto.createHash("sha256").update(pinned.map((f) => sha(f) + "  " + f + "\n").join("")).digest("hex");
const out = { schema: 1, base: BASE, engineSha256: engineSha, examples: FAMILIES.map(sealOne) };
const bytes = canon(out);

if (OUT) { fs.writeFileSync(OUT, bytes); console.log("wrote " + OUT); process.exit(0); }
const have = fs.readFileSync(CHECK, "utf8");
if (have === bytes) { console.log("check OK"); process.exit(0); }
let parsed;
try { parsed = JSON.parse(have); } catch { fail("check: file is not JSON"); }
const want = JSON.parse(bytes);
const bad = [];
for (const k of ["schema", "base", "engineSha256"]) if (JSON.stringify(parsed[k]) !== JSON.stringify(want[k])) bad.push(k);
want.examples.forEach((ex, i) => {
  const got = (parsed.examples || [])[i] || {};
  for (const k of Object.keys(ex)) if (JSON.stringify(sortKeys(got[k])) !== JSON.stringify(sortKeys(ex[k]))) bad.push(`examples[${i}](${ex.id}).${k}`);
});
fail("check mismatch: " + (bad.length ? bad.join(", ") : "bytes differ (formatting)"));
