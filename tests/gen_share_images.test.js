const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { sourceImages, verifyCohort } = require("../tools/gen_share_images.cjs");

const generic = fs.readFileSync(path.join(__dirname, "..", "og.png"));
const pngHash = createHash("sha256").update(generic).digest("hex");
const sources = () => sourceImages();

function fixture(t, inputs = sources()) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hpt-share-image-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const images = {};
  for (const { slug, alt, inputSha } of inputs) {
    const name = slug + "." + pngHash.slice(0, 16) + ".png";
    fs.writeFileSync(path.join(directory, name), generic);
    images[slug] = {
      asset: "scales/og/" + name, sha256: pngHash, width: 1200, height: 630,
      alt, input_sha256: inputSha,
    };
  }
  const version = fs.readFileSync(path.join(__dirname, "..", ".github/workflows/validate.yml"), "utf8")
    .match(/CHROME_FOR_TESTING_VERSION:\s*"([\d.]+)"/)[1];
  const manifest = {
    version: 1, raster: { version, platform: process.platform, arch: process.arch }, images, retained: [],
  };
  const save = () => fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(manifest));
  save();
  return { directory, manifest, save, inputs };
}

test("first cohort uses both approved public profiles and Main selected-chord colors", () => {
  const images = sources();
  assert.deepEqual(images.map(image => image.slug), ["d-kurd-10", "f-sharp-serenity-neotone"]);
  assert.deepEqual(images.map(image => image.chord), ["Dm", "F#m"]);
  for (const [i, image] of images.entries()) {
    const fields = [...image.diagram.matchAll(/<tspan\b/g)].length;
    const highlighted = [...image.diagram.matchAll(/data-pitch-field=/g)].length;
    assert.equal(fields, [10, 19][i]);
    assert.ok(highlighted > 0 && highlighted < fields);
    assert.match(image.inputSha, /^[a-f0-9]{64}$/);
  }
  assert.notEqual(images[0].inputSha, images[1].inputSha);
});

test("static verification accepts a complete synthetic cohort and rejects internally consistent stale assets", t => {
  const { directory, inputs } = fixture(t);
  assert.doesNotThrow(() => verifyCohort(directory, inputs));
  const changed = inputs.map(image => ({...image}));
  changed[0].inputSha = "a".repeat(64);
  assert.throws(() => verifyCohort(directory, changed), /stale render inputs.*d-kurd-10/);
});

test("static verification rejects missing, altered or unlisted PNGs", t => {
  const { directory, manifest, inputs } = fixture(t);
  const first = path.basename(manifest.images["d-kurd-10"].asset);
  fs.renameSync(path.join(directory, first), path.join(directory, "orphan.png"));
  assert.throws(() => verifyCohort(directory, inputs), /missing file.*d-kurd-10/);
  fs.renameSync(path.join(directory, "orphan.png"), path.join(directory, first));
  fs.writeFileSync(path.join(directory, first), Buffer.concat([generic, Buffer.from([0])]));
  assert.throws(() => verifyCohort(directory, inputs), /image digest mismatch.*d-kurd-10/);
  fs.writeFileSync(path.join(directory, first), generic);
  fs.writeFileSync(path.join(directory, "orphan.png"), generic);
  assert.throws(() => verifyCohort(directory, inputs), /unlisted file.*orphan/);
});

test("retained images are verified and assets outside the public cohort are rejected", t => {
  const { directory, manifest, save, inputs } = fixture(t);
  const prior = Buffer.concat([generic, Buffer.from([0])]);
  const sha256 = createHash("sha256").update(prior).digest("hex");
  const name = "d-kurd-10." + sha256.slice(0, 16) + ".png";
  manifest.retained = [{asset: "scales/og/" + name, sha256, width: 1200, height: 630}];
  fs.writeFileSync(path.join(directory, name), prior);
  save();
  assert.doesNotThrow(() => verifyCohort(directory, inputs));
  fs.unlinkSync(path.join(directory, name));
  assert.throws(() => verifyCohort(directory, inputs), /missing file.*d-kurd-10/);
  manifest.retained = [];
  manifest.images["private-layout"] = manifest.images["d-kurd-10"];
  save();
  assert.throws(() => verifyCohort(directory, inputs), /exactly the public image cohort/);
});

test("an unpinned browser is accepted only in explicit preview verification", t => {
  const raster = { version: "0.0.0.0", platform: process.platform, arch: process.arch };
  const { directory, manifest, save, inputs } = fixture(t, sourceImages(raster));
  manifest.raster = raster;
  save();
  assert.throws(() => verifyCohort(directory, inputs), /pinned CI Chrome version/);
  assert.doesNotThrow(() => verifyCohort(directory, inputs, { preview: true }));
  assert.doesNotThrow(() => verifyCohort(directory, null, { historical: true }));
});

test("a truthful digest cannot hide a wrong-size PNG or a symlink", t => {
  const { directory, manifest, save, inputs } = fixture(t);
  const row = manifest.images["d-kurd-10"];
  fs.unlinkSync(path.join(directory, path.basename(row.asset)));
  const wrong = fs.readFileSync(path.join(__dirname, "..", "apple-touch-icon.png"));
  const sha = createHash("sha256").update(wrong).digest("hex");
  const name = "d-kurd-10." + sha.slice(0, 16) + ".png";
  manifest.images["d-kurd-10"] = { ...row, asset: "scales/og/" + name, sha256: sha };
  save();
  fs.writeFileSync(path.join(directory, name), wrong);
  assert.throws(() => verifyCohort(directory, inputs), /Wrong PNG dimensions.*d-kurd-10/);
  fs.unlinkSync(path.join(directory, name));
  fs.symlinkSync(path.join(__dirname, "..", "apple-touch-icon.png"), path.join(directory, name));
  assert.throws(() => verifyCohort(directory, inputs), /regular file.*d-kurd-10/);
});
