((root) => {
  "use strict";

  const MAX_FRAGMENT_LENGTH = 1024;
  const BRAND_OPTIONS = new Set(["credit", "co", "none"]);
  const RECORD_KEYS = new Set(["catalog", "scale", "name", "layout", "brand", "practice"]);
  const PLAYER_PATH = "/embed/v1/player/";
  const PREVIEW_PATH = "/embed/v1/preview/";

  function failure(code, message, defaultRecord) {
    return { ok: false, code, message, ...(defaultRecord ? { defaultRecord } : {}) };
  }

  function readFragment(hash) {
    if (hash.length > MAX_FRAGMENT_LENGTH) {
      return failure("FRAGMENT_TOO_LONG", "The player link is too long.");
    }
    const fields = new Map();
    for (const pair of hash ? hash.slice(1).split("&") : []) {
      const split = pair.indexOf("=");
      if (split < 1) return failure("INVALID_FRAGMENT", "The player link is malformed.");
      let key, value;
      try {
        key = decodeURIComponent(pair.slice(0, split).replaceAll("+", " "));
        value = decodeURIComponent(pair.slice(split + 1).replaceAll("+", " "));
      } catch {
        return failure("INVALID_ENCODING", "The player link contains invalid characters.");
      }
      if (fields.has(key) || !value) return failure("INVALID_FRAGMENT", "The player link has a duplicate or empty field.");
      fields.set(key, value);
    }
    return { ok: true, value: Object.fromEntries(fields) };
  }

  function normalizeRecord(record, catalog) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      return failure("INVALID_RECORD", "Enter a JSON object with a catalog ID or scale note line.");
    }
    if (Object.keys(record).some(key => !RECORD_KEYS.has(key))) {
      return failure("UNKNOWN_FIELD", "Use the catalog, scale, name, layout, brand and practice fields.");
    }
    if (record.catalog !== undefined && record.scale !== undefined) {
      return failure("AMBIGUOUS_SCALE", "Use either a catalog ID or a scale note line.");
    }
    const brand = record.brand === undefined ? "credit" : record.brand;
    if (!BRAND_OPTIONS.has(brand)) return failure("UNSUPPORTED_ATTRIBUTION", "Choose discreet credit, co-branded credit or unbranded.");
    const practice = record.practice;
    if (practice !== undefined && (brand !== "none" || practice !== "1")) {
      return failure("INVALID_PRACTICE_LINK", 'Set practice to "1" with unbranded attribution.');
    }
    const layout = record.layout === undefined ? "standard" : record.layout;
    if (!["standard", "manual", "neotone"].includes(layout)) {
      return failure("UNSUPPORTED_LAYOUT", "Use Standard for a catalog player.");
    }
    const name = record.name;
    if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 70)) {
      return failure("INVALID_NAME", "Use a scale name between 1 and 70 characters.");
    }

    let tuning;
    if (record.catalog !== undefined) {
      tuning = catalog.find(item => item.id === record.catalog);
      if (!tuning) return failure("UNKNOWN_CATALOG", "Choose one of the available catalog scales.");
    } else {
      if (typeof record.scale !== "string" || !record.scale.trim()) {
        return failure("MISSING_SCALE", "Enter a scale note line, starting with the ding in parentheses.");
      }
      const notation = record.scale.trim().replace(/\s+/g, " ");
      tuning = catalog.find(item => item.scale === notation);
      if (!tuning) {
        return failure("UNSUPPORTED_CUSTOM", "This preview plays D Kurd 9 and D Kurd 10. Open the scale in Handpan Theory to practice a custom layout.");
      }
    }
    const displayName = name?.trim();
    if (displayName && catalog.some(item => item.id !== tuning.id && item.name.toLowerCase() === displayName.toLowerCase())) {
      return failure("MISMATCHED_NAME", "That name identifies a different catalog tuning. Check the scale name and notes.");
    }
    const value = { catalog: tuning.id };
    if (displayName && displayName.toLowerCase() !== tuning.name.toLowerCase()) value.name = displayName;
    if (brand !== "credit") value.brand = brand;
    if (practice !== undefined) value.practice = practice;
    if (layout !== "standard") {
      return failure("UNSUPPORTED_LAYOUT", "The player cannot preserve these note positions. You can explicitly preview the same notes in the catalog layout.", value);
    }
    return { ok: true, value, tuning };
  }

  function titleFor(value, tuning) {
    return value.name ? `${value.name} · ${tuning.name}` : tuning.name;
  }

  function urlFor(origin, path, record) {
    const url = new URL(path, origin);
    url.hash = new URLSearchParams(record).toString();
    return url;
  }

  function escapeSnippet(value) {
    return String(value).replace(/[&<>"'{}]/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
      "{": "&#123;",
      "}": "&#125;",
    })[character]);
  }

  function outputFor(origin, result) {
    const player = urlFor(origin, PLAYER_PATH, result.value).href;
    const preview = urlFor(origin, PREVIEW_PATH, result.value).href;
    const name = titleFor(result.value, result.tuning);
    const frame = new URL(player);
    frame.searchParams.set("linkout", "1");
    const embedPlayer = frame.href;
    const safePlayer = escapeSnippet(player);
    const safeName = escapeSnippet(name);
    const embed = [
      "<iframe",
      `  src="${escapeSnippet(embedPlayer)}"`,
      `  title="${safeName} chord progression"`,
      '  loading="lazy" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin"',
      '  style="display:block;width:100%;height:520px;border:0">',
      "</iframe>",
      `<a href="${safePlayer}">Open the ${safeName} chord player</a>`,
    ].join("\n");
    return { player, embedPlayer, preview, name, embed };
  }

  const api = { readFragment, normalizeRecord, titleFor, outputFor };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HPEEmbed = api;
})(globalThis);
