((root) => {
  "use strict";

  const commonJS = typeof module === "object" && module.exports;
  const envelope = commonJS ? require("./embed_snapshot.js") : root.HPEEmbedSnapshot;
  const projection = commonJS ? require("./embed_snapshot_projection.js") : root.HPEEmbedSnapshotProjection;
  const resolver = commonJS ? require("./embed_snapshot_resolve.js") : root.HPEEmbedSnapshotResolve;
  const fallback = commonJS ? require("./embed_snapshot_export.js") : root.HPEEmbedSnapshotExport;
  const SEED_OPTIONS = ["name", "palette", "parent", "mirror", "mirrorBottom", "anchor", "seats", "angles", "profile", "guided"];
  const PALETTE_KEYS = ["root", "tone", "ga", "gb"];

  function failure(code) {
    return { ok: false, code };
  }

  function readSearch(controls) {
    if (!controls || typeof controls !== "object" || Array.isArray(controls) ||
        Object.keys(controls).some(key => key !== "brand" && key !== "lang")) {
      return failure("INVALID_SNAPSHOT_QUERY");
    }
    // Only known controls reach the query. Native share bytes are written
    // directly in the fragment and do not use form or URI encoding.
    const params = new URLSearchParams({ source: "snapshot" });
    for (const [key, defaultValue] of [["brand", "credit"], ["lang", "en"]]) {
      if (!Object.hasOwn(controls, key)) continue;
      const value = controls[key];
      if (typeof value !== "string") return failure("INVALID_SNAPSHOT_QUERY");
      if (value !== defaultValue) params.set(key, value);
    }
    const search = "?" + params.toString();
    const checked = envelope.readSnapshotQuery(search);
    return checked.ok ? { ok: true, value: search } : checked;
  }

  function encodeProjection(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  function identitiesFor(refs, ids) {
    if (!Array.isArray(refs) || !refs.length) return null;
    const keys = [];
    for (const ref of refs) {
      if (!ids.has(ref)) return null;
      keys.push(ids.get(ref));
    }
    return keys;
  }

  function renderedContent(deck, drawing) {
    if (typeof deck.name !== "string" || !deck.colors || !deck.degrees ||
        !Array.isArray(deck.chords) || !deck.chords.length) return null;
    const colors = [];
    for (const key of PALETTE_KEYS) {
      if (!Object.hasOwn(deck.colors, key)) {
        if (key === "root" || key === "tone") return null;
        continue;
      }
      const color = deck.colors[key];
      if (typeof color !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(color)) return null;
      colors.push([key, color]);
    }
    const degrees = Object.keys(deck.degrees).sort().map(key => [key, deck.degrees[key]]);
    if (degrees.some(([, label]) => typeof label !== "string")) return null;
    const ids = new Map(Object.entries(deck.fields).map(([id, row]) => [Number(id), row.slice(0, 4)]));
    const chords = [];
    for (const chord of deck.chords) {
      const fields = identitiesFor(chord?.fields, ids);
      const roots = identitiesFor(chord?.roots, ids);
      if (!fields || !roots || typeof chord.main !== "string" || typeof chord.sup !== "string" ||
          typeof chord.subtitle !== "string") return null;
      chords.push([chord.main, chord.sup, chord.subtitle, fields, roots]);
    }
    return [deck.name, drawing, colors, degrees, chords];
  }

  function serializeSnapshot(read, controls, callbacks) {
    const search = readSearch(controls ?? {});
    if (!search.ok) return search;
    if (read?.ok !== true || !read.value || typeof read.value !== "object") {
      return failure("INVALID_SNAPSHOT_SOURCE");
    }
    if (typeof callbacks?.encodeShare !== "function" || typeof callbacks.decodeShare !== "function" ||
        typeof callbacks.materialize !== "function") return failure("SNAPSHOT_RESOLVER_UNAVAILABLE");

    const deck = read.value;
    const drawing = projection.projectSnapshotDeck(deck);
    if (!drawing.ok) return drawing;
    const bytes = new TextEncoder().encode(JSON.stringify(drawing.value));
    if (bytes.length > envelope.MAX_PROJECTION_BYTES) return failure("SNAPSHOT_PROJECTION_TOO_LONG");
    const expected = renderedContent(deck, drawing.value);
    if (!expected) return failure("INVALID_SNAPSHOT_SOURCE");

    const sourceOptions = deck.options ?? {};
    if (typeof sourceOptions !== "object" || Array.isArray(sourceOptions)) return failure("INVALID_SNAPSHOT_SOURCE");
    const options = Object.fromEntries(SEED_OPTIONS.filter(key => Object.hasOwn(sourceOptions, key))
      .map(key => [key, sourceOptions[key]]));
    const seed = { fields: deck.fields, options };
    const useFallback = options.profile && !deck.geom.place;
    const encoded = useFallback
      ? fallback.exportStandardFallback({ ok: true, value: { ...deck, options } }, callbacks)
      : callbacks.encodeShare(seed);
    if (!encoded?.ok) return useFallback ? encoded : failure("SNAPSHOT_ENCODE_FAILED");
    if (typeof encoded.value !== "string" || !encoded.value) return failure("SNAPSHOT_ENCODE_FAILED");
    if (encoded.value.length > envelope.MAX_SHARE_LENGTH) return failure("SNAPSHOT_SHARE_TOO_LONG");

    const hash = "#s=" + encoded.value + "&p=" + encodeProjection(bytes);
    const replay = resolver.resolveSnapshot(search.value, hash, callbacks);
    if (!replay.ok) return replay;
    const played = replay.value.deck;
    const replayProjection = projection.projectSnapshotDeck(played);
    const observed = replayProjection.ok ? renderedContent(played, replayProjection.value) : null;
    if (!observed || JSON.stringify(expected) !== JSON.stringify(observed)) return failure("SNAPSHOT_REPLAY_MISMATCH");
    return { ok: true, value: { search: search.value, hash } };
  }

  const api = { serializeSnapshot };
  if (commonJS) module.exports = api;
  else root.HPEEmbedSnapshotSerialize = api;
})(globalThis);
