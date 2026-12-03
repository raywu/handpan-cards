#!/usr/bin/env python3
"""Generate the isolated catalog player from shipped guide cards."""

import argparse
import html
from pathlib import Path
import re
import sys

import gen_scale_page as guides


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "embed/v1/player/index.html"
CATALOG = ("d-kurd-9", "d-kurd-10")
CARD = re.compile(r'<div class="card">(.*?)</div></div></div></label>\s*</template>', re.S)


def catalog_templates():
    by_slug = {row["slug"]: row for row in guides.load_rows()}
    rows = [by_slug[slug] for slug in CATALOG]
    data = guides.engine(rows)["rows"]
    templates = []
    for row in rows:
        slug = row["slug"]
        tuning = data[slug]
        cards = []
        names = guides.chord_names(tuning)
        for index, chord in enumerate(tuning["cards"], 1):
            compiled = CARD.findall(guides.card_html(row, tuning, chord, index, len(names)))
            if len(compiled) != 1:
                raise ValueError(f"Unrecognized card markup for {slug} chord {index}")
            name = html.escape(names[index - 1])
            hidden = "" if index == 1 else " hidden"
            cards.append(
                f'<section class="card" aria-label="{name} chord"{hidden}>'
                f'{compiled[0]}</section>'
            )
        title = html.escape(tuning["name"])
        color = html.escape(tuning["colors"]["root"])
        rail = ' <span aria-hidden="true">→</span> '.join(
            f'<span data-chord>{html.escape(name)}</span>' for name in names
        )
        templates.append(
            f'<template id="{slug}" data-name="{title}" data-root="{color}">\n'
            + "\n".join(cards)
            + f'\n<div class="rail" role="group" aria-label="Chord progression">{rail}</div>\n'
            + "</template>"
        )
    return "\n".join(templates)


def generate():
    template = (ROOT / "tools/embed_player.html").read_text(encoding="utf-8")
    inserts = {
        "@CATALOG_TEMPLATES@": catalog_templates(),
        "@SHARED_SWIPE@": (ROOT / "src/engine/swipe.js").read_text(encoding="utf-8").rstrip(),
        "@WIDGET_PLAYER@": (ROOT / "tools/embed_player.js").read_text(encoding="utf-8").rstrip(),
    }
    for key, value in inserts.items():
        if template.count(key) != 1:
            raise ValueError(f"Expected exactly one {key} marker")
        template = template.replace(key, value)
    return template


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    content = generate()
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != content:
            print(f"{OUTPUT.relative_to(ROOT)} differs from the widget source", file=sys.stderr)
            return 1
    else:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_text(content, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
