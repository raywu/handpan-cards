#!/usr/bin/env python3
"""Scale page generator: tools/scale_pages.json row -> scales/<slug>/index.html.

    python3 tools/gen_scale_page.py <slug>            write scales/<slug>/index.html
    python3 tools/gen_scale_page.py <slug> --check    exit 1 if the file differs
    python3 tools/gen_scale_page.py <slug> --stdout   print the page
    python3 tools/gen_scale_page.py <slug> <slug>...  several pages in one engine run (any flag above)
    python3 tools/gen_scale_page.py --hub             write scales/index.html (--check, --stdout too)
    python3 tools/gen_scale_page.py --custom-scale    write the eight custom scale guides (--check too)
    python3 tools/gen_scale_page.py --fixture         write tests/fixtures/scale_pages_v1.json
    python3 tools/gen_scale_page.py --fixture --check exit 1 if the fixture drifted
    python3 tools/gen_scale_page.py --neotone         write scales/neotone/ (--check too; --stdout prints it)
    python3 tools/gen_scale_page.py --neotone --fixture   write tests/fixtures/neotone_page_v1.json (--check too)
    python3 tools/gen_scale_page.py --serenity        write scales/f-sharp-serenity-neotone/ (--check too; --stdout prints it)

Card diagrams are the app's own pan() (index.html, run in tools/sandbox.js), so a
card sits on exactly the angles, radii and colours the app draws. Decks come from
data/decks.json (built-in rows) or the engine (new rows), never from this file.
Page copy is the row's "copy" object, else scales/<slug>/copy.json.

Chinese pages (zh-Hant, zh-Hans; labels in tools/scale_page_zh.json):
    python3 tools/gen_scale_page.py --lang zh-Hant <slug>...   write zh-hant/scales/<slug>/index.html (--check, --stdout)
    python3 tools/gen_scale_page.py --lang zh-Hant --all       every slug with scales/<slug>/copy.zh-Hant.json, plus the hub
    python3 tools/gen_scale_page.py --lang zh-Hant --hub       write zh-hant/scales/index.html
    python3 tools/gen_scale_page.py --sync-app-locales          sync published chart routes into index.html (--check)
    python3 tools/gen_scale_page.py --sync-widget-campaign     sync the widget campaign reader (--check)
Japanese and German pages reuse the localized renderer and copy schema:
    python3 tools/gen_scale_page.py --lang ja --all             write the entire Japanese scales tree
    python3 tools/gen_scale_page.py --lang de --all             write the entire German scales tree
Japanese alternates and app links are advertised after the complete Japanese tree and Handpan 101 exist.
"""
import colorsys
import functools
import html
import json
import os
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TABLE = os.path.join(ROOT, "tools", "scale_pages.json")
FIXTURE = os.path.join(ROOT, "tests", "fixtures", "scale_pages_v1.json")
ZH_TABLE = os.path.join(ROOT, "tools", "scale_page_zh.json")
CUSTOM_SCALE_COPY = Path(ROOT) / "tools" / "custom_scale_guide_copy.json"
CUSTOM_SCALE_ROUTES = {
    "en": ("/custom-scale/", "English"),
    "de": ("/de/custom-scale/", "Deutsch"),
    "fr": ("/fr/custom-scale/", "Français"),
    "it": ("/it/custom-scale/", "Italiano"),
    "es": ("/es/custom-scale/", "Español"),
    "ja": ("/ja/custom-scale/", "日本語"),
    "zh-Hant": ("/zh-hant/custom-scale/", "繁體中文"),
    "zh-Hans": ("/zh-hans/custom-scale/", "简体中文"),
}
CUSTOM_SCALE_EXAMPLE_SLUG = "d-kurd-10"
COHORT_NAMES = {"ja": "Japanese", "de": "German"}
SITE_DIR = ROOT
CHINESE_SCRIPTS = ("zh-Hant", "zh-Hans")
SCRIPTS = (*CHINESE_SCRIPTS, *COHORT_NAMES)
EXACT_SCALE_SLUG = "e-romanian-hijaz-21"
STANDALONE_SCRIPTS = ("es", "fr", "it")
SCALE_PAGE_SCRIPTS = (*SCRIPTS, *STANDALONE_SCRIPTS)
EMBED_CATALOG_SLUGS = frozenset(("d-kurd-9", "d-kurd-10"))
NEOTONE_ROW = os.path.join(ROOT, "tools", "neotone_page.json")
NEOTONE_FIXTURE = os.path.join(ROOT, "tests", "fixtures", "neotone_page_v1.json")
NEOTONE_SLUG = "neotone"
SERENITY_SLUG = "f-sharp-serenity-neotone"
SHARE_IMAGE_MANIFEST = Path(ROOT) / "scales/og/manifest.json"
SHARE_IMAGE_SLUGS = frozenset(("d-kurd-10", SERENITY_SLUG))
NEOTONE_SLUGS = (NEOTONE_SLUG, SERENITY_SLUG)
SERENITY_NAME = "F# Serenity"
SERENITY_VIDEO = "https://www.youtube.com/shorts/9nxKowdOFwE"
SITE = "https://handpantheory.com/"
UPDATED = "2026-10-28"
BG_LIGHT = "#f6f4ed"
BG_DARK = "#0f0e0b"
WORDS = {8: "Eight", 9: "Nine", 10: "Ten", 18: "Eighteen", 20: "Twenty"}
AN_LETTERS = set("AEFHILMNORSX")

SAMPLE_COPY = {
    "lead_html": "Start with the three cards below: play each card's lit notes, then move to the next.",
    "alias_html": "",
    "history_html": ["This sample paragraph stands in for the page's own history."],
    "who_html": "Sample maker, through sample pans.",
    "progression_tail_html": ", top shell only.",
}

GROUPS = [
    ("Minor", "Dark and moody. The most common handpan sound."),
    ("Celtic minor", "Minor without the dark 6th. Soft and open."),
    ("Pentatonic minor", "Few notes, hard to play a wrong one."),
    ("Major and bright", "Happy, uplifting."),
    ("Middle Eastern and Japanese", "Exotic colour from a flat 2nd or raised 7th."),
]
HUB_INTRO = "Every chord each handpan scale can play, with the notes to strike. Pick your scale."

NODE_SRC = r"""
const fs = require("fs");
const W = process.env.GSP_ROOT;
const { loadEngine } = require(W + "/tools/engine_loader.js");
const { boot } = require(W + "/tools/sandbox.js");
const HPE = loadEngine(["core", "voicing", "layout", "naming", "select", "share"]);
const app = boot();
const decks = JSON.parse(fs.readFileSync(W + "/data/decks.json", "utf8"));
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pc = (d, f) => d.fields[f][2] % 12;
function seedOf(r, src) {
  const opts = { palette: src.palette, name: src.typed };
  if (src.profile) opts.profile = src.profile;
  const p = HPE.core.parseSeed(src.seed, opts);
  if (!p.ok) throw new Error(r.slug + ": " + p.code + ": " + p.reason);
  return p;
}
function shareOf(p) {
  const e = HPE.share.encode(p.value);
  if (!e.ok) throw new Error("encode: " + e.code);
  return e.value;
}
function autoPick(d) {
  const want = ["i", "iv", "v"];
  const root = (ch) => d.degrees[String(pc(d, ch.roots[0]))] || "";
  const found = want.map((w) => {
    const i = d.chords.findIndex((ch) => !ch.sup && ch.fields.length === 3 && /^[A-G][#b]?m?$/.test(ch.main) &&
      root(ch).toLowerCase() === w);
    return i + 1;
  });
  return found.every((n) => n > 0) ? found : [1, 2, 3];
}
function card(d, n) {
  const ch = d.chords[n - 1];
  const rpc = pc(d, ch.roots[0]);
  const col = (f) => (pc(d, f) === rpc ? d.colors.root : d.colors.tone);
  const sep = '<span class="sepc"> - </span>';
  const svg = app.get("pan(" + JSON.stringify(d) + "," + JSON.stringify(ch) + ")").replace(/\s*\n\s*/g, " ");
  return {
    n, main: ch.main, sup: ch.sup, subtitle: ch.subtitle, fields: ch.fields, roots: ch.roots,
    degree: d.degrees[String(rpc)] || "",
    notes_html: ch.fields.map((f) => '<span style="color:' + col(f) + '">' + esc(d.fields[f][0]) + "<sub>" + d.fields[f][1] + "</sub></span>").join(sep),
    numbers_html: ch.fields.map((f) => '<span style="color:' + col(f) + '">' + esc(d.fields[f][5]) + "</span>").join(sep),
    notes: ch.fields.map((f) => d.fields[f][0] + d.fields[f][1]).join(" "),
    numbers: ch.fields.map((f) => d.fields[f][5]).join(" - "),
    bottom: d.geom.place ? 0 : ch.fields.filter((f) => d.fields[f][3] === "bottom").length,
    svg,
  };
}
const out = { rows: {}, alt: {}, defaults: [] };
for (const r of input.rows) {
  let d, p = null;
  if (r.deck) d = decks.find((x) => x.id === r.deck);
  else if (r.exact_share) {
    if (!r.cta.startsWith("/#s=")) throw new Error(r.slug + ": missing exact share CTA");
    const code = r.cta.slice(4);
    p = HPE.share.decode(code);
    if (!p.ok || shareOf(p) !== code) throw new Error(r.slug + ": invalid exact share");
    const b = app.get("buildGenerated(" + JSON.stringify(HPE.core.formatSeed(p.value.fields)) + "," +
      JSON.stringify(p.value.options) + ")");
    if (!b.ok) throw new Error(r.slug + ": " + (b.code || b.reason));
    d = b.value;
    if (Object.keys(d.fields).length !== r.notes || d.chords.length !== r.cards_total) {
      throw new Error(r.slug + ": unexpected note or chord count");
    }
  } else if (r.profile) {
    p = seedOf(r, r);
    const b = app.get("buildGenerated(" + JSON.stringify(r.seed) + "," + JSON.stringify({ palette: r.palette, name: r.typed, profile: r.profile }) + ")");
    if (!b.ok) throw new Error(r.slug + ": " + (b.code || b.reason));
    d = b.value;
  } else { p = seedOf(r, r); const b = HPE.select.build(p.value); if (!b.ok) throw new Error(r.slug + ": " + b.code); d = b.value; }
  const auto = autoPick(d);
  const pick = r.pick || auto;
  out.rows[r.slug] = {
    deck_id: d.id, name: d.name, count: d.chords.length, colors: d.colors, degrees: d.degrees, geom: d.geom,
    fields: d.fields, seed: p ? HPE.core.formatSeed(p.value) : null, share: p ? shareOf(p) : null,
    auto_pick: auto, cards: pick.map((n) => card(d, n)),
  };
  if (r.alt_share) {
    const ap = seedOf(r, r.alt_share);
    const code = shareOf(ap);
    const dec = HPE.share.decode(code);
    out.alt[r.slug] = { share: code, again: dec.ok ? shareOf({ value: dec.value }) : null, ok: dec.ok };
  }
}
for (const d of input.defaults || []) {
  const p = seedOf({ slug: d.name }, d);
  const share = shareOf(p);
  const dec = HPE.share.decode(share);
  out.defaults.push({ name: d.name, seed: HPE.core.formatSeed(p.value), share, ok: dec.ok && shareOf({ value: dec.value }) === share });
}
process.stdout.write(JSON.stringify(out));
"""


def load_rows():
    with open(TABLE, encoding="utf-8") as f:
        return json.load(f)


def engine(rows, defaults=()):
    env = dict(os.environ, GSP_ROOT=ROOT)
    run = subprocess.run(["node", "-e", NODE_SRC], input=json.dumps({"rows": rows, "defaults": list(defaults)}), capture_output=True,
                         text=True, env=env, cwd=ROOT)
    if run.returncode:
        raise SystemExit("gen_scale_page: engine failed: " + run.stderr.strip())
    return json.loads(run.stdout)


def lum(hex_):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (int(hex_[i:i + 2], 16) for i in (1, 3, 5))
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def contrast(a, b):
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _shift(hex_, bg, step):
    h, l, s = colorsys.rgb_to_hls(*(int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)))
    pct = round(l * 100)
    cur = hex_
    while contrast(cur, bg) < 4.5 and 0 < pct < 100:
        pct += step
        r, g, b = colorsys.hls_to_rgb(h, pct / 100, s)
        cur = "#%02X%02X%02X" % (round(r * 255), round(g * 255), round(b * 255))
    return cur


def accents(root):
    light = root if contrast(root, BG_LIGHT) >= 4.5 else _shift(root, BG_LIGHT, -1)
    dark = root if contrast(root, BG_DARK) >= 4.5 else _shift(root, BG_DARK, 1)
    return light, dark


def article(letter):
    return "an" if letter[0].upper() in AN_LETTERS else "a"


def cross_lead(row, target):
    if target["root"] != row["root"]:
        return "Playing %s %s pan?" % (article(target["root"]), target["root"])
    if target["family"] == row["family"]:
        return "%s notes?" % WORDS[target["notes"]]
    return "Another %s scale?" % row["root"]


def siblings(row, rows):
    i = next(n for n, r in enumerate(rows) if r["slug"] == row["slug"])
    same = [r["slug"] for r in rows if r["group"] == row["group"] and r["slug"] != row["slug"] and not r.get("exact_share")]
    rest = [r["slug"] for r in rows[i + 1:] + rows[:i] if r["group"] != row["group"] and not r.get("exact_share")]
    related = [row["related_scale"]] if any(r["slug"] == row.get("related_scale") for r in rows) else []
    return list(dict.fromkeys(related + same + rest))[:3]


def link_item(row):
    return '<li><a href="/scales/%s/">%s handpan chords</a></li>' % (row["slug"], esc(row["name"]))


def localized_app_href(href, script):
    # Keep app route fragments byte-for-byte, including encoded share tokens.
    if script != "en" and (href == "/" or href.startswith("/#")):
        return f"/?lang={script}{href[1:]}"
    return href


def custom_scale_guide_entry_href(script):
    return f"/?lang={script}&entry=custom-scale-guide"


def practice_href(row, script="en"):
    if row.get("exact_share") and script == "en":
        return "/?lang=en" + row["cta"][1:]
    return localized_app_href(row["cta"], script)


def widget_practice_hashes(rows=None):
    serenity, _ = serenity_practice()
    records = [*(rows if rows is not None else load_rows()), load_neotone_row(), serenity]
    return {row["slug"]: "#" + row["cta"].partition("#")[2] for row in records}


def widget_practice_hashes_source(rows=None):
    hashes = json.dumps(widget_practice_hashes(rows), separators=(",", ":"))
    return f"const WIDGET_PRACTICE_HASHES = {hashes};" + """
// Compare encoded alternatives within each share segment without changing the route.
function practiceFragmentIdentity(hash) {
  if (!hash.startsWith("#s=")) return hash;
  try {
    return hash.split("/").map((part, index) => {
      const encoded = index === 2 ? part.replaceAll("+", " ") : part;
      return encodeURIComponent(decodeURIComponent(encoded));
    }).join("/");
  } catch {
    return null;
  }
}

function publicPracticeContent(hash) {
  const identity = practiceFragmentIdentity(hash);
  return Object.keys(WIDGET_PRACTICE_HASHES).find(slug =>
    practiceFragmentIdentity(WIDGET_PRACTICE_HASHES[slug]) === identity);
}"""


def widget_campaign_source():
    return (Path(ROOT) / "tools" / "widget_campaign.js").read_text(encoding="utf-8")


WIDGET_PRACTICE_SCRIPT = '<script src="/scales/widget-campaign.js"></script>\n'


def sync_widget_campaign(check):
    campaign = widget_campaign_source().rstrip()
    app = Path(SITE_DIR) / "index.html"
    pattern = r'(?<=// widget-campaign begin\n)[\s\S]*?(?=\n// widget-campaign end)'
    generated = widget_practice_hashes_source() + "\n" + campaign
    rendered, count = re.subn(pattern, lambda _: generated, app.read_text(encoding="utf-8"))
    if count != 1:
        raise SystemExit("gen_scale_page: expected one widget campaign region in index.html")
    script = """// Generated by tools/gen_scale_page.py --sync-widget-campaign.
(() => {
%s
  const campaign = readWidgetCampaign(new URL(location.href));
  if (!campaign) return;
  const selector = ".ctas a.open:not(.ghost)";
  function forward(practice) {
    if (campaign.campaign_content !== practice?.closest("section.scale")?.id) return;
    const destination = new URL(practice.href);
    if (destination.origin !== location.origin || destination.pathname !== "/") return;
    destination.searchParams.set("utm_source", campaign.campaign_source);
    destination.searchParams.set("utm_content", campaign.campaign_content);
    destination.searchParams.set("utm_campaign", campaign.campaign_name);
    practice.href = destination.href;
  }
  // This script is parsed before the CTA. Keep early activations eligible while
  // the remainder of the guide loads, then make the resolved link available.
  const onActivation = event => forward(event.target?.closest?.(selector));
  const activationEvents = ["click", "auxclick", "contextmenu"];
  for (const type of activationEvents) {
    document.addEventListener(type, onActivation, true);
  }
  // Decorate the link as soon as the parser inserts it. Browser-native link
  // actions can read href without dispatching an activation event.
  const insertion = new MutationObserver(() => {
    const practice = document.querySelector(selector);
    if (!practice) return;
    forward(practice);
    insertion.disconnect();
  });
  insertion.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", () => {
    insertion.disconnect();
    forward(document.querySelector(selector));
    for (const type of activationEvents) {
      document.removeEventListener(type, onActivation, true);
    }
  }, { once: true });
})();
""" % campaign
    return max(emit(app, rendered, check, False),
               emit(Path(SITE_DIR) / "scales/widget-campaign.js", script, check, False))


def localized_handpan_101_href(script):
    artifact = Path(SITE_DIR) / prefix(script) / "handpan-101" / "index.html"
    if artifact.is_file():
        return f"/{prefix(script)}handpan-101/"
    return None


def hub_item(slug, name, destination, chart_label=None, *, script="en", english_chart=False):
    locale = locale_labels(script) if script != "en" else None
    if chart_label is None:
        chart_label = locale["related_link"].format(name=name) if locale else name + " handpan chords"
    chart_prefix = "" if english_chart else prefix(script)
    language = ' hreflang="en"' if english_chart and locale else ""
    chart = '<a href="/%sscales/%s/"%s>%s</a>' % (chart_prefix, slug, language, esc(chart_label))
    if not destination:
        return "<li>" + chart + "</li>"
    practice_label = locale["hub_practice"] if locale else "Practice"
    practice_name = locale["cta"].format(name=name) if locale else "Practice " + name
    practice = '<a class="practice-link" href="%s" aria-label="%s">%s</a>' % (
        html.escape(localized_app_href(destination, script)), html.escape(practice_name), esc(practice_label))
    return "<li>" + chart + practice + "</li>"


def hub_section(name, blurb, items):
    return ('<section class="group">\n<h2>%s</h2><p class="muted">%s</p>\n<ul class="rel">\n' %
            (esc(name), esc(blurb)) + "\n".join(items) + "\n</ul>\n</section>\n")


def hub_sections(rows, script, avail=None):
    locale = locale_labels(script) if script != "en" else None
    for name, blurb in GROUPS:
        members = [r for r in rows if r["group"] == name]
        if locale and not members:
            continue
        label, description = locale["groups"][name] if locale else (name, blurb)
        yield hub_section(label, description, (
            hub_item(r["slug"], r["name"], practice_href(r, script), script=script) for r in members
        ))
    serenity, _ = serenity_practice()
    summary = locale["hub_neotone_intro"] if locale else "Chord cards for any Neotone layout."
    if not locale:
        yield hub_section("Neotone", summary, (
            hub_item(NEOTONE_SLUG, "Neotone", "", english_chart=True),
            hub_item(SERENITY_SLUG, SERENITY_NAME, serenity["cta"],
                     "F# Serenity handpan scale (Neotone Mutant)", english_chart=True),
        ))
        return

    yield hub_section("Neotone", summary, (
        hub_item(slug, name, cta, neotone_chart_label(slug, script, avail), script=script,
                 english_chart=slug not in avail[script])
        for slug, name, cta in ((NEOTONE_SLUG, "Neotone", ""), (SERENITY_SLUG, SERENITY_NAME, serenity["cta"]))
    ))


LOCKUP = '<a href="/" aria-label="Handpan Theory home" class="brand"><img src="/brand/horizontal-mono-light.svg" srcset="/brand/horizontal-mono-light@2x.png 2x, /brand/horizontal-mono-light@3x.png 3x" alt="" width="223" height="64"></a>'
SCALE_LOCKUP = LOCKUP


def localized_lockup(script, label):
    href = localized_app_href("/", script)
    return LOCKUP.replace('href="/"', f'href="{href}"', 1).replace("Handpan Theory home", html.escape(label))


@functools.lru_cache(maxsize=None)
def load_zh():
    with open(ZH_TABLE, encoding="utf-8") as f:
        return json.load(f)


@functools.lru_cache(maxsize=None)
def locale_labels(script):
    if script in STANDALONE_SCRIPTS:
        labels = json.loads((Path(ROOT) / "tools" / "scale_page_standalone.json").read_text(encoding="utf-8"))[script]
        guide = custom_scale_copy()[script]
        return {**guide, **labels, "dir": script, "stack": "Arial",
                "home_aria": guide["home"], "cta_add": guide["add"],
                "card_copy_lang": "en"}
    if script in COHORT_NAMES:
        with open(os.path.join(ROOT, "tools", f"scale_page_{script}.json"), encoding="utf-8") as f:
            return json.load(f)
    return load_zh()[script]


def copy_path(slug, script="en"):
    return os.path.join(SITE_DIR, "scales", slug, "copy.json" if script == "en" else "copy.%s.json" % script)


def has_localized_copy(slug, script):
    return os.path.isfile(copy_path(slug, script))


def guide_slugs(rows):
    return {row["slug"] for row in rows} | set(NEOTONE_SLUGS)


def expected_chart_artifacts(slugs):
    return {"index.html", *(f"{slug}/index.html" for slug in slugs)}


def discover(rows):
    slugs = guide_slugs(rows) - {EXACT_SCALE_SLUG}
    available = {script: {slug for slug in slugs if has_localized_copy(slug, script)} for script in SCRIPTS}
    available.update({script: set() for script in STANDALONE_SCRIPTS})
    # Existing Japanese and German catalogs require the complete published cohort.
    all_slugs = guide_slugs(load_rows()) - {EXACT_SCALE_SLUG}
    for script in COHORT_NAMES:
        if (available[script] != all_slugs or
                chart_artifacts(script) - {f"{EXACT_SCALE_SLUG}/index.html"} != expected_chart_artifacts(all_slugs) or
                not localized_handpan_101_href(script)):
            available[script] = set()
    # Plan the separate eight-page cohort from source before generating any HTML.
    if EXACT_SCALE_SLUG in guide_slugs(rows):
        copies = {script for script in ("en", *SCALE_PAGE_SCRIPTS) if has_localized_copy(EXACT_SCALE_SLUG, script)}
        if copies:
            missing = {"en", *SCALE_PAGE_SCRIPTS} - copies
            if missing:
                raise SystemExit(f"gen_scale_page: incomplete {EXACT_SCALE_SLUG} copy (missing {sorted(missing)})")
            for script in ("en", *SCALE_PAGE_SCRIPTS):
                copy = load_copy({"slug": EXACT_SCALE_SLUG, "kind": "new"}, script)
                fields = {"description", "lead_html", "progression_tail_html"}
                if script != "en":
                    fields |= {"title", "updated"}
                if script in STANDALONE_SCRIPTS:
                    fields.add("related_9_label")
                if (any(not isinstance(copy.get(key), str) or not copy[key].strip() for key in fields)
                        or not isinstance(copy.get("history_html"), list) or not copy["history_html"] or
                        any(not isinstance(paragraph, str) or not paragraph.strip() for paragraph in copy["history_html"])):
                    raise SystemExit(f"gen_scale_page: incomplete {EXACT_SCALE_SLUG} copy for {script}")
                if script != "en":
                    available[script].add(EXACT_SCALE_SLUG)
    return available


def chart_artifacts(script):
    charts = Path(SITE_DIR) / prefix(script) / "scales"
    return {path.relative_to(charts).as_posix() for path in charts.rglob("index.html") if path.is_file()}


def localized_links(script, avail):
    # While generating a cohort, direct local links to sibling pages in that build.
    # Keep public alternate metadata gated by discover().
    if script not in COHORT_NAMES or avail.get(script, set()) - {EXACT_SCALE_SLUG}:
        return avail
    slugs = guide_slugs(load_rows()) - {EXACT_SCALE_SLUG}
    if not all(has_localized_copy(slug, script) for slug in slugs):
        return avail
    return {**avail, script: slugs | avail.get(script, set())}


def neotone_chart_label(slug, script, avail):
    z = locale_labels(script)
    key = "hub_neotone_chart" if slug == NEOTONE_SLUG else "hub_serenity_chart"
    return z[key] if slug in avail[script] else z[key + "_fallback"]


def neotone_chart_href(slug, script, avail):
    chart_prefix = prefix(script) if slug in avail[script] else ""
    return f"/{chart_prefix}scales/{slug}/"


def neotone_chart_link(slug, script, avail, label=None):
    localized = slug in avail[script]
    language = "" if localized else ' hreflang="en"'
    label = label if localized and label is not None else neotone_chart_label(slug, script, avail)
    return '<a href="%s"%s>%s</a>' % (neotone_chart_href(slug, script, avail), language, esc(label))


def prefix(script):
    return "" if script == "en" else locale_labels(script)["dir"] + "/"


def embed_scale_link(slug, script="en"):
    if slug not in EMBED_CATALOG_SLUGS:
        return ""
    label = "Embed this scale" if script == "en" else locale_labels(script)["cta_embed"]
    query = "" if script == "en" else f"?lang={script}"
    return '<p><a href="/embed/v1/preview/%s#catalog=%s">%s</a></p>\n' % (query, slug, esc(label))


def hreflang(rel, scripts):
    if not scripts:
        return ""
    pairs = [("en", SITE + rel)] + [(sc, SITE + prefix(sc) + rel) for sc in scripts] + [("x-default", SITE + rel)]
    return "".join('<link rel="alternate" hreflang="%s" href="%s">\n' % pair for pair in pairs)


def share_images(required=False):
    if not SHARE_IMAGE_MANIFEST.exists() and not required:
        return {}
    manifest = json.loads(SHARE_IMAGE_MANIFEST.read_text(encoding="utf-8"))
    images = manifest["images"]
    if manifest["version"] != 1 or set(images) != SHARE_IMAGE_SLUGS:
        raise ValueError("share images require the complete public guide cohort")
    for slug, image in images.items():
        digest = image["sha256"]
        path = f"scales/og/{slug}.{digest[:16]}.png"
        if (not re.fullmatch(r"[0-9a-f]{64}", digest) or image["asset"] != path or
                (image["width"], image["height"]) != (1200, 630) or
                not isinstance(image["alt"], str) or not image["alt"].strip()):
            raise ValueError(f"invalid share image metadata for {slug}")
    return images


SHARE_IMAGE_LOCALES = {"en": "", "de": "de", "ja": "ja", "zh-Hant": "zh-hant", "zh-Hans": "zh-hans"}
SHARE_IMAGE_ALT = Path(ROOT) / "tools" / "share_image_alt.json"


@functools.lru_cache(maxsize=1)
def share_image_alt_copy():
    copy = json.loads(SHARE_IMAGE_ALT.read_text(encoding="utf-8"))
    if set(copy) != set(SHARE_IMAGE_LOCALES):
        raise ValueError("share image alt requires every public guide locale")
    for lang, images in copy.items():
        if set(images) != SHARE_IMAGE_SLUGS or any(not isinstance(value, str) or not value.strip()
                                                   for value in images.values()):
            raise ValueError(f"incomplete share image alt text for {lang}")
    return copy


def share_image_metadata(image, slug, script):
    return (
        ("property", "og:image", SITE + image["asset"]),
        ("property", "og:image:type", "image/png"),
        ("property", "og:image:width", str(image["width"])),
        ("property", "og:image:height", str(image["height"])),
        ("property", "og:image:alt", share_image_alt_copy()[script][slug]),
        ("name", "twitter:card", "summary_large_image"),
    )


def share_image_tags(image, slug, script):
    return [f'<meta {attr}="{key}" content="{esc(value)}">\n'
            for attr, key, value in share_image_metadata(image, slug, script)]


class ShareImageHead(HTMLParser):
    HEAD_TEXT = {"title", "style", "script", "noscript", "noframes"}
    HEAD_VOID = {"base", "basefont", "bgsound", "link", "meta"}

    def __init__(self):
        super().__init__()
        self.in_head = False
        self.head_closed = False
        self.template_depth = 0
        self.head_text = None
        self.tags = []

    def handle_starttag(self, tag, attrs):
        if self.head_closed or self.head_text:
            return
        if self.template_depth:
            if tag == "template":
                self.template_depth += 1
            elif tag in self.HEAD_TEXT:
                self.head_text = tag
            return
        if not self.in_head:
            self.in_head = tag == "head"
            self.head_closed = tag not in ("html", "head")
            return
        if tag in self.HEAD_TEXT:
            self.head_text = tag
        elif tag == "template":
            self.template_depth = 1
        elif tag == "meta":
            self.collect_meta(attrs)
        elif tag not in self.HEAD_VOID and tag not in ("html", "head"):
            self.head_closed = True

    def handle_startendtag(self, tag, attrs):
        # In HTML a slash on a non-void start tag does not close the element.
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if self.head_text:
            if self.head_text == tag:
                self.head_text = None
        elif self.template_depth:
            if tag == "template":
                self.template_depth -= 1
        elif tag in ("head", "body", "html", "br"):
            self.head_closed = True

    def handle_data(self, data):
        if not self.head_text and not self.template_depth and data.strip(" \t\r\n\f"):
            self.head_closed = True

    def collect_meta(self, attrs):
        relevant = [(name, value) for name, value in attrs if name in ("property", "name", "content")]
        keys = []
        for name, value in relevant:
            key = (value or "").lower()
            if name == "property" and (key == "og:image" or key.startswith("og:image:")):
                keys.append((name, value))
            elif name == "name" and key == "twitter:card":
                keys.append((name, value))
        if not keys:
            return
        attributes = dict(relevant)
        if len(attributes) != len(relevant) or len(keys) != 1:
            raise ValueError("ambiguous share image metadata attributes")
        name, key = keys[0]
        self.tags.append((name, key, attributes.get("content")))


def preflight_share_images():
    images = share_images(required=True)
    for script, directory in SHARE_IMAGE_LOCALES.items():
        for slug, image in images.items():
            page = Path(SITE_DIR) / directory / "scales" / slug / "index.html"
            if not page.is_file():
                raise ValueError(f"missing localized share image guide {page}")
            head = ShareImageHead()
            try:
                head.feed(page.read_text(encoding="utf-8"))
                head.close()
            except ValueError as error:
                raise ValueError(f"invalid share image metadata in {page}: {error}") from error
            # Crawler precedence depends on the order and count of the metadata.
            if head.tags != list(share_image_metadata(image, slug, script)):
                raise ValueError(f"share image metadata is missing or stale in {page}")
    return 0


def head(title, description, og_description, url, theme, brand=True, script="en", alternates="", share_slug=None):
    zh = script != "en"
    out = ['<!doctype html>\n<html lang="%s">\n<head>\n<meta charset="utf-8">\n'
           '<meta name="viewport" content="width=device-width, initial-scale=1">\n' % script]
    if zh:
        out.append('<meta http-equiv="content-language" content="%s">\n' % script)
    if script in CHINESE_SCRIPTS:
        out.append('<meta name="applicable-device" content="pc,mobile">\n')
    out.append("<title>%s</title>\n" % esc(title))
    out.append('<meta name="description" content="%s">\n' % html.escape(description))
    out.append('<link rel="canonical" href="%s">\n' % url)
    out.append(alternates)
    out.append('<meta property="og:type" content="website">\n<meta property="og:url" content="%s">\n' % url)
    out.append('<meta property="og:title" content="%s">\n' % html.escape(title))
    out.append('<meta property="og:description" content="%s">\n' % html.escape(og_description))
    if brand:
        image = share_images().get(share_slug) if share_slug in SHARE_IMAGE_SLUGS else None
        if image:
            out.extend(share_image_tags(image, share_slug, script))
        else:
            out.append('<meta property="og:image" content="%sog.png">\n' % SITE)
        out.append('<meta property="og:site_name" content="Handpan Theory">\n')
    out.append('<meta name="theme-color" content="%s">\n' % theme)
    if zh:
        out.append('<link rel="stylesheet" href="/fonts/fonts.css">\n')
        return out
    out.append('<link rel="preconnect" href="https://fonts.googleapis.com">\n'
               '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
               '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Marcellus&family='
               'Bitter:wght@400;600&family=Nunito+Sans:wght@400;600;700&display=swap">\n')
    return out


def zh_css(css, script):
    labels = locale_labels(script)
    sans = labels["stack"]
    serif = labels.get("serif_stack", sans)
    css = (css.replace('"Nunito Sans",system-ui,sans-serif', '"Nunito Sans",%s,system-ui,sans-serif' % sans)
              .replace("Marcellus,serif", "Marcellus,%s,serif" % serif))
    if script == "ja":
        css += "h1{text-wrap:balance}\n"
    if script == "de":
        css += "h1,h2,p,li{hyphens:auto}\n"
    return css


@functools.lru_cache(maxsize=1)
def custom_scale_copy():
    copy = json.loads(CUSTOM_SCALE_COPY.read_text(encoding="utf-8"))
    if set(copy) != set(CUSTOM_SCALE_ROUTES):
        raise SystemExit("gen_scale_page: the custom scale guide requires all eight locale copies")
    fields = set(copy["en"])
    for lang, text in copy.items():
        if set(text) != fields or any(not isinstance(value, str) or not value.strip() for value in text.values()):
            raise SystemExit(f"gen_scale_page: incomplete custom scale guide copy for {lang}")
    return copy


def custom_scale_hub_link(script):
    href, _ = CUSTOM_SCALE_ROUTES[script]
    return '<p><a href="%s">%s</a></p>\n' % (href, esc(custom_scale_copy()[script]["hub_link"]))


def hub_page(rows=None, script="en", avail=None):
    rows = rows or load_rows()
    avail = avail if avail is not None else discover(rows)
    scripts = [sc for sc in SCRIPTS if avail.get(sc)]
    if script != "en":
        links = localized_links(script, avail)
        return hub_page_zh([r for r in rows if r["slug"] in links[script]], script, scripts, links)
    url = SITE + "scales/"
    title = "Handpan scale chord charts"
    description = ("Handpan chord charts for %d scales, grouped by sound, with the notes to play for each chord."
                   % len(rows))
    out = head(title, description, description, url, BG_LIGHT, alternates=hreflang("scales/", scripts))
    out.append("<style>\n" + INDEX_CSS_HEAD + "</style>\n")
    out.append("</head>\n<body>\n<main>\n")
    out.append('<header><p>%s</p>\n<h1>%s</h1>\n' % (LOCKUP, title))
    out.append('<p style="margin-top:8px">%s</p>\n</header>\n' % HUB_INTRO)
    out.append(custom_scale_hub_link(script))
    out.extend(hub_sections(rows, script))
    out.append('<p class="muted">Handpan Theory is free in your browser. Your scales stay on your device.</p>\n'
               "</main>\n</body>\n</html>\n")
    return "".join(out)


def esc(s):
    return html.escape(s, quote=False)


def zh_link_item(row, script, avail):
    z = locale_labels(script)
    href = "/" + prefix(script) + "scales/%s/" % row["slug"] if row["slug"] in avail[script] else "/scales/%s/" % row["slug"]
    return '<li><a href="%s">%s</a></li>' % (href, esc(z["related_link"].format(name=row["name"])))


def hub_page_zh(rows, script, scripts, avail):
    z = locale_labels(script)
    url = SITE + prefix(script) + "scales/"
    title = z["hub_title"]
    description = z["hub_description"].format(n=len(rows))
    out = head(title, description, description, url, BG_LIGHT, script=script, alternates=hreflang("scales/", scripts))
    out.append("<style>\n" + zh_css(INDEX_CSS_HEAD, script) + "</style>\n")
    out.append("</head>\n<body>\n<main>\n")
    out.append('<header><p>%s</p>\n<h1>%s</h1>\n' % (localized_lockup(script, z["home_aria"]), esc(title)))
    out.append('<p style="margin-top:8px">%s</p>\n<p class="muted" style="margin-top:6px">%s</p>\n</header>\n'
               % (esc(z["hub_intro"]), esc(z["not_steel"])))
    out.append(custom_scale_hub_link(script))
    out.extend(hub_sections(rows, script, avail))
    out.append('<p class="muted">%s</p>\n</main>\n</body>\n</html>\n' % esc(z["footer"]))
    return "".join(out)


SIMPLIFIED_ONLY = "阶进级灵钢乐调声这个对门书发应们时间图单线种与为"
TRADITIONAL_ONLY = "階進級靈鋼樂調聲這個對門書發應們時間圖單線種與為"


def script_impurities(text, script):
    other = SIMPLIFIED_ONLY if script == "zh-Hant" else TRADITIONAL_ONLY
    return sorted({c for c in text if c in other})


def notes_line(fields, bottom_label="Bottom shell", ding_label="ding", punct=(", ", ". ", ": ")):
    entries = list(fields.values())
    ding = [f for f in entries if f[3] == "ding"][0]
    top = sorted((f for f in entries if f[3] not in ("ding", "bottom")), key=lambda f: f[2])
    bottom = sorted((f for f in entries if f[3] == "bottom"), key=lambda f: f[2])
    line = "%s%s %s%s%s" % (ding[0], ding[1], ding_label, punct[0], " ".join("%s%s" % (f[0], f[1]) for f in top))
    if bottom:
        line += punct[1] + bottom_label + punct[2] + " ".join("%s%s" % (f[0], f[1]) for f in bottom)
    return line


PROGRESSION_FRAME = """.prog{isolation:isolate;--bg:#0f0e0b;--fg:#f6f4ed;--muted:#a9a39a;--s:#1a1814;--h:#3a352d;--t:#44e0d8;--r:@DARK@}.prog::before{content:"";position:absolute;top:-12px;bottom:-14px;left:50%;width:min(calc(100% + 20px),448px);transform:translateX(-50%);z-index:-1;border-radius:12px;background:var(--bg)}"""


CSS_HEAD = """:root{color-scheme:light;--bg:#f6f4ed;--fg:#242424;--muted:#5e5850;--s:#ffffff;--h:#8a847b;--t:#242424;--act:#6756b5;--r:@LIGHT@}
body{background:var(--bg);color:var(--fg);font-family:"Nunito Sans",system-ui,sans-serif;font-size:16px;line-height:1.5;margin:0;padding:20px 16px 48px}
main{max-width:1080px;margin:0 auto;display:flex;flex-direction:column;gap:28px}
h1{font-family:Marcellus,serif;font-weight:400;font-size:clamp(30px,7vw,44px);margin:0;line-height:1.15}
h2{font-family:Marcellus,serif;font-weight:400;font-size:26px;margin:0;color:var(--r)}
p{margin:0;max-width:66ch}
.muted{color:var(--muted);font-size:14px}
section.scale{border-top:2px solid var(--r);padding-top:16px;display:flex;flex-direction:column;gap:12px}
section.plain h2,section.history h2{color:var(--fg);font-size:20px;margin:0 0 4px}
.slot{width:100%;display:flex;flex-direction:column;align-items:center}
.ctas{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.open{align-self:flex-start;background:var(--act);color:#fff;border:1px solid var(--act);text-decoration:none;font-weight:700;letter-spacing:.06em;font-size:14px;border-radius:12px;padding:11px 15px}
.open.ghost{background:var(--s);color:var(--act);border-color:var(--h)}
""" + PROGRESSION_FRAME + """
ol{margin:0;padding-left:20px;max-width:66ch}
dl.who{margin:8px 0 0;display:grid;grid-template-columns:max-content 1fr;gap:2px 10px}
dl.who dt{font-weight:700}
dl.who dd{margin:0}
a{color:var(--act);font-weight:600;text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:3px}
a.open{text-decoration:none}
a:hover{text-decoration-thickness:2.5px}
a.brand{display:block;width:fit-content;max-width:100%;text-decoration:none}
a.brand img{display:block;height:64px;width:auto;max-width:100%}
a:focus-visible{outline:2px solid var(--t);outline-offset:2px;border-radius:2px}
ul.rel{list-style:none;margin:0;padding:0}
ul.rel li{border-bottom:1px solid #cfc8ba}
ul.rel a{display:flex;align-items:center;min-height:44px}
section.related h2,section.group h2{color:var(--fg);font-size:20px;margin:0 0 4px}
"""

with open(os.path.join(ROOT, "src", "engine", "swipe.js"), encoding="utf-8") as _f:
    SWIPE_MODULE = _f.read().rstrip("\n")

SWIPE_CONSTANTS = {
    k: (float(v) if "." in v else int(v))
    for k, v in zip(
        ("COMMIT", "FLING", "WINDOW", "SLOP"),
        re.search(r"const SWIPE_COMMIT_PX = (\d+), SWIPE_FLING_PX_MS = ([\d.]+), "
                  r"SWIPE_FLING_WINDOW_MS = (\d+), SWIPE_SLOP_PX = (\d+);", SWIPE_MODULE).groups())
}

SWIPE_DRIVER_TEMPLATE = """(function(){
var W=HPE.swipe,U=W.xf,abs=Math.abs,P=document.querySelector(".prog"),C=P.querySelector(".cards"),R=[...P.querySelectorAll("input[name=step]")],S=[...C.children],n=R.length,d,o,t,z,w,m=matchMedia("(prefers-reduced-motion:reduce)");
if(n<2)return;
var H=S.map(s=>s.querySelector(".cardhost")),F=H.map(h=>h.shadowRoot.querySelector(".flip")),Q=()=>R.findIndex(r=>r.checked),L=(e,f,a)=>C.addEventListener(e,f,a),
A=(e,a,b,ms,ez,fill)=>e.animate([{transform:a},{transform:b}],{duration:ms,easing:ez,fill}),
T=e=>e.style.transform="",
B=(k,x)=>{T(H[k]);m.matches||A(H[k],U(-x),"none",W.BACK_MS,W.EASE)},
V=f=>{var c=f.nextElementSibling.children;c[0].ariaHidden=!f.checked;c[1].ariaHidden=f.checked},
N=@CHORD_NAMES@,
G=(k,u)=>(k+u+n)%n,
J=k=>{var g=document.activeElement;R[k].checked=1;F.forEach(f=>{f.checked=false;V(f)});if(P.contains(g))(g.type=="radio"?R[k]:F[k]).focus({preventScroll:1})},
Y=(k,u,x)=>{var j=G(k,u),f=A(H[k],U(x),U(-u*innerWidth),W.OUT_MS,W.OUT_EASE,"forwards");z=1;f.onfinish=()=>{J(j);f.cancel();z=0;A(H[j],"translate3d("+u*W.IN_PX+"px,0,0)","none",W.IN_MS,W.EASE)}};
P.classList.add("sw");
F.forEach(f=>{V(f);f.addEventListener("change",()=>V(f))});
S.forEach((s,i)=>{var c=s.querySelector(".step");@COUNTER@;c.role="status";s.querySelector(".nav").insertAdjacentHTML("beforebegin",'<div class="rail" aria-hidden="true">'+N.map((x,j)=>j==i?"<b>"+x+"</b>":x).join(" → ")+"</div>")});
L("pointerdown",e=>{o=0;clearTimeout(t);d=!z&&e.isPrimary&&!e.button&&e.clientX>20&&e.clientX<innerWidth-20&&{x:e.clientX,y:e.clientY,h:[[e.timeStamp,e.clientX]],e:H[Q()]}});
L("pointermove",e=>{if(!d)return;d.h.push([e.timeStamp,e.clientX]);var x=e.clientX-d.x;if(!d.m&&abs(x)>W.SLOP_PX&&abs(x)>=abs(e.clientY-d.y)){d.m=1;e.pointerType=="mouse"&&C.setPointerCapture(e.pointerId)}if(d.m)d.e.style.transform=U(x)});
L("pointercancel",()=>{d&&T(d.e);d=0});
L("pointerup",e=>{if(!d)return;var x=e.clientX-d.x,y=e.clientY-d.y,h=d.h,a=h.pop(),el=d.e,k=Q(),b=h.find(j=>a[0]-j[0]<=W.FLING_WINDOW_MS)||a;d=0;var r=W.releaseDecision({dx:x,dy:y,vx:(a[1]-b[1])/(a[0]-b[0])||0,moved:abs(x)>W.SLOP_PX||abs(y)>W.SLOP_PX,reducedMotion:m.matches});if(r.eatClick){o=1;t=setTimeout(()=>{o=0},350)}T(el);if(r.kind=="fly")Y(k,r.dir,x);else if(r.kind=="spring")B(k,-x);else if(r.dir)J(G(k,r.dir))});
L("wheel",e=>{if(e.ctrlKey)return;var k=Q(),u=e.deltaMode,q=u?u==1?16:innerHeight:1,x=e.deltaX*q,a;if(w&&W.wheelTrack(w,abs(x))&&w.f){clearTimeout(w.t);w=0}a=w||(w={s:0,f:0,hi:0,lo:1/0});clearTimeout(a.t);a.t=setTimeout(()=>{w=0;a.a==1&&!a.f&&!z&&B(k,a.s)},160);if(!a.a&&(x||e.deltaY))a.a=abs(x)>abs(e.deltaY*q)?1:2;if(a.a!=1)return;e.preventDefault();if(a.f||z)return;a.s+=x;if(abs(a.s)>80){a.f=1;a.lo=1/0;u=a.s>0?1:-1;T(H[k]);if(m.matches)J(G(k,u));else Y(k,u,-a.s)}else if(!m.matches)H[k].style.transform=U(-a.s)},{passive:0});
L("click",e=>{if(o){o=0;e.preventDefault()}},1);
L("keydown",e=>{var s={ArrowRight:1,ArrowLeft:-1}[e.key];if(s&&!z&&e.target.classList.contains("cardhost")){e.preventDefault();J(G(Q(),s))}});
})();"""

def progression_driver(chord_names_js, counter_js):
    return SWIPE_DRIVER_TEMPLATE.replace("@CHORD_NAMES@", chord_names_js).replace("@COUNTER@", counter_js)


# Preserve the shipped English output. Translated labels are independent of
# the chord text, and the checked step's position already exists in the markup.
SWIPE_DRIVER = progression_driver(
    'R.map(r=>r.getAttribute("aria-label").replace(/^.*?: /,""))',
    'c.textContent=i+1+" / "+n;c.ariaLabel="Chord "+(i+1)+" of "+n',
)
SWIPE_JS = SWIPE_MODULE + "\n" + SWIPE_DRIVER
# Reserve room for reciprocal hreflang in the two Neotone pages while keeping
# the original page-size caps. The shared script starts with a block comment.
NEOTONE_SWIPE_JS = "\n".join(
    line.lstrip() for line in re.sub(r"\A/\*.*?\*/\s*", "", SWIPE_JS, count=1, flags=re.S).splitlines()
)
ZH_SWIPE_JS = SWIPE_MODULE + "\n" + progression_driver(
    'H.map(h=>h.shadowRoot.querySelector(".fname").textContent'
    '.replace(/[&<>]/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[x])))',
    'c.ariaLabel=c.textContent;c.textContent=i+1+" / "+n',
)

INDEX_CSS_HEAD = """:root{color-scheme:light;--bg:#f6f4ed;--fg:#242424;--muted:#5e5850;--act:#6756b5;--r:#242424}
body{background:var(--bg);color:var(--fg);font-family:"Nunito Sans",system-ui,sans-serif;font-size:16px;line-height:1.5;margin:0;padding:20px 16px 48px}
main{max-width:1080px;margin:0 auto;display:flex;flex-direction:column;gap:28px}
h1{font-family:Marcellus,serif;font-weight:400;font-size:clamp(30px,7vw,44px);margin:0;line-height:1.15}
h2{font-family:Marcellus,serif;font-weight:400;font-size:24px;margin:0;color:var(--r)}
p{margin:0;max-width:66ch}
.muted{color:var(--muted);font-size:14px}
a{color:var(--act);font-weight:600;text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:3px}
a:hover{text-decoration-thickness:2.5px}
a.brand{display:block;width:fit-content;max-width:100%;text-decoration:none}
a.brand img{display:block;height:64px;width:auto;max-width:100%}
a:focus-visible{outline:2px solid #242424;outline-offset:2px;border-radius:2px}
ul.rel{list-style:none;margin:0;padding:0;max-width:640px}
ul.rel li{display:flex;align-items:center;gap:12px;border-bottom:1px solid #cfc8ba}
ul.rel a{display:flex;align-items:center;min-height:44px}
ul.rel a:first-child{flex:1;min-width:0}
ul.rel .practice-link{box-sizing:border-box;justify-content:center;min-width:44px;max-width:120px;padding:8px 15px;
  border:1px solid #8a847b;border-radius:12px;color:var(--fg);background:#fff;text-decoration:none;
  font-size:14px;font-weight:700;letter-spacing:.06em;white-space:nowrap}
ul.rel .practice-link:hover{border-color:var(--fg)}
ul.rel .practice-link:active{background:var(--bg)}
ul.rel .practice-link:focus-visible{border-radius:12px}
section.group h2{margin:0 0 4px}
"""

CUSTOM_SCALE_CSS = """main{gap:clamp(26px,5vw,58px)}
.guide-intro h1{font-size:clamp(32px,6vw,58px);text-wrap:balance}
.guide-lead{margin:16px 0 22px;color:var(--muted);font-size:1.125rem}
.guide-cta{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;box-sizing:border-box;padding:8px 17px;border:1px solid var(--act);border-radius:12px;background:var(--act);color:#fff;text-align:center;text-decoration:none}
.guide-cta:hover{background:#534494;border-color:#534494}
.guide-player{max-width:500px;margin-top:24px}
.guide-player .prog{margin:24px 6px 30px}
.guide-player .slot{width:100%;flex-direction:column;align-items:center}
.guide-section{border-top:1px solid #cfc8ba;padding-top:22px}
.guide-section h2{margin:0 0 9px}
.guide-section p,.guide-section ol,.guide-listing{max-width:68ch}
.guide-section ol{margin:0;padding-inline-start:1.35em}
.guide-section li+li{margin-top:.65em}
.guide-listing{margin:0;padding:12px 16px;background:#ebe6db;border-radius:12px;overflow-wrap:anywhere}
.guide-sell-action{margin-top:14px}
.guide-sell-return{margin-top:8px}
.guide-listing-example{margin:20px 0 0;max-width:360px}
.guide-listing-example img{display:block;width:100%;height:auto;border-radius:12px}
.guide-listing-example figcaption{margin-top:6px;font-size:.875rem}
.guide-sell-link{margin:22px 0 5px}
.guide-listing-heading{margin-top:14px;margin-bottom:6px;font-weight:700}
.guide-example-link{display:inline-flex;align-items:center;min-width:44px;min-height:44px;margin-top:5px}
.guide-listing-link{display:block;inline-size:fit-content;max-inline-size:100%;min-height:44px;margin-top:5px;overflow-wrap:anywhere}
.guide-languages{border-top:1px solid #cfc8ba;padding-top:13px}
.guide-languages ul{display:flex;flex-wrap:wrap;gap:0 13px;list-style:none;margin:0;padding:0}
.guide-languages a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px}
.guide-languages [aria-current=page]{color:var(--fg);text-decoration:none}
@media(max-width:700px){.guide-lead{margin:12px 0 18px}}
"""


def custom_scale_page(lang, copy, row, data):
    path, _ = CUSTOM_SCALE_ROUTES[lang]
    title = copy["heading"] + " | Handpan Theory"
    url = SITE + path[1:]
    alternates = [(code, SITE + route[1:]) for code, (route, _) in CUSTOM_SCALE_ROUTES.items()]
    alternates.append(("x-default", SITE + CUSTOM_SCALE_ROUTES["en"][0][1:]))
    alt_html = "".join(f'<link rel="alternate" hreflang="{code}" href="{href}">\n' for code, href in alternates)
    out = head(title, copy["description"], copy["description"], url, BG_LIGHT, script=lang, alternates=alt_html)
    structured = {"@context": "https://schema.org", "@type": "WebPage", "url": url,
                  "name": copy["heading"], "description": copy["description"], "inLanguage": lang}
    out.append('<script type="application/ld+json">' + json.dumps(structured).replace("<", "\\u003c") + '</script>\n')
    css = INDEX_CSS_HEAD + CUSTOM_SCALE_CSS + PROGRESSION_FRAME.replace("@DARK@", row["accent_dark"]) + "\n" + CSS_EXTRA
    out.append("<style>\n" + (zh_css(css, lang) if lang in SCRIPTS else css) + "</style>\n")
    entry = html.escape(custom_scale_guide_entry_href(lang))
    share_href = html.escape(SITE + "#s=" + data["share"])
    player_labels = {**copy, "card_copy_lang": "en"} if lang != "en" else copy
    practice_href = f'{entry}#s={html.escape(data["share"])}'
    out.extend((
        '</head>\n<body>\n<main>\n',
        '<header>' + localized_lockup(lang, copy["home"]) + '</header>\n',
        '<section class="guide-hero" aria-labelledby="guide-title"><div class="guide-intro">\n',
        f'<h1 id="guide-title">{esc(copy["heading"])}</h1>\n<p class="guide-lead">{esc(copy["lead"])}</p>\n',
        f'<a class="guide-cta" href="{entry}#add">{esc(copy["add"])}</a></div></section>\n',
        f'<section class="guide-section" aria-labelledby="guide-practice"><h2 id="guide-practice">{esc(copy["practice"])}</h2>\n<ol>\n',
        "".join(f'<li>{esc(copy[step])}</li>\n' for step in ("enter", "arrange", "play")),
        '</ol>\n<div class="guide-player">\n',
        f'<h3>{esc(copy["player_heading"])}</h3><p>{esc(copy["player_hint"])}</p>\n',
        progression_html(row, data, player_labels),
        f'<a class="guide-example-link" href="{practice_href}">{esc(copy["open_sample"])}</a></div></section>\n',
        f'<section class="guide-section" aria-labelledby="guide-sell"><h2 id="guide-sell">{esc(copy["sell"])}</h2>\n',
        f'<p>{esc(copy["listing_intro"])}</p>\n<ol>\n',
        "".join(f'<li>{esc(copy[step])}</li>\n' for step in ("listing_enter", "listing_download", "listing_add")),
        '</ol>\n',
        f'<p class="guide-sell-action"><a class="guide-cta" href="{entry}#add">{esc(copy["listing_map"])}</a></p>\n',
        f'<p class="guide-sell-return">{esc(copy["listing_return"])}</p>\n',
        '<figure class="guide-listing-example">\n',
        f'<img src="/brand/d-kurd-10-listing.png" width="1200" height="1200" loading="lazy" alt="{esc(copy["listing_alt"])}">\n',
        f'<figcaption>{esc(copy["listing_caption"])}</figcaption>\n</figure>\n',
        f'<h3 class="guide-sell-link">{esc(copy["playable_heading"])}</h3>\n',
        f'<p>{esc(copy["playable_copy"])}</p>\n<p class="guide-listing-heading">{esc(copy["listing_heading"])}</p>\n',
        f'<blockquote class="guide-listing">{esc(copy["listing"])}<br>\n',
        f'<a class="guide-listing-link" href="{share_href}">{share_href}</a></blockquote></section>\n',
        f'<nav class="guide-languages" aria-label="{html.escape(copy["languages"])}"><ul>\n',
    ))
    for code, (href, endonym) in CUSTOM_SCALE_ROUTES.items():
        current = ' aria-current="page"' if code == lang else ""
        out.append(f'<li><a href="{href}" hreflang="{code}" lang="{code}"{current}>{esc(endonym)}</a></li>\n')
    out.append('</ul></nav>\n<script>' + ZH_SWIPE_JS + '</script>\n</main>\n</body>\n</html>\n')
    return "".join(out)


def custom_scale_pages():
    copy = custom_scale_copy()
    row = next(row for row in load_rows() if row["slug"] == CUSTOM_SCALE_EXAMPLE_SLUG)
    reference = engine([row])["rows"][row["slug"]]
    fields = sorted(reference["fields"].items(), key=lambda field: int(field[0]))
    notes = [pitch + str(octave) for _, (pitch, octave, *_) in fields]
    seed = f"({notes[0]}) " + " ".join(notes[1:])
    snapshot = dict(row, slug="custom-scale-example", deck=None, typed=row["name"], seed=seed)
    data = engine([snapshot])["rows"][snapshot["slug"]]
    if any(data[key] != reference[key] for key in ("fields", "count", "colors", "cards")):
        raise SystemExit("gen_scale_page: custom guide snapshot differs from the D Kurd 10 player")
    return {route[1:] + "index.html": custom_scale_page(lang, copy[lang], row, data)
            for lang, (route, _) in CUSTOM_SCALE_ROUTES.items()}


CSS_EXTRA = """.prog{--w:min(420px,max(288px,88vw),100%);position:relative;margin-bottom:28px}
@media(orientation:landscape) and (max-height:520px){.prog{--w:min(322px,100%)}}
.prog>input{-webkit-appearance:none;appearance:none;position:absolute;bottom:0;left:calc(50% - 28px);width:56px;height:44px;opacity:0;margin:0;z-index:1;pointer-events:none;cursor:pointer;-webkit-tap-highlight-color:transparent;scroll-margin-top:min(480px,calc(100vh - 44px));scroll-margin-top:min(480px,calc(100svh - 44px))}
.prog>input:checked+input{left:auto;right:calc((100% - var(--w))/2);pointer-events:auto}
.prog>input:has(+input:checked){left:calc((100% - var(--w))/2);pointer-events:auto}
#p1:checked~input:last-of-type{left:calc((100% - var(--w))/2);pointer-events:auto}
.prog:has(>input:last-of-type:checked)>#p1{left:auto;right:calc((100% - var(--w))/2);pointer-events:auto}
.prog .nav label{pointer-events:none}
.prog .cards{width:var(--w);margin:auto}
.prog.sw .cards{touch-action:pan-y;-webkit-user-select:none;user-select:none}
.rail{margin-top:6px;max-width:100%;overflow:hidden;white-space:nowrap;font:clamp(20px,5vw,28px)/1.3 Marcellus,serif;letter-spacing:.02em;color:var(--muted)}
.rail b{font-weight:400;color:var(--fg);text-decoration:underline var(--r);text-underline-offset:3px}
.prog .slot{display:none;gap:8px}
.prog .step{order:1;font-weight:700;font-size:12px;letter-spacing:.08em;color:var(--muted);padding:0 5px}
.prog .nav{order:2;display:flex;justify-content:space-between;width:100%}
.prog .nav label,.prog .nav span{width:56px;height:44px;box-sizing:border-box}
.prog .nav label{cursor:pointer;font-size:0;line-height:42px;text-align:center;color:var(--fg);background:var(--s);border:1px solid var(--h);border-radius:12px}
.nav label::before{font-size:18px;content:"\\2192"}
.nav label:first-child::before{content:"\\2190"}
#p1:checked~.cards .slot:nth-child(1),#p2:checked~.cards .slot:nth-child(2),#p3:checked~.cards .slot:nth-child(3){display:flex}
#p1:focus-visible~.cards .slot:nth-child(1),#p2:focus-visible~.cards .slot:nth-child(2),#p3:focus-visible~.cards .slot:nth-child(3){outline:2px solid var(--t);outline-offset:2px}
"""

# As in the practice card, the 3.2px accent overlays the face and takes no
# layout space. The inset shadow keeps the static, repeated CSS within budget.
CARD_CSS = """:host{display:block;width:100%%;--root:%(root)s;--ga:%(frame)s;--ui:"Nunito Sans",system-ui,sans-serif}
.wrap{display:block;position:relative;perspective:1400px;cursor:pointer;min-height:44px}
.flip{position:absolute;inset:0;width:100%%;height:100%%;opacity:0;margin:0;cursor:pointer;z-index:1}
.inner{display:grid;aspect-ratio:63/87;transition:transform .45s cubic-bezier(.2,.7,.25,1);transform-style:preserve-3d}
.flip:checked+.inner{transform:rotateY(180deg)}
.flip:focus-visible+.inner{outline:3px solid var(--root);outline-offset:3px;border-radius:12px}
@media(prefers-reduced-motion:reduce){.inner{transition:none}}
.face{grid-area:1/1;display:flex;flex-direction:column;backface-visibility:hidden;-webkit-backface-visibility:hidden;overflow:hidden;background:#fff;color:#242424;border-radius:12px;box-shadow:0 12px 34px rgba(0,0,0,.5), 0 2px 8px rgba(0,0,0,.4),inset 0 0 0 3.2px var(--ga)}
.front{transform:rotateY(180deg)}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;padding:11px 13px 0}
.l{font:600 9px/1.5 var(--ui);letter-spacing:.12em}
.num{color:#757575;font-weight:400}
.deg{color:var(--root);letter-spacing:.06em}
.r{font:600 8px/1.3 var(--ui);letter-spacing:.11em;text-align:right;max-width:55%%;text-transform:uppercase}
.prompt,.diagwrap{flex:1;display:flex;align-items:center;justify-content:center}
.prompt{padding:0 16px 26px}
.fname{font-family:Marcellus,serif;color:#545454;line-height:.95;text-align:center}
.fname sup{font-size:.5em;vertical-align:.55em}
.diagwrap{min-height:0;padding:2px 6px 0}
.diagwrap svg{width:100%%;height:100%%;max-height:100%%}
.lines{padding:0 8px 13px;text-align:center;font:400 16px Bitter,serif;white-space:nowrap}
.notesline{font-size:clamp(12px,4.4vw,19px);line-height:1.25}
.numline{font-size:clamp(12px,4.2vw,18px);line-height:1.2}
.notesline sub{font-size:.62em}
.sepc{color:#75707c}"""

BADGE_CSS = '\n.badge{font:600 9px/1 var(--ui);letter-spacing:.14em;color:#E27005;margin-bottom:6px}'
SPREAD_NOTE = "Field positions are spaced evenly for reading; Neotone has not published this layout."
NEO_TABLE_CSS = """.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
table{width:100%;border-collapse:separate;border-spacing:0;margin-top:12px}
tbody{background:var(--s)}
tbody>tr:first-child>*{border-top:1px solid var(--h)}
th,td{padding:5px 3px;text-align:center;font-weight:400}
td{font:14px Bitter,serif;font-variant-numeric:tabular-nums;white-space:nowrap}
tbody tr:nth-child(3)>td{color:var(--muted)}
th[scope=rowgroup]{text-align:left;font-weight:700;padding:5px 8px 5px 10px}
.hk{display:block;color:var(--muted);font-size:12px;font-weight:400}
th[scope=col]{color:var(--muted);font-size:12px;font-weight:600}
th[scope=row]{text-align:left;color:var(--muted);font-size:13px;padding-left:10px;white-space:nowrap}
td[rowspan]{font:13px "Nunito Sans",sans-serif;color:var(--muted);text-align:center;white-space:normal;padding:5px 10px 5px 14px;vertical-align:middle;width:9em}
td[rowspan] .open{display:inline-flex;align-items:center;box-sizing:border-box;min-height:44px;letter-spacing:0;line-height:1.3;color:#fff}
.note td{font:12px "Nunito Sans",sans-serif;color:var(--muted);text-align:left;white-space:normal;padding:0 10px 8px}
@media (max-width:599px){table{display:block}
tbody{display:grid;grid-template-columns:repeat(10,1fr);border-radius:12px;padding:10px 8px 6px;margin-top:12px}
tbody>tr:first-child>*{border:0}
tr{display:contents}
th,td{padding:4px 0}
th[scope=rowgroup]{grid-area:1/1/2/6;padding:0 6px 6px 2px}
td[rowspan]{grid-area:1/6/2/11;width:auto;padding:0 2px 6px 0;text-align:center;font-size:13px}
th[scope=row]{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.nomut{display:none}
.note td{grid-column:1/-1;padding:6px 2px 0}
}
"""
PAN_TEXT_CSS = '\ntext{font-family:"Nunito Sans",sans-serif;text-anchor:middle}'


def card_answer(row, data, c, z=None):
    """Render the card header and complete answer body without a player wrapper."""
    deg = '&nbsp;<span class="deg">%s</span>' % esc(c["degree"]) if c["degree"] else ""
    # The selected language can mark the English-only card copy for pronunciation.
    card_copy_lang = z.get("card_copy_lang") if z else None
    card_copy_attr = ' lang="%s"' % html.escape(card_copy_lang) if card_copy_lang else ""
    badge = ""
    if c["bottom"]:
        badge = '<div class="badge"%s>%d BOTTOM NOTE%s</div>' % (card_copy_attr, c["bottom"], "S" if c["bottom"] > 1 else "")
    name = c["main"] + c["sup"]
    label = z["diagram_aria"].format(name=name, notes=c["notes"]) if z else name + " chord card"
    if not z and row["kind"] != "frozen":
        label += ": " + c["notes"]
    header = ('<div class="hdr"><div class="l">%s<br><span class="num">#%d</span>%s</div>'
              '<div class="r"%s>%s</div></div>') % (
        esc(data["name"]), c["n"], deg, card_copy_attr, esc(c["subtitle"])
    )
    answer = (
        '<div class="diagwrap" role="img" aria-label="%s">%s</div>'
        '<div class="lines">%s<div class="notesline">%s</div><div class="numline">%s</div></div>'
    ) % (html.escape(label), c["svg"], badge, c["notes_html"], c["numbers_html"])
    return header, header + answer


def chord_name_html(c):
    return esc(c["main"]) + ("<sup>" + esc(c["sup"]) + "</sup>" if c["sup"] else "")


def card_html(row, data, c, i, n, z=None):
    colors = data["colors"]
    css = CARD_CSS % {"root": colors["root"], "frame": colors["ga"]}
    if "profile" in row or row.get("exact_share"):
        css += PAN_TEXT_CSS
        svg = c["svg"].replace(' text-anchor="middle"', "").replace(' font-family="Nunito Sans, sans-serif"', "")
        if row["slug"] == SERENITY_SLUG and z is None:
            # HTML puts inline SVG in the SVG namespace without a declaration.
            # Omit the repeated declaration to keep Serenity within its page budget.
            svg = svg.replace(' xmlns="http://www.w3.org/2000/svg"', "", 1)
        c = dict(c, svg=svg)
    if c["bottom"]:
        css += BADGE_CSS
    # The stylesheet repeats for each card. Omit separators between closed rules
    # in the emitted HTML to leave space for reciprocal language links.
    css = css.replace("}\n", "}")
    header, answer = card_answer(row, data, c, z)
    name = c["main"] + c["sup"]
    flip = z["flip_aria"].format(name=name) if z else "Flip card: " + name
    name_html = chord_name_html(c)
    name_size = "clamp(34px,%gvw,%dpx)" % (min(19, 120 / len(name)), 64 if len(name) > 7 else 92)
    step = z["step"].format(i=i, n=n) if z else "Chord %d of %d" % (i, n)
    nav = '<label for="p%d">%s</label><label for="p%d">%s</label>' % (
        i - 1 or n, z["prev"] if z else "PREV", i % n + 1, z["next"] if z else "NEXT")
    return (
        '<div class="slot"><div class="step">%s</div>\n'
        '<div class="cardhost"><template shadowrootmode="open"><style>%s</style>'
        '<label class="wrap"><input type="checkbox" class="flip" aria-label="%s">'
        '<div class="inner"><div class="face front">%s<div class="prompt" style="font-size:%s"><div class="fname">%s</div></div></div>'
        '<div class="face back">%s</div>'
        '</div></label></template></div>\n'
        '<div class="nav">%s</div></div>\n'
    ) % (step, css, html.escape(flip), header, name_size, name_html, answer, nav)


def chord_names(data):
    return [c["main"] + c["sup"] for c in data["cards"]]


def progression_html(row, data, z=None):
    cards = data["cards"]
    count = len(cards)
    group = z["steps_aria"] if z else "Chord steps"
    step = z["step_aria"] if z else "Chord {i} of {n}: {name}"
    out = ['<div class="prog" role="radiogroup" aria-label="%s">\n' % html.escape(group)]
    for i, name in enumerate(chord_names(data), 1):
        label = step.format(i=i, n=count, name=name)
        out.append('<input type="radio" name="step" id="p%d"%s aria-label="%s">\n'
                   % (i, " checked" if i == 1 else "", html.escape(label)))
    out.append('<div class="cards">\n')
    for i, card in enumerate(cards, 1):
        out.append(card_html(row, data, card, i, count, z))
    out.append("</div></div>\n")
    return "".join(out)


def alternate_practice_html(row, alt, z=None, *, script="en"):
    if not row.get("alt_share") or not alt:
        return ""
    share = row["alt_share"]
    href = localized_app_href("/#s=" + alt["share"], script)
    link = '<a href="%s">%s</a>' % (html.escape(href), esc(share["name"]))
    prompt = z["alt_practice"].format(link=link) if z else "%s Open %s." % (share["lead"], link)
    return '<p class="muted">%s</p>\n' % prompt


def load_copy(row, script="en"):
    if "copy" in row and script == "en":
        return row["copy"]
    path = copy_path(row["slug"], script)
    if not os.path.exists(path):
        raise SystemExit("gen_scale_page: %s has no copy: add %s" % (row["slug"], os.path.relpath(path, SITE_DIR)))
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def spread_cells(name, notes, given=None):
    ns = notes.split()
    ding = given or "-"
    if not given and re.match(r"[A-G][#b]?\d$", name.split()[0]) and name.split()[0] == ns[0]:
        ding = ns.pop(0)
    top, m = ns[:9], ns[9:]
    mut = ["-"] * 9
    for i, n in enumerate(m):
        mut[int((i + 0.5) * 9 / len(m))] = n
    return ding, top, mut


def midi_of(note):
    m = re.match(r"([A-G])([#b]?)(\d)$", note)
    return 12 * (int(m.group(3)) + 1) + {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[m.group(1)] + {"": 0, "#": 1, "b": -1}[m.group(2)]


def spread_default(d):
    if "notes" not in d:
        return d
    ding, top, mut = spread_cells(d["name"], d["notes"], d.get("ding"))
    if ding == "-":
        return d
    placed = [m for m in mut if m != "-"]
    seed = "(%s) %s %s" % (ding, " ".join(top), " ".join("[%s]" % m for m in placed))
    amap = ["r%d" % midi_of(n) for n in top] + [None if m == "-" else "b%d" % midi_of(m) for m in mut]
    return dict(d, seed=seed, typed=d["name"], palette=1, profile={"id": "paired", "rev": 2, "map": amap})


def default_tbody(d, link, script="en"):
    z = locale_labels(script) if script != "en" else None
    cells = lambda vals: "".join("<td>%s</td>" % esc(c) for c in vals)
    heads = "".join('<th scope="col">%s</th>' % esc(h) for h in
                    [z["ding"] if z else "Ding"] + [str(i) for i in range(1, 10)])
    out = []
    spread = "notes" in d
    ding, top, mut = spread_cells(d["name"], d["notes"], d.get("ding")) if spread else (d["ding"], d["main"], d["mutant"] or ["-"] * 9)
    linked = d["name"] in link
    cta = esc(z["neo_unpublished"] if z else "Layout not published")
    if linked:
        href = localized_app_href("/#s=" + link[d["name"]], script)
        label = z["cta"].format(name=d["name"]) if z else "Practice " + d["name"]
        cta = '<a class="open" href="%s">%s</a>' % (html.escape(href), esc(label))
    credit = d.get("hotkey") or d["credit"]
    if z and credit == "by Reo Matsumoto":
        credit = z["neo_reo_credit"]
    out.append('<tbody>\n<tr><th scope="rowgroup">%s<span class="hk">%s</span></th>%s<td rowspan="3">%s</td></tr>\n'
               % (esc(d["name"]), esc(credit), heads, cta))
    out.append('<tr><th scope="row">%s</th>%s</tr>\n' % (esc(z["neo_top"] if z else "Top Notes"), cells([ding] + top)))
    out.append('<tr%s><th scope="row">%s</th>%s</tr>\n'
               % (' class="nomut"' if not spread and not d["mutant"] else "",
                  esc(z["neo_mutant"] if z else "Mutant Notes"), cells(["-"] + mut)))
    if not linked:
        out.append('<tr class="note"><td colspan="12">%s</td></tr>\n' %
                   esc(z["neo_spread_note"] if z else SPREAD_NOTE))
    out.append("</tbody>\n")
    return "".join(out)


def neotone_table(heading, intro, defaults, shares, script):
    title = esc(heading)
    out = ['<section class="plain">\n<h2>%s</h2>\n<p>%s</p>\n'
           '<table>\n<caption class="vh">%s</caption>\n' % (title, esc(intro), title)]
    out.extend(default_tbody(d, shares, script) for d in defaults)
    out.append("</table>\n</section>\n")
    return "".join(out)


def defaults_html(row, shares, script="en"):
    z = locale_labels(script) if script != "en" else None
    heading = z["neo_factory"] if z else "Neotone factory scales"
    intro = (z["neo_factory_intro"] if z else
             "The Neotone One Mutant ships with nine scales on the DOME hotkeys. These are the factory defaults; "
             "your own layouts can differ. Field numbers run from the lowest side note (1) to the highest (9). "
             "The Mutant Notes row lists each scale's mutant notes.")
    return neotone_table(heading, intro, row["defaults"], {d["name"]: d["share"] for d in shares}, script)


def render(row, data, rows_by_slug, copy, alt=None, script="en", avail=None):
    if script != "en":
        return render_zh(row, data, rows_by_slug, copy, alt, script, avail)
    frozen = row["kind"] == "frozen"
    neo = "profile" in row
    single = row.get("single", False)
    updated = row.get("updated", UPDATED)
    name = row["name"]
    url = SITE + "scales/%s/" % row["slug"]
    cards = data["cards"]
    names = chord_names(data)
    triad = [c["degree"].lower() for c in cards] == ["i", "iv", "v"] or \
        all(c["degree"] and not c["sup"] for c in cards) and data["auto_pick"] == [c["n"] for c in cards]
    degs = [c["degree"] for c in cards]
    if frozen:
        card_phrase = "the i, iv and v chord cards"
    elif triad:
        deg_phrase = ", ".join(degs[:-1]) + " and " + degs[-1]
        card_phrase = "the %s chord cards" % deg_phrase
    else:
        card_phrase = "the three top-ranked chord cards"
    title = "%s handpan chords" % name
    description = ("%s handpan chords: %s (%s) with the notes to play, then practice the full set in the "
                   "free chord flashcard app.") % (name, card_phrase, ", ".join(names))
    if neo:
        description = ("%s handpan chords: three chord cards for a Neotone layout (%s) with the notes to play, "
                       "then practice the full set in the free chord flashcard app.") % (name, ", ".join(names))
    if single:
        description = ("%s handpan chords: three chord cards for this Neotone Mutant scale by Reo Matsumoto (%s), "
                       "then practice it free.") % (name, ", ".join(names))
    og_description = copy["og_description"] if frozen else description
    light, dark = row["accent_light"], row["accent_dark"]
    if row.get("exact_share"):
        description = og_description = copy["description"]
    cta = practice_href(row)
    alternates = ""
    if not frozen:
        avail = avail if avail is not None else discover(list(rows_by_slug.values()))
        alternates = hreflang("scales/%s/" % row["slug"], [sc for sc in SCALE_PAGE_SCRIPTS if row["slug"] in avail.get(sc, ())])
    out = head(title, description, og_description, url, light, brand=not frozen, alternates=alternates,
               share_slug=row["slug"])
    out.append("<style>\n" + CSS_HEAD.replace("@LIGHT@", light).replace("@DARK@", dark) + CSS_EXTRA
               + (NEO_TABLE_CSS if neo else "") + "</style>\n")
    if row["slug"] == SERENITY_SLUG:
        # Keep the fixed page budget while adding reciprocal locale links.
        out[-1] = out[-1].replace("}\n", "}")
    if not frozen:
        crumbs = [{"@type": "ListItem", "position": 1, "name": "Home", "item": SITE},
                  {"@type": "ListItem", "position": 2, "name": "%s chords" % name, "item": url}]
        items = [{"@type": "ListItem", "position": i + 1, "name": n} for i, n in enumerate(names)]
        graph = {"@context": "https://schema.org", "@type": "WebPage", "name": "%s handpan chords" % name,
                 "url": url, "dateModified": updated,
                 "publisher": {"@type": "Organization", "name": "Handpan Theory"},
                 "breadcrumb": {"@type": "BreadcrumbList", "itemListElement": crumbs},
                 "mainEntity": {"@type": "ItemList", "itemListElement": items}}
        if single:
            crumbs[1:] = [{"@type": "ListItem", "position": i + 2, "name": n, "item": u} for i, (n, u) in enumerate(
                [("Scale chord charts", SITE + "scales/"), ("Neotone", SITE + "scales/%s/" % NEOTONE_SLUG), (name, url)])]
            graph.update(creator={"@type": "Person", "name": "Reo Matsumoto"}, citation=SERENITY_VIDEO,
                         isBasedOn=SERENITY_VIDEO)
        out.append('<script type="application/ld+json">%s</script>\n' % json.dumps(graph, ensure_ascii=False,
                                                                                 separators=(",", ":")))
    out.append("</head>\n<body>\n<main>\n")
    if frozen:
        out.append('<header><p>%s</p>\n' % SCALE_LOCKUP)
    elif single:
        out.append('<header><p>%s</p>\n<p><a href="/scales/">Scale chord charts</a> &rsaquo; '
                   '<a href="/scales/%s/">Neotone</a> &rsaquo; %s</p>\n' % (SCALE_LOCKUP, NEOTONE_SLUG, esc(name)))
    else:
        out.append('<header><p>%s</p>\n<p><a href="/scales/">Scale chord charts</a> &rsaquo; %s chords</p>\n' % (SCALE_LOCKUP, esc(name)))
    out.append("<h1>%s handpan chords</h1>\n" % esc(name))
    if frozen:
        guide = '<a href="/handpan-101/">Handpan 101</a>'
        lead = copy["lead_html"] + " New to handpan? Read %s first." % guide
    elif neo:
        lead = copy["lead_html"]
        lead += ' New to handpan? Read <a href="/handpan-101/">Handpan 101: how to play a handpan</a> first.'
    else:
        lead = copy["lead_html"] + " The app has %d chord cards for this scale." % data["count"]
        lead += ' New to handpan? Read <a href="/handpan-101/">Handpan 101: how to play a handpan</a> first.'
    out.append('<p style="margin-top:8px">%s</p>\n' % lead)
    if copy.get("alias_html"):
        out.append('<p class="muted" style="margin-top:6px">%s</p>' % copy["alias_html"])
    out.append("</header>\n")
    out.append('<section class="history">\n<h2>%s</h2>\n' % esc(copy["history_heading"] if neo else "A little history"))
    for para in copy["history_html"]:
        out.append("<p>%s</p>\n" % para)
    if row["popularized"]:
        out.append('<dl class="who"><dt>Popularized by</dt><dd>%s</dd></dl>\n' % copy["who_html"])
    out.append("</section>\n")
    out.append('<section class="plain">\n<h2>How to read a %schord card</h2>\n'
               "<ol><li>The darker colour is the root; the lighter colour, the other chord tones.</li>\n"
               "<li>The line under the pan names the notes, root first, with their field numbers.</li>"
               % ("Neotone " if neo else ""))
    if neo:
        out.append("\n<li>Orange M numbers are mutant notes. A lit lens inside a circle is a mutant note to strike "
                   "together with the chord.</li>")
    elif any(f[3] == "bottom" for f in data["fields"].values()):
        notation = copy.get("read_bottom", "Orange U numbers and dashed circles are bottom-shell notes, played from inside the pan.")
        out.append("\n<li>%s</li>" % esc(notation))
    out.append("</ol>\n</section>\n")
    out.append('<section class="scale" id="%s">\n' % row["slug"])
    if neo:
        out.append('<h2>%s</h2><p class="muted">%s</p>\n' % (esc(data["name"]), esc(notes_line(data["fields"], "Mutant notes"))))
    else:
        out.append('<h2>%s</h2><p class="muted">%s</p>\n' % (esc(name), esc(notes_line(data["fields"]))))
    prog_degs = "" if not all(degs) else " (%s)" % ", ".join(degs)
    out.append("<p>Starter progression: <b>%s</b>%s%s</p>\n" % (esc(", ".join(names)), prog_degs,
                                                              copy["progression_tail_html"]))
    out.append(progression_html(row, data))
    out.append(WIDGET_PRACTICE_SCRIPT)
    out.append('<div class="ctas"><a class="open" href="%s">PRACTICE %s</a>'
               '<a class="open ghost" href="/#add">ADD YOUR OWN SCALE</a></div>\n'
               % (cta, esc((data["name"] if neo else name).upper())))
    out.append(embed_scale_link(row["slug"]))
    if single:
        out.append("</section>\n")
        out.append(neotone_table(
            "%s notes by field" % name, "Field numbers run from the lowest side note (1) to the highest (9). "
            "The Mutant Notes row lists the mutant notes.", row["defaults"], {name: data["share"]}, "en"))
        out.append('<section class="related">\n<h2>More chord charts</h2>\n'
                   '<p><a href="/scales/%s/">Neotone handpan chords</a></p>\n'
                   '<p><a href="/scales/">All %d handpan scale chord charts</a></p>\n</section>\n'
                   % (NEOTONE_SLUG, len(load_rows())))
    elif neo:
        out.append("</section>\n" + defaults_html(row, data["defaults"]))
        out.append('<section class="plain">\n<h2>Make your own Neotone scale</h2>\n<ol>%s</ol>\n</section>\n'
                   % "".join("<li>%s</li>\n" % step for step in copy["steps_html"]))
        out.append('<section class="related">\n<h2>More chord charts</h2>\n'
                   '<p><a href="/scales/%s/">More about F# Serenity</a></p>\n'
                   '<p><a href="/scales/">All %d handpan scale chord charts</a></p>\n</section>\n'
                   % (SERENITY_SLUG, len(load_rows())))
    if neo:
        out.append('<p class="muted">Last updated <time datetime="%s">%s</time></p>\n' % (updated, updated))
        out.append('<p class="muted">%s</p>\n' % copy["disclaimer_html"])
        swipe_script = NEOTONE_SWIPE_JS
        if row["slug"] == SERENITY_SLUG:
            # Keep the same inline swipe program within Serenity's byte budget.
            swipe_script = re.sub(r"(?<=[;{])\n", "", swipe_script)
        out.append('<p class="muted">Handpan Theory is free in your browser. Your scales stay on your device.</p>\n'
                   "<script>" + swipe_script + "</script>\n</main>\n</body>\n</html>\n")
        return "".join(out)
    target = rows_by_slug.get(row["cross"]["to"]) if row.get("cross") else None
    if target:
        out.append('<p>%s Open <a href="%s">%s</a>.</p>\n' % (cross_lead(row, target), row["cross"]["href"],
                                                              esc(target["name"])))
    if row.get("also_try"):
        out.append('<p>Also try:</p>\n<ul class="rel also">%s</ul>\n' % "".join(
            '<li><a href="%s">%s</a></li>' % (a["href"], esc(a["name"])) for a in row["also_try"]))
    out.append(alternate_practice_html(row, alt))
    out.append("</section>\n")
    all_rows = list(rows_by_slug.values())
    out.append('<section class="related">\n<h2>Related scales</h2>\n<ul class="rel">\n%s\n</ul>\n'
               '<p><a href="/scales/">All %d handpan scale chord charts</a></p>\n</section>\n'
               % ("\n".join(link_item(rows_by_slug[s]) for s in siblings(row, all_rows)), len(all_rows)))
    if not frozen:
        out.append('<p class="muted">Last updated <time datetime="%s">%s</time></p>\n' % (updated, updated))
    out.append('<p class="muted">Handpan Theory is free in your browser. Your scales stay on your device.</p>\n'
               "<script>" + (NEOTONE_SWIPE_JS if row["slug"] == "e-amara-20" else SWIPE_JS)
               + "</script>\n</main>\n</body>\n</html>\n")
    return "".join(out)


def render_zh(row, data, rows_by_slug, copy, alt, script, avail):
    if row["kind"] == "frozen":
        raise SystemExit("gen_scale_page: %s has no %s page (frozen pages are English only)" % (row["slug"], script))
    neo = "profile" in row
    single = row.get("single", False)
    z = locale_labels(script)
    if neo or (script == "zh-Hant" and row["slug"] == EXACT_SCALE_SLUG):
        z = dict(z, card_copy_lang="en")
    avail = avail if avail is not None else discover(list(rows_by_slug.values()))
    scripts = [sc for sc in SCALE_PAGE_SCRIPTS if row["slug"] in avail.get(sc, ())]
    avail = localized_links(script, avail)
    updated = copy["updated"]
    name = row["name"]
    pre = "/" + prefix(script)
    url = SITE + prefix(script) + "scales/%s/" % row["slug"]
    cards = data["cards"]
    names = chord_names(data)
    degs = [c["degree"] for c in cards]
    title = copy["title"]
    light, dark = row["accent_light"], row["accent_dark"]
    out = head(title, copy["description"], copy["description"], url, light, script=script,
               alternates=hreflang("scales/%s/" % row["slug"], scripts), share_slug=row["slug"])
    css = CSS_HEAD.replace("@LIGHT@", light).replace("@DARK@", dark) + CSS_EXTRA
    out.append("<style>\n" + zh_css(css + (NEO_TABLE_CSS if neo else ""), script) + "</style>\n")
    crumb = z["crumb_page"].format(name=name)
    crumbs = [{"@type": "ListItem", "position": 1, "name": z["home"], "item": SITE},
              {"@type": "ListItem", "position": 2, "name": crumb, "item": url}]
    items = [{"@type": "ListItem", "position": i + 1, "name": n} for i, n in enumerate(names)]
    graph = {"@context": "https://schema.org", "@type": "WebPage", "name": title, "url": url, "dateModified": updated,
             "publisher": {"@type": "Organization", "name": "Handpan Theory"},
             "breadcrumb": {"@type": "BreadcrumbList", "itemListElement": crumbs},
             "mainEntity": {"@type": "ItemList", "itemListElement": items}}
    trail = esc(crumb)
    if single:
        crumbs[1:] = [{"@type": "ListItem", "position": i + 2, "name": label, "item": href}
                      for i, (label, href) in enumerate([
                          (z["crumb_hub"], SITE + prefix(script) + "scales/"),
                          ("Neotone", SITE.rstrip("/") + neotone_chart_href(NEOTONE_SLUG, script, avail)),
                          (name, url),
                      ])]
        graph.update(creator={"@type": "Person", "name": "Reo Matsumoto"}, citation=SERENITY_VIDEO,
                     isBasedOn=SERENITY_VIDEO)
        trail = neotone_chart_link(NEOTONE_SLUG, script, avail, "Neotone") + " &rsaquo; " + esc(name)
    out.append('<script type="application/ld+json">%s</script>\n' % json.dumps(graph, ensure_ascii=False,
                                                                             separators=(",", ":")))
    out.append("</head>\n<body>\n<main>\n")
    hub_href = "/scales/" if script in STANDALONE_SCRIPTS else pre + "scales/"
    hub_lang = ' hreflang="en"' if script in STANDALONE_SCRIPTS else ""
    out.append('<header><p>%s</p>\n<p><a href="%s"%s>%s</a> &rsaquo; %s</p>\n'
               % (localized_lockup(script, z["home_aria"]), hub_href, hub_lang, esc(z["crumb_hub"]), trail))
    out.append("<h1>%s</h1>\n" % esc(title))
    intro_101 = z["intro_101"]
    handpan_101 = localized_handpan_101_href(script)
    if handpan_101 and "intro_101_localized" in z:
        intro_101 = z["intro_101_localized"].format(href=handpan_101)
    lead = copy["lead_html"] + ("" if neo else z["app_count"].format(n=data["count"])) + intro_101
    out.append('<p style="margin-top:8px">%s</p>\n' % lead)
    if copy.get("alias_html"):
        out.append('<p class="muted" style="margin-top:6px">%s</p>\n' % copy["alias_html"])
    if not neo:
        out.append('<p class="muted" style="margin-top:6px">%s</p>\n' % esc(z["not_steel"]))
    out.append("</header>\n")
    out.append('<section class="history">\n<h2>%s</h2>\n' %
               esc(copy["history_heading"] if neo else z["history_heading"]))
    for para in copy["history_html"]:
        out.append("<p>%s</p>\n" % para)
    if row["popularized"]:
        out.append('<dl class="who"><dt>%s</dt><dd>%s</dd></dl>\n' % (esc(z["popularized"]), copy["who_html"]))
    out.append("</section>\n")
    out.append('<section class="plain">\n<h2>%s</h2>\n<ol><li>%s</li>\n<li>%s</li>'
               % (esc(z["neo_read_heading"] if neo else z["read_heading"]), esc(z["read_root"]), esc(z["read_notes"])))
    if neo:
        out.append("\n<li>%s</li>" % esc(z["neo_read_mutant"]))
    elif any(f[3] == "bottom" for f in data["fields"].values()):
        out.append("\n<li>%s</li>" % esc(copy.get("read_bottom", z["read_bottom"])))
    out.append("</ol>\n")
    if "note_names" in z:
        out.append('<p class="muted">%s</p>\n' % esc(z["note_names"]))
    out.append("</section>\n")
    out.append('<section class="scale" id="%s">\n' % row["slug"])
    practice_name = data["name"] if neo else name
    bottom_label = z["neo_mutant"] if neo else z["bottom_shell"]
    out.append('<h2>%s</h2><p class="muted">%s</p>\n'
               % (esc(practice_name), esc(notes_line(data["fields"], bottom_label, z["ding"], z["notes_punct"]))))
    prog_degs = "" if not all(degs) else " (%s)" % ", ".join(degs)
    out.append("<p>%s<b>%s</b>%s%s</p>\n" % (esc(z["progression"]), esc(", ".join(names)), prog_degs,
                                             copy["progression_tail_html"]))
    out.append(progression_html(row, data, z))
    add_href = localized_app_href("/#add", script)
    if row["slug"] == EXACT_SCALE_SLUG and script in STANDALONE_SCRIPTS:
        add_href = custom_scale_guide_entry_href(script) + "#add"
    out.append(WIDGET_PRACTICE_SCRIPT)
    out.append('<div class="ctas"><a class="open" href="%s">%s</a><a class="open ghost" href="%s">%s</a></div>\n'
               % (html.escape(practice_href(row, script)), esc(z["cta"].format(name=practice_name)),
                  html.escape(add_href), esc(z["cta_add"])))
    out.append(embed_scale_link(row["slug"], script))
    if neo:
        out.append("</section>\n")
        if single:
            out.append(neotone_table(z["neo_field_heading"].format(name=name), z["neo_field_intro"],
                                      row["defaults"], {name: data["share"]}, script))
            related = neotone_chart_link(NEOTONE_SLUG, script, avail)
        else:
            out.append(defaults_html(row, data["defaults"], script))
            add_href = 'href="%s"' % html.escape(localized_app_href("/#add", script))
            steps = [step.replace('href="/#add"', add_href) for step in copy["steps_html"]]
            out.append('<section class="plain">\n<h2>%s</h2>\n<ol>%s</ol>\n</section>\n'
                       % (esc(z["neo_own"]), "".join("<li>%s</li>\n" % step for step in steps)))
            related = neotone_chart_link(SERENITY_SLUG, script, avail, z["neo_serenity_more"])
        out.append('<section class="related">\n<h2>%s</h2>\n<p>%s</p>\n'
                   '<p><a href="%sscales/">%s</a></p>\n</section>\n'
                   % (esc(z["neo_related"]), related, pre, esc(z["all_link"].format(n=len(load_rows())))))
        out.append('<p class="muted">%s <time datetime="%s">%s</time></p>\n' % (esc(z["updated"]), updated, updated))
        out.append('<p class="muted">%s</p>\n' % copy["disclaimer_html"])
        out.append('<p class="muted">%s</p>\n<script>' % esc(z["footer"]) + ZH_SWIPE_JS + "</script>\n</main>\n</body>\n</html>\n")
        return "".join(out)
    target = rows_by_slug.get(row["cross"]["to"]) if row.get("cross") else None
    if target:
        href = row["cross"]["href"]
        if href == "/scales/%s/" % target["slug"] and target["slug"] in avail[script]:
            href = pre + href[1:]
        out.append("<p>%s</p>\n" % (zh_cross_lead(row, target, z) + z["cross_open"].format(
            link='<a href="%s">%s</a>' % (html.escape(localized_app_href(href, script)), esc(target["name"])))))
    if row.get("also_try"):
        out.append('<p>%s</p>\n<ul class="rel also">%s</ul>\n' % (esc(z["also_try"]), "".join(
            '<li><a href="%s">%s</a></li>' % (html.escape(localized_app_href(a["href"], script)), esc(a["name"]))
            for a in row["also_try"])))
    out.append(alternate_practice_html(row, alt, z, script=script))
    out.append("</section>\n")
    all_rows = list(rows_by_slug.values())
    if script in STANDALONE_SCRIPTS:
        related = '<li><a href="/scales/%s/" hreflang="en">%s</a></li>' % (row["related_scale"], esc(copy["related_9_label"]))
    else:
        related = "\n".join(zh_link_item(rows_by_slug[s], script, avail) for s in siblings(row, all_rows))
    out.append('<section class="related">\n<h2>%s</h2>\n<ul class="rel">\n%s\n</ul>\n'
               '<p><a href="%s"%s>%s</a></p>\n</section>\n'
               % (esc(z["related_heading"]), related, hub_href, hub_lang, esc(z["all_link"].format(n=len(all_rows)))))
    out.append('<p class="muted">%s <time datetime="%s">%s</time></p>\n' % (esc(z["updated"]), updated, updated))
    out.append('<p class="muted">%s</p>\n<script>' % esc(z["footer"]) + ZH_SWIPE_JS + "</script>\n</main>\n</body>\n</html>\n")
    return "".join(out)


def zh_cross_lead(row, target, z):
    if target["root"] != row["root"]:
        return z["cross_other_root"].format(root=target["root"])
    if target["family"] == row["family"]:
        return z["cross_same_family"].format(n=z["numbers"][str(target["notes"])])
    return z["cross_other"].format(root=row["root"])


def pages_for(slugs, rows=None, copy=None, script="en", avail=None):
    if copy is not None and len(slugs) > 1:
        raise ValueError("pages_for: one copy cannot serve %d slugs" % len(slugs))
    standard_slugs = [slug for slug in slugs if slug not in NEOTONE_SLUGS]
    pages = {}
    if standard_slugs:
        rows = rows or load_rows()
        avail = avail if avail is not None else discover(rows)
        by = {r["slug"]: r for r in rows}
        data = engine([by[slug] for slug in standard_slugs])
        pages.update({slug: render(by[slug], data["rows"][slug], by,
                                   copy if copy is not None else load_copy(by[slug], script),
                                   data["alt"].get(slug), script, avail) for slug in standard_slugs})
    if NEOTONE_SLUG in slugs:
        pages[NEOTONE_SLUG] = neotone_page(script=script, copy=copy)
    if SERENITY_SLUG in slugs:
        pages[SERENITY_SLUG] = serenity_page(script=script, copy=copy)
    return {slug: pages[slug] for slug in slugs}


def page_for(slug, rows=None, copy=None, script="en"):
    return pages_for([slug], rows, copy, script)[slug]


def load_neotone_row():
    with open(NEOTONE_ROW, encoding="utf-8") as f:
        return json.load(f)


def neotone_page(row=None, *, script="en", copy=None):
    row = row or load_neotone_row()
    res = engine([row], [d for d in map(spread_default, row.get("defaults", [])) if "seed" in d])
    data = dict(res["rows"][row["slug"]], defaults=res["defaults"])
    return render(row, data, {row["slug"]: row}, copy if copy is not None else load_copy(row, script),
                  script=script, avail=discover(load_rows()))


def serenity_row(row=None):
    row = row or load_neotone_row()
    d = next(x for x in row["defaults"] if x["name"] == SERENITY_NAME)
    return {"slug": SERENITY_SLUG, "name": SERENITY_NAME, "kind": "new", "root": "F#", "popularized": False,
            "seed": d["seed"], "typed": d["typed"], "palette": d["palette"], "profile": d["profile"],
            "accent_light": row["accent_light"], "accent_dark": row["accent_dark"],
            "updated": row.get("serenity_updated", UPDATED), "single": True, "defaults": [d]}


def serenity_practice(row=None):
    row = serenity_row(row)
    data = engine([row])["rows"][SERENITY_SLUG]
    row["cta"] = "/#s=%s" % data["share"]
    return row, data


def serenity_page(row=None, *, script="en", copy=None):
    row, data = serenity_practice(row)
    return render(row, data, {SERENITY_SLUG: row}, copy if copy is not None else load_copy(row, script),
                  script=script, avail=discover(load_rows()))


def neotone_fixture_data(row=None):
    row = row or load_neotone_row()
    out = json.loads(fixture_data([row]))
    out[row["slug"]]["profile"] = row["profile"]
    res = engine([row], [d for d in map(spread_default, row.get("defaults", [])) if "seed" in d])
    out[row["slug"]]["defaults"] = [{k: v for k, v in d.items() if k != "ok"} for d in res["defaults"]]
    return json.dumps(out, indent=1, sort_keys=True) + "\n"


def fixture_data(rows):
    data = engine(rows)["rows"]
    out = {}
    for r in rows:
        d = data[r["slug"]]
        out[r["slug"]] = {
            "deck_id": d["deck_id"], "name": d["name"], "count": d["count"], "colors": d["colors"],
            "degrees": d["degrees"], "geom": d["geom"], "fields": d["fields"], "seed": d["seed"],
            "share": d["share"], "auto_pick": d["auto_pick"],
            "cards": [{k: v for k, v in c.items() if k not in ("svg", "notes_html", "numbers_html")}
                      for c in d["cards"]],
        }
    return json.dumps(out, indent=1, sort_keys=True) + "\n"


def emit(path, text, check, stdout):
    if stdout:
        sys.stdout.write(text)
        return 0
    if check:
        with open(path, encoding="utf-8") as f:
            same = f.read() == text
        if not same:
            sys.stderr.write("gen_scale_page: %s differs from the generator\n" % path)
        return 0 if same else 1
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return 0


def sync_app_locales(check):
    routes = {}
    rows = load_rows()
    available = discover(rows)
    article = f"/scales/{EXACT_SCALE_SLUG}/"
    if all(EXACT_SCALE_SLUG in available[script] for script in SCALE_PAGE_SCRIPTS):
        for script in ("en", *SCALE_PAGE_SCRIPTS):
            target = Path(SITE_DIR) / prefix(script) / article[1:] / "index.html"
            if not target.is_file():
                raise SystemExit(f"gen_scale_page: missing scale artifact {target}")
        routes["en"] = {article: article}
    for script, slugs in available.items():
        directory = Path(SITE_DIR) / prefix(script)
        # The publisher copies existing locale trees. Draft copy alone has no app route.
        if not directory.is_dir():
            continue
        if script in COHORT_NAMES and not slugs - {EXACT_SCALE_SLUG}:
            raise SystemExit(f"gen_scale_page: {COHORT_NAMES[script]} publication requires all scale guides, the hub and Handpan 101")
        if script in STANDALONE_SCRIPTS:
            if slugs:
                routes[script] = {article: f"/{prefix(script)}{article[1:]}"}
            continue
        expected = expected_chart_artifacts(slugs)
        actual = chart_artifacts(script)
        if not slugs or expected != actual:
            details = f"missing {sorted(expected - actual)}, orphaned {sorted(actual - expected)}"
            raise SystemExit(f"gen_scale_page: {script} published chart routes do not match copy ({details})")
        paths = ["/scales/", *(f"/scales/{slug}/" for slug in sorted(slugs))]
        routes[script] = {path: f"/{prefix(script)}{path[1:]}" for path in paths}
        handpan_101 = localized_handpan_101_href(script)
        if handpan_101:
            routes[script]["/handpan-101/"] = handpan_101

    app = Path(SITE_DIR) / "index.html"
    inline = f"const LOCALIZED_CHART_ROUTES = {json.dumps(routes, separators=(',', ':'))};"
    if "en" in routes:
        exact = next(row for row in rows if row["slug"] == EXACT_SCALE_SLUG)
        fragment = "#" + exact["cta"].partition("#")[2]
        inline += f"\nconst EXACT_SCALE_CHART_HASH = {json.dumps(fragment)};"
    pattern = r'^const LOCALIZED_CHART_ROUTES = \{[^\r\n]*\};(?:\nconst EXACT_SCALE_CHART_HASH = "[^\r\n]*";)?$'
    rendered, count = re.subn(pattern, lambda _: inline, app.read_text(encoding="utf-8"), flags=re.M)
    if count != 1:
        raise SystemExit("gen_scale_page: expected one LOCALIZED_CHART_ROUTES declaration in index.html")
    return emit(app, rendered, check, False)


def lang_of(argv):
    if "--lang" not in argv:
        return "en", argv
    i = argv.index("--lang")
    script = argv[i + 1] if i + 1 < len(argv) else ""
    if script not in SCALE_PAGE_SCRIPTS:
        raise SystemExit("gen_scale_page: --lang takes one of %s" % ", ".join(SCALE_PAGE_SCRIPTS))
    return script, argv[:i] + argv[i + 2:]


def main(argv):
    if argv == ["--share-images-preflight"]:
        try:
            return preflight_share_images()
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise SystemExit(f"gen_scale_page: {error}") from error
    if "--custom-scale" in argv:
        if any(arg not in ("--custom-scale", "--check") for arg in argv):
            raise SystemExit("gen_scale_page: --custom-scale accepts only --check")
        return max(emit(Path(SITE_DIR) / path, content, "--check" in argv, False)
                   for path, content in custom_scale_pages().items())
    if "--sync-widget-campaign" in argv:
        if any(arg not in ("--sync-widget-campaign", "--check") for arg in argv):
            raise SystemExit("gen_scale_page: --sync-widget-campaign accepts only --check")
        return sync_widget_campaign("--check" in argv)
    if "--sync-app-locales" in argv:
        if any(arg not in ("--sync-app-locales", "--check") for arg in argv):
            raise SystemExit("gen_scale_page: --sync-app-locales accepts only --check")
        return sync_app_locales("--check" in argv)
    script, argv = lang_of(argv)
    check = "--check" in argv
    stdout = "--stdout" in argv
    args = [a for a in argv if not a.startswith("--")]
    if "--neotone" in argv and "--fixture" in argv:
        if script != "en":
            raise SystemExit("gen_scale_page: --fixture does not accept --lang")
        return emit(NEOTONE_FIXTURE, neotone_fixture_data(), check, False)
    if "--neotone" in argv:
        args.append(NEOTONE_SLUG)
    if "--serenity" in argv:
        args.append(SERENITY_SLUG)
    if script != "en" or "--all" in argv:
        rows = load_rows()
        avail = discover(rows)
        every = [slug for slug in [*(r["slug"] for r in rows), *NEOTONE_SLUGS]
                 if script == "en" or has_localized_copy(slug, script)]
        if script in STANDALONE_SCRIPTS:
            if "--hub" in argv or any(slug != EXACT_SCALE_SLUG for slug in args):
                raise SystemExit(f"gen_scale_page: {script} publishes only {EXACT_SCALE_SLUG}")
            every = [slug for slug in every if slug == EXACT_SCALE_SLUG]
        if script in COHORT_NAMES:
            missing = guide_slugs(rows) - {EXACT_SCALE_SLUG} - set(every)
            if missing:
                raise SystemExit(f"gen_scale_page: complete the {COHORT_NAMES[script]} copy before generating pages (missing {sorted(missing)})")
        slugs = args or (every if "--all" in argv else [])
        if not (slugs or "--hub" in argv):
            raise SystemExit(__doc__)
        if script != "en" and "--hub" in argv and not every:
            raise SystemExit("gen_scale_page: no copy.%s.json on disk, so there is no %s hub to write" % (script, script))
        out = os.path.join(SITE_DIR, prefix(script) + "scales")
        results = []
        if slugs:
            pages = pages_for(slugs, rows, script=script, avail=avail)
            results += [emit(os.path.join(out, s, "index.html"), pages[s], check, stdout) for s in slugs]
        if "--hub" in argv or ("--all" in argv and every and script not in STANDALONE_SCRIPTS):
            results.append(emit(os.path.join(out, "index.html"), hub_page(rows, script, avail), check, stdout))
        return max(results)
    if "--fixture" in argv:
        return emit(FIXTURE, fixture_data(load_rows()), check, False)
    if "--hub" in argv:
        return emit(os.path.join(ROOT, "scales", "index.html"), hub_page(), check, stdout)
    if not args:
        raise SystemExit(__doc__)
    pages = pages_for(args)
    return max(emit(os.path.join(ROOT, "scales", s, "index.html"), pages[s], check, stdout) for s in args)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
