"use strict";

const { createHash } = require("node:crypto");
const { projectSnapshotDeck, readSnapshotProjection } = require("./embed_snapshot_projection.js");

const SOURCE_ID = /^(?:builtin|guide)\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REVISION = /^[a-f0-9]{64}$/;
const PALETTE = ["root", "tone", "ga", "gb"];

const compare = (left, right) => (left < right ? -1 : Number(left > right));
const object = value => value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, names) => object(value) &&
  Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key));
const idFits = value => typeof value === "string" && value.length <= 64 && SOURCE_ID.test(value);
const revisionFits = value => typeof value === "string" && REVISION.test(value);
const identity = field => JSON.stringify(field.slice(0, 4));
const pair = ({ id, revision }) => id + "@" + revision;
const isText = (value, minimum = 0) => typeof value === "string" && value.isWellFormed() &&
  value.length >= minimum && value.length <= 160 && !/[\u0000-\u001f\u007f]/.test(value);

function requireValid(condition, reason) {
  if (!condition) throw new Error(reason);
}

const supportedSchema = schema => schema === 1 || schema === 2;

// Typed ASCII tree: strings and object keys are UTF-8 bytes, finite numbers
// use big-endian IEEE 754, and arrays retain their exact semantic order.
function canonical(value) {
  if (value === null) return ["null"];
  if (typeof value === "boolean") return ["bool", value];
  if (typeof value === "number") {
    requireValid(Number.isFinite(value), "nonfinite registry number");
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleBE(value === 0 ? 0 : value);
    return ["number", bytes.toString("hex")];
  }
  if (typeof value === "string") {
    requireValid(value.isWellFormed(), "malformed registry UTF-16");
    return ["text", Buffer.from(value).toString("hex")];
  }
  if (Array.isArray(value)) return ["array", value.map(canonical)];
  requireValid(object(value), "non-JSON registry type");
  return ["object", Object.entries(value).map(([key, child]) => [canonical(key)[1], canonical(child)])
    .sort(([left], [right]) => compare(left, right))];
}

function revisionOf(body) {
  return createHash("sha256").update(JSON.stringify(canonical(body))).digest("hex");
}

function validColors(value) {
  return object(value) && Object.hasOwn(value, "root") && Object.hasOwn(value, "tone") &&
    Object.entries(value).every(([key, color]) => PALETTE.includes(key) &&
       typeof color === "string" && /^#[A-Fa-f0-9]{6}$/.test(color));
}

function validDegrees(rows) {
  return Array.isArray(rows) && rows.every((row, index) => Array.isArray(row) && row.length === 2 &&
    Number.isInteger(row[0]) && row[0] >= 0 && row[0] <= 11 &&
    (!index || rows[index - 1][0] < row[0]) && isText(row[1], 1));
}

function checkedRefs(values, known, id) {
  requireValid(Array.isArray(values) && values.length > 0 && values.length <= known.size,
    id + ": invalid chord references");
  const refs = values.map(ref => {
    requireValid(Array.isArray(ref) && ref.length === 4 && known.has(JSON.stringify(ref)),
      id + ": unknown physical chord field");
    return JSON.stringify(ref);
  });
  requireValid(new Set(refs).size === refs.length, id + ": duplicate physical chord field");
  return new Set(refs);
}

function validateBody(body, id, schema) {
  requireValid(exactKeys(body, ["schema", "label", "name", "drawing", "colors", "degrees", "cards"]) &&
    body.schema === schema && isText(body.label, 1) && isText(body.name, 1), id + ": invalid body");
  // Use the geometry schema preserved in the archived tuple. The same
  // historical fields/labels remain valid when the present source changes.
  const drawing = readSnapshotProjection(body.drawing);
  requireValid(drawing.ok, id + ": " + drawing.code);
  const [, , fields] = drawing.value;
  const known = new Set(fields.map(identity));
  requireValid(validColors(body.colors) && validDegrees(body.degrees), id + ": invalid colors or degrees");
  // Full Practice positions fit in unsigned 16-bit zero-based transfer indices.
  const maxCards = schema === 1 ? 3 : 0x10000;
  requireValid(Array.isArray(body.cards) && body.cards.length >= 1 && body.cards.length <= maxCards,
    id + ": invalid card count");
  const numbers = new Set();
  for (const card of body.cards) {
    requireValid(exactKeys(card, ["n", "main", "sup", "subtitle", "notes", "roots"]) &&
      Number.isSafeInteger(card.n) && card.n >= 1 && !numbers.has(card.n) &&
      (schema === 1 || card.n === numbers.size + 1) &&
      isText(card.main, 1) && isText(card.sup) && isText(card.subtitle), id + ": invalid card");
    numbers.add(card.n);
    const notes = checkedRefs(card.notes, known, id);
    const roots = checkedRefs(card.roots, known, id);
    requireValid([...roots].every(ref => notes.has(ref)), id + ": root is outside the voicing");
  }
}

function readArchive(archive, schema = 1) {
  requireValid(supportedSchema(schema) && exactKeys(archive, ["schema", "records"]) && archive.schema === schema &&
    Array.isArray(archive.records) && archive.records.length > 0, "invalid or empty registry archive");
  const records = new Map();
  for (const record of archive.records) {
    requireValid(exactKeys(record, ["id", "revision", "body"]) && idFits(record.id) &&
      revisionFits(record.revision), "invalid registry identity");
    validateBody(record.body, record.id, schema);
    requireValid(revisionOf(record.body) === record.revision, pair(record) + ": digest mismatch");
    const key = pair(record);
    requireValid(!records.has(key), key + ": duplicate archived revision");
    records.set(key, record);
  }
  return records;
}

function recordFor(id, label, deck, picks, schema) {
  requireValid(idFits(id), "invalid registry ID: " + id);
  const projection = projectSnapshotDeck(deck);
  requireValid(projection.ok, id + ": " + projection.code);
  // The pan draws fields in object enumeration order, which affects which
  // marks paint over others. Preserve that order in the public drawing while
  // keeping engine field IDs out of the record.
  const projectedRows = new Map(projection.value[2].map(row => [identity(row), row]));
  projection.value[2] = Object.values(deck.fields).map(row => projectedRows.get(identity(row)));
  const fields = new Map(Object.entries(deck.fields).map(([key, row]) => [Number(key), row.slice(0, 4)]));
  const refs = ids => ids.map(id => fields.get(id));
  const body = {
    schema, label, name: deck.name, drawing: projection.value,
    colors: Object.fromEntries(PALETTE.filter(key => Object.hasOwn(deck.colors, key)).map(key => [key, deck.colors[key]])),
    degrees: Object.entries(deck.degrees).map(([pitch, value]) => [Number(pitch), value])
      .sort(([left], [right]) => left - right),
    cards: picks.map(({ n, main, sup, subtitle, fields, roots }) => ({
      n, main, sup, subtitle, notes: refs(fields), roots: refs(roots),
    })),
  };
  validateBody(body, id, schema);
  return { id, revision: revisionOf(body), body };
}

// Never reads app state, a generic user's URL, or a share collection.
// The caller supplies only canonical app deck and published guide generator data.
function collectSources({ builtins, guides }, schema = 1) {
  requireValid(supportedSchema(schema), "invalid registry schema");
  const sources = new Map();
  const add = record => {
    requireValid(!sources.has(record.id), record.id + ": duplicate source");
    sources.set(record.id, record);
  };
  for (const { deck, picks } of builtins) {
    requireValid(Array.isArray(picks) && picks.every(n => Number.isInteger(n) && n > 0 && n <= deck.chords.length),
      deck.id + ": source chord pick is out of range");
    const cards = schema === 1 ? picks.map(n => ({ ...deck.chords[n - 1], n })) :
      deck.chords.map((chord, index) => ({ ...chord, n: index + 1 }));
    add(recordFor("builtin." + deck.id, deck.name, deck, cards, schema));
  }
  for (const { slug, label, deck, cards } of guides) {
    requireValid(cards.every(card => card.n <= deck.count), slug + ": guide card pick is out of range");
    requireValid(schema === 1 || cards.length === deck.count, slug + ": incomplete Full Practice cards");
    add(recordFor("guide." + slug, label, deck, cards, schema));
  }
  return sources;
}

function planArchive(priorArchive, localArchive, sources, schema = 1) {
  requireValid(supportedSchema(schema), "invalid registry schema");
  const prior = priorArchive === null ? new Map() : readArchive(priorArchive, schema);
  requireValid(priorArchive === null || localArchive !== null, "missing registry archive after adoption");
  const local = localArchive === null ? new Map() : readArchive(localArchive, schema);
  const currentPairs = new Map([...sources.values()].map(record => [pair(record), record]));
  for (const [key, before] of prior) {
    const after = local.get(key);
    requireValid(after && JSON.stringify(canonical(after.body)) === JSON.stringify(canonical(before.body)),
      key + ": previously published revision missing or changed");
  }
  for (const key of local.keys()) {
    requireValid(prior.has(key) || currentPairs.has(key), key + ": record lacks a trusted or current public source");
  }
  const complete = new Map(prior);
  for (const [key, record] of currentPairs) if (!complete.has(key)) complete.set(key, record);
  const archive = { schema, records: [...complete].sort(([left], [right]) => compare(left, right)).map(([, record]) => record) };
  const current = { schema, current: Object.fromEntries([...sources].sort(([left], [right]) => compare(left, right))
    .map(([id, record]) => [id, record.revision])) };
  return { archive, current };
}

function readCurrent(index, archive, schema = 1) {
  requireValid(supportedSchema(schema) && exactKeys(index, ["schema", "current"]) && index.schema === schema && object(index.current) &&
    Object.keys(index.current).length > 0, "invalid current registry index");
  for (const [id, revision] of Object.entries(index.current)) {
    requireValid(idFits(id) && revisionFits(revision) && archive.has(pair({ id, revision })),
      id + ": current registry revision is missing or invalid");
  }
}

function resolveRegistry(validatedArchive, query) {
  if (!exactKeys(query, ["kind", "id", "revision"]) || query.kind !== "registry" ||
      !idFits(query.id) || !revisionFits(query.revision)) return { ok: false, code: "INVALID_REGISTRY_REQUEST" };
  const registered = validatedArchive.get(pair(query));
  return registered ? { ok: true, value: structuredClone(registered.body) }
    : { ok: false, code: "UNKNOWN_REGISTRY_REVISION" };
}

module.exports = { collectSources, planArchive, readArchive, readCurrent, resolveRegistry, revisionOf };
