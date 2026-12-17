#!/usr/bin/env python3
"""Print the complete allowlist only after the Note Dots cohort passes preflight."""

import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys

LOCALES = ("", "de/", "es/", "fr/", "it/", "ja/", "zh-hans/", "zh-hant/")
SHEETS = ("", "compact-24/", "large-72/")
WAITLIST = "waitlist/"
ASSETS = {
    "dots/style.css", "dots/language.js",
    "dots/assets/compact-24.svg", "dots/assets/large-72.svg",
    "dots/assets/compact-24.pdf", "dots/assets/large-72.pdf",
    "dots/assets/compact-24.webp", "dots/assets/large-72.webp",
    "dots/assets/note-dot.svg", "dots/assets/note-dot.png", "dots/assets/octave-card.png",
}
WAITLIST_ASSETS = {"dots/waitlist.css", "dots/waitlist.js", "dots/waitlist-analytics.js"}
COUNTRY_MANIFEST = "dots/waitlist-country-assets.json"
COUNTRY_CONTROLLER = re.compile(r"dots/waitlist-country-([0-9a-f]{64})\.js")
COUNTRY_SCRIPT = re.compile(r'<script defer src="/(dots/waitlist-country-[0-9a-f]{64}\.js)"></script>')
WAITLIST_LINK = re.compile(r"""(?:^|[/="'\s])waitlist(?:[/?#"'\s<]|$)""", re.I)
EXTERNAL_WAITLIST_LINK = re.compile(r"""(?:^|/)dots/waitlist(?:[/?#"'\s<]|$)""", re.I)
DISCOVERY = ("sitemap.xml", "llms.txt", "_headers", "_redirects", "index.html")


class RobotsHead(HTMLParser):
    HEAD_VOID = {"base", "link", "meta"}
    HEAD_TEXT = {"noscript", "title", "style", "script", "noframes"}

    def __init__(self):
        super().__init__()
        self.in_head = False
        self.closed = False
        self.template_depth = 0
        self.raw = None
        self.directives = []

    def handle_starttag(self, tag, attrs):
        if self.closed or self.raw:
            return
        if tag in self.HEAD_TEXT and self.in_head:
            self.raw = tag
            return
        if tag == "template" and self.in_head:
            self.template_depth += 1
            return
        if self.template_depth:
            return
        if tag == "head":
            self.in_head = True
        elif tag == "meta" and self.in_head:
            if any(k == "name" and (v or "").lower() == "robots" for k, v in attrs):
                values = [v for k, v in attrs if k == "content"]
                names = [v for k, v in attrs if k == "name"]
                if len(values) != 1 or len(names) != 1:
                    raise ValueError("ambiguous robots meta directive")
                self.directives.append(set(re.split(r"[,\s]+", (values[0] or "").lower())))
        elif tag not in self.HEAD_VOID and tag != "html":
            self.closed = True

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if self.raw:
            if self.raw == tag:
                self.raw = None
        elif self.template_depth:
            if tag == "template":
                self.template_depth -= 1
        elif tag in {"html", "head", "body", "br"}:
            self.closed = True

    def handle_data(self, data):
        if not self.raw and not self.template_depth and data.strip():
            self.closed = True


def robots_directives(content):
    meta = RobotsHead()
    meta.feed(content)
    meta.close()
    return meta.directives


def require_noindex(path, content):
    directives = robots_directives(content)
    if (len(directives) != 1 or "noindex" not in directives[0]
            or "index" in directives[0]):
        raise ValueError(f"expected one real noindex robots directive in {path}")


def inventory(site):
    roots = [site / "dots", *sorted(site.glob("*/dots"))]
    files = {}
    for root in roots:
        if root.is_symlink() or root.parent.is_symlink():
            raise ValueError(f"unexpected symlink {root.relative_to(site)}")
        if not root.exists():
            continue
        if not root.is_dir():
            raise ValueError(f"expected a directory at {root.relative_to(site)}")
        for child in root.rglob("*"):
            relative = child.relative_to(site).as_posix()
            if child.is_symlink():
                raise ValueError(f"unexpected symlink {relative}")
            if child.is_file():
                files[relative] = child
            elif not child.is_dir():
                raise ValueError(f"unexpected file type {relative}")

    html = {name: path.read_text(encoding="utf-8") for name, path in files.items()
            if name.endswith(".html")}
    need_waitlist = (
        any(name.split("/")[-2:] == ["waitlist", "index.html"] for name in files)
        or bool(WAITLIST_ASSETS.intersection(files))
        or any(WAITLIST_LINK.search(content) for content in html.values())
        or any(EXTERNAL_WAITLIST_LINK.search((site / name).read_text(encoding="utf-8"))
               for name in DISCOVERY if (site / name).is_file())
    )
    routes = SHEETS + ((WAITLIST,) if need_waitlist else ())
    pages = {f"{locale}dots/{route}index.html" for locale in LOCALES for route in routes}
    waitlist_pages = {f"{locale}dots/{WAITLIST}index.html" for locale in LOCALES}
    script_lists = [COUNTRY_SCRIPT.findall(html[name]) for name in sorted(waitlist_pages & html.keys())]
    country_assets = set()
    if COUNTRY_MANIFEST in files:
        entries = json.loads(files[COUNTRY_MANIFEST].read_text(encoding="utf-8"))
        if not need_waitlist or not isinstance(entries, list) or not entries or any(
            not isinstance(entry, str) or not COUNTRY_CONTROLLER.fullmatch(entry) for entry in entries
        ) or len(set(entries)) != len(entries):
            raise ValueError("invalid fingerprinted Country controller inventory")
        country_assets = {COUNTRY_MANIFEST, *entries}
        for entry in entries:
            if entry not in files or hashlib.sha256(files[entry].read_bytes()).hexdigest() != COUNTRY_CONTROLLER.fullmatch(entry)[1]:
                raise ValueError(f"missing or changed fingerprinted Country controller: {entry}")
    if any(script_lists):
        if not all(len(scripts) == 1 and scripts == script_lists[0] for scripts in script_lists):
            raise ValueError("inconsistent Country controller across waitlist locales")
        if script_lists[0][0] not in country_assets:
            raise ValueError("Country controller declared by waitlist pages is missing from its inventory")
    expected = pages | ASSETS | country_assets | (WAITLIST_ASSETS if need_waitlist else set())
    if expected - files.keys():
        raise ValueError(f"incomplete cohort; missing {', '.join(sorted(expected - files.keys()))}")
    if files.keys() - expected:
        raise ValueError(f"unapproved files: {', '.join(sorted(files.keys() - expected))}")
    for name, content in html.items():
        if name in waitlist_pages:
            if any({"noindex", "none"} & values for values in robots_directives(content)):
                raise ValueError(f"unexpected noindex robots directive in {name}")
        else:
            require_noindex(name, content)
    return sorted(expected)


if __name__ == "__main__":
    try:
        print("\n".join(inventory(Path.cwd())))
    except (OSError, UnicodeError, ValueError) as error:
        print(f"Note Dots preflight: {error}", file=sys.stderr)
        sys.exit(1)
