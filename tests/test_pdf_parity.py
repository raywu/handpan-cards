"""The browser's print sheet against the one tools/hifi.py writes.

`src/engine/pdfcards.js` is a hand port of `tools/hifi.py`, and a hand port
drifts. The unit tests in tests/pdfcards.test.js prove the port's arithmetic
matches in isolation; this file proves the whole drawing matches, by rendering
the same generated deck through both pipelines and comparing what a PDF reader
actually finds on each page - every glyph, where it sits, and how big it is.

Why glyph positions and not bytes: reportlab and the emitter write different
object graphs, different stream compression and a creation date, so the files
never match and never should. What has to match is the drawing.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

from tests import paths

sys.path.insert(0, paths.TOOLS)

import decks  # noqa: E402
import hifi  # noqa: E402

try:
    import fitz  # noqa: E402
except ImportError:  # pragma: no cover - the suite requires pymupdf
    fitz = None

GEN_DECK = os.path.join(paths.TOOLS, "gen_deck.js")
BUILD = os.path.join(paths.TOOLS, "pdf_build.js")
NODE = shutil.which("node") or "node"

# One built-in-shaped pan and one with a bottom shell, because the bottom
# shell is the only zone with its own radius, its own label ratio and its own
# number placement - a port can be right everywhere else and wrong there.
SEEDS = [
    "(D3) A3 C4 D4 E4 F4 G4 A4 C5",
    "(F3) G3 Ab3 C4 Eb4 F4 G4 Ab4 C5 Eb5 F5 G5 | C3 Db3 Eb3 Bb3 Db4 Ab5",
    # No-thirds pan: only power chords and sus chords, so this is the only
    # seed that exercises the NO_THIRDS card-warning badge (finding N-F1).
    "(C3) G3 D4 G4 D5",
]

# The three shipped decks, built through HPE.pdfdeck.fromBuiltin on the JS
# side and decks.HIJAZ/PYGMY/AMARA (tools/decks.py:_from_canonical) on the
# Python side - a SECOND kind of case alongside the generated SEEDS above.
# `_pair`/`_pair_drawings` dispatch on membership in this list.
BUILTINS = ["kurd", "amara10", "hijaz", "pygmy", "amara"]

# A FOURTH kind of case: the pygmy-shaped SEEDS[1] with three bottom notes
# moved by HPE.layout.solve's `angles` option. The fixture is a solve output
# (the command is in its `_generated_by`), read as a payload, so the sweeps
# below draw it through all three renderers like any generated deck.
FREE = "free_placement"
FREE_FIXTURE = os.path.join(paths.ROOT, "tests", "fixtures",
                            "free_placement_case_v1.json")

# A FIFTH kind (Neotone lane P): paired-area decks, solve outputs carrying
# geom.place. Pygmy with its proposal, and a 9-note Kurd with two empty slots.
PROFILE_CASES = {
    "profile_pygmy": os.path.join(paths.ROOT, "tests", "fixtures",
                                  "profile_case_pygmy_v2.json"),
    "profile_kurd9": os.path.join(paths.ROOT, "tests", "fixtures",
                                  "profile_case_kurd9_v2.json"),
    "profile_hijaz": os.path.join(paths.ROOT, "tests", "fixtures",
                                  "profile_case_hijaz_v2.json"),
}

# Every case the glyph/vector sweeps below iterate: generated seeds first
# (unchanged), then the three built-ins, then the free-placement fixture, then
# the paired-area decks.
CASES = SEEDS + BUILTINS + [FREE] + list(PROFILE_CASES)

VARIANTS = ("full", "shop")

# An empty trace is a passing test that proves nothing, so every case needs a
# vector floor - but one fixed number does not fit every case. The no-thirds
# seed `(C3) G3 D4 G4 D5` is a 5-field instrument (the ding included) with only
# a few chords, so its sheets carry far fewer vectors than the other cases
# (measured: 147 full, 61 shop) and need their own floor; every other case
# keeps the 500 that was already measured against the smallest of them (the
# Hijaz shop sheet, at 524).
DEFAULT_VECTOR_FLOOR = 500
VECTOR_FLOORS = {
    "(C3) G3 D4 G4 D5": {"full": 100, "shop": 40},
}


def _vector_floor(case, variant):
    return VECTOR_FLOORS.get(case, {}).get(variant, DEFAULT_VECTOR_FLOOR)


def _free_payload():
    with open(FREE_FIXTURE, encoding="utf8") as fh:
        return json.load(fh)


def _generate(seed):
    proc = subprocess.run([NODE, GEN_DECK, "--legacy", seed], capture_output=True,
                          text=True, cwd=paths.ROOT, timeout=180)
    if proc.returncode != 0:
        raise AssertionError("gen_deck failed for %s: %s" % (seed, proc.stderr))
    return json.loads(proc.stdout)


def _js_pdf(payload, out, variant="full", paper="letter"):
    proc = subprocess.run(
        [NODE, BUILD, "--out", out, "--variant", variant, "--paper", paper],
        input=json.dumps(payload), text=True, capture_output=True,
        cwd=paths.ROOT, timeout=180)
    if proc.returncode != 0:
        raise AssertionError("pdf_build failed: %s" % proc.stderr)


def _js_pdf_builtin(deck_id, out, variant="full", paper="letter"):
    proc = subprocess.run(
        [NODE, BUILD, "--out", out, "--builtin", deck_id,
         "--variant", variant, "--paper", paper],
        input="", text=True, capture_output=True,
        cwd=paths.ROOT, timeout=180)
    if proc.returncode != 0:
        raise AssertionError("pdf_build --builtin %s failed: %s"
                             % (deck_id, proc.stderr))


def _glyphs(path, nd=1):
    """Every character a reader finds, page by page: (x, y, size, char).

    `nd` is the place the positions are rounded to before they are compared.
    The parity comparison wants them rounded (two renderers agree to well
    inside a tenth of a point, and exact float equality would fail on the
    last bit); the paper-shift comparison wants them raw, because rounding
    two shifted copies of the same number can land them on opposite sides of
    a tenth."""
    out = []
    with fitz.open(path) as doc:
        for page in doc:
            rows = []
            for block in page.get_text("rawdict")["blocks"]:
                for line in block.get("lines", ()):
                    for span in line["spans"]:
                        for ch in span["chars"]:
                            rows.append((round(ch["origin"][0], nd),
                                         round(ch["origin"][1], nd),
                                         round(span["size"], 1),
                                         ch["c"]))
            out.append(sorted(rows))
    return out


def _round(obj, nd):
    """A drawing item's geometry, rounded. Points, rects and quads only."""
    if isinstance(obj, fitz.Point):
        return (round(obj.x, nd), round(obj.y, nd))
    if isinstance(obj, fitz.Rect):
        return (round(obj.x0, nd), round(obj.y0, nd),
                round(obj.x1, nd), round(obj.y1, nd))
    if isinstance(obj, fitz.Quad):
        return tuple(_round(getattr(obj, k), nd)
                     for k in ("ul", "ur", "ll", "lr"))
    return obj


def _drawings(path, nd=1):
    """Every vector a reader finds, page by page - the non-text half.

    `_glyphs` above compares the TEXT surface. Everything else the card is
    made of - the frame, the pan circles, the dashed bottom ring, the crop
    marks, the calibration bar - is a path, and until this helper nothing
    compared those across the two emitters. A stroke colour, a fill, a line
    width or a dash pattern could differ between reportlab and the JS
    emitter on every card and every test in this repo still passed, because
    `recorder()` in tests/pdfcards.test.js:22-23 noops setFill, setStroke,
    setLineWidth and setDash.

    The trace is `(type, color, fill, width, dashes, even_odd, items)` per
    drawing: colours to 3 dp, width to 2 dp (None stays None - pymupdf omits
    it on a fill-only path), dashes as the raw string, the fill rule, and
    every item's points rounded to `nd`, the same tenth of a point `_glyphs`
    rounds to.

    `even_odd` is in the trace because the two emitters once disagreed on it:
    reportlab's Canvas defaults to FILL_EVEN_ODD and so `hifi` emitted `f*`
    and `B*`, while `mode()` in src/engine/pdfcards.js hardcoded the nonzero
    `f` and `B`. Every other channel matched, so 297 filled paths per Amara
    sheet differed in their paint operator and nothing here noticed.

    Sorted with `key=repr`, not bare `sorted()`: these tuples hold None
    against float and nested point tuples, neither of which is orderable.
    `repr` is a total order and is stable across the two emitters because
    every value in the tuple has already been rounded."""
    out = []
    with fitz.open(path) as doc:
        for page in doc:
            rows = []
            for d in page.get_drawings():
                rows.append((
                    d["type"],
                    tuple(round(c, 3) for c in (d["color"] or ())),
                    tuple(round(c, 3) for c in (d["fill"] or ())),
                    None if d.get("width") is None else round(d["width"], 2),
                    tuple(d.get("dashes") or ()),
                    d.get("even_odd"),
                    tuple((i[0],) + tuple(_round(x, nd) for x in i[1:])
                          for i in d["items"]),
                ))
            out.append(sorted(rows, key=repr))
    return out


@unittest.skipIf(fitz is None, "pymupdf is required")
class PrintParityTest(unittest.TestCase):
    def _build_pair(self, case, variant, tmp):
        py_path = os.path.join(tmp, "py.pdf")
        js_path = os.path.join(tmp, "js.pdf")
        if case in BUILTINS:
            deck = getattr(decks, case.upper())
            hifi.build(py_path, deck, chords_only=(variant == "shop"))
            _js_pdf_builtin(case, js_path, variant=variant)
        else:
            if case == FREE:
                payload = _free_payload()
            elif case in PROFILE_CASES:
                with open(PROFILE_CASES[case], encoding="utf8") as fh:
                    payload = json.load(fh)
            else:
                payload = _generate(case)
            deck = decks.from_generated(payload)
            hifi.build(py_path, deck, chords_only=(variant == "shop"))
            _js_pdf(payload, js_path, variant=variant)
        return py_path, js_path

    def _pair(self, case, variant):
        with tempfile.TemporaryDirectory() as tmp:
            py_path, js_path = self._build_pair(case, variant, tmp)
            return _glyphs(py_path), _glyphs(js_path)

    def _pair_drawings(self, case, variant):
        with tempfile.TemporaryDirectory() as tmp:
            py_path, js_path = self._build_pair(case, variant, tmp)
            return _drawings(py_path), _drawings(js_path)

    def _assert_vectors_match(self, case, variant):
        py, js = self._pair_drawings(case, variant)
        self.assertEqual(len(py), len(js), "page count")
        # An empty trace is a passing test that proves nothing, the same
        # reason test_every_glyph_lands_where_print_puts_it holds a floor.
        # The floor is per case: see VECTOR_FLOORS above.
        self.assertGreater(sum(len(p) for p in py), _vector_floor(case, variant),
                           "a deck with no vectors is not a parity check")
        for i, (a, b) in enumerate(zip(py, js)):
            with self.subTest(case=case, variant=variant, page=i + 1):
                if a != b:
                    n = next((k for k, (x, y) in enumerate(zip(a, b)) if x != y),
                             min(len(a), len(b)))
                    self.fail("%s page %d of %s: first difference at op %d: %r != %r (lengths %d, %d)" % (
                        variant, i + 1, case, n,
                        a[n] if n < len(a) else None, b[n] if n < len(b) else None,
                        len(a), len(b)))

    def test_the_sweep_actually_ran(self):
        # An empty seed list is a passing parity test that proves nothing.
        self.assertGreaterEqual(len(SEEDS), 2)
        with tempfile.TemporaryDirectory() as tmp:
            produced = []
            for n, seed in enumerate(SEEDS):
                path = os.path.join(tmp, "seed%d.pdf" % n)
                deck = decks.from_generated(_generate(seed))
                hifi.build(path, deck, chords_only=True)
                with fitz.open(path) as doc:
                    produced.append(doc.page_count)
            self.assertEqual(len(produced), len(SEEDS))
            self.assertTrue(all(n > 0 for n in produced),
                            "a swept seed produced no pages: %r" % (produced,))
        # Row 321: three of the pdfcards mutants (i, k, l) are all
        # bottom-ring and fire on a bottom-shell seed only, so the
        # oracle's kill power depends on one being present. A count of
        # two does not say that; a bar separator does.
        self.assertTrue(any("|" in s for s in SEEDS),
                        "one seed must carry a bottom shell")
        # FPP: the free-placement fixture is counted too.
        path = os.path.join(tmp_dir := tempfile.mkdtemp(), "free.pdf")
        try:
            hifi.build(path, decks.from_generated(_free_payload()), chords_only=True)
            with fitz.open(path) as doc:
                self.assertGreater(doc.page_count, 0, "the free-placement case drew no pages")
        finally:
            shutil.rmtree(tmp_dir)
        # P/N3: the NO_THIRDS card-warning badge (finding N-F1) is only
        # exercised by this one seed - a sweep that silently dropped it would
        # still pass every other check here.
        self.assertIn("(C3) G3 D4 G4 D5", SEEDS,
                      "the no-thirds seed must stay in the sweep")

    def test_FPP_the_free_placement_fixture_is_a_solve_output_with_three_bottom_angles_set(self):
        # FPP: the free-placement fixture is a solve output with three bottom
        # angles set.
        payload = _free_payload()
        self.assertIn("layout.solve", payload["_generated_by"])
        self.assertIn(FREE, CASES)
        asked = payload["angles"]["bottom"]
        self.assertEqual(len([a for a in asked if a is not None]), 3)
        fields = payload["deck"]["fields"]
        bottoms = [fields[k] for k in sorted(k for k in fields if fields[k][3] == "bottom")]
        self.assertEqual(len(bottoms), len(asked))
        default = _generate(SEEDS[1])["deck"]["fields"]
        default_bottoms = [default[k] for k in sorted(k for k in default if default[k][3] == "bottom")]
        for got, home, want in zip(bottoms, default_bottoms, asked):
            self.assertEqual(got[4], home[4] if want is None else want)
        self.assertEqual(sum(g[4] != h[4] for g, h in zip(bottoms, default_bottoms)), 3)

    def test_FPP_pdfcards_and_hifi_agree_per_field_to_half_a_point_on_moved_bottom_notes(self):
        # FPP: pdfcards and hifi agree per field to 0.5 pt on moved
        # bottom notes (the app pan() side is the pdf.test.js FPP test). The comparator is _glyphs(nd=1), which rounds to a
        # tenth, so equality there is inside 0.5 pt; the moved sheet must also
        # differ from the default-placed one, or the agreement is vacuous.
        moved = _free_payload()
        for variant in VARIANTS:
            with self.subTest(variant=variant):
                py, js = self._pair(FREE, variant)
                self.assertEqual(len(py), len(js), "page count")
                self.assertGreater(sum(len(p) for p in py), 500)
                for i, (a, b) in enumerate(zip(py, js)):
                    self.assertEqual(a, b, "%s page %d" % (variant, i + 1))
        with tempfile.TemporaryDirectory() as tmp:
            home = os.path.join(tmp, "home.pdf")
            hifi.build(home, decks.from_generated(_generate(SEEDS[1])), chords_only=True)
            there = os.path.join(tmp, "there.pdf")
            hifi.build(there, decks.from_generated(moved), chords_only=True)
            self.assertNotEqual(_glyphs(home), _glyphs(there),
                                "three moved bottom notes changed no glyph")

    def test_cyclops_alternate_number_matches_in_browser_pdf_and_offline_print(self):
        proc = subprocess.run([NODE, "-e", """
const { loadEngine } = require("./tools/engine_loader.js");
const HPE = loadEngine(["core", "voicing", "layout", "naming", "select"]);
const text = "(A3) C#4 E4 | A#3";
const seed = HPE.core.parseSeed(text).value;
const built = HPE.select.build(seed).value;
const solved = HPE.layout.solve(seed, { angles: { inner: [15] } });
if (!solved.ok) throw Error(solved.reason);
process.stdout.write(JSON.stringify({ seed: text, deck: {
  ...built, geom: solved.value.geom, fields: solved.value.fields,
} }));
"""], capture_output=True, text=True, cwd=paths.ROOT, timeout=30, check=True)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["deck"]["geom"]["innerLabels"])
        with tempfile.TemporaryDirectory() as tmp:
            py, js, default = (os.path.join(tmp, name + ".pdf") for name in ("py", "js", "default"))
            hifi.build(py, decks.from_generated(payload), chords_only=True)
            _js_pdf(payload, js, variant="shop")
            self.assertEqual(_glyphs(py), _glyphs(js))
            del payload["deck"]["geom"]["innerLabels"]
            hifi.build(default, decks.from_generated(payload), chords_only=True)
            self.assertNotEqual(_glyphs(py), _glyphs(default))

    def test_guided_share_seats_match_in_browser_pdf_and_offline_print(self):
        proc = subprocess.run([NODE, "-e", """
const { boot } = require("./tools/sandbox.js");
const app = boot();
const payload = app.get(`(() => {
  const seed = "(D3) A3 C4 D4 | E4 F4";
  const guided = { rim: { size: 7, seats: [1, 5, 0] }, inner: { size: 3, seats: [0, 2] } };
  const built = buildGenerated(seed, { guided });
  if (!built.ok) throw Error(built.reason);
  const encoded = shareCode(built.value);
  const decoded = HPE.share.decode(encoded.value);
  if (!decoded.ok) throw Error(decoded.reason);
  const reopened = buildGenerated(seed, decoded.value.options);
  if (!reopened.ok) throw Error(reopened.reason);
  return { seed, deck: reopened.value };
})()`);
process.stdout.write(JSON.stringify(payload));
"""], capture_output=True, text=True, cwd=paths.ROOT, timeout=30, check=True)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["deck"]["options"]["guided"]["rim"]["size"], 7)
        with tempfile.TemporaryDirectory() as tmp:
            py, js = (os.path.join(tmp, name + ".pdf") for name in ("py", "js"))
            hifi.build(py, decks.from_generated(payload), chords_only=True)
            _js_pdf(payload, js, variant="shop")
            self.assertEqual(_glyphs(py), _glyphs(js))

    def test_PA_the_profile_cases_are_swept_and_carry_geom_place(self):
        # Neotone lane P: a sweep that silently dropped the paired-area decks
        # would still pass every other check here.
        self.assertEqual(set(PROFILE_CASES),
                         {"profile_pygmy", "profile_kurd9", "profile_hijaz"})
        self.assertTrue(set(PROFILE_CASES).issubset(set(CASES)))
        for case, path in PROFILE_CASES.items():
            with open(path, encoding="utf8") as fh:
                payload = json.load(fh)
            self.assertIn("place", payload["deck"]["geom"], case)
            self.assertEqual(decks.from_generated(payload)["R"], 61.8, case)

    def test_the_sweep_covers_every_builtin_and_both_variants(self):
        # Review C1's coverage floor: a parameterization that silently
        # dropped a built-in, or dropped a variant from the loops below,
        # must fail here instead of greening a sweep that never ran it.
        # Demonstrated red in the PR body by temporarily removing one
        # built-in id from BUILTINS.
        self.assertEqual(set(BUILTINS),
                         {"kurd", "amara10", "hijaz", "pygmy", "amara"})
        self.assertTrue(set(BUILTINS).issubset(set(CASES)),
                        "every built-in must be one of the swept cases")
        self.assertEqual(set(VARIANTS), {"full", "shop"})

    def test_every_glyph_lands_where_print_puts_it(self):
        for case in CASES:
            with self.subTest(case=case):
                py, js = self._pair(case, "full")
                self.assertEqual(len(py), len(js), "page count")
                self.assertGreater(sum(len(p) for p in py), 500,
                                   "a deck with no text is not a parity check")
                for i, (a, b) in enumerate(zip(py, js)):
                    self.assertEqual(a, b, "page %d of %s" % (i + 1, case))

    def test_every_vector_matches_print(self):
        for case in CASES:
            with self.subTest(case=case):
                self._assert_vectors_match(case, "full")

    def test_every_vector_matches_print_in_the_shop_variant(self):
        # CHORD_ONLY drops the title and legend cards, so it draws a
        # different set of vectors - and on a different page break.
        for case in CASES:
            with self.subTest(case=case):
                self._assert_vectors_match(case, "shop")

    def test_the_shop_variant_matches_too(self):
        # Glyph parity (not just vector parity) in the shop variant, for
        # every case - generated seeds and all three built-ins alike.
        for case in CASES:
            with self.subTest(case=case):
                py, js = self._pair(case, "shop")
                self.assertEqual(len(py), len(js))
                for i, (a, b) in enumerate(zip(py, js)):
                    self.assertEqual(a, b, "shop page %d of %s" % (i + 1, case))

    def test_a4_is_letter_shifted_on_the_page(self):
        # Same drawing, re-centred. Every card glyph moves by exactly the same
        # offset, so a port that rescaled the grid to the page fails here even
        # though its Letter output is perfect.
        #
        # Page 1 is excluded: the calibration bar is a ruler in the margin,
        # drawn at a fixed page coordinate rather than off the card grid, so
        # it deliberately does NOT move with the cards.
        payload = _generate(SEEDS[0])
        with tempfile.TemporaryDirectory() as tmp:
            a = os.path.join(tmp, "letter.pdf")
            b = os.path.join(tmp, "a4.pdf")
            _js_pdf(payload, a, paper="letter")
            _js_pdf(payload, b, paper="a4")
            dx = (595.28 - 612) / 2
            # y is measured DOWN from the top of the page by the reader, so a
            # y-up shift of dy reads as a shift of (841.89 - 792) - dy.
            dy_read = (841.89 - 792) - (841.89 - 792) / 2
            letter, a4 = _glyphs(a, nd=6)[1:], _glyphs(b, nd=6)[1:]
            self.assertGreaterEqual(len(letter), 1, "need a page without the bar")
            self.assertEqual(len(letter), len(a4))
            for i, (pa, pb) in enumerate(zip(letter, a4)):
                self.assertGreater(len(pa), 100)
                self.assertEqual(len(pa), len(pb))
                # Pair each Letter glyph with the nearest unused A4 glyph of
                # the same size and character. A zip of two sorted lists
                # swaps two glyphs whose x differ in the sixth place.
                unused = {}
                for gb in pb:
                    unused.setdefault((gb[2], gb[3]), []).append(gb)
                for ga in pa:
                    pool = unused[(ga[2], ga[3])]
                    gb = min(pool, key=lambda g: abs(g[0] - dx - ga[0])
                             + abs(g[1] - dy_read - ga[1]))
                    pool.remove(gb)
                    self.assertAlmostEqual(gb[0] - dx, ga[0], places=3,
                                           msg="page %d x" % (i + 2))
                    self.assertAlmostEqual(gb[1] - dy_read, ga[1], places=3,
                                           msg="page %d y" % (i + 2))


@unittest.skipIf(fitz is None, "pymupdf is required")
class CrowdedTitleCardParityTest(unittest.TestCase):
    """Lane P1: the wrapped, shrunk title-card blurb is the same in both."""

    SEED = ("[C2] [D2] [G2] (C3) D3 G3 C4 D4 G4 C5 D5 G5 C6 D6 G6 C7 D7 G7 C8 D8"
            " G8 C9 D9")

    def test_the_six_line_blurb_lands_where_print_puts_it(self):
        proc = subprocess.run([NODE, GEN_DECK, self.SEED], capture_output=True,
                              text=True, cwd=paths.ROOT, timeout=180)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        with tempfile.TemporaryDirectory(prefix="handpan-parity-") as tmp:
            py_path = os.path.join(tmp, "py.pdf")
            js_path = os.path.join(tmp, "js.pdf")
            hifi.build(py_path, decks.from_generated(payload))
            _js_pdf(payload, js_path)
            py_page = _glyphs(py_path)[0]
            js_page = _glyphs(js_path)[0]
        self.assertGreater(len(py_page), 400)
        self.assertEqual(py_page, js_page)


class LabelFloorTest(unittest.TestCase):
    """`layout.labelFloor` is the engine's own copy of the print pipeline's
    smallest-glyph arithmetic, so the SMALL_LABELS warning can be raised
    without reportlab. This pins that copy to tools/hifi.py."""

    def _floor_from_node(self, geom):
        script = (
            "const {loadEngine}=require(%s);"
            "const HPE=loadEngine(['core','layout']);"
            "process.stdout.write(String(HPE.layout.labelFloor("
            "JSON.parse(process.argv[1]))));"
            % json.dumps(os.path.join(paths.TOOLS, "engine_loader.js")))
        out = subprocess.run([NODE, "-e", script, json.dumps(geom)],
                             capture_output=True, text=True, check=True)
        return float(out.stdout)

    def _floor_from_print(self, geom):
        big_r = round(decks._BAND_HALF / geom["ext"], 1)
        sizes = []
        if geom["r_note"] > 0:
            r = geom["r_note"] * big_r
            sizes += [hifi.label_size(r, "rim") * 0.66,
                      hifi.label_size(r, "rim"), hifi.num_size(r)]
        if geom["r_bnote"] > 0:
            sizes.append(hifi.label_size(geom["r_bnote"] * big_r, "bottom"))
        return min(sizes)

    def test_label_floor_uses_the_print_pipelines_ratios(self):
        for seed in SEEDS:
            with self.subTest(seed=seed):
                out = subprocess.run([NODE, GEN_DECK, "--legacy", seed],
                                     capture_output=True, text=True,
                                     check=True)
                geom = json.loads(out.stdout)["deck"]["geom"]
                self.assertAlmostEqual(self._floor_from_node(geom),
                                       self._floor_from_print(geom),
                                       places=9)


class SweepCoverageTest(unittest.TestCase):
    """Row 18: the C1 coverage floor (`test_the_sweep_covers_every_builtin_
    and_both_variants`) only checks the CASES/VARIANTS *constants* - it never
    proves the sweep loops actually iterate them. A loop reverted to
    `for case in SEEDS:` (dropping the three built-ins) stays green there.

    This stubs `_pair`/`_pair_drawings` on a throwaway instance to RECORD
    every (case, variant) they are called with, runs each sweep method
    directly (never through the real PDF pipeline, so this needs neither
    node nor a browser), and asserts the recorded set is exactly
    CASES x its variant - not SEEDS x its variant. Self-contained: it must
    pass under `-k` single-test selection, which is how the mutation
    harness runs it.
    """

    @staticmethod
    def _fake_pair(calls):
        # >500 items so `_assert_vectors_match`'s "not a parity check" floor
        # and `test_every_glyph_lands_where_print_puts_it`'s floor both
        # pass; the same list object for both sides so every equality
        # assertion in the sweep methods trivially holds.
        page = list(range(600))

        def fake(case, variant):
            calls.append((case, variant))
            return [page], [page]
        return fake

    def _recorded_calls(self, method_name):
        # A properly constructed TestCase (not bare __new__), so subTest()
        # and friends have the machinery they expect - constructed against
        # an arbitrary real test method name, never run.
        instance = PrintParityTest("test_the_sweep_actually_ran")
        calls = []
        fake = self._fake_pair(calls)
        instance._pair = fake
        instance._pair_drawings = fake
        getattr(instance, method_name)()
        return calls

    def test_glyph_sweep_iterates_every_case_not_just_the_seeds(self):
        calls = self._recorded_calls("test_every_glyph_lands_where_print_puts_it")
        self.assertEqual(set(calls), {(c, "full") for c in CASES})

    def test_full_vector_sweep_iterates_every_case_not_just_the_seeds(self):
        calls = self._recorded_calls("test_every_vector_matches_print")
        self.assertEqual(set(calls), {(c, "full") for c in CASES})

    def test_shop_vector_sweep_iterates_every_case_not_just_the_seeds(self):
        calls = self._recorded_calls(
            "test_every_vector_matches_print_in_the_shop_variant")
        self.assertEqual(set(calls), {(c, "shop") for c in CASES})

    def test_shop_glyph_sweep_iterates_every_case_not_just_the_seeds(self):
        calls = self._recorded_calls("test_the_shop_variant_matches_too")
        self.assertEqual(set(calls), {(c, "shop") for c in CASES})


PITCH_FIXTURE_RENDERER = """
const fs = require('node:fs');
const path = require('node:path');
const { loadEngine } = require('./tools/engine_loader');
const H = loadEngine(['core', 'fontdata', 'pdf', 'pdfdeck', 'pdfcards']);
const [fixture, color, out] = process.argv.slice(1);
const isBuiltin = fixture === 'pygmy';
const row = isBuiltin && require('./data/decks.json').find(deck => deck.id === fixture);
const deck = isBuiltin ? H.pdfdeck.fromBuiltin(row, row.print) :
  H.pdfdeck.fromGenerated(require(path.resolve(fixture)));
const opts = { variant: 'shop', cards: [0], paper: isBuiltin ? 'letter' : 'a4' };
if (color === 'pitch') opts.pitchColors = [
  '#7dc7f4', '#bea2ea', '#e9c454', '#f28d9e', '#73d4ba', '#f2a36e',
  '#9eacf1', '#b6d971', '#dd97d2', '#d8ba9c', '#8dbdbe', '#e9df83'
];
fs.writeFileSync(out, Buffer.from(H.pdfcards.build(deck, opts)));
"""


@unittest.skipIf(fitz is None, "pymupdf is required")
class PitchColorPDFTest(unittest.TestCase):
    """Read printable shop cards and sample known paint inside the fields."""

    def render(self, fixture, paper):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        out = {}
        for display in ("classic", "pitch"):
            path = os.path.join(directory.name, f"{display}.pdf")
            subprocess.run([NODE, "-e", PITCH_FIXTURE_RENDERER, fixture, display, path],
                           cwd=paths.ROOT, check=True, capture_output=True, timeout=30)
            doc = fitz.open(path)
            self.addCleanup(doc.close)
            self.assertFalse(doc.is_repaired)
            self.assertEqual(doc.page_count, 1)
            self.assertEqual(tuple(round(v, 2) for v in doc[0].rect), paper)
            out[display] = (doc, path)
        self.assertEqual(_glyphs(out["classic"][1], nd=3), _glyphs(out["pitch"][1], nd=3))
        return out["classic"][0][0], out["pitch"][0][0]

    def assert_rgb(self, pixmap, x, y, expected):
        pixel = pixmap.pixel(round(x * 4), round(y * 4))
        # PDF RGB operands round to four decimals before the reader quantizes.
        self.assertTrue(all(abs(a - b) <= 1 for a, b in zip(pixel, expected)),
                        (x, y, pixel, expected))

    def field_at(self, page, bbox, kind):
        matches = [d for d in page.get_drawings() if d["type"] == kind and
                   len(d["items"]) == 4 and
                   all(abs(a - b) < 0.03 for a, b in zip(d["rect"], bbox))]
        self.assertEqual(len(matches), 1, (bbox, kind))
        return matches[0]

    def test_pitch_pdf_standard_root_underside_and_voicing(self):
        classic, colored = self.render("pygmy", (0, 0, 612, 792))
        pixmap = colored.get_pixmap(matrix=fitz.Matrix(4, 4))
        self.assert_rgb(pixmap, 116.2, 143, (242, 163, 110))  # F3 Ding, root
        for x, y in ((153.7, 158), (88.35, 103.3), (150.7, 197.5)):
            self.assert_rgb(pixmap, x, y, (125, 199, 244))  # C4 rim, C5 rim, C3 underside
        self.assert_rgb(pixmap, 131, 177.2, (255, 255, 255))  # inactive G3
        for x, rgb in ((90, (242, 163, 110)), (110, (221, 151, 210)), (140, (125, 199, 244))):
            self.assert_rgb(pixmap, x, 235.2, rgb)  # F4, Ab4, C5 voicing strip

        # Ding and inactive underside field keep their exact existing bounds.
        for bbox in ((104.8, 139.15, 127.6, 161.95), (74.57, 194.63, 88.83, 208.88)):
            self.assertEqual(self.field_at(classic, bbox, "fs")["rect"],
                             self.field_at(colored, bbox, "fs")["rect"])
        underside = self.field_at(colored, (74.57, 194.63, 88.83, 208.88), "fs")
        self.assertEqual(underside["dashes"], "[ 1.6 1.6 ] 0")
        gray = colored.get_pixmap(matrix=fitz.Matrix(4, 4), colorspace=fitz.csGRAY)
        self.assertLess(gray.pixel(round(116.2 * 4), round(157.12 * 4))[0], 50)  # black root underline
        self.assertGreater(gray.pixel(round(153.7 * 4), round(158 * 4))[0], 100)  # active tone
        self.assertEqual(gray.pixel(round(131 * 4), round(177.2 * 4))[0], 255)  # inactive

    def test_pitch_pdf_neotone_mutants_isolate_fill_and_outline(self):
        classic, colored = self.render(PROFILE_CASES["profile_pygmy"], (0, 0, 595.28, 841.89))
        pixmap = colored.get_pixmap(matrix=fitz.Matrix(4, 4))
        self.assert_rgb(pixmap, 103, 204, (125, 199, 244))  # active C3 lens
        self.assert_rgb(pixmap, 103, 216, (255, 255, 255))  # adjoining inactive main
        self.assert_rgb(pixmap, 78, 203, (221, 151, 210))  # next active main
        self.assert_rgb(pixmap, 83, 192, (255, 255, 255))  # its inactive lens
        self.assert_rgb(pixmap, 145, 145, (243, 241, 245))  # empty M7 lens

        active = (98.03, 198.24, 117.65, 208.81)
        for empty in ((74.43, 186.83, 90.36, 201.70), (135.45, 135.66, 148.79, 152.65)):
            self.assertEqual(self.field_at(colored, empty, "s")["width"],
                             self.field_at(classic, empty, "s")["width"])
        self.assertGreater(self.field_at(colored, active, "s")["width"],
                           self.field_at(classic, active, "s")["width"])
        gray = colored.get_pixmap(matrix=fitz.Matrix(4, 4), colorspace=fitz.csGRAY)
        self.assertLess(gray.pixel(103 * 4, 204 * 4)[0], 220)  # active C3 lens
        self.assertEqual(gray.pixel(103 * 4, 216 * 4)[0], 255)  # adjoining inactive main
        self.assertLess(gray.pixel(78 * 4, 203 * 4)[0], 220)  # next active main
        self.assertEqual(gray.pixel(83 * 4, 192 * 4)[0], 255)  # its inactive lens

    def test_pitch_pdf_neotone_without_mutants_colors_main_and_ding(self):
        classic, colored = self.render(PROFILE_CASES["profile_kurd9"], (0, 0, 595.28, 841.89))
        pixmap = colored.get_pixmap(matrix=fitz.Matrix(4, 4))
        self.assert_rgb(pixmap, 108, 156, (233, 196, 84))  # D3 Ding
        self.assert_rgb(pixmap, 62, 166, (233, 196, 84))  # D4 rim, same pitch class
        self.assert_rgb(pixmap, 156, 160, (255, 255, 255))  # inactive rim
        gray = colored.get_pixmap(matrix=fitz.Matrix(4, 4), colorspace=fitz.csGRAY)
        ink = gray.pixel(round(107.84 * 4), round(167.93 * 4))[0]
        active = gray.pixel(108 * 4, 156 * 4)[0]
        inactive = gray.pixel(156 * 4, 160 * 4)[0]
        self.assertLess(ink + 80, active)  # Ding underline distinct from the fill
        self.assertLess(active + 25, inactive)
        bbox = (95.48, 151.59, 120.2, 176.30)
        self.assertEqual(self.field_at(classic, bbox, "fs")["rect"],
                         self.field_at(colored, bbox, "fs")["rect"])


if __name__ == "__main__":
    unittest.main()
