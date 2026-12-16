#!/usr/bin/env python3
"""Put Main's inline Account and saved-store authority in a dedicated template."""
import argparse
import hashlib
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
PLACEHOLDER = "<!-- NOTE_DOTS_ACCOUNT_RUNTIME -->"
ENGINES = ("core", "voicing", "layout", "naming", "select", "share", "sync")

# These boundaries are top-level declarations in Main's single-file entry.
# The dedicated entry needs the saved format and Account authority without the
# practice UI, analytics, or saved-scale sync election.
RANGES = (
    ("const STORE_KEY =", "const readStore ="),
    ("function buildGenerated(", "const seedOf ="),
    ("function scaleReader(", "function savedScope("),
    ("function ringSizes(", "const ringIds ="),
    ("const SYNC_ORIGINS =", "const syncLocal ="),
    ("let syncRetiring =", "async function syncRemotePages("),
    ("const syncAuthError =", "async function syncSubmit("),
    ("/* ---------------- Note Dots Account adapter", "/* ---------------- first-time walkthrough"),
)


def position(source, anchor):
    hits = list(re.finditer(r"^" + re.escape(anchor), source, re.MULTILINE))
    if len(hits) != 1:
        raise ValueError(f"Expected one Main Account anchor {anchor!r}, found {len(hits)}")
    return hits[0].start()


def runtime(source):
    parts = []
    for name in ENGINES:
        block = re.search(
            rf"^<!-- engine:{name} begin[^\n]+\n<script>\n([\s\S]*?)</script>\n<!-- engine:{name} end -->$",
            source, re.MULTILINE,
        )
        if block is None:
            raise ValueError(f"Missing inline engine block {name}")
        parts.append(block.group(1))
    parts.append("let hadSavedCollectionAtBoot = null;\n")
    # The legacy-host migration switch belongs to Main. The dedicated route
    # resolves Account configuration through the same explicit origin allowlist.
    parts.append("const MOVE_ON_OLD = false;\n")
    for anchor in ("const DECKS =", "const isBuiltIn ="):
        start = position(source, anchor)
        parts.append(source[start:source.index("\n", start) + 1])
    for start, end in RANGES:
        begin, stop = position(source, start), position(source, end)
        if begin >= stop:
            raise ValueError(f"Invalid Main Account range {start!r} to {end!r}")
        parts.append(source[begin:stop])
    parts.append("noteDotsAccountBoot();\n")
    script = "(() => {\n" + "".join(parts) + "})();\n"
    if re.search(r"</script", script, re.IGNORECASE):
        raise ValueError("Unsafe script terminator in canonical Account runtime")
    return script


def account_script(source):
    script = runtime(source)
    digest = hashlib.sha256(script.encode("utf-8")).hexdigest()
    return f'<script data-note-dots-account-sha256="{digest}">\n{script}</script>'


def compose(template, source):
    if len(re.findall(r"<html\b[^>]*\sdata-note-dots-account(?:\s|=|>)", template, re.IGNORECASE)) != 1:
        raise ValueError("Expected a dedicated document with a Note Dots Account mount")
    if template.count(PLACEHOLDER) != 1:
        raise ValueError("Expected one Note Dots Account runtime placeholder")
    return template.replace(PLACEHOLDER, account_script(source))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("template", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", action="store_true", help="Verify existing output bytes against Main and the template")
    args = parser.parse_args()
    try:
        expected = compose(args.template.read_text(encoding="utf-8"),
                           (ROOT / "index.html").read_text(encoding="utf-8")).encode("utf-8")
        if args.check:
            if args.output.read_bytes() != expected:
                raise ValueError(f"{args.output} differs from the canonical Note Dots Account output")
        else:
            args.output.write_bytes(expected)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
