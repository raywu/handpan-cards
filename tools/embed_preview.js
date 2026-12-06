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
    const editor = new URL("/#add", location.origin);
    editor.searchParams.set("lang", locale);
    element("editor-link").href = editor.href;
  }
  const preview = element("preview");
  const error = element("error");
  const alternative = element("use-default");
  const player = element("player");
  const status = element("status");
  const heading = element("preview-title");
  const brand = element("brand");
  const practice = element("practice");
  const embedCode = element("embed-code");
  const example = { catalog: "d-kurd-10" };
  const examplePicker = element("example-picker");
  const exampleScale = element("example-scale");
  const exampleUrl = new URL(location.href);
  exampleUrl.hash = "";
  element("try-example").href = exampleUrl.href;
  for (const tuning of EMBED_CATALOG) exampleScale.add(new Option(tuning.name, tuning.id));
  let savedRequest;
  let defaultRecord;
  let selectedCatalogPositions = false;
  let output;

  function showError(result) {
    output = undefined;
    defaultRecord = result.defaultRecord;
    preview.hidden = true;
    player.removeAttribute("src");
    embedCode.value = "";
    status.textContent = "";
    alternative.hidden = !defaultRecord;
    error.hidden = false;
    element("error-message").textContent = result.defaultRecord
      ? label("layoutError", "This player can’t match these note positions. You can preview the same notes in the catalog layout.")
      : label("scaleError", "This scale couldn’t be loaded. Try an example or open the scale editor.");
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
    embedCode.value = output.embed;
    status.textContent = "";
    if (focusPreview) heading.focus();
  }

  function resolveInitial() {
    selectedCatalogPositions = false;
    const decoded = HPEEmbed.readFragment(location.hash);
    if (!decoded.ok) return showError(decoded);
    const record = location.hash ? decoded.value : example;
    examplePicker.hidden = Boolean(location.hash);
    exampleScale.value = example.catalog;
    show(record);
  }

  async function copyCode() {
    const record = output;
    if (!record) return;
    try {
      await navigator.clipboard.writeText(embedCode.value);
      if (output === record) status.textContent = label("codeCopied", "Embed code copied.");
    } catch {
      if (output !== record) return;
      element("outputs").open = true;
      embedCode.focus();
      embedCode.select();
      status.textContent = label("selectCopy", "Text selected. Copy it using your browser.");
    }
  }

  exampleScale.addEventListener("change", () => {
    const record = { ...savedRequest, catalog: exampleScale.value };
    show(record);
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
  element("copy-code").addEventListener("click", copyCode);
  window.addEventListener("hashchange", resolveInitial);
  resolveInitial();
})();
