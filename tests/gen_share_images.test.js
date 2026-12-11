const assert = require("node:assert/strict");
const { fork, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { sourceImages, verifyCohort, publishCohort } = require("../tools/gen_share_images.cjs");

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

function renderedOutputs(inputs) {
  return inputs.map((item, index) => {
    const bytes = Buffer.concat([generic, Buffer.from([index])]);
    const digest = createHash("sha256").update(bytes).digest("hex");
    return {item, bytes, name: `${item.slug}.${digest.slice(0, 16)}.png`};
  });
}

function seedInterruptedFiles(directory, outputs) {
  for (const {name, bytes} of outputs) fs.writeFileSync(path.join(directory, name), bytes);
}

test("regeneration resumes exact orphaned PNGs and retains verified historical assets", async t => {
  for (const count of [1, 2]) {
    await t.test(`${count} complete output(s) before manifest replacement`, child => {
      const {directory, manifest, save, inputs} = fixture(child);
      const raster = {...manifest.raster};
      manifest.raster.version = "0.0.0.0";
      manifest.images["d-kurd-10"].input_sha256 = "a".repeat(64);
      save();
      const outputs = renderedOutputs(inputs);
      seedInterruptedFiles(directory, outputs.slice(0, count));
      assert.throws(() => verifyCohort(directory, inputs, {historical: true}), /unlisted file/);
      const result = publishCohort(directory, raster, outputs);
      assert.deepEqual(result.retained.map(row => row.asset), Object.values(manifest.images).map(row => row.asset));
      assert.deepEqual(Object.values(result.images).map(row => row.asset), outputs.map(row => "scales/og/" + row.name));
      for (const {name, bytes} of outputs) assert.deepEqual(fs.readFileSync(path.join(directory, name)), bytes);
      assert.equal(fs.readdirSync(directory).length, 5);
      assert.deepEqual(verifyCohort(directory, inputs), result);
    });
  }
});

test("first generation resumes only exact orphaned PNGs without an existing manifest", async t => {
  for (const count of [0, 1, 2]) {
    await t.test(`${count} complete output(s) before the first manifest`, child => {
      const {directory, manifest, inputs} = fixture(child);
      for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name));
      const outputs = renderedOutputs(inputs);
      seedInterruptedFiles(directory, outputs.slice(0, count));
      assert.throws(() => verifyCohort(directory, inputs), /missing file manifest/);
      const result = publishCohort(directory, manifest.raster, outputs);
      assert.deepEqual(result.retained, []);
      assert.deepEqual(verifyCohort(directory, inputs), result);
      assert.deepEqual(fs.readdirSync(directory).sort(), ["manifest.json", ...outputs.map(row => row.name)].sort());
    });
  }
});

function inventory(directory) {
  return fs.readdirSync(directory).sort().map(name => {
    const file = path.join(directory, name);
    return [name, fs.lstatSync(file).isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file)];
  });
}

test("retry refuses unknown, mismatched or symlink orphans without touching the cohort", async t => {
  for (const withManifest of [true, false]) {
    for (const problem of ["unlisted file", "Immutable share image path collision", "regular file"]) {
      await t.test(`${withManifest ? "existing" : "first"} generation rejects ${problem}`, child => {
        const {directory, manifest, inputs} = fixture(child);
        if (!withManifest) {
          for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name));
        }
        const outputs = renderedOutputs(inputs);
        const file = path.join(directory, outputs[0].name);
        if (problem === "unlisted file") fs.writeFileSync(path.join(directory, "unrelated.png"), generic);
        else if (problem === "regular file") fs.symlinkSync(path.join(__dirname, "..", "og.png"), file);
        else fs.writeFileSync(file, generic);
        const before = inventory(directory);
        assert.throws(() => publishCohort(directory, manifest.raster, outputs), new RegExp(problem));
        assert.deepEqual(inventory(directory), before);
      });
    }
  }
});

test("an interrupted asset install leaves only complete PNGs and the historical manifest", t => {
  const {directory, manifest, inputs} = fixture(t);
  const outputs = renderedOutputs(inputs);
  const before = inventory(directory);
  const originalLink = fs.linkSync;
  let writes = 0;
  const link = t.mock.method(fs, "linkSync", (source, destination) => {
    if (++writes === 2) throw new Error("simulated install interruption");
    originalLink(source, destination);
  });
  assert.throws(() => publishCohort(directory, manifest.raster, outputs), /simulated install interruption/);
  link.mock.restore();
  const after = inventory(directory);
  assert.deepEqual(after.filter(([name]) => name !== outputs[0].name), before);
  assert.deepEqual(fs.readFileSync(path.join(directory, outputs[0].name)), outputs[0].bytes);
  assert.throws(() => verifyCohort(directory, inputs), /unlisted file/);
  const result = publishCohort(directory, manifest.raster, outputs);
  assert.deepEqual(verifyCohort(directory, inputs), result);
});

test("preview refuses a checkout path behind an ancestor symlink before generation", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hpt-share-preview-alias-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const root = path.resolve(__dirname, "..");
  const alias = path.join(directory, "checkout");
  fs.symlinkSync(root, alias);
  const cli = path.join(root, "tools", "gen_share_images.cjs");
  const target = path.join(alias, "scales", "nonexistent-preview");
  const result = spawnSync(process.execPath, [cli, "--verify-preview", target], {encoding: "utf8"});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Preview directory must be outside the checkout/);

  const external = path.join(directory, "external");
  fs.mkdirSync(external);
  const {directory: cohort} = fixture(t);
  fs.cpSync(cohort, path.join(external, "cohort"), {recursive: true});
  const externalAlias = path.join(directory, "external-alias");
  fs.symlinkSync(external, externalAlias);
  const accepted = spawnSync(process.execPath, [cli, "--verify-preview", path.join(externalAlias, "cohort")],
    {encoding: "utf8"});
  assert.equal(accepted.status, 0, accepted.stderr);
  const terminal = spawnSync(process.execPath, [cli, "--verify-preview", externalAlias], {encoding: "utf8"});
  assert.equal(terminal.status, 1);
  assert.match(terminal.stderr, /Preview directory must not be a symlink/);

  const alternateCase = path.join(path.dirname(root), path.basename(root).toUpperCase());
  const alternate = fs.statSync(alternateCase, {throwIfNoEntry: false});
  const checkout = fs.statSync(root);
  if (alternateCase !== root && alternate?.dev === checkout.dev && alternate.ino === checkout.ino) {
    const caseResult = spawnSync(process.execPath,
      [cli, "--verify-preview", path.join(alternateCase, "scales", "og")], {encoding: "utf8"});
    assert.equal(caseResult.status, 1);
    assert.match(caseResult.stderr, /Preview directory must be outside the checkout/);
  }
});

const pausedBrowser = String.raw`
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const path = require("node:path");
  const browser = require.resolve("./checkout/tests/helpers/cdp.js");
  const png = fs.readFileSync(path.join(__dirname, "checkout", "og.png")).toString("base64");
  require.cache[browser] = { exports: { launch: async () => {
    let html, paused = false;
    return {
      async setViewport() {}, async close() {}, async waitFor() {},
      async eval() {
        return { count: [...html.matchAll(/<tspan\b/g)].length, left: 300, right: 900 };
      },
      async send(method, params) {
        switch (method) {
          case "Browser.getVersion": return { product: "Chrome/0.0.0.0" };
          case "Page.navigate":
            html = Buffer.from(params.url.split(",")[1], "base64").toString();
            if (!paused) {
              paused = true;
              await new Promise(resolve => {
                process.once("message", message => {
                  assert.equal(message, "continue");
                  resolve();
                });
                process.send("rendering");
              });
            }
            return {};
          case "DOM.getDocument": return { root: { nodeId: 1 } };
          case "DOM.querySelector":
            return { nodeId: params.selector === "#scale-title" ? 2 : 3 };
          case "CSS.getPlatformFontsForNode":
            return { fonts: [{ isCustomFont: true, familyName: params.nodeId === 2 ? "Marcellus" : "Nunito Sans" }] };
          case "Page.captureScreenshot": return { data: png };
          default: return {};
        }
      }
    };
  } } };
`;

function previewWorkspace(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hpt-preview-render-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = path.resolve(__dirname, "..");
  const checkout = path.join(scratch, "checkout");
  for (const directory of ["tools", "tests/helpers", "scales", ".github/workflows"]) {
    fs.mkdirSync(path.join(checkout, directory), { recursive: true });
  }
  for (const file of ["index.html", "og.png", "brand", "fonts", ".github/workflows/validate.yml",
    "tools/sandbox.js", "tools/scale_pages.json", "tools/neotone_page.json"]) {
    fs.symlinkSync(path.join(source, file), path.join(checkout, file));
  }
  fs.cpSync(path.join(source, "scales", "og"), path.join(checkout, "scales", "og"), { recursive: true });
  fs.copyFileSync(path.join(source, "tools", "gen_share_images.cjs"), path.join(checkout, "tools", "gen_share_images.cjs"));
  fs.writeFileSync(path.join(checkout, "tests", "helpers", "cdp.js"), 'throw new Error("Missing synthetic renderer");');
  const preload = path.join(scratch, "paused-browser.cjs");
  fs.writeFileSync(preload, pausedBrowser);
  return { scratch, checkout, preload };
}

async function previewAtRender(t, workspace, target, change) {
  const { checkout, preload } = workspace;
  const file = path.join(checkout, "tools", "gen_share_images.cjs");
  const child = fork(file, ["--preview", target], { execArgv: ["--require", preload], silent: true });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdout.resume();
  const exit = once(child, "close").then(([status]) => ({ status, stderr }));
  const reached = once(child, "message", { signal: AbortSignal.timeout(8000) }).then(([message]) => message);
  const state = await Promise.race([reached, exit]);
  assert.equal(state, "rendering", JSON.stringify(state));
  change?.();
  child.send("continue");
  return exit;
}

test("preview accepts a stable external path and creates missing directories only after rendering", { timeout: 10000 }, async t => {
  const workspace = previewWorkspace(t);
  const directory = path.join(workspace.scratch, "external");
  const alias = path.join(workspace.scratch, "external-alias");
  fs.mkdirSync(directory);
  fs.symlinkSync(directory, alias);
  const target = path.join(alias, "missing", "preview");
  const first = await previewAtRender(t, workspace, target, () => {
    assert.deepEqual(fs.readdirSync(directory), []);
  });
  assert.equal(first.status, 0, first.stderr);
  const before = inventory(target);
  assert.equal(before.length, 3);
  assert(before.some(([name]) => name === "manifest.json"));

  const second = await previewAtRender(t, workspace, target);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(inventory(target), before);
});

test("preview revalidates its destination after the renderer closes", async t => {
  const scenarios = [
    ["a moved ancestor", ["external", "preview"], (ancestor, moved) => fs.renameSync(ancestor, moved)],
    ["a replaced ancestor", ["external", "preview"], (ancestor, moved) => {
      fs.renameSync(ancestor, moved);
      fs.mkdirSync(ancestor);
    }],
    ["a replaced target", ["external"], (destination, moved) => {
      fs.renameSync(destination, moved);
      fs.mkdirSync(destination);
    }],
    ["a newly created intermediate", ["external", "missing", "preview"], ancestor => {
      fs.mkdirSync(path.join(ancestor, "missing"));
    }],
    ["a newly created target", ["external", "preview"], ancestor => {
      fs.mkdirSync(path.join(ancestor, "preview"));
    }],
  ];
  for (const [name, parts, change] of scenarios) {
    await t.test(name, { timeout: 10000 }, async child => {
      const workspace = previewWorkspace(child);
      const ancestor = path.join(workspace.scratch, parts[0]);
      const destination = path.join(workspace.scratch, ...parts);
      const moved = path.join(workspace.scratch, "moved");
      const cohort = path.join(workspace.checkout, "scales", "og");
      const before = inventory(cohort);
      fs.mkdirSync(ancestor);
      const result = await previewAtRender(child, workspace, destination, () => change(ancestor, moved));
      assert.equal(result.status, 1, "preview must refuse " + name);
      assert.match(result.stderr, /Preview destination changed while rendering/);
      assert.deepEqual(inventory(cohort), before);
      if (fs.existsSync(destination)) assert.deepEqual(fs.readdirSync(destination), []);
      if (fs.existsSync(moved)) assert.deepEqual(fs.readdirSync(moved), []);
    });
  }
});
