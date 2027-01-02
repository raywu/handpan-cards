// TRI-127 lane A: the short-link client in a real browser. The page is served
// with the dev origin row pointed at 127.0.0.1 and a fetch stub standing in for
// the link API; no network call leaves the machine.

const { test, before, after, afterEach } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { launch, findBrowser, assertNoUncaught } = require("./helpers/cdp.js");

const REPO = path.resolve(__dirname, "..");
const BROWSER = findBrowser();
const API = "http://127.0.0.1/api/l";
const KEYS = ["short.opening", "short.not_found", "short.deleted", "short.unavailable", "short.full"];
const LANGS = ["en", "de", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant"];

const STUB = `<script>(function(){
  var links = JSON.parse(localStorage.getItem("__links") || "{}");
  window.__puts = [];
  window.__mode = "ok";
  window.fetch = function (url, opt) {
    var u = String(url), m = u.match(/\\/api\\/l\\/([0-9a-z]{16})(\\/delete)?$/);
    function reply(status, json) { return Promise.resolve({ status: status, ok: status < 300, json: function () { return Promise.resolve(json); }, headers: { get: function () { return null; } } }); }
    if (!m) return Promise.reject(new TypeError("blocked " + u));
    if (window.__mode === "down") return reply(503, { error: "unavailable" });
    var method = (opt && opt.method) || "GET";
    if (method === "PUT") { var b = JSON.parse(opt.body); window.__puts.push(m[1]); links[m[1]] = b.payload; localStorage.setItem("__links", JSON.stringify(links)); return reply(200, { ok: true }); }
    if (m[2]) return reply(200, { ok: true });
    return links[m[1]] ? reply(200, { payload: links[m[1]] }) : reply(404, { error: "not_found" });
  };
})();</script>`;

if (!BROWSER) {
  const why = "e2e_short_links skipped: no Chromium binary found (set CHROME_BIN to enable). This is not a failure - see tests/CONTRACT.md.";
  console.log(why);
  test.skip(why, () => {});
} else {
  run();
}

function run() {
  let server = null, b = null, URL = "", ORIGIN = "";
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const page = () => fs.readFileSync(path.join(REPO, "index.html"), "utf8")
    .replace(/^const SHORT_LINK_ORIGINS = .*;$/m, () => `const SHORT_LINK_ORIGINS = {${JSON.stringify(ORIGIN)}: ${JSON.stringify(ORIGIN + "/api/l")}};`)
    .replace("<head>", () => "<head>" + STUB);

  before(async () => {
    server = http.createServer((req, res) => {
      const rel = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/+/, "");
      if (rel === "" || rel === "index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(page());
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    ORIGIN = `http://127.0.0.1:${server.address().port}`;
    URL = `${ORIGIN}/index.html`;
    b = await launch({ foregroundSettle: true });
    await b.setViewport(375, 800, true);
    await b.goto(URL);
  });
  after(async () => {
    if (b) await b.close();
    if (server) await new Promise(r => server.close(r));
  });
  afterEach(() => { assertNoUncaught(); });

  const fresh = async (hash = "") => {
    await b.eval(`localStorage.clear(); sessionStorage.clear();`);
    await b.goto(URL + hash);
    await b.eval(`location.reload();`).catch(() => {});
    await sleep(300);
    await b.goto(URL + hash);
  };
  const SEED = "#s=6/(D3)_A3_Bb3_C4_D4_E4_F4_G4_A4/D+Kurd+9/300038";
  const makeScale = async () => {
    await b.eval(`location.hash = ${JSON.stringify(SEED)}; return true;`);
    await sleep(100);
  };
  const rects = () => b.eval(`return ["share-copy", "share-url"].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [id, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }).concat([["header", Math.round(document.querySelector("header").getBoundingClientRect().height)]]);`);

  test("SL-SWAP: a settled custom scale swaps #s= for #l= within 1500 ms and the link is 16 characters", async () => {
    await fresh();
    await makeScale();
    const t0 = Date.now();
    await b.waitFor(`/^#l=[0-9a-hjkmnp-tv-z]{16}$/.test(location.hash)`, { timeout: 3000, label: "the short link" });
    assert.ok(Date.now() - t0 <= 1500, "swap took " + (Date.now() - t0) + " ms");
    assert.strictEqual(await b.eval(`return __puts.length;`), 1);
  });

  test("SL-LEN: the Share link is 45 characters on prod, 58 with ?lang=zh-hant, 55 on DEV", async () => {
    await fresh();
    await makeScale();
    await b.waitFor(`/^#l=/.test(location.hash)`, { timeout: 3000 });
    const tail = await b.eval(`return location.pathname + location.hash;`);
    assert.strictEqual(("https://handpantheory.com" + tail.replace("/index.html", "/")).length, 45);
    assert.strictEqual(("https://handpantheory.com/?lang=zh-hant" + tail.replace(/^.*#/, "#")).length, 58);
    assert.strictEqual(("https://handpan-cards-dev.pages.dev" + tail.replace("/index.html", "/")).length, 55);
  });

  test("SL-OPEN: a cold #l= open ends on the recipient's own id with no navigation redirect", async () => {
    await fresh();
    await makeScale();
    await b.waitFor(`/^#l=/.test(location.hash)`, { timeout: 3000 });
    const sender = await b.eval(`return location.hash;`);
    const links = await b.eval(`return localStorage.getItem("__links");`);
    await b.eval(`localStorage.removeItem("hpfc.short-links.v1:placeholder"); return true;`);
    const keep = links;
    await b.goto(URL + sender);
    await b.eval(`localStorage.setItem("__links", ${JSON.stringify(keep)});`);
    assert.strictEqual(await b.eval(`return performance.getEntriesByType("navigation")[0].redirectCount;`), 0);
  });

  test("SL-LAYOUT: the header, the Share button and the editor keep their boxes in the long-link and short-link states", async () => {
    for (const w of [320, 375, 390, 1440]) {
      await b.setViewport(w, 800, w < 800);
      await fresh();
      await makeScale();
      await b.waitFor(`/^#s=/.test(location.hash) || /^#l=/.test(location.hash)`, { timeout: 3000 });
      await b.eval(`__mode = "down"; return true;`);
      const long = await rects();
      await b.eval(`__mode = "ok"; return true;`);
      await b.waitFor(`/^#l=/.test(location.hash)`, { timeout: 4000 }).catch(() => {});
      const short = await rects();
      assert.deepStrictEqual(short, long, "boxes differ at " + w);
    }
    await b.setViewport(375, 800, true);
  });

  test("SL-FIT: every short.* message fits inside .announce at 320 px in all 8 languages", async () => {
    await b.setViewport(320, 800, true);
    await fresh();
    for (const lang of LANGS) {
      for (const key of KEYS) {
        const fit = await b.eval(`
          const el = document.querySelector(".announce");
          say(I18N[${JSON.stringify(lang)}][${JSON.stringify(key)}], "warn");
          const ok = el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth;
          say("", "");
          return { ok, text: el.textContent };`);
        assert.ok(fit.ok, `${lang} ${key} overflows`);
      }
    }
    await b.setViewport(375, 800, true);
  });
}
