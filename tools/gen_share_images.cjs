// Generate the two public pilot thumbnails before publication. The publisher
// checks their committed bytes and current render inputs without a browser.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { boot } = require("./sandbox.js");

const ROOT = path.join(__dirname, "..");
const ASSETS = path.join(ROOT, "scales", "og");
const WIDTH = 1200;
const HEIGHT = 630;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const SHA256 = /^[a-f0-9]{64}$/;
const PILOT = ["d-kurd-10", "f-sharp-serenity-neotone"];
const BRAND = "brand/horizontal-mono-light.svg";
const FONT_FILES = [
  ["Nunito Sans", 400, "fonts/NunitoSans-400.woff"],
  ["Nunito Sans", 600, "fonts/NunitoSans-600.woff"],
  ["Nunito Sans", 700, "fonts/NunitoSans-700.woff"],
  ["Marcellus", 400, "fonts/Marcellus-400.woff"],
];

function text(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function data(file) {
  return fs.readFileSync(path.join(ROOT, file)).toString("base64");
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function pinnedVersion() {
  const matches = [...text(".github/workflows/validate.yml").matchAll(/CHROME_FOR_TESTING_VERSION:\s*"([\d.]+)"/g)];
  assert.equal(matches.length, 1, "Share image generation needs the CI Chrome version");
  return matches[0][1];
}

function rasterEnvironment(version) {
  return { version, platform: process.platform, arch: process.arch };
}

function validateRaster(raster, preview) {
  assert(raster && /^\d+\.\d+\.\d+\.\d+$/.test(raster.version) && /^[a-z0-9]+$/.test(raster.platform) &&
    /^[a-z0-9]+$/.test(raster.arch), "Share image manifest needs raster provenance");
  assert(preview || raster.version === pinnedVersion(), "Share images must use the pinned CI Chrome version");
}

function frame(logo, fontCss, title, chord, alt, diagram) {
  // These are the reviewed gallery bounds: a centered 440px diagram within the
  // square-safe area, with the original SVG preserving all field geometry.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
${fontCss}
html,body{margin:0;background:#f6f4ed}
#proof{display:block;width:${WIDTH}px;height:${HEIGHT}px}
</style></head><body><svg id="proof" xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${alt}">
<image href="data:image/svg+xml;base64,${logo}" x="488" y="19" width="224" height="${224 * 196 / 684}"/>
<text id="scale-title" x="600" y="137" text-anchor="middle" fill="#0f0e0b" font-family="Marcellus" font-size="42">${title}</text>
<text id="chord-title" x="600" y="612" text-anchor="middle" fill="#3a352d" font-family="Nunito Sans" font-size="22">${chord} chord</text>
<g id="diagram" transform="translate(380 160)">${diagram.replace("<svg ", '<svg width="440" height="440" ')}</g>
</svg></body></html>`;
}

function sourceImages(raster = rasterEnvironment(pinnedVersion())) {
  const app = boot();
  const decks = app.get("DECKS");
  const standard = JSON.parse(text("tools/scale_pages.json")).find(row => row.slug === PILOT[0]);
  assert.equal(standard?.deck, "kurd", "The public D Kurd 10 guide must resolve to its Main preset");
  const serenity = JSON.parse(text("tools/neotone_page.json")).defaults.find(row => row.name === "F# Serenity");
  assert(serenity?.profile, "The public Serenity guide needs its Main layout profile");
  const options = { name: serenity.typed, palette: serenity.palette, profile: serenity.profile };
  const neo = app.get("buildGenerated(" + JSON.stringify(serenity.seed) + "," + JSON.stringify(options) + ")");
  assert(neo.ok && neo.value?.geom?.place, "The public Serenity guide must resolve to a Main Neotone preset");

  const rootDecoration = text("index.html").match(/\.pitch-root-mark\s*\{[^}]+\}/)?.[0];
  assert(rootDecoration, "Missing Main pitch-root decoration");
  const fontCss = FONT_FILES.map(([family, weight, file]) =>
    `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff;base64,${data(file)}) format("woff")}`
  ).join("\n") + "\n" + rootDecoration;
  const logo = data(BRAND);

  return [
    [PILOT[0], decks.find(deck => deck.id === standard.deck), "D Kurd 10", "Dm"],
    [PILOT[1], neo.value, "F# Serenity Neotone", "F#m"],
  ].map(([slug, deck, title, chord]) => {
    const index = deck?.chords.findIndex(item => item.main === chord && !item.sup);
    assert(index >= 0, "Missing approved public chord for " + slug);
    const deckJSON = JSON.stringify(deck);
    const chordJSON = JSON.stringify(deck.chords[index]);
    const answer = app.get(`faceHTML(${deckJSON},${chordJSON},${index + 1},"answer",true)`);
    const diagram = app.get(`HPE.cardRender.pan(${deckJSON},${chordJSON},{pitchColors:true})`);
    assert(answer.includes(diagram), "Share image must use the exact Main answer diagram");
    const alt = title + " handpan layout with " + chord + " highlighted";
    const html = frame(logo, fontCss, title, chord, alt, diagram);
    const inputSha = digest(JSON.stringify([
      slug, pinnedVersion(), raster.version, raster.platform, raster.arch, html,
    ]));
    return { slug, title, chord, alt, diagram, html, inputSha,
      noteCount: Object.keys(deck.fields).length };
  });
}

function readRegularFile(file) {
  const name = path.basename(file);
  assert(fs.existsSync(file), "Share image cohort is missing file " + name);
  assert(fs.lstatSync(file).isFile(), "Share image cohort needs a regular file " + name);
  return fs.readFileSync(file);
}

function verifyPng(bytes, name) {
  assert(bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR", "Invalid PNG " + name);
  assert(bytes.readUInt32BE(16) === WIDTH && bytes.readUInt32BE(20) === HEIGHT, "Wrong PNG dimensions " + name);
}

function verifyAsset(directory, row, slugs, names) {
  assert(row && SHA256.test(row.sha256), "Missing share image digest");
  const name = path.basename(row.asset ?? "");
  assert(slugs.some(slug => name === slug + "." + row.sha256.slice(0, 16) + ".png") &&
    row.asset === "scales/og/" + name, "Invalid public share image filename " + name);
  assert(row.width === WIDTH && row.height === HEIGHT, "Wrong manifest dimensions " + name);
  assert(!names.has(name), "Duplicate share image asset " + name);
  const bytes = readRegularFile(path.join(directory, name));
  assert.equal(digest(bytes), row.sha256, "Share image digest mismatch " + name);
  verifyPng(bytes, name);
  names.add(name);
}

function readCohort(directory, inputs, { preview = false, historical = false } = {}) {
  assert(fs.lstatSync(directory).isDirectory(), "Share image directory must be a regular directory");
  const manifest = JSON.parse(readRegularFile(path.join(directory, "manifest.json")));
  assert(manifest.version === 1 && manifest.images && Array.isArray(manifest.retained), "Invalid share image manifest");
  // Older committed bytes may need retention after the CI pin changes.
  // Only the replacement manifest and current assets must use today's pin.
  validateRaster(manifest.raster, preview || historical);
  const current = inputs ?? (historical ? null : sourceImages(manifest.raster));
  assert.deepEqual(Object.keys(manifest.images).sort(), [...PILOT].sort(), "Expected exactly the public image cohort");
  const bySlug = new Map(current?.map(item => [item.slug, item]));
  const names = new Set(["manifest.json"]);
  for (const slug of PILOT) {
    const row = manifest.images[slug];
    verifyAsset(directory, row, [slug], names);
    assert(SHA256.test(row.input_sha256) && typeof row.alt === "string" && row.alt.trim(), "Missing render metadata for " + slug);
    if (!historical) {
      const source = bySlug.get(slug);
      assert(source && row.input_sha256 === source.inputSha, "Share image has stale render inputs for " + slug);
      assert.equal(row.alt, source.alt, "Wrong share image alt text for " + slug);
    }
  }
  for (const row of manifest.retained) verifyAsset(directory, row, PILOT, names);
  return { manifest, names };
}

function verifyCohort(directory, inputs, options) {
  const { manifest, names } = readCohort(directory, inputs, options);
  for (const name of fs.readdirSync(directory)) {
    assert(names.has(name), "Share image cohort has unlisted file " + name);
  }
  return manifest;
}

async function rasterize(browser, item) {
  const url = "data:text/html;base64," + Buffer.from(item.html).toString("base64");
  await browser.send("Page.navigate", { url });
  await browser.waitFor('document.readyState === "complete" && !!document.querySelector("#diagram tspan")');
  const bounds = await browser.eval(`
    return document.fonts.ready.then(() => {
      const notes = [...document.querySelectorAll("#diagram tspan")];
      const heading = document.querySelector("#scale-title").getBoundingClientRect();
      return { count: notes.length, left: heading.left, right: heading.right };
    });
  `);
  assert.equal(bounds.count, item.noteCount, "Share image lost octave labels");
  assert(bounds.left >= (WIDTH - HEIGHT) / 2 && bounds.right <= (WIDTH + HEIGHT) / 2, "Share image title is outside the centered square crop");
  const { root } = await browser.send("DOM.getDocument");
  for (const [selector, family] of [["#scale-title", "Marcellus"], ["#diagram tspan", "Nunito Sans"]]) {
    const { nodeId } = await browser.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    const { fonts } = await browser.send("CSS.getPlatformFontsForNode", { nodeId });
    assert(fonts.length && fonts.every(font => font.isCustomFont && font.familyName.includes(family)),
      "Unexpected font for " + selector + ": " + JSON.stringify(fonts));
  }
  const capture = await browser.send("Page.captureScreenshot", { format: "png" });
  const bytes = Buffer.from(capture.data, "base64");
  verifyPng(bytes, item.slug);
  return bytes;
}

async function generate(directory, checkPreviewDestination) {
  const preview = Boolean(checkPreviewDestination);
  if (fs.existsSync(directory)) {
    assert(fs.lstatSync(directory).isDirectory(), "Share image directory must be a regular directory");
  }
  const { launch } = require("../tests/helpers/cdp.js");
  const browser = await launch();
  assert(browser, "Share image generation needs Chromium; set CHROME_BIN");
  let raster, inputs;
  const rendered = [];
  try {
    const version = await browser.send("Browser.getVersion", {}, false);
    raster = rasterEnvironment(version.product.split("/")[1]);
    validateRaster(raster, preview);
    inputs = sourceImages(raster);
    await browser.setViewport(WIDTH, HEIGHT, false);
    await browser.send("DOM.enable");
    await browser.send("CSS.enable");
    for (const item of inputs) {
      const bytes = await rasterize(browser, item);
      assert(bytes.equals(await rasterize(browser, item)), "Nondeterministic PNG for " + item.slug);
      rendered.push({ item, bytes });
    }
  } finally {
    await browser.close();
  }

  // Verify the bound path again after the asynchronous browser work and before
  // entering the synchronous publication phase.
  checkPreviewDestination?.();
  publishCohort(directory, raster, rendered, { preview });
  console.log(`${preview ? "no_ci preview" : "Share image cohort"}: ${rendered.length} byte-stable PNGs, Chromium ${raster.version} (${raster.platform}/${raster.arch})`);
}

function assertImageBytes(file, bytes) {
  assert(bytes.equals(readRegularFile(file)), "Immutable share image path collision " + path.basename(file));
}

function installImage(scratch, directory, name, bytes) {
  const staged = path.join(scratch, name);
  const destination = path.join(directory, name);
  fs.writeFileSync(staged, bytes, { flag: "wx" });
  try {
    fs.linkSync(staged, destination);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    assertImageBytes(destination, bytes);
  }
}

function publishCohort(directory, raster, rendered, { preview = false } = {}) {
  const exists = fs.existsSync(directory);
  if (exists) assert(fs.lstatSync(directory).isDirectory(), "Share image directory must be a regular directory");
  const entries = new Set(exists ? fs.readdirSync(directory) : []);
  const previous = entries.has("manifest.json")
    ? readCohort(directory, null, { preview, historical: true }) : null;
  validateRaster(raster, preview);
  const images = {};
  const output = new Map();
  for (const { item, bytes } of rendered) {
    const sha256 = digest(bytes);
    const name = item.slug + "." + sha256.slice(0, 16) + ".png";
    verifyPng(bytes, name);
    output.set(name, bytes);
    images[item.slug] = {
      asset: "scales/og/" + name, sha256, width: WIDTH, height: HEIGHT,
      alt: item.alt, input_sha256: item.inputSha,
    };
  }
  assert.deepEqual(Object.keys(images).sort(), [...PILOT].sort(), "Expected exactly the public image cohort");
  // Adopt only complete images from this exact render, not arbitrary extras.
  for (const name of entries) {
    if (output.has(name)) assertImageBytes(path.join(directory, name), output.get(name));
    else assert(previous?.names.has(name), "Share image cohort has unlisted file " + name);
  }

  const current = new Set(Object.values(images).map(row => row.asset));
  const retained = new Map();
  for (const row of [...previous?.manifest.retained ?? [], ...Object.values(previous?.manifest.images ?? {})]) {
    const { asset, sha256, width, height } = row;
    if (!current.has(asset)) retained.set(asset, { asset, sha256, width, height });
  }
  const manifest = { version: 1, raster, images, retained: [...retained.values()] };
  fs.mkdirSync(directory, { recursive: true });
  // The publisher copies all of scales/, so its staging directory belongs at
  // the repo root. Preview staging stays beside its external target.
  const scratch = fs.mkdtempSync(path.join(preview ? path.dirname(directory) : ROOT, ".share-image-stage-"));
  try {
    for (const [name, bytes] of output) {
      if (!entries.has(name)) installImage(scratch, directory, name, bytes);
    }
    for (const name of fs.readdirSync(directory)) {
      assert(output.has(name) || previous?.names.has(name), "Share image cohort has unlisted file " + name);
    }
    const staged = path.join(scratch, "manifest.json");
    fs.writeFileSync(staged, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    fs.renameSync(staged, path.join(directory, "manifest.json"));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return verifyCohort(directory, rendered.map(({ item }) => item), { preview });
}

function resolvePreviewPath(target) {
  const entry = fs.lstatSync(target, { throwIfNoEntry: false });
  if (entry) return fs.realpathSync.native(target);
  const parent = resolvePreviewPath(path.dirname(target));
  return path.join(parent, path.basename(target));
}

function checkedPreviewPath(requested) {
  assert(!fs.lstatSync(requested, { throwIfNoEntry: false })?.isSymbolicLink(),
    "Preview directory must not be a symlink");
  const directory = resolvePreviewPath(requested);
  const relative = path.relative(fs.realpathSync.native(ROOT), directory);
  assert(relative.startsWith(".." + path.sep), "Preview directory must be outside the checkout");
  return directory;
}

function previewEntryIdentity(name) {
  const info = fs.lstatSync(name, { bigint: true, throwIfNoEntry: false });
  return info ? [info.dev, info.ino, info.birthtimeNs].join(":") : null;
}

function bindPreviewDestination(requested, directory) {
  // Remember both paths, including symlink aliases and missing components. A
  // previously missing directory is only created by publication, after the check.
  const entries = new Map();
  for (const leaf of [requested, directory]) {
    for (let name = leaf; !entries.has(name); name = path.dirname(name)) {
      entries.set(name, previewEntryIdentity(name));
    }
  }
  return () => {
    const message = "Preview destination changed while rendering";
    let unchanged;
    try {
      unchanged = [...entries].every(([name, identity]) => previewEntryIdentity(name) === identity) &&
        checkedPreviewPath(requested) === directory;
    } catch (error) {
      throw new Error(message, { cause: error });
    }
    assert(unchanged, message);
  };
}

async function main([command, target, ...extra]) {
  if ((command === "--verify" || command === "--generate") && !target) {
    if (command === "--generate") await generate(ASSETS);
    else verifyCohort(ASSETS);
    return;
  }
  if ((command === "--preview" || command === "--verify-preview") && target && !extra.length) {
    const requested = path.resolve(target);
    const directory = checkedPreviewPath(requested);
    if (command === "--preview") await generate(directory, bindPreviewDestination(requested, directory));
    else verifyCohort(directory, null, { preview: true });
    return;
  }
  throw new Error("Usage: node tools/gen_share_images.cjs --generate|--verify|--preview <scratch>|--verify-preview <scratch>");
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { sourceImages, verifyCohort, publishCohort };
