#!/usr/bin/env python3
"""Generate the isolated catalog player from shipped guide cards."""

import argparse
import html
import json
from pathlib import Path
import sys

import gen_scale_page as guides


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "embed/v1"
CATALOG = ("d-kurd-9", "d-kurd-10")


def catalog_artifacts():
    by_slug = {row["slug"]: row for row in guides.load_rows()}
    rows = [by_slug[slug] for slug in CATALOG]
    data = guides.engine(rows)["rows"]
    templates = []
    manifest = []
    for row in rows:
        slug = row["slug"]
        tuning = data[slug]
        cards = []
        names = guides.chord_names(tuning)
        for index, chord in enumerate(tuning["cards"], 1):
            header, answer = guides.card_answer(row, tuning, chord)
            chord_name = guides.chord_name_html(chord)
            name = html.escape(names[index - 1])
            hidden = "" if index == 1 else " hidden"
            card_id = f"{slug}-card-{index}"
            notes = html.escape(chord["notes"])
            cards.append(
                f'<section class="card" aria-label="{name} chord"{hidden}>'
                f'<span id="{card_id}-notes" class="sr">{notes}</span>'
                f'<div class="flip-inner"><div class="widget-face widget-answer">{answer}</div>'
                f'<div class="widget-face widget-name" aria-hidden="true">{header}'
                f'<div class="widget-prompt"><div id="{card_id}-name">{chord_name}</div></div></div></div>'
                f'<button class="flip-card" type="button" aria-label="Flip card: {name}" '
                f'aria-pressed="false" aria-describedby="{card_id}-notes" '
                f'data-notes="{card_id}-notes" data-name="{card_id}-name"></button></section>'
            )
        fields = tuning["fields"].values()
        ding, = (field for field in fields if field[3] == "ding")
        rim = [str(field[0]) + str(field[1]) for field in fields if field[3] == "rim"]
        if len(rim) + 1 != len(fields):
            raise ValueError(f"Catalog notation for {slug} requires extra zones")
        manifest.append({
            "id": slug, "name": row["name"],
            "scale": " ".join([f"({ding[0]}{ding[1]})", *rim]),
        })
        color = html.escape(tuning["colors"]["root"])
        rail = ' <span aria-hidden="true">→</span> '.join(
            f'<span data-chord>{html.escape(name)}</span>' for name in names
        )
        templates.append(
            f'<template id="{slug}" data-root="{color}" '
            f'data-practice="{html.escape(row["cta"])}">\n'
            + "\n".join(cards)
            + f'\n<div class="rail" role="group" aria-label="Chord progression">{rail}</div>\n'
            + "</template>"
        )
    return "\n".join(templates), manifest


def read(path):
    return (ROOT / path).read_text(encoding="utf-8").rstrip()


def page(source, inserts):
    template = read(source)
    for key, value in inserts.items():
        if template.count(key) != 1:
            raise ValueError(f"Expected exactly one {key} marker")
        template = template.replace(key, value)
    return template + "\n"


def generate():
    templates, catalog = catalog_artifacts()
    serialized = json.dumps(catalog, ensure_ascii=True, indent=2) + "\n"
    shared = {
        "@EMBED_CONTRACT@": read("tools/embed_contract.js"),
        "@CATALOG_DATA@": "const EMBED_CATALOG = " + serialized.rstrip() + ";",
    }
    return {
        "catalog.json": serialized,
        "player/index.html": page("tools/embed_player.html", {
            **shared,
            "@CATALOG_TEMPLATES@": templates,
            "@SHARED_SWIPE@": read("src/engine/swipe.js"),
            "@WIDGET_PLAYER@": read("tools/embed_player.js"),
        }),
        "preview/index.html": page("tools/embed_preview.html", {
            **shared,
            "@PREVIEW_COPY@": "const EMBED_PREVIEW_COPY = " + read("tools/embed_preview_locales.json") + ";",
            "@EMBED_PREVIEW@": read("tools/embed_preview.js"),
        }),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    failed = False
    for path, content in generate().items():
        output = OUTPUT / path
        if args.check:
            if not output.exists() or output.read_text(encoding="utf-8") != content:
                print(f"{output.relative_to(ROOT)} differs from the widget source", file=sys.stderr)
                failed = True
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(content, encoding="utf-8")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
