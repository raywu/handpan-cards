((root) => {
  "use strict";

  // The caller supplies the result of the app's authoritative saved-scale read.
  // It may render a readable legacy profile using Standard geometry.
  function exportStandardFallback(read, { encodeShare, decodeShare, materialize }) {
    const deck = read?.value;
    if (read?.ok !== true || !deck?.options?.profile || !deck.geom ||
        deck.geom.place || !deck.chords?.length) {
      return { ok: false, code: "NOT_PLAYABLE_STANDARD_FALLBACK" };
    }

    const { profile, replaces, ...options } = deck.options;
    const encoded = encodeShare({ fields: deck.fields, options });
    if (!encoded?.ok) return { ok: false, code: "FALLBACK_SNAPSHOT_ENCODE_FAILED" };

    const decoded = decodeShare(encoded.value);
    const replay = decoded?.ok ? materialize(decoded.value) : null;
    if (!replay?.ok || JSON.stringify(renderedContent(replay.value)) !==
        JSON.stringify(renderedContent(deck))) {
      return { ok: false, code: "FALLBACK_SNAPSHOT_MISMATCH" };
    }
    return encoded;
  }

  function renderedContent(deck) {
    return [deck.name, deck.fields, deck.geom, deck.colors, deck.degrees, deck.chords];
  }

  const api = { exportStandardFallback };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HPEEmbedSnapshotExport = api;
})(globalThis);
