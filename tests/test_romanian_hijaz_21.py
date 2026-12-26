import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
import xml.etree.ElementTree as ET

from tests.test_scale_pages import Page, ROOT, SITE, gen
from tests.test_site_files import NS, fake_site, publish

SLUG = "e-romanian-hijaz-21"
LOCALES = {"en": "", "de": "de/", "ja": "ja/", "zh-Hant": "zh-hant/", "zh-Hans": "zh-hans/",
           "es": "es/", "fr": "fr/", "it": "it/"}
HUBS = ("en", "de", "ja", "zh-Hant", "zh-Hans")
ROUTES = {lang: f"/{prefix}scales/{SLUG}/" for lang, prefix in LOCALES.items()}
WIRE = ("B/uB2_uC3_(E3)_uFs3_uG3_A3_B3_C4_Ds4_E4_Fs4_G4_A4_B4_-_C5_Ds5_E5_uFs5_uG5_uA5_uB5/"
        "E+Romanian+Hijaz+21+Yishama+Pantam/between/at-225,315,165,10,140,45,110,70/"
        "grid-rim-9.5.4.6.3.7.2.8.1.0/grid-inner-3.2.1.0/703e4f")
MAKER = "https://www.yishama.com/product/e3-romanian-hijaz-21/"

REPLAY = r"""
const fs = require("node:fs");
const assert = require("node:assert/strict");
const app = require("./tools/sandbox.js").boot();
const [code, mutate] = JSON.parse(fs.readFileSync(0, "utf8"));
const read = app.get("HPE.share.decode(" + JSON.stringify(code) + ")");
assert.equal(read.ok, true);
const { fields, options } = read.value;
if (mutate) options.guided.rim.seats[0] = 4;
const byZone = {};
for (const [note, octave, , zone] of Object.values(fields)) {
  (byZone[zone] ||= []).push(note + octave);
}
assert.deepEqual(byZone, {
  ding: ["E3"], rim: ["A3", "B3", "C4", "D#4", "E4", "F#4", "G4", "A4", "B4"],
  inner: ["C5", "D#5", "E5"], bottom: ["B2", "C3", "F#3", "G3", "F#5", "G5", "A5", "B5"]
});
assert.equal(options.anchor, "between");
assert.deepEqual(Array.from(options.guided.rim.seats), [5, 4, 6, 3, 7, 2, 8, 1, 0], "guided rim seats");
assert.deepEqual(Array.from(options.guided.inner.seats), [2, 1, 0]);
assert.deepEqual(Array.from(options.angles.bottom), [225, 315, 165, 10, 140, 45, 110, 70]);
const build = "buildGenerated(HPE.core.formatSeed(" + JSON.stringify(fields) + ")," + JSON.stringify(options) + ")";
const built = app.get(build);
assert.equal(built.ok, true);
const deck = built.value;
assert.equal(deck.chords.length, 79);
const chords = [0, 17, 41].map(index => deck.chords[index]);
assert.deepEqual(chords.map(chord => chord.main + chord.sup), ["Em", "Am", "B"]);
const svgs = chords.map(chord => app.get("pan(" + JSON.stringify(deck) + "," + JSON.stringify(chord) + ")")
  .replace(/\s*\n\s*/g, " "));
console.log(JSON.stringify(svgs));
"""


def file_for(route):
    return route.lstrip("/") + "index.html"


def replay(wire, mutate=False):
    return subprocess.run(["node", "-e", REPLAY], input=json.dumps([wire, mutate]), cwd=ROOT,
                          capture_output=True, text=True)


class RomanianHijaz21Test(unittest.TestCase):
    def test_exact_practice_link_and_cards_match_the_app_layout(self):
        for lang, route in ROUTES.items():
            with self.subTest(lang=lang):
                html = (Path(ROOT) / file_for(route)).read_text(encoding="utf-8")
                page = Page(html)
                practice, = [a["href"] for tag, a in page.tags if tag == "a" and a.get("class") == "open"]
                parsed = urlsplit(practice)
                self.assertEqual(parsed.path, "/")
                self.assertEqual(parsed.fragment, "s=" + WIRE)
                self.assertEqual(parse_qs(parsed.query), {"lang": [lang]})
                result = replay(parsed.fragment[2:])
                self.assertEqual(result.returncode, 0, result.stderr)
                svgs = re.findall(r'<div class="diagwrap"[^>]*>(<svg.*?</svg>)</div>', html, re.S)
                # The page shares the repeated SVG text attributes through its shadow stylesheet.
                self.assertEqual(html.count('text{font-family:"Nunito Sans",sans-serif;text-anchor:middle}'), 3)
                compact = [svg.replace(' text-anchor="middle"', "").replace(' font-family="Nunito Sans, sans-serif"', "")
                           for svg in json.loads(result.stdout)]
                self.assertEqual(svgs, compact)
                self.assertIn("79", page.norm())
                self.assertEqual(page.hrefs().count(MAKER), 1)

    def test_localized_add_links_keep_a_valid_guide_entry(self):
        for lang in ("fr", "es", "it"):
            with self.subTest(lang=lang):
                expected = f"/?lang={lang}&entry=custom-scale-guide#add"
                for html in (gen.page_for(SLUG, script=lang), (Path(ROOT) / file_for(ROUTES[lang])).read_text()):
                    add, = [a["href"] for tag, a in Page(html).tags
                            if tag == "a" and a.get("class") == "open ghost"]
                    self.assertEqual(add, expected)

    def test_bottom_shell_copy_explains_the_notation(self):
        expected = {
            "en": "Orange U numbers and dashed circles indicate bottom-shell notes.",
            "de": "Orange U-Nummern und gestrichelte Kreise zeigen die Tonfelder auf der Unterseite.",
            "es": "Los números U en naranja y los círculos discontinuos señalan las notas de la parte inferior.",
            "fr": "Les numéros U orange et les cercles en pointillés indiquent les notes du dessous.",
            "it": "I numeri U in arancione e i cerchi tratteggiati indicano le note sul fondo.",
        }
        for lang, note in expected.items():
            with self.subTest(lang=lang):
                page = (Path(ROOT) / file_for(ROUTES[lang])).read_text(encoding="utf-8")
                self.assertIn("<li>" + note + "</li>", page)

    def test_translations_preserve_b_major_and_top_shell_starter_guidance(self):
        cues = {
            "de": ("Das Dis macht den H-Akkord (B) zu einem Durakkord.", "nur Töne auf der Oberseite"),
            "es": ("El re sostenido hace que el acorde de si sea mayor.", "solo las notas de la cara superior"),
            "fr": ("Le ré dièse donne à l’accord de si sa couleur majeure.", "seulement les notes de la face supérieure"),
            "it": ("Il re diesis rende maggiore l’accordo di si.", "solo le note del lato superiore"),
            "ja": ("BのコードがメジャーになるのはD#が入るからです。", "上面の音だけ"),
            "zh-Hans": ("D# 让 B 和弦成为大三和弦。", "只用上壳的音"),
            "zh-Hant": ("D# 讓 B 和弦成為大三和弦。", "只用上殼的音"),
        }
        for lang, (major, shell) in cues.items():
            with self.subTest(lang=lang):
                html = (Path(ROOT) / file_for(ROUTES[lang])).read_text(encoding="utf-8")
                header = html.split("</header>", 1)[0]
                progression, = re.findall(r"<p>[^<]*<b>Em, Am, B</b>[^<]*</p>", html)
                self.assertIn(major, header, "the lead explains why B is major")
                self.assertIn(shell, progression, "the starter cue limits playing to the top shell")

    def test_history_credits_yishamas_website_for_the_layout(self):
        expected = {
            "en": "layout published on Yishama’s website",
            "de": "Tonanordnung, die Yishama auf seiner Website veröffentlicht hat",
            "ja": "Yishamaの公式サイトで公開された音の配置",
            "zh-Hant": "Yishama 在官方網站上公開的音位配置",
            "zh-Hans": "Yishama 在官网上公布的音位布局",
            "es": "disposición de notas publicada en el sitio web de Yishama",
            "fr": "disposition des notes publiée sur le site de Yishama",
            "it": "disposizione delle note pubblicata sul sito di Yishama",
        }
        for lang, phrase in expected.items():
            with self.subTest(lang=lang):
                rendered = (Path(ROOT) / file_for(ROUTES[lang])).read_text(encoding="utf-8")
                history, = re.findall(r'<section class="history">(.*?)</section>', rendered, re.S)
                _, attribution = re.findall(r"<p>(.*?)</p>", history, re.S)
                self.assertIn(phrase, Page(attribution).norm(), "the history credits the layout source")

    def test_traditional_chinese_marks_the_six_english_card_face_labels(self):
        rendered = (Path(ROOT) / file_for(ROUTES["zh-Hant"])).read_text(encoding="utf-8")
        self.assertIn('<html lang="zh-Hant">', rendered)
        labels = re.findall(r'<div class="r"([^>]*)>([^<]+)</div>', rendered)
        self.assertEqual([label for _, label in labels], ["E MINOR"] * 2 + ["A MINOR"] * 2 + ["B MAJOR"] * 2)
        self.assertTrue(all(attrs == ' lang="en"' for attrs, _ in labels), "all six English card labels identify their language")

    def test_layout_witness_rejects_one_changed_rim_seat(self):
        result = replay(WIRE, mutate=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("guided rim seats", result.stderr)

    def test_built_pages_sitemap_and_llms_share_the_exact_locale_set(self):
        expected = {lang: SITE.rstrip("/") + route for lang, route in ROUTES.items()}
        alternate_map = {**expected, "x-default": expected["en"]}
        language_labels = {copy["languages"] for copy in gen.custom_scale_copy().values()}

        with tempfile.TemporaryDirectory() as out:
            publish(out)
            built = Path(out)
            urls = [el.text for el in ET.parse(built / "sitemap.xml").findall(f"{NS}url/{NS}loc")]
            docs = re.findall(r"\]\((https://[^)]+)\)", (built / "llms.txt").read_text(encoding="utf-8"))
            for entry in ET.parse(built / "sitemap.xml").findall(f"{NS}url"):
                if entry.findtext(f"{NS}loc") in expected.values():
                    sitemap_alternates = [(link.get("hreflang"), link.get("href")) for link in
                                          entry.findall("{http://www.w3.org/1999/xhtml}link")]
                    self.assertCountEqual(sitemap_alternates, alternate_map.items())
            for url in urls:
                self.assertTrue((built / file_for(urlsplit(url).path)).is_file(), url)
            for index in (urls, docs):
                self.assertCountEqual([url for url in index if f"/{SLUG}/" in url], expected.values())
            for lang, route in ROUTES.items():
                with self.subTest(lang=lang):
                    artifact = file_for(route)
                    data = (built / artifact).read_bytes()
                    self.assertEqual(data, (Path(ROOT) / artifact).read_bytes())
                    page = Page(data.decode())
                    self.assertEqual(page.canonical(), expected[lang])
                    alternates = [(a["hreflang"], a["href"]) for tag, a in page.tags
                                  if tag == "link" and a.get("rel") == "alternate"]
                    self.assertCountEqual(alternates, alternate_map.items())
                    for source in (gen.page_for(SLUG, script=lang), data.decode()):
                        article = Page(source)
                        self.assertFalse(
                            any(tag == "nav" and attrs.get("aria-label") in language_labels
                                for tag, attrs in article.tags),
                            f"{lang} scale article has a language navigation landmark",
                        )
                        self.assertFalse(
                            any(tag == "a" and attrs.get("hreflang") and
                                urlsplit(attrs.get("href", "")).path in ROUTES.values()
                                for tag, attrs in article.tags),
                            f"{lang} scale article has visible links to its translated versions",
                        )
                    if lang in HUBS:
                        hub_url = f"/{LOCALES[lang]}scales/"
                        hub = Page((built / file_for(hub_url)).read_text(encoding="utf-8"))
                        self.assertEqual(hub.hrefs().count(route), 1)
                        related = Page((built / file_for(hub_url + "e-romanian-hijaz-9/")).read_text(encoding="utf-8"))
                        self.assertEqual(related.hrefs().count(route), 1)
                        self.assertIn(hub_url + "e-romanian-hijaz-9/", page.hrefs())
                    else:
                        self.assertFalse((built / file_for(f"/{LOCALES[lang]}scales/")).exists())
                        self.assertTrue(any(tag == "a" and a.get("href") == "/scales/" and a.get("hreflang") == "en"
                                            for tag, a in page.tags))
                        self.assertIn("/scales/e-romanian-hijaz-9/", page.hrefs())

    def test_clean_generation_discovers_all_eight_from_copy_before_writing_pages(self):
        with tempfile.TemporaryDirectory() as root, patch.object(gen, "SITE_DIR", root):
            original = Path(ROOT) / "scales" / SLUG
            dest = Path(root) / "scales" / SLUG
            dest.mkdir(parents=True)
            for copy in original.glob("copy*.json"):
                shutil.copyfile(copy, dest / copy.name)
            expected = {(lang, SITE.rstrip("/") + route) for lang, route in ROUTES.items()}
            expected.add(("x-default", SITE.rstrip("/") + ROUTES["en"]))
            for lang in ("ja", "de"):
                page = Page(gen.page_for(SLUG, script=lang))
                self.assertCountEqual([(a["hreflang"], a["href"]) for tag, a in page.tags
                                       if tag == "link" and a.get("rel") == "alternate"], expected)
            (dest / "copy.fr.json").unlink()
            with self.assertRaisesRegex(SystemExit, "missing.*fr"):
                gen.page_for(SLUG)

    def test_app_entry_routes_include_every_page_without_adding_locale_hubs(self):
        inline, = re.findall(r"^const LOCALIZED_CHART_ROUTES = (.*);$", (Path(ROOT) / "index.html").read_text(), re.M)
        routes = json.loads(inline)
        english = ROUTES["en"]
        for lang, route in ROUTES.items():
            with self.subTest(lang=lang):
                self.assertEqual(routes[lang][english], route)
                if lang not in HUBS:
                    self.assertEqual(routes[lang], {english: route})

    def test_publisher_rejects_discovery_without_the_standalone_locales(self):
        with tempfile.TemporaryDirectory() as root:
            site = Path(root)
            fake_site(root, [])
            (site / "sitemap.xml").write_text(SITE.rstrip("/") + ROUTES["en"], encoding="utf-8")
            for lang, route in ROUTES.items():
                if lang != "fr":
                    artifact = site / file_for(route)
                    artifact.parent.mkdir(parents=True, exist_ok=True)
                    artifact.write_text(lang, encoding="utf-8")
            out = site / "published"
            result = subprocess.run(["sh", str(site / "tools/publish.sh"), str(out)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(file_for(ROUTES["fr"]), result.stderr)
            self.assertFalse(out.exists())
