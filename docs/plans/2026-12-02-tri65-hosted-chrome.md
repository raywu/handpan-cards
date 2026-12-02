# Stabilize the hosted JavaScript browser gate

## Decision and evidence

The TRI-65 drag-selector PR is test-only. Both hosted attempts failed the existing first-touch Undo case. The app does not receive click at the window's early capture listener although the pointer and touch targets are valid, enabled, stable and uncancelled. The focused hosted diagnostic reproduced the result with runner-installed Google Chrome 158.0.8127.36. It also reproduced in the November 28 CI serial pilot. Both older Debian Chromium and macOS Chrome 159 passed focused cases.

Same-runner Ubuntu comparison 46992745104 rotated startup order across six hosts. The installed Chrome wrapper passed 9/12, and its direct binary passed 11/12. Chrome for Testing 158.0.8127.36 passed 12/12, including initial launches. Versions of the runner-provided browser varied between 158.0.8127.36 and 158.0.8127.88. The controlled archive produced the normal pointer, touch, mouse and click sequence. This supports a different validation binary; the underlying browser cause remains unresolved. Archived full-shard diagnostic 46993318268 runs the exact uninstrumented candidate tests and is a prerequisite to the implementation below.

## Workstream

After the uninstrumented full shard passes, add one pinned official Chrome for Testing download step to the shared validation workflow's JavaScript matrix. Both JS shards exercise browser surfaces. Use the exact known-good version, verify the downloaded archive against the SHA-256 recorded in the step, export CHROME_BIN, and assert that the existing CDP resolver finds that exact binary. Fail explicitly for a fetch, digest, extraction or selection failure. Both hosted JS shards use the same binary. Leave local browser discovery, app source, the touch gesture and every test assertion unchanged. The mutation proof jobs and panel-fit probes already passed on the installed browser and remain independent checks. No permanent change goes on the diagnostic branch.

The integrator owns .github/workflows/validate.yml, its affected mutation contexts if any, and this plan in the existing TRI-65 release worktree. Independent engineering reviews before edits and at the exact candidate. No frontend design review is needed for this CI change.

## Verification and rollback

Check actionlint (compare existing unrelated warnings), verify the selected executable and version in both shard logs, confirm tests and suite-health floors are unchanged, and refresh only stale mutation context. Run full hosted Validate on the combined exact RC after the archived full-shard diagnostic. Verify both JS shard reports cover their normal files and there are no skips or swallowed failures. Record setup time and any difference in suite wall time. Only promote to DEV after success and then prove unchanged app bytes and the editor journey. Main requires owner consent. The browser provisioning commit can be reverted independently of the selector commit.

Conditional independent engineering plan review passed. During a future browser update, verify the replacement archive digest and run the focused native Undo and full hosted Validate before changing the pin.

Archived full shard 46993318268 passed on Ubuntu. The uninstrumented editor file ran 625 tests with zero failures and zero skips, and the shard emitted its result artifact. The instrumented installed-browser shard passed once separately, consistent with intermittence.
