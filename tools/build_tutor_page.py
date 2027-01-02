#!/usr/bin/env python3
"""Generate tutor.html, the DEV-only Tutor pilot page, from its sources.

THIS IS A SYNC STEP, NOT A BUILD STEP FOR index.html: tutor.html is a committed,
generated sibling file. tools/publish.sh copies the committed bytes on the dev
branch only and never runs this tool.

Inputs: src/tutor/page.html (skeleton), src/tutor/tutor.css, src/tutor/check.js,
src/tutor/tutor.js, src/engine/core.js (copied verbatim) and data/decks.json (the
kurd row: its fields and chord labels).

Usage, from anywhere:

    python3 tools/build_tutor_page.py            # rewrite tutor.html
    python3 tools/build_tutor_page.py --check    # write nothing; exit 1 on drift
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src", "tutor")
OUT = os.path.join(ROOT, "tutor.html")

MARKERS = ("/* tutor:css */", "<!-- tutor:engine -->", "<!-- tutor:data -->",
           "<!-- tutor:check -->", "<!-- tutor:app -->")


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as fh:
        return fh.read()


def kurd_json(obj):
    """JSON for an inline script: no raw '<', so no value can close the element."""
    return json.dumps(obj, ensure_ascii=False).replace("<", "\\u003c")


def kurd_data():
    for deck in json.loads(read("data", "decks.json")):
        if deck["id"] == "kurd":
            fields = {key: deck["fields"][key] for key in sorted(deck["fields"], key=int)
                      if int(key) <= 9}
            labels = [chord["main"] + chord["sup"] for chord in deck["chords"]]
            return {"name": deck["name"].title(), "fields": fields, "labels": labels}
    raise SystemExit("build_tutor_page: no kurd row in data/decks.json")


def region(name, body, source):
    return ("<!-- tutor:%s begin - generated from %s by tools/build_tutor_page.py; "
            "edit the source, not this copy -->\n<script>\n%s</script>\n"
            "<!-- tutor:%s end -->") % (name, source, body, name)


def expected():
    html = read("src", "tutor", "page.html")
    for marker in MARKERS:
        if html.count(marker) != 1:
            raise SystemExit("build_tutor_page: marker %r must occur exactly once" % marker)
    data = "const TUTOR_KURD = %s;\n" % kurd_json(kurd_data())
    pieces = {
        "/* tutor:css */": read("src", "tutor", "tutor.css").rstrip("\n"),
        "<!-- tutor:engine -->": region("engine-core", read("src", "engine", "core.js"),
                                        "src/engine/core.js"),
        "<!-- tutor:data -->": region("data", data, "data/decks.json"),
        "<!-- tutor:check -->": region("check", read("src", "tutor", "check.js"),
                                       "src/tutor/check.js"),
        "<!-- tutor:app -->": region("app", read("src", "tutor", "tutor.js"),
                                     "src/tutor/tutor.js"),
    }
    for marker, text in pieces.items():
        html = html.replace(marker, text)
    return html


def main(argv):
    want = expected()
    if "--check" in argv:
        have = read("tutor.html") if os.path.exists(OUT) else None
        if have != want:
            print("DESYNC: tutor.html differs from its sources; "
                  "run python3 tools/build_tutor_page.py")
            return 1
        print("tutor.html is in sync")
        return 0
    with open(OUT, "w", encoding="utf-8", newline="") as fh:
        fh.write(want)
    if read("tutor.html") != want:
        print("build_tutor_page: tutor.html did not read back as written")
        return 1
    print("wrote tutor.html (%d bytes)" % len(want.encode("utf-8")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
