#!/usr/bin/env python3
"""Print the standalone internal snapshot player, optionally with a registry."""

import argparse
import base64
import json
import re
from pathlib import Path
import subprocess
import sys

from gen_embed_player import ROOT, read
from gen_scale_page import widget_campaign_source, widget_practice_hashes_source

ENGINE = (
    "fontdata", "pdf", "pdfdeck", "pdfcards", "core", "card_render",
    "voicing", "layout", "naming", "select", "share", "sequence",
)
SNAPSHOT = ("embed_snapshot", "embed_snapshot_projection", "embed_snapshot_resolve")
# Match the browser reader. Bound the source bytes before decoding and the
# escaped package bytes before emitting.
MAX_REGISTRY_BYTES = 512 * 1024
MAX_REGISTRY_RECORDS = 256
SCRIPT_DATA_ESCAPES = str.maketrans({
    "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029",
})


def package_registry(archive_path, schema=1):
    from gen_embed_registry import object_without_duplicates

    with archive_path.open("rb") as stream:
        raw = stream.read(MAX_REGISTRY_BYTES + 1)
    if len(raw) > MAX_REGISTRY_BYTES:
        raise ValueError("Registry archive exceeds the byte limit")
    archive = json.loads(raw.decode("utf-8"), object_pairs_hook=object_without_duplicates)
    records = archive.get("records") if isinstance(archive, dict) else None
    if not isinstance(records, list) or not 1 <= len(records) <= MAX_REGISTRY_RECORDS:
        raise ValueError("Registry archive has an invalid record count")

    payload = json.dumps(archive, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    # The producer checks the exact ordered drawing schema and each digest.
    # Neither the current-pointer index nor serializer is sent to the player.
    validation = subprocess.run(
        ["node", "-e", (
            'const { readArchive } = require(process.argv[1]);'
            'readArchive(JSON.parse(require("node:fs").readFileSync(0, "utf8")), Number(process.argv[2]));'
        ), ROOT / "tools/embed_registry.cjs", str(schema)],
        input=payload, capture_output=True, encoding="utf-8", check=False,
    )
    if validation.returncode:
        raise ValueError(f"Registry archive did not pass digest and schema validation: {validation.stderr.strip()}")
    inert = payload.translate(SCRIPT_DATA_ESCAPES)
    if len(inert.encode("utf-8")) > MAX_REGISTRY_BYTES:
        raise ValueError("Escaped registry archive exceeds the byte limit")
    return '<script type="application/json" id="registry-data">' + inert + '</script>'



def replace_range(source, start, end, value=""):
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError(f"Expected unique player template boundaries: {start!r}, {end!r}")
    before = source.index(start)
    after = source.index(end, before + len(start))
    return source[:before] + value + source[after:]


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError(f"Expected unique Full Practice section: {before}")
    return source.replace(before, after)


def registry_reader(schema):
    runtime = read("tools/embed_registry_runtime.js")
    if schema == 1:
        return runtime
    if schema != 2:
        raise ValueError("unsupported player registry schema")
    # Specialize the existing reader for versioned Full Practice output while
    # emitting the released v1 reader byte-for-byte on the existing route.
    for before, after in (
        ("body.schema !== 1", "body.schema !== 2"),
        ("archive.schema !== 1", "archive.schema !== 2"),
        ("body.cards.length > 3", "body.cards.length > 0x10000"),
        ("card.n < 1 || numbers.has(card.n)", "card.n !== picks.length + 1 || numbers.has(card.n)"),
        ("fields: Object.fromEntries(rows.entries()), geom: geoIds(geometry, fieldIds),",
         "fields: Object.fromEntries(rows.entries()), geom: geoIds(geometry, fieldIds),\n"
         "      chords: picks.map(pick => pick.chord),"),
    ):
        runtime = replace_once(runtime, before, after)
    return runtime


def full_practice_player(player):
    # Keep the common card template, swipe handlers, color paint and mode shell.
    # Opt in to Full Practice resolution and one live card on the versioned route.
    player = replace_range(player, "  function readLocation(search, hash)", "  function makeNode(",
                           read("tools/embed_full_practice.js") + "\n")
    player = replace_range(player, '    current = index;\n    cards.forEach(', '    if (restoreFlipFocus)',
                           '    mountFullPracticeCard(index);\n')
    for before, after in (
        ('function buildCards({ deck, lang, picks })', 'function buildCards({ deck, lang })'),
        ('const ordered = isFlashcards() ? [...picks].sort((a, b) => a.number - b.number) : picks;',
         'const ordered = orderFullPracticeCards(deck, lang);'),
        ('ordered.forEach(({ chord, number }, step) => {\n'
         '      rendered.append(buildCard(deck, chord, number, step, ordered.length, lang));',
         'ordered.forEach(({ chord }, step) => {'),
        ('const result = readLocation(location.search, location.hash);',
         'const result = readFullPracticeLocation(location.search, location.hash);'),
        ('cards = [...surface.querySelectorAll(".card")];', 'cards = new Array(fullOrder.length);'),
        ('      controls.hidden = cards.length < 2;',
         '      controls.hidden = false;\n'
         '      element("previous").hidden = element("next").hidden = cards.length < 2;'),
        ('      showStep(0);\n      showFooter(tuning);\n      sourceDeck = tuning.deck;',
         '      sourceDeck = tuning.deck;\n      showFullPracticeStart();\n      showFooter(tuning);'),
        ('    reverse.append(prompt);', '    reverse.append(prompt);\n'
         '    if (isFlashcards()) reverse.insertAdjacentHTML("beforeend", chordLines(deck, chord, lang, palette, pitchColors));'),
        ('          lines: answer.querySelector(".lines"),',
         '          lines: [answer.querySelector(".lines"), answer.nextElementSibling?.querySelector(".lines")].filter(Boolean),'),
        ('          lines.outerHTML = voicing;', '          for (const row of lines) row.outerHTML = voicing;'),
        ('    practiceCopy = EMBED_PRACTICE_COPY[lang];',
         '    practiceCopy = EMBED_PRACTICE_COPY[lang];\n    labelFullPracticeFocus();'),
        ('    controls.setAttribute("aria-label", isFlashcards() ? practiceCopy.flashcards : practiceCopy.progression);',
         '    newProgression.hidden = isFlashcards();\n'
         '    controls.setAttribute("aria-label", isFlashcards() ? practiceCopy.flashcards : practiceCopy.progression);'),
        ('      if (restoreFocus) title.focus({ preventScroll: true });',
         '      syncFullPracticeFocus();\n      if (restoreFocus && !practiceFullscreen) title.focus({ preventScroll: true });'),
        ('      modeGroup.hidden = modeNotice.hidden = true;',
         '      newProgression.hidden = true;\n      syncFullPracticeFocus();\n      modeGroup.hidden = modeNotice.hidden = true;'),
        ('location.pathname === "/embed/v1/scale/"', 'location.pathname === "/embed/v2/scale/"'),
    ):
        player = replace_once(player, before, after)
    return player


def full_practice_template(template, main):
    start = main.index('<div id="fullscreen-bar" hidden>')
    exit_bar = main[start:main.index("\n", start)]
    start = main.index('<button class="mode" type="button" id="fullscreen-enter"')
    entry = main[start:main.index("</button>", start) + len("</button>")]
    template = replace_once(template, '</h1>', '</h1>\n' + exit_bar)
    template = replace_once(template, '  <button id="next"', '  ' + entry + '\n  <button id="next"')
    # Consume the complete literal concatenation so a change to Main's
    # declaration cannot silently produce a partial or different icon.
    declarations = re.findall(
        r"^const REFRESH_ICON_SVG\s*=\s*((?:'[^'\r\n]*'\s*\+\s*)*'[^'\r\n]*')[ \t]*;",
        main, re.MULTILINE,
    )
    if len(declarations) != 1:
        raise ValueError("Expected one Main refresh icon literal declaration")
    refresh_icon = "".join(re.findall(r"'([^']*)'", declarations[0]))
    if not refresh_icon.startswith("<svg ") or not refresh_icon.endswith("</svg>"):
        raise ValueError("Main refresh icon must contain one SVG")
    redeal = f'<button type="button" id="new-progression" hidden>{refresh_icon}</button>'
    template = replace_once(template, '  <button id="next"', '  ' + redeal + '\n  <button id="next"')
    template = replace_once(template, '</nav>', '</nav>\n'
                            '<a id="fullscreen-fallback" target="_blank" rel="noopener noreferrer" hidden></a>')
    return replace_once(template, '</style>', (
        '#controls{position:relative}\n'
        'body:not([data-practice-fullscreen]) #controls{width:min(100%,calc(var(--card-width) + 48px))}\n'
        'body:not([data-practice-fullscreen]) .flashcard-hint{max-inline-size:calc(var(--card-width) - 50px);margin-inline:auto}\n'
        '#controls #fullscreen-enter{position:absolute;inset-inline-end:0;bottom:calc(100% + 4px);width:44px}\n'
        '#controls:has(#next[hidden]) #fullscreen-enter{position:static;margin-inline-start:auto}\n'
        '#fullscreen-bar{display:flex;justify-content:flex-end;width:var(--card-width)}\n'
        'html[data-widget-placement] body[data-practice-fullscreen] main{'
        '--card-width:min(456px,100%,max(160px,calc((100dvh - 200px)*63/87)));'
        'padding-top:max(12px,env(safe-area-inset-top));padding-bottom:max(12px,env(safe-area-inset-bottom))}\n'
        'body[data-practice-fullscreen] :is(#practice-mode,#practice-mode-notice,#snapshot-practice,#attribution,#fullscreen-fallback){display:none}\n'
        '@media (orientation:landscape) and (min-width:568px) and (max-height:520px){'
        'html[data-widget-placement] body[data-practice-fullscreen] main{'
        '--card-width:min(300px,calc((100dvh - 36px)*63/87));'
        'grid-template-columns:var(--card-width) minmax(180px,240px);'
        'justify-content:center;align-items:center;gap:8px 18px}'
        'body[data-practice-fullscreen] #touch-surface{grid-column:1;grid-row:1/span 4}'
        'body[data-practice-fullscreen] #fullscreen-bar{grid-column:2;grid-row:1;width:100%}'
        'body[data-practice-fullscreen] #count{grid-column:2;grid-row:2}'
        'body[data-practice-fullscreen] #controls{grid-column:2;grid-row:3;width:100%}}\n'
        '#fullscreen-fallback{order:3;display:inline-flex;min-height:44px;align-items:center}\n'
        '.widget-name .widget-prompt:has(+ .lines){min-height:0;padding-bottom:0}\n'
        '#fullscreen-exit{min-height:44px;border:1px solid #3a352d;border-radius:12px;'
        'background:#1a1814;color:#f6f4ed;padding-inline:12px;cursor:pointer}\n'
        '</style>'
    ))


def generate(registry_archive=None, *, authoring_credit=False, practice_routes=None, registry_schema=1):
    if registry_schema == 2 and registry_archive is None:
        raise ValueError("Full Practice requires a versioned registry archive")
    template = read("tools/embed_player.html")
    template = template.replace("Generated by tools/gen_embed_player.py.", "Generated by tools/gen_embed_snapshot_player.py.")
    template = template.replace("Handpan Theory chord player", "Chord player")
    template = template.replace('<link rel="stylesheet" href="/fonts/fonts.css">', (
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
        'script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; font-src data:; base-uri \'none\'; form-action \'none\'">'
    ))
    font = base64.b64encode((ROOT / "fonts/Marcellus-400.woff").read_bytes()).decode("ascii")
    license_text = "\n".join(line.rstrip() for line in read("fonts/OFL-Marcellus.txt").splitlines())
    if "-->" in license_text:
        raise ValueError("Marcellus notice must be safe inside an HTML comment")
    template = template.replace("<head>", "<head>\n<!-- Marcellus font license:\n" + license_text + "\n-->")
    template = template.replace('<div id="touch-surface"></div>', (
        '<div id="practice-mode" role="group" hidden>\n'
        '  <button id="mode-flashcards" type="button" aria-pressed="true">Flashcards</button>\n'
        '  <button id="mode-progression" type="button" aria-pressed="false">Chord progression</button>\n'
        '</div>\n<p id="practice-mode-notice" hidden></p>\n<div id="touch-surface"></div>'
    ))
    template = template.replace("</style>", (
        '@font-face{font-family:"Widget Marcellus";font-style:normal;font-weight:400;'
        f'font-display:swap;src:url("data:font/woff;base64,{font}") format("woff")}}\n'
        'html[data-widget-placement] main{--card-width:min(248px,100%)}\n'
        'html[data-widget-placement] .widget-prompt .bigname{font-family:"Widget Marcellus",serif}\n'
        '#practice-mode{display:grid;grid-template-columns:.87fr 1.3fr;gap:6px;width:var(--card-width);margin-block-end:6px}\n'
        '#practice-mode button{min-width:0;min-height:44px;border:0;border-radius:6px;padding:6px 8px;'
        'background:transparent;color:#c7bbab;font:550 .78125rem/1.25 system-ui,sans-serif;overflow-wrap:anywhere;cursor:pointer}\n'
        '#practice-mode button:hover{color:#f6f4ed}\n'
        '#practice-mode button[aria-pressed=true]{color:#f4d187;text-decoration:underline;'
        'text-decoration-thickness:2px;text-underline-offset:5px}\n'
        '#practice-mode button:disabled{opacity:.55;cursor:default}\n'
        '.flashcard-hint,#practice-mode-notice{min-height:26px;margin-top:10px;text-align:center;'
        'color:#bdb2a0;font:.8125rem/1.4 system-ui,sans-serif}\n'
        '.flashcard-hint{display:grid;align-content:center}\n'
        '#practice-mode-notice{max-width:var(--card-width);margin-top:0;min-height:0}\n</style>'
    ))
    if registry_archive is not None:
        main = read("index.html")
        pitch_css = main.split(".pitch-root-mark {", 1)[1].split("#fullscreen-bar", 1)[0]
        template = template.replace("</style>", ".pitch-root-mark {" + pitch_css
                                    + ".lines [data-palette-band]{color:#242424;box-shadow:inset 0 -.29em var(--palette-band)}\n</style>")
    attribution = ""
    if authoring_credit:
        mark = read("brand/mark.svg").replace('role="img" aria-label="Handpan Theory"', 'aria-hidden="true"')
        mark = mark.replace("<title>Handpan Theory</title>", "")
        attribution = '<p id="attribution" hidden></p>\n<template id="attribution-logo">' + mark + '</template>\n'
        legacy_link = template.split('<a id="practice-link"', 1)[1].split("</a>", 1)[0]
        glyph = "<svg" + legacy_link.split("<svg", 1)[1].rstrip()
        attribution += (
            '<a id="snapshot-practice" target="_blank" rel="noopener noreferrer" '
            'aria-describedby="snapshot-practice-hint" hidden></a>\n'
            '<span id="snapshot-practice-hint" hidden></span>\n'
            '<template id="snapshot-external-icon">' + glyph + '</template>\n'
        )
        template = template.replace("</style>", (
            "#snapshot-practice{order:3}\n"
            "#snapshot-practice[hidden]{display:none}\n"
            "#snapshot-practice svg:first-child:not(:last-child){width:19px;height:19px}\n"
            "#attribution{order:3;display:flex;align-items:center;gap:8px;min-height:44px;color:#ded5c7;font-size:.875rem}\n"
            "#attribution svg{width:19px;height:19px;flex:none}\n</style>"
        ))
        template = template.replace("#practice-link{", "#snapshot-practice{")
        template = template.replace("#practice-link svg", "#snapshot-practice svg")
        template = template.replace("#practice-link:focus-visible", "#snapshot-practice:focus-visible")
    template = replace_range(template, '<p id="credit" hidden>', '<p id="announcement"', attribution)
    template = replace_range(template, '<noscript>', '</main>', "<noscript><p>Enable JavaScript to open this scale.</p></noscript>\n")
    template = template.replace("</style>", (
        ".badge{font:600 9px/1 \"Nunito Sans\",system-ui,sans-serif;letter-spacing:.14em;color:#E27005;margin-bottom:6px}\n"
        ".bigname{text-align:center;overflow-wrap:anywhere}\n"
        ".bigname sup{font-size:.5em;vertical-align:.55em}\n"
        "</style>"
    ))
    player = read("tools/embed_player.js")
    player = replace_range(player, '  const credit = element("credit");', "  const swipe = ")
    player = replace_range(player, "  function storefrontHost()", "  function flipButton(")
    player = replace_range(player, "  function renderLocation(", "  function startPointer(",
                           read("tools/embed_snapshot_player.js") + "\n\n")

    face_end = '    card.querySelector(".widget-name").setAttribute("aria-hidden", String(!flipped));'
    step_announcement = '    announcement.textContent = `Chord ${current + 1} of ${cards.length}, ${steps[current].textContent}`;'
    if player.count(face_end) != 1 or player.count(step_announcement) != 1:
        raise ValueError("Missing shared player face or step hook")
    player = player.replace(face_end, face_end + "\n    syncPracticeFace(card, flipped);")
    player = player.replace(step_announcement, "    if (!announcePracticeStep()) " + step_announcement.strip())
    if registry_schema == 2:
        template = full_practice_template(template, main)
        player = full_practice_player(player)

    registry = package_registry(registry_archive, registry_schema) if registry_archive is not None else ""
    readers = [read(f"tools/{name}.js") for name in SNAPSHOT]
    if registry:
        readers.append(registry_reader(registry_schema))
    source = "\n\n".join([read(f"src/engine/{name}.js") for name in ENGINE] + readers +
                         [widget_practice_hashes_source(), widget_campaign_source()])
    practice_copy = json.loads(read("tools/embed_practice_locales.json"))
    if registry_schema == 2:
        fallback_labels = json.loads(read("tools/embed_full_practice_locales.json"))
        for lang, labels in practice_copy.items():
            main_labels = json.loads(read(f"data/i18n/{lang}.json"))
            labels["fullscreenEnter"] = main_labels["practice_fullscreen.enter"]
            labels["fullscreenExit"] = main_labels["practice_fullscreen.exit"]
            labels["newProgression"] = main_labels["seq.new_progression"]
            labels["fullscreenFallback"] = fallback_labels[lang]
    replacements = {
        "@SHARED_SWIPE@": read("src/engine/swipe.js"),
        "@EMBED_CONTRACT@": source,
        "@CATALOG_DATA@\n": "const EMBED_PRACTICE_ROUTES = " + json.dumps(practice_routes or {}) + ";\n"
        + "const EMBED_PRACTICE_COPY = " + json.dumps(practice_copy, ensure_ascii=True) + ";\n",
        "@WIDGET_PLAYER@": player,
    }
    for marker, content in replacements.items():
        if template.count(marker) != 1 or "</script" in content.lower():
            raise ValueError(f"Invalid inlined snapshot block: {marker.strip()}")
        template = template.replace(marker, content)
    # Add the trusted inert data wrapper separately from executable scripts.
    if template.count("@CATALOG_TEMPLATES@") != 1:
        raise ValueError("Expected exactly one registry package insertion marker")
    return template.replace("@CATALOG_TEMPLATES@", registry) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry-archive", type=Path)
    args = parser.parse_args()
    try:
        sys.stdout.write(generate(args.registry_archive))
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
