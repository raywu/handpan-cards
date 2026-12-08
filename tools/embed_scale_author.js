(() => {
  "use strict";

  const element = id => document.getElementById(id);
  const heading = element("preview-title");
  const player = element("player");
  const brand = element("brand");
  const practice = element("practice");
  const practiceOption = element("practice-option");
  const practiceHelp = element("practice-help");
  const copy = element("copy-code");
  const code = element("embed-code");
  const status = element("status");
  const outputs = element("outputs");
  const maxSnippetBytes = 32 * 1024;
  const brands = new Set(["co", "none"]);
  const locale = location.search.length <= 45 ? new URLSearchParams(location.search).get("lang") : null;
  const labels = Object.hasOwn(EMBED_PREVIEW_COPY, locale) ? EMBED_PREVIEW_COPY[locale] : {};
  const copyFor = (key, fallback = "", name = "") => (labels[key] || fallback).replace("{name}", () => name);
  const registry = HPEEmbedRegistryRuntime.createResolver(() => element("registry-data").textContent, EMBED_PRACTICE_ROUTES);
  const snapshotCallbacks = {
    decodeShare: wire => HPE.share.decode(wire),
    materialize: seed => HPE.select.materialize(HPE.core.formatSeed(seed.fields), seed.options),
  };
  let selected;
  let output;
  let copying = false;

  if (Object.hasOwn(EMBED_PREVIEW_COPY, locale)) {
    document.documentElement.lang = locale;
    document.title = `${labels.heading} · Handpan Theory`;
    for (const item of document.querySelectorAll("[data-label]")) {
      item.textContent = copyFor(item.dataset.label, item.textContent);
    }
  }
  const example = new URL(EMBED_EXAMPLE, location.origin);
  if (locale && Object.hasOwn(EMBED_PREVIEW_COPY, locale)) example.searchParams.set("lang", locale);
  element("try-example").href = example.href;

  function escapeAttribute(value) {
    const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "{": "&#123;", "}": "&#125;" };
    return value.replace(/[&<>"'{}]/g, character => escapes[character]);
  }

  function formatOutput(tuning, attribution, includePractice) {
    if (!brands.has(attribution) || location.protocol !== "https:") return null;
    const route = `${location.origin}/embed/v1/scale/`;
    const query = `?source=${tuning.source}&brand=${attribution}&lang=${tuning.lang}` +
      (includePractice ? "&practice=1" : "") +
      (attribution === "co" && tuning.practicePath ? "&linkout=1" : "");
    // Preserve the native fragment bytes instead of round-tripping through form encoding.
    const src = route + query + tuning.hash;
    const title = copyFor("playerTitle", "{name} chord progression", tuning.name);
    const snippet = [
      "<iframe",
      `  src="${escapeAttribute(src)}"`,
      `  title="${escapeAttribute(title)}"`,
      '  loading="lazy" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin"',
      '  style="display:block;width:100%;height:520px;border:0;border-radius:12px">',
      "</iframe>",
    ].join("\n");
    if (new TextEncoder().encode(snippet).length > maxSnippetBytes) return null;
    return { src, title, snippet };
  }

  function invalidate() {
    output = undefined;
    copy.disabled = true;
    copy.removeAttribute("aria-disabled");
    status.textContent = "";
    code.value = "";
    outputs.open = false;
    player.removeAttribute("src");
    player.removeAttribute("title");
  }

  function showError(code, restoreFocus) {
    if (output) invalidate();
    element("preview").hidden = true;
    element("error").hidden = false;
    const message = element("error-message");
    message.textContent = code === "UNPLAYABLE_SNAPSHOT_SHARE"
      ? copyFor("unplayable", "This scale has no playable chords yet. Go back to your scale to edit it.")
      : copyFor("unavailable", "This embed couldn’t be opened. Go back to your scale or try the example.");
    if (restoreFocus) message.focus({ preventScroll: true });
  }

  function matchesLocation({ requestSearch, requestHash }) {
    return requestSearch === location.search && requestHash === location.hash;
  }

  function isCurrent(candidate) {
    return Boolean(candidate && candidate === output && matchesLocation(candidate) && candidate.brand === brand.value &&
      candidate.includePractice === (brand.value === "none" && !practice.disabled && practice.checked));
  }

  function showOutput() {
    if (!matchesLocation(selected)) return;
    practiceOption.hidden = brand.value !== "none";
    practice.disabled = !selected.practicePath;
    practiceHelp.textContent = selected.practicePath
      ? copyFor("practiceHelp", "Opens Handpan Theory in a new tab.")
      : copyFor("practiceUnavailable", "A practice link is unavailable for this exact layout.");
    const includePractice = brand.value === "none" && !practice.disabled && practice.checked;
    const formatted = formatOutput(selected, brand.value, includePractice);
    if (!formatted) return showError("INVALID_OUTPUT", true);
    output = Object.freeze({ ...formatted, requestSearch: selected.requestSearch,
      requestHash: selected.requestHash, brand: brand.value, includePractice });
    player.title = output.title;
    player.src = output.src;
    code.value = output.snippet;
    copy.disabled = false;
    copy.setAttribute("aria-disabled", String(copying));
  }

  function readLocation() {
    const hadFocus = element("preview").contains(document.activeElement) || element("error").contains(document.activeElement);
    invalidate();
    selected = undefined;
    practice.checked = false;
    practiceOption.hidden = true;
    const { search: requestSearch, hash: requestHash } = location;
    const { search, hash } = requestSearch || requestHash
      ? { search: requestSearch, hash: requestHash } : example;
    const isRegistry = HPEEmbedRegistryRuntime.isRegistrySource(search);
    let result;
    try {
      result = isRegistry ? registry(search, hash) : HPEEmbedSnapshotResolve.resolveSnapshot(search, hash, snapshotCallbacks);
    } catch {
      return showError("INVALID_OUTPUT", hadFocus);
    }
    if (!result.ok) return showError(result.code, hadFocus);
    const { deck, brand: initialBrand, lang, practicePath } = result.value;
    const source = isRegistry ? "registry" : "snapshot";
    selected = { requestSearch, requestHash, source, lang, name: deck.name, hash, practicePath };
    heading.textContent = selected.name;
    brand.value = initialBrand === "credit" ? "co" : initialBrand;
    practice.checked = initialBrand === "none" && Boolean(practicePath);
    element("publish-disclosure").hidden = source !== "snapshot";
    element("error").hidden = true;
    element("preview").hidden = false;
    showOutput();
    if (output && hadFocus) heading.focus({ preventScroll: true });
  }

  async function copyCode() {
    const transaction = output;
    if (copying || !isCurrent(transaction)) return;
    copying = true;
    copy.setAttribute("aria-disabled", "true");
    status.textContent = "";
    try {
      await navigator.clipboard.writeText(transaction.snippet);
      if (isCurrent(transaction)) status.textContent = copyFor("codeCopied", "Embed code copied.");
    } catch {
      if (isCurrent(transaction)) {
        outputs.open = true;
        code.focus();
        code.select();
        status.textContent = copyFor("selectCopy", "Text selected. Copy it using your browser.");
      }
    } finally {
      copying = false;
      copy.disabled = !isCurrent(output);
      if (!copy.disabled) copy.setAttribute("aria-disabled", "false");
    }
  }

  const back = element("editor-link");
  if (document.referrer) {
    const from = new URL(document.referrer);
    if (from.origin === location.origin && from.pathname === "/") {
      back.href = "/";
      back.addEventListener("click", event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.back();
      });
    }
  }

  brand.addEventListener("change", () => {
    if (!selected) return;
    practice.checked = brand.value === "none" && Boolean(selected.practicePath);
    invalidate();
    showOutput();
  });
  practice.addEventListener("change", () => {
    if (!selected) return;
    invalidate();
    showOutput();
  });
  copy.addEventListener("click", copyCode);
  window.addEventListener("hashchange", readLocation);
  readLocation();
})();
