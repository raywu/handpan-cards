"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const envelope = require("../tools/embed_snapshot.js");
const resolver = require("../tools/embed_snapshot_resolve.js");

test("a partial Traditional Chinese player link shows a localized refusal", () => {
  const document = { documentElement: { lang: "en" } };
  const message = {};
  const noop = () => {};
  const source = readFileSync(join(__dirname, "../tools/embed_snapshot_player.js"), "utf8");
  runInNewContext(source + "\nrenderLocation();", {
    HPE: { cardRender: {} },
    HPEEmbedSnapshot: envelope,
    HPEEmbedSnapshotResolve: resolver,
    document,
    location: { search: "?source=snapshot&lang=zh-Hant", hash: "#s=partial" },
    element: () => null,
    clearDrag: noop, clearMotion: noop, clearWheel: noop,
    suppressPointerClick: false,
    surface: { replaceChildren: noop, style: { removeProperty: noop } },
    cards: [], steps: [], current: 0,
    message, title: {}, announcement: {}, count: {}, controls: {},
  });
  assert.equal(document.documentElement.lang, "zh-Hant");
  assert.equal(message.textContent, "無法開啟此音階。");
  assert.equal(message.hidden, false);
});
