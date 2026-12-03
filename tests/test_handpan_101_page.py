import glob
import json
import os
import re
import unittest

from tests.test_scale_pages import Page, read, ratio, ROOT, SITE, SHARED_ROOT, SHARED_RULES

PATH = "handpan-101/index.html"
URL = SITE + "handpan-101/"
HANT_PATH = "zh-hant/handpan-101/index.html"
HANT_URL = SITE + "zh-hant/handpan-101/"
HANS_PATH = "zh-hans/handpan-101/index.html"
HANS_URL = SITE + "zh-hans/handpan-101/"
JA_PATH = "ja/handpan-101/index.html"
JA_URL = SITE + "ja/handpan-101/"
DE_PATH = "de/handpan-101/index.html"
DE_URL = SITE + "de/handpan-101/"
TITLE = "Handpan 101: A Beginner's Guide to Parts, Scales and First Practice"
ALLOWED_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com", "handpantheory.com", "www.youtube.com",
                 "en.wikipedia.org", "www.sarazhandpans.com", "schema.org", "handpaner.com",
                 "www.dingandtones.com", "svenkirchhofer.de", "handpanhelpers.klangzeug.de"}
NAME_DENYLIST = ["Amy", "Naylor", "Levinson", "Rohner", "Schärer", "Scharer", "Felix", "Sabina"]
SERVED = ["index.html", PATH, HANT_PATH, HANS_PATH, "sitemap.xml"] + sorted(
    os.path.relpath(f, ROOT) for f in glob.glob(os.path.join(ROOT, "scales", "*", "index.html"))
    + glob.glob(os.path.join(ROOT, "data", "i18n", "*.json")))


def page():
    return Page(read(PATH))


def article_sections(html):
    return [Page(section) for section in re.findall(r"<section>(.*?)</section>", html, re.S)]


def section_structure(sections):
    return [[tag for tag, _ in section.tags] for section in sections]


def external_links(html):
    return [(a["href"], a.get("target"), a.get("rel")) for tag, a in Page(html).tags
            if tag == "a" and a.get("href", "").startswith("https://")]


class Handpan101PageTest(unittest.TestCase):
    def test_no_served_file_links_the_google_doc(self):
        for name in SERVED:
            with self.subTest(file=name):
                text = read(name)
                self.assertNotIn("docs.google.com", text)
                self.assertNotIn("1C1BIyjE", text)

    def test_head_title_description_canonical_og(self):
        p = page()
        html = read(PATH)
        self.assertEqual(re.findall(r"<title>(.*?)</title>", html), [TITLE])
        desc = p.meta("description")
        self.assertTrue(desc)
        self.assertEqual(p.canonical(), URL)
        self.assertIn("<loc>%s</loc>" % URL, read("sitemap.xml"))
        self.assertEqual(p.meta("og:url", "property"), URL)
        self.assertEqual(p.meta("og:title", "property"), TITLE)
        self.assertEqual(p.meta("og:description", "property"), desc)
        self.assertEqual(p.meta("og:site_name", "property"), "Handpan Theory")
        self.assertEqual(p.meta("og:image", "property"), SITE + "og.png")
        self.assertEqual(p.meta("og:type", "property"), "article")

    def test_theme_colours_are_the_paper_ground_and_violet_action(self):
        html = read(PATH)
        self.assertIn(SHARED_ROOT, html)
        self.assertNotIn("prefers-color-scheme", html)
        self.assertNotIn("#433b2c", html)
        self.assertNotIn("#fbfaf8", html)
        self.assertNotIn("#1a1815", html)
        self.assertEqual(page().meta("theme-color"), "#f6f4ed")

    def test_the_shared_h1_h2_body_and_link_rules(self):
        html = read(PATH)
        for rule in SHARED_RULES:
            with self.subTest(rule=rule):
                self.assertIn(rule, html)

    def test_the_h2_is_drawn_in_the_root_colour_by_the_last_matching_rule(self):
        html = read(PATH)
        style = re.search(r"<style>(.*?)</style>", html, re.S).group(1)
        rules = re.findall(r"(?:^|\})\s*h2\s*\{([^}]*)\}", style)
        self.assertTrue(rules)
        colours = [c for r in rules for c in re.findall(r"(?:^|;)\s*color:([^;]+)", r)]
        self.assertEqual(colours[-1].strip(), "var(--r)")
        self.assertIn("--r:#242424", style)

    def test_the_open_button_is_white_on_the_violet_action(self):
        html = read(PATH)
        self.assertRegex(html, r"\.open\{[^}]*background:var\(--act\);color:#fff")
        self.assertRegex(html, r"a\.open\{color:#fff;")
        self.assertGreaterEqual(ratio("#ffffff", "#6756b5"), 4.5)

    def test_chord_progressions_video_ends_videos_to_start_with(self):
        html = read(PATH)
        videos = re.search(r"<h2>Videos to start with</h2>\s*<ul>(.*?)</ul>", html, re.S).group(1)
        items = re.findall(r'<li><a href="([^"]+)">([^<]*)</a></li>', videos)
        self.assertEqual(items[-1], ("https://www.youtube.com/watch?v=-BD13QhFJ-M", "Chord progressions video"))
        self.assertEqual(len(items), 4)
        self.assertNotIn("-BD13QhFJ-M", re.search(r"<h2>Resources</h2>(.*?)</section>", html, re.S).group(1))

    def test_every_primary_and_text_colour_passes_contrast_on_the_paper(self):
        for colour in ("#242424", "#5e5850", "#6756b5"):
            with self.subTest(colour=colour):
                self.assertGreaterEqual(ratio(colour, "#f6f4ed"), 4.5)

    def test_structure_h1_then_h2_one_main_lang_en(self):
        html = read(PATH)
        self.assertTrue(html.startswith("<!doctype html>"))
        self.assertIn('<html lang="en">', html)
        self.assertEqual(html.count("<main>"), 1)
        self.assertEqual(re.findall(r"<h1>(.*?)</h1>", html, re.S), ["Handpan 101"])
        self.assertIsNone(re.search(r"<h[3-6]", html))
        self.assertLess(html.index("<h1>"), html.index("<h2>"))
        self.assertNotIn('class="q"', html)
        self.assertNotIn("Questions for you", html)

    def test_no_script_but_the_article_json_ld(self):
        html = read(PATH)
        scripts = re.findall(r"<script\b([^>]*)>", html)
        self.assertEqual(scripts, [' type="application/ld+json"'])
        for needle in ("googletagmanager", "gtag", "g-qtywb2hssv", "google-analytics"):
            self.assertNotIn(needle, html.lower())

    def test_article_json_ld_matches_the_page_and_has_no_faq(self):
        html = read(PATH)
        data = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S).group(1))
        self.assertEqual(data["@type"], "Article")
        self.assertEqual(data["headline"], TITLE)
        self.assertEqual(data["mainEntityOfPage"], URL)
        self.assertEqual(data["publisher"]["name"], "Handpan Theory")
        self.assertEqual(data["author"]["name"], "Handpan Theory")
        self.assertEqual(data["publisher"]["url"], SITE)
        self.assertRegex(data["dateModified"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertIn('<time datetime="%s">' % data["dateModified"], html)
        self.assertNotIn("FAQPage", html)
        self.assertNotIn("@raywu.org", json.dumps(data))

    def test_visible_sources_publisher_and_last_updated(self):
        html = read(PATH)
        self.assertIn("<h2>Sources</h2>", html)
        sources = re.search(r"<h2>Sources</h2>(.*?)</section>", html, re.S).group(1)
        self.assertGreaterEqual(len(re.findall(r'<a href="https://', sources)), 2)
        text = " ".join(page().text)
        self.assertRegex(text, r"Last updated\s+\d{4}-\d{2}-\d{2}")
        self.assertIn("Handpan Theory", text)

    def test_materials_h2_names_the_five_materials(self):
        m = re.search(r"<h2>Materials</h2>(.*?)</section>", read(PATH), re.S)
        self.assertTrue(m)
        for word in ("Raw", "Coated", "Nitrided", "Stainless", "Ember"):
            self.assertIn(word, m.group(1))

    def test_scale_links_resolve_to_existing_pages(self):
        hrefs = [a["href"] for t, a in page().tags if t == "a" and a.get("href", "").startswith("/scales/")]
        self.assertIn("/scales/d-kurd-9/", hrefs)
        self.assertEqual(hrefs.count("/scales/"), 1)
        for href in hrefs:
            with self.subTest(href=href):
                self.assertRegex(href, r"^/scales/(?:[a-z0-9-]+/)?$")
                self.assertTrue(os.path.isfile(os.path.join(ROOT, href.strip("/"), "index.html")))

    def test_good_first_scales_link_their_pages(self):
        m = re.search(r"<h2>Good first scales</h2>.*?<ul>(.*?)</ul>", read(PATH), re.S)
        self.assertTrue(m)
        items = re.findall(r"<li>(.*?)</li>", m.group(1), re.S)
        self.assertEqual([re.sub(r"<[^>]+>", "", i) for i in items], [
            "D Amara (Celtic)", "D Kurd", "F Low Pygmy", "E Equinox", "F Magic Voyage"])
        hrefs = [re.findall(r'<a href="([^"]*)">', i) for i in items]
        self.assertEqual(hrefs, [["/scales/d-amara-9/"], ["/scales/d-kurd-9/"], ["/scales/f-low-pygmy-9/"],
                                 ["/scales/e-equinox-9/"], ["/scales/f-magic-voyage-8/"]])
        self.assertIn('<a href="/scales/d-amara-9/">D Amara</a> (Celtic)', items[0])

    def test_exactly_four_youtube_links_and_no_person_names(self):
        links = [a["href"] for t, a in page().tags if t == "a" and "youtube.com" in a.get("href", "")]
        self.assertEqual(len(links), 4)
        for name in NAME_DENYLIST:
            self.assertNotIn(name, read(PATH))

    def test_h101r_the_resources_section_links_the_five_outside_resources(self):
        html = read(PATH)
        m = re.search(r"<h2>Resources</h2>\s*<ul>(.*?)</ul>", html, re.S)
        self.assertIsNotNone(m)
        hrefs = re.findall(r'<a class="res" href="([^"]+)" target="_blank" rel="noopener">', m.group(1))
        self.assertEqual(hrefs, ["https://handpaner.com/", "https://www.dingandtones.com/",
                                 "https://svenkirchhofer.de/handpan-training-cards/",
                                 "https://handpanhelpers.klangzeug.de/"])
        self.assertNotRegex(re.sub(r"<[^>]+>", " ", m.group(1)), r"(?i)\bdecks?\b")

    def test_h101r_each_resource_link_carries_the_44px_min_height_and_min_width_rule(self):
        self.assertRegex(read(PATH), r"a\.res\{[^}]*min-height:44px[^}]*min-width:44px|a\.res\{[^}]*min-width:44px[^}]*min-height:44px")

    def test_only_allowed_hosts_back_link_and_ctas(self):
        html = read(PATH)
        self.assertLessEqual(set(re.findall(r"https?://([^/\"'\s)]+)", html)), ALLOWED_HOSTS)
        hrefs = [a.get("href") for t, a in page().tags if t == "a"]
        self.assertIn("/", hrefs)
        self.assertIn("/#add", hrefs)
        self.assertIn("ADD YOUR OWN SCALE", " ".join(page().text))
        self.assertIn(".ctas{", html)

    def test_visible_text_says_scale_never_deck(self):
        self.assertIsNone(re.search(r"deck", page().visible(), re.I))

    def test_kurd_page_links_handpan_101_in_the_same_tab(self):
        self.assertRegex(read("scales/d-kurd-10/index.html"), r'<a href="/handpan-101/">Handpan 101[^<]*</a>')


class TraditionalChineseHandpan101Test(unittest.TestCase):
    def test_hant_101_preserves_sections_and_external_link_behavior(self):
        en, hant = read(PATH), read(HANT_PATH)

        english_sections, hant_sections = article_sections(en), article_sections(hant)
        self.assertEqual(len(english_sections), 13)
        self.assertEqual(section_structure(hant_sections), section_structure(english_sections))
        for section in hant_sections:
            self.assertRegex(section.norm(), r"[\u4e00-\u9fff]")

        self.assertEqual(external_links(hant), external_links(en))
        for fact in ("20 至 22", "17 英吋", "A = 440 Hz", "432 Hz", "D / A Bb C D E F G A",
                     "D / A C D E F G A C", "R L R R、L R L L", "3:2", "2026-10-28"):
            self.assertIn(fact, hant)

    def test_hant_101_handoff_and_no_js_locale_switch(self):
        en, hant = page(), Page(read(HANT_PATH))
        self.assertEqual([t for t, _ in hant.scripts], ["application/ld+json"])
        expected_switches = (
            (en, "/zh-hant/handpan-101/", "zh-Hant"),
            (hant, "/handpan-101/", "en"),
        )
        for article, href, locale in expected_switches:
            self.assertIn((href, locale, locale),
                          [(a.get("href"), a.get("hreflang"), a.get("lang"))
                           for t, a in article.tags if t == "a"])
        self.assertEqual([a.get("href") for t, a in hant.tags
                          if t == "a" and a.get("class") in {"brand", "open", "open ghost"}],
                         ["/?lang=zh-Hant", "/?lang=zh-Hant", "/?lang=zh-Hant#add"])
        local_paths = [href for href in en.hrefs() if href.startswith("/scales/")]
        expected_paths = ["/zh-hant" + href for href in local_paths]
        self.assertEqual([href for href in hant.hrefs() if href.startswith("/zh-hant/scales/")],
                         expected_paths)
        self.assertIn(("/zh-hant/scales/neotone/", None),
                      [(a.get("href"), a.get("hreflang")) for t, a in hant.tags if t == "a"])
        self.assertIn("Neotone 手碟和弦表", hant.norm())

    def test_hant_101_canonical_alternates_and_discovery_are_consistent(self):
        alternates = {"en": URL, "zh-Hant": HANT_URL, "zh-Hans": HANS_URL, "ja": JA_URL, "x-default": URL}
        english = page()
        hant = Page(read(HANT_PATH))
        hans = Page(read(HANS_PATH))
        variants = [(english, "en", URL), (hant, "zh-Hant", HANT_URL),
                    (hans, "zh-Hans", HANS_URL), (Page(read(JA_PATH)), "ja", JA_URL)]
        if os.path.isfile(os.path.join(ROOT, DE_PATH)):
            variants.append((Page(read(DE_PATH)), "de", DE_URL))
            alternates["de"] = DE_URL
        for article, locale, canonical in variants:
            self.assertEqual([a.get("lang") for t, a in article.tags if t == "html"], [locale])
            self.assertEqual(article.canonical(), canonical)
            self.assertEqual(article.meta("og:url", "property"), canonical)
            self.assertCountEqual([(a["hreflang"], a["href"]) for t, a in article.tags
                                   if t == "link" and a.get("rel") == "alternate"], alternates.items())
            schema, = [json.loads(script) for t, script in article.scripts if t == "application/ld+json"]
            self.assertEqual(schema["mainEntityOfPage"], canonical)
            self.assertEqual(schema["inLanguage"], locale)
            self.assertEqual(schema["headline"], article.meta("og:title", "property"))
            self.assertEqual(schema["description"], article.meta("description"))
        self.assertRegex(hant.meta("description"), r"[\u4e00-\u9fff]")
        self.assertEqual(hant.meta("og:locale", "property"), "zh_TW")
        self.assertIn("/fonts/fonts.css", [a.get("href") for t, a in hant.tags if t == "link"])
        self.assertEqual(read("sitemap.xml").count("<loc>" + HANT_URL + "</loc>"), 1)
        self.assertEqual(read("llms.txt").count("(" + HANT_URL + ")"), 1)


class SimplifiedChineseHandpan101Test(unittest.TestCase):
    def test_hans_101_preserves_sections_and_external_links(self):
        en, hans = read(PATH), read(HANS_PATH)

        hans_sections = article_sections(hans)
        self.assertEqual(section_structure(hans_sections), section_structure(article_sections(en)))
        for section in hans_sections:
            self.assertRegex(section.norm(), r"[\u4e00-\u9fff]")
        self.assertEqual(external_links(hans), external_links(en))
        for fact in ("20 至 22", "17 英寸", "PANArt 于 2000 年", "于 2007 年", "A = 440 Hz",
                     "432 Hz", "D / A Bb C D E F G A", "D / A C D E F G A C",
                     "60、80、100", "R L R R、L R L L", "3:2", "2026-10-28"):
            self.assertIn(fact, hans)
        for name in ("Handpan, Wikipedia", "Hang (instrument), Wikipedia", "Kurd scale, Saraz Handpans"):
            self.assertIn(name + "</a>（英文）", hans)

    def test_hans_101_reciprocal_no_js_switches_and_app_handoff(self):
        locales = {
            "en": (PATH, "/handpan-101/", "English"),
            "zh-Hant": (HANT_PATH, "/zh-hant/handpan-101/", "繁體中文"),
            "zh-Hans": (HANS_PATH, "/zh-hans/handpan-101/", "简体中文"),
            "ja": (JA_PATH, "/ja/handpan-101/", "日本語"),
        }
        if os.path.isfile(os.path.join(ROOT, DE_PATH)):
            locales["de"] = (DE_PATH, "/de/handpan-101/", "Deutsch")
            german = read(DE_PATH)
            english = read(PATH)
            self.assertEqual(section_structure(article_sections(re.sub(r'<span lang="en">([^<]*)</span>', r'\1', german))),
                             section_structure(article_sections(english)))
            self.assertEqual(external_links(german), external_links(english))
            rendered = Page(german)
            self.assertEqual([t for t, _ in rendered.scripts], ["application/ld+json"])
            self.assertEqual([a.get("href") for t, a in rendered.tags
                              if t == "a" and a.get("class") in {"brand", "open", "open ghost"}],
                             ["/?lang=de", "/?lang=de", "/?lang=de#add"])
            self.assertEqual([href for href in rendered.hrefs() if href.startswith("/de/scales/")],
                             ["/de" + href for href in page().hrefs() if href.startswith("/scales/")])
        for locale, (source, _, _) in locales.items():
            html = read(source)
            header = re.search(r"<header>(.*?)</header>", html, re.S).group(1)
            switches = re.findall(r'<a href="([^"]+)" hreflang="([^"]+)" lang="([^"]+)">([^<]+)</a>',
                                  header)
            self.assertCountEqual(switches, [
                (target, lang, lang, label) for lang, (_, target, label) in locales.items() if lang != locale
            ])

        hans = Page(read(HANS_PATH))
        self.assertEqual([t for t, _ in hans.scripts], ["application/ld+json"])
        self.assertEqual([a.get("href") for t, a in hans.tags
                          if t == "a" and a.get("class") in {"brand", "open", "open ghost"}],
                         ["/?lang=zh-Hans", "/?lang=zh-Hans", "/?lang=zh-Hans#add"])
        local_paths = [href for href in page().hrefs() if href.startswith("/scales/")]
        self.assertEqual([href for href in hans.hrefs() if href.startswith("/zh-hans/scales/")],
                         ["/zh-hans" + href for href in local_paths])
        self.assertIn(("/zh-hans/scales/neotone/", None),
                      [(a.get("href"), a.get("hreflang")) for t, a in hans.tags if t == "a"])
        self.assertIn("Neotone 手碟和弦图表", hans.norm())
        self.assertRegex(hans.meta("description"), r"[\u4e00-\u9fff]")
        self.assertEqual(hans.meta("og:locale", "property"), "zh_CN")
        self.assertIn("/fonts/fonts.css", [a.get("href") for t, a in hans.tags if t == "link"])


class JapaneseHandpan101Test(unittest.TestCase):
    def test_japanese_article_preserves_sections_citations_and_app_actions(self):
        japanese = read(JA_PATH)
        english = read(PATH)
        sections = article_sections(japanese)
        self.assertEqual(section_structure(sections), section_structure(article_sections(english)))
        for section in sections:
            self.assertRegex(section.norm(), r"[぀-ヿ]")
        self.assertEqual(external_links(japanese), external_links(english))
        rendered = Page(japanese)
        self.assertEqual([t for t, _ in rendered.scripts], ["application/ld+json"])
        self.assertEqual([a.get("href") for t, a in rendered.tags
                          if t == "a" and a.get("class") in {"brand", "open", "open ghost"}],
                         ["/?lang=ja", "/?lang=ja", "/?lang=ja#add"])
        self.assertEqual([href for href in rendered.hrefs() if href.startswith("/ja/scales/")],
                         ["/ja" + href for href in page().hrefs() if href.startswith("/scales/")])


if __name__ == "__main__":
    unittest.main()
