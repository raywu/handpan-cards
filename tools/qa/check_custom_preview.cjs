const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {once} = require("node:events");
const {readFile} = require("node:fs/promises");
const {createServer} = require("node:http");
const path = require("node:path");
const {launch} = require("../../tests/helpers/cdp.js");

const dev = "https://handpan-cards-dev.pages.dev";
const routes = "/qa/custom-preview/";
const fixtures = {
  standard: {
    code: "6/(D3)_A3_D4_E4_F4_G4_C5_uF5/Synthetic+Standard/393ec8",
    sha: "46f3378c9f56b849cdd5198c1f4c3fd8ce303a317a793f2611519e83ce90a87f",
    width: 320,
  },
  neotone: {
    code: "7/(G2)_uC3_D3_F3_G3_A3_B3_D4_F4_uG4/Synthetic+Neotone/pair-r50.r53.r55.r57.r59.r62.r65.-.-.b48.-.-.-.-.-.-.-.b67/c026ff",
    sha: "3d3469a30b06d9c3eaa03f99f591d6eb57f59eb126cc547d1e24c6e1e8be3998",
    width: 390,
  },
};
const contentType = {
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".woff": "font/woff",
  ".css": "text/css",
  ".txt": "text/plain",
};
let origin = dev;
let server;
const requested = [];
let fault = "";

async function serve(root) {
  server = createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    requested.push(url.pathname);
    const file = path.join(root, url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname);
    try {
      let data = await readFile(file);
      const kind = contentType[path.extname(file)] || "application/octet-stream";
      if (kind.startsWith("text/html")) {
        let html = data.toString().replaceAll(dev, origin);
        if (fault === "omit-save" && url.pathname === routes + "play/") {
          html = html.replace("if (!base && result.created) customPreviewQA?.saved(result.instanceId, d);", "");
        }
        if (fault === "stale-title" && url.pathname === routes + "standard/") {
          html = html.replace('property="og:title" content="Synthetic Standard',
            'property="og:title" content="Wrong fixture');
        }
        if (fault === "stale-clipboard" && url.pathname === routes + "play/") {
          html = html.replace("href === location.href || customPreviewQA?.promoted(href, location.href)",
            "href === location.href");
        }
        data = Buffer.from(html);
      }
      if (fault === "wrong-image" && url.pathname.endsWith("/standard/preview.png")) {
        data = await readFile(path.join(root, routes, "neotone/preview.png"));
      }
      res.writeHead(200, {"Content-Type": kind, "X-Robots-Tag": "noindex"}).end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
}

async function check() {
  const local = process.argv[2] && process.argv[2] !== "--served";
  if (local) await serve(path.resolve(process.argv[2]));
  const browser = await launch();
  assert(browser, "This check requires Chromium");
  try {
    await browser.send("Emulation.setTouchEmulationEnabled", {enabled: true, maxTouchPoints: 1});
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {source: `
      window.qaShared = [];
      window.qaCopied = [];
      window.qaExternal = [];
      const scenario = new URL(location.href).searchParams.get("preview-qa");
      if (scenario === "standard" || scenario === "neotone") localStorage.setItem("hpfc", '{"lang":"en"}');
      if (scenario === "neotone") {
        localStorage.setItem("hpfc.sync.v1", JSON.stringify({
          v: 1, userId: "synthetic-preview-qa", refresh: "fixture-only",
          project: "https://cknlvnxyjwcjzzrmlhum.supabase.co", accessExp: 0,
        }));
      }
      const originalFetch = window.fetch.bind(window);
      window.fetch = (resource, opts) => {
        const url = new URL(resource instanceof Request ? resource.url : resource, location.href);
        if (url.origin !== location.origin || url.href.includes("supabase") || url.pathname.startsWith("/auth/v1")) {
          qaExternal.push(url.origin);
          return Promise.reject(new Error("External fixture request"));
        }
        if (url.pathname.startsWith("/qa/custom-preview/") && opts?.credentials !== "omit") {
          qaExternal.push("fixture credentials");
          return Promise.reject(new Error("Fixture requests must omit credentials"));
        }
        return originalFetch(resource, opts);
      };
      const previewDigest = crypto.subtle?.digest.bind(crypto.subtle);
      if (previewDigest) {
        crypto.subtle.digest = async (...args) => {
          const hash = await previewDigest(...args);
          if (window.qaRaceHash) {
            location.hash = window.qaRaceHash;
            window.qaRaceHash = "";
          }
          return hash;
        };
      }
      Object.defineProperty(navigator, "clipboard", {value: {writeText: async url => qaCopied.push(url)}});
      Object.defineProperty(navigator, "share", {value: ({url}) => {
        qaShared.push(url);
        if (window.qaHoldShare) return new Promise((resolve, reject) => { window.qaReject = reject; });
        return Promise.resolve();
      }});
      Object.defineProperty(navigator, "canShare", {value: () => !window.qaUseClipboard});
    `});
    const current = () => browser.eval("return location.href");
    const visit = async (scenario, width) => {
      await browser.setViewport(width, 844, true);
      await browser.goto(origin + routes + "play/?preview-qa=" + scenario + "#add");
      await browser.waitFor("!!document.querySelector('#editor-save:not(:disabled)')", {label: "DEV Add Scale fixture"});
      const controls = await browser.eval("return Array.from(document.querySelectorAll('#editor button, #editor label')).map(el=>el.textContent).join(' ')");
      assert.doesNotMatch(controls, /link preview|withdraw|retry preview/i);
      assert(await browser.eval("return document.documentElement.scrollWidth <= innerWidth"));
    };
    const observeSaveIntents = () => browser.eval(`
      const saved = customPreviewQA.saved;
      window.qaSaveIntents = [];
      customPreviewQA.saved = (id, deck) => { qaSaveIntents.push({id, route: routeFor(deck)}); saved(id, deck); };
    `);
    const clearSyntheticCollection = async () => {
      // This runs in the harness's isolated profile, never on the owner's browser.
      await browser.send("Storage.clearDataForOrigin", {origin, storageTypes: "indexeddb,local_storage"});
    };
    const save = async fixture => {
      await browser.click("#editor-save");
      await browser.waitFor("location.hash.startsWith('#s=') && document.querySelector('#scale-sheet').hidden", {label: "local Save and editor exit"});
      const regular = origin + "/#s=" + fixture.code;
      assert.equal(await current(), regular, "the local scale opens before the verified preview");
      return regular;
    };
    for (const [name, fixture] of Object.entries(fixtures)) {
      const canonical = origin + routes + name + "/";
      await visit(name, fixture.width);
      const historyLength = await browser.eval("return history.length");
      assert.equal(await browser.eval("return SYNC_CFG"), null);
      assert.equal(await browser.eval("return localStorage.getItem('hpfc')"), '{"lang":"en"}');
      assert(await browser.eval(`return indexedDB.databases().then(dbs => dbs.some(db => db.name === "qa-preview:hpfc.saved-scales.v1") && dbs.every(db => !db.name.startsWith("hpfc.saved-scales")))`));
      if (name === "neotone") {
        assert.equal(await browser.eval("return JSON.parse(localStorage.getItem('hpfc.sync.v1')).userId"),
          "synthetic-preview-qa");
      }
      const regular = await save(fixture);
      await browser.eval("window.qaHoldShare=true");
      await browser.click("#share-copy");
      await browser.waitFor("qaShared.length === 1", {label: "Share invokes native handoff"});
      assert.equal(await browser.eval("return qaShared[0]"), regular);
      await browser.eval("document.querySelector('#share-copy').focus()");
      await browser.waitFor(`location.pathname === ${JSON.stringify(routes + name + "/")}`, {timeout: 9000, label: "preview ready without input"});
      const ready = await current();
      assert.equal(await browser.eval("return history.length"), historyLength);
      assert.equal(await browser.eval("return document.activeElement.id"), "share-copy");
      await browser.eval("window.qaHoldShare=false; qaReject(new Error('synthetic native rejection'))");
      await browser.waitFor("qaCopied.length === 1", {label: "captured regular URL clipboard fallback"});
      assert.equal(await browser.eval("return qaCopied[0]"), regular);
      await browser.click("#share-copy");
      await browser.waitFor("qaShared.length === 2");
      assert.equal(await browser.eval("return qaShared[1]"), ready);
      await browser.eval("window.qaUseClipboard=true");
      await browser.click("#share-copy");
      await browser.waitFor("qaCopied.length === 2");
      assert.equal(await browser.eval("return qaCopied[1]"), ready);
      assert.deepEqual(await browser.eval("return qaExternal"), []);
      const exported = await browser.eval("return backupRows()");
      assert(exported.some(row => row.link === regular));
      assert(exported.every(row => row.link.startsWith(origin + "/#s=")), "backup links keep their own layouts");
      const html = await fetch(canonical, {redirect: "error"}).then(async response => {
        assert.equal(response.status, 200);
        assert.match(response.headers.get("x-robots-tag"), /noindex/);
        return response.text();
      });
      const image = html.match(/property="og:image" content="([^"]+)"/)?.[1];
      assert.equal(image, canonical + "preview.png");
      assert(html.includes(`property="og:title" content="Synthetic ${name === "standard" ? "Standard" : "Neotone"} · Handpan Theory"`));
      const png = Buffer.from(await fetch(image, {redirect: "error"}).then(async response => {
        assert.equal(response.status, 200);
        assert.match(response.headers.get("content-type"), /^image\/png/);
        return response.arrayBuffer();
      }));
      assert.equal(createHash("sha256").update(png).digest("hex"), fixture.sha);
      assert.equal(png.readUInt32BE(16), 1200);
      assert.equal(png.readUInt32BE(20), 630);
      assert(html.includes('<a href="' + routes + "play/?preview-qa=recipient#s="));
      if (name === "standard") {
        await browser.send("Storage.clearDataForOrigin", {origin, storageTypes: "indexeddb,local_storage"});
      }
      await browser.send("Page.navigate", {url: origin + "/robots.txt"});
      await browser.waitFor(`location.href === ${JSON.stringify(origin + "/robots.txt")}`);
      await browser.eval(`location.assign(${JSON.stringify(ready)})`);
      await browser.waitFor(`location.href === ${JSON.stringify(regular)} && typeof booted !== "undefined" && booted && routeFor(deck()) === location.hash`, {label: "recipient opens exact layout"});
      assert.deepEqual(await browser.eval("return qaExternal"), []);
      console.log(name + ": Save, native Share, clipboard, raw image and recipient verified");
      if (name === "standard") {
        await visit("standard", 380);
        await observeSaveIntents();
        await save(fixture);
        assert.deepEqual(await browser.eval("return qaSaveIntents"), [],
          "an identical Save reuses the existing scale without registering another preview");
      }
    }
    await clearSyntheticCollection();
    await visit("fail", 380);
    const regular = await save(fixtures.standard);
    await browser.waitFor("document.querySelector('.announce')?.textContent.includes('Preview unavailable')", {timeout: 12000, label: "terminal preview fallback"});
    assert.equal(await current(), regular);
    await clearSyntheticCollection();
    await visit("recover", 380);
    await save(fixtures.standard);
    await browser.waitFor("location.pathname === '/qa/custom-preview/standard/'", {timeout: 12000, label: "automatic retry succeeds"});
    assert.deepEqual(await browser.eval("return qaExternal"), []);
    await clearSyntheticCollection();
    await visit("standard", 380);
    await save(fixtures.standard);
    const kurd = '#decks [data-selection-kind="builtin"][data-selection-id="kurd"]';
    await browser.eval(`document.querySelector(${JSON.stringify(kurd)}).scrollIntoView({block:"nearest",inline:"nearest"})`);
    await browser.click(kurd);
    await browser.waitFor("location.hash === '#deck=d-kurd-10' && selection.kind === 'builtin' && selection.id === 'kurd'", {label: "selection switched while pending"});
    await new Promise(resolve => setTimeout(resolve, 2200));
    assert.equal(await current(), origin + "/#deck=d-kurd-10");
    await clearSyntheticCollection();
    await visit("standard", 380);
    await save(fixtures.standard);
    await browser.eval("window.qaRaceHash = '#deck=d-kurd-10'");
    await browser.waitFor("location.hash === '#deck=d-kurd-10' && selection.kind === 'builtin' && selection.id === 'kurd'",
      {label: "incoming hash navigation survives image verification"});
    assert.equal(await current(), origin + "/#deck=d-kurd-10");
    await clearSyntheticCollection();
    await visit("standard", 380);
    await observeSaveIntents();
    await browser.eval(`
      void navigator.locks.request("qa-preview:handpan-cards:saved-scales:v1", () =>
        new Promise(resolve => { window.qaReleaseSave = resolve; }));
    `);
    await browser.waitFor("typeof qaReleaseSave === 'function'", {label: "fixture save lock held"});
    await browser.click("#editor-save");
    await browser.waitFor("editorSession?.saving", {label: "first save awaiting its commit"});
    await browser.eval("document.querySelector('#editor-name').focus(); document.querySelector('#editor-name').select()");
    await browser.send("Input.insertText", {text: "A newer draft"});
    await browser.eval("qaReleaseSave()");
    await browser.waitFor("!savePending && editorSession?.kind === 'saved' && editingBase?.selection.id",
      {label: "save acknowledgement preserves newer draft"});
    assert.equal(await browser.eval("return document.querySelector('#editor-name').value"), "A newer draft");
    assert.equal(await browser.eval("return document.activeElement.id"), "editor-name");
    const savedId = await browser.eval("return editingBase.selection.id");
    assert.deepEqual(await browser.eval("return qaSaveIntents"),
      [{id: savedId, route: "#s=" + fixtures.standard.code}], "the exact acknowledged creation starts one preview");
    await browser.click("#editor-back");
    await browser.waitFor("!document.querySelector('#editor-dialog').hidden", {label: "existing unsaved draft confirmation"});
    await browser.click("#editor-dlg-discard");
    const savedChip = '#decks [data-selection-id="' + savedId + '"]';
    await browser.waitFor("document.querySelector('#scale-sheet').hidden && !pendingPop");
    await browser.eval(`document.querySelector(${JSON.stringify(savedChip)}).scrollIntoView({block:"nearest",inline:"nearest"})`);
    await browser.click(savedChip);
    await browser.waitFor("location.pathname === '/qa/custom-preview/standard/'",
      {timeout: 10000, label: "original first save gets a preview after leaving the newer draft"});
    console.log("failure, automatic recovery, stale completion, navigation and save acknowledgement verified");
  } catch (error) {
    if (local) console.error("local fixture requests:", requested);
    console.error("browser state:", await browser.eval("return {url:location.href,title:document.title,ready:typeof booted === 'undefined' ? null : booted}").catch(() => null));
    throw error;
  } finally {
    await browser.close();
  }
}

fault = process.env.CUSTOM_PREVIEW_QA_FAULT || "";
check().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server?.close(); server?.closeAllConnections(); });
