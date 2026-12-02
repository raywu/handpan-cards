# TRI-65 missing click after a touch drop

Hosted Validate 46985070412 attempts 1 and 2 failed the existing touch OQB test with identical event lists. Hosted serial pilot 46126680783 attempt 1 recorded the same sequence on November 28. The first Undo press reached the enabled button at pointerdown, touchstart, pointerup, and touchend. The existing window capture did not see click. The test-only mutation-selector change does not modify this test or product bytes. Four isolated macOS replays passed.

## Diagnostic lane

The integrator owns a disposable diagnostic worktree from exact b0aea7a0. Use the shared browser lease. First seek a clean reproduction using the existing unchanged touch test on Linux, logging Chrome version and selected count. A local Linux arm64 Chromium run is directional. Hosted Ubuntu x64 Google Chrome is the release environment. Compare exact Main and candidate where a failure can be found.

Before changing product or test behavior, capture event order, trusted and primary flags, default prevention after dispatch, Undo node identity, disabled and inert state, viewport position, pointer capture and a separately targeted first click. Use the existing temporary diagnostic for a starting point. Keep observation failure-safe, with cleanup and bounded event history. Keep the native touch gesture and one-press Undo assertion. Do not synthesize a click, add a product delay, skip the test, change the suite floor or retry a failing test inside the suite.

If needed, run an isolated hosted diagnostic with the same runner and matching browser settings. Preserve one focused run and the original full browser shard context. Establish whether a valid click arrives and is canceled by app code, whether stable target coordinates changed, or whether the browser never dispatches click. Only propose a source or harness repair after discriminating evidence. Review the diagnostic plan and any repair independently. Keep PRs #1224 and #1225 gated while their full Validate is red. No production or DEV release from this diagnostic worktree.

Independent engineering review passed. Capture early window events before application listeners and follow them through bubble and post-dispatch snapshots. The app's trailing-click filter calls stopPropagation, so an absent early capture click and a blocked target listener are distinguishable. Correlate the drag release with the first Undo gesture. Capture prevented defaults, target identity and both hit tests without forcing a click.

The unchanged focused case passed five times on Debian Linux x64, Chromium 156.0.8078.114 and Node 22.23.5, with no skips. The next diagnostic targets hosted Ubuntu with separate focused and original shard-context jobs. The manual diagnostic workflow exists only on the dedicated branch and has read-only permissions.
