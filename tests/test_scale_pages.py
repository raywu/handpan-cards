from html import escape
import contextlib
import glob
import io
import tempfile
import json
import os
import re
import subprocess
import sys
import unittest
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import gen_scale_page as gen  # noqa: E402

SITE = "https://handpantheory.com/"
ALLOWED_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com", "handpantheory.com", "www.w3.org",
                 "www.youtube.com", "masterthehandpan.com", "instruments-du-monde.com", "www.sarazhandpans.com", "www.handpan.world",
                 "handpaner.com", "schema.org", "handpanhelpers.klangzeug.de", "svenkirchhofer.de",
                 "yataoshop.com", "isthmusinstruments.com", "www.drumland.com", "maginstruments.com",
                 "www.scan.co.uk", "www.meinlshop.de", "www.dingandtones.com", "sarazhandpans.com",
                 "didgeproject.com", "www.didgeproject.com", "ayasainstruments.com",
                 "shop.ayasainstruments.com", "www.yishama.com", "www.xenithhandpans.com",
                 "www.veritashandpans.com", "www.spirithandpan.com", "www.panart.ch", "www.muziker.al",
                 "www.mudrahandpans.com", "www.kirstein.de", "www.halleonard.com", "www.boullard.ch"}
SIZE_CAP = 62 * 1024 - 800
NEO_SIZE_CAP = 66 * 1024
NEO_TEXT_RULE = 'text{font-family:"Nunito Sans",sans-serif;text-anchor:middle}'
PALETTES = ["#E0559A", "#6D40A3", "#0B7B75", "#E2761B", "#C9971E", "#DD8F00", "#2563B0", "#3B7A2A",
            "#C0452C", "#B3263A"]
BG_LIGHT = "#f6f4ed"
BG_DARK = "#0f0e0b"
BROWN = "#0f0e0b"
SHARED_ROOT = ":root{color-scheme:light;--bg:#f6f4ed;--fg:#242424;--muted:#5e5850;--act:#6756b5;--r:#242424;"
SHARED_RULES = [
    "body{background:var(--bg);color:var(--fg);font-family:\"Nunito Sans\",system-ui,sans-serif;font-size:16px;line-height:1.5;",
    "h1{font-family:Marcellus,serif;font-weight:400;font-size:clamp(30px,7vw,44px);margin:0;line-height:1.15}",
    "font-size:24px;",
    "a{color:var(--act);font-weight:600;text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:3px}",
    "a:hover{text-decoration-thickness:2.5px}",
    "a:focus-visible{outline:2px solid #242424;outline-offset:2px;border-radius:2px}",
]

# Independent oracle for the plan's page table (Round 4 dispositions, row 0 from Round 7 H3,
# Equinox and Magic Voyage). kind, palette index, cards in the deck, popularized, cross-link target.
ROWS = {
    "d-kurd-10": ("built-in", 6, 49, True, "d-kurd-9"),
    "d-amara-9": ("built-in", 2, 27, False, "d-amara-10"),
    "d-amara-10": ("built-in", 7, 29, False, "d-amara-9"),
    "f-low-pygmy-18": ("built-in", 1, 53, False, "f-low-pygmy-9"),
    "c-sharp-hijaz-9": ("built-in", 0, 19, False, "e-romanian-hijaz-9"),
    "d-kurd-9": ("new", 6, 49, True, "d-kurd-10"),
    "f-low-pygmy-9": ("new", 1, 11, False, "f-low-pygmy-18"),
    "e-romanian-hijaz-9": ("new", 0, 30, False, "c-sharp-hijaz-9"),
    "c-sharp-mystic-8": ("new", 3, 19, False, "d-kurd-10"),
    "d-integral-9": ("new", 4, 19, False, "d-kurd-9"),
    "f-sharp-akebono-9": ("new", 5, 9, False, "d-kurd-10"),
    "d-sabye-9": ("new", 6, 49, False, None),
    "d-aegean-18": ("new", 7, 62, False, "e-amara-20"),
    "e-amara-20": ("new", 2, 77, False, "d-amara-9"),
    "e-equinox-9": ("new", 9, 19, False, "e-romanian-hijaz-9"),
    "f-magic-voyage-8": ("new", 8, 11, False, "f-low-pygmy-9"),
    "e-romanian-hijaz-21": ("new", 0, 79, False, None),
}
LEADS = {
    "d-kurd-10": "Nine notes?", "d-amara-9": "Ten notes?", "d-amara-10": "Nine notes?",
    "f-low-pygmy-18": "Nine notes?", "c-sharp-hijaz-9": "Playing an E pan?", "d-kurd-9": "Ten notes?",
    "f-low-pygmy-9": "Eighteen notes?", "e-romanian-hijaz-9": "Playing a C# pan?",
    "c-sharp-mystic-8": "Playing a D pan?", "d-integral-9": "Another D scale?",
    "f-sharp-akebono-9": "Playing a D pan?", "d-aegean-18": "Playing an E pan?",
    "e-amara-20": "Playing a D pan?", "e-equinox-9": "Another E scale?",
    "f-magic-voyage-8": "Another F scale?",
}
BUILT_IN_DECK = {"d-kurd-10": "kurd", "d-amara-9": "amara", "d-amara-10": "amara10",
                 "f-low-pygmy-18": "pygmy", "c-sharp-hijaz-9": "hijaz"}
KNOWN = {"d-kurd-10": {"aliases": ["D Kurd", "Kurdish minor"], "h1": "D Kurd 10 handpan chords",
                       "cta": "PRACTICE D KURD 10", "cards": ["Dm", "Gm", "Am"]}}
PLAIN_ATTRS = {"id", "href", "src", "class", "rel", "charset", "name", "property", "type",
               "lang", "media", "crossorigin", "content", "datetime"}
TEXT_META = {"description", "og:title", "og:description"}


def read(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        return f.read()


def decks():
    return {d["id"]: d for d in json.loads(read("data/decks.json"))}


def slugs():
    return json.loads(re.search(r"const DECK_SLUGS = (\{.*?\});", read("index.html")).group(1))


def table():
    return {r["slug"]: r for r in gen.load_rows()}


def fixture():
    return json.loads(read("tests/fixtures/scale_pages_v1.json"))


def exists(slug):
    return os.path.exists(os.path.join(ROOT, "scales", slug, "index.html"))


_RENDERED = {}
_ENGINE = {}


def rendered(slug):
    if slug not in _RENDERED:
        rows = gen.load_rows()
        by = {r["slug"]: r for r in rows}
        row = by[slug]
        if not _ENGINE:
            _ENGINE.update(gen.engine(rows))
        data = _ENGINE
        copy = row.get("copy") or dict(gen.SAMPLE_COPY)
        if not row["popularized"]:
            copy["who_html"] = None
        _RENDERED[slug] = gen.render(row, data["rows"][slug], by, copy, data["alt"].get(slug))
    return _RENDERED[slug]


def html_of(slug):
    return read("scales/%s/index.html" % slug) if exists(slug) else rendered(slug)


def kind(slug):
    return ROWS[slug][0]


def lum(hex_):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (int(hex_[i:i + 2], 16) for i in (1, 3, 5))
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def ratio(a, b):
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.tags = []
        self.text = []
        self.attrs = []
        self.links = {}
        self.scripts = []
        self.external_scripts = []
        self._section = None
        self._style = 0
        self._script = None
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.tags.append((tag, a))
        self.attrs += [v or "" for k, v in attrs if k not in PLAIN_ATTRS]
        if tag == "meta" and (a.get("name") in TEXT_META or a.get("property") in TEXT_META):
            self.attrs.append(a.get("content") or "")
        if tag == "style":
            self._style += 1
        if tag == "script":
            self._script = [a.get("type"), ""]
            if "src" in a:
                self.external_scripts.append(a)
            else:
                self.scripts.append(self._script)
        if tag == "section" and a.get("id"):
            self._section = a["id"]
            self.links[self._section] = []
        if tag == "a" and self._section and a.get("href"):
            self.links[self._section].append(a["href"])

    def handle_endtag(self, tag):
        if tag == "style":
            self._style -= 1
        if tag == "script":
            self._script = None
        if tag == "section":
            self._section = None

    def handle_data(self, data):
        if self._script is not None:
            self._script[1] += data
            return
        if self._style:
            return
        self.text.append(data)

    def visible(self):
        return " ".join(self.text + self.attrs)

    def norm(self):
        return re.sub(r"\s+", " ", " ".join(self.text))

    def tidy(self):
        return re.sub(r"\s+([.,;:?!])", r"\1", self.norm())

    def meta(self, key, attr="name"):
        for tag, a in self.tags:
            if tag == "meta" and a.get(attr) == key:
                return a.get("content")
        return None

    def canonical(self):
        for tag, a in self.tags:
            if tag == "link" and a.get("rel") == "canonical":
                return a.get("href")
        return None

    def hrefs(self):
        return [a.get("href") for t, a in self.tags if t == "a"]


def cards(html):
    return [(re.search(r'<div class="fname">(.*?)</div>', body, re.S).group(1).replace("<sup>", "").replace("</sup>", ""),
             re.search(r'<div class="diagwrap" role="img"([^>]*)>', body).group(1), body)
            for body in re.findall(r'<template shadowrootmode="open">(.*?)</template>', html, re.S)]


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for k, v in node.items():
            if k in ("@type", "@context", "@id", "url", "item", "image", "mainEntityOfPage", "sameAs",
                     "dateModified"):
                continue
            yield from strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from strings(v)


class TableOracleTest(unittest.TestCase):
    def test_the_table_has_exactly_the_planned_rows(self):
        self.assertEqual(set(table()), set(ROWS))

    def test_each_row_matches_the_independent_oracle(self):
        t = table()
        for slug, (k, palette, total, popularized, cross) in ROWS.items():
            with self.subTest(slug=slug):
                row = t[slug]
                self.assertEqual(row["kind"], k)
                self.assertEqual(row["palette"], palette)
                self.assertEqual(row["cards_total"], total)
                self.assertEqual(row["popularized"], popularized)
                self.assertEqual((row.get("cross") or {}).get("to"), cross)
                self.assertEqual(len(row["pick"]), 3)

    def test_built_in_rows_name_their_deck_and_new_rows_a_seed(self):
        for slug, row in table().items():
            with self.subTest(slug=slug):
                if kind(slug) == "built-in":
                    self.assertEqual(row["deck"], BUILT_IN_DECK[slug])
                    self.assertEqual(slugs().get(slug), row["deck"])
                    self.assertEqual(row["cta"], "/#deck=" + slug)
                else:
                    self.assertIsNone(row["deck"])
                    if slug == "e-romanian-hijaz-21":
                        self.assertTrue(row["exact_share"])
                        self.assertIsNone(row["seed"])
                        self.assertTrue(row["cta"].startswith("/#s=B/"))
                    else:
                        self.assertTrue(row["seed"] and row["typed"])
                        self.assertTrue(row["cta"].startswith("/#s=6/"))

    def test_no_row_is_frozen(self):
        self.assertEqual([r["slug"] for r in gen.load_rows() if r["kind"] == "frozen"], [])
        self.assertNotIn("copy", table()["d-kurd-10"])
        copy = gen.load_copy(table()["d-kurd-10"])
        self.assertNotIn("og_description", copy)
        self.assertTrue(os.path.exists(os.path.join(ROOT, "scales", "d-kurd-10", "copy.json")))

    def test_the_page_table_rows_with_a_folder_are_listed_in_the_sitemap(self):
        sitemap = read("sitemap.xml")
        for slug in ROWS:
            if exists(slug):
                with self.subTest(slug=slug):
                    self.assertIn("<loc>%sscales/%s/</loc>" % (SITE, slug), sitemap)


class GeneratorTest(unittest.TestCase):
    KURD_10_LINKS = {
        "canonical": "https://handpantheory.com/scales/d-kurd-10/",
        "cta": "/#deck=d-kurd-10",
        "cross": "/#s=6/(D3)_A3_Bb3_C4_D4_E4_F4_G4_A4/D+Kurd+9/300038",
        "also_try": [
            "/#s=6/(Cs3)_Gs3_A3_B3_Cs4_Ds4_E4_Fs4_Gs4/C%23+Annaziska+9/24f03b",
            "/#s=6/(Cs3)_uE3_uFs3_Gs3_A3_B3_Cs4_Ds4_E4_Fs4_Gs4_uB4_uCs5/C%23+Annaziska+13/palette-2/402803",
        ],
    }

    def test_kurd_10_keeps_its_url_canonical_cta_cross_and_also_try_links(self):
        want = self.KURD_10_LINKS
        row = table()["d-kurd-10"]
        html = read("scales/d-kurd-10/index.html")
        self.assertEqual(row["cta"], want["cta"])
        self.assertEqual(row["cross"]["href"], want["cross"])
        self.assertEqual([a["href"] for a in row["also_try"]], want["also_try"])
        self.assertIn('<link rel="canonical" href="%s">' % want["canonical"], html)
        hrefs = re.findall(r'href="([^"]*)"', html)
        for h in [want["cta"], want["cross"]] + want["also_try"]:
            self.assertIn(h.replace("&", "&amp;"), [x for x in hrefs] + [x.replace("&amp;", "&") for x in hrefs])

    def test_every_existing_page_regenerates_byte_identical_from_its_copy(self):
        slugs = [s for s in ROWS if exists(s)]
        pages = gen.pages_for(slugs)
        for slug in slugs:
            with self.subTest(slug=slug):
                self.assertEqual(pages[slug], read("scales/%s/index.html" % slug))

    def test_check_flag_exits_zero_for_kurd(self):
        run = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py"),
                              "d-kurd-10", "--check"], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_check_flag_exits_zero_for_the_hub(self):
        run = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py"),
                              "--hub", "--check"], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_a_differing_page_fails_check_with_one_message(self):
        slug = "d-kurd-10"
        with tempfile.TemporaryDirectory() as tmp:
            for name in os.listdir(ROOT):
                if name not in ("scales", "tools"):
                    os.symlink(os.path.join(ROOT, name), os.path.join(tmp, name))
            os.mkdir(os.path.join(tmp, "tools"))
            for name in os.listdir(os.path.join(ROOT, "tools")):
                os.symlink(os.path.join(ROOT, "tools", name), os.path.join(tmp, "tools", name))
            page_dir = os.path.join(tmp, "scales", slug)
            os.makedirs(page_dir)
            copy = os.path.join(ROOT, "scales", slug, "copy.json")
            if os.path.exists(copy):
                os.symlink(copy, os.path.join(page_dir, "copy.json"))
            with open(os.path.join(page_dir, "index.html"), "w", encoding="utf-8") as f:
                f.write("stale")
            run = subprocess.run([sys.executable, os.path.join(tmp, "tools", "gen_scale_page.py"), slug, "--check"],
                                 capture_output=True, text=True)
        self.assertEqual(run.returncode, 1, run.stderr)
        self.assertEqual(run.stderr.count("differs from the generator"), 1, run.stderr)

    def test_main_takes_several_slugs_in_one_run(self):
        slugs = [s for s in ROWS if exists(s)][:2]
        self.assertEqual(len(slugs), 2)
        run = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py")] + slugs + ["--check"],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_main_boots_the_engine_once_for_several_slugs(self):
        slugs = [s for s in ROWS if exists(s)][:2]
        calls = []
        real = gen.engine
        gen.engine = lambda rows: calls.append(len(rows)) or real(rows)
        try:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(gen.main(slugs + ["--stdout"]), 0)
        finally:
            gen.engine = real
        self.assertEqual(calls, [2])
        for slug in slugs:
            self.assertIn(read("scales/%s/index.html" % slug), out.getvalue())

    def test_main_check_fails_when_any_of_several_slugs_differs(self):
        slugs = [s for s in ROWS if exists(s)][:2]
        real = gen.pages_for
        gen.pages_for = lambda s, rows=None, copy=None: {k: v + "x" if k == slugs[1] else v
                                                         for k, v in real(s, rows, copy).items()}
        try:
            with contextlib.redirect_stderr(io.StringIO()) as err:
                self.assertEqual(gen.main(slugs + ["--check"]), 1)
        finally:
            gen.pages_for = real
        self.assertEqual(err.getvalue().count("differs from the generator"), 1)

    def test_pages_for_loads_each_slugs_own_copy(self):
        slugs = [s for s in ROWS if exists(s)][:2]
        loaded = []
        real = gen.load_copy
        gen.load_copy = lambda row, script="en": loaded.append(row["slug"]) or real(row, script)
        try:
            pages = gen.pages_for(slugs)
        finally:
            gen.load_copy = real
        self.assertEqual([slug for slug in loaded if slug != "e-romanian-hijaz-21"], slugs)
        for slug in slugs:
            self.assertEqual(pages[slug], read("scales/%s/index.html" % slug))

    def test_english_pages_carry_hreflang_only_for_available_localized_guides(self):
        available = gen.discover(gen.load_rows())
        for slug in ROWS:
            have = [sc for sc in gen.SCALE_PAGE_SCRIPTS if slug in available[sc]]
            p = Page(read("scales/%s/index.html" % slug))
            got = sorted(a["hreflang"] for t, a in p.tags if t == "link" and a.get("rel") == "alternate")
            with self.subTest(page=slug):
                self.assertEqual(got, sorted(["en", "x-default"] + have) if have else [])

    def test_pages_for_refuses_one_copy_shared_across_several_slugs(self):
        slugs = [s for s in ROWS if exists(s)][:2]
        copy = gen.load_copy({"slug": slugs[0]})
        with self.assertRaises(ValueError):
            gen.pages_for(slugs, copy=copy)

    def test_pages_for_uses_a_passed_copy_for_a_single_slug(self):
        slug = [s for s in ROWS if exists(s)][0]
        copy = gen.load_copy({"slug": slug})
        self.assertEqual(gen.pages_for([slug], copy=copy)[slug], read("scales/%s/index.html" % slug))

    def test_the_card_fixture_has_not_drifted_from_the_engine(self):
        self.assertEqual(gen.fixture_data(gen.load_rows()), read("tests/fixtures/scale_pages_v1.json"))

    def test_fixture_card_counts_match_the_oracle(self):
        fx = fixture()
        self.assertEqual(set(fx), set(ROWS))
        for slug, (_, _, total, _, _) in ROWS.items():
            with self.subTest(slug=slug):
                self.assertEqual(fx[slug]["count"], total)
                self.assertGreaterEqual(fx[slug]["count"], 3)

    def test_built_in_fixtures_are_the_decks_json_data(self):
        data = decks()
        for slug, deck in BUILT_IN_DECK.items():
            with self.subTest(slug=slug):
                self.assertEqual(fixture()[slug]["deck_id"], deck)
                self.assertEqual(fixture()[slug]["fields"], data[deck]["fields"])
                self.assertEqual(fixture()[slug]["geom"], data[deck]["geom"])

    def test_picked_cards_are_the_i_iv_v_triads_when_all_three_exist(self):
        for slug, fx in fixture().items():
            with self.subTest(slug=slug):
                degs = [c["degree"].lower() for c in fx["cards"]]
                if fx["auto_pick"] != [1, 2, 3] or degs == ["i", "iv", "v"]:
                    self.assertEqual(degs, ["i", "iv", "v"])
                    for c in fx["cards"]:
                        self.assertEqual(len(c["fields"]), 3)
                        self.assertRegex(c["main"], r"^[A-G][#b]?m?$")
                        self.assertEqual(c["sup"], "")
                else:
                    self.assertEqual([c["n"] for c in fx["cards"]], [1, 2, 3])

    def test_stored_picks_agree_with_the_fixture(self):
        t = table()
        for slug, fx in fixture().items():
            with self.subTest(slug=slug):
                self.assertEqual([c["n"] for c in fx["cards"]], t[slug]["pick"])

    def test_share_links_decode_to_the_fixture_deck_and_re_encode_canonically(self):
        links = []
        t = table()
        for slug, row in t.items():
            if row["cta"].startswith("/#s="):
                links.append([slug, row["cta"][4:], fixture()[slug]["deck_id"]])
        for slug, ids in gen.engine(list(t.values()))["alt"].items():
            links.append([slug + ":alt", ids["share"], None])
        script = r"""
const W = process.env.GSP_ROOT;
const { loadEngine } = require(W + "/tools/engine_loader.js");
const HPE = loadEngine(["core", "voicing", "layout", "naming", "select", "share"]);
const out = JSON.parse(require("fs").readFileSync(0, "utf8")).map(([slug, code, id]) => {
  const d = HPE.share.decode(code);
  if (!d.ok) return [slug, "refused " + d.code];
  const again = HPE.share.encode(d.value);
  const b = HPE.select.materialize(HPE.core.formatSeed(d.value.fields), d.value.options);
  if (!b.ok) return [slug, "build " + b.code];
  if (id && b.value.id !== id) return [slug, "id " + b.value.id + " != " + id];
  if (!again.ok || again.value !== code) return [slug, "not canonical " + (again.value || again.code)];
  return [slug, "ok"];
});
process.stdout.write(JSON.stringify(out));
"""
        run = subprocess.run(["node", "-e", script], input=json.dumps(links), capture_output=True, text=True,
                             env=dict(os.environ, GSP_ROOT=ROOT), cwd=ROOT)
        self.assertEqual(run.returncode, 0, run.stderr)
        for slug, verdict in json.loads(run.stdout):
            with self.subTest(link=slug):
                self.assertEqual(verdict, "ok")


class ScalePagesTest(unittest.TestCase):
    def test_h1_and_primary_cta(self):
        for slug in ROWS:
            html = html_of(slug)
            name = table()[slug]["name"]
            with self.subTest(page=slug):
                self.assertEqual(re.findall(r"<h1>(.*?)</h1>", html, re.S), [name + " handpan chords"])
                self.assertEqual(len(re.findall(r"<h1", html)), 1)
                self.assertIn("PRACTICE " + name.upper(), " ".join(Page(html).text))

    def test_kurd_keeps_its_known_copy(self):
        for slug, want in KNOWN.items():
            html = html_of(slug)
            p = Page(html)
            with self.subTest(page=slug):
                self.assertEqual(re.findall(r"<h1>(.*?)</h1>", html, re.S), [want["h1"]])
                self.assertIn(want["cta"], " ".join(p.text))
                self.assertEqual([n for n, _, _ in cards(html)], want["cards"])
                for alias in want["aliases"]:
                    self.assertIn(alias, " ".join(p.text))

    def test_cards_are_inline_shadow_dom_in_the_deck_colours(self):
        for slug in ROWS:
            html = html_of(slug)
            found = cards(html)
            colors = fixture()[slug]["colors"]
            with self.subTest(page=slug):
                self.assertEqual(len(found), 3)
                self.assertNotIn("<iframe", html.lower())
                for name, attrs, body in found:
                    self.assertIn("<svg", body)
                    self.assertIn(colors["root"], body)
                    self.assertIn(colors["tone"], body)
                    self.assertRegex(body, r"background:\s*#fff")
                    self.assertRegex(body, r"\.face\{[^}]*inset 0 0 0 3\.2px var\(--ga\)")
                    self.assertNotIn("<script", body)

    def test_card_palette_matches_the_row(self):
        for slug, (_, palette, _, _, _) in ROWS.items():
            with self.subTest(slug=slug):
                if kind(slug) == "new":
                    self.assertEqual(fixture()[slug]["colors"]["root"], PALETTES[palette])
                self.assertEqual(table()[slug]["palette"], palette)

    def test_palette_family_rule_no_cross_family_link_shares_a_palette_or_swapped_pair(self):
        t = table()
        for slug, row in t.items():
            if not row.get("cross") or row["family"] == t[row["cross"]["to"]]["family"]:
                continue
            other = t[row["cross"]["to"]]
            with self.subTest(slug=slug):
                self.assertNotEqual(row["palette"], other["palette"])
                self.assertNotEqual((row["colors"]["root"], row["colors"]["tone"]),
                                    (other["colors"]["tone"], other["colors"]["root"]))

    def test_cards_stay_card_width_and_do_not_trap_scroll(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertIn("min(322px,100%)", html)
                self.assertNotIn("touch-action:none", html.replace(" ", ""))
                css = html.replace(" ", "")
                for sel in re.findall(r"([^{}]*)\{[^{}]*pointer-events:none", css):
                    self.assertTrue(sel.strip().startswith(".prog"), "only the stepper takes pointer-events:none: " + sel)

    def test_history_section_has_popularized_by_only_when_the_row_says_so(self):
        for slug, (_, _, _, popularized, _) in ROWS.items():
            html = html_of(slug)
            with self.subTest(page=slug):
                section = re.search(r'<section class="history">(.*?)</section>', html, re.S)
                self.assertTrue(section)
                body = section.group(1)
                self.assertIn("A little history", body)
                self.assertEqual(body.count("Popularized by"), 1 if popularized else 0)
                self.assertNotIn("Created by", html)
                if popularized:
                    self.assertTrue(body.rstrip().endswith("</dl>"))
                self.assertLess(html.index('class="history"'), html.index('class="prog"'))

    def test_the_notes_line_matches_the_fixture_deck(self):
        for slug in ROWS:
            fields = fixture()[slug]["fields"].values()
            ding = [f for f in fields if f[3] == "ding"][0]
            top = sorted((f for f in fields if f[3] not in ("ding", "bottom")), key=lambda f: f[2])
            bottom = sorted((f for f in fields if f[3] == "bottom"), key=lambda f: f[2])
            want = "%s%s ding, %s" % (ding[0], ding[1], " ".join("%s%s" % (f[0], f[1]) for f in top))
            if bottom:
                want += ". Bottom shell: " + " ".join("%s%s" % (f[0], f[1]) for f in bottom)
            with self.subTest(page=slug):
                self.assertIn(want, Page(html_of(slug)).norm())

    def test_fonts_url_loads_all_three_card_families(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                for family in ("Marcellus", "Bitter", "Nunito+Sans"):
                    self.assertRegex(html, r"fonts\.googleapis\.com/css2\?[^\"]*family=%s" % re.escape(family))

    def test_each_page_has_a_section_with_its_anchor_and_the_row_app_link(self):
        for slug in ROWS:
            p = Page(html_of(slug))
            row = table()[slug]
            with self.subTest(page=slug):
                self.assertIn(slug, p.links)
                self.assertIn(gen.practice_href(row), p.links[slug])
                self.assertIn("/#add", p.links[slug])
                if kind(slug) == "built-in":
                    self.assertIn("/#deck=" + slug, p.links[slug])
                elif slug != "e-romanian-hijaz-21":
                    self.assertTrue(any(h.startswith("/#s=6/") for h in p.links[slug]))

    def test_cross_link_wording_and_target(self):
        t = table()
        for slug, (_, _, _, _, cross) in ROWS.items():
            p = Page(html_of(slug))
            with self.subTest(page=slug):
                if cross is None:
                    self.assertFalse(any(h.startswith("/scales/") for h in p.links[slug]))
                    continue
                self.assertIn("%s Open %s." % (LEADS[slug], t[cross]["name"]), p.tidy())
                self.assertIn(t[slug]["cross"]["href"], p.links[slug])
                if slug != "d-kurd-10":
                    self.assertEqual(t[slug]["cross"]["href"], "/scales/%s/" % cross)

    def test_the_sabye_page_carries_the_muted_alt_share_and_no_page_link(self):
        p = Page(html_of("d-sabye-9"))
        self.assertIn("Playing a C pan? Open C Sabye 9.", p.tidy())
        self.assertTrue(any(h.startswith("/#s=6/") and "C+SABYE+9" in h for h in p.links["d-sabye-9"]))

    def test_aria_labels_name_the_chord_and_notes_on_every_page(self):
        for slug in ROWS:
            html = html_of(slug)
            labels = [re.search(r'aria-label="([^"]*)"', attrs).group(1) for _, attrs, _ in cards(html)]
            with self.subTest(page=slug):
                for label in labels:
                    self.assertRegex(label, r"^[A-G]\S* chord card: ([A-G][#b]?\d ?)+$")

    def test_scripts_are_the_json_ld_swipe_and_widget_campaign(self):
        for slug in ROWS:
            html = html_of(slug)
            p = Page(html)
            with self.subTest(page=slug):
                self.assertEqual([s[0] for s in p.scripts], ["application/ld+json", None])
                script = gen.NEOTONE_SWIPE_JS if slug == "e-amara-20" else gen.SWIPE_JS
                self.assertEqual(p.scripts[1][1], script)
                self.assertEqual(p.external_scripts, [
                    {"defer": None, "src": "/scales/widget-campaign.js"},
                ])
                tail = "<script>" + script + "</script>\n</main>\n</body>\n</html>\n"
                self.assertTrue(html.endswith(tail))
                self.assertEqual(html.count("<script>"), 1)
                for needle in ("googletagmanager", "gtag", "g-qtywb2hssv", "google-analytics"):
                    self.assertNotIn(needle, html.lower())

    def test_visible_text_says_scale_never_deck(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                self.assertIsNone(re.search(r"deck", Page(html_of(slug)).visible(), re.I))

    def test_head_has_title_description_canonical(self):
        for slug in ROWS:
            p = Page(html_of(slug))
            url = SITE + "scales/%s/" % slug
            with self.subTest(page=slug):
                self.assertTrue(any(t == "title" for t, _ in p.tags))
                self.assertTrue(p.meta("description"))
                self.assertTrue(p.meta("og:title", "property"))
                self.assertEqual(p.canonical(), url)
                self.assertEqual(p.meta("og:url", "property"), url)
                if exists(slug):
                    self.assertIn("<loc>%s</loc>" % url, read("sitemap.xml"))

    def test_svg_labels_have_spaced_attributes_and_octave_tspans(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                html = html_of(slug)
                self.assertIsNone(re.search(r"<tspan[a-zA-Z]", html))
                self.assertIsNone(re.search(r"\"[a-zA-Z-]+=\"", html))
                self.assertRegex(html, r"<tspan [^>]*>\d</tspan>")

    def test_page_links_back_to_the_app_root(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                self.assertIn("/", Page(html_of(slug)).hrefs())

    def test_only_allowed_external_hosts(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                hosts = set(re.findall(r"https?://([^/\"'\s)]+)", html_of(slug)))
                self.assertLessEqual(hosts, ALLOWED_HOSTS)

    def test_a_bottom_shell_pan_draws_dashed_bottom_circles_and_says_so(self):
        for slug, fx in fixture().items():
            has_bottom = any(f[3] == "bottom" for f in fx["fields"].values())
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertEqual("stroke-dasharray" in html, has_bottom)
                if has_bottom:
                    self.assertIn("bottom-shell", html)
                    self.assertIn("Bottom shell:", html)

    def test_each_generated_page_is_under_sixty_kilobytes(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                self.assertLess(len(html_of(slug).encode("utf-8")), SIZE_CAP)


class StepperTest(unittest.TestCase):
    def test_one_progression_stepper_of_three_steps_with_one_checked(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertEqual(html.count('class="prog"'), 1)
                radios = re.findall(r'<input type="radio"([^>]*)>', html)
                self.assertEqual(len(radios), 3)
                self.assertEqual(sum(" checked" in r for r in radios), 1)
                self.assertIn("checked", radios[0])
                for i, r in enumerate(radios, 1):
                    self.assertRegex(r, r'aria-label="Chord %d of 3: [A-G]\S*"' % i)
                self.assertEqual(re.findall(r'<div class="step">(.*?)</div>', html),
                                 ["Chord 1 of 3", "Chord 2 of 3", "Chord 3 of 3"])

    def test_each_card_has_a_flip_checkbox_a_front_with_the_name_and_a_back_with_the_diagram(self):
        for slug in ROWS:
            html = html_of(slug)
            names = [c["main"] + c["sup"] for c in fixture()[slug]["cards"]]
            with self.subTest(page=slug):
                found = cards(html)
                self.assertEqual([n for n, _, _ in found], names)
                for _, _, body in found:
                    self.assertEqual(body.count('type="checkbox"'), 1)
                    self.assertIn('aria-label="Flip card: ', body)
                    front = re.search(r'<div class="face front">(.*?)</div></div><div class="face back">', body, re.S).group(1)
                    self.assertNotIn("hint", front)
                    self.assertEqual(body.count('<div class="hdr">'), 2)
                    self.assertEqual(front.split('<div class="hdr">')[1].split('<div class="prompt"')[0],
                                     body.split('<div class="hdr">')[2].split('<div class="diagwrap"')[0])
                    self.assertNotIn("<svg", front)
                    back = body.split('class="face back"')[1]
                    self.assertIn("<svg", back)
                    self.assertIn("prefers-reduced-motion", body)
                    self.assertIn("-webkit-backface-visibility", body)
                    self.assertIn("preserve-3d", body)

    def test_both_arrows_on_every_step_and_they_wrap(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                navs = re.findall(r'<div class="nav">(.*?)</div></div>', html)
                self.assertEqual(len(navs), 3)
                self.assertIn('for="p3">PREV', navs[0])
                self.assertIn('for="p2">NEXT', navs[0])
                self.assertIn('for="p1">PREV', navs[1])
                self.assertIn('for="p3">NEXT', navs[1])
                self.assertIn('for="p2">PREV', navs[2])
                self.assertIn('for="p1">NEXT', navs[2])

    def test_only_one_executable_inline_script_and_the_light_dom_progression_line_stays(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertEqual(html.count("<script>"), 1)
                self.assertIn("Starter progression:", html)


class SwipeScriptTest(unittest.TestCase):
    FIXTURE_DIR = os.path.join("tests", "fixtures", "scale_pages_pre_swipe")

    def fixture_slugs(self):
        return [s for s in ROWS if s not in {"d-kurd-10", "e-romanian-hijaz-21"}]

    def test_swipe_script_is_inline_with_no_network_or_globals(self):
        js = gen.SWIPE_JS
        for needle in ("fetch", "XMLHttpRequest", "gtag", "import(", "http"):
            self.assertNotIn(needle, js)
        self.assertTrue(js.startswith(read("src/engine/swipe.js").rstrip("\n")))
        driver = js[len(read("src/engine/swipe.js").rstrip("\n")):].strip()
        self.assertRegex(driver, re.compile(r"^\(function\s*\(\)\s*\{.*\}\)\(\);?$", re.S))
        self.assertNotRegex(js, r"\bwindow\.\w+\s*=")

    def test_swipe_constants_match_the_app(self):
        app = read("src/engine/swipe.js")
        m = re.search(r"const SWIPE_COMMIT_PX = (\d+), SWIPE_FLING_PX_MS = ([\d.]+), "
                      r"SWIPE_FLING_WINDOW_MS = (\d+), SWIPE_SLOP_PX = (\d+);", app)
        self.assertTrue(m)
        commit, fling, window, slop = m.groups()
        self.assertEqual(gen.SWIPE_CONSTANTS, {"COMMIT": int(commit), "FLING": float(fling),
                                               "WINDOW": int(window), "SLOP": int(slop)})

    def test_the_page_script_contains_the_engine_swipe_module_byte_for_byte(self):
        module = read("src/engine/swipe.js").rstrip("\n")
        compact_module = "\n".join(line.lstrip() for line in module.split("*/", 1)[1].strip().splitlines())
        for slug in ROWS:
            with self.subTest(slug=slug):
                expected = compact_module if slug == "e-amara-20" else module
                self.assertIn("<script>" + expected + "\n(function(){", read("scales/%s/index.html" % slug))

    def test_the_driver_takes_every_swipe_constant_from_the_module(self):
        driver = gen.SWIPE_DRIVER
        for pattern in (r"\b(COMMIT|FLING|WINDOW|SLOP|TILT)\w*\s*=", r"\b(18|0\.15|220|180|260|24)\b"):
            self.assertNotRegex(driver, pattern)
        for name in ("SLOP_PX", "FLING_WINDOW_MS", "OUT_MS", "OUT_EASE", "IN_MS", "IN_PX", "BACK_MS", "EASE", "xf", "releaseDecision"):
            self.assertIn("W." + name, driver)

    def test_the_driver_steps_on_a_horizontal_wheel_gesture(self):
        driver = gen.SWIPE_DRIVER
        self.assertIn('("wheel"', driver)
        self.assertIn("passive:0", driver)
        self.assertIn("deltaX", driver)

    def test_prev_and_next_are_the_apps_arrows_and_keep_their_names(self):
        css = gen.CSS_EXTRA
        self.assertIn("\\2190", css)
        self.assertIn("\\2192", css)
        self.assertIn("width:56px", css)
        self.assertIn("border-radius:12px", css)
        self.assertIn("background:var(--s)", css)
        self.assertIn("border:1px solid var(--h)", css)
        self.assertIn("font-size:0", css)
        for slug in ROWS:
            html = read("scales/%s/index.html" % slug)
            self.assertIn(">PREV</label>", html)
            self.assertIn(">NEXT</label>", html)

    def test_the_controls_sit_clear_of_the_practice_button(self):
        self.assertRegex(gen.CSS_EXTRA, r"\.prog\{[^}]*margin-bottom:(2[4-9]|[3-9]\d)px")

    def test_the_flip_toggles_aria_hidden_on_the_faces(self):
        self.assertIn("ariaHidden", gen.SWIPE_DRIVER)

    def test_swipe_script_fits_its_budget(self):
        self.assertLessEqual(len(gen.SWIPE_JS.encode()), 6200)

    @staticmethod
    def without_card_css(html):
        html = re.sub(r'<meta name="theme-color" content="#\w+">', '<meta name="theme-color">', html)
        html = re.sub(r"<style>\n:root\{color-scheme:light(?: dark)?;.*?</style>\n", "<style></style>\n", html, flags=re.S)
        html = re.sub(r"<style>[^<]*</style>(?=<label class=\"wrap\">)", "<style></style>", html)
        html = re.sub(r"<header>.*?(?=<h1>)", "<header>", html, count=1, flags=re.S)
        html = html.replace('<div class="hint">Tap to reveal the notes</div>', "")
        # Normalize the duplicated header and its prompt on the flipped face.
        # The answer header, diagram, fallback controls and article remain pinned.
        html = re.sub(r'(<div class="face front">)<div class="hdr">.*?</div></div><div class="prompt" style="font-size:[^"]+">(<div class="fname">.*?</div>)</div>',
                      r'\1\2', html)
        html = re.sub(r'(<div class="face front">)<div class="fdeg">[^<]*</div>', r'\1', html)
        html = re.sub(r'(<div class="face back">)<div class="card">(.*?</div></div>)</div>(</div></div></label>)',
                      r'\1\2\3', html)
        html = re.sub(r'<div class="nav">.*?</div></div>', '<div class="nav"></div></div>', html)
        return re.sub(r"scroll-margin-top:min\(\d+px,", "scroll-margin-top:min(Npx,", html)

    def test_js_off_markup_is_unchanged(self):
        available = gen.discover(gen.load_rows())
        for slug in self.fixture_slugs():
            with self.subTest(slug=slug):
                script = gen.NEOTONE_SWIPE_JS if slug == "e-amara-20" else gen.SWIPE_JS
                s = "<script>" + script + "</script>\n"
                page = read("scales/%s/index.html" % slug)
                self.assertEqual(page.count(s), 1)
                # Language links are tested separately. Keep all other head and body bytes in this oracle.
                scripts = [script for script in gen.SCRIPTS if slug in available[script]]
                alternates = gen.hreflang("scales/%s/" % slug, scripts)
                if alternates:
                    head, close, body = page.partition("</head>")
                    page = head.replace(alternates, "", 1) + close + body
                if slug in ("d-kurd-9", "d-kurd-10"):
                    embed = f'<p><a href="/embed/v1/preview/#catalog={slug}">Embed this scale</a></p>\n'
                    self.assertEqual(page.count(embed), 1)
                    self.assertRegex(page, r'<div class="ctas">[^\n]+</div>\n' + re.escape(embed))
                    page = page.replace(embed, "", 1)
                before = read("%s/%s.html" % (self.FIXTURE_DIR, slug))
                before = before.replace("All 16 handpan scale chord charts", "All 17 handpan scale chord charts")
                if slug == "e-romanian-hijaz-9":
                    prior = '<li><a href="/scales/d-kurd-10/">D Kurd 10 handpan chords</a></li>'
                    added = '<li><a href="/scales/e-romanian-hijaz-21/">E Romanian Hijaz 21 handpan chords</a></li>'
                    marker = '<h2>Related scales</h2>\n<ul class="rel">\n'
                    before = before.replace(marker, marker + added + "\n").replace("\n" + prior, "")
                campaign = '<script defer src="/scales/widget-campaign.js"></script>\n'
                self.assertEqual(page.count(campaign), 1)
                page = page.replace(campaign, "", 1).replace(s, "", 1)
                self.assertEqual(self.without_card_css(page), self.without_card_css(before))

    def test_the_card_css_copies_the_apps_values(self):
        app = re.sub(r"\s+", " ", read("index.html"))
        css = gen.CARD_CSS
        for value in ("perspective:1400px", "transition:transform .45s cubic-bezier(.2,.7,.25,1)", "border-radius:12px",
                      "box-shadow:0 12px 34px rgba(0,0,0,.5), 0 2px 8px rgba(0,0,0,.4)", "padding:3.2px"):
            self.assertIn(value, app)
        for value in ("perspective:1400px", "transition:transform .45s cubic-bezier(.2,.7,.25,1)", "border-radius:12px",
                      "box-shadow:0 12px 34px rgba(0,0,0,.5), 0 2px 8px rgba(0,0,0,.4)", "inset 0 0 0 3.2px var(--ga)"):
            self.assertIn(value, css)

    def test_the_answer_face_is_the_default_and_the_name_face_the_flip(self):
        css = gen.CARD_CSS
        self.assertIn(".front{transform:rotateY(180deg)}", css)
        self.assertNotIn(".back{transform", css)
        self.assertNotIn(".hint", css)

    def test_every_row_page_regenerates_with_the_script(self):
        for slug in ROWS:
            with self.subTest(slug=slug):
                script = gen.NEOTONE_SWIPE_JS if slug == "e-amara-20" else gen.SWIPE_JS
                self.assertIn("<script>" + script + "</script>\n", read("scales/%s/index.html" % slug))

    def test_the_hub_has_no_swipe_script(self):
        self.assertNotIn("<script", read("scales/index.html"))


class ContrastTest(unittest.TestCase):
    def test_accents_pass_the_theme_contrast_checks(self):
        for slug, row in table().items():
            light, dark = row["accent_light"], row["accent_dark"]
            with self.subTest(slug=slug):
                self.assertGreaterEqual(ratio(light, BG_LIGHT), 4.5)
                self.assertGreaterEqual(ratio(light, "#ffffff"), 4.5)
                self.assertGreaterEqual(ratio(dark, BG_DARK), 4.5)
                html = html_of(slug)
                self.assertIn("--r:%s}" % light, html)
                self.assertIn("--r:%s}" % dark, html)
                self.assertNotIn("prefers-color-scheme", html)

    def test_the_kurd_accents_are_the_shipped_pair(self):
        row = table()["d-kurd-10"]
        self.assertEqual((row["accent_light"], row["accent_dark"]), ("#2563B0", "#357CD4"))

    def test_non_frozen_accents_are_the_generator_rule(self):
        for slug, row in table().items():
            if slug != "d-kurd-10":
                with self.subTest(slug=slug):
                    root = fixture()[slug]["colors"]["root"]
                    self.assertEqual((row["accent_light"], row["accent_dark"]), gen.accents(root))

    def test_an_accent_that_already_passes_is_unchanged(self):
        for root in ("#2563B0", "#6D40A3", "#B3263A"):
            self.assertEqual(gen.accents(root)[0], root)

    def test_a_failing_root_is_darkened_or_lightened_just_enough(self):
        light, dark = gen.accents("#E2761B")
        self.assertNotEqual(light, "#E2761B")
        self.assertGreaterEqual(ratio(light, BG_LIGHT), 4.5)
        self.assertLess(ratio(light, BG_LIGHT), 4.8)
        self.assertEqual(dark, "#E2761B")

    def test_the_light_plate_is_capped_and_sits_inside_the_flow_gap(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertIn(".prog{isolation:isolate;--bg:#0f0e0b;", html)
                self.assertNotIn("prefers-color-scheme", html)
                m = re.search(r"\.prog::before\{([^}]*)\}", html)
                self.assertTrue(m)
                rule = m.group(1)
                self.assertIn("width:min(calc(100% + 20px),448px)", rule)
                self.assertIn("left:50%", rule)
                self.assertIn("transform:translateX(-50%)", rule)
                self.assertIn("top:-12px", rule)
                self.assertIn("border-radius:12px", rule)

    def test_the_light_text_and_focus_tokens_meet_contrast_on_the_light_ground(self):
        for slug in ROWS:
            root = re.search(r":root\{color-scheme:light;([^}]*)\}", html_of(slug)).group(1)
            tokens = dict(t.split(":") for t in root.split(";"))
            with self.subTest(page=slug):
                self.assertGreaterEqual(ratio(tokens["--muted"], tokens["--bg"]), 4.5)
                self.assertGreaterEqual(ratio(tokens["--t"], tokens["--bg"]), 3)
                self.assertGreaterEqual(ratio(tokens["--fg"], tokens["--bg"]), 7)
                self.assertGreaterEqual(ratio(tokens["--act"], tokens["--bg"]), 4.5)
                self.assertGreaterEqual(ratio("#ffffff", tokens["--act"]), 4.5)
                self.assertGreaterEqual(ratio(tokens["--h"], tokens["--bg"]), 3)

    def test_the_theme_colour_is_the_rows_light_accent(self):
        for slug, row in table().items():
            with self.subTest(page=slug):
                self.assertEqual(Page(html_of(slug)).meta("theme-color"), row["accent_light"])

    def test_cta_buttons_are_at_least_44px_and_take_the_violet_action_colour(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                self.assertIn("padding:11px 15px", html)
                self.assertIn("border-radius:12px", html)
                self.assertIn("font-size:14px", html)
                self.assertNotIn("@media (prefers-color-scheme:dark)", html)
                self.assertIn("background:var(--act);color:#fff;border:1px solid var(--act)", html)
                self.assertIn(".open.ghost{background:var(--s);color:var(--act);border-color:var(--h)}", html)
                self.assertIn("background:#fff;color:#242424", html)


class ShareImageHeadTest(unittest.TestCase):
    def test_two_public_guides_get_explicit_share_images_and_keep_canonical_links(self):
        picks = ("d-kurd-10", "f-sharp-serenity-neotone")
        manifest = {}
        for index, slug in enumerate(picks, 1):
            digest = hex(index)[2:] * 64
            manifest[slug] = {
                "asset": f"scales/og/{slug}.{digest[:16]}.png", "sha256": digest,
                "width": 1200, "height": 630, "alt": f'{slug} layout & chord notes',
                "input_sha256": "3" * 64,
            }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "manifest.json"
            path.write_text(json.dumps({"version": 1, "images": manifest, "retained": []}), encoding="utf-8")
            for slug, script, prefix in [(slug, script, prefix) for slug in picks
                                         for script, prefix in [("en", ""), ("ja", "ja/")]]:
                with self.subTest(slug=slug, script=script):
                    with patch.object(gen, "SHARE_IMAGE_MANIFEST", path.with_name("missing.json"),
                                      create=True):
                        before = gen.page_for(slug, script=script)
                    with patch.object(gen, "SHARE_IMAGE_MANIFEST", path, create=True):
                        after = gen.page_for(slug, script=script)
                    original, page = Page(before), Page(after)
                    self.assertEqual(page.canonical(), SITE + prefix + f"scales/{slug}/")
                    self.assertEqual(page.meta("og:url", "property"), page.canonical())
                    self.assertEqual([a for t, a in page.tags if t == "link"],
                                     [a for t, a in original.tags if t == "link"])
                    self.assertEqual(page.hrefs(), original.hrefs())
                    self.assertEqual(page.meta("og:image", "property"), SITE + manifest[slug]["asset"])
                    self.assertEqual(page.meta("og:image:width", "property"), "1200")
                    self.assertEqual(page.meta("og:image:height", "property"), "630")
                    self.assertEqual(page.meta("og:image:type", "property"), "image/png")
                    expected_alt = {
                        ("d-kurd-10", "en"): "D Kurd 10 handpan layout with Dm highlighted",
                        ("f-sharp-serenity-neotone", "en"): "F# Serenity Neotone handpan layout with F#m highlighted",
                        ("d-kurd-10", "ja"): "D Kurd 10 の音の配置。Dm の構成音を強調表示",
                        ("f-sharp-serenity-neotone", "ja"): "F# Serenity Neotone の音の配置。F#m の構成音を強調表示",
                    }
                    self.assertEqual(page.meta("og:image:alt", "property"), expected_alt[slug, script])
                    self.assertEqual(page.meta("twitter:card"), "summary_large_image")
                    if slug == "f-sharp-serenity-neotone" and script == "en":
                        self.assertLess(len(after.encode("utf-8")), SIZE_CAP)
            with patch.object(gen, "SHARE_IMAGE_MANIFEST", path, create=True):
                other = Page(gen.page_for("d-kurd-9"))
                self.assertEqual(other.meta("og:image", "property"), SITE + "og.png")


class SeoDeltaTest(unittest.TestCase):
    def new_slugs(self):
        return list(ROWS)

    def test_og_image_site_name_and_matching_titles(self):
        for slug in self.new_slugs():
            p = Page(html_of(slug))
            with self.subTest(page=slug):
                if slug != "d-kurd-10":
                    self.assertEqual(p.meta("og:image", "property"), SITE + "og.png")
                self.assertEqual(p.meta("og:site_name", "property"), "Handpan Theory")
                self.assertEqual(p.meta("og:description", "property"), p.meta("description"))
                title = [t for t in re.findall(r"<title>(.*?)</title>", html_of(slug))][0]
                self.assertEqual(p.meta("og:title", "property"), title.replace("&amp;", "&"))

    def test_every_title_is_the_h1(self):
        for slug in ROWS:
            html = html_of(slug)
            with self.subTest(page=slug):
                h1 = re.findall(r"<h1>(.*?)</h1>", html, re.S)
                self.assertEqual(re.findall(r"<title>(.*?)</title>", html), h1)
                self.assertEqual(h1, [table()[slug]["name"] + " handpan chords"])

    def test_there_is_no_chord_table_on_any_page(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                self.assertNotIn("<table", html_of(slug))
                self.assertNotIn("table.chords", html_of(slug))

    def test_json_ld_is_one_graph_and_every_string_is_visible(self):
        for slug in self.new_slugs():
            p = Page(html_of(slug))
            with self.subTest(page=slug):
                self.assertEqual(len(p.scripts), 2)
                graph = json.loads(p.scripts[0][1])
                self.assertEqual(graph["@type"], "WebPage")
                self.assertEqual(graph["breadcrumb"]["@type"], "BreadcrumbList")
                self.assertEqual(graph["mainEntity"]["@type"], "ItemList")
                self.assertEqual(graph["publisher"], {"@type": "Organization", "name": "Handpan Theory"})
                self.assertNotIn("description", graph)
                visible = p.norm()
                self.assertIn('<a href="/" aria-label="Handpan Theory home"', html_of(slug))
                for s in strings(graph):
                    if s == "Home":
                        continue
                    self.assertIn(re.sub(r"\s+", " ", s), visible)

    def test_json_ld_urls_are_canonical_or_a_sitemap_loc(self):
        for slug in self.new_slugs():
            graph = json.loads(Page(html_of(slug)).scripts[0][1])
            url = SITE + "scales/%s/" % slug
            with self.subTest(page=slug):
                self.assertEqual(graph["url"], url)
                items = graph["breadcrumb"]["itemListElement"]
                self.assertEqual([i["item"] for i in items], [SITE, url])

    def test_date_modified_equals_the_visible_last_updated(self):
        for slug in self.new_slugs():
            html = html_of(slug)
            graph = json.loads(Page(html).scripts[0][1])
            with self.subTest(page=slug):
                m = re.search(r'Last updated <time datetime="([^"]+)">([^<]+)</time>', html)
                self.assertTrue(m)
                self.assertEqual(m.group(1), m.group(2))
                self.assertEqual(graph["dateModified"], m.group(1))

    def test_breadcrumb_replaces_the_back_link_and_publisher_is_in_the_footer(self):
        for slug in self.new_slugs():
            p = Page(html_of(slug))
            with self.subTest(page=slug):
                self.assertNotIn("Home ›", p.norm())
                self.assertNotIn("← Handpan Theory", p.norm())
                self.assertIn("Handpan Theory is free in your browser", p.norm())

    def test_links_to_handpan_101_card_count_and_descriptive_app_link(self):
        for slug in self.new_slugs():
            p = Page(html_of(slug))
            with self.subTest(page=slug):
                self.assertIn("/handpan-101/", p.hrefs())
                self.assertIn("Handpan 101: how to play a handpan", p.norm())
                self.assertIn("The app has %d chord cards for this scale." % ROWS[slug][2], p.norm())
                self.assertTrue(any(h.startswith("/#") for h in p.hrefs()))


GROUPS = ["Minor", "Celtic minor", "Pentatonic minor", "Major and bright", "Middle Eastern and Japanese"]


class HubAndSiblingsTest(unittest.TestCase):
    def test_every_entry_has_a_known_group_and_the_groups_hold_seventeen(self):
        rows = gen.load_rows()
        self.assertEqual([r["group"] for r in rows if r["group"] not in GROUPS], [])
        self.assertEqual(len(rows), 17)
        self.assertEqual(list(dict.fromkeys(r["group"] for r in rows)), GROUPS)

    def test_the_hub_lists_all_seventeen_under_the_five_headings_in_order(self):
        html = read("scales/index.html")
        self.assertEqual(html, gen.hub_page())
        self.assertEqual(re.findall(r"<h1>(.*?)</h1>", html), ["Handpan scale chord charts"])
        self.assertEqual(re.findall(r"<h2>(.*?)</h2>", html), GROUPS + ["Neotone"])
        want = [(r["slug"], r["name"]) for r in gen.load_rows()]
        got = re.findall(r'<li><a href="/scales/([a-z0-9-]+)/">(.*?) handpan chords</a>',
                         html.split("<h2>Neotone</h2>", 1)[0])
        self.assertEqual(got, want)
        self.assertEqual(Page(html).canonical(), SITE + "scales/")
        self.assertIsNone(re.search(r"deck", Page(html).visible(), re.I))

    def test_hub_practice_links_match_their_scale_pages(self):
        hub = gen.hub_page()
        links = re.findall(r'<a class="practice-link" href="([^"]+)" aria-label="([^"]+)">Practice</a>', hub)
        rows = gen.load_rows()
        self.assertEqual(links, [(escape(gen.practice_href(row), quote=True), escape("Practice " + row["name"], quote=True))
                                 for row in rows] + [(escape(gen.serenity_practice()[0]["cta"], quote=True),
                                                      "Practice F# Serenity")])
        for row in rows:
            with self.subTest(slug=row["slug"]):
                detail = html_of(row["slug"])
                self.assertIn('href="' + escape(gen.practice_href(row), quote=True) + '"', detail)
        neotone = hub.split("<h2>Neotone</h2>", 1)[1].split("</section>", 1)[0]
        self.assertIn('<ul class="rel">', neotone)
        self.assertIn('<li><a href="/scales/neotone/">Neotone handpan chords</a></li>', neotone)
        self.assertEqual(neotone.count('class="practice-link"'), 1)
        self.assertIn('href="' + links[-1][0] + '"', read("scales/f-sharp-serenity-neotone/index.html"))

    def test_blank_practice_link_keeps_chart_and_missing_destination_fails(self):
        row = dict(gen.load_rows()[0], cta="")
        hub = gen.hub_page([row])
        self.assertIn(gen.link_item(row), hub)
        self.assertNotIn('class="practice-link"', hub.split('<h2>Neotone</h2>', 1)[0])
        del row["cta"]
        with self.assertRaises(KeyError):
            gen.hub_page([row])

    def test_each_page_links_three_other_siblings_and_the_hub(self):
        for slug, row in table().items():
            with self.subTest(page=slug):
                html = html_of(slug)
                sib = re.findall(r'<li><a href="/scales/([a-z0-9-]+)/">', html)
                self.assertEqual(len(sib), 3)
                self.assertEqual(len(set(sib)), 3)
                self.assertNotIn(slug, sib)
                self.assertTrue(set(sib) <= set(ROWS))
                self.assertIn('<a href="/scales/">All 17 handpan scale chord charts</a>', html)

    def test_siblings_come_from_the_same_group_first_then_the_next(self):
        rows = gen.load_rows()
        by = {r["slug"]: r for r in rows}
        self.assertEqual(gen.siblings(by["d-kurd-10"], rows), ["d-kurd-9", "d-integral-9", "c-sharp-mystic-8"])
        self.assertEqual(gen.siblings(by["d-sabye-9"], rows), ["d-aegean-18", "c-sharp-hijaz-9", "e-romanian-hijaz-9"])
        self.assertEqual(gen.siblings(by["f-sharp-akebono-9"], rows),
                         ["c-sharp-hijaz-9", "e-romanian-hijaz-9", "d-kurd-10"])


if __name__ == "__main__":
    unittest.main()


class AlsoTryTest(unittest.TestCase):
    LINKS = [
        ("C# Annaziska 9", "/#s=6/(Cs3)_Gs3_A3_B3_Cs4_Ds4_E4_Fs4_Gs4/C%23+Annaziska+9/24f03b"),
        ("C# Annaziska 13", "/#s=6/(Cs3)_uE3_uFs3_Gs3_A3_B3_Cs4_Ds4_E4_Fs4_Gs4_uB4_uCs5/C%23+Annaziska+13/palette-2/402803"),
    ]

    def test_also_try_links_are_relative_like_their_siblings(self):
        for slug in ("d-kurd-9", "d-kurd-10"):
            with self.subTest(slug=slug):
                block = re.search(r'<ul class="rel also">(.*?)</ul>', read("scales/%s/index.html" % slug), re.S).group(1)
                for h in re.findall(r'href="([^"]*)"', block):
                    self.assertTrue(h.startswith("/#s="), h)

    def anchors(self, slug):
        return re.findall(r'<a href="([^"]*)">([^<]*)</a>', read("scales/%s/index.html" % slug))

    def test_only_the_two_kurd_pages_carry_both_links_with_exact_text_and_href(self):
        for slug in ROWS:
            if not exists(slug):
                continue
            with self.subTest(slug=slug):
                found = self.anchors(slug)
                has = [(t, h) for t, h in self.LINKS if (h, t) in found]
                if slug in ("d-kurd-9", "d-kurd-10"):
                    self.assertEqual(has, self.LINKS)
                    page = read("scales/%s/index.html" % slug)
                    self.assertIn("Also try", page)
                    self.assertIn('<ul class="rel also">', page)
                else:
                    self.assertEqual(has, [])
                    self.assertNotIn("Annaziska", read("scales/%s/index.html" % slug))


class SharedBrownHeadTest(unittest.TestCase):
    def test_the_explore_index_takes_the_shared_light_only_head(self):
        html = read("scales/index.html")
        self.assertIn(SHARED_ROOT.rstrip(";") + "}", html)
        for rule in SHARED_RULES:
            with self.subTest(rule=rule):
                self.assertIn(rule, html)
        self.assertRegex(html, r"h2\{font-family:Marcellus,serif;font-weight:400;font-size:24px;margin:0;color:var\(--r\)\}")
        self.assertNotIn("prefers-color-scheme", html)
        self.assertEqual(Page(html).meta("theme-color"), BG_LIGHT)
        self.assertEqual(html, gen.hub_page())

    def test_the_scale_pages_keep_their_own_head(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                html = html_of(slug)
                self.assertIn(":root{color-scheme:light;", html)
                self.assertNotIn("prefers-color-scheme", html)

    def test_the_about_overlay_takes_the_shared_rules(self):
        css = read("index.html")
        about = css[css.index("#about,#account,#export{position:fixed"):css.index("html.about-open{")]
        self.assertNotIn("#1f1b15", about)
        self.assertIn("background:#0f0e0b", about)
        self.assertRegex(about, r"\.abouthead\{[^}]*background:#0f0e0b")
        self.assertRegex(about, r"color:#f6f4ed; font:400 16px/1\.55 \"Nunito Sans\"")
        self.assertRegex(about, r'#about h2(?:,[^{]*)?\{[^}]*font:400 clamp\(30px, 7vw, 44px\)/1\.15 "Marcellus", serif')
        self.assertRegex(about, r'#about h3(?:,[^{]*)?\{[^}]*font:400 24px/1\.2 "Marcellus", serif[^}]*color:#f6f4ed')
        self.assertNotIn("text-transform:uppercase", about)
        self.assertRegex(about, r"#about h4(?:,[^{]*)?\{[^}]*color:#a9a39a")
        self.assertRegex(about, r"#about a(?:,[^{]*)?\{color:#f6f4ed; font-weight:600; text-decoration:underline; text-decoration-color:#f5c78e; text-decoration-thickness:1\.5px; text-underline-offset:3px\}")
        self.assertIn("calc((100% - 520px) / 2)", about)

    def test_every_primary_passes_contrast_on_the_brown(self):
        for colour in ("#f5c78e", "#f6f4ed", "#a9a39a"):
            self.assertGreaterEqual(ratio(colour, BROWN), 4.5)


INK_IMG = ('<img src="/brand/horizontal-mono-light.svg" srcset="/brand/horizontal-mono-light@2x.png 2x, '
           '/brand/horizontal-mono-light@3x.png 3x" alt="" width="223" height="64">')


class HeaderLockupTest(unittest.TestCase):
    def test_lockup_rasters_exist_at_two_and_three_times_the_slot(self):
        # iOS Safari rasterizes a filtered SVG loaded through <img> at low resolution
        import struct
        for name in ("horizontal-full", "horizontal-mono-light"):
            for scale in (2, 3):
                with open(os.path.join(ROOT, "brand", "%s@%dx.png" % (name, scale)), "rb") as f:
                    head = f.read(24)
                self.assertEqual(head[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(struct.unpack(">II", head[16:24]), (223 * scale, 64 * scale), name)

    PAGES = sorted(os.path.relpath(f, ROOT) for f in glob.glob(os.path.join(ROOT, "scales", "*", "index.html"))
                   + glob.glob(os.path.join(ROOT, "scales", "index.html"))) + ["handpan-101/index.html", "404.html"]

    def header(self, name):
        m = re.search(r"<header>(.*?)</header>", read(name), re.S)
        self.assertTrue(m, name)
        return m.group(1)

    def test_first_header_link_is_the_lockup_home_link(self):
        for name in self.PAGES:
            with self.subTest(page=name):
                head = self.header(name)
                first = re.search(r"<a\b[^>]*>.*?</a>", head, re.S).group(0)
                self.assertRegex(first, r'^<a href="/" aria-label="Handpan Theory home"[ >]')
                self.assertEqual(re.findall(r"<img\b[^>]*>", first), [INK_IMG])
                self.assertEqual(re.findall(r"<source\b[^>]*>", first), [])
                self.assertNotIn("<picture", first)
                self.assertNotIn("&larr;", head)
                self.assertNotIn("Home", head)

    def test_h1_follows_the_lockup_and_no_back_link_remains(self):
        for name in self.PAGES:
            with self.subTest(page=name):
                src = read(name)
                self.assertNotIn("&larr; Handpan Theory", src)
                self.assertEqual(len(re.findall(r"<h1\b", src)), 1)
                self.assertRegex(self.header(name), r"</a></p>\n(<p>.*</p>\n)?<h1>[^<]+</h1>\n")


EX_LINK = ("/#s=7/(F2)_uAs2_uC3_Cs3_Ds3_F3_G3_Gs3_C4_Ds4_F4_G4_uGs4_uC5_uDs5_uG5/F2+Astronaut+16/palette-2/"
           "pair-r49.r51.r53.r55.r56.r60.r63.r65.r67.b46.b48.-.-.b79.b75.b72.b68.-/c759d7")
EX_SEED = "(F2) [A#2] [C3] C#3 D#3 F3 G3 G#3 C4 D#4 F4 G4 [G#4] [C5] [D#5] [G5]"
EX_MAP = ["r49", "r51", "r53", "r55", "r56", "r60", "r63", "r65", "r67", "b46", "b48", None, None, "b79", "b75",
          "b72", "b68", None]
DISCLAIMER = "Neotone is a trademark of its maker. Handpan Theory is not affiliated with or endorsed by Neotone."
_NEO = {}

ASTRO_SLUG = "neotone-f2-astronaut-16"
ASTRO = ("F2 Astronaut 16", "DOME+9", "F2", "C#3 D#3 F3 G3 G#3 C4 D#4 F4 G4", "A#2 C3 - - G5 D#5 C5 G#4 -")
FACTORY = [
    ("B Amara", "DOME+1", "B2", "F#3 A3 B3 C#4 D4 E4 F#4 A4 B4"),
    ("C Aegean", "DOME+2", "C3", "E3 G3 B3 C4 E4 F#4 G4 B4 E5"),
    ("C# Pygmy", "DOME+3", "C#3", "F#3 G#3 A3 C#4 E4 F#4 G#4 A4 C#5"),
    ("D Kurd", "DOME+4", "D3", "A3 Bb3 C4 D4 E4 F4 G4 A4 C5"),
    ("F# Pygmy", "DOME+5", "F#2", "C#3 F#3 G#3 A3 C#4 E4 F#4 G#4 A4"),
    ("G Romanian Hijaz", "DOME+6", "G3", "C4 D4 D#4 F#4 G4 A4 A#4 C5 D5"),
]
SPREAD = [
    ("Eb La Sirena 16", "DOME+7", "D#2", "C#3 D#3 F3 F#3 G#3 A#3 C4 C#4 D#4", "F4 - F#4 A#4 - C5 D#5 - F5"),
]
ONOLEO = ("B2 Onoleo 15", "DOME+8", "B2", "E3 F#3 G3 A3 B3 C4 D#4 E4 F#4", "G4 - A4 - B4 - C5 - D#5")
ONOLEO_SEED = "(B2) E3 F#3 G3 A3 B3 C4 D#4 E4 F#4 [G4] [A4] [B4] [C5] [D#5]"
ONOLEO_MAP = ["r52", "r54", "r55", "r57", "r59", "r60", "r63", "r64", "r66", "b67", None, "b69", None, "b71", None,
              "b72", None, "b75"]
NOT_PUBLISHED = [
    ("Eb La Sirena 16", "DOME+7", "C#3 D#3 F3 F#3 G#3 A#3 C4 C#4 D#4 F4 F#4 A#4 C5 D#5 F5"),
    ("B2 Onoleo 15", "DOME+8", "B2 E3 F#3 G3 A3 B3 C4 D#4 E4 F#4 G4 A4 B4 C5 D#5"),
]
ORDER = [n for n, *_ in FACTORY] + [n for n, *_ in SPREAD] + [ONOLEO[0]] + [ASTRO[0]] + ["F# Serenity"]
LINKED = SPREAD + [ONOLEO]
SIRENA_SEED = "(D#2) C#3 D#3 F3 F#3 G#3 A#3 C4 C#4 D#4 [F4] [F#4] [A#4] [C5] [D#5] [F5]"
SIRENA_MAP = ["r49", "r51", "r53", "r54", "r56", "r58", "r60", "r61", "r63", "b65", None, "b66", "b70", None, "b72",
              "b75", None, "b77"]
SPREAD_NOTE = "Field positions are spaced evenly for reading; Neotone has not published this layout."


def factory_section():
    html = neo()["html"]
    m = re.search(r"<h2>Neotone factory scales</h2>(.*?)</section>", html, re.S)
    return m.group(1) if m else ""


def factory_blocks():
    parts = re.findall(r"<tbody>(.*?)</tbody>", factory_section(), re.S)
    return {re.search(r'<th scope="rowgroup">(.*?)(?:<span|</th>)', b).group(1): b for b in parts}


def block_cells(b):
    return [re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", t, re.S) for t in re.findall(r"<tr[^>]*>(.*?)</tr>", b, re.S)]


def neo():
    if not _NEO:
        row = gen.load_neotone_row()
        _NEO["row"] = row
        _NEO["data"] = gen.engine([row])["rows"][row["slug"]]
        _NEO["html"] = gen.neotone_page(row)
    return _NEO


def neo_fixture():
    return json.loads(read("tests/fixtures/neotone_page_v1.json"))


class NeotoneSizeCutTest(unittest.TestCase):
    PAGES = ("neotone", "f-sharp-serenity-neotone")

    def page(self, slug):
        return read("scales/%s/index.html" % slug)

    def test_the_neotone_page_is_under_the_cap(self):
        self.assertLess(len(self.page("neotone").encode("utf-8")), NEO_SIZE_CAP)

    def test_no_svg_text_carries_font_family_or_text_anchor(self):
        for slug in self.PAGES:
            with self.subTest(slug=slug):
                texts = re.findall(r"<text\b[^>]*>", self.page(slug))
                self.assertTrue(texts)
                for t in texts:
                    self.assertNotIn("font-family=", t)
                    self.assertNotIn("text-anchor=", t)

    def test_the_rule_is_limited_to_neotone_and_the_21_note_scale(self):
        shared = (*self.PAGES, "e-romanian-hijaz-21")
        for slug in shared:
            with self.subTest(slug=slug):
                self.assertEqual(self.page(slug).count(NEO_TEXT_RULE), self.page(slug).count("<template shadowrootmode"))
        for path in glob.glob(os.path.join(ROOT, "scales", "*", "index.html")):
            if os.path.basename(os.path.dirname(path)) not in shared:
                with self.subTest(path=path):
                    self.assertNotIn(NEO_TEXT_RULE, open(path, encoding="utf-8").read())

    def test_reinserting_the_attributes_gives_the_pan_output(self):
        row = gen.load_neotone_row()
        raw = [c["svg"] for c in gen.engine([row])["rows"][row["slug"]]["cards"]]
        html = self.page("neotone")
        svgs = re.findall(r"<svg\b.*?</svg>", html, re.S)
        restored = [re.sub(r'<text x="([^"]*)" y="([^"]*)" fill="([^"]*)"',
                           r'<text x="\1" y="\2" text-anchor="middle" fill="\3" font-family="Nunito Sans, sans-serif"', v)
                    for v in svgs]
        self.assertEqual(restored, raw)


class NeotonePageTest(unittest.TestCase):
    def test_the_row_is_separate_from_the_scale_table_and_carries_the_p0_profile(self):
        row = gen.load_neotone_row()
        self.assertNotIn("neotone", table())
        self.assertEqual(len(gen.load_rows()), 17)
        self.assertEqual(row["slug"], "neotone")
        self.assertEqual(row["profile"], {"id": "paired", "rev": 2, "map": EX_MAP})
        self.assertEqual(row["cta"], EX_LINK)
        self.assertEqual((row["seed"], row["typed"]), (EX_SEED, "F2 Astronaut 16"))
        self.assertNotIn("pick", row)
        self.assertNotIn("page", json.dumps(row["defaults"]))

    def test_the_page_file_is_what_the_generator_writes(self):
        self.assertEqual(read("scales/neotone/index.html"), neo()["html"])

    def test_check_flags_exit_zero(self):
        for args in (["--neotone", "--check"], ["--neotone", "--fixture", "--check"], ["--hub", "--check"]):
            with self.subTest(args=args):
                r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py")] + args,
                                   cwd=ROOT, capture_output=True, text=True)
                self.assertEqual(r.returncode, 0, r.stderr)

    def test_the_neotone_fixture_has_not_drifted_and_leaves_the_scale_fixture_alone(self):
        self.assertEqual(gen.neotone_fixture_data(), read("tests/fixtures/neotone_page_v1.json"))
        self.assertEqual(gen.fixture_data(gen.load_rows()), read("tests/fixtures/scale_pages_v1.json"))
        self.assertNotIn("neotone", fixture())

    def test_main_fixture_writes_only_the_neotone_fixture(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = os.path.join(tmp, "n.json")
            old = gen.NEOTONE_FIXTURE
            gen.NEOTONE_FIXTURE = target
            try:
                self.assertEqual(gen.main(["--neotone", "--fixture"]), 0)
            finally:
                gen.NEOTONE_FIXTURE = old
            with open(target, encoding="utf-8") as f:
                self.assertEqual(f.read(), read("tests/fixtures/neotone_page_v1.json"))

    def test_the_cta_is_a_v7_link_that_decodes_to_the_profile_and_re_encodes(self):
        html = neo()["html"]
        self.assertIn('<a class="open" href="%s">' % EX_LINK, html)
        self.assertTrue(EX_LINK.startswith("/#s=7/"))
        self.assertEqual("/#s=" + neo()["data"]["share"], EX_LINK)
        src = ("const { loadEngine } = require(%r + '/tools/engine_loader.js');"
               "const HPE = loadEngine(['core','voicing','layout','naming','select','share']);"
               "const d = HPE.share.decode(process.argv[1]);"
               "const e = HPE.share.encode(d.value);"
               "console.log(JSON.stringify({ok: d.ok, ver: d.value.version, profile: d.value.options.profile, again: e.value}));"
               % ROOT)
        out = json.loads(subprocess.run(["node", "-e", src, EX_LINK[4:]], capture_output=True, text=True,
                                        check=True).stdout)
        self.assertTrue(out["ok"])
        self.assertEqual(out["profile"]["map"], EX_MAP)
        self.assertEqual(out["profile"]["rev"], 2)
        self.assertEqual(out["again"], EX_LINK[4:])

    def test_fs_serenity_row_follows_the_nine_factory_scales_with_its_credit_and_cells(self):
        html = neo()["html"]
        bodies = re.findall(r"<tbody>.*?</tbody>", html, re.S)
        serenity = [b for b in bodies if "F# Serenity" in b]
        self.assertEqual(len(serenity), 1)
        self.assertIs(bodies[9], serenity[0])
        self.assertEqual(len(bodies), 10)
        body = serenity[0]
        self.assertIn("by Reo Matsumoto", body)
        self.assertNotIn("DOME", body)
        self.assertIn("ships with nine scales on the DOME hotkeys", html)
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", body, re.S)
        cells = lambda r: re.findall(r"<td>(.*?)</td>", r)
        self.assertEqual(cells(rows[1]), "F#3 A3 B3 C#4 E4 F#4 A4 B4 C#5 E5".split())
        self.assertEqual(cells(rows[2]), "- D3 G#3 E3 B2 A5 F#5 C#6 B5 E6".split())

    def test_fs_serenity_practice_link_is_the_owners_exact_layout(self):
        owner = ("7/uB2_uD3_uE3_(Fs3)_uGs3_A3_B3_Cs4_E4_Fs4_A4_B4_Cs5_E5_uFs5_uA5_uB5_uCs6_uE6/F%23+Serenity/"
                 "pair-r57.r59.r61.r64.r66.r69.r71.r73.r76.b50.b56.b52.b47.b81.b78.b85.b83.b88/a1ceea")
        html = neo()["html"]
        self.assertIn('<a class="open" href="/#s=%s">Practice F# Serenity</a>' % owner, html)
        row = next(x for x in gen.load_neotone_row()["defaults"] if x["name"] == "F# Serenity")
        d = gen.engine([], [row])["defaults"][0]
        self.assertTrue(d["ok"])
        self.assertEqual(d["share"], owner)

    def test_cards_equal_the_apps_pan_of_build_generated_and_carry_the_lens(self):
        row = neo()["row"]
        src = ("const { boot } = require(%r + '/tools/sandbox.js');"
               "const app = boot();"
               "const o = JSON.parse(process.argv[1]);"
               "const r = app.get('buildGenerated(' + JSON.stringify(o.seed) + ',' + JSON.stringify(o.opts) + ')');"
               "const d = r.value;"
               "console.log(JSON.stringify(o.pick.map(n => app.get('pan(' + JSON.stringify(d) + ',' + JSON.stringify(d.chords[n-1]) + ')').replace(/\\s*\\n\\s*/g, ' '))));"
               % ROOT)
        arg = json.dumps({"seed": row["seed"], "pick": neo()["data"]["auto_pick"],
                          "opts": {"palette": row["palette"], "name": row["typed"], "profile": row["profile"]}})
        want = json.loads(subprocess.run(["node", "-e", src, arg], capture_output=True, text=True,
                                         check=True).stdout)
        got = [c["svg"] for c in neo()["data"]["cards"]]
        self.assertEqual(got, want)
        standard = gen.engine([dict(table()["d-kurd-9"], pick=neo()["data"]["auto_pick"])])["rows"]["d-kurd-9"]
        self.assertNotEqual(got[0], standard["cards"][0]["svg"])
        lens = 'stroke-linejoin="round"'
        self.assertTrue(all(lens in svg for svg in got))
        self.assertFalse(any(lens in c["svg"] for c in standard["cards"]))

    def test_the_deck_is_placed_and_no_card_has_a_badge(self):
        data = neo()["data"]
        self.assertTrue(data["geom"].get("place"))
        self.assertEqual([c["bottom"] for c in data["cards"]], [0, 0, 0])
        html = neo()["html"]
        self.assertNotIn('class="badge"', html)
        self.assertNotIn("BOTTOM NOTE", html)
        self.assertNotIn(".badge", html)

    def test_some_card_shows_a_mutant_number_and_no_page_text_says_bottom_shell(self):
        html = neo()["html"]
        nums = [c["numbers"] for c in neo()["data"]["cards"]]
        self.assertTrue(any(re.search(r"\bM\d\b", n) for n in nums), nums)
        low = Page(html).visible().lower()
        self.assertNotIn("bottom-shell", low)
        self.assertNotIn("bottom shell", low)
        self.assertNotIn("BOTTOM NOTE", Page(html).visible())

    def test_the_card_back_is_the_same_shape_as_the_scale_pages(self):
        fx = neo_fixture()["neotone"]
        self.assertEqual([c["n"] for c in fx["cards"]], [1, 25, 30])
        self.assertEqual(fx["auto_pick"], [1, 25, 30])
        self.assertEqual(fx["profile"], neo()["row"]["profile"])
        self.assertEqual(fx["share"], EX_LINK[4:])

    def test_head_h1_canonical_and_matching_titles(self):
        page = Page(neo()["html"])
        self.assertEqual(page.canonical(), SITE + "scales/neotone/")
        h1 = re.findall(r"<h1>(.*?)</h1>", neo()["html"])
        self.assertEqual(h1, ["Neotone handpan chords"])
        title = re.search(r"<title>(.*?)</title>", neo()["html"]).group(1)
        self.assertEqual(title, h1[0])
        self.assertEqual(page.meta("og:title", "property"), h1[0])
        self.assertEqual(page.meta("description"), page.meta("og:description", "property"))
        self.assertIn("Neotone", page.meta("description"))

    def test_the_steps_quote_the_apps_shipped_strings(self):
        en = json.loads(read("data/i18n/en.json"))
        text = Page(neo()["html"]).norm()
        self.assertIn(en["sheet.neotone_check"], text)
        self.assertIn(en["sheet.mode_neotone"], text)
        self.assertIn(en["sheet.layout_mode"], text)
        self.assertIn(en["panel.add"], text)

    def test_the_disclaimer_is_visible_and_no_image_is_a_maker_asset(self):
        html = neo()["html"]
        self.assertIn(DISCLAIMER, Page(html).norm())
        imgs = re.findall(r'<img\b[^>]*src="([^"]*)"', html)
        self.assertTrue(all(s.startswith("/brand/") for s in imgs), imgs)

    def test_related_has_no_sibling_links_and_says_all_seventeen(self):
        html = neo()["html"]
        self.assertEqual(re.findall(r'<li><a href="/scales/([a-z0-9-]+)/">', html), [])
        self.assertIn('<a href="/scales/">All 17 handpan scale chord charts</a>', html)

    def test_a_row_without_updated_still_renders_the_old_date_in_both_places(self):
        row = {k: v for k, v in gen.load_neotone_row().items() if k != "updated"}
        html = gen.neotone_page(row)
        self.assertEqual(re.findall(r'<time datetime="([^"]*)"', html), ["2026-10-28"])
        self.assertIn('"dateModified":"2026-10-28"', html)

    def test_json_ld_strings_are_visible_and_date_modified_equals_the_visible_time(self):
        html = neo()["html"]
        ld = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S).group(1))
        seen = Page(html).visible()
        for s in strings(ld):
            if s != "Home":
                self.assertIn(s, seen)
        self.assertEqual(ld["@type"], "WebPage")
        self.assertEqual(ld["publisher"], {"@type": "Organization", "name": "Handpan Theory"})
        self.assertEqual(re.findall(r'<time datetime="([^"]*)"', html), [ld["dateModified"]])
        self.assertEqual(ld["dateModified"], neo()["row"]["updated"])

    def test_visible_text_wording_size_hosts_and_scripts(self):
        html = neo()["html"]
        vis = Page(html).visible()
        self.assertIsNone(re.search(r"deck|paired|HPT", vis, re.I))
        self.assertLess(len(html.encode("utf-8")), NEO_SIZE_CAP)
        for host in re.findall(r"https?://([^/\"'\s<>)]+)", html):
            self.assertIn(host, ALLOWED_HOSTS)
        kinds = [s[0] for s in Page(html).scripts]
        self.assertEqual(kinds, ["application/ld+json", None])

    def test_page_names_the_layout_in_visible_text_and_links_the_app_and_101(self):
        text = Page(neo()["html"]).norm()
        for phrase in ("mutant", "tonefield", "How to read a Neotone chord card", "What is the Neotone layout?",
                       "Make your own Neotone scale"):
            self.assertIn(phrase, text)
        hrefs = Page(neo()["html"]).hrefs()
        self.assertIn("/handpan-101/", hrefs)
        self.assertIn("/#add", hrefs)
        self.assertIn("/scales/", hrefs)

    def test_the_hub_links_the_page_once_under_its_own_heading(self):
        html = read("scales/index.html")
        self.assertEqual(html, gen.hub_page())
        self.assertEqual(html.count('href="/scales/neotone/"'), 1)
        sections = re.findall(r'<section class="group">(.*?)</section>', html, re.S)
        last = sections[-1]
        self.assertEqual(re.findall(r"<h2>(.*?)</h2>", last), ["Neotone"])
        self.assertRegex(last, r'<p class="muted">[^<]+</p>')
        self.assertIn('<li><a href="/scales/neotone/">Neotone handpan chords</a></li>', last)
        self.assertEqual(len(re.findall(r'<li><a href="/scales/', html)), 19)
        self.assertEqual(re.findall(r'<a href="/scales/neotone[^"]*"', last), ['<a href="/scales/neotone/"'])

    def test_the_example_is_f2_astronaut_16_with_the_default_chords_and_no_annaziska(self):
        html = neo()["html"]
        self.assertEqual(neo()["data"]["auto_pick"], [1, 25, 30])
        self.assertEqual([c["n"] for c in neo()["data"]["cards"]], [1, 25, 30])
        self.assertIn('<section class="scale" id="neotone">\n<h2>F2 Astronaut 16</h2>', html)
        self.assertIn("PRACTICE F2 ASTRONAUT 16</a>", html)
        self.assertNotIn("Annaziska", html)

    def test_the_factory_section_exists_once_after_the_example_and_before_the_steps(self):
        html = neo()["html"]
        self.assertEqual(html.count("<h2>Neotone factory scales</h2>"), 1)
        self.assertLess(html.index('id="neotone"'), html.index("Neotone factory scales"))
        self.assertLess(html.index("Neotone factory scales"), html.index("Make your own Neotone scale"))
        self.assertEqual(list(factory_blocks()), ORDER)

    def test_one_table_nine_tbodies_in_hotkey_order_and_no_second_copy_of_the_notes(self):
        html = neo()["html"]
        self.assertEqual(html.count("<table"), 1)
        self.assertEqual(html.count("<tbody"), 10)
        self.assertEqual(len(re.findall(r"<caption\b", html)), 1)
        self.assertRegex(html, r"<caption[^>]*>Neotone factory scales</caption>")
        self.assertNotIn('style="overflow-x:auto"', html)
        self.assertNotIn("overflow-x", html)
        hot = re.findall(r'<span class="hk">(DOME\+\d)</span>', factory_section())
        self.assertEqual(hot, ["DOME+%d" % i for i in range(1, 10)])
        self.assertEqual(html.count("Top Notes"), 10)

    def test_each_published_scale_has_three_rows_header_cells_and_a_rowspan_practice_cell(self):
        blocks = factory_blocks()
        rows = [(n, h, d, m.split(), ["-"] * 9) for n, h, d, m in FACTORY] + [
            (ASTRO[0], ASTRO[1], ASTRO[2], ASTRO[3].split(), ASTRO[4].split())]
        for name, hot, ding, main, mutant in rows:
            with self.subTest(name=name):
                b = blocks[name]
                self.assertIn(hot, b)
                trs = re.findall(r"<tr[^>]*>(.*?)</tr>", b, re.S)
                self.assertEqual(len(trs), 3)
                self.assertEqual(re.findall(r'<th scope="col">(.*?)</th>', b), ["Ding"] + [str(i) for i in range(1, 10)])
                self.assertEqual(len(re.findall(r'<th scope="rowgroup">', b)), 1)
                self.assertEqual(len(re.findall(r'<td rowspan="3">', b)), 1)
                cells = block_cells(b)
                self.assertEqual(cells[1], ["Top Notes", ding] + main)
                self.assertEqual(cells[2], ["Mutant Notes", "-"] + mutant)
                self.assertIn('<th scope="row">Top Notes</th>', b)
                self.assertIn('<th scope="row">Mutant Notes</th>', b)

    def test_the_astronaut_mutant_cells_sit_under_their_fields_not_shifted_left(self):
        cells = block_cells(factory_blocks()[ASTRO[0]])
        self.assertEqual(cells[2], ["Mutant Notes", "-", "A#2", "C3", "-", "-", "G5", "D#5", "C5", "G#4", "-"])

    def test_nomut_sits_exactly_on_the_mutant_rows_of_scales_without_mutant_notes(self):
        blocks = factory_blocks()
        for name in ORDER:
            with self.subTest(name=name):
                last = re.findall(r"<tr[^>]*>", blocks[name])[2]
                self.assertEqual('nomut' in last, name in [n for n, *_ in FACTORY])
        self.assertEqual(factory_section().count("nomut"), 6)

    def test_spread_cells_places_mutants_evenly_and_pops_a_ding_only_when_the_name_carries_it(self):
        for name, _h, ding, top, mut in LINKED:
            with self.subTest(name=name):
                notes = dict((n, x) for n, _h2, x in NOT_PUBLISHED)[name]
                got = gen.spread_cells(name, notes, ding if name.startswith("Eb") else None)
                self.assertEqual(got, (ding, top.split(), mut.split()))
        self.assertEqual(gen.spread_cells("X1 Z", "A B C D E F G H I J")[2], ["-"] * 4 + ["J"] + ["-"] * 4)

    def test_spread_scales_have_a_practice_link_and_neither_the_not_published_text_nor_the_spread_note(self):
        blocks = factory_blocks()
        for name, hot, ding, top, mut in LINKED:
            with self.subTest(name=name):
                b = blocks[name]
                self.assertIn(hot, b)
                cells = block_cells(b)
                self.assertEqual(cells[1], ["Top Notes", ding] + top.split())
                self.assertEqual(cells[2], ["Mutant Notes", "-"] + mut.split())
                self.assertRegex(b, r'<td rowspan="3"><a class="open" href="/#s=[^"]+">Practice %s</a></td>' % re.escape(name))
                self.assertNotIn("Layout not published", b)
                self.assertNotIn(SPREAD_NOTE, b)
                self.assertNotIn('class="note"', b)
                self.assertNotIn("nomut", b)

    def test_spread_practice_links_decode_to_their_notes_with_the_spread_mutant_map(self):
        for name, seed, amap in [(SPREAD[0][0], SIRENA_SEED, SIRENA_MAP), (ONOLEO[0], ONOLEO_SEED, ONOLEO_MAP)]:
            with self.subTest(name=name):
                link = re.search(r'href="/#s=([^"]+)">Practice %s' % re.escape(name), factory_blocks()[name]).group(1)
                src = ("const { loadEngine } = require(%r + '/tools/engine_loader.js');"
                       "const HPE = loadEngine(['core','share']);"
                       "const d = HPE.share.decode(process.argv[1]);"
                       "console.log(JSON.stringify({ok: d.ok, seed: HPE.core.formatSeed(d.value), map: d.value.options.profile.map}));" % ROOT)
                got = json.loads(subprocess.run(["node", "-e", src, link], capture_output=True, text=True, check=True).stdout)
                self.assertTrue(got["ok"])
                self.assertEqual(got["seed"], seed)
                self.assertEqual(got["map"], amap)

    def test_the_la_sirena_row_pins_the_owner_note_list_and_hotkey(self):
        row = next(d for d in gen.load_neotone_row()["defaults"] if d["name"] == "Eb La Sirena 16")
        self.assertEqual(row["hotkey"], "DOME+7")
        self.assertEqual(row["ding"], "D#2")
        self.assertEqual(row["notes"], "C#3 D#3 F3 F#3 G#3 A#3 C4 C#4 D#4 F4 F#4 A#4 C5 D#5 F5")

    def test_the_add_a_scale_step_links_to_the_add_sheet_route(self):
        self.assertIn('<li>Open the app and tap <a href="/#add"><b>+ Add a scale</b></a>.</li>', neo()["html"])

    def test_the_practice_cell_is_centred_on_desktop_and_fills_its_grid_area_on_the_phone(self):
        css = re.search(r"<style>(.*?)</style>", neo()["html"], re.S).group(1)
        desk, phone = css.split("@media (max-width:599px)")
        self.assertRegex(desk, r"td\[rowspan\]\{[^}]*text-align:center")
        self.assertRegex(phone, r"td\[rowspan\]\{grid-area:1/6/2/11;width:auto;[^}]*text-align:center")
        self.assertNotIn("text-align:right", phone)

    def test_the_intro_has_no_chord_card_count_or_page_description_sentence(self):
        html = neo()["html"]
        self.assertNotIn("This page shows", html)
        self.assertNotIn("The app has", html)
        self.assertNotIn("chord cards from the example scale", html)

    def test_the_factory_intro_names_the_mutant_notes_row(self):
        self.assertIn("The Mutant Notes row lists each scale's mutant notes.", Page(neo()["html"]).norm())
        self.assertNotIn("second line", neo()["html"])

    def test_each_published_scale_has_one_practice_link_that_decodes_and_round_trips(self):
        blocks = factory_blocks()
        names = [n for n, *_ in FACTORY] + [ASTRO[0]]
        links = {}
        for n in names:
            found = re.findall(r'<td rowspan="3"><a class="open" href="(/#s=[^"]+)">Practice %s</a></td>' % re.escape(n),
                               blocks[n])
            self.assertEqual(len(found), 1, n)
            links[n] = found[0][4:]
        self.assertEqual("/#s=" + links[ASTRO[0]], EX_LINK)
        src = ("const { loadEngine } = require(%r + '/tools/engine_loader.js');"
               "const HPE = loadEngine(['core','voicing','layout','naming','select','share']);"
               "const out = JSON.parse(process.argv[1]).map(c => {"
               "const d = HPE.share.decode(c); const e = HPE.share.encode(d.value);"
               "return {ok: d.ok, seed: HPE.core.formatSeed(d.value), profile: d.value.options.profile || null, again: e.value};});"
               "console.log(JSON.stringify(out));" % ROOT)
        got = json.loads(subprocess.run(["node", "-e", src, json.dumps([links[n] for n in names])],
                                        capture_output=True, text=True, check=True).stdout)
        for n, g in zip(names, got):
            with self.subTest(name=n):
                self.assertTrue(g["ok"])
                self.assertEqual(g["again"], links[n])
        for (n, _h, ding, main), g in zip(FACTORY, got):
            self.assertEqual(g["seed"], "(%s) %s" % (ding, main.replace("Bb", "A#")))
            self.assertIsNone(g["profile"])
        self.assertEqual(got[-1]["seed"], EX_SEED)
        self.assertEqual(got[-1]["profile"]["map"], EX_MAP)

    def test_the_fixture_carries_the_factory_links_and_the_disclaimer_stays_last_but_one(self):
        fx = neo_fixture()["neotone"]["defaults"]
        blocks = factory_blocks()
        self.assertEqual([d["name"] for d in fx], [n for n, *_ in FACTORY] + [SPREAD[0][0], ONOLEO[0], ASTRO[0], "F# Serenity"])
        for d in fx:
            self.assertIn('href="/#s=%s">Practice %s</a>' % (d["share"], d["name"]), blocks[d["name"]])
        ps = re.findall(r"<p[^>]*>(.*?)</p>", neo()["html"], re.S)
        self.assertIn(DISCLAIMER, ps[-2])

    def test_the_phone_layout_is_css_only_cards_with_labels_of_twelve_px_or_more(self):
        css = re.search(r"<style>(.*?)</style>", neo()["html"], re.S).group(1)
        m = re.search(r"@media\s*\(max-width:599px\)\{(.*)\}\s*$", css, re.S)
        self.assertIsNotNone(m)
        phone = m.group(1)
        self.assertIn("tbody{display:grid", phone)
        self.assertIn(".nomut{display:none}", phone)
        self.assertNotIn("overflow-x", css)
        sizes = [int(x) for x in re.findall(r"font-size:(\d+)px", phone)]
        self.assertTrue(sizes and min(sizes) >= 12, sizes)
        self.assertEqual([s_[0] for s_ in Page(neo()["html"]).scripts], ["application/ld+json", None])

    def test_the_astronaut_page_is_gone_from_the_tree_the_sitemap_llms_and_the_hub(self):
        self.assertFalse(os.path.exists(os.path.join(ROOT, "scales", ASTRO_SLUG)))
        self.assertFalse(os.path.exists(os.path.join(ROOT, "tools", "neotone_astronaut_page.json")))
        self.assertNotIn(ASTRO_SLUG, read("sitemap.xml"))
        self.assertNotIn(ASTRO_SLUG, read("llms.txt"))
        self.assertNotIn(ASTRO_SLUG, read("scales/index.html"))
        self.assertFalse(hasattr(gen, "astronaut_page"))

    def test_both_slash_forms_of_the_old_url_redirect_with_a_301(self):
        lines = [l.split() for l in read("_redirects").splitlines() if l.strip() and not l.startswith("#")]
        self.assertEqual(sorted(lines), sorted([["/scales/%s/" % ASTRO_SLUG, "/scales/neotone/", "301"],
                                                ["/scales/%s" % ASTRO_SLUG, "/scales/neotone/", "301"]]))
        self.assertIn("_redirects", read("tools/publish.sh"))

    def test_sitemap_and_llms_list_the_page(self):
        self.assertIn("<loc>%sscales/neotone/</loc>" % SITE, read("sitemap.xml"))
        self.assertIn("(%sscales/neotone/)" % SITE, read("llms.txt"))


SER_SLUG = "f-sharp-serenity-neotone"
SER_URL = SITE + "scales/%s/" % SER_SLUG
SER_VIDEO = "https://www.youtube.com/shorts/9nxKowdOFwE"


def ser_page():
    return read("scales/%s/index.html" % SER_SLUG)


def ser_row():
    return next(x for x in gen.load_neotone_row()["defaults"] if x["name"] == "F# Serenity")


def card_names(html):
    return [re.search(r"Chord \d of \d: (.*?)\"", m).group(0)[:-1].split(": ", 1)[1] for m in
            re.findall(r'<input type="radio" name="step"[^>]*>', html)]


def ser_ld(html):
    return json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S).group(1))


class SerenityPageTest(unittest.TestCase):
    def test_the_file_is_what_the_generator_writes_and_check_passes(self):
        self.assertEqual(ser_page(), gen.serenity_page())
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py"), "--serenity", "--check"],
                           cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_self_canonical_title_and_description(self):
        html = gen.serenity_page()
        p = Page(html)
        self.assertEqual(p.canonical(), SER_URL)
        self.assertEqual(p.meta("og:url", "property"), SER_URL)
        title = re.search(r"<title>(.*?)</title>", html).group(1)
        self.assertEqual(title, "F# Serenity handpan chords")
        self.assertIn("Neotone", p.meta("description"))
        self.assertLessEqual(len(p.meta("description")), 160)
        self.assertLess(len(html.encode("utf-8")), SIZE_CAP)

    def test_the_notes_table_equals_the_neotone_row(self):
        d = ser_row()
        html = ser_page()
        bodies = re.findall(r"<tbody>.*?</tbody>", html, re.S)
        self.assertEqual(len(bodies), 1)
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", bodies[0], re.S)
        cells = lambda r: re.findall(r"<td>(.*?)</td>", r)
        self.assertEqual(cells(rows[1]), [d["ding"]] + d["main"])
        self.assertEqual(cells(rows[2]), ["-"] + d["mutant"])

    def test_every_practice_href_equals_the_neotone_page_href(self):
        neo_hrefs = re.findall(r'<a class="open" href="(/#s=[^"]+)">Practice F# Serenity</a>', neo()["html"])
        self.assertEqual(len(neo_hrefs), 1)
        page_hrefs = [h for h in Page(ser_page()).hrefs() if h.startswith("/#s=")]
        self.assertGreaterEqual(len(page_hrefs), 2)
        self.assertEqual(set(page_hrefs), set(neo_hrefs))

    def test_json_ld_is_the_template_item_list_with_breadcrumb_and_the_video_citation(self):
        html = ser_page()
        ld = ser_ld(html)
        self.assertEqual(ld["@type"], "WebPage")
        self.assertEqual(ld["mainEntity"]["@type"], "ItemList")
        self.assertEqual([i["name"] for i in ld["mainEntity"]["itemListElement"]], card_names(html))
        self.assertEqual(ld["citation"], SER_VIDEO)
        self.assertEqual(ld["isBasedOn"], SER_VIDEO)
        self.assertEqual(ld["creator"], {"@type": "Person", "name": "Reo Matsumoto"})
        self.assertNotIn("sameAs", json.dumps(ld["creator"]))
        names = [i["name"] for i in ld["breadcrumb"]["itemListElement"]]
        self.assertEqual(names, ["Home", "Scale chord charts", "Neotone", "F# Serenity"])
        self.assertEqual(ld["breadcrumb"]["itemListElement"][-1]["item"], SER_URL)
        self.assertEqual([i["position"] for i in ld["breadcrumb"]["itemListElement"]], [1, 2, 3, 4])

    def test_related_section_links_neotone_and_counts_every_scale_chart(self):
        html = ser_page()
        related = re.search(r'<section class="related">.*?</section>', html, re.S).group(0)
        self.assertIn('<a href="/scales/neotone/">Neotone handpan chords</a>', related)
        self.assertIn('<a href="/scales/">All %d handpan scale chord charts</a>' % len(gen.load_rows()), related)

    def test_it_has_the_standard_chord_stepper_for_its_own_layout(self):
        html = ser_page()
        self.assertEqual(html.count('<div class="prog" role="radiogroup" aria-label="Chord steps">'), 1)
        self.assertEqual(len(re.findall(r'<input type="radio" name="step"', html)), 3)
        self.assertEqual(len(re.findall(r'<div class="slot">', html)), 3)
        self.assertEqual(len(re.findall(r'<div class="cardhost">', html)), 3)
        self.assertIn("Starter progression:", html)
        row = gen.serenity_row()
        data = gen.engine([row])["rows"][SER_SLUG]
        self.assertEqual(card_names(html), gen.chord_names(data))
        self.assertEqual(card_names(gen.serenity_page()), gen.chord_names(data))
        self.assertEqual(data["name"], "F# Serenity")

    def test_there_is_no_questions_section_and_no_faq_markup(self):
        html = ser_page()
        self.assertNotIn('class="faq"', html)
        self.assertNotIn("FAQPage", html)
        self.assertNotIn("<h2>Questions</h2>", html)
        self.assertFalse(hasattr(gen, "serenity_faq"))

    def test_copy_credits_reo_as_a_musician_and_never_says_the_banned_things(self):
        p = Page(ser_page())
        vis = p.visible().replace(DISCLAIMER, "") + json.dumps(ser_ld(ser_page()), ensure_ascii=False)
        self.assertIn("Reo Matsumoto", vis)
        self.assertIn("a scale by Reo Matsumoto", p.norm())
        self.assertIn("handpan musician and beatboxer", p.norm())
        self.assertNotRegex(vis, r"\bRep\b")
        self.assertIsNone(re.search(r"\bdeck", vis, re.I))
        for banned in (r"maker", r"builder", r"factory scale", r"natural minor", r"aeolian", r"endorse"):
            self.assertIsNone(re.search(banned, vis, re.I), banned)

    def test_about_copy_attributes_each_claim_to_its_source(self):
        n = Page(ser_page()).norm()
        self.assertNotIn("Amsterdam", n)
        self.assertNotIn("hipsy", ser_page())
        self.assertIn("Instruments du Monde describes his music as music without borders that mixes genres", n)
        self.assertNotIn("and he describes aiming for music without borders", n)
        for gone in ("In his own profile", "as we read it", "general approach", "not a statement about this scale"):
            self.assertNotIn(gone, n)
        self.assertIn("his video", n)
        beat = re.search(r"<p>[^<]*beatboxer.*?</p>", ser_page(), re.S).group(0)
        self.assertIn("https://instruments-du-monde.com/en/blogs/handpan/reo-matsumoto", beat)
        self.assertIn("https://masterthehandpan.com/handpan-player/reo-matsumoto", beat)

    def test_the_page_has_its_own_date_and_the_trademark_line(self):
        html = ser_page()
        self.assertEqual(re.findall(r'<time datetime="([^"]*)"', html), ["2026-11-07"])
        self.assertEqual(ser_ld(html)["dateModified"], "2026-11-07")
        self.assertEqual(neo()["row"]["updated"], "2026-11-05")
        self.assertIn(DISCLAIMER, Page(html).norm())

    def test_the_video_is_a_plain_link_with_no_embed_channel_or_date(self):
        html = ser_page()
        self.assertIn('href="%s"' % SER_VIDEO, html)
        self.assertNotIn("<iframe", html)
        self.assertNotIn("<video", html)
        self.assertNotIn("uploadDate", html)
        self.assertNotIn("datePublished", html)

    def test_order_is_breadcrumb_in_header_then_h1_then_stepper_then_practice(self):
        html = ser_page()
        crumb = html.index('<a href="/scales/">Scale chord charts</a> &rsaquo; <a href="/scales/neotone/">Neotone</a>')
        self.assertLess(html.index('class="brand"'), crumb)
        self.assertLess(crumb, html.index("<h1>"))
        self.assertLess(html.index("<h1>"), html.index('class="prog"'))
        self.assertLess(html.index('class="prog"'), html.index("PRACTICE F# SERENITY"))
        self.assertEqual(re.findall(r"<h1>(.*?)</h1>", html), ["F# Serenity handpan chords"])

    def test_only_allowed_hosts_and_no_third_party_script(self):
        html = ser_page()
        hosts = set(re.findall(r"https?://([^/\"'\s)]+)", html))
        self.assertLessEqual(hosts, ALLOWED_HOSTS)
        self.assertEqual([x[0] for x in Page(html).scripts], ["application/ld+json", None])

    def test_the_neotone_page_links_it_within_budget_and_stays_under_the_cap(self):
        html = neo()["html"]
        link = '<a href="/scales/%s/">More about F# Serenity</a>' % SER_SLUG
        self.assertEqual(html.count(link), 1)
        self.assertLess(len(html.encode("utf-8")), NEO_SIZE_CAP)
        without = html.replace("<p>%s</p>\n" % link, "")
        self.assertLess(len(html.encode("utf-8")) - len(without.encode("utf-8")), 120)

    def test_the_hub_links_it_once_inside_the_neotone_section(self):
        html = read("scales/index.html")
        self.assertEqual(html, gen.hub_page())
        self.assertEqual(html.count('href="/scales/%s/"' % SER_SLUG), 1)
        self.assertLess(html.index('href="/scales/neotone/"'), html.index('href="/scales/%s/"' % SER_SLUG))

    def test_sitemap_and_llms_list_it_exactly_once(self):
        self.assertEqual(read("sitemap.xml").count("<loc>%s</loc>" % SER_URL), 1)
        self.assertEqual(read("llms.txt").count("(%s)" % SER_URL), 1)

    def test_check_flags_exit_zero_for_hub(self):
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py"), "--hub", "--check"],
                           cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class ReadingSurfaceTest(unittest.TestCase):
    """Hub, scale pages, Handpan 101 and 404 are light-only reading pages with violet links and actions."""

    PAGES = HeaderLockupTest.PAGES

    def style(self, name):
        return re.search(r"<style>(.*?)</style>", read(name), re.S).group(1)

    def test_every_reading_page_is_light_only_on_the_paper_ground(self):
        for name in self.PAGES:
            with self.subTest(page=name):
                css = self.style(name)
                self.assertIn(":root{color-scheme:light", css)
                self.assertNotIn("color-scheme:dark", css)
                self.assertNotRegex(css, r"color-scheme:\s*light\s+dark")
                self.assertNotIn("prefers-color-scheme", css)
                self.assertIn("#f6f4ed", css)
                self.assertNotIn("#0f0e0b;color:#f6f4ed", css)

    def test_every_reading_page_draws_links_in_the_violet_action_colour(self):
        for name in self.PAGES:
            with self.subTest(page=name):
                css = self.style(name)
                if name == "404.html":
                    self.assertRegex(css, r"\ba\{color:#6756b5;")
                else:
                    self.assertIn("--act:#6756b5", css)
                    self.assertRegex(css, r"(?:^|\n|\})a\{color:var\(--act\);")

    def test_the_focus_ring_on_the_light_ground_is_ink(self):
        for name in self.PAGES:
            with self.subTest(page=name):
                self.assertRegex(self.style(name), r"a:focus-visible\{outline:2px solid (#242424|var\(--t\));")
                self.assertGreaterEqual(ratio("#242424", "#f6f4ed"), 3)
                token = re.search(r":root\{[^}]*--t:([^;}]+)", self.style(name))
                if token:
                    self.assertEqual(token.group(1), "#242424")

    def test_the_card_plate_stays_dark_on_the_light_scale_pages(self):
        for slug in ROWS:
            with self.subTest(page=slug):
                css = self.style("scales/%s/index.html" % slug)
                self.assertIn(".prog{isolation:isolate;--bg:#0f0e0b;--fg:#f6f4ed;--muted:#a9a39a;--s:#1a1814;--h:#3a352d;--t:#44e0d8;", css)
