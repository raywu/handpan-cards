"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const envelope = require("../tools/embed_snapshot.js");
const resolver = require("../tools/embed_snapshot_resolve.js");
const EMBED_PRACTICE_COPY = require("../tools/embed_practice_locales.json");

test("a partial Traditional Chinese player link shows a localized refusal", () => {
  const document = { documentElement: { lang: "en", dataset: {} } };
  const message = {};
  const noop = () => {};
  const source = readFileSync(join(__dirname, "../tools/embed_snapshot_player.js"), "utf8");
  runInNewContext(source + "\nrenderLocation();", {
    HPE: { cardRender: {} },
    HPEEmbedSnapshot: envelope,
    HPEEmbedSnapshotResolve: resolver,
    EMBED_PRACTICE_COPY,
    document,
    location: { search: "?source=snapshot&lang=zh-Hant", hash: "#s=partial" },
    element: id => ["snapshot-practice", "attribution"].includes(id) ? null : { addEventListener: noop, setAttribute: noop },
    clearDrag: noop, clearMotion: noop, clearWheel: noop,
    suppressPointerClick: false,
    surface: { replaceChildren: noop, style: { removeProperty: noop } },
    cards: [], steps: [], current: 0,
    message, title: {}, announcement: {}, count: {}, controls: { setAttribute: noop },
  });
  assert.equal(document.documentElement.lang, "zh-Hant");
  assert.equal(message.textContent, "無法開啟此音階。");
  assert.equal(message.hidden, false);
});

test("copied co-branded linkout capability parses for both sources and rejects other branding", () => {
  const registry = require("../tools/embed_registry_runtime.js");
  for (const [source, read] of [["snapshot", envelope.readSnapshotQuery], ["registry", registry.readRegistryQuery]]) {
    assert.equal(read(`?source=${source}&brand=co&lang=zh-Hant&linkout=1`).value?.linkout, true);
    assert.equal(read(`?source=${source}&brand=none&linkout=1`).ok, false);
    assert.equal(read(`?source=${source}&brand=co&linkout=0`).ok, false);
    assert.equal(read(`?source=${source}&brand=credit`).ok, true);
    assert.equal(read(`?source=${source}&brand=co`).value?.linkout, undefined);
  }
});

test("footer gates copied branding links and clears links when the exact destination is lost", () => {
  function node() {
    return {
      children: [],
      append(...items) { this.children.push(...items); },
      replaceChildren() { this.children = []; },
      removeAttribute(name) { delete this[name]; },
    };
  }
  const logo = {};
  const glyph = {};
  const link = node();
  const credit = node();
  const hint = {};
  const elements = {
    "snapshot-practice": link,
    "snapshot-practice-hint": hint,
    "attribution": credit,
    "attribution-logo": { content: { cloneNode: () => logo } },
    "snapshot-external-icon": { content: { cloneNode: () => glyph } },
  };
  const source = readFileSync(join(__dirname, "../tools/embed_snapshot_player.js"), "utf8");
  const window = { top: {}, self: {} };
  const render = runInNewContext(source + "\nshowFooter;", {
    HPE: { cardRender: {} },
    document: { createTextNode: text => text },
    EMBED_PRACTICE_COPY,
    element: id => elements[id] || { addEventListener() {} },
    location: { origin: "https://example.test", protocol: "https:" },
    URL, window,
  });
  const co = { brand: "co", lang: "de", practicePath: "/scales/d-kurd-10/" };
  render(co);
  assert.equal(link.hidden, true);
  assert.deepEqual(credit.children, [logo, "Powered by Handpan Theory"]);

  render({ ...co, linkout: true });
  assert.equal(credit.hidden, true);
  assert.deepEqual(link.children, [logo, "Powered by Handpan Theory", glyph]);
  assert.equal(link.href, "https://example.test/scales/d-kurd-10/");
  assert.equal(link.lang, "en");
  assert.equal(hint.lang, "de");
  assert.equal(hint.textContent, "Öffnet in einem neuen Tab");

  render({ ...co, brand: "none", practice: true });
  assert.equal(link.lang, "de");
  assert.deepEqual(link.children, ["Diese Skala üben", glyph]);
  render({ ...co, linkout: true, practicePath: undefined });
  assert.equal(link.hidden, true);
  assert.equal(link.href, undefined);
  assert.deepEqual(link.children, []);
  assert.equal(hint.textContent, "");
  assert.equal(credit.hidden, false);
});
