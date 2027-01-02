import glob
import hashlib
import json
from pathlib import Path
from html.parser import HTMLParser
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import parse_qs, urlsplit
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://handpantheory.com/"
NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
# The reviewed TRI-113 publication inventory, independent of publisher and generator.
CUSTOM_SCALE_LOCALES = {
    "en": "custom-scale", "de": "de/custom-scale", "fr": "fr/custom-scale",
    "it": "it/custom-scale", "es": "es/custom-scale", "ja": "ja/custom-scale",
    "zh-Hant": "zh-hant/custom-scale", "zh-Hans": "zh-hans/custom-scale",
}
CUSTOM_SCALE_DIRS = tuple(CUSTOM_SCALE_LOCALES.values())
CUSTOM_SCALE_PAGES = {path + "/index.html" for path in CUSTOM_SCALE_DIRS}
HIJAZ_21_DIR = "scales/e-romanian-hijaz-21"
HIJAZ_21_PAGES = {prefix + HIJAZ_21_DIR + "/index.html"
                  for prefix in ("", "de/", "ja/", "zh-hant/", "zh-hans/", "es/", "fr/", "it/")}
HIJAZ_21_COPY = {HIJAZ_21_DIR + "/copy" + suffix + ".json"
                 for suffix in ("", ".de", ".ja", ".zh-Hant", ".zh-Hans", ".es", ".fr", ".it")}
NOTE_DOTS_ASSETS = {
    "dots/style.css", "dots/assets/compact-24.svg", "dots/assets/large-72.svg",
    "dots/assets/compact-24.pdf", "dots/assets/large-72.pdf",
    "dots/assets/compact-24.webp", "dots/assets/large-72.webp",
    "dots/assets/note-dot.svg", "dots/assets/note-dot.png", "dots/assets/octave-card.png",
    "dots/assets/note-dots-og-v1.png",
}
NOTE_DOTS_LANDINGS = {SITE + prefix + "dots/" for prefix in
                      ("", "de/", "es/", "fr/", "it/", "ja/", "zh-hans/", "zh-hant/")}
NOTE_DOTS_HEADER = (
    b"\n/dots/assets/compact-24.svg\n  X-Robots-Tag: noindex\n"
    b"\n/dots/assets/large-72.svg\n  X-Robots-Tag: noindex\n"
    b"\n/dots/assets/compact-24.pdf\n  X-Robots-Tag: noindex\n"
    b"\n/dots/assets/large-72.pdf\n  X-Robots-Tag: noindex\n"
)
EXAMPLE_SCALE_FRAGMENT = "s=6/(D3)_A3_Bb3_C4_D4_E4_F4_G4_A4_C5/D+Kurd+10/palette-7/6d15e5"


def read(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        return f.read()


def publish(out, branch=None):
    env = {k: v for k, v in os.environ.items() if k != "CF_PAGES_BRANCH"}
    if branch is not None:
        env["CF_PAGES_BRANCH"] = branch
    subprocess.run(["sh", os.path.join(ROOT, "tools", "publish.sh"), out], cwd=ROOT, env=env, check=True)


def sitemap_tree():
    return ET.parse(os.path.join(ROOT, "sitemap.xml")).getroot()


PATTERNS = [
    r"oranienbaum", r"biorhyme", r"montserrat", r"commercial", r"reference deck",
    r"original (D )?Amara", r"pixel.validat", r"DUR/MOLL", r"bilingual", r"double.blue", r"ding.as.green",
]
FILENAMES = [
    r"CSharp_Hijaz_Orion_9_CHORD_ONLY_Letter\.pdf",
    r"F3_Low_Pygmy_18_CHORD_ONLY_Letter\.pdf",
    r"D_Amara_9_CHORD_ONLY_Letter\.pdf",
]
RX = re.compile("|".join("(?:%s)" % p for p in PATTERNS + FILENAMES), re.I)
RXF = re.compile("|".join("(?:%s)" % p for p in FILENAMES), re.I)
BASE64_RUN = re.compile(r"[A-Za-z0-9+/=]{200,}")
SELF = {"tests/test_site_files.py", "tests/mutants/g_provenance_guard_blind.patch"}
NAME_FILES = ["tools/decks.py", "tests/paths.py", "tests/test_pdf_build.py",
              "tests/mutants/pm_decks_main_writes_full.patch"]
ALLOW = {f: list(FILENAMES) for f in NAME_FILES}
# CLDR's name for territory MS is independent of the retired font.
COUNTRY_LABELS = "src/note-dots/countries.json"
COUNTRY_WAITLISTS = {f"{prefix}dots/waitlist/index.html"
                     for prefix in ("", "de/", "es/", "fr/", "it/", "ja/", "zh-hans/", "zh-hant/")}


def line_hits(path, text):
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        if ((path == COUNTRY_LABELS and line.strip() == '"MS": "Montserrat",')
                or (path in COUNTRY_WAITLISTS and line.strip() == '<option value="MS">Montserrat</option>')):
            continue
        line = BASE64_RUN.sub("", line)
        for token in ALLOW.get(path, []):
            line = re.sub(token, "", line, flags=re.I)
        if RX.search(line):
            out.append("%s:%d: %s" % (path, n, line.strip()[:80]))
    return out


def tracked_name_hits(names):
    return ["%s: tracked file is one of the three removed PDFs" % f for f in names if RXF.search(f)]


def tracked_files():
    raw = subprocess.run(["git", "-C", ROOT, "ls-files", "-z"], capture_output=True, check=True).stdout
    return [f for f in raw.decode().split("\0") if f]


class ProvenanceGuardTest(unittest.TestCase):
    def test_no_removed_provenance_text(self):
        files = tracked_files()
        hits = tracked_name_hits(files)
        for f in files:
            if f.startswith("docs/plans/") or f in SELF:
                continue
            path = os.path.join(ROOT, f)
            if not os.path.isfile(path):
                continue
            with open(path, "rb") as fh:
                raw = fh.read()
            if b"\0" in raw:
                continue
            hits += line_hits(f, raw.decode("utf-8", "replace"))
        self.assertEqual(hits, [], "\n" + "\n".join(hits))

    def test_the_guard_flags_a_planted_line_for_every_pattern(self):
        samples = ["oranienbaum", "biorhyme", "montserrat", "commercial", "reference deck",
                   "original D Amara", "original Amara", "pixel-validated", "DUR/MOLL", "bilingual",
                   "double-blue", "ding-as-green"]
        self.assertEqual(len(samples), len(PATTERNS) + 1)
        for s in samples:
            self.assertEqual(len(line_hits("probe.txt", "x %s x" % s)), 1, s)
        for name in ("CSharp_Hijaz_Orion_9_CHORD_ONLY_Letter.pdf",
                     "F3_Low_Pygmy_18_CHORD_ONLY_Letter.pdf", "D_Amara_9_CHORD_ONLY_Letter.pdf"):
            self.assertEqual(len(tracked_name_hits([name])), 1, name)
            self.assertEqual(len(line_hits("probe.txt", name)), 1, name)
            self.assertEqual(line_hits("tests/paths.py", name), [])
        self.assertEqual(line_hits("probe.txt", "x" + "A1b2" * 75 + "montserrat"), [])
        self.assertEqual(line_hits(COUNTRY_LABELS, '"MS": "Montserrat",'), [])
        self.assertEqual(line_hits("dots/waitlist/index.html", '<option value="MS">Montserrat</option>'), [])
        self.assertEqual(len(line_hits(COUNTRY_LABELS, '"CA": "Montserrat",')), 1)
        self.assertEqual(len(line_hits("dots/waitlist/index.html", "font-family: Montserrat")), 1)


class GuideHTML(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags = {}
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.setdefault(tag, []).append(dict(attrs))


class SiteFilesTest(unittest.TestCase):
    def test_widget_campaign_generated_asset_is_current(self):
        result = subprocess.run([sys.executable, "tools/gen_scale_page.py", "--sync-widget-campaign", "--check"],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_robots_allows_everything(self):
        lines = [l.strip() for l in read("robots.txt").splitlines()]
        self.assertIn("User-agent: *", lines)
        self.assertIn("Allow: /", lines)
        blocking = [l for l in lines if l.lower().startswith("disallow:") and l.split(":", 1)[1].strip()]
        self.assertEqual(blocking, [])

    def test_robots_names_the_absolute_sitemap(self):
        lines = [l.strip() for l in read("robots.txt").splitlines()]
        self.assertIn("Sitemap: " + SITE + "sitemap.xml", lines)

    def test_sitemap_locs_are_absolute_clean_urls(self):
        locs = [e.text.strip() for e in sitemap_tree().iter(NS + "loc")]
        self.assertTrue(locs)
        for loc in locs:
            self.assertTrue(loc.startswith(SITE), loc)
            self.assertTrue(loc.endswith("/"), loc)
            self.assertNotIn("#", loc)

    def test_sitemap_lists_the_root_every_scale_page_and_handpan_101(self):
        locs = {e.text.strip() for e in sitemap_tree().iter(NS + "loc")}
        pages = set()
        for prefix in ("", "zh-hant/", "zh-hans/", "ja/", "de/", "es/", "fr/", "it/"):
            pages |= {SITE + os.path.relpath(os.path.dirname(f), ROOT).replace(os.sep, "/") + "/"
                      for f in glob.glob(os.path.join(ROOT, prefix + "scales", "*", "index.html"))}
        self.assertTrue(pages)
        hubs = {SITE + "scales/"}
        for prefix in ("zh-hant/", "zh-hans/", "ja/", "de/"):
            if os.path.isfile(os.path.join(ROOT, prefix + "scales", "index.html")):
                hubs.add(SITE + prefix + "scales/")
        articles = {SITE + prefix + "handpan-101/" for prefix in ("", "zh-hant/", "zh-hans/", "ja/", "de/")
                    if os.path.isfile(os.path.join(ROOT, prefix + "handpan-101", "index.html"))}
        custom_guides = {SITE + path + "/" for path in CUSTOM_SCALE_DIRS}
        self.assertEqual(locs, {SITE} | pages | hubs | articles | custom_guides | NOTE_DOTS_LANDINGS)

    def test_no_lastmod_and_nojekyll_is_empty(self):
        self.assertEqual(list(sitemap_tree().iter(NS + "lastmod")), [])
        path = os.path.join(ROOT, ".nojekyll")
        self.assertTrue(os.path.isfile(path))
        self.assertEqual(os.path.getsize(path), 0)

    def header_rules(self):
        lines = [l for l in headers_with_host_rules_only().splitlines() if l.strip()]
        rules = [l for l in lines if not l[0].isspace()]
        headers = [l.strip() for l in lines if l[0].isspace()]
        return rules, headers

    def test_widget_fonts_can_load_in_an_opaque_origin_iframe(self):
        self.assertEqual(read("_headers").count(WIDGET_FONT_CORS), 1)

    def test_headers_noindex_is_scoped_to_the_dev_and_preview_hosts(self):
        rules, headers = self.header_rules()
        self.assertTrue(rules)
        for rule in rules:
            self.assertTrue(rule.startswith("https://"), rule)
            host = rule[len("https://"):].split("/")[0]
            self.assertTrue(host.endswith(".pages.dev"), rule)
        self.assertEqual(headers, ["X-Robots-Tag: noindex"] * len(rules))

    def test_headers_noindex_names_the_dev_and_prod_projects_and_their_previews(self):
        rules, _ = self.header_rules()
        self.assertEqual(sorted(rules), sorted([
            "https://handpan-cards-dev.pages.dev/*",
            "https://:version.handpan-cards-dev.pages.dev/*",
            "https://handpan-cards.pages.dev/*",
            "https://:version.handpan-cards.pages.dev/*",
        ]))

    def test_no_headers_rule_matches_a_production_hostname(self):
        rules, _ = self.header_rules()
        for rule in rules:
            self.assertFalse(rule.startswith("/"), "bare path rule applies to every host: " + rule)
            host = rule[len("https://"):].split("/")[0]
            rx = re.compile("^" + re.sub(r":[a-z]+", "[^.]+", re.escape(host).replace(r"\*", ".*").replace(r"\:", ":")) + "$")
            for prod in ("handpan.raywu.org", "handpantheory.com", "www.handpantheory.com"):
                self.assertIsNone(rx.match(prod), "%s matches %s" % (rule, prod))

    def test_404_page_exists_and_is_neither_noindex_nor_a_canonical_of_the_app(self):
        page = read("404.html")
        self.assertIn("<title>", page)
        self.assertIn('href="/"', page)
        self.assertIn('href="/scales/"', page)
        self.assertNotRegex(page, r"(?i)rel=[\"']canonical")
        self.assertNotRegex(page, r"(?i)http-equiv=[\"']refresh")

    def test_handpan_101_links_the_neotone_page_in_chords_section(self):
        html = read("handpan-101/index.html")
        m = re.search(r"<h2>Chords on a handpan</h2>(.*?)</section>", html, re.S)
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1).count('<a href="/scales/neotone/">'), 1)
        self.assertTrue(os.path.isfile(os.path.join(ROOT, "scales", "neotone", "index.html")))

    def test_publish_script_builds_exactly_the_allowlist_byte_for_byte(self):
        allow_files = ["index.html", "404.html", "sitemap.xml", "robots.txt", "llms.txt",
                       "_headers", "_redirects", "og.png", "apple-touch-icon.png", "favicon.ico"]
        allow_dirs = ["scales", "handpan-101", "brand"]
        with tempfile.TemporaryDirectory() as out:
            publish(out)
            built = set()
            for base, _, names in os.walk(out):
                for n in names:
                    built.add(os.path.relpath(os.path.join(base, n), out))
            expected = set(allow_files)
            for f in ("indexnow-key.txt", "embed/v1/player/index.html", "embed/v1/preview/index.html",
                      *EMBED_SCALE_PAGES, *FULL_PRACTICE_PAGES):
                if os.path.isfile(os.path.join(ROOT, f)):
                    expected.add(f)
            for d in allow_dirs + ["zh-hant", "zh-hans", "ja", "de", "fonts"]:
                for f in tracked_files():
                    if f.startswith(d + "/") and "dots" not in Path(f).parts:
                        expected.add(f)
            expected |= CUSTOM_SCALE_PAGES | HIJAZ_21_PAGES | HIJAZ_21_COPY | {"scales/widget-campaign.js"}
            has_dots = (Path(ROOT) / "dots").is_dir()
            if has_dots:
                route_fixture = Path(ROOT) / "tests/fixtures/note_dots_routes.txt"
                dots_routes = set(route_fixture.read_text(encoding="utf-8").splitlines())
                expected |= NOTE_DOTS_ASSETS
                if (Path(ROOT) / "dots/waitlist/index.html").is_file():
                    expected |= dots_routes | {"dots/language.js", "dots/waitlist.js", "dots/waitlist.css"}
                    expected.add("dots/waitlist-analytics.js")
                    controller = Path(ROOT) / "src/note-dots/waitlist-country.js"
                    if controller.is_file():
                        fingerprint = hashlib.sha256(controller.read_bytes()).hexdigest()
                        manifest = "dots/waitlist-country-assets.json"
                        declared = json.loads(read(manifest))
                        self.assertIn(f"dots/waitlist-country-{fingerprint}.js", declared)
                        for rel in declared:
                            digest = hashlib.sha256((Path(ROOT) / rel).read_bytes()).hexdigest()
                            self.assertEqual(rel, f"dots/waitlist-country-{digest}.js")
                        expected |= {manifest, *declared}
                else:
                    expected |= {route for route in dots_routes if "/waitlist/" not in route}
            self.assertEqual(built, expected)
            for rel in expected:
                source = (Path(ROOT) / rel).read_bytes()
                if has_dots and rel == "_headers":
                    source += NOTE_DOTS_HEADER
                self.assertEqual((Path(out) / rel).read_bytes(), source, rel)
            for banned in ("tests", "docs", "tools", "src", "data", "CLAUDE.md", "AGENTS.md", "CNAME", ".git", "functions"):
                self.assertFalse(any(b == banned or b.startswith(banned + os.sep) for b in built), banned)

    def test_editor_experiment_is_published_only_on_rc_preview(self):
        name = "editor-pan-experiment.html"
        for branch in (None, "main", "dev", "claude/other-lane", "claude/rc-upgrade"):
            with self.subTest(branch=branch), tempfile.TemporaryDirectory() as out:
                publish(out, branch)
                target = os.path.join(out, name)
                self.assertEqual(os.path.isfile(target), branch == "claude/rc-upgrade")
                if os.path.isfile(target):
                    with open(target, "rb") as actual, open(os.path.join(ROOT, name), "rb") as source:
                        self.assertEqual(actual.read(), source.read())
                    self.assertIn('<meta name="robots" content="noindex">', read(name))
                with open(os.path.join(out, "index.html"), "rb") as actual, open(os.path.join(ROOT, "index.html"), "rb") as source:
                    self.assertEqual(actual.read(), source.read())

    def test_tutor_page_and_routes_ship_only_on_the_dev_branch(self):
        for branch in (None, "main", "claude/tutor-pilot", "claude/rc-upgrade", "dev"):
            with self.subTest(branch=branch), tempfile.TemporaryDirectory() as out:
                publish(out, branch)
                for name in ("tutor.html", "_routes.json"):
                    target = os.path.join(out, name)
                    self.assertEqual(os.path.isfile(target), branch == "dev", name)
                    if branch == "dev":
                        with open(target, "rb") as actual, open(os.path.join(ROOT, name), "rb") as source:
                            self.assertEqual(actual.read(), source.read(), name)
                self.assertFalse(os.path.exists(os.path.join(out, "functions")))
                with open(os.path.join(out, "index.html"), "rb") as actual, open(os.path.join(ROOT, "index.html"), "rb") as source:
                    self.assertEqual(actual.read(), source.read())

    def test_custom_preview_fixture_is_packaged_only_on_exact_dev(self):
        fixtures = {
            "standard": "46f3378c9f56b849cdd5198c1f4c3fd8ce303a317a793f2611519e83ce90a87f",
            "neotone": "3d3469a30b06d9c3eaa03f99f591d6eb57f59eb126cc547d1e24c6e1e8be3998",
        }
        with tempfile.TemporaryDirectory() as tmp:
            for branch in ("dev", "main", "preview", None):
                with self.subTest(branch=branch):
                    out = Path(tmp) / str(branch)
                    publish(out, branch)
                    app = (out / "index.html").read_text()
                    qa = out / "qa" / "custom-preview"
                    self.assertEqual(app, read("index.html"))
                    if branch != "dev":
                        self.assertFalse(qa.exists())
                        continue
                    player = (qa / "play" / "index.html").read_text()
                    self.assertIn("preview-qa", player)
                    self.assertIn("https://handpan-cards-dev.pages.dev", player)
                    for fixture, sha in fixtures.items():
                        landing = (qa / fixture / "index.html").read_text()
                        image = (qa / fixture / "preview.png").read_bytes()
                        self.assertEqual(hashlib.sha256(image).hexdigest(), sha)
                        self.assertEqual(image[16:24], bytes.fromhex("000004b000000276"))
                        self.assertIn(
                            f'https://handpan-cards-dev.pages.dev/qa/custom-preview/{fixture}/preview.png',
                            landing,
                        )
                        self.assertIn('name="robots" content="noindex,nofollow"', landing)
                        self.assertIn('href="/qa/custom-preview/play/?preview-qa=recipient#s=', landing)
                    for path in ("sitemap.xml", "llms.txt"):
                        self.assertNotIn("/qa/custom-preview", (out / path).read_text())

    def test_publish_script_refuses_an_output_dir_that_already_has_files(self):
        with tempfile.TemporaryDirectory() as out:
            open(os.path.join(out, "stale.txt"), "w").close()
            r = subprocess.run(["sh", os.path.join(ROOT, "tools", "publish.sh"), out], cwd=ROOT)
            self.assertNotEqual(r.returncode, 0)

    def test_llms_txt_lists_exactly_the_sitemap_locs(self):
        listed = set(re.findall(r"\((https://[^)\s]+)\)", read("llms.txt")))
        locs = {e.text.strip() for e in sitemap_tree().iter(NS + "loc")}
        self.assertEqual(listed, locs)
        self.assertIn(SITE + "handpan-101/", listed)
        self.assertIn(SITE + "scales/", listed)

    def test_custom_scale_guides_appear_once_in_both_discovery_files(self):
        expected = sorted(SITE + path + "/" for path in CUSTOM_SCALE_DIRS)
        sitemap = [element.text.strip() for element in sitemap_tree().iter(NS + "loc")]
        listed = re.findall(r"\((https://[^)\s]+)\)", read("llms.txt"))
        for entries in (sitemap, listed):
            self.assertEqual(sorted(url for url in entries if "/custom-scale/" in url), expected)

    def test_custom_scale_guides_keep_reciprocal_metadata_and_playable_entry_links(self):
        urls = {locale: SITE + path + "/" for locale, path in CUSTOM_SCALE_LOCALES.items()}
        alternates = {**urls, "x-default": urls["en"]}
        for locale, path in CUSTOM_SCALE_LOCALES.items():
            with self.subTest(locale=locale):
                page = read(path + "/index.html")
                tags = GuideHTML(page).tags
                self.assertEqual([tag.get("lang") for tag in tags["html"]], [locale])
                for tag in ("title", "h1", "main"):
                    self.assertEqual(len(tags[tag]), 1, tag)
                descriptions = [tag.get("content", "").strip() for tag in tags["meta"]
                                if tag.get("name") == "description"]
                self.assertEqual(len(descriptions), 1)
                self.assertTrue(descriptions[0])
                links = tags["link"]
                canonical = [link.get("href") for link in links if link.get("rel") == "canonical"]
                self.assertEqual(canonical, [urls[locale]])
                nearby = [(link.get("hreflang"), link.get("href")) for link in links
                          if link.get("rel") == "alternate" and "hreflang" in link]
                self.assertCountEqual(nearby, alternates.items())
                destinations = {link.get("href") for link in tags["a"]}
                for other_lang, href in urls.items():
                    if other_lang != locale:
                        self.assertTrue({href, urlsplit(href).path} & destinations, href)
                entries = [urlsplit(href) for href in destinations if href and href.startswith("/?")]
                fragments = {entry.fragment for entry in entries
                             if entry.path == "/" and parse_qs(entry.query) == {
                                 "entry": ["custom-scale-guide"], "lang": [locale],
                             }}
                self.assertTrue({"add", EXAMPLE_SCALE_FRAGMENT} <= fragments, fragments)
                share = [link.get("href") for link in tags["a"] if "guide-listing-link" in link.get("class", "").split()]
                snapshot = SITE + "#" + EXAMPLE_SCALE_FRAGMENT
                self.assertEqual(share, [snapshot])
                self.assertIn(f'<a class="guide-listing-link" href="{snapshot}">{snapshot}</a>', page)
                players = [tag for tag in tags["div"] if tag.get("class") == "prog"]
                self.assertEqual(len(players), 1)
                self.assertTrue(players[0].get("aria-label"))
                steps = [tag for tag in tags["input"] if tag.get("name") == "step"]
                self.assertEqual([step.get("id") for step in steps], ["p1", "p2", "p3"])
                self.assertIn("checked", steps[0])
                subtitles = [tag for tag in tags["div"] if tag.get("class") == "r"]
                self.assertEqual(len(subtitles), 6)
                self.assertEqual({tag.get("lang") for tag in subtitles}, {None if locale == "en" else "en"})

    def test_marketplace_selling_tips_use_localized_copy_and_the_approved_image(self):
        image = "/brand/d-kurd-10-listing.png"
        english_caption = "A buyer can match this D Kurd 10 note map to the instrument"
        for locale, path in CUSTOM_SCALE_LOCALES.items():
            with self.subTest(locale=locale):
                page = read(path + "/index.html")
                self.assertIn(f'src="{image}"', page)
                self.assertIn('class="guide-listing-link"', page)
                self.assertEqual(english_caption in page, locale == "en")
                self.assertIn("Handpan Theory", page.split('id="guide-sell"', 1)[1])

    def test_preset_share_image_alt_is_localized_on_all_ten_guide_paths(self):
        for slug in ("d-kurd-10", "f-sharp-serenity-neotone"):
            alts = []
            for prefix in ("", "de/", "ja/", "zh-hant/", "zh-hans/"):
                head = read(prefix + f"scales/{slug}/index.html").split("</head>", 1)[0]
                match = re.search(r'<meta property="og:image:alt" content="([^"]+)">', head)
                self.assertIsNotNone(match, f"{prefix}{slug}")
                alts.append(match.group(1))
            self.assertEqual(len(set(alts)), 5, alts)

    def test_custom_scale_guides_match_the_checked_generator(self):
        subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_scale_page.py"),
                        "--custom-scale", "--check"], cwd=ROOT, check=True)

    def test_qa_seed_page_is_dev_only_noindex_and_never_published(self):
        page = read("qa-seed.html")
        self.assertRegex(page, r'<meta name="robots" content="noindex">')
        self.assertNotRegex(page, r"(?i)rel=[\"']canonical")
        self.assertNotRegex(page, r'href="[^"]*\.html"')
        self.assertIn('href="/"', page)
        with tempfile.TemporaryDirectory() as out:
            publish(out)
            self.assertFalse(os.path.exists(os.path.join(out, "qa-seed.html")))
        with tempfile.TemporaryDirectory() as out:
            publish(out, "main")
            self.assertFalse(os.path.exists(os.path.join(out, "qa-seed.html")))
        self.assertNotIn("qa-seed", read("sitemap.xml") + read("llms.txt") + read("robots.txt"))
        self.assertNotIn("qa-seed", read("index.html"))

    def test_qa_seed_is_published_only_for_a_non_production_branch(self):
        for branch in ("dev", "claude/some-lane"):
            with tempfile.TemporaryDirectory() as out:
                publish(out, branch)
                with open(os.path.join(out, "qa-seed.html"), "rb") as a, open(os.path.join(ROOT, "qa-seed.html"), "rb") as b:
                    self.assertEqual(a.read(), b.read(), branch)

    def test_qa_seed_host_guard_allows_only_the_dev_project_and_its_previews(self):
        m = re.search(r"const allowedHost = (.+?);\n", read("qa-seed.html"))
        self.assertIsNotNone(m)
        script = "const f=%s;process.stdout.write(JSON.stringify(process.argv.slice(1).map(f)))" % m.group(1)
        hosts = ["handpan-cards-dev.pages.dev", "abc123.handpan-cards-dev.pages.dev",
                 "claude-qa-harness.handpan-cards-dev.pages.dev",
                 "handpan.raywu.org", "www.handpantheory.com", "handpantheory.com",
                 "handpan-cards.pages.dev", "abc123.handpan-cards.pages.dev",
                 "evilhandpan-cards-dev.pages.dev", "handpan-cards-dev.pages.dev.evil.com", "localhost"]
        out = subprocess.run(["node", "-e", script] + hosts, capture_output=True, check=True, text=True).stdout
        import json
        self.assertEqual(dict(zip(hosts, json.loads(out))), {
            "handpan-cards-dev.pages.dev": True, "abc123.handpan-cards-dev.pages.dev": True,
            "claude-qa-harness.handpan-cards-dev.pages.dev": True,
            "handpan.raywu.org": False, "www.handpantheory.com": False, "handpantheory.com": False,
            "handpan-cards.pages.dev": False, "abc123.handpan-cards.pages.dev": False,
            "evilhandpan-cards-dev.pages.dev": False, "handpan-cards-dev.pages.dev.evil.com": False,
            "localhost": False})

def fake_site(root, optional):
    os.makedirs(os.path.join(root, "tools"))
    shutil.copy(os.path.join(ROOT, "tools", "publish.sh"), os.path.join(root, "tools", "publish.sh"))
    for f in ["index.html", "404.html", "sitemap.xml", "robots.txt", "llms.txt", "_headers", "_redirects",
              "og.png", "apple-touch-icon.png", "favicon.ico"]:
        Path(root, f).write_text(f, encoding="utf-8")
    for d in ("scales", "handpan-101", "brand"):
        os.makedirs(os.path.join(root, d))
        Path(root, d, "x.txt").write_text(d, encoding="utf-8")
    for rel in optional:
        path = os.path.join(root, rel)
        if rel.endswith("/"):
            os.makedirs(path)
            Path(path, "x.txt").write_text(rel, encoding="utf-8")
        else:
            Path(path).write_text(rel, encoding="utf-8")


def publish_fake(optional, *, sitemap=None):
    with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as out:
        fake_site(root, optional)
        if sitemap is not None:
            with open(os.path.join(root, "sitemap.xml"), "w", encoding="utf-8") as file:
                file.write(sitemap)
        out = os.path.join(out, "o")
        r = subprocess.run(["sh", os.path.join(root, "tools", "publish.sh"), out], capture_output=True)
        built = set()
        for base, _, names in os.walk(out):
            for n in names:
                built.add(os.path.relpath(os.path.join(base, n), out))
        return r.returncode, built


class OptionalPublishTest(unittest.TestCase):
    def test_publish_preflights_share_metadata_before_copying_static_assets(self):
        slugs = ("d-kurd-10", "f-sharp-serenity-neotone")
        fixture = {}
        for index, slug in enumerate(slugs, 1):
            digest = str(index) * 64
            fixture[slug] = {"asset": f"scales/og/{slug}.{digest[:16]}.png",
                             "sha256": digest, "input_sha256": "3" * 64,
                             "width": 1200, "height": 630, "alt": f"{slug} notes"}
        retained = {"asset": "scales/og/d-kurd-10." + "4" * 16 + ".png", "sha256": "4" * 64,
                    "width": 1200, "height": 630}
        for scenario in ("complete", "reordered-meta", "earlier-competing-meta", "ambiguous-meta", "missing-manifest",
                         "missing-image", "wrong-guide-image", "missing-twitter-card", "missing-localized-guide",
                         "ignored-inert-lookalikes", "template-only-meta", "title-only-meta", "body-started", "text-started"):
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as temp:
                root = Path(temp) / "source"
                root.mkdir()
                fake_site(root, [])
                for source in ("tools/gen_scale_page.py", "tools/share_image_alt.json", "src/engine/swipe.js"):
                    target = root / source
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy(Path(ROOT) / source, target)
                # Isolate the shell/metadata contract. Render validation has its own tests.
                (root / "tools/gen_share_images.cjs").write_text(
                    'const fs = require("node:fs");\n'
                    'if (process.argv[2] !== "--verify") process.exit(1);\n'
                    'const m = JSON.parse(fs.readFileSync("scales/og/manifest.json", "utf8"));\n'
                    'if (![...Object.values(m.images), ...m.retained].every(e => fs.existsSync(e.asset))) '
                    'process.exit(2);\n',
                    encoding="utf-8",
                )
                (root / "scales/og").mkdir()
                if scenario != "missing-manifest":
                    (root / "scales/og/manifest.json").write_text(
                        json.dumps({"version": 1, "images": fixture, "retained": [retained]}),
                        encoding="utf-8")
                for slug, image in fixture.items():
                    filename = image["asset"]
                    if not (scenario == "missing-image" and slug == slugs[0]):
                        (root / filename).write_bytes(slug.encode())
                    alts = json.loads((root / "tools/share_image_alt.json").read_text())
                    for locale, directory in (("en", ""), ("de", "de"), ("ja", "ja"),
                                              ("zh-Hant", "zh-hant"), ("zh-Hans", "zh-hans")):
                        guide = root / directory / "scales" / slug / "index.html"
                        guide.parent.mkdir(parents=True, exist_ok=True)
                        if directory in ("de", "ja"):
                            for companion in ("handpan-101", "scales"):
                                page = root / directory / companion / "index.html"
                                page.parent.mkdir(parents=True, exist_ok=True)
                                page.touch()
                        if scenario == "missing-localized-guide" and locale == "zh-Hant" and slug == slugs[0]:
                            continue
                        asset = fixture[slugs[1]]["asset"] if scenario == "wrong-guide-image" and slug == slugs[0] else filename
                        tags = [
                            f'<meta property="og:image" content="{SITE}{asset}">',
                            '<meta property="og:image:type" content="image/png">',
                            '<meta property="og:image:width" content="1200">',
                            '<meta property="og:image:height" content="630">',
                            f'<meta property="og:image:alt" content="{alts[locale][slug]}">',
                        ]
                        if not (scenario == "missing-twitter-card" and slug == slugs[0]):
                            tags.append('<meta name="twitter:card" content="summary_large_image">')
                        body = '<body><meta property="og:image" content="body-only.png"></body>'
                        if scenario == "reordered-meta":
                            tags[0] = f"<META CONTENT='{SITE}{asset}' PROPERTY='og:image' />"
                        if scenario == "earlier-competing-meta" and locale == "ja" and slug == slugs[0]:
                            tags.insert(0, f'<meta content="{SITE}og.png" property="og:image">')
                        if scenario == "ambiguous-meta" and locale == "en" and slug == slugs[0]:
                            tags[0] = tags[0][:-1] + ' content="ambiguous.png">'
                        head = "\n".join(tags)
                        if slug == slugs[0] and locale == "en":
                            lookalike = '<meta property="og:image" content="inert.png">'
                            if scenario == "ignored-inert-lookalikes":
                                head = (f"<title>{lookalike}</title><noscript>{lookalike}</noscript>"
                                        f"<!-- {lookalike} --><template><template>{lookalike}</template>"
                                        f"{lookalike}</template>\n{head}")
                            if scenario == "template-only-meta":
                                head = f"<template>\n{head}\n</template>"
                            if scenario == "title-only-meta":
                                head = f"<title>\n{head}\n</title>"
                            if scenario == "body-started":
                                head = f"<div>\n{head}\n</div>"
                            if scenario == "text-started":
                                head = "visible body text\n" + head
                        guide.write_text("<head>\n" + head + "\n</head>" + body, encoding="utf-8")
                (root / retained["asset"]).write_bytes(b"retained")
                output = Path(temp) / "published"
                result = subprocess.run(["sh", root / "tools/publish.sh", output], capture_output=True)
                if scenario in ("complete", "reordered-meta", "ignored-inert-lookalikes"):
                    self.assertEqual(result.returncode, 0, result.stderr.decode())
                    for image in [*fixture.values(), retained]:
                        self.assertEqual((output / image["asset"]).read_bytes(),
                                         (root / image["asset"]).read_bytes())
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(output.exists())

    def test_publish_refuses_an_incomplete_japanese_cohort_before_copying(self):
        code, built = publish_fake(["ja/", "ja/handpan-101/", "ja/scales/"])
        self.assertNotEqual(code, 0)
        self.assertEqual(built, set())

    def test_publish_refuses_missing_german_companions_or_guide_before_copying(self):
        directories = ["scales/d-kurd-10/", "de/", "de/scales/", "de/scales/d-kurd-10/", "de/handpan-101/"]
        english_guide = "scales/d-kurd-10/index.html"
        german = ["de/handpan-101/index.html", "de/scales/index.html", "de/scales/d-kurd-10/index.html"]
        code, built = publish_fake([*directories, english_guide, *german])
        self.assertEqual(code, 0)
        self.assertTrue(set(german) <= built)
        for missing in german:
            with self.subTest(missing=missing):
                code, built = publish_fake([*directories, english_guide, *(path for path in german if path != missing)])
                self.assertNotEqual(code, 0)
                self.assertEqual(built, set())

    def custom_guide_source_tree(self):
        return [
            "scales/test-scale/", "scales/test-scale/index.html",
            "de/", "de/handpan-101/", "de/handpan-101/index.html",
            "de/scales/", "de/scales/index.html",
            "de/scales/test-scale/", "de/scales/test-scale/index.html",
            "ja/", "ja/handpan-101/", "ja/handpan-101/index.html",
            "ja/scales/", "ja/scales/index.html",
            "ja/scales/test-scale/", "ja/scales/test-scale/index.html",
            "zh-hant/", "zh-hans/",
        ]

    def test_publish_copies_exactly_the_eight_custom_scale_guides(self):
        previous_tree = self.custom_guide_source_tree()
        code, previous = publish_fake(previous_tree)
        self.assertEqual(code, 0)
        directories = [path + "/" for path in CUSTOM_SCALE_DIRS]
        code, built = publish_fake([
            *previous_tree, "es/", "fr/", "it/", *directories, *sorted(CUSTOM_SCALE_PAGES),
            "fr/scales/", "es/handpan-101/", "it/private-notes.txt",
        ])
        self.assertEqual(code, 0)
        self.assertEqual(built, previous | CUSTOM_SCALE_PAGES)

    def test_publish_refuses_a_partial_custom_scale_family_before_copying(self):
        source = [
            *self.custom_guide_source_tree(), "es/", "fr/", "it/",
            *(path + "/" for path in CUSTOM_SCALE_DIRS),
        ]
        for missing in sorted(CUSTOM_SCALE_PAGES):
            with self.subTest(missing=missing):
                code, built = publish_fake([*source, *sorted(CUSTOM_SCALE_PAGES - {missing})])
                self.assertNotEqual(code, 0)
                self.assertEqual(built, set())

    def test_publish_refuses_advertised_custom_scale_guides_without_artifacts(self):
        code, built = publish_fake([], sitemap=f"<loc>{SITE}custom-scale/</loc>")
        self.assertNotEqual(code, 0)
        self.assertEqual(built, set())

    def test_publish_requires_both_widget_pages_and_copies_only_those_pages(self):
        directories = ["embed/", "embed/v1/", "embed/v1/player/", "embed/v1/preview/"]
        pages = ["embed/v1/player/index.html", "embed/v1/preview/index.html"]
        for page in pages:
            with self.subTest(only=page):
                code, built = publish_fake([*directories, page])
                self.assertNotEqual(code, 0)
                self.assertEqual(built, set())
        code, built = publish_fake([*directories, *pages, "embed/v1/catalog.json"])
        self.assertEqual(code, 0)
        self.assertEqual({entry for entry in built if entry.startswith("embed/")}, set(pages))

    def test_generated_widget_matches_sources(self):
        subprocess.run([sys.executable, os.path.join(ROOT, "tools", "gen_embed_player.py"), "--check"], cwd=ROOT, check=True)

    def test_scale_cohort_route_policy_is_exact_and_legacy_scopes_are_preserved(self):
        blocks = {block.splitlines()[0]: block.splitlines()[1:]
                  for block in read("_headers").strip().split("\n\n")}
        common = ["  ! X-Robots-Tag", "  X-Robots-Tag: noindex", "  Referrer-Policy: no-referrer"]
        for old_route, policy in {
            "/embed/v1/scale/": ["  Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; "
                                  "style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors https:"],
            "/embed/v1/scale-preview/": ["  X-Frame-Options: DENY",
                                          "  Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
                                          "img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"],
        }.items():
            for route in (old_route, old_route.replace("/v1/", "/v2/")):
                with self.subTest(route=route):
                    self.assertEqual(blocks[route], common + policy)
                    self.assertNotIn(route, read("sitemap.xml"))
        for page in (*EMBED_SCALE_PAGES, *FULL_PRACTICE_PAGES):
            self.assertEqual(read(page).count('<meta name="robots" content="noindex">'), 1)
        preview = read(EMBED_SCALE_PAGES[1])
        routes, _ = json.JSONDecoder().raw_decode(preview.partition("const EMBED_PRACTICE_ROUTES = ")[2])
        published = json.loads(read("data/embed-registry/current.v1.json"))["current"]
        self.assertEqual(set(routes), {f"{key}@{revision}" for key, revision in published.items()})
        self.assertEqual(routes[f'builtin.kurd@{published["builtin.kurd"]}'], "/scales/d-kurd-10/")
        for destination in routes.values():
            self.assertIn('class="prog"', read(destination.strip("/") + "/index.html"))
        self.assertIn("<title>Add chord cards to your website · Handpan Theory</title>", preview)
        self.assertIn('<h1 data-label="heading">Add chord cards to your website</h1>', preview)
        source_copy = preview.partition("const EMBED_PREVIEW_COPY = ")[2]
        headings, _ = json.JSONDecoder().raw_decode(source_copy)
        self.assertEqual(headings["zh-Hant"]["heading"], "將和弦卡加到網站")
        self.assertEqual(headings["zh-Hans"]["heading"], "将和弦卡添加到网站")
        self.assertEqual(headings["zh-Hant"]["copyCode"], "複製嵌入程式碼")
        self.assertEqual(headings["zh-Hans"]["copyCode"], "复制嵌入代码")
        current = json.loads(read("data/embed-registry/current.v1.json"))["current"]["builtin.kurd"]
        self.assertIn(f'/embed/v1/scale-preview/?source=registry#id=builtin.kurd&rev={current}', preview)
        self.assertIn('sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"', preview)
        self.assertIn('referrerpolicy="origin"', preview)

    def test_scale_cohort_publish_is_complete_or_writes_nothing(self):
        receipt = "embed/v1/scale-cohort.v1.json"
        old = ("embed/v1/player/index.html", "embed/v1/preview/index.html")
        inputs = (*old, *EMBED_SCALE_PAGES, receipt, "data/embed-registry/archive.v1.json",
                  "data/embed-registry/current.v1.json", "_headers", "tools/gen_embed_scale_cohort.py")
        cases = (None, "old-only", "headers-only", "one-header-only", "manifest-only", *EMBED_SCALE_PAGES,
                 receipt, "preview-drift", "archive-drift", "policy-drift")
        candidate_headers = b"\n\n".join(block for block in (Path(ROOT) / "_headers").read_bytes().split(b"\n\n")
            if not block.startswith((b"/embed/v2/scale/\n", b"/embed/v2/scale-preview/\n")))
        additive_rules = {b"/embed/v1/scale/", b"/embed/v1/scale-preview/"}
        original_headers = b"\n\n".join(
            block for block in candidate_headers.split(b"\n\n")
            if block.splitlines() and block.splitlines()[0] not in additive_rules
        ) + b"\n"
        for scenario in cases:
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as place:
                source = Path(place) / "source"
                source.mkdir()
                fake_site(source, [])
                selected = list(inputs)
                if scenario in ("old-only", "headers-only", "one-header-only"):
                    selected = [f for f in inputs if f not in (*EMBED_SCALE_PAGES, receipt)]
                elif scenario == "manifest-only":
                    selected = [f for f in inputs if f not in EMBED_SCALE_PAGES]
                elif scenario in inputs:
                    selected.remove(scenario)
                for rel in selected:
                    target = source / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy(Path(ROOT) / rel, target)
                (source / "_headers").write_bytes(candidate_headers)
                if scenario == "old-only":
                    (source / "_headers").write_bytes(original_headers)
                if scenario == "one-header-only":
                    target = source / "_headers"
                    blocks = target.read_bytes().split(b"\n\n")
                    target.write_bytes(b"\n\n".join(block for block in blocks
                                                     if not block.startswith(b"/embed/v1/scale/\n")))
                if scenario == "preview-drift":
                    target = source / EMBED_SCALE_PAGES[1]
                    target.write_bytes(target.read_bytes().replace(b'D Kurd 10', b'D Kurd 9', 1))
                if scenario == "archive-drift":
                    target = source / "data/embed-registry/archive.v1.json"
                    target.write_bytes(target.read_bytes() + b" ")
                if scenario == "policy-drift":
                    target = source / "_headers"
                    target.write_bytes(target.read_bytes().replace(b"X-Frame-Options: DENY", b"X-Frame-Options: SAMEORIGIN"))
                (source / "embed/v1/ignored.html").write_text("not on the allowlist")
                destination = Path(place) / "published"
                result = subprocess.run(["sh", source / "tools/publish.sh", destination], capture_output=True)
                if scenario in (None, "old-only"):
                    self.assertEqual(result.returncode, 0, result.stderr.decode())
                    expected = old if scenario == "old-only" else (*old, *EMBED_SCALE_PAGES)
                    assets = {name.relative_to(destination).as_posix() for name in (destination / "embed").rglob("*")
                              if name.is_file()}
                    self.assertEqual(assets, set(expected))
                    for name in expected:
                        self.assertEqual((destination / name).read_bytes(), (Path(ROOT) / name).read_bytes())
                    self.assertFalse((destination / "data").exists())
                    if scenario == "old-only":
                        self.assertEqual((destination / "_headers").read_bytes(), original_headers)
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(destination.exists())

    def test_full_practice_publisher_requires_the_complete_versioned_cohort(self):
        player, preview = FULL_PRACTICE_PAGES
        manifest = "embed/v2/scale-cohort.v2.json"
        command = [sys.executable, "tools/gen_embed_scale_cohort.py", "--schema", "2", "--check", "--adopt"]
        checked = subprocess.run(command, cwd=ROOT, capture_output=True)
        self.assertEqual(checked.returncode, 0, checked.stderr.decode())
        inputs = (player, preview, manifest, "data/embed-registry/archive.v2.json",
                  "data/embed-registry/current.v2.json", "tools/gen_embed_scale_cohort.py")
        for missing in (None, player, preview, manifest):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as place:
                source = Path(place) / "source"
                source.mkdir()
                fake_site(source, [])
                for rel in (*inputs, "_headers"):
                    if rel == missing:
                        continue
                    target = source / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy(Path(ROOT) / rel, target)
                headers = source / "_headers"
                blocks = headers.read_text().strip().split("\n\n")
                headers.write_text("\n\n".join(block for block in blocks
                    if not block.startswith(("/embed/v1/scale/\n", "/embed/v1/scale-preview/\n"))) + "\n")
                destination = Path(place) / "published"
                result = subprocess.run(["sh", source / "tools/publish.sh", destination], capture_output=True)
                if missing is None:
                    self.assertEqual(result.returncode, 0, result.stderr.decode())
                    for rel in (player, preview):
                        self.assertEqual((destination / rel).read_bytes(), (Path(ROOT) / rel).read_bytes())
                    self.assertFalse((destination / manifest).exists())
                    self.assertFalse((destination / "data").exists())
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(destination.exists())

    def test_scale_cohort_generation_requires_trusted_prior_and_preserves_legacy_bytes(self):
        legacy = ("embed/v1/catalog.json", "embed/v1/player/index.html", "embed/v1/preview/index.html")
        previous = {file: subprocess.check_output(["git", "show", "HEAD:" + file], cwd=ROOT) for file in legacy}
        cmd = [sys.executable, "tools/gen_embed_scale_cohort.py", "--check"]
        result = subprocess.run(cmd, cwd=ROOT, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"supply the trusted --prior archive", result.stderr)
        subprocess.run([*cmd, "--adopt"], cwd=ROOT, check=True)
        with tempfile.TemporaryDirectory() as temp:
            baseline = Path(temp) / "trusted.json"
            archive = json.loads(read("data/embed-registry/archive.v1.json"))
            baseline.write_text(json.dumps(archive))
            subprocess.run([*cmd, "--prior", baseline], cwd=ROOT, check=True)
            historic = json.loads(read("tests/fixtures/embed_registry_retention_v1.json"))["historic"]
            archive["records"].extend(historic)
            baseline.write_text(json.dumps(archive))
            missing = subprocess.run([*cmd, "--prior", baseline], cwd=ROOT, capture_output=True)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn(b"previously published revision missing", missing.stderr)
        for file, content in previous.items():
            self.assertEqual((Path(ROOT) / file).read_bytes(), content)

    def test_publish_copies_the_zh_fonts_and_key_paths_only_when_present(self):
        code, built = publish_fake([])
        self.assertEqual(code, 0)
        self.assertEqual({b.split(os.sep)[0] for b in built} & {"zh-hant", "zh-hans", "fonts", "indexnow-key.txt"}, set())
        code, built = publish_fake(["zh-hant/", "zh-hans/", "fonts/", "indexnow-key.txt"])
        self.assertEqual(code, 0)
        for rel in ("zh-hant/x.txt", "zh-hans/x.txt", "fonts/x.txt", "indexnow-key.txt"):
            self.assertIn(rel.replace("/", os.sep), built)

    def test_publish_copies_each_optional_path_independently(self):
        for opt in ("zh-hant/", "zh-hans/", "fonts/", "indexnow-key.txt"):
            code, built = publish_fake([opt])
            self.assertEqual(code, 0, opt)
            extra = {b for b in built if b.split(os.sep)[0] in ("zh-hant", "zh-hans", "fonts", "indexnow-key.txt")}
            self.assertEqual(len(extra), 1, opt)
            self.assertTrue(next(iter(extra)).startswith(opt.rstrip("/")), opt)


WIDGET_FONT_CORS = "/fonts/*\n  Access-Control-Allow-Origin: *\n"


EMBED_SCALE_PAGES = ("embed/v1/scale/index.html", "embed/v1/scale-preview/index.html")
FULL_PRACTICE_PAGES = ("embed/v2/scale/index.html", "embed/v2/scale-preview/index.html")


def headers_with_host_rules_only():
    blocks = read("_headers").replace(WIDGET_FONT_CORS, "", 1).split("\n\n")
    embed_routes = {"/" + page.removesuffix("index.html") for page in (*EMBED_SCALE_PAGES, *FULL_PRACTICE_PAGES)}
    return "\n\n".join(block for block in blocks if all(block.strip().splitlines()[:1] != [route] for route in embed_routes))


def redirect_sources():
    return [l.split()[0] for l in read("_redirects").splitlines() if l.strip() and not l.startswith("#")]


class ZhPathsUnrulesTest(unittest.TestCase):
    PATHS = ["/zh-hant/", "/zh-hant/scales/d-kurd-10/", "/zh-hans/scales/", "/fonts/fonts.css",
             "/fonts/x.woff", "/indexnow-key.txt"]

    def test_no_redirect_rule_matches_zh_fonts_or_the_key_file(self):
        for src in redirect_sources():
            rx = re.compile("^" + re.escape(src).replace(r"\*", ".*").rstrip("/") + "/?$")
            for p in self.PATHS:
                self.assertIsNone(rx.match(p), "%s matches %s" % (src, p))

    def test_no_headers_rule_matches_zh_fonts_or_the_key_file_on_any_host(self):
        for line in headers_with_host_rules_only().splitlines():
            if line.strip() and not line[0].isspace():
                self.assertTrue(line.startswith("https://"), "path rule would hit " + line)
                path = "/" + line[len("https://"):].split("/", 1)[1]
                self.assertEqual(path, "/*", line)


class HandpantheoryHostSetTest(unittest.TestCase):
    def test_the_old_host_string_survives_only_in_cname_and_the_move_switch(self):
        out = subprocess.run(["git", "grep", "-l", "handpan.raywu.org", "--", ".", ":!docs", ":!tests"],
                             cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        self.assertEqual(sorted(out), ["CNAME", "index.html"])
        old = [l.strip() for l in read("index.html").splitlines() if "handpan." + "raywu.org" in l]
        self.assertEqual(old, ['const MOVE_FROM = "handpan.raywu.org";'])

    def test_canonical_and_og_url_name_the_new_host(self):
        html = read("index.html")
        self.assertIn('<link rel="canonical" href="https://handpantheory.com/">', html)
        self.assertIn('<meta property="og:url" content="https://handpantheory.com/">', html)
        self.assertIn('const MOVE_FROM = "handpan.raywu.org";', html)
        self.assertIn('const MOVE_TARGET = "https://handpantheory.com";', html)


INDEXNOW = os.path.join(ROOT, "tools", "indexnow.py")


DEAD_PROXY = "http://127.0.0.1:9"


def hermetic_env():
    env = {k: v for k, v in os.environ.items() if k.lower() not in ("https_proxy", "http_proxy", "all_proxy", "no_proxy")}
    env.update({"https_proxy": DEAD_PROXY, "HTTPS_PROXY": DEAD_PROXY, "http_proxy": DEAD_PROXY,
                "HTTP_PROXY": DEAD_PROXY, "no_proxy": "", "NO_PROXY": ""})
    return env


def run_indexnow(*args, cwd=None):
    return subprocess.run(["python3", INDEXNOW] + list(args), cwd=cwd or ROOT, capture_output=True, text=True,
                          env=hermetic_env())


class IndexNowTest(unittest.TestCase):
    def test_dry_run_is_the_default_and_prints_valid_json_with_the_sitemap_locs(self):
        import json
        r = run_indexnow()
        self.assertEqual(r.returncode, 0, r.stderr)
        payload = json.loads(r.stdout)
        locs = [e.text.strip() for e in sitemap_tree().iter(NS + "loc")]
        self.assertEqual(payload["host"], "handpantheory.com")
        self.assertEqual(payload["keyLocation"], SITE + "indexnow-key.txt")
        self.assertEqual(payload["urlList"], locs)
        self.assertTrue(payload["key"])

    def test_dry_run_reads_the_key_from_the_key_file_when_present(self):
        import json
        with tempfile.TemporaryDirectory() as d:
            key = os.path.join(d, "k.txt")
            with open(key, "w") as f:
                f.write("abc123def456\n")
            r = run_indexnow("--key-file", key)
            self.assertEqual(json.loads(r.stdout)["key"], "abc123def456")

    def test_send_without_a_key_file_exits_non_zero_and_sends_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            r = run_indexnow("--send", "--key-file", os.path.join(d, "absent.txt"))
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(r.stdout, "")

    def test_send_refuses_a_non_handpantheory_host(self):
        for host in ("handpan.raywu.org", "handpantheory.com.evil.com", "evilhandpantheory.com",
                     "handpan-cards-dev.pages.dev", "localhost"):
            with tempfile.TemporaryDirectory() as d:
                key = os.path.join(d, "k.txt")
                with open(key, "w") as f:
                    f.write("abc123def456")
                r = run_indexnow("--send", "--host", host, "--key-file", key)
                self.assertNotEqual(r.returncode, 0, host)
                self.assertIn("handpantheory.com", r.stderr, host)

    def test_dry_run_also_refuses_a_foreign_host(self):
        r = run_indexnow("--host", "example.com")
        self.assertNotEqual(r.returncode, 0)

    def test_the_indexnow_tests_run_with_a_dead_proxy_and_the_send_has_a_timeout(self):
        env = hermetic_env()
        for k in ("https_proxy", "HTTPS_PROXY", "http_proxy"):
            self.assertEqual(env[k], DEAD_PROXY)
        self.assertEqual(env["no_proxy"], "")
        self.assertIn("timeout=", read("tools/indexnow.py"))

    def test_the_tool_names_only_the_indexnow_endpoint_as_a_network_target(self):
        src = read("tools/indexnow.py")
        self.assertEqual(sorted(set(re.findall(r"https?://[A-Za-z0-9.\-]+", src))),
                         ["http://www.sitemaps.org", "https://api.indexnow.org"])


if __name__ == "__main__":
    unittest.main()
