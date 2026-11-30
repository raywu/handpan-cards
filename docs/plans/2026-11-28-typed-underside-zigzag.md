# Typed Standard underside zigzag

Execute after independent review through verified editor RC. Owner authorized
preview publication. Main merge remains gated separately.

The owner’s Safari case #2 entered `[B2] (D3) [E3] [F3] A3 C4 | D4`. The
current preview puts F3 at U1, B2 at U2 and E3 at U3. The earlier test checked
guide membership and count, which let this pitch-to-position defect pass.
The verified F3 Low Pygmy 18 underside starts bottom-right and alternates
left/right upward (U1 C3 @300, U2 Db3 @240, U3 Eb3 @0). Use that order on
the existing editor guide angles rather than copying the instrument geometry.

## Plan and verification

- Extend the required `EDITOR-RC-TYPED-GUIDED` browser case on revision
  `48b89b86` before changing the app. Enter the literal Safari line through
  the input at 380px portrait. Assert the pitch, displayed U-number and
  SVG note quadrant, with B2/U1 at 290°, E3/U2 at 250°, F3/U3 at 340°, and
  five visible underside guides. Verify Undo/Redo, Save/reopen and share.
- Replace the nearest-angle ranking only in `editorTypedBottomGuides` for
  untouched Standard drafts. Order the existing guides by their physical
  underside slot numbers and take the first N. Use the same order as the
  verified instrument, with an explicit Mirror Bottom still reflecting the
  angles. Keep the solver check and existing fallback for over eight notes,
  incompatible placements and explicit layout data. Layout engine, built-ins,
  print, gesture targets and saved records stay outside the code change.
- Assert the complete guide sequence 290, 250, 340, 200, 20, 160, 70, 110
  in the shell suite and include two-note and all-eight cases. Exercise a
  fresh field-form entry through its shared text commit and an existing
  custom underside angle through edit, saved and share round-trips. Preserve
  Neotone and rim/Cyclops behavior. Add a generated mutant that restores the
  old nearest-guide path and require the named browser check to kill it.
- Run focused red/green, affected shell/model/layout and browser cases,
  render freeze, mutation and independent final review. Use exact-head
  validate plus the hosted editor suites before owner rechecks #2 in Safari.
  Publish through the current editor RC without changing the Coffee route.
  Revert the small editor commit or restore the prior RC if verification fails.

Source and tests share one isolated worktree, with the integrator owning the
single browser slot. The Coffee lane has owner approval and waits for the
release order decision and DEV integration.

## Independent review amendments

Engineering reproduced the screenshot exactly by typing B2/E3 and then
adding F3 in the line. The existing frozen resize inserts at the midpoint
of the widest gap. Fresh three-note entry lands on a different incorrect
set, so cover both. Also cover the first typed bottom added to a top-only
draft. Preserve upper arrangement in bottom-only edits. Use a transient
marker with the last auto-seated bottom pitch list plus a geometry check
to distinguish those drafts from manual pins and reopened saved data.
Keep the prior nearest-guide or frozen-resize fallback if the ranked
proposal fails. Under deliberate Mirror Bottom, reflect the pitch
coordinates but keep the engine’s physical U-numbering on ties.

For publication, create a fast-forward atop the current shared RC alias.
Keep its Coffee preview files and publisher rules, verify the Coffee route
hash, and verify the editor index against the CI-reviewed bytes. Review
approved subject to these amendments.

## Verification checkpoint

The browser case failed with the exact reported ranking on 48b89b86:
B2/U2/20°, E3/U3/160°, F3/U1/270°. The candidate paints B2/U1/290°,
E3/U2/250°, F3/U3/340° for both the incremental edit and the fresh paste
at 380×667. It keeps those positions through Undo/Redo and Save/reopen.
The required case also covers share, and the form case covers adding the
first underside pitches to a top-only draft. The shell matrix checks every
one-to-eight-note prefix, lower-pitch entry, removal, a mirrored pair
and manual angles. Explicit manual movement clears the transient marker
even if the note later returns to its original guide.

Independent implementation review passed after fixing escape handling in
the SVG assertion and protecting that return-to-guide manual case.
The 22 selected editor browser checks and all eight frozen-render checks
passed. Both new mutation checks failed for their intended assertions.
The next action is exact-head validate on editor PR #1049, followed by
byte-verified publication and hosted cases.
