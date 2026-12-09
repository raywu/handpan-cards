(() => {
  "use strict";

  const element = id => document.getElementById(id);
  const heading = element("preview-title");
  let player = element("player");
  const brand = element("brand");
  const position = element("position");
  const practiceHelp = element("practice-help");
  const copy = element("copy-code");
  const code = element("embed-code");
  const status = element("status");
  const outputs = element("outputs");
  const maxSnippetBytes = 32 * 1024;
  const brands = new Set(["co", "none"]);
  const heights = Object.freeze({ above: 580, below: 590 });
  const locale = location.search.length <= HPEEmbedSnapshot.MAX_QUERY_LENGTH ? new URLSearchParams(location.search).get("lang") : null;
  const labels = Object.hasOwn(EMBED_PREVIEW_COPY, locale) ? EMBED_PREVIEW_COPY[locale] : {};
  const copyFor = (key, fallback = "", name = "") => (labels[key] || fallback).replace("{name}", () => name);
  const registry = HPEEmbedRegistryRuntime.createResolver(() => element("registry-data").textContent, EMBED_PRACTICE_ROUTES);
  const snapshotCallbacks = {
    decodeShare: wire => HPE.share.decode(wire),
    materialize: seed => HPE.select.materialize(HPE.core.formatSeed(seed.fields), seed.options),
  };
  const paletteChoices = element("palette-choices");
  const pitchToggle = element("pitch-toggle");
  const retry = element("preview-retry");
  const previewName = "handpan-author-preview-v1";
  const paletteButtons = new Map([[0, element("palette-default")]]);
  let palette = null;
  let pitchColors = false;
  let previewSession;
  let previewTimer;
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
  CHORD_PALETTE_ORDER.forEach(index => {
    const { root, tone } = HPE.select.PALETTES[index];
    const id = index + 1;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "palette-choice";
    button.setAttribute("data-palette", String(id));
    button.setAttribute("aria-label", copyFor("paletteNumber", "Palette {name}", String(id)));
    button.style.setProperty("--palette-root", root);
    button.style.setProperty("--palette-tone", tone);
    paletteChoices.append(button);
    paletteButtons.set(id, button);
  });
  paletteButtons.forEach((button, id) => {
    button.addEventListener("click", () => {
      if (!selected || palette === (id || null)) return;
      palette = id || null;
      updateColors();
    });
  });
  pitchToggle.addEventListener("click", () => {
    if (!selected) return;
    pitchColors = !pitchColors;
    updateColors();
  });
  retry.addEventListener("click", () => {
    if (selected) rebuildPreview();
  });

  const example = new URL(EMBED_EXAMPLE, location.origin);
  if (locale && Object.hasOwn(EMBED_PREVIEW_COPY, locale)) example.searchParams.set("lang", locale);
  element("try-example").href = example.href;

  function escapeAttribute(value) {
    const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "{": "&#123;", "}": "&#125;" };
    return value.replace(/[&<>"'{}]/g, character => escapes[character]);
  }

  function formatOutput(tuning, attribution, placement) {
    if (!brands.has(attribution) || !Object.hasOwn(heights, placement) || location.protocol !== "https:") return null;
    const height = heights[placement];
    const includePractice = attribution === "none" && Boolean(tuning.practicePath);
    const route = `${location.origin}/embed/v1/scale/`;
    const query = `?source=${tuning.source}&brand=${attribution}&lang=${tuning.lang}&placement=${placement}` +
      (includePractice ? "&practice=1" : "") +
      (attribution === "co" && tuning.practicePath ? "&linkout=1" : "") +
      (palette === null ? "" : "&palette=" + palette) + (pitchColors ? "&notes=pitch" : "");
    // Preserve the native fragment bytes instead of round-tripping through form encoding.
    const src = route + query + tuning.hash;
    const title = copyFor("practiceWidgetTitle", "{name} practice widget", tuning.name);
    const snippet = [
      "<iframe",
      `  src="${escapeAttribute(src)}"`,
      `  title="${escapeAttribute(title)}"`,
      '  loading="lazy" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin"',
      `  style="display:block;width:100%;height:${height}px;border:0;border-radius:12px">`,
      "</iframe>",
    ].join("\n");
    if (new TextEncoder().encode(snippet).length > maxSnippetBytes) return null;
    return { src, title, snippet, height };
  }

  function invalidate() {
    output = undefined;
    copy.disabled = true;
    copy.removeAttribute("aria-disabled");
    code.value = "";
    outputs.open = false;
  }

  function closeSession() {
    clearTimeout(previewTimer);
    previewSession?.port.close();
    previewSession = undefined;
  }

  function awaitPreview() {
    status.textContent = copyFor("previewPending", "Updating the preview…");
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      closeSession();
      invalidate();
      status.textContent = copyFor("previewFailed", "The preview didn’t respond.");
      retry.hidden = false;
    }, 5000);
  }

  function updateColors() {
    for (const [id, button] of paletteButtons) {
      button.setAttribute("aria-pressed", String(id === (palette ?? 0)));
    }
    pitchToggle.setAttribute("aria-pressed", String(pitchColors));
    element("pitch-state").textContent = pitchColors ? copyFor("pitchOn", "On") : copyFor("pitchOff", "Off");
    element("palette-selection").textContent = palette === null ? "" :
      copyFor("paletteNumber", "Palette {name}", String(palette));
    invalidate();
    if (previewSession?.ready) {
      const session = previewSession;
      const seq = ++session.seq;
      awaitPreview();
      session.port.postMessage({ type: "colors", seq, palette, pitchColors });
    }
  }

  function connectPreview(frame) {
    if (frame !== player || !selected || !matchesLocation(selected)) return;
    const target = frame.contentWindow;
    if (!target) return;
    closeSession();
    invalidate();
    awaitPreview();
    const { port1, port2 } = new MessageChannel();
    const session = { port: port1, ready: false, seq: 0 };
    previewSession = session;
    port1.onmessage = ({ data }) => {
      if (session !== previewSession || frame !== player || !data || typeof data !== "object") return;
      if (data.type === "ready" && Object.keys(data).length === 1 && !session.ready) {
        session.ready = true;
        updateColors();
      }
      if (data.type !== "applied" || Object.keys(data).length !== 4 || !session.ready ||
          data.seq !== session.seq || data.palette !== palette || data.pitchColors !== pitchColors) return;
      if (!matchesLocation(selected)) return;
      const formatted = formatOutput(selected, brand.value, position.value);
      if (!formatted) return showError("INVALID_OUTPUT", true);
      clearTimeout(previewTimer);
      output = Object.freeze({ ...formatted, ...selected, brand: brand.value, placement: position.value,
        palette, pitchColors, session });
      code.value = output.snippet;
      copy.disabled = false;
      copy.setAttribute("aria-disabled", String(copying));
      const restoreFocus = document.activeElement === retry;
      retry.hidden = true;
      status.textContent = "";
      if (restoreFocus) pitchToggle.focus({ preventScroll: true });
    };
    target.postMessage({ type: previewName }, "*", [port2]);
  }

  function showError(code, restoreFocus) {
    closeSession();
    invalidate();
    player.removeAttribute("src");
    player.removeAttribute("title");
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
      candidate.placement === position.value && candidate.session === previewSession &&
      candidate.palette === palette && candidate.pitchColors === pitchColors);
  }

  function rebuildPreview() {
    if (!matchesLocation(selected)) return;
    closeSession();
    invalidate();
    practiceHelp.hidden = brand.value !== "none";
    practiceHelp.textContent = selected.practicePath
      ? copyFor("practiceDefault", "“Practice this scale” opens in a new tab.")
      : copyFor("practiceUnavailable", "A practice link is unavailable for this exact layout.");
    const formatted = formatOutput(selected, brand.value, position.value);
    if (!formatted) return showError("INVALID_OUTPUT", true);
    const frame = player.cloneNode(false);
    frame.removeAttribute("src");
    frame.setAttribute("name", previewName);
    frame.setAttribute("style", "height:" + formatted.height + "px");
    frame.title = formatted.title;
    frame.addEventListener("load", () => connectPreview(frame));
    frame.src = formatted.src;
    const old = player;
    player = frame;
    awaitPreview();
    old.replaceWith(frame);
  }

  function readLocation() {
    const hadFocus = element("preview").contains(document.activeElement) || element("error").contains(document.activeElement);
    closeSession();
    invalidate();
    retry.hidden = true;
    selected = undefined;
    practiceHelp.hidden = true;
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
    const { deck, brand: initialBrand, lang, practicePath, placement } = result.value;
    const source = isRegistry ? "registry" : "snapshot";
    selected = { requestSearch, requestHash, source, lang, name: deck.name, hash, practicePath };
    heading.textContent = selected.name;
    brand.value = initialBrand === "credit" ? "co" : initialBrand;
    position.value = placement || "above";
    palette = result.value.palette ?? null;
    pitchColors = Boolean(result.value.pitchColors);
    updateColors();
    element("publish-disclosure").hidden = source !== "snapshot";
    element("error").hidden = true;
    element("preview").hidden = false;
    rebuildPreview();
    if (hadFocus) heading.focus({ preventScroll: true });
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

  function refreshOutput() {
    if (!selected) return;
    rebuildPreview();
  }
  brand.addEventListener("change", refreshOutput);
  position.addEventListener("change", refreshOutput);
  copy.addEventListener("click", copyCode);
  window.addEventListener("hashchange", readLocation);
  readLocation();
})();
