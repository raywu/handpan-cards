(() => {
  "use strict";

  const element = id => document.getElementById(id);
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
    element("layout-status").hidden = !selectedCatalogPositions;
    player.title = name + " chord progression";
    player.src = output.player;
    destination.href = output.player;
    destination.textContent = "Open the " + name + " chord player";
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

  async function copy(field, description) {
    const record = output;
    if (!record) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (output === record) status.textContent = description + " copied.";
    } catch {
      if (output !== record) return;
      element("outputs").open = true;
      field.focus();
      field.select();
      status.textContent = "Text selected. Copy it using your browser.";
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
  brand.addEventListener("change", () => show({ ...savedRequest, brand: brand.value }));
  element("copy-code").addEventListener("click", () => copy(embedCode, "Embed code"));
  element("copy-link").addEventListener("click", () => copy(embedLink, "Player link"));
  window.addEventListener("hashchange", resolveInitial);
  writeExample();
  resolveInitial();
})();
