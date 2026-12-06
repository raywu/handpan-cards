(() => {
  "use strict";

  const element = id => document.getElementById(id);
  const locale = new URLSearchParams(location.search).get("lang");
  const translation = Object.hasOwn(EMBED_PREVIEW_COPY, locale) ? EMBED_PREVIEW_COPY[locale] : null;
  const label = (key, fallback, name) => (translation?.[key] || fallback).replace("{name}", () => name);
  if (translation) {
    document.documentElement.lang = locale;
    document.title = translation.heading + " · Handpan Theory";
    for (const item of document.querySelectorAll("[data-label]")) item.textContent = translation[item.dataset.label];
    const languageNote = element("developer-language");
    languageNote.lang = locale;
    languageNote.hidden = false;
    const editor = new URL("/#add", location.origin);
    editor.searchParams.set("lang", locale);
    element("editor-link").href = editor.href;
  }
  const form = element("record-form");
  const input = element("record");
  const preview = element("preview");
  const error = element("error");
  const alternative = element("use-default");
  const destination = element("player-link");
  const player = element("player");
  const status = element("status");
  const heading = element("preview-title");
  const brand = element("brand");
  const practice = element("practice");
  const embedCode = element("embed-code");
  const embedLink = element("embed-link");
  const example = { catalog: "d-kurd-10" };
  let savedRequest;
  let defaultRecord;
  let selectedCatalogPositions = false;
  let output;

  function writeExample() {
    const url = new URL("/embed/v1/player/", location.origin).href;
    element("javascript-example").value = [
      'const product = { catalog: "d-kurd-10" };',
      `const player = new URL(${JSON.stringify(url)});`,
      "player.hash = new URLSearchParams(product).toString();",
      "console.log(player.href);",
    ].join("\n");
  }

  function showError(result) {
    output = undefined;
    defaultRecord = result.defaultRecord;
    preview.hidden = true;
    player.removeAttribute("src");
    destination.removeAttribute("href");
    embedCode.value = embedLink.value = "";
    status.textContent = "";
    alternative.hidden = !defaultRecord;
    error.hidden = false;
    element("error-message").textContent = result.message;
  }

  function show(record, focusPreview = false) {
    const result = HPEEmbed.normalizeRecord(record, EMBED_CATALOG);
    if (!result.ok) {
      showError(result);
      return;
    }
    output = HPEEmbed.outputFor(location.origin, result);
    savedRequest = result.value;
    defaultRecord = undefined;
    error.hidden = true;
    preview.hidden = false;
    const name = output.name;
    heading.textContent = name;
    brand.value = savedRequest.brand || "credit";
    element("practice-option").hidden = brand.value !== "none";
    practice.checked = savedRequest.practice === "1";
    element("layout-status").hidden = !selectedCatalogPositions;
    player.title = label("playerTitle", "{name} chord progression", name);
    player.src = output.embedPlayer;
    destination.href = output.player;
    destination.textContent = label("openPlayer", "Open the {name} chord player", name);
    embedCode.value = output.embed;
    embedLink.value = output.player;
    status.textContent = "";
    if (focusPreview) heading.focus();
  }

  function resolveInitial() {
    selectedCatalogPositions = false;
    const decoded = HPEEmbed.readFragment(location.hash);
    if (!decoded.ok) return showError(decoded);
    const record = location.hash ? decoded.value : example;
    input.value = JSON.stringify(record, null, 2);
    show(record);
  }

  async function copy(field, key, message) {
    const record = output;
    if (!record) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (output === record) status.textContent = label(key, message);
    } catch {
      if (output !== record) return;
      element("outputs").open = true;
      field.focus();
      field.select();
      status.textContent = label("selectCopy", "Text selected. Copy it using your browser.");
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    selectedCatalogPositions = false;
    try {
      show(JSON.parse(input.value), true);
    } catch (failure) {
      if (!(failure instanceof SyntaxError)) throw failure;
      showError({ message: "Check the JSON quotes and commas, or load the example." });
    }
  });
  element("example").addEventListener("click", () => {
    selectedCatalogPositions = false;
    input.value = JSON.stringify(example, null, 2);
    show(example);
    input.focus();
  });
  alternative.addEventListener("click", () => {
    selectedCatalogPositions = true;
    show(defaultRecord, true);
  });
  brand.addEventListener("change", () => {
    const record = { ...savedRequest, brand: brand.value };
    delete record.practice;
    show(record);
  });
  practice.addEventListener("change", () => {
    const record = { ...savedRequest };
    if (practice.checked) record.practice = "1";
    else delete record.practice;
    show(record);
  });
  element("copy-code").addEventListener("click", () => copy(embedCode, "codeCopied", "Embed code copied."));
  element("copy-link").addEventListener("click", () => copy(embedLink, "linkCopied", "Player link copied."));
  window.addEventListener("hashchange", resolveInitial);
  writeExample();
  resolveInitial();
})();
