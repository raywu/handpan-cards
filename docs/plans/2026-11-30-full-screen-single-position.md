# Full Screen button in one position

Mode: execute after independent plan reviews. Stop at owner Safari QA and
explicit main-merge consent after verified DEV. AFK continuation is armed for
authorized work. Use the Codex review and scheduler adapters for the local
reviewed-plan and swarm skills.

## Goal and decision

In all three regular practice modes, show one 44 × 44 CSS px Full Screen
button horizontally centered above Next. On Nov 30 the owner chose this
position throughout, with a smaller card only where needed to clear the
button. This supersedes the earlier beside-Next exception. The card remains
horizontally centered. Where a collision occurs, use existing space above
the card before reducing its 63:87 size. Keep the Menu, Previous, Next,
Reroll, progression rail, playing tip, focused 720px cap, app URL,
card state, history, focus, editor, and print behavior. Chinese hub markup
and all release metadata are out of scope.

Shipped adaptive DEV `7fe5b54b` serves the Full Screen app from
`819e0d18` on #1190. Owner screenshots show the position change between
modes. The archived Chromium/CDP matrix records beside placement on A/B at
320 × 568, 375 × 667, and 390 × 745, among other sizes. These are current
test budget rows. A centered-only cap is estimated to cost up to 54px of
card height in the sampled A/B layouts. Keeping the card's top in the
existing main area brings the estimated loss at 320 × 568 and 375 × 667
down to 27px in a dry layout calculation. The exact baseline CDP receipt
`/private/tmp/hpc-fullscreen-single-placement-planning-v2.ndjson` covers
144 cells across all three modes and both emulations. It predicts the A/B
card height at 320 × 568 will go from 331.31px to 304.31px in both emulations
and at 375 × 667 from 421.34px to 394.34px. At 390 × 745 estimated height
loss is 0.91px (473.25px to 472.34px), and A/B 380 × 780 is unchanged.
Short progression at 320 × 520 already uses a centered cap. The dry fit
can recover roughly 21px with upward space (the 328.27px natural frame may
reach 307.30px, versus the earlier measured centered cap of 286.3px).
The 27px figure is the largest estimated reduction across the sampled grid.
The changed geometry must still be measured with the implemented fit.

## Ownership and sequence

| Lane | Base or worktree | Owns | Next |
| --- | --- | --- | --- |
| Full Screen | #1190 at `819e0d18`, `/private/tmp/hpc-post-pitch-release-rehearsal` | `index.html`, existing Full Screen/geometry assertions in `tests/e2e.test.js`, adjacent focused mutation contexts only if stale, the Full Screen brief and this plan | After required plan reviews, freeze a read-only same-browser geometry comparison and establish a red against the adaptive layout, then implement |
| Traditional Chinese | #1193 at `54c32279`, `/private/tmp/hpc-zh-hant-release-ct` | Existing localized release and its human approval | No source changes. Owner reviews verified DEV and separately authorizes main |

Run engineering and design review independently. The read-only scheduler
keeps Chinese approval independent from the Full Screen lane. Recheck branch
tips immediately before promotion, serialize local browser leases and actual
shared DEV integrations, and run independent hosted checks in parallel when
applicable. The integrator alone merges, verifies deployed revisions, and
updates Linear. Preserve dirty work. No lane merges to main on its own.

## Implementation and measurable acceptance

1. **Baseline and fit decision.** On the exact adaptive head, collect resting
   card and main rectangles, Next/Previous/Menu/Reroll/Shuffle rectangles,
   footer height, rail and tip hit areas, viewport, and focus inset. Use
   the installed Chromium/CDP helper with serialized runs. Cover A/B/S at
   320 × 480/520/521/568/620, 375 × 667, 380 × 780, 390 × 745/844, 430 × 820,
   existing short landscape, tablet and desktop rows, plus the deployed
   380px case. Use consistent emulation and default/longest relevant locale
   labels. Prefer the existing centered rectangle whenever it clears.
   Freeze numeric expected exceptions after observing the exact proposed
   geometry. Investigate any measured A/B loss over 28px on the previously
   budgeted viewports or increased loss on the already-capped 320 × 520
   chord-progression case before editing legacy oracles. If geometry cannot
   meet those bounds while preserving controls and one anchor, present the
   measured tradeoff for owner decision. Clear rows keep original geometry
   within 1px on each edge, and chrome budgets remain fixed.
2. **Red witness, then one rule.** Change the existing compact entry test to
   expect above Next in every row, including the 320 × 568 locale loop.
   Run it on the unchanged adaptive CSS and record the failure. Remove the
   beside-position CSS, its Shuffle width override and the fitting dataset
   toggle. Use one stable fit calculation around the existing fixed
   above-Next target, using its rectangle plus the existing 4px focus
   clearance. For a collision, compare usable height above the target
   with the proportional height reachable to its left while horizontally
   centered. First use the original full size if shifting up inside main
   can clear it. Otherwise keep the largest proportional size that stays
   inside main and clears any one separating axis. Move up only as far as
   needed. Preserve the existing compact footer structure and rail padding.
   Use main and footer as the observed inputs. Read a size that represents
   the unmodified resting card without duplicating CSS viewport constants
   or feeding a previously fitted or swiped rectangle back into the fit.
   A synchronous, paint-free measurement of the natural layout is acceptable
   when resolving this with current CSS, provided it cannot resize the
   observed containers or oscillate. Exclude the focused view and print;
   keep the existing safe capability guard for the app VM and measure once
   on supported browser boot/resize. If an observer-unavailable browser is
   in scope, verify a safe initial and resize fallback without restoring any
   alternate entry location or throwing. Do not change the swipe transform.
3. **Bounded oracle changes.** Update only the explicitly measured width
   floors at 320 × 568, 375 × 667 and 390 × 745 if affected and the exact
   320 × 568 origin card rectangle if affected. Record old and new literal
   values, why the change is required, and the owner-approved decision in
   the commit. Retain old max-chrome checks, About visibility, position and
   size baselines at unaffected viewports, and all original Full Screen
   focus/route, rail, history and print tests. Assert 44px hit geometry and
   focus ring clearance at the compact edge. Add same-mode comparison
   that the button clears the fitted card, the card stays proportional
   and within main, safe frames retain original geometry, and a card with
   extra loss or needless movement would fail. Measure true no-overlap
   on the existing controls, both ends of the Advanced rail, current tip
   and selected chord. If a longstanding assertion is found to assume an
   unchanged maximum rectangle at a colliding viewport, record the precise
   approved adjustment and protect the unaffected rows rather than broadly
   replacing the oracle.
4. **Verify and release.** Adversarial checks prove the shipped adaptive
   version fails the fixed-position witness and a cap/offset-disabled
   variant fails a compact clearance witness. Run unchanged named
   Full Screen mutations `e_fullscreen_cap.patch`,
   `e_fullscreen_entry.patch`, `e_fullscreen_reload.patch`; check contexts
   with `python3 tools/refresh_mutants.py --check`. Run
   `node --test tests/app.test.js` and
   `node --test --test-name-pattern='FULL-SCREEN:|the card keeps its origin/main size and position|the header and footer stay inside their pixel budget|D-12:|switching to mode S|the footer controls share|landscape mode S' tests/e2e.test.js`
   in the owned worktree via the existing supervised browser lease. The
   selected set contains three Full Screen cases, two legacy geometry
   cases, and five progression cases. Run
   `node --test --test-name-pattern='EDITOR-RC-LANDSCAPE|^OQB.click.elsewhere.after.drop.fires' tests/editor_e2e.test.js`
   for the three existing editor regression cases affected by the
   shared app resize boundary. Record exact selected/pass/skip totals,
   genuine Mac/browser limitations, and before/after measurements.
   Check Safari-safe behavior using standards-supported browser APIs;
   physical Safari remains owner QA. Require independent exact code
   review, full hosted Validate at the final #1190 head, same-head DEV PR
   and a verified actual DEV revision. Rerun the affected 320px/380px,
   short landscape, tablet and desktop journeys on served DEV and confirm
   the existing Chinese hub serves exact bytes and remains noindex.
5. **Recovery and stop.** Keep `819e0d18` as the last verified Full Screen
   fallback until the new DEV deploy passes. If CI, merge projection,
   deployment identity or served journeys fail, hold the feature, capture
   the precise failed step and correct the isolated candidate. If a shared
   DEV rollback is needed, use the authorized reviewed dev-revert workflow
   without undoing the Chinese changes. Notify the owner after plan review
   passes and after served DEV QA is ready. Production requires owner
   Safari verification and separate explicit main approval for #1190.

Sources: the approved Full Screen brief and implementation plan, November
30 owner screenshots and decision, previous CDP matrix
`/private/tmp/hpc-fullscreen-compact-comparison-cap.ndjson`,
[repo release rules](../../CLAUDE.md), [test contract](../../tests/CONTRACT.md)
and [browser runbook](../testing/browser.md).

## Review decisions

Engineering and design passed with verification nits. Retain horizontal
centering and replace the short-progression vertical center check with
a smallest-upward-shift and maximum-size check. Exercise the named
portrait and landscape card-fit cases in addition to the previous matrix.
Check the button's visible focus outline against the rail and neighboring
controls. On one physical phone verify all three practice modes with
Safari toolbars expanded and collapsed.

The native engineering prompt generated successfully. Result submission
failed with EPERM writing the local gstack analytics timing file, so the
independent Codex engineering fallback is the review receipt. Design
review applied Impeccable and the gstack design rubric in Codex.
Swarm advice S1–S3 was used without changing any release gate.

## Local implementation evidence

Across 144 Chromium viewport/mode combinations, the card stayed within its main
area vertically. Flash-card modes lost up to 27px of card height. The 380 × 780,
844 × 390 and 768 × 1024 cards retained their prior dimensions. Compact
progression at 320 × 520 fit a 307.3px card. The initial browser regression failed
on the preceding build because the button moved beside Next at 320 × 480.
Independent implementation review passed. The browser assertions now check a
compact size cap, the minimum upward shift, the 44px target and focus clearance.
Local evidence includes 804 app tests, 36 practice browser checks, 3 editor
browser checks and 3 Full Screen mutation kills. Hosted exact-HEAD CI and
served DEV verification are the next release gates.

The first hosted run exposed a browser test that read the card before resize
settled and retained the old width floors. The settled test reproduced the two
intended compact reductions at 375 × 667 and 320 × 568, with all header and
footer limits still met. Both affected card-width floors now match those
measured dimensions. The other four width floors and all portrait and
landscape chrome limits retain their previous values and tolerances.
Independent review and all nine targeted checks passed. The new exact head
goes through full hosted Validate.
