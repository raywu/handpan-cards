"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { boot } = require("../tools/sandbox.js");
const { serializeSnapshot } = require("../tools/embed_snapshot_serialize.js");
const { current } = require("../data/embed-registry/current.v1.json");
const fixture = require("./fixtures/widget_snapshot_envelope_256.json");

const html = fs.readFileSync(path.resolve(__dirname, "../embed/v1/scale-preview/index.html"), "utf8");
const data = html.match(/<script type="application\/json" id="registry-data">([^]*?)<\/script>/)[1];
const scripts = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(match => new vm.Script(match[1]));
const app = boot();
const json = expression => JSON.parse(app.get("JSON.stringify(" + expression + ")"));
const adapter = {
  decodeShare: value => json(`HPE.share.decode(${JSON.stringify(value)})`),
  encodeShare: value => json(`HPE.share.encode(${JSON.stringify(value)})`),
  materialize: seed => json(`HPE.select.materialize(HPE.core.formatSeed(${JSON.stringify(seed.fields)}),${JSON.stringify(seed.options)})`),
};
const origin = "https://127.0.0.1:49171";
const preview = "/embed/v1/scale-preview/";
const title = '盤 🪘 + & = # % <chord> "quote" {name}';
const standard = json('buildGenerated("(D3) A3 Bb3 C4 D4 E4 F4 G4 A4",' + JSON.stringify({ name: title }) + ')');
const largest = adapter.materialize(adapter.decodeShare(fixture.seed).value);
const registryWire = (id = "builtin.kurd", lang = "de") =>
  `?source=registry&lang=${lang}#id=${id}&rev=${current[id]}`;

function snapshotWire(deck = standard, controls = { lang: "zh-Hant" }) {
  const outcome = serializeSnapshot(deck, controls, adapter);
  assert.ok(outcome.ok, outcome.code);
  return outcome.value.search + outcome.value.hash;
}

function page(wire = "", writeText, { manualPreview = false } = {}) {
  const nodes = new Map();
  const events = new Map();
  const previewMessages = [];
  const timers = new Set();
  class PreviewChannel {
    constructor() {
      this.port1 = { close() { this.closed = true; } };
      this.port2 = { deliver: data => this.port1.onmessage?.({ data }) };
      this.port1.postMessage = data => {
        previewMessages.push({ data, port: this.port2 });
        if (!manualPreview) this.port2.deliver({ ...data, type: "applied" });
      };
    }
  }
  const root = { activeElement: null, documentElement: { lang: "en" }, referrer: "" };
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, newNode(id));
    return nodes.get(id);
  }
  function newNode(id) {
    return {
      id, value: "", textContent: "", attrs: {}, events: new Map(),
      className: "", style: { setProperty() {} }, children: [],
      contains(node) { return this === node || (id === "preview" && ["brand", "copy-code", "embed-code"].includes(node?.id)); },
      focus() { root.activeElement = this; },
      select() { this.selected = this.value; },
      addEventListener(type, action) { this.events.set(type, action); },
      setAttribute(name, value) { this.attrs[name] = value; },
      removeAttribute(name) { delete this.attrs[name]; delete this[name]; },
      append(node) { this.children.push(node); },
      cloneNode() { return newNode(id); },
      replaceWith(frame) {
        nodes.set(id, frame);
        frame.events.get("load")();
      },
      contentWindow: {
        postMessage(hello, origin, [port]) {
          assert.equal(hello.type, "handpan-author-preview-v1");
          assert.equal(origin, "*");
          port.deliver({ type: "ready" });
        },
      },
    };
  }
  const placementLabels = { positionLabel: "Controls position", positionAbove: "Above card", positionBelow: "Below card" };
  for (const name of ["heading", "copyCode", "disclosure", "creditLabel", ...Object.keys(placementLabels)]) {
    const label = element("label-" + name);
    label.dataset = { label: name };
    label.textContent = placementLabels[name] || "";
  }
  element("registry-data").textContent = data;
  root.getElementById = element;
  root.createElement = () => newNode("");
  root.querySelectorAll = () => [...nodes.values()].filter(node => node.dataset);
  const options = {
    atob, btoa, URL, URLSearchParams, TextEncoder, TextDecoder, document: root,
    MessageChannel: PreviewChannel,
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
    location: new URL(preview + wire, origin), navigator: { clipboard: { writeText } },
    window: { addEventListener(type, action) { events.set(type, action); } },
  };
  const context = vm.createContext(options);
  scripts.forEach(script => script.runInContext(context));
  return {
    root, element, previewMessages,
    expirePreview() { for (const callback of [...timers]) callback(); },
    setLocationBeforeHashEvent(next) { options.location = new URL(preview + next, origin); },
    changeWire(next) { options.location = new URL(preview + next, origin); events.get("hashchange")(); },
    changeBrand(value) { element("brand").value = value; element("brand").events.get("change")(); },
    clickCopy() { return element("copy-code").events.get("click")(); },
  };
}

test("author copy waits for the preview to apply prefilled colors", async () => {
  const writes = [];
  const wire = registryWire("builtin.kurd", "en");
  const [search, hash] = wire.split("#");
  const view = page(search + "&palette=10&notes=pitch#" + hash, text => writes.push(text),
    { manualPreview: true });
  const palettes = view.element("palette-choices").children;
  assert.deepEqual(palettes.map(button => button.attrs["aria-label"]),
    [1, 4, 2, 5, 7, 9, 3, 6, 8, 10].map(id => `Palette ${id}`), "paired widget palette order");
  assert.deepEqual(palettes.filter(button => button.attrs["aria-pressed"] === "true")
    .map(button => button.attrs["aria-label"]), ["Palette 10"]);
  const frame = view.element("player");
  assert.equal(view.element("copy-code").disabled, true);
  assert.equal(view.element("embed-code").value, "");
  const src = new URL(frame.src);
  assert.equal(src.searchParams.get("palette"), "10");
  assert.equal(src.searchParams.get("notes"), "pitch");
  assert.equal(src.hash, "#" + hash);
  await view.clickCopy();
  assert.deepEqual(writes, []);
  const first = view.previewMessages.at(-1);
  view.element("pitch-toggle").events.get("click")();
  const latest = view.previewMessages.at(-1);
  assert.equal(view.element("player"), frame, "editing colors keeps the original document");
  first.port.deliver({ ...first.data, type: "applied" });
  assert.equal(view.element("copy-code").disabled, true);
  latest.port.deliver({ ...latest.data, type: "applied" });
  assert.equal(view.element("copy-code").disabled, false);
  await view.clickCopy();
  assert.match(writes[0], /&amp;palette=10/);
  assert.doesNotMatch(writes[0], /notes=pitch|name="handpan-author-preview/);
});

test("author retry retires the timed-out preview and restores focus after acknowledgement", () => {
  const view = page(registryWire(), () => {}, { manualPreview: true });
  const { element } = view;
  const original = element("player");
  const timedOut = view.previewMessages.at(-1);
  view.expirePreview();
  const retry = element("preview-retry");
  assert.equal(retry.hidden, false);
  assert.equal(element("copy-code").disabled, true);
  assert.equal(element("embed-code").value, "");
  retry.focus();
  retry.events.get("click")();
  assert.notEqual(element("player"), original);
  timedOut.port.deliver({ ...timedOut.data, type: "applied" });
  assert.equal(element("copy-code").disabled, true);
  const fresh = view.previewMessages.at(-1);
  fresh.port.deliver({ ...fresh.data, type: "applied" });
  assert.equal(element("copy-code").disabled, false);
  assert.equal(retry.hidden, true);
  assert.equal(view.root.activeElement, element("pitch-toggle"));
});

test("authoring uses the pinned current registry pair, locale and one iframe for each supported branding choice", async () => {
  const copied = [];
  const view = page(registryWire(), text => copied.push(text));
  const { element } = view;
  assert.equal(view.root.documentElement.lang, "de");
  assert.equal(element("preview-title").textContent, "D KURD 10");
  assert.equal(element("publish-disclosure").hidden, true);
  assert.match(element("label-copyCode").textContent, /Einbettungscode/);
  assert.equal(element("brand").value, "co");
  element("brand").focus();
  for (const brand of ["co", "none"]) {
    view.changeBrand(brand);
    assert.equal(view.root.activeElement, element("brand"));
    const url = new URL(element("player").src);
    assert.equal(url.searchParams.get("brand"), brand);
    assert.equal(url.searchParams.get("lang"), "de");
    assert.equal(url.hash, "#id=builtin.kurd&rev=" + current["builtin.kurd"]);
    assert.match(element("embed-code").value, /^<iframe\n[^]*\n<\/iframe>$/);
    assert.doesNotMatch(element("embed-code").value, /(?:<a\s|utm_)/);
    assert.equal(url.searchParams.get("practice"), brand === "none" ? "1" : null);
    assert.equal(url.searchParams.get("linkout"), brand === "co" ? "1" : null);
    await view.clickCopy();
    assert.equal(copied.at(-1), element("embed-code").value);
  }
});

test("authoring previews and copies both positions with a default unbranded practice link", async () => {
  const copied = [];
  const view = page(registryWire(), text => copied.push(text));
  const { element } = view;
  const url = () => new URL(element("player").src);
  assert.equal(url().searchParams.get("placement"), "above");
  assert.match(element("embed-code").value, /height:580px/);
  assert.doesNotMatch(html, /type="checkbox" id="practice"/);
  const labels = ["positionLabel", "positionAbove", "positionBelow"];
  const english = ["Controls position", "Above card", "Below card"];
  for (const lang of ["de", "en", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant"]) {
    const localized = page(registryWire("builtin.kurd", lang), () => {});
    const copy = labels.map(label => localized.element("label-" + label).textContent);
    assert.ok(copy.every(Boolean), lang);
    if (lang === "en") assert.deepEqual(copy, english);
    else assert.ok(copy.every((label, index) => label !== english[index]), lang);
  }


  view.changeBrand("none");
  element("position").value = "below";
  element("position").events.get("change")();
  assert.equal(url().searchParams.get("placement"), "below");
  assert.equal(url().searchParams.get("practice"), "1");
  assert.equal(url().searchParams.has("linkout"), false);
  assert.equal(url().hash, "#id=builtin.kurd&rev=" + current["builtin.kurd"]);
  assert.match(element("embed-code").value, /height:590px/);
  await view.clickCopy();
  assert.match(copied.at(-1), /&amp;placement=below/);
  assert.match(copied.at(-1), /&amp;practice=1/);
  assert.doesNotMatch(copied.at(-1), /utm_|linkout/);

  view.changeWire(registryWire("builtin.amara"));
  assert.equal(url().searchParams.has("practice"), false);
  view.changeWire(snapshotWire(standard, { brand: "none" }));
  assert.equal(url().searchParams.get("practice"), "1");

  const { cases } = require("./fixtures/widget_snapshot_projection_v1.json");
  const { entries } = require("./fixtures/share_links_v1/v6.json");
  const drawing = cases.find(item => item.id === "historic-pygmy-underside").projection;
  const share = entries.find(entry => entry.id === "pygmy-angles-one-moved").link;
  view.changeWire("?source=snapshot&brand=none#s=" + share + "&p=" +
    Buffer.from(JSON.stringify(drawing)).toString("base64url"));
  assert.equal(url().searchParams.has("practice"), false);
  assert.equal(element("practice-help").hidden, false);
});

test("saved authoring preserves Unicode and the exact fragment, with a localized disclosure and bounded maximum", async () => {
  const view = page(snapshotWire(), () => Promise.reject(new Error("clipboard refusal")));
  const { element } = view;
  const wire = snapshotWire();
  assert.equal(view.root.documentElement.lang, "zh-Hant");
  assert.equal(element("preview-title").textContent, title);
  assert.equal(element("publish-disclosure").hidden, false);
  assert.match(element("label-disclosure").textContent, /看到這個音階/);
  assert.equal(new URL(element("player").src).hash, new URL(preview + wire, origin).hash);
  assert.match(element("embed-code").value, /盤 🪘 \+ &amp; = # % &lt;chord&gt; &quot;quote&quot; &#123;name&#125;/);
  await view.clickCopy();
  assert.equal(element("outputs").open, true);
  assert.equal(view.root.activeElement, element("embed-code"));
  assert.equal(element("embed-code").selected, element("embed-code").value);
  assert.match(element("status").textContent, /已選取/);
  view.changeWire(snapshotWire(largest, { lang: "zh-Hant" }));
  assert.equal(element("preview").hidden, false);
  assert.ok(Buffer.byteLength(element("embed-code").value) < 32 * 1024);
  assert.equal(view.root.activeElement, element("preview-title"));
});

test("late clipboard refusal cannot focus or copy stale text after source changes", async () => {
  const writes = [];
  let finish;
  const view = page(registryWire(), value => {
    writes.push(value);
    return new Promise((resolve, reject) => { finish = { resolve, reject }; });
  });
  const { element } = view;
  element("copy-code").focus();
  const inFlight = view.clickCopy();
  view.changeWire(registryWire("guide.neotone"));
  assert.equal(element("copy-code").attrs["aria-disabled"], "true");
  await view.clickCopy();
  assert.equal(writes.length, 1);
  finish.reject(new Error("old pending clipboard was denied"));
  await inFlight;
  assert.equal(element("copy-code").attrs["aria-disabled"], "false");
  assert.equal(element("outputs").open, false);
  assert.equal(element("status").textContent, "");
  assert.equal(view.root.activeElement, element("preview-title"));
  const currentWrite = view.clickCopy();
  assert.equal(writes.at(-1), element("embed-code").value);
  finish.resolve();
  await currentWrite;
  assert.match(element("status").textContent, /kopiert/);
  view.changeWire("?source=registry&lang=de#id=builtin.kurd&rev=" + "0".repeat(64));
  assert.equal(element("preview").hidden, true);
  assert.equal(element("error").hidden, false);
  assert.equal(element("player").src, undefined);
  assert.equal(element("embed-code").value, "");
  assert.equal(element("copy-code").disabled, true);
  assert.match(element("error-message").textContent, /nicht öffnen/);
});

test("Copy refuses changed URL before the queued hashchange handler", async () => {
  const writes = [];
  const view = page(registryWire(), value => writes.push(value));
  const oldCode = view.element("embed-code").value;
  view.setLocationBeforeHashEvent(registryWire("guide.neotone"));
  await view.clickCopy();
  assert.equal(writes.length, 0, "previous snippet was copied for the new URL");
  assert.ok(oldCode.includes("builtin.kurd"));
});
test("late clipboard success may not announce against a newly changed URL before hashchange", async () => {
  let finish;
  const view = page(registryWire(), () => new Promise(resolve => { finish = resolve; }));
  const pending = view.clickCopy();
  view.setLocationBeforeHashEvent(registryWire("guide.neotone"));
  finish();
  await pending;
  assert.equal(view.element("status").textContent, "");
});

test("Copy refuses an unvalidated attribution and ignores a stale deferred fallback", async () => {
  const writes = [];
  let refuse;
  const view = page(registryWire(), snippet => {
    writes.push(snippet);
    return new Promise((_, reject) => { refuse = reject; });
  });
  const { element } = view;
  element("brand").value = "none";
  await view.clickCopy();
  assert.equal(writes.length, 0);
  view.changeBrand("none");
  element("copy-code").focus();
  const pending = view.clickCopy();
  assert.equal(writes.length, 1);
  assert.match(writes[0], /brand=none/);
  view.setLocationBeforeHashEvent(registryWire("guide.neotone"));
  refuse(new Error("stale refusal"));
  await pending;
  assert.equal(element("outputs").open, false);
  assert.equal(element("status").textContent, "");
  assert.equal(view.root.activeElement, element("copy-code"));
  assert.equal(element("copy-code").disabled, true);
});
