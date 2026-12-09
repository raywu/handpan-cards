((root) => {
  "use strict";

  const MAX_SHARE_LENGTH = 4096;
  const MAX_PROJECTION_BYTES = 16 * 1024;
  const MAX_PROJECTION_LENGTH = Math.ceil(MAX_PROJECTION_BYTES * 4 / 3);
  const MAX_QUERY_LENGTH = "?source=snapshot&brand=none&lang=zh-Hant&practice=1&placement=above&palette=10&notes=pitch".length;
  const BRANDS = new Set(["credit", "co", "none"]);
  const LOCALES = new Set(["de", "en", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant"]);
  const PALETTES = new Set(Array.from({ length: 10 }, (_, index) => String(index + 1)));
  const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  function failure(code) {
    return { ok: false, code };
  }

  function readSnapshotQuery(search) {
    if (typeof search !== "string" || search.length > MAX_QUERY_LENGTH || !search.startsWith("?")) {
      return failure("INVALID_SNAPSHOT_QUERY");
    }
    const fields = new Map();
    for (const pair of search.slice(1).split("&")) {
      const [key, value, extra] = pair.split("=");
      if (extra !== undefined || !value || fields.has(key) ||
          !["source", "brand", "lang", "practice", "linkout", "placement", "palette", "notes"].includes(key)) {
        return failure("INVALID_SNAPSHOT_QUERY");
      }
      fields.set(key, value);
    }
    const source = fields.get("source");
    const brand = fields.get("brand") ?? "credit";
    const lang = fields.get("lang") ?? "en";
    const practice = fields.get("practice");
    const linkout = fields.get("linkout");
    const placement = fields.get("placement");
    const palette = fields.get("palette");
    const notes = fields.get("notes");
    if (source !== "snapshot" || !BRANDS.has(brand) || !LOCALES.has(lang) ||
        (practice !== undefined && (practice !== "1" || brand !== "none")) ||
        (linkout !== undefined && (linkout !== "1" || brand !== "co")) ||
        (placement !== undefined && placement !== "above" && placement !== "below") ||
        (palette !== undefined && !PALETTES.has(palette)) ||
        (notes !== undefined && notes !== "pitch")) {
      return failure("INVALID_SNAPSHOT_QUERY");
    }
    return { ok: true, value: { source, brand, lang,
      ...(practice && { practice: true }), ...(linkout && { linkout: true }), ...(placement && { placement }),
      ...(palette && { palette: Number(palette) }), ...(notes && { pitchColors: true }),
    } };
  }

  function readProjection(encoded) {
    if (encoded.length > MAX_PROJECTION_LENGTH) return failure("SNAPSHOT_PROJECTION_TOO_LONG");
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return failure("INVALID_SNAPSHOT_BASE64");

    // Unpadded base64url still requires zeroes in the unused tail bits.
    const remainder = encoded.length % 4;
    const tail = BASE64URL.indexOf(encoded.at(-1));
    if (remainder === 1 || (remainder === 2 && tail % 16) || (remainder === 3 && tail % 4)) {
      return failure("INVALID_SNAPSHOT_BASE64");
    }
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    if (binary.length > MAX_PROJECTION_BYTES) return failure("SNAPSHOT_PROJECTION_TOO_LONG");
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    let json;
    try {
      // Leave any BOM in the text so it cannot be mistaken for JSON whitespace.
      json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return failure("INVALID_SNAPSHOT_UTF8");
    }
    try {
      // The next adapter owns tuple shape, version and seed/geometry parity.
      return { ok: true, value: JSON.parse(json) };
    } catch {
      return failure("INVALID_SNAPSHOT_JSON");
    }
  }

  function readSnapshotFragment(hash) {
    const seedPrefix = "#s=";
    const projectionPrefix = "&p=";
    const limit = seedPrefix.length + MAX_SHARE_LENGTH + projectionPrefix.length + MAX_PROJECTION_LENGTH;
    if (typeof hash !== "string" || !hash.startsWith(seedPrefix)) return failure("INVALID_SNAPSHOT_FRAGMENT");
    if (hash.length > limit) return failure("SNAPSHOT_FRAGMENT_TOO_LONG");

    const boundary = hash.indexOf("&", seedPrefix.length);
    if (boundary < 0 || !hash.startsWith(projectionPrefix, boundary) || hash.includes("&", boundary + 1)) {
      return failure("INVALID_SNAPSHOT_FRAGMENT");
    }
    const share = hash.slice(seedPrefix.length, boundary);
    if (share.length > MAX_SHARE_LENGTH) return failure("SNAPSHOT_SHARE_TOO_LONG");
    // This is lexical framing. HPE.share owns meaning, versions and checksums.
    if (!/^(?:[A-Za-z0-9_().~+*/;,-]|%[0-9A-F]{2})+$/.test(share)) {
      return failure("INVALID_SNAPSHOT_SHARE");
    }
    const projection = readProjection(hash.slice(boundary + projectionPrefix.length));
    if (!projection.ok) return projection;
    return { ok: true, value: { share, projection: projection.value } };
  }

  const api = { MAX_SHARE_LENGTH, MAX_PROJECTION_BYTES, MAX_QUERY_LENGTH, readSnapshotQuery, readSnapshotFragment };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HPEEmbedSnapshot = api;
})(globalThis);
