# Traditional Chinese locale handoff coordination

## Goal

Ship the corrected two-way Traditional Chinese locale handoff to verified DEV
for the existing Chinese RC. Keep saved language precedence, scope to localized
chart navigation and app entry, and preserve practice scale routes and the
existing surface design. Localizing About copy and adding locale routes are
outside scope. Production follows its existing consent and Safari gate.

## Hard rules

1. The integrator alone merges, deploys and operates shared infrastructure.
2. The integrator writes this document and assigns monotonic handoff rows.
3. Declare cross-file work in the queue and keep changes within owned files.
4. Keep deployment outside the browser and generation batches.
5. Deliver an independently reviewed exact RC through CI and a DEV PR.
6. Workers use isolated worktrees and local non-browser verification. The
   integrator holds the sole local browser lease.
7. On a blocker, reread the goal, take the smallest valid next step, report
   what is blocked, and keep other authorized work moving.

## Ownership

| Lane | Branch namespace | Owns | Never touches |
| --- | --- | --- | --- |
| App | codex/zh-handoff-app | index.html app markup/JS only, app unit tests | Python generator, browser suite |
| Guide generator | codex/zh-handoff-guides | generator, locale route sync/check, generated zh-Hant HTML, guide Python tests | app runtime and browser tests |
| Integration | codex/zh-language-handoff-release | browser tests, merged inline route data, suite floors, plan, tracker and release | concurrent worker changes |

## Sequencing

Review one plan, run the browser baseline, then dispatch both isolated workers.
Merge local worker results, generate route data with the combined sources, and
run final local validation and independent exact review. Run one exact hosted
Validate before integrated shared DEV promotion. Then verify the served app,
all translated routes and the two-way language handoff.

## Briefings

App lane maps existing links to published localized charts and resolves an
incoming language hint. Generator lane annotates localized app entry points and
supplies the publish-backed route inventory. The integrator proves the
cross-surface handoff and preserves independent release gates.

## Status

| Lane | Branch | State | Evidence |
| --- | --- | --- | --- |
| Plan | codex/zh-language-handoff-release | Passed | Engineering and design addressed |
| App | codex/zh-handoff-app | Building | Isolated worktree at c399c015 |
| Guides | codex/zh-handoff-guides | Building | Isolated worktree at c399c015 |
| Integration | codex/zh-language-handoff-release | Building | ZH-HANDOFF reproduced en versus zh-Hant |

## Handoff queue

| # | From | Ask | Status |
| --- | --- | --- | --- |
| 1 | Integrator | Freeze lang, LOCALIZED_CHART_ROUTES, and published inventory ownership in the reviewed plan | RESOLVED |
