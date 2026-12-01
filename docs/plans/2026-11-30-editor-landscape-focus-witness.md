# Editor landscape focus verification

Hosted Validate 46546077368 failed the clean editor-landscape baseline at the
post-resize Name focus assertion. The same symptom predates Full Screen. Four
paired Chromium replays passed on both d5ade8e6 and c3a0492f. The hosted log
does not record focus immediately before changing viewport, so it cannot tell
whether the click acquired focus or the viewport change lost it.

The browser case currently clicks a moving target as soon as the drawer is
hittable, then reads the field without confirming that typing reached it.
Wait for the stacked drawer to finish opening before clicking Name. Check
focus immediately after the real click and assert that typed text reached Name
before changing viewport. Keep the existing post-resize focus and unchanged
value assertions. Attach named state and dimensions to any failure. Do not
change editor behavior while the evidence leaves the application failure
unresolved.

Work only in the Full Screen worktree
`/private/tmp/hpc-post-pitch-release-rehearsal` on `c3a0492f`. Rerun the
named browser test and its existing wide-dock mutation using the isolated
browser lease. Rerun the exact hosted gate and map any recurrence to the new
checkpoint. If a focused Name field still loses focus during resize, preserve
the checkpoint data and plan the product repair separately.
