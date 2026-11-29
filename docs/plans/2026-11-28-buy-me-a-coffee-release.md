# Buy Me a Coffee release candidate

Owner approved both outlined buttons and their mock placements. The Menu
footer stays above the fold and outside the scrolling controls. About shows
the same action directly below the introduction. Both open the public Handpan
Theory profile separately from the app. Keep practice, the editor, saved data
and share routes unchanged.

## Reviewed work

- Product and localization own `index.html` and `data/i18n`. Use the approved
  outline and existing spacing ramp. Preserve focus and the desktop frame.
  At short landscape heights, use the existing two-column scrolling grid so
  controls stay reachable above the footer.
- Verification owns the browser cases, fit probe and mutations. Check 44 CSS px
  hit targets, complete visibility and hit testing on first open and after
  scrolling. Verify keyboard order, destination and locale fit. Engineering
  and design reviews passed with these checks included. Darken the outline
  slightly to meet 3:1 contrast. Run a final independent review of the candidate.
- The test contract and browser runbook require red/green evidence and track
  the affected device check through release.

## Release gates and evidence

The two BMC browser cases failed on `10b1eb04` in Chromium because the targets
were absent, then passed on the feature. The previously reported iPhone
in-app browser issue was the Menu footer being invisible at first open.

Use worktree `/private/tmp/hpc-buy-coffee-rc` on `codex/buy-me-a-coffee-rc`.
Verify the exact app bytes served on the isolated preview, then record the
owner’s iPhone check for Menu on first open, after scrolling, and About.
Complete hosted validate and DEV verification before merging, using the
release lane once its slot is free.

## Preview handoff

App bytes from candidate `80c98706` were deployed on an isolated,
noindex preview route. SHA-256
`98ffe21ef770c580cb9c17d1bbe9baf8a633cdaaa0efe56a69303c61a4b549b7`.
The editor root retains its separately verified app bytes. The final
mutation-only correction does not change the served app.

- Local focused results: 39 browser cases and 47 app assertions passed.
- The full panel fit probes passed with real and fallback fonts, each with
  13,905 measured cells and zero skips. The seven implicated browser mutants
  were killed after refreshing the ancestry and short-landscape mutations.
- A fresh browser verified both served links and keyboard order at 320×568,
  380×680, 667×280, 844×390 and 1280×800. It verified the Menu link before
  and after scrolling and the About link on first open.
- [Product preview](https://claude-rc-upgrade.handpan-cards-dev.pages.dev/buy-me-a-coffee-rc?v=80c98706)
- [Editor smoke on the preview publication](https://github.com/raywu/handpan-cards/actions/runs/46221269117)

Phone QA is pending. The UI release slot is occupied by editor PR #1049.
After that slot clears, open the Coffee release PR, run full hosted
`validate` at the candidate head, and verify the actual DEV integration
before a production merge.
