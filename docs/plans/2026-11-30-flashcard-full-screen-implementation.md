
## Repair after hosted geometry failure

Hosted Validate 46533878289 caught a 6px vertical shift of the regular practice
card at 380 × 780. Keep the existing card and footer geometry checks. Remove the
portrait footer margin override and measure the actual card, Advanced rail,
Shuffle and Next rectangles in the approved matrix. Use an absolutely positioned
44px target beside Next in the shortest portrait band if above-Next clearance
fails, as approved by the owner. Keep above Next elsewhere. Limit the exception
to the measured dimensions and verify the breakpoint on both sides. If there is
insufficient space beside Next, identify the conflicting control before changing
any other layout.

The Full Screen lane owns this CSS and the affected browser assertions in
`/private/tmp/hpc-post-pitch-release-rehearsal` at `7e70c354`. First remove the
margin override and capture the old and new geometry on the same browser. Run
existing card/chrome and About-origin geometry tests, the Full Screen matrix,
and locale checks for the shortest width, including hit targets, focus rings,
and both ends of the Advanced rail. Verify native print and run the existing
Full Screen mutants before exact-head review and hosted Validate. Keep the
existing geometry expectations from main.

In the existing short Chord Progression footer, Reroll occupies the slot beside
Next. Keep Full Screen above Next and cap the regular card at the largest
proportional size that clears the button and its focus ring. Compute the cap from
the existing main and Next rectangles, independent of the card's measured size,
so resizing cannot alternate between layouts. Test at 320 × 520 and 320 × 521,
compare reserved footer controls and track widths, and verify that any card
reduction stays local to the short progression layout.

Local Chromium verification passed 11 named cases, including the original
card-position and chrome budgets, focus/print restoration, progression rails
and validation at 320 × 480, 520, 521 and 568. With the same test progression
at 320 × 520, the card was 286.3px tall instead of 328.3px. The footer position,
Next, Reroll slot, playing tip and 110px rail retained their original geometry.
At 320 × 521 the original card geometry was retained. The compact verification
also checks every shipped locale in both flashcard modes at 320 × 568.
