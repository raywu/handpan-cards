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

test("WIDGET-ATTRIBUTION: footer gates branding and tags the exact Practice destination", () => {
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
  const source = ["widget_campaign.js", "embed_snapshot_player.js"]
    .map(file => readFileSync(join(__dirname, "../tools", file), "utf8")).join("\n");
  const window = { top: {}, self: {}, parent: {} };
  const document = { createTextNode: text => text, referrer: "https://MAKER.example:9443/private?secret=1" };
  const render = runInNewContext(source + "\nshowFooter;", {
    HPE: { cardRender: {} },
    document,
    EMBED_PRACTICE_COPY,
    publicPracticeContent: () => undefined,
    element: id => elements[id] || { addEventListener() {} },
    location: { origin: "https://example.test", protocol: "https:", hostname: "example.test" },
    URL, window,
  });
  const co = { brand: "co", lang: "de", practicePath: "/scales/d-kurd-10/" };
  render(co);
  assert.equal(link.hidden, true);
  assert.deepEqual(credit.children, [logo, "Powered by Handpan Theory"]);

  render({ ...co, linkout: true });
  assert.equal(credit.hidden, true);
  assert.deepEqual(link.children, [logo, "Powered by Handpan Theory", glyph]);
  assert.equal(link.href, "https://example.test/scales/d-kurd-10/?utm_source=maker.example&utm_content=d-kurd-10&utm_campaign=embed_widget");
  assert.equal(link.lang, "en");
  assert.equal(hint.lang, "de");
  assert.equal(hint.textContent, "Öffnet in einem neuen Tab");

  render({ ...co, brand: "none", practice: true });
  assert.equal(link.lang, "de");
  assert.deepEqual(link.children, ["Diese Skala üben", glyph]);
  const fragment = "#s=6/(D3)_A3_Bb3_C4_D4_E4_F4_G4_A4_C5/D+Kurd+10/palette-7/6d15e5";
  for (const referrer of ["", "https://maker.localhost/private", "https://x.handpan-cards-dev.pages.dev/", "https://example.test/"]) {
    document.referrer = referrer;
    render({ ...co, brand: "none", practice: true, practicePath: "/" + fragment });
    assert.equal(link.href, "https://example.test/?lang=de&utm_source=unknown&utm_content=custom-layout&utm_campaign=embed_widget" + fragment);
  }
  render({ ...co, linkout: true, practicePath: undefined });
  assert.equal(link.hidden, true);
  assert.equal(link.href, undefined);
  assert.deepEqual(link.children, []);
  assert.equal(hint.textContent, "");
  assert.equal(credit.hidden, false);
});

test("widget color rendering preserves the saved deck and follows the independent color settings", () => {
  const noop = () => {};
  const source = readFileSync(join(__dirname, "../tools/embed_snapshot_player.js"), "utf8");
  const original = { root: "#111111", tone: "#222222", ga: "#333333", gb: "#444444" };
  const calls = [];
  const widget = runInNewContext(source + "\n({ displayDeck, chordDiagram, chordLines });", {
    HPE: {
      select: { PALETTES: [{ root: "#C9971E", tone: "#6D40A3" }] },
      cardRender: {
        pan(deck, chord, { pitchColors } = {}) { calls.push([deck, chord, pitchColors]); return "diagram"; },
        linesHTML(deck) { return `<span style="color:${deck.colors.root}">A</span><span style="color:${deck.colors.tone}">C</span>`; },
      },
    },
    EMBED_PRACTICE_COPY,
    element: () => ({ addEventListener: noop }),
  });
  const saved = { colors: original };
  assert.equal(widget.displayDeck(saved, null), saved);
  const colored = widget.displayDeck(saved, 1);
  assert.equal(saved.colors, original);
  assert.equal(colored.colors.ga, original.ga);
  assert.equal(colored.colors.gb, original.gb);
  const chord = {};
  assert.equal(widget.chordDiagram(colored, chord, true), "diagram");
  assert.deepEqual(calls[0], [colored, chord, true]);
  assert.match(widget.chordLines(colored, chord, "en", 1, false), /--palette-band:#C9971E/);
  assert.match(widget.chordLines(colored, chord, "en", 1, false), /style="color:#6D40A3"/);
  assert.doesNotMatch(widget.chordLines(colored, chord, "en", 1, true), /--palette-band/);
  assert.doesNotMatch(widget.chordLines(saved, chord, "en", null, false), /--palette-band/);
});

test("WIDGET-ATTRIBUTION: generated guides forward a matching tuple to Practice only", () => {
  const expected = {
    en: ["/scales/d-amara-10/", "/#deck=d-amara-10"],
    de: ["/de/scales/d-amara-10/", "/?lang=de#deck=d-amara-10"],
  };
  const tags = "utm_source=maker.example&utm_content=d-amara-10&utm_campaign=embed_widget";
  for (const [guide, practice] of Object.values(expected)) {
    const origin = "https://example.test";
    const html = readFileSync(join(__dirname, "..", guide, "index.html"), "utf8");
    const asset = /<script src="(\/scales\/widget-campaign\.js)"><\/script>/.exec(html);
    assert.ok(asset, guide + " must install its forwarding handler before Practice is interactive");
    assert.ok(asset.index < html.indexOf('<div class="ctas">'), guide + " renders Practice after installing the handler");
    const [, scriptPath] = asset;
    const [, scale] = /<section class="scale" id="([^"]+)">/.exec(html);
    const source = readFileSync(join(__dirname, "..", scriptPath), "utf8");
    function inspect(query) {
      const listeners = new Map();
      let inserted = false;
      let observeInsertion;
      const link = { href: origin + practice, closest(selector) {
        if (selector === "section.scale") return { id: scale };
        assert.equal(selector, ".ctas a.open:not(.ghost)");
        return this;
      } };
      const url = new URL(origin + guide + query);
      runInNewContext(source, {
        URL, location: url,
        MutationObserver: class {
          constructor(callback) { this.callback = callback; }
          observe() { observeInsertion = this.callback; }
          disconnect() { observeInsertion = undefined; }
        },
        document: {
          documentElement: {},
          addEventListener(name, listener) { listeners.set(name, listener); },
          querySelector() { return inserted ? link : null; },
        },
      });
      // The browser may read the href before any page activation event fires.
      inserted = true;
      observeInsertion?.();
      const early = new URL(link.href);
      // Model activating the first available CTA before DOMContentLoaded.
      const unrelated = { closest: () => null };
      listeners.get("click")?.({ target: unrelated });
      listeners.get("click")?.({ target: link });
      return [early, new URL(link.href)];
    }
    const [early, forwarded] = inspect("?" + tags + "&other=private");
    assert.equal(early.href, forwarded.href, "the inserted href is ready before any activation");
    assert.equal(forwarded.pathname, "/");
    assert.equal(forwarded.hash, "#deck=d-amara-10");
    assert.deepEqual(Object.fromEntries(forwarded.searchParams), {
      ...(guide.includes("/de/") && { lang: "de" }),
      utm_source: "maker.example", utm_content: "d-amara-10", utm_campaign: "embed_widget",
    });
    for (const bad of ["", "?" + tags + "&utm_source=dupe.example",
      "?" + tags.replace("d-amara-10", "d-kurd-10"),
      "?" + tags.replace("maker.example", "maker.example%2Fprivate")]) {
      for (const href of inspect(bad)) assert.equal(href.href, origin + practice);
    }
  }
});
