import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from test_scale_pages import Page, ROOT, SITE, cards, strings  # noqa: E402
import gen_scale_page as gen  # noqa: E402

SCRIPTS = {"zh-Hant": "zh-hant", "zh-Hans": "zh-hans"}
SAMPLE = {
    "zh-Hant": {
        "title": "D Kurd 10 手碟和弦表", "description": "D Kurd 10 手碟的和弦表。", "updated": "2026-11-12",
        "lead_html": "從下面三張卡開始。", "alias_html": "也稱為庫德小調。",
        "history_html": ["這是範例歷史段落。"], "who_html": "範例製作者。",
        "progression_tail_html": "，只用上層。"},
    "zh-Hans": {
        "title": "D Kurd 10 手碟和弦表", "description": "D Kurd 10 手碟的和弦表。", "updated": "2026-11-13",
        "lead_html": "从下面三张卡开始。", "alias_html": "也称为库德小调。",
        "history_html": ["这是示例历史段落。"], "who_html": "示例制作者。",
        "progression_tail_html": "，只用上层。"},
}
SLUG = "d-kurd-10"
OTHER = "d-kurd-9"
EXACT = "e-romanian-hijaz-21"
BOTH = {"zh-Hant": {SLUG}, "zh-Hans": {SLUG}}
NONE = {"zh-Hant": set(), "zh-Hans": set()}
_CACHE = {}


def world():
    if not _CACHE:
        rows = gen.load_rows()
        _CACHE["rows"] = rows
        _CACHE["by"] = {r["slug"]: r for r in rows}
        _CACHE["data"] = gen.engine(rows)
    return _CACHE


def page(slug=SLUG, script="en", avail=BOTH, copy=None):
    w = world()
    row = w["by"][slug]
    if slug == EXACT:
        c = copy or gen.load_copy(row, script)
    elif script == "en":
        c = copy or (dict(gen.SAMPLE_COPY, who_html=None) if not row["popularized"] else dict(gen.SAMPLE_COPY))
    else:
        c = copy or dict(SAMPLE[script])
        if not row["popularized"]:
            c["who_html"] = None
    return gen.render(row, w["data"]["rows"][slug], w["by"], c, w["data"]["alt"].get(slug), script=script, avail=avail)


def hub(script="en", avail=BOTH):
    return gen.hub_page(world()["rows"], script=script, avail=avail)


def localized_app_href(href, script):
    if href.startswith("/?lang=en#"):
        return href.replace("lang=en", f"lang={script}", 1)
    return f"/?lang={script}{href[1:]}"


def alternates(html):
    return {a["hreflang"]: a["href"] for t, a in Page(html).tags if t == "link" and a.get("rel") == "alternate"}


def svgs(html):
    return re.findall(r"<svg.*?</svg>", html, re.S)


class ZhPageTest(unittest.TestCase):
    def test_head_markers_per_script(self):
        for script, d in SCRIPTS.items():
            with self.subTest(script=script):
                h = page(script=script)
                p = Page(h)
                self.assertIn('<html lang="%s">' % script, h)
                self.assertEqual(p.meta("content-language", "http-equiv"), script)
                self.assertEqual(p.meta("applicable-device"), "pc,mobile")
                url = SITE + "%s/scales/%s/" % (d, SLUG)
                self.assertEqual(p.canonical(), url)
                self.assertEqual(p.meta("og:url", "property"), url)

    def test_english_page_keeps_lang_en_and_no_zh_meta(self):
        h = page()
        self.assertIn('<html lang="en">', h)
        self.assertNotIn("content-language", h)
        self.assertNotIn("applicable-device", h)

    def test_hreflang_cluster_is_reciprocal_on_every_member(self):
        want = {"en": SITE + "scales/%s/" % SLUG, "zh-Hant": SITE + "zh-hant/scales/%s/" % SLUG,
                "zh-Hans": SITE + "zh-hans/scales/%s/" % SLUG, "x-default": SITE + "scales/%s/" % SLUG}
        for script in ("en", "zh-Hant", "zh-Hans"):
            with self.subTest(script=script):
                self.assertEqual(alternates(page(script=script)), want)

    def test_hub_cluster_is_reciprocal_on_every_member(self):
        want = {"en": SITE + "scales/", "zh-Hant": SITE + "zh-hant/scales/", "zh-Hans": SITE + "zh-hans/scales/",
                "x-default": SITE + "scales/"}
        for script in ("en", "zh-Hant", "zh-Hans"):
            with self.subTest(script=script):
                self.assertEqual(alternates(hub(script)), want)

    def test_missing_copy_means_no_alternate(self):
        only_hant = {"zh-Hant": {SLUG}, "zh-Hans": set()}
        for script in ("en", "zh-Hant"):
            with self.subTest(script=script):
                got = alternates(page(script=script, avail=only_hant))
                self.assertEqual(sorted(got), ["en", "x-default", "zh-Hant"])
        self.assertEqual(alternates(page(avail=NONE)), {})
        self.assertNotIn("hreflang", page(avail=NONE))
        self.assertNotIn("hreflang", hub(avail=NONE))
        self.assertEqual(sorted(alternates(page(OTHER, avail=only_hant))), [])

    def test_no_pages_dev_in_any_identity_url(self):
        for script in ("en", "zh-Hant", "zh-Hans"):
            for h in (page(script=script), hub(script)):
                self.assertNotIn("pages.dev", h)

    def test_zh_pages_load_no_third_party_font_host(self):
        for script in SCRIPTS:
            for h in (page(script=script), hub(script)):
                with self.subTest(script=script):
                    self.assertNotIn("fonts.googleapis", h)
                    self.assertNotIn("fonts.gstatic", h)
                    self.assertIn('<link rel="stylesheet" href="/fonts/fonts.css">', h)

    def test_english_pages_keep_google_fonts(self):
        for h in (page(), hub()):
            self.assertIn("fonts.googleapis.com", h)
            self.assertNotIn("/fonts/fonts.css", h)

    def test_cjk_fallback_stack_per_script(self):
        self.assertIn('"PingFang TC","Microsoft JhengHei","Noto Sans TC"', page(script="zh-Hant"))
        self.assertIn('"PingFang SC","Microsoft YaHei","Noto Sans SC"', page(script="zh-Hans"))
        self.assertNotIn("PingFang SC", page(script="zh-Hant"))

    def test_json_ld_is_one_graph_and_every_string_is_visible(self):
        for script in SCRIPTS:
            with self.subTest(script=script):
                h = page(script=script)
                p = Page(h)
                self.assertEqual(len(p.scripts), 2)
                graph = json.loads(p.scripts[0][1])
                self.assertEqual(graph["@type"], "WebPage")
                self.assertNotIn("inLanguage", graph)
                self.assertNotIn("description", graph)
                visible = p.norm()
                home = gen.load_zh()[script]["home"]
                for s in strings(graph):
                    if s == home:
                        continue
                    self.assertIn(re.sub(r"\s+", " ", s), visible)
                self.assertEqual(graph["name"], SAMPLE[script]["title"])
                self.assertEqual(graph["url"], Page(h).canonical())

    def test_date_is_the_copy_updated_everywhere(self):
        for script in SCRIPTS:
            with self.subTest(script=script):
                h = page(script=script)
                want = SAMPLE[script]["updated"]
                graph = json.loads(Page(h).scripts[0][1])
                self.assertEqual(graph["dateModified"], want)
                self.assertIn('<time datetime="%s">%s</time>' % (want, want), h)

    def test_chord_card_svgs_and_step_order_are_the_english_baseline(self):
        scripts = gen.discover(world()["rows"])
        standard = set(world()["by"])
        self.assertEqual(len(scripts["zh-Hant"] & standard), 17)
        for slug in sorted(scripts["zh-Hant"] & standard):
            english = page(slug)
            english_svgs = svgs(english)
            names = [name for name, _, _ in cards(english)]
            self.assertEqual(len(english_svgs), 3)
            for script in SCRIPTS:
                with self.subTest(slug=slug, script=script):
                    translated = page(slug, script)
                    self.assertEqual(svgs(translated), english_svgs)
                    self.assertEqual([name for name, _, _ in cards(translated)], names)
                    radios = [attrs for tag, attrs in Page(translated).tags
                              if tag == "input" and attrs.get("name") == "step"]
                    self.assertEqual([attrs["id"] for attrs in radios], ["p1", "p2", "p3"])
                    self.assertEqual(["checked" in attrs for attrs in radios], [True, False, False])
                    for attrs, name in zip(radios, names, strict=True):
                        self.assertIn(name, attrs["aria-label"])

    def test_no_deck_in_visible_text_and_brand_untranslated(self):
        for script in SCRIPTS:
            for h in (page(script=script), hub(script)):
                with self.subTest(script=script):
                    p = Page(h)
                    self.assertNotRegex(p.visible().lower(), r"\bdecks?\b")
                    self.assertIn("Handpan Theory", p.norm())
                    self.assertNotIn("手碟理論", h)

    def test_steel_tongue_drum_line_on_page_and_hub(self):
        z = gen.load_zh()
        for script in SCRIPTS:
            self.assertIn(z[script]["not_steel"], Page(page(script=script)).norm())
            self.assertIn(z[script]["not_steel"], Page(hub(script)).norm())

    def test_same_scripts_and_swipe_interactions_as_english_within_size_budget(self):
        english = Page(page()).scripts
        pointer = 'L("pointerdown",'
        for script in SCRIPTS:
            with self.subTest(script=script):
                scripts = Page(page(script=script)).scripts
                self.assertEqual([kind for kind, _ in scripts], [kind for kind, _ in english])
                widget_js = scripts[1][1]
                self.assertTrue(widget_js.startswith(gen.SWIPE_MODULE + "\n"))
                self.assertEqual(widget_js.split(pointer, 1)[1], english[1][1].split(pointer, 1)[1])
                self.assertLessEqual(len(widget_js.encode()), 6200)

    def test_sabye_alternate_practice_uses_the_english_share_target(self):
        slug = "d-sabye-9"
        english_links = Page(page(slug)).links[slug]
        target, = [href for href in english_links if href.startswith("/#s=6/") and "C+SABYE+9" in href]
        for script in SCRIPTS:
            with self.subTest(script=script):
                localized = Page(page(slug, script))
                self.assertEqual(localized.links[slug].count(f"/?lang={script}{target[1:]}"), 1)
                self.assertIn("C Sabye 9", localized.norm())

    def test_amara_keeps_the_d_celtic_minor_citation(self):
        slug = "d-amara-9"
        target = "https://didgeproject.com/product/aura-handpan-various-scales-raw-steel/"
        row = world()["by"][slug]
        for script in ("en", *SCRIPTS):
            with self.subTest(script=script):
                p = Page(page(slug, script, copy=gen.load_copy(row, script)))
                self.assertEqual(p.hrefs().count(target), 1)
                self.assertIn("D Celtic Minor", p.norm())

    def test_card_notation_keeps_chord_suffixes_and_bottom_note_badges(self):
        for slug, expected in {
            "c-sharp-hijaz-9": ('<div class="fname">C#sus<sup>4</sup></div>',),
            "f-low-pygmy-18": ('<div class="badge">2 BOTTOM NOTES</div>',),
            "e-amara-20": ('<div class="badge">1 BOTTOM NOTE</div>',),
        }.items():
            for script in ("en", *SCRIPTS):
                with self.subTest(slug=slug, script=script):
                    rendered = page(slug, script)
                    for markup in expected:
                        if script == "zh-Hans" and markup.startswith('<div class="badge"'):
                            markup = markup.replace('class="badge"', 'class="badge" lang="en"')
                        self.assertEqual(rendered.count(markup), 1)
                    if script == "zh-Hans":
                        self.assertEqual(rendered.count('<div class="r" lang="en">'), 6)

    def test_zh_pages_link_the_published_101_for_their_language(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = gen.SITE_DIR
            gen.SITE_DIR = tmp
            self.addCleanup(setattr, gen, "SITE_DIR", old)
            for script, directory in SCRIPTS.items():
                with self.subTest(script=script):
                    fallback = Page(page(script=script))
                    english, = [attrs for tag, attrs in fallback.tags
                                if tag == "a" and attrs.get("href") == "/handpan-101/"]
                    if script == "zh-Hans":
                        self.assertEqual(english.get("hreflang"), "en")
                        self.assertIn("手碟入门（英文）", fallback.norm())
                    article = Path(tmp, directory, "handpan-101", "index.html")
                    article.parent.mkdir(parents=True)
                    article.write_text(f'<html lang="{script}"><h1>Handpan 101</h1></html>', encoding="utf-8")
                    localized = Page(page(script=script))
                    self.assertIn(f"/{directory}/handpan-101/", localized.hrefs())
                    self.assertIn(f"/{directory}/scales/", localized.hrefs())
                    self.assertNotIn("/handpan-101/", localized.hrefs())
                    self.assertNotIn("/scales/", localized.hrefs())

    def test_sibling_links_follow_the_copy_that_exists(self):
        zh = lambda h: [x for x in Page(h).hrefs() if x.startswith("/zh-hant/scales/") and x != "/zh-hant/scales/"]
        self.assertEqual(zh(page(script="zh-Hant")), [])
        every = {"zh-Hant": set(world()["by"]), "zh-Hans": set()}
        self.assertGreater(len(zh(page(script="zh-Hant", avail=every))), 1)

    def test_zh_hub_lists_only_slugs_with_copy(self):
        rows = world()["rows"]
        all_slugs = {row["slug"] for row in rows}
        serenity, _ = gen.serenity_practice()
        english = [attrs["href"] for tag, attrs in Page(hub()).tags
                   if tag == "a" and attrs.get("class") == "practice-link"]
        for script, directory in SCRIPTS.items():
            with self.subTest(script=script):
                partial = hub(script)
                self.assertEqual(
                    [href for href in Page(partial).hrefs() if href.startswith(f"/{directory}/scales/")],
                    [f"/{directory}/scales/{SLUG}/"],
                )
                complete = hub(script, {key: all_slugs for key in SCRIPTS})
                chart_links = [attrs for tag, attrs in Page(complete).tags
                               if tag == "a" and attrs["href"].startswith(f"/{directory}/scales/")]
                self.assertEqual([attrs["href"] for attrs in chart_links],
                                 [f"/{directory}/scales/{row['slug']}/" for row in rows])
                practice = [attrs for tag, attrs in Page(complete).tags
                            if tag == "a" and attrs.get("class") == "practice-link"]
                self.assertEqual([attrs["href"] for attrs in practice],
                                 [localized_app_href(href, script) for href in english])
                labels = gen.load_zh()[script]
                expected_rows = rows + [serenity]
                self.assertEqual([attrs["aria-label"] for attrs in practice],
                                 [labels["cta"].format(name=row["name"]) for row in expected_rows])
                regular_hub = complete.split('<h2>Neotone</h2>', 1)[0]
                items = re.findall(r"<li>(.*?)</li>", regular_hub, re.S)
                for row, item in zip(rows, items, strict=True):
                    guide = Page(page(row["slug"], script))
                    guide_cta = next(attrs["href"] for tag, attrs in guide.tags
                                     if tag == "a" and attrs.get("class") == "open")
                    self.assertEqual(Page(item).hrefs(),
                                     [f"/{directory}/scales/{row['slug']}/", guide_cta])
                fallback = [attrs["href"] for tag, attrs in Page(complete).tags
                            if tag == "a" and attrs.get("hreflang") == "en"]
                self.assertEqual(fallback, [f"/scales/{gen.NEOTONE_SLUG}/", f"/scales/{gen.SERENITY_SLUG}/"])

    def test_published_neotone_guides_match_english_practice_and_structure(self):
        for slug in ("neotone", "f-sharp-serenity-neotone"):
            english_path = Path(ROOT) / "scales" / slug / "index.html"
            english_html = english_path.read_text()
            english = Page(english_html)
            path = f"scales/{slug}/"
            cluster = {"en": SITE + path, "x-default": SITE + path,
                       **{script: SITE + directory + "/" + path for script, directory in SCRIPTS.items()}}
            available = gen.discover(gen.load_rows())
            published = {**SCRIPTS, **{script: script for script in ("ja", "de") if slug in available[script]}}
            for script, directory in published.items():
                cluster[script] = SITE + directory + "/" + path
            self.assertEqual(alternates(english_html), cluster)
            for script, directory in published.items():
                with self.subTest(slug=slug, script=script):
                    html = (Path(ROOT) / directory / path / "index.html").read_text()
                    localized = Page(html)
                    self.assertEqual(localized.canonical(), cluster[script])
                    self.assertEqual(alternates(html), cluster)
                    self.assertIn(f'<html lang="{script}">', html)
                    self.assertEqual(localized.links.keys(), english.links.keys())
                    self.assertEqual([name for name, _, _ in cards(html)],
                                     [name for name, _, _ in cards(english_html)])
                    self.assertEqual(re.findall(r"<td>([^<]*)</td>", html),
                                     re.findall(r"<td>([^<]*)</td>", english_html))
                    self.assertEqual(sum(tag == "tr" for tag, _ in localized.tags),
                                     sum(tag == "tr" for tag, _ in english.tags))
                    def app_links(source):
                        return [href for href in source.hrefs() if href.startswith(("/#", "/?lang="))
                                and urlsplit(href).fragment]
                    self.assertEqual([urlsplit(href).fragment for href in app_links(localized)],
                                     [urlsplit(href).fragment for href in app_links(english)])
                    self.assertTrue(app_links(localized))
                    self.assertTrue(all(urlsplit(href).query == f"lang={script}" for href in app_links(localized)))
                    hub_html = (Path(ROOT) / directory / "scales" / "index.html").read_text()
                    self.assertIn(f"/{directory}/{path}", Page(hub_html).hrefs())
                    self.assertNotIn(f"/{path}", Page(hub_html).hrefs())

    def test_neotone_rows_refuse_zh(self):
        w = world()
        row = dict(w["by"][SLUG], kind="frozen")
        with self.assertRaises(SystemExit):
            gen.render(row, w["data"]["rows"][SLUG], w["by"], dict(SAMPLE["zh-Hant"]), script="zh-Hant", avail=BOTH)


class ZhCliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old = gen.SITE_DIR
        gen.SITE_DIR = self.tmp.name
        self.addCleanup(setattr, gen, "SITE_DIR", self.old)
        d = os.path.join(self.tmp.name, "scales", SLUG)
        os.makedirs(d)
        with open(os.path.join(d, "copy.zh-Hant.json"), "w", encoding="utf-8") as f:
            json.dump(SAMPLE["zh-Hant"], f, ensure_ascii=False)

    def out(self, *parts):
        return os.path.join(self.tmp.name, *parts)

    def test_all_writes_every_row_with_copy_plus_the_hub_and_check_agrees(self):
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all"]), 0)
        self.assertTrue(os.path.exists(self.out("zh-hant", "scales", SLUG, "index.html")))
        self.assertTrue(os.path.exists(self.out("zh-hant", "scales", "index.html")))
        self.assertFalse(os.path.exists(self.out("zh-hans")))
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all", "--check"]), 0)
        with open(self.out("zh-hant", "scales", SLUG, "index.html"), "a", encoding="utf-8") as f:
            f.write(" ")
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all", "--check"]), 1)

    def test_app_locale_sync_rejects_missing_and_orphan_generated_guides(self):
        app = Path(self.out("index.html"))
        app.write_text("const LOCALIZED_CHART_ROUTES = {};\n", encoding="utf-8")
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all"]), 0)
        self.assertEqual(gen.main(["--sync-app-locales", "--check"]), 1)
        Path(self.out("scales", SLUG, "copy.zh-Hans.json")).write_text(json.dumps(SAMPLE["zh-Hans"]), encoding="utf-8")
        self.assertEqual(gen.main(["--sync-app-locales"]), 0)
        self.assertEqual(app.read_text(encoding="utf-8"),
                         'const LOCALIZED_CHART_ROUTES = {"zh-Hant":{"/scales/":"/zh-hant/scales/",'
                         '"/scales/d-kurd-10/":"/zh-hant/scales/d-kurd-10/"}};\n')
        self.assertEqual(gen.main(["--sync-app-locales", "--check"]), 0)
        existing_guide = Path(self.out("zh-hant", "scales", SLUG, "index.html"))
        self.assertIn("/handpan-101/", Page(existing_guide.read_text(encoding="utf-8")).hrefs())
        article = Path(self.out("zh-hant", "handpan-101", "index.html"))
        article.parent.mkdir()
        article.write_text('<html lang="zh-Hant"><h1>手碟入門</h1></html>', encoding="utf-8")
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all"]), 0)
        self.assertIn("/zh-hant/handpan-101/", Page(existing_guide.read_text(encoding="utf-8")).hrefs())
        self.assertEqual(gen.main(["--sync-app-locales"]), 0)
        self.assertIn('"/handpan-101/":"/zh-hant/handpan-101/"', app.read_text(encoding="utf-8"))
        guide = Path(self.out("zh-hant", "scales", SLUG, "index.html"))
        guide.unlink()
        with self.assertRaisesRegex(SystemExit, "d-kurd-10"):
            gen.main(["--sync-app-locales"])
        guide.write_text("example generated guide", encoding="utf-8")
        orphan = Path(self.out("zh-hant", "scales", "obsolete", "index.html"))
        orphan.parent.mkdir()
        orphan.write_text("stale committed guide", encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "obsolete"):
            gen.main(["--sync-app-locales"])

    def test_a_named_slug_without_copy_is_refused(self):
        with self.assertRaises(SystemExit):
            gen.main(["--lang", "zh-Hant", OTHER])

    def test_unknown_script_is_refused(self):
        with self.assertRaises(SystemExit):
            gen.main(["--lang", "fr", "--all"])

    def test_hreflang_follows_the_copy_files_on_disk(self):
        self.assertEqual(gen.main(["--lang", "zh-Hant", "--all"]), 0)
        with open(self.out("zh-hant", "scales", SLUG, "index.html"), encoding="utf-8") as f:
            self.assertEqual(sorted(alternates(f.read())), ["en", "x-default", "zh-Hant"])


PURE_PROBE = {"zh-Hant": "階進級靈鋼樂", "zh-Hans": "阶进级灵钢乐"}


def copy_files(script):
    base = os.path.join(gen.SITE_DIR, "scales")
    return sorted(os.path.join(base, d, "copy.%s.json" % script) for d in os.listdir(base)
                  if os.path.exists(os.path.join(base, d, "copy.%s.json" % script)))


def strings_of(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for v in node.values():
            yield from strings_of(v)
    elif isinstance(node, list):
        for v in node:
            yield from strings_of(v)


def committed_drift(script, rows=None):
    rows = rows or gen.load_rows()
    avail = gen.discover(rows)
    slugs = sorted(avail[script])
    if not slugs:
        return []
    pages = gen.pages_for(slugs, rows, script=script, avail=avail)
    want = {os.path.join(gen.SITE_DIR, gen.prefix(script) + "scales", s, "index.html"): pages[s] for s in slugs}
    want[os.path.join(gen.SITE_DIR, gen.prefix(script) + "scales", "index.html")] = gen.hub_page(rows, script, avail)
    bad = []
    for path, text in want.items():
        if not os.path.exists(path):
            bad.append(path)
            continue
        with open(path, encoding="utf-8") as f:
            if f.read() != text:
                bad.append(path)
    return bad


class ZhScriptPurityTest(unittest.TestCase):
    def test_the_probe_text_is_impure_for_the_other_script_and_pure_for_its_own(self):
        for script, other in (("zh-Hant", "zh-Hans"), ("zh-Hans", "zh-Hant")):
            with self.subTest(script=script):
                self.assertEqual(gen.script_impurities(PURE_PROBE[script], script), [])
                self.assertEqual("".join(gen.script_impurities(PURE_PROBE[other], script)), "".join(sorted(PURE_PROBE[other])))

    def test_every_copy_file_on_disk_is_pure_for_its_script(self):
        for script in SCRIPTS:
            for path in copy_files(script):
                with self.subTest(path=path), open(path, encoding="utf-8") as f:
                    text = "".join(strings_of(json.load(f)))
                    self.assertEqual(gen.script_impurities(text, script), [])

    def test_the_label_table_is_pure_for_both_scripts(self):
        for script in SCRIPTS:
            with self.subTest(script=script):
                text = "".join(strings_of(gen.load_zh()[script]))
                self.assertEqual(gen.script_impurities(text, script), [])


class ZhCommittedBytesTest(unittest.TestCase):
    def test_every_committed_zh_page_and_hub_equals_the_generator_output(self):
        for script in SCRIPTS:
            with self.subTest(script=script):
                self.assertEqual(committed_drift(script), [])

    def test_every_chinese_app_entry_adds_the_locale_and_preserves_the_english_fragment(self):
        root = Path(ROOT)

        def app_urls(path):
            urls = []
            for href in Page(path.read_text(encoding="utf-8")).hrefs():
                parts = urlsplit(href)
                if not parts.netloc and not parts.scheme and parts.path == "/":
                    urls.append(href)
            return urls

        for script, directory in SCRIPTS.items():
            localized_pages = sorted((root / directory / "scales").glob("**/index.html"))
            self.assertEqual(len(localized_pages), 20)
            for path in localized_pages:
                english = root.joinpath(*path.relative_to(root).parts[1:])
                with self.subTest(script=script, guide=path.parent.name):
                    targets = app_urls(english)
                    self.assertGreaterEqual(len(targets), 3)
                    self.assertEqual(app_urls(path), [localized_app_href(href, script) for href in targets])

    def test_app_chart_inventory_matches_published_chinese_pages(self):
        root = Path(ROOT)
        marker = r"^const LOCALIZED_CHART_ROUTES = (.*);$"
        app = (root / "index.html").read_text(encoding="utf-8")
        inline, = re.findall(marker, app, re.M)
        expected = {}
        for script, directory in SCRIPTS.items():
            targets = {"/scales/": f"/{directory}/scales/"}
            for path in (root / directory / "scales").glob("*/index.html"):
                targets[f"/scales/{path.parent.name}/"] = f"/{directory}/scales/{path.parent.name}/"
            self.assertEqual(len(targets), 20)
            self.assertTrue((root / directory / "handpan-101/index.html").is_file())
            targets["/handpan-101/"] = f"/{directory}/handpan-101/"
            expected[script] = targets
        routes = json.loads(inline)
        self.assertEqual({script: routes.get(script) for script in SCRIPTS}, expected)
        self.assertEqual(gen.main(["--sync-app-locales", "--check"]), 0)

    def test_the_drift_check_sees_a_missing_stale_and_current_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = gen.SITE_DIR
            gen.SITE_DIR = tmp
            try:
                d = os.path.join(tmp, "scales", SLUG)
                os.makedirs(d)
                with open(os.path.join(d, "copy.zh-Hant.json"), "w", encoding="utf-8") as f:
                    json.dump(SAMPLE["zh-Hant"], f, ensure_ascii=False)
                self.assertEqual(len(committed_drift("zh-Hant")), 2)
                self.assertEqual(gen.main(["--lang", "zh-Hant", "--all"]), 0)
                self.assertEqual(committed_drift("zh-Hant"), [])
                with open(os.path.join(tmp, "zh-hant", "scales", "index.html"), "a", encoding="utf-8") as f:
                    f.write(" ")
                self.assertEqual(len(committed_drift("zh-Hant")), 1)
            finally:
                gen.SITE_DIR = old


class ZhTextTest(unittest.TestCase):
    def test_zh_notes_use_chinese_punctuation_and_the_cross_label_has_no_space(self):
        html_text = page(slug="d-aegean-18", script="zh-Hant", avail=NONE)
        self.assertRegex(html_text, r"中心音，")
        self.assertRegex(html_text, r"。底殼：")
        z = gen.load_zh()
        a, b = dict(root="D", family="minor", notes=10), dict(root="D", family="minor", notes=9)
        self.assertEqual(gen.zh_cross_lead(a, b, z["zh-Hant"]), "九個音？")
        self.assertEqual(gen.zh_cross_lead(a, b, z["zh-Hans"]), "九个音？")

    def test_hub_without_any_copy_file_refuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = gen.SITE_DIR
            gen.SITE_DIR = tmp
            os.makedirs(os.path.join(tmp, "scales"))
            try:
                with self.assertRaises(SystemExit):
                    gen.main(["--lang", "zh-Hant", "--hub"])
            finally:
                gen.SITE_DIR = old


class JapaneseCohortTest(unittest.TestCase):
    def test_draft_japanese_copy_and_partial_tree_do_not_advertise_routes(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = gen.SITE_DIR
            gen.SITE_DIR = tmp
            self.addCleanup(setattr, gen, "SITE_DIR", old)
            app = Path(tmp, "index.html")
            app.write_text("const LOCALIZED_CHART_ROUTES = {};\n", encoding="utf-8")
            copy = Path(gen.copy_path(SLUG, "ja"))
            copy.parent.mkdir(parents=True)
            copy.write_text("{}", encoding="utf-8")
            rows = world()["rows"]
            available = gen.discover(rows)
            for script in ("en", *SCRIPTS):
                with self.subTest(script=script):
                    self.assertNotIn("ja", alternates(page(script=script, avail=available)))
                    self.assertNotIn("ja", alternates(hub(script, avail={**BOTH, **available})))
            self.assertEqual(gen.main(["--sync-app-locales", "--check"]), 0)
            with self.assertRaisesRegex(SystemExit, "complete the Japanese copy"):
                gen.main(["--lang", "ja", "--all"])
            self.assertFalse(Path(tmp, "ja").exists())
            Path(tmp, "ja", "handpan-101").mkdir(parents=True)
            with self.assertRaisesRegex(SystemExit, "Japanese publication requires"):
                gen.main(["--sync-app-locales"])
            self.assertEqual(app.read_text(encoding="utf-8"), "const LOCALIZED_CHART_ROUTES = {};\n")

    def test_complete_japanese_copy_builds_before_advertising_the_cohort(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = gen.SITE_DIR
            gen.SITE_DIR = tmp
            self.addCleanup(setattr, gen, "SITE_DIR", old)
            rows = world()["rows"]
            slugs = gen.guide_slugs(rows) - {EXACT}
            for slug in sorted(slugs):
                copy = Path(gen.copy_path(slug, "ja"))
                copy.parent.mkdir(parents=True)
                source = Path(ROOT, "scales", slug, "copy.zh-Hant.json").read_text(encoding="utf-8")
                copy.write_text(source, encoding="utf-8")
            app = Path(tmp, "index.html")
            app.write_text("const LOCALIZED_CHART_ROUTES = {};\n", encoding="utf-8")
            self.assertEqual(gen.main(["--lang", "ja", "--all"]), 0)
            self.assertEqual(gen.chart_artifacts("ja"), gen.expected_chart_artifacts(slugs))
            guide = Path(tmp, "ja", "scales", SLUG, "index.html")
            draft = guide.read_text(encoding="utf-8")
            with self.subTest(stage="built, still missing Handpan 101"):
                self.assertIn('<html lang="ja">', draft)
                self.assertIn('"Hiragino Sans"', draft)
                self.assertNotIn("applicable-device", draft)
                self.assertNotIn("ja", alternates(draft))
                self.assertIn("/ja/scales/d-kurd-9/", Page(draft).hrefs())
                with self.assertRaisesRegex(SystemExit, "Japanese publication requires"):
                    gen.main(["--sync-app-locales"])
            article = Path(tmp, "ja", "handpan-101", "index.html")
            article.parent.mkdir()
            article.write_text('<html lang="ja"><h1>ハンドパン入門</h1></html>', encoding="utf-8")
            available = gen.discover(rows)
            self.assertEqual(available["ja"], slugs)
            self.assertEqual(gen.main(["--lang", "ja", SLUG]), 0)
            live = guide.read_text(encoding="utf-8")
            english = page(avail=available)
            expected = {"en": SITE + f"scales/{SLUG}/", "ja": SITE + f"ja/scales/{SLUG}/",
                        "x-default": SITE + f"scales/{SLUG}/"}
            self.assertEqual(alternates(english), expected)
            self.assertEqual(alternates(live), expected)
            self.assertEqual(svgs(live), svgs(english))
            self.assertIn("/ja/handpan-101/", Page(live).hrefs())
            self.assertEqual(gen.main(["--sync-app-locales"]), 0)
            routes = json.loads(app.read_text(encoding="utf-8").removeprefix("const LOCALIZED_CHART_ROUTES = ")[:-2])
            self.assertEqual(len(routes["ja"]), 20)
            self.assertEqual(routes["ja"]["/handpan-101/"], "/ja/handpan-101/")
            guide.unlink()
            self.assertEqual(gen.discover(rows)["ja"], set())
            with self.assertRaisesRegex(SystemExit, "Japanese publication requires"):
                gen.main(["--sync-app-locales"])


class GermanCohortTest(unittest.TestCase):
    def test_german_discovery_and_routes_require_the_complete_cohort(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.addCleanup(setattr, gen, "SITE_DIR", gen.SITE_DIR)
            gen.SITE_DIR = tmp
            app = Path(tmp, "index.html")
            app.write_text("const LOCALIZED_CHART_ROUTES = {};\n", encoding="utf-8")
            rows = world()["rows"]
            slugs = (set(world()["by"]) - {EXACT}) | {"neotone", "f-sharp-serenity-neotone"}
            for slug in sorted(slugs):
                copy = Path(tmp, "scales", slug, "copy.de.json")
                copy.parent.mkdir(parents=True)
                with Path(ROOT, "scales", slug, "copy.zh-Hant.json").open(encoding="utf-8") as source:
                    payload = json.load(source)
                payload["title"] = f"Akkorde für {slug}"
                copy.write_text(json.dumps(payload), encoding="utf-8")
            draft = gen.discover(rows)
            self.assertEqual(draft["de"], set())
            self.assertNotIn("de", alternates(page(avail=draft)))
            self.assertEqual(gen.main(["--sync-app-locales", "--check"]), 0)

            article = Path(tmp, "de", "handpan-101", "index.html")
            article.parent.mkdir(parents=True)
            article.write_text('<html lang="de"><h1>Handpan für Einsteiger</h1></html>', encoding="utf-8")
            self.assertEqual(gen.main(["--lang", "de", "--all"]), 0)
            guide = Path(tmp, "de", "scales", SLUG, "index.html")
            index = Path(tmp, "de", "scales", "index.html")
            expected = {"en": SITE + "scales/" + SLUG + "/", "de": SITE + "de/scales/" + SLUG + "/",
                        "x-default": SITE + "scales/" + SLUG + "/"}
            self.assertEqual(alternates(page(avail=gen.discover(rows))), expected)
            self.assertEqual(gen.main(["--lang", "de", "--all"]), 0)
            german = guide.read_text(encoding="utf-8")
            self.assertEqual(alternates(german), expected)
            self.assertEqual(svgs(german), svgs(page()))
            rendered = Page(german)
            self.assertEqual(rendered.canonical(), expected["de"])
            self.assertIn('<html lang="de">', german)
            self.assertIn("Bb3.", german)
            self.assertIn("/fonts/fonts.css", [attrs["href"] for tag, attrs in rendered.tags
                                             if tag == "link" and attrs.get("rel") == "stylesheet"])
            self.assertNotIn("applicable-device", german)
            self.assertIn("/de/handpan-101/", rendered.hrefs())
            self.assertEqual(gen.main(["--sync-app-locales"]), 0)
            manifest = app.read_text(encoding="utf-8")
            routes = json.loads(manifest.removeprefix("const LOCALIZED_CHART_ROUTES = ")[:-2])
            self.assertEqual(routes["de"], {path: "/de" + path for path in
                             ["/handpan-101/", "/scales/", *(f"/scales/{slug}/" for slug in slugs)]})

            for artifact in (article, index, guide):
                with self.subTest(missing=str(artifact.relative_to(tmp))):
                    content = artifact.read_bytes()
                    artifact.unlink()
                    unavailable = gen.discover(rows)
                    self.assertEqual(unavailable["de"], set())
                    self.assertNotIn("de", alternates(page(avail=unavailable)))
                    self.assertNotIn("de", alternates(hub(avail=unavailable)))
                    with self.assertRaisesRegex(SystemExit, "German publication requires"):
                        gen.main(["--sync-app-locales"])
                    self.assertEqual(app.read_text(encoding="utf-8"), manifest)
                    artifact.write_bytes(content)


if __name__ == "__main__":
    unittest.main()
