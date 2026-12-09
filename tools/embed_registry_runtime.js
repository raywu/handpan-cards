((root) => {
  "use strict";

  const commonJS = typeof module === "object" && module.exports;
  const envelope = commonJS ? require("./embed_snapshot.js") : root.HPEEmbedSnapshot;
  const projection = commonJS ? require("./embed_snapshot_projection.js") : root.HPEEmbedSnapshotProjection;
  const { MAX_QUERY_LENGTH } = envelope;
  const MAX_ID_LENGTH = 64;
  const REVISION_LENGTH = 64;
  const MAX_HASH_LENGTH = "#id=&rev=".length + MAX_ID_LENGTH + REVISION_LENGTH;
  const MAX_ARCHIVE_BYTES = 512 * 1024;
  const MAX_RECORDS = 256;
  const REGISTRY_SOURCE = /(^\?|&)source=registry(?=&|$)/;
  const ID = /^(?:builtin|guide)\.[a-z0-9]+(?:-[a-z0-9]+)*(?![\s\S])/;
  const REVISION = /^[0-9a-f]{64}$/;
  const COLOR_KEYS = ["root", "tone", "ga", "gb"];

  function failure(code) {
    return { ok: false, code };
  }

  function isRegistrySource(search) {
    return typeof search === "string" && search.length <= MAX_QUERY_LENGTH &&
      search.startsWith("?") && REGISTRY_SOURCE.test(search);
  }

  function idFits(id) {
    return typeof id === "string" && id.length <= MAX_ID_LENGTH && ID.test(id);
  }

  function revisionFits(revision) {
    return typeof revision === "string" && revision.length === REVISION_LENGTH && REVISION.test(revision);
  }

  function readRegistryQuery(search) {
    if (!isRegistrySource(search)) return failure("INVALID_REGISTRY_QUERY");
    // Both sources have identical locale/brand syntax. The snapshot reader
    // still owns and validates the query rules, including duplicate keys.
    const query = envelope.readSnapshotQuery(search.replace(REGISTRY_SOURCE, "$1source=snapshot"));
    return query.ok ? query : failure("INVALID_REGISTRY_QUERY");
  }

  function readRegistryRequest(search, hash) {
    const query = readRegistryQuery(search);
    if (!query.ok) return query;
    if (typeof hash !== "string" || hash.length > MAX_HASH_LENGTH) return failure("INVALID_REGISTRY_FRAGMENT");
    const match = /^#id=([^&]+)&rev=([^&]+)$/.exec(hash);
    if (!match || match[0] !== hash || !idFits(match[1]) || !revisionFits(match[2])) {
      return failure("INVALID_REGISTRY_FRAGMENT");
    }
    const { lang, brand, practice, linkout, placement, palette, pitchColors } = query.value;
    return { ok: true, value: { id: match[1], revision: match[2], lang, brand,
      ...(practice && { practice }), ...(linkout && { linkout }), ...(placement && { placement }),
      ...(palette && { palette }), ...(pitchColors && { pitchColors }),
    } };
  }

  function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function exactKeys(value, keys) {
    return object(value) && Object.keys(value).length === keys.length &&
      keys.every(key => Object.hasOwn(value, key));
  }

  function textFits(text, minimum = 0) {
    return typeof text === "string" && text.length >= minimum && text.length <= 160 &&
      !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(text);
  }

  function colorsFit(colors) {
    return object(colors) && Object.hasOwn(colors, "root") && Object.hasOwn(colors, "tone") &&
      Object.entries(colors).every(([key, color]) => COLOR_KEYS.includes(key) &&
        typeof color === "string" && color.length === 7 && /^#[a-f0-9]{6}$/i.test(color));
  }

  function degreesFit(degrees) {
    return Array.isArray(degrees) && degrees.length <= 12 &&
      degrees.every((row, index) => Array.isArray(row) && row.length === 2 &&
        Number.isInteger(row[0]) && row[0] >= 0 && row[0] < 12 &&
        (!index || degrees[index - 1][0] < row[0]) && textFits(row[1], 1));
  }

  const pairKey = (id, revision) => id + "@" + revision;
  const identity = field => JSON.stringify(field.slice(0, 4));

  function findIds(refs, fieldIds) {
    if (!Array.isArray(refs) || !refs.length || refs.length > fieldIds.size) return null;
    const ids = refs.map(ref => Array.isArray(ref) && ref.length === 4 ? fieldIds.get(JSON.stringify(ref)) : undefined);
    return ids.includes(undefined) || new Set(ids).size !== ids.length ? null : ids;
  }

  function geoIds(geometry, fieldIds) {
    const keyed = { ...geometry };
    for (const key of ["innerLabels", "place"]) {
      if (Object.hasOwn(geometry, key)) {
        keyed[key] = Object.fromEntries(geometry[key].map(([field, position]) => [
          fieldIds.get(identity(field)), position,
        ]));
      }
    }
    return keyed;
  }

  function materializeBody(body) {
    if (!exactKeys(body, ["schema", "label", "name", "drawing", "colors", "degrees", "cards"]) ||
        body.schema !== 1 || !textFits(body.label, 1) || !textFits(body.name, 1) ||
        !colorsFit(body.colors) || !degreesFit(body.degrees) ||
        !Array.isArray(body.cards) || body.cards.length < 1 || body.cards.length > 3) return null;
    const drawing = projection.readSnapshotProjection(body.drawing);
    if (!drawing.ok) return null;

    const [, , rows, geometry] = drawing.value;
    // Numeric object keys iterate in increasing order. Assign them in the
    // archive's authoritative paint order, then translate every reference.
    const fieldIds = new Map(rows.map((row, id) => [identity(row), id]));
    const numbers = new Set();
    const picks = [];
    for (const card of body.cards) {
      if (!exactKeys(card, ["n", "main", "sup", "subtitle", "notes", "roots"]) ||
          !Number.isSafeInteger(card.n) || card.n < 1 || numbers.has(card.n) ||
          !textFits(card.main, 1) || !textFits(card.sup) || !textFits(card.subtitle)) return null;
      const fields = findIds(card.notes, fieldIds);
      const roots = findIds(card.roots, fieldIds);
      if (!fields || !roots || !roots.every(root => fields.includes(root))) return null;
      numbers.add(card.n);
      picks.push({ number: card.n, chord: { main: card.main, sup: card.sup, subtitle: card.subtitle, fields, roots } });
    }
    const deck = {
      name: body.name, colors: body.colors, degrees: Object.fromEntries(body.degrees),
      fields: Object.fromEntries(rows.entries()), geom: geoIds(geometry, fieldIds),
    };
    return { deck, picks };
  }

  function indexArchive(text) {
    if (typeof text !== "string" || text.length > MAX_ARCHIVE_BYTES ||
        new TextEncoder().encode(text).length > MAX_ARCHIVE_BYTES) return null;
    let archive;
    try {
      archive = JSON.parse(text);
    } catch {
      return null;
    }
    if (!exactKeys(archive, ["schema", "records"]) || archive.schema !== 1 ||
        !Array.isArray(archive.records) || !archive.records.length || archive.records.length > MAX_RECORDS) return null;

    const records = new Map();
    for (const record of archive.records) {
      if (!exactKeys(record, ["id", "revision", "body"]) ||
          !idFits(record.id) || !revisionFits(record.revision)) return null;
      const pair = pairKey(record.id, record.revision);
      const model = materializeBody(record.body);
      if (!model || records.has(pair)) return null;
      records.set(pair, model);
    }
    return records;
  }

  function createResolver(readPackagedArchive, practiceRoutes = {}) {
    let cache;
    return (search, hash) => {
      const request = readRegistryRequest(search, hash);
      if (!request.ok) return request;
      if (cache === undefined) cache = indexArchive(readPackagedArchive());
      if (!cache) return failure("INVALID_PACKAGED_REGISTRY");

      // The generator has checked the canonical digest of every packaged body.
      // This boundary only accepts the pinned ID/revision pair.
      const { id, revision, lang, brand, practice, linkout, placement, palette, pitchColors } = request.value;
      const key = pairKey(id, revision);
      const record = cache.get(key);
      if (!record) return failure("UNKNOWN_REGISTRY_REVISION");
      const path = practiceRoutes[key];
      const practicePath = typeof path === "string" && /^\/scales\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(path) ? path : undefined;
      return { ok: true, value: { ...record, lang, brand, ...(practice && { practice }),
        ...(linkout && { linkout }), ...(practicePath && { practicePath }), ...(placement && { placement }),
        ...(palette && { palette }), ...(pitchColors && { pitchColors }),
      } };
    };
  }

  const api = { isRegistrySource, readRegistryQuery, createResolver };
  if (commonJS) module.exports = api;
  else root.HPEEmbedRegistryRuntime = api;
})(globalThis);
