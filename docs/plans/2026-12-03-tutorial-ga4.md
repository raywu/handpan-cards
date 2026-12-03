# TRI-109 · Tutorial analytics and GA4 key event

Execute the app instrumentation after independent plan review. Base is Main `06df1e32` or its current successor. Keep the walkthrough layout, translated copy, eligibility, persistence, and editor behavior intact. Main still requires owner consent. GA4 verification follows the live deployment.

## Event contract

Reuse `track()` in `index.html`. Capture only a bounded `tutorial_entry` value, `first_time` or `replay`. No scale data, account ID, URL fragment, text input, new consent behavior or storage. Use four events so the funnel can report stages without a custom stage dimension.

| Event | Transition |
| --- | --- |
| `tutorial_start` | The automatic walkthrough claim or an accepted Menu Replay or explicit Restart opens step 1. Restart begins a replay. |
| `tutorial_editor_open` | The walkthrough opens the real scale editor, once per run. Both Add my scale and Use example count. |
| `tutorial_exit` | Skip, Escape, an accepted Restart, or an existing mode or tier action that closes the active walkthrough ends the current run. Repainting and editor close or save alone emit no end event. |
| `tutorial_complete` | Activate **Start practicing** on the last card after returning from the editor, whether the player saved or backed out. This is finishing the tutorial, independent of saving a scale. |

Keep only per-run in-memory facts needed to record entry and avoid double counts. Guard on the actual accepted entry/exit path. The generic close helper and its callers currently conflate Skip, Escape, and the last card action; explicit action plus current step is the completion witness. An ineligible Replay, old callback, double activation, rerender, or direct editor interaction yields no extra funnel event. Preserve the current two-tab first-run claim. Reset the run state on every terminal exit or restart.

## Ownership and acceptance

- Application lane owns the walkthrough analytics code in `index.html`, extends existing `FTUE:` browser paths in `tests/e2e.test.js`, and covers the existing analytics host/automation guard with the shipped `track()` fixture patterns. Use the production-host VM analytics-queue fixture for the automatic first-time payload, which can occur before a browser stub attaches. Use a targeted stub for browser Replay, editor and completion events, with a separate normal DEV guard check. Verify exact emission order/count for first-time, replay, restart, skip, Escape, existing mode/tier exit, post-termination activation, both editor paths, save and discard, and independent app operations. Keep existing assertions and floors. Prove the new key-event assertion catches a deliberate emitted-completion fault using the existing mutation harness. Use the browser runbook and a single host lease. No design review is needed for a telemetry-only change.
- Integrator obtains independent exact-source review and hosted Validate, then checks the same head on DEV. The served browser should exercise the walkthrough with a temporary capture stub and prove normal DEV does not send to production GA. No release regression in walkthrough presentation, saved scales, or routing. Roll back by reverting the narrow release.
- After owner-approved Main merge, verify controlled ingestion in production DebugView or Realtime on Handpan Theory property `559364443`, matching the site's measurement ID `G-QTYWB2HSSV`. Then mark the event as a key event, once per event, with no monetary value, and read back the designation. The current analytics connector exposes read-only key-event verification. If a writable Admin tool is unavailable, the property owner can make the change in GA4 Admin → Data display → Events. Record the ingestion and key-event evidence separately. Confirm whether an event-scoped custom dimension for `tutorial_entry` already exists. Create or request it only if standard reports need the entry split after verification. [Google key event documentation](https://support.google.com/analytics/answer/13128484)

First executable step after the plan review is to create an isolated checkout from verified Main, add the scoped witnesses, and instrument the accepted transitions. This lane can progress while German implementation approval and private search data are pending.

Independent engineering review passed after clarifying existing mode/tier exits and the automatic-entry assertion strategy.
