# Handpan Theory

Practise chords and progressions on your handpan with [Handpan Theory](https://handpantheory.com/). Pick a built-in scale or add your own. No account is required to practise.

## Practising with it

- Tap a card to flip it. Swipe or use the arrow buttons or keys to move. SHUFFLE randomises the order.
- NAME → NOTES shows the chord name, then the notes. NOTES → NAME shows the lit pan, and you name the chord.
- A card shows the pan with every field of the chord's pitch classes lit, the root in one colour and the other tones in another. Below it are the notes and field numbers, in order from the root.
- The Chord progression group in the menu (EASY, MEDIUM, HARD) gives a loop of 2 to 6 chords to play.
- Use the Full Screen button above Next for a focused practice view. Open Menu → Resources → Replay Tutorial to revisit the walkthrough.
- Open Menu → **Screen and PDF cards** and turn on **Color-code notes** to keep a note’s colour consistent across scales and octaves.

## Scales

- D Kurd 10: 49 cards
- D Amara 10: 29 cards
- D Amara 9: 27 cards
- C# Hijaz 9: 19 cards
- F3 Low Pygmy 18: 53 cards

177 cards total. D Kurd 10 opens first.

The [scale guide hub](https://handpantheory.com/scales/) includes chord charts, layout diagrams, and links that open practice on the corresponding scale. The hub is also available in [Traditional Chinese](https://handpantheory.com/zh-hant/scales/), [Simplified Chinese](https://handpantheory.com/zh-hans/scales/), and [Japanese](https://handpantheory.com/ja/scales/).

## Your own scale

- Open Menu → **Add a scale**. Drag notes from the tray onto the handpan, or tap the scale line and type the layout. Put the centre note (ding) in parentheses, bottom notes in square brackets, and inner notes after `|`. For example, `[B2] (D3) [E3] A3 C4 D4 F4 G4 A4 C5 | F5`.
- Select **Standard** or **Neotone** for your instrument. The outlines suggest where to place notes. Use the **Layout** tab for layout controls, then choose **Save scale**.
- Tap the pencil on the selected scale to edit it. Use the header’s Share or Copy link button to share a link that opens the scale and its layout.

## Embedding a chord player

Use **Embed this scale** on the D Kurd 9 or D Kurd 10 guide to copy an iframe for your site. If you copied an earlier snippet, replace it with freshly copied code to enable the **Powered by Handpan Theory** link. For an Unbranded player, turn on **Show practice link** to offer the same handoff without a logo. In a developer record, use `"brand": "none", "practice": "1"`. The new snippet lets the link open the exact scale in a new tab and shares only your storefront origin with the iframe.

## Printing

DOWNLOAD PDF in the menu builds the chord cards for the shown scale in the browser. Pick Letter or A4. The cards are poker size, 3x3 per sheet. Print at 100% and check the calibration bar with a ruler. The PDF uses the current **Color-code notes** setting.

## Development

Clone and run:

    git clone https://github.com/raywu/handpan-cards.git

Open `index.html` from disk, or run `tools/preview.sh` to serve it at `http://localhost:8000` with a LAN URL for a phone.

- `index.html` contains the single-file practice app. Cloudflare Pages serves production from `main` and shared DEV from `dev`. The app needs no bundler or `package.json`.
- `data/decks.json` is the one copy of the deck data.
- The `<!-- engine:... -->` regions of `index.html` are copies of `src/engine/*.js`. `python3 tools/inline_engine.py` rewrites them.
- The `const DECKS` line is rewritten from `data/decks.json` by `python3 tools/sync_decks.py`.
- Do not edit either by hand. Both tools take `--check`, and `python3 tools/validate.py` fails if either drifts.
- To fork, set `GA_MEASUREMENT_ID` in `index.html` to `G-XXXXXXXXXX` (this disables analytics) or your own id. Replace `CNAME`, the canonical, og and `twitter:image` URLs, both JSON-LD `url` values and the WebSite `alternateName` in `index.html`, `robots.txt` and `sitemap.xml`. Tests and mutants pin the domain and the id, so update them too.

To generate widget HTML from a site template or build script, see [Generate an embed in code](docs/embedding.md).

The engine is fifteen modules under `src/engine/`:

- `src/engine/core.js`: note parsing and pitch classes
- `src/engine/importer.js`: product text, or the helper's four fields, to a scale string
- `src/engine/voicing.js`: the cluster and spelling rules
- `src/engine/naming.js`: chord symbols and subtitles
- `src/engine/select.js`: which chords a pan gets, and in what order
- `src/engine/layout.js`: the tonefield solver and label sizes
- `src/engine/share.js`: share-link encoding
- `src/engine/sequence.js`: progression loops
- `src/engine/swipe.js`: the pure card-swipe core (thresholds, decisions, momentum)
- `src/engine/sync.js`: the pure merge core of optional login sync
- `src/engine/pdf.js`: the PDF writer
- `src/engine/pdfdeck.js`: adapts a deck for the print builders
- `src/engine/pdfcards.js`: draws the cards, crop marks and calibration bar
- `src/engine/card_render.js`: draws shared pan SVG for cards and editor previews
- `src/engine/fontdata.js`: font subsets, generated by `tools/inline_fonts.py`

`docs/ENGINE-SPEC.md` is the spec and `docs/SCALE_ENGINE_PLAN.md` records the decisions.

Requirements: Node 22 and Python 3.12 (what CI uses), `pip install -r requirements-ci.txt` (reportlab, pymupdf, fonttools), and Chrome or Chromium for the browser tests. `CHROME_BIN` overrides where the tests look for it.

For browser checks, start with the shared [browser validation runbook](docs/testing/browser.md):
it covers check selection, Mac setup and the unresolved full Mac timeout,
serialized browser access, commands, evidence and cleanup. It is usable by
humans, Claude, Codex and other command-capable harnesses; targeted local checks
do not replace full exact-head CI and deployed DEV verification.

Tests:

    ./tests/run.sh                  # validate, boot sim, python and node suites
    python3 tests/suite_health.py   # per-file test-count floors
    ./tests/run.sh mutants          # mutation gate (slow)

There are 38 node suites and 22 python suites. The mutation gate applies 1807 mutant patches from `tests/mutants/`, and a test must fail under each one. It edits the tree in place and refuses to start on uncommitted changes to a file a patch touches, `README.md` among them, so commit first.

CI runs on pull requests into `main` and on pushes to `main`. A PR that changes only `docs/plans/` or `docs/prompts/` skips every job.

More to read: `CLAUDE.md` (rules, verified layouts, design system), `tests/CONTRACT.md` (how to add a test), `docs/plans/` (one plan per piece of work).

## License

MIT, see `LICENSE`.

The SIL Open Font License 1.1 covers the fonts in `tools/fonts/` and the subsets in `src/engine/fontdata.js`. It also covers their copies in `index.html`. See the `OFL-*.txt` files in `tools/fonts/`.
