# Replay Tutorial in Resources

The owner requested restoring Replay Tutorial near its original Resources
position and approved scrolling in the desktop sidebar. The practice card
and existing Menu layout define the presentation. Restore a full-width Replay
Tutorial button immediately after About in Resources, before Language.
Use the existing button treatment and at least a 44px target. The sidebar
may scroll independently, with its Coffee footer still pinned.

One integrator owns app markup, panel focus traversal and affected tests.
Review the plan independently before editing. Use the approved copy and
FTUE behavior without changes. Menu order must be About, Replay Tutorial,
Language, Coffee. Keyboard focus scrolls all four into view in both
directions, including when Replay is hidden during a lesson. Keep the
Language control full-width, navigation and layout of other controls, and
the existing panel width and short-phone safe-area rules.

The focus and resource tests will require the new visual order and keep
About and all resources individually full-width. Where compact desktop
tests previously required the shelf to fit without scrolling, bound any
additional scroll by the Replay row's actual footprint plus its gap and
exercise real Tab traversal with the footer pinned. Preserve existing
Practice-display budgets, no sideways overflow, and mobile input. Verify
mouse and keyboard at 1024×700, 1280×800, 380×800 and 667×375. Run existing
app and browser Menu, FTUE and real/fallback font-fit selectors. Maintain
associated mutant intent and generate context through the repo tool.
Open same-head Main and DEV PRs after independent final review. Verify
shared DEV after exact full Validate and hold Main for owner consent.

Independent engineering and design review passed with one amendment.
The integrator also owns the panel-fit oracle if its unchanged baseline
flags the intentional extra row. Retain all original fit allowances and
allow only the measured Replay footprint for the independent desktop
scroll region, with order, reachability, and pinned-footer witnesses.
Hiding Replay during an active lesson must leave no empty row.
