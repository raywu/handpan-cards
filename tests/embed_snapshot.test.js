const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readSnapshotQuery, readSnapshotFragment } = require("../tools/embed_snapshot.js");

const fixtureDir = path.join(__dirname, "fixtures", "share_links_v1");
const sample = JSON.parse(fs.readFileSync(path.join(fixtureDir, "v8.json"), "utf8")).entries[0].link;
const diagram = [1, "standard", [], {}];
const fromBytes = bytes => Buffer.from(bytes).toString("base64url");
const encoded = fromBytes(JSON.stringify(diagram));
const fragment = (share = sample, projection = encoded) => `#s=${share}&p=${projection}`;
const error = code => ({ ok: false, code });

test("snapshot query allowlists its raw discriminator and controls", () => {
  assert.deepEqual(readSnapshotQuery("?source=snapshot"), {
    ok: true, value: { source: "snapshot", brand: "credit", lang: "en" },
  });
  assert.deepEqual(readSnapshotQuery("?lang=zh-Hant&brand=none&source=snapshot"), {
    ok: true, value: { source: "snapshot", brand: "none", lang: "zh-Hant" },
  });
  assert.deepEqual(readSnapshotQuery("?source=snapshot&brand=co&lang=de"), {
    ok: true, value: { source: "snapshot", brand: "co", lang: "de" },
  });
  for (const search of [
    undefined, "", "source=snapshot", "?brand=co", "?source=custom",
    "?source=snapshot&source=snapshot", "?source=&source=snapshot",
    "?source=snapshot&brand=co&brand=none", "?source=snapshot&lang=en&lang=de",
    "?source=snapshot&linkout=1", "?source=snapshot&practice=1",
    "?%73ource=snapshot", "?source=snap%73hot", "?source=snapshot&lang=zh%2DHant",
    "?source=snapshot&", "?source=snapshot&&brand=credit", "?source=snapshot&brand=co=no",
    "?source=snapshot&lang=zh-hant", "?source=snapshot&brand=", "?source=snapshot&lang=pl",
  ]) {
    assert.deepEqual(readSnapshotQuery(search), error("INVALID_SNAPSHOT_QUERY"), String(search));
  }
});

test("new widget placement is bounded and optional on old links", () => {
  for (const placement of ["above", "below"]) {
    const query = "?source=snapshot&brand=none&lang=zh-Hant&practice=1&placement=" + placement;
    const result = readSnapshotQuery(query);
    assert.deepEqual(result, { ok: true, value: {
      source: "snapshot", brand: "none", lang: "zh-Hant", practice: true, placement,
    } });
  }
  for (const suffix of ["left", "right", "above&placement=below", "%61bove", ""]) {
    assert.deepEqual(readSnapshotQuery("?source=snapshot&placement=" + suffix), error("INVALID_SNAPSHOT_QUERY"));
  }
  assert.equal(Object.hasOwn(readSnapshotQuery("?source=snapshot").value, "placement"), false);
});

test("snapshot color options are bounded and optional on old links", () => {
  const base = "?source=snapshot&brand=none&lang=zh-Hant&practice=1&placement=above";
  for (let palette = 1; palette <= 10; palette++) {
    assert.deepEqual(readSnapshotQuery(base + "&palette=" + palette + "&notes=pitch"), {
      ok: true, value: { source: "snapshot", brand: "none", lang: "zh-Hant",
        practice: true, placement: "above", palette, pitchColors: true },
    });
  }
  assert.deepEqual(readSnapshotQuery("?source=snapshot&palette=3"), {
    ok: true, value: { source: "snapshot", brand: "credit", lang: "en", palette: 3 },
  });
  assert.deepEqual(readSnapshotQuery("?source=snapshot&notes=pitch"), {
    ok: true, value: { source: "snapshot", brand: "credit", lang: "en", pitchColors: true },
  });
  assert.deepEqual(readSnapshotQuery("?source=snapshot"), {
    ok: true, value: { source: "snapshot", brand: "credit", lang: "en" },
  });
  for (const suffix of [
    "palette=0", "palette=11", "palette=01", "palette=%31", "palette=+1", "Palette=1",
    "palette=-1", "palette=1.0", "palette=", "palette=1&palette=2", "palette=1&palette=1",
    "notes=off", "notes=Pitch", "notes=%70itch", "notes=pitch&notes=pitch", "note=pitch",
    "palette=10&notes=pitchx",
  ]) {
    assert.deepEqual(readSnapshotQuery("?source=snapshot&" + suffix),
      error("INVALID_SNAPSHOT_QUERY"), suffix);
  }
  assert.deepEqual(readSnapshotQuery(base + "&palette=10&notes=pitchx"), error("INVALID_SNAPSHOT_QUERY"));
});

test("snapshot framing preserves every existing frozen app share byte-for-byte", () => {
  const files = fs.readdirSync(fixtureDir).filter(name => /^v[1-9][0-9]*\.json$/.test(name));
  assert.ok(files.length >= 8);
  for (const file of files) {
    const { entries } = JSON.parse(fs.readFileSync(path.join(fixtureDir, file), "utf8"));
    assert.ok(entries.length > 0, file);
    for (const { id, link } of entries) {
      assert.deepEqual(readSnapshotFragment(fragment(link)), {
        ok: true, value: { share: link, projection: diagram },
      }, `${file} ${id}`);
    }
  }
  // The real app decoder, operating later, gives '+' and %26 their meaning.
  const lexical = "B/(C3)_Es4/A+B%26C%2B/grid-rim-4.1.3/000000";
  assert.equal(readSnapshotFragment(fragment(lexical)).value.share, lexical);
});

test("snapshot framing accepts the 256-field physical layout transport witness", () => {
  // This is the frozen synthetic transport measurement. Projection shape
  // and physical identity are validated by the subsequent layout adapter.
  const large = require("./fixtures/widget_snapshot_envelope_256.json");
  assert.equal(large.seed.length, 1517);
  assert.equal(large.pose.positions.length, 256);
  const hash = fragment(large.seed, fromBytes(JSON.stringify(large.pose)));
  assert.ok(hash.length > 9000, "exercise the long native fragment");
  assert.deepEqual(readSnapshotFragment(hash), {
    ok: true, value: { share: large.seed, projection: large.pose },
  });
});

test("snapshot framing rejects other fragment fields, ordering and duplicate keys", () => {
  for (const hash of [
    undefined, "", `s=${sample}&p=${encoded}`, `#p=${encoded}&s=${sample}`,
    `#s=${sample}`, `#s=${sample}&s=${sample}&p=${encoded}`,
    `#s=${sample}&p=${encoded}&p=${encoded}`, `#s=${sample}&p=${encoded}&extra=x`,
    `#s=${sample}&%70=${encoded}`, `#%73=${sample}&p=${encoded}`,
    `${fragment()}&`, `#s=${sample}&p=${encoded}&lang=en`,
  ]) {
    assert.deepEqual(readSnapshotFragment(hash), error("INVALID_SNAPSHOT_FRAGMENT"), String(hash));
  }
});

test("snapshot framing rejects unsafe raw seed delimiters and malformed escapes", () => {
  for (const share of [
    "",
    sample.replace("+", " "), `${sample}#`, `${sample}=`, `${sample}?`,
    `${sample}%`, `${sample}%2`, `${sample}%GG`, `${sample}%2f`,
    `${sample}\n`, `${sample}é`, `${sample}\\`,
  ]) {
    assert.deepEqual(readSnapshotFragment(fragment(share)), error("INVALID_SNAPSHOT_SHARE"), share);
  }
});

test("snapshot projection requires canonical unpadded base64url, strict UTF-8 and valid JSON", () => {
  for (const projection of ["", "A", "W11", "MT", `${encoded}=`, `${encoded}+`, `${encoded}/`]) {
    assert.deepEqual(readSnapshotFragment(fragment(sample, projection)), error("INVALID_SNAPSHOT_BASE64"), projection);
  }
  for (const bytes of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xf0, 0x9f]]) {
    assert.deepEqual(readSnapshotFragment(fragment(sample, fromBytes(bytes))), error("INVALID_SNAPSHOT_UTF8"));
  }
  for (const text of ["[", "[1,]", "\uFEFF[]"]) {
    assert.deepEqual(readSnapshotFragment(fragment(sample, fromBytes(text))), error("INVALID_SNAPSHOT_JSON"));
  }
});

test("snapshot framing caps native share characters and decoded projection bytes independently", () => {
  const exactly = "x".repeat(4096);
  assert.equal(readSnapshotFragment(fragment(exactly)).value.share.length, 4096);
  assert.deepEqual(readSnapshotFragment(fragment(exactly + "x")), error("SNAPSHOT_SHARE_TOO_LONG"));

  const unicode = JSON.stringify("🪘".repeat(4095) + "xy");
  assert.equal(Buffer.byteLength(unicode), 16384);
  assert.deepEqual(readSnapshotFragment(fragment(sample, fromBytes(unicode))), {
    ok: true, value: { share: sample, projection: JSON.parse(unicode) },
  });
  const tooLong = JSON.stringify(JSON.parse(unicode) + "x");
  assert.equal(Buffer.byteLength(tooLong), 16385);
  assert.deepEqual(readSnapshotFragment(fragment(sample, fromBytes(tooLong))), error("SNAPSHOT_PROJECTION_TOO_LONG"));
  assert.deepEqual(readSnapshotFragment(fragment(exactly + "x", fromBytes(tooLong))), error("SNAPSHOT_FRAGMENT_TOO_LONG"));
});
