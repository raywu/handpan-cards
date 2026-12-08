((root) => {
  "use strict";

  const commonJS = typeof module === "object" && module.exports;
  const envelope = commonJS ? require("./embed_snapshot.js") : root.HPEEmbedSnapshot;
  const projection = commonJS ? require("./embed_snapshot_projection.js") : root.HPEEmbedSnapshotProjection;

  function failure(code) {
    return { ok: false, code };
  }

  function identityKey(field) {
    return JSON.stringify(field.slice(0, 4));
  }

  function matchFieldIds(fields, projected) {
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
    const entries = Object.entries(fields);
    if (entries.length !== projected.size) return null;

    const ids = new Map();
    for (const [id, field] of entries) {
      const numericId = Number(id);
      if (!Number.isSafeInteger(numericId) || numericId < 0 || String(numericId) !== id ||
          !Array.isArray(field) || field.length !== 6) return null;
      const key = identityKey(field);
      if (!projected.has(key) || ids.has(key)) return null;
      ids.set(key, numericId);
    }
    return ids;
  }

  function referencesFields(refs, known) {
    if (!Array.isArray(refs) || !refs.length) return false;
    for (const id of refs) {
      if (!known.has(id)) return false;
    }
    return true;
  }

  function attachGeometry(geometry, fieldIds) {
    const keyed = { ...geometry };
    for (const key of ["innerLabels", "place"]) {
      if (Object.hasOwn(geometry, key)) {
        keyed[key] = Object.fromEntries(geometry[key].map(([note, position]) => [
          fieldIds.get(identityKey(note)), position,
        ]));
      }
    }
    return keyed;
  }

  function resolveSnapshot(search, hash, callbacks) {
    const query = envelope.readSnapshotQuery(search);
    if (!query.ok) return query;
    const fragment = envelope.readSnapshotFragment(hash);
    if (!fragment.ok) return fragment;
    const read = projection.readSnapshotProjection(fragment.value.projection);
    if (!read.ok) return read;
    if (typeof callbacks?.decodeShare !== "function" || typeof callbacks.materialize !== "function") {
      return failure("SNAPSHOT_RESOLVER_UNAVAILABLE");
    }

    const [, layout, rows, geometry] = read.value;
    const projected = new Map(rows.map(row => [identityKey(row), row]));

    // Native decoding and deck generation are read-only components. The app's
    // openShare path also persists and selects a deck and must not be used here.
    const decoded = callbacks.decodeShare(fragment.value.share);
    if (!decoded?.ok) return failure("INVALID_SNAPSHOT_SHARE");
    if (!matchFieldIds(decoded.value?.fields, projected)) return failure("SNAPSHOT_FIELDS_MISMATCH");

    const built = callbacks.materialize(decoded.value);
    const deck = built?.value;
    if (!built?.ok || !Array.isArray(deck?.chords) || !deck.chords.length) {
      return failure("UNPLAYABLE_SNAPSHOT_SHARE");
    }
    if (!deck.geom || (deck.geom.place ? "neotone" : "standard") !== layout) {
      return failure("SNAPSHOT_LAYOUT_MISMATCH");
    }
    const ids = matchFieldIds(deck.fields, projected);
    if (!ids) return failure("SNAPSHOT_FIELDS_MISMATCH");
    const fieldIds = new Set(ids.values());
    const chords = [];
    for (const chord of deck.chords) {
      if (!referencesFields(chord?.roots, fieldIds) || !referencesFields(chord.fields, fieldIds)) {
        return failure("INVALID_SNAPSHOT_CHORDS");
      }
      chords.push({ ...chord, roots: chord.roots.slice(), fields: chord.fields.slice() });
    }

    // The overlay changes placement and labels, not the live engine's note IDs
    // or voicings. Keep both selected notes and root highlights on those IDs.
    const playable = {
      name: deck.name,
      colors: { ...deck.colors },
      degrees: { ...deck.degrees },
      fields: Object.fromEntries([...ids].map(([key, id]) => [id, projected.get(key)])),
      geom: attachGeometry(geometry, ids),
      chords,
    };
    const native = projection.projectSnapshotDeck(deck);
    const pinned = projection.projectSnapshotDeck(playable);
    const exact = native.ok && pinned.ok && JSON.stringify(native.value) === JSON.stringify(pinned.value);
    const practicePath = exact ? "/#s=" + fragment.value.share : undefined;
    return { ok: true, value: { ...query.value, deck: playable, ...(practicePath && { practicePath }) } };
  }

  const api = { resolveSnapshot };
  if (commonJS) module.exports = api;
  else root.HPEEmbedSnapshotResolve = api;
})(globalThis);
