# TRI-65 editor drag mutation selectors

## Evidence and finish line

In hosted full validations 46943176797 and 46969681560, the three drag E2 mutations each took roughly 17 to 26 seconds between verdicts. They use the same selector for three viewport tests, each with four real gestures. Use those timings to rank the work and measure the baseline and candidate locally with the same browser. The finish line is a reviewed test-only change, full hosted validation, and an unchanged app verified on DEV. Main requires explicit owner approval.

## Scope and regression checks

The integrator owns tests/editor_e2e.test.js, the three dux mutation headers, and the editor test floor in tests/suite_health.py. The independent reviewer owns the plan and final review and does not run a concurrent browser. Use branch codex/tri65-drag-selectors in /private/tmp/hpc-tri65-drag-selector. Product design and app code are outside scope.

Register each existing viewport and gesture pair as a separately selectable test. Preserve the exact viewport, setup, native input, assertions and case order. Raise the editor test floor to reflect the net nine cases. Select one named 390×844 case per mutation, matching its fault: drop, touch cancellation, or Escape. Keep the fourth off-pan case in regular CI. Leave all three patches' changed lines and the remaining suite selections intact.

Run the old selector on clean and mutated baseline and record elapsed time and the first useful failure. Use a single browser lease. Run all 12 candidate cases clean and verify names and counts. Run the three individual selected cases with the unchanged fault, compare the relevant checkpoint against its baseline assertion, and run the normal single-list mutation sweep. Reject a selector whose fault reaches a different failure or whose host overhead outweighs the savings. Check all mutant patches apply. Inspect the diff and obtain independent final review. Run full exact-head hosted Validate before promoting to DEV, confirm the app bytes and a normal editor open on served DEV. Revert the isolated test-only PR if CI shows selection drift.

Independent engineering plan review passed. Compare the complete three-mutant sweeps to include the gate's shared clean baseline for the old selector and the three clean starts for the new classifiers. Assert one clean test per new selector and twelve in the regular drag E2 selection, with zero skips.

## Local verification

The three baseline cases and twelve candidate cases passed with no skips on the same host. Each focused fault ran one case and reached the original 390×844 checkpoint. Drop timed out waiting for the successful-drop drawer state, while touch cancellation and Escape timed out waiting for the drawer to restore. Complete mutation sweeps both killed 3/3. Elapsed time was 57.93s before and 20.75s after, including clean-start and mutated-start costs. These are local measurements. Hosted release time depends on shard scheduling. Independent source review confirmed unchanged assertion bodies, fault hunks and app bytes.
