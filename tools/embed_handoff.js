((root) => {
  "use strict";

  const commonJS = typeof module === "object" && module.exports;
  const envelope = commonJS ? require("./embed_snapshot.js") : root.HPEEmbedSnapshot;
  const serializer = commonJS ? require("./embed_snapshot_serialize.js") : root.HPEEmbedSnapshotSerialize;
  const PREVIEW_PATH = "/embed/v2/scale-preview/";
  const VALIDATION_ORIGIN = "https://preview.invalid";
  const PRESET_ID = /^builtin\.[a-z0-9]+(?:-[a-z0-9]+)*(?![\s\S])/;
  const REVISION = /^[0-9a-f]{64}$/;

  function failure(code) {
    return { ok: false, code };
  }

  // The app adapter must supply the actual selected view and current authority,
  // never selectedDeck()'s fallback or the preset slot's original ID.
  function inspect(view) {
    if (view?.state === "starting") return failure("EMBED_SELECTION_BUSY");
    if (view?.state === "draft") return failure("EMBED_SELECTION_DRAFT");
    if (view?.state !== "ready" || !Number.isSafeInteger(view.authorityEpoch) ||
        view.authorityEpoch < 0 || !Number.isSafeInteger(view.navigationGeneration) ||
        view.navigationGeneration < 0) return failure("EMBED_SELECTION_UNAVAILABLE");

    const { kind, id } = view.selection ?? {};
    if (typeof id !== "string" || !id || (kind !== "builtin" && kind !== "saved")) {
      return failure("EMBED_SELECTION_UNAVAILABLE");
    }
    const { lang } = view;
    if (typeof lang !== "string") return failure("EMBED_LANGUAGE_INVALID");
    const locale = envelope.readSnapshotQuery("?source=snapshot&lang=" + lang);
    if (!locale.ok || locale.value.lang !== lang) return failure("EMBED_LANGUAGE_INVALID");

    const stamp = [view.authorityEpoch, view.navigationGeneration, lang, kind, id];
    if (kind === "builtin") return { ok: true, value: { kind, id, lang, stamp } };
    const saved = view.saved;
    if (saved?.instanceId !== id || !Number.isSafeInteger(saved.revision) || saved.revision < 1 ||
        saved.read?.ok !== true || !saved.read.value || typeof saved.read.value !== "object") {
      return failure("EMBED_SELECTION_UNAVAILABLE");
    }
    stamp.push(saved.revision);
    return { ok: true, value: { kind, id, lang, stamp, read: saved.read } };
  }

  function currentPair(id, currentRevisions) {
    const key = "builtin." + id;
    if (key.length > 64 || !PRESET_ID.test(key) || !currentRevisions || !Object.hasOwn(currentRevisions, key)) {
      return null;
    }
    const revision = currentRevisions[key];
    return typeof revision === "string" && revision.length === 64 && REVISION.test(revision)
      ? { key, revision } : null;
  }

  function wireFor(view, currentRevisions, snapshotCallbacks) {
    if (view.kind === "builtin") {
      const pair = currentPair(view.id, currentRevisions);
      if (!pair) return failure("EMBED_PRESET_UNAVAILABLE");
      const lang = view.lang === "en" ? "" : "&lang=" + view.lang;
      return { ok: true, value: {
        search: "?source=registry" + lang,
        hash: "#id=" + pair.key + "&rev=" + pair.revision,
        presetRevision: pair.revision,
      } };
    }

    const result = serializer.serializeSnapshot(view.read, { lang: view.lang }, snapshotCallbacks);
    if (!result.ok) return failure(result.code);
    const { search, hash } = result.value;
    const expected = "?source=snapshot" + (view.lang === "en" ? "" : "&lang=" + view.lang);
    if (search !== expected || !envelope.readSnapshotFragment(hash).ok) {
      return failure("EMBED_HANDOFF_INVALID");
    }
    return { ok: true, value: { search, hash } };
  }

  // Call only on an explicit user action. The public URL is released once,
  // immediately before navigation, after re-reading the original authority.
  function prepareEmbedHandoff({ readView, currentRevisions, snapshotCallbacks }) {
    const initial = inspect(readView());
    if (!initial.ok) return initial;
    const view = initial.value;
    const wire = wireFor(view, currentRevisions, snapshotCallbacks);
    if (!wire.ok) return wire;
    const { search, hash, presetRevision } = wire.value;
    const href = PREVIEW_PATH + search + hash;
    const url = new URL(href, VALIDATION_ORIGIN);
    if (url.origin !== VALIDATION_ORIGIN || url.pathname !== PREVIEW_PATH ||
        url.search !== search || url.hash !== hash) return failure("EMBED_HANDOFF_INVALID");

    let claimed = false;
    return { ok: true, value: {
      claim() {
        if (claimed) return failure("EMBED_HANDOFF_STALE");
        claimed = true;
        const latest = inspect(readView());
        if (!latest.ok || !view.stamp.every((part, index) => part === latest.value.stamp[index]) ||
            (view.kind === "builtin" && currentPair(view.id, currentRevisions)?.revision !== presetRevision)) {
          return failure("EMBED_HANDOFF_STALE");
        }
        return { ok: true, value: { href, source: view.kind === "builtin" ? "registry" : "snapshot" } };
      },
    } };
  }

  const api = { prepareEmbedHandoff };
  if (commonJS) module.exports = api;
  else root.HPEEmbedHandoff = api;
})(globalThis);
