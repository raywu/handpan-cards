# Avoid unused validation work in the editor shell scan

Three green hosted runs measure editor_shell.test.js at 495.0, 854.5 and
855.9 seconds. The general browser suite on the same shard took 359.9 to
381.0 seconds. Archived per-case timing attributes over five minutes of
local work to the four staged-push scans. The scanner currently invokes
the independent staged-commit oracle for every attempted push. Its output
is read only when the UI edit refuses a push.

In tests/editor_shell.test.js, move the oracle invocation inside the
existing refusal branch. Keep every push, refusal, hit check, assertion,
Ding, angle, state traversal, and mutation selector. The oracle clones
its stage input. Confirm the direct edit and its oracle do not mutate the
visited model. Leave the other scans, helper infrastructure and app code
unchanged.

Run the slowest group on the same host with the same Node version before
and after. Record every output counter and failure list for that group and
compare them exactly. If the change shows a worthwhile reduction, run all
four named groups and an existing draw or refusal mutant before staging.
Full exact hosted validation remains required on any release. Keep this
rehearsal independent of the current Full Screen and Chinese release heads.

Worktree: /private/tmp/hpc-ci-rcf5-scan. Baseline d5ade8e6.
