# Traditional Chinese scale hub and guide parity with main

Mode: execute after independent reviews. AFK continuation is active. Finish this
slice at verified shared DEV. Owner iPhone Safari, language QA and explicit main
merge consent follow. Tracks TRI-73 and PR #1193.

## Baseline and acceptance

Use production English main `d5ade8e6` as the functionality and layout baseline.
Use the existing Chinese candidate `54c32279` for byte and route comparisons.
Compare the same step and card face. The owner's screenshots show different
selected steps, which accounts for the different highlighted notes.

Two independent audits covered all 16 guide pairs and the scales hub. They
found 48 matching chord cards, the same guide section order and 17 working
hub Practice destinations. The earlier hub plan established the common row
and section markup. The guides still duplicate the progression markup and the
runtime extracts visual chord names from an accessibility label using an ASCII
colon-space separator. Chinese uses a full-width colon, so its entire spoken
label enters the visual rail and is clipped. The driver also overwrites the
localized position announcement with English. D Sabye 9 omits the English
guide's alternate C Sabye 9 Practice action. D Amara 9 omits the English
guide's D Celtic Minor citation. The Saraz destination on C# Hijaz is already
present once in Chinese.

On D Kurd 10 at 380px, the sequence must read `Dm → Gm → Am`, with one active
indicator and a short numerical counter. The counter's accessible name, radio
names, group name, flip control and diagram description use the page language.
Prev/Next, wrap, real horizontal swipe, keyboard navigation and flip behave as on
English. Vertical movement does not advance. The existing radio and flip
interactions still work without JavaScript. Main and translated guides each
keep their existing route, section hierarchy, CTA rules and musical content.
Short Chinese CTA labels can share a row when both clear the same touch and
spacing constraints applied to English.

Preserve localized editorial copy, fonts, brand and musical spelling, chord
artwork, course links/same-language links, related chart navigation, app
preference for Practice, canonical URLs, reciprocal alternates and indexing
rules. Keep English generated page bytes equal to the starting RC, including the
Hant alternate metadata that this RC already adds. Keep engine, visual card copy
and layout, PDF, main app controls and SEO route inventory unchanged. The
Chinese diagram description and flip label are page accessibility text. The
visible bottom-note badge is existing card copy under CLAUDE.md, so verify its
singular and plural forms in each language's widget and keep the card itself
identical. Verify the Simplified locale with existing render fixtures without
publishing new routes. These are repairs to the existing approved layout and
behavior.

## Scope and ownership

- Chinese guide writer in `/private/tmp/hpc-zh-hant-release-ct` owns
  `tools/gen_scale_page.py`, `tools/scale_page_zh.json`,
  `scales/d-amara-9/copy.zh-Hant.json`, generated Hant guides and the
  comment-only watched change in `tools/publish.sh`. The frozen English
  output is its compatibility boundary.
- The Chinese test author owns `tests/test_zh_scale_pages.py`, the localized
  guide block in the existing scale guide browser suite in
  `tests/e2e.test.js`, and the affected per-file rows in
  `tests/suite_health.py`. Use a separate worktree if assigned independently.
  The Full Screen lane also touches the browser test file in its separate
  practice app section and checkout. Confirm a clean projected merge and
  retain both sets of assertions and any additive floor changes.
- Full Screen owns its own product and practice browser paths and proceeds in
  parallel. The integrator coordinates both waves, holds the sole host browser
  lease, owns Linear and release tracking, and serializes DEV promotion.
  Independent engineering/design reviewers review the plan before work and an
  independent reviewer reviews the exact final SHA before integration.

## Work and verification

1. **Record and reproduce.** Snapshot the rendered English and Chinese
   inventories, route/href and card comparisons, and output from the existing
   Python suites. Add the durable named browser regression ahead of the
   product change. Use the existing `FT` scale guide block's static HTTP
   server, CDP launch, swipe/navigation and script-disable methods. Allow its
   page URL helper to load a localized path without changing English callers.
   Show case 1 failing at the visible rail text against `54c32279`. Save the
   failure, current routes, viewport and input. No new runner.
2. **Consolidate the progression and omitted link.** Extract one progression
   markup renderer for both languages, retaining one set of radio identities,
   card positions, wrapping and engine labels. Give the translated rail a
   stable chord-name source independent of localized prose, such as exact
   chord text from the existing shadow-card `.fname` written as text, or
   safely escaped explicit musical data. Retain each translated position
   label when the driver replaces the visible counter. Share the driver and
   movement code, parameterizing only the locale-dependent label expressions
   if required to emit the exact existing English script. Keep Chinese
   localized strings in `tools/scale_page_zh.json` for both scripts. Escape
   visible text and attribute values in their context. Render the C Sabye 9
   alternate through the same existing `alt["share"]` as English, with
   translated framing, and add the existing D Celtic Minor source to the
   Hant Amara copy. Verify one link per intent and no duplicate C# Hijaz
   attribution. Only regenerate from sources.
3. **Prove failure and unaffected behavior.** The new browser cases are
   `ZH-GUIDE 1` (visible exact progression, active marker, count and
   accessible labels across all three steps at 380px and no clipping at 320px),
   `ZH-GUIDE 2` (trusted Prev/Next and wrap, card-focused arrows, touch
   horizontal and vertical, flip, plus reduced motion), and `ZH-GUIDE 3`
   (actual radio hit targets and card flip with scripts disabled, no rail).
   Use the existing guide helpers to avoid duplicating CDP logic. Where
   the decorative label has pointer-events disabled, check the underlying
   radio's click target and selected card. On the wider viewport spot-check
   the unchanged guide and CTA layout. Match keyboard focus and 44px hit
   dimension against the English baseline. Use documented Chromium coverage
   and keep iPhone Safari and VoiceOver evidence separate. Inspect C# Hijaz
   chord suffix text, F Low Pygmy 18 plural and E Amara 20 singular in
   representative cards, and compare equivalent SVGs/faces. Run
   `CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node --test --test-name-pattern='ZH-GUIDE [123]' tests/e2e.test.js`
   with the repository's bounded Mac run procedure under the host lease.
   Require exactly three selected named passes, with no skip. Run the
   unchanged FT rail, swipe, scroll/focus and no-JS cases in the same existing
   suite, selecting exact titles from the final test source. Record selected
   and executed counts and describe any independent flake separately.
4. **Prove generated parity.** Update Python structural assertions for the
   shared progression and locale data. Assert inputs, labels, card order,
   SVG, alternate practice payload and applicable fallback routes. Compare
   every Hant guide and hub with English after normalizing documented
   differences, using prior Hant and English snapshots to isolate unexpected
   changes. Test the existing Hans fixture and its unsent route. Preserve
   script budget, pre-swipe English fixtures, and all metadata, hreflang and
   route assertions. Run
   `python3 -m unittest tests.test_zh_scale_pages tests.test_scale_pages`,
   `python3 tools/gen_scale_page.py --all --check`,
   `python3 tools/gen_scale_page.py --lang zh-Hant --all --check`, and
   `python3 tools/refresh_mutants.py --check` from the isolated checkout.
   Use the configured validation venv. Preserve per-file floors and add a
   corresponding regression-preserving mutation where supported by the
   checked generated-source path; the red-before/green-after browser
   witness is mandatory either way.
5. **Review, integrate and verify the actual preview.** The prior DEV
   localized-only merge recorded no Pages build and served stale markup.
   Include an accurate, comment-only adjustment to the already watched
   `tools/publish.sh` before the final exact-head gate. Compare entire
   publication inventories and bytes in both DEV and main modes with the
   same candidate before and after this change. The comment must affect only
   build triggering. Obtain independent source review, resolve findings,
   and require green hosted `validate` at the exact SHA of #1193. Verify the
   projected DEV tree preserves independently promoted work, then merge a
   same-head DEV PR. Require the actual new Pages revision and served HTML
   matching that tree. Check all 17 localized routes, reciprocal canonical
   and alternate behavior, DEV noindex, hub Practice entry points, and the
   reported progression journey on served DEV. A passing build with stale
   markup is incomplete. If this known trigger is ignored again, collect
   SHA, response digest and Pages evidence and ask only for the missing
   dashboard or approved alternate preview action. Keep advancing Full
   Screen independently. No main change until separate consent.

## Continuation and reviews

First executable step after both plan reviews pass is the browser red case in
the isolated Chinese test worktree. Record the pass and next action in the
current thread's lane ledger, notify the owner, and start that step in the same
turn. Record the tested SHA and served link along with implementation
verification. Integrator updates TRI-73 at review, implementation and DEV
milestones. Owner QA should use D Kurd 10 in iPhone Safari, exercise the full
three-step wrap and compare the rail on the same step; also try the restored
alternate C Sabye 9 Practice link. Maintain the main gate even when all
automated evidence is green.

Review rubric: no open blocker/high finding, observable acceptance for each
phase, preserved input and accessibility behavior, one implementation path
where it can preserve compatibility, exact English artifacts, resource and
target ownership, durable red/green proof, real deployed evidence and a
separate explicit main gate. Record findings and dispositions below.

## Review and local result

Two independent audits and engineering and design reviewed-plan passes found
no blocking issue. The native gstack engineering prompt ran, then submission
failed with EPERM on its local analytics log. An independent read-only
engineering review recorded its verdict. Design used the existing English guide
as the reference and the Impeccable and gstack layout rubrics. Independent
source review passed. The durable regression first failed because its observed
rail concatenated all three full Traditional Chinese announcements.

Local Chromium ran all 100 selected guide browser cases, including three new
Traditional Chinese cases. All 194 combined guide Python cases passed.
All 48 SVG diagrams stayed byte-identical and generated English guides
matched the previous RC, including Neotone and Serenity. A full publication
inventory comparison found identical DEV and production output with and
without the comment-only Pages trigger. Next, run the focused regressions
under mutation, then exact hosted validation and deployed DEV checks.

The first hosted run found that the one-card Serenity mutation still changed a
caller-local list after the shared helper began owning the rendered cards.
The fixture now supplies one card to the helper for Serenity only. The
original independent three-card assertion passed on the candidate and failed
under the mutation. Independent follow-up review passed. Generated pages and
runtime code have no changes in this follow-up.
