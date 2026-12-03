"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { normalizeRecord, outputFor } = require("./embed_contract.js");
const catalog = require(path.join(__dirname, "../embed/v1/catalog.json"));

const origin = process.argv[2];
let normalized;
try {
  if (!origin) throw new Error("Pass the preview origin, such as https://handpan-cards-dev.pages.dev.");
  const url = new URL(origin);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Use an HTTP or HTTPS preview origin.");
  const product = JSON.parse(fs.readFileSync(0, "utf8"));
  normalized = normalizeRecord(product, catalog);
  if (normalized.ok) normalized = { ok: true, ...outputFor(url.origin, normalized) };
} catch (error) {
  normalized = { ok: false, code: "INVALID_INPUT", message: error.message };
}
process.exitCode = normalized.ok ? 0 : 1;
process.stdout.write(JSON.stringify(normalized, null, 2) + "\n");
