# Keep Traditional Chinese across the app and scale guides

Mode: execute after independent reviews. AFK continuation is active. Finish at a
verified shared DEV RC. Owner Safari verification and explicit main approval
remain separate release gates. Refs TRI-73 and PR #1193.

## Outcome and baseline

A player reading or using Traditional Chinese can move between the app, hub and
guides without changing the picker. An explicit app language choice still wins.
The DEV baseline opened the same D Kurd 10 from its Chinese guide in English on
an English browser and in Chinese on a Taiwanese Chinese browser. Explore went
to the English hub in both cases, even after explicitly selecting 繁體中文.
The owner's recording shows English content in About and its chart entry
points. About copy translation and additional locale routes are outside this fix.

Source and evidence: main 5ac9795c, prior Chinese RC 2f2f9f2f3, DEV e47b729e,
composed release c399c015 in /private/tmp/hpc-zh-language-handoff-release,
recording, /private/tmp/hpc-check-locale-new-visitor.tap, guide parity plan,
CLAUDE.md, tests/CONTRACT.md and docs/testing/browser.md. This is a repair to
existing approved Operate and Read surfaces. Preserve control placement,
labels, page structure and visual composition.

## Decisions and exact interface

- Localized hub and guide Practice actions, C Sabye alternate, and Serenity
  Practice use /?lang=zh-Hant# followed by exactly the old fragment. The
  existing localized guide Add a scale and hub/guide brand Home links
  use /?lang=zh-Hant#add and /?lang=zh-Hant, respectively. These existing
  entry points carry the same source locale. Cross and Also try links that target app routes
  (including D Kurd 9 and C# Annaziska) carry the hint as well. The generator uses one helper
  that annotates only same-origin root-relative app entries. It receives the
  page locale explicitly, including in the alternate Practice renderer.
  Preserve exact payload escaping, text, link semantics and English hrefs.
  Use static anchors that still work when guide scripts are off.
- App precedence is valid explicit saved choice, one recognized entry locale,
  supported browser language, then English. Use exact published locale
  identifiers and reject unknown, malformed, duplicate or unsupported hints
  as browser Auto. The URL hint survives in-app history and reload without
  writing the preference. Choosing an explicit language persists it normally
  and takes effect over the hint. Choosing Automatic removes that explicit
  choice and resolves the visit language again. Use the same Auto resolver
  for the app and the Automatic label. The selected option remains Automatic
  when it inherits a hint. Use the existing Back and Forward URL model.
- Update Explore and About chart links in place with the resolved locale.
  Match a published translated hub and guide where available. For an
  untranslated page such as the Neotone overview, use its actual English
  href. Resolve from the initial English href on each language change so
  repeated toggles leave the anchors valid and focused. About's Try these
  scales app hashes still open Practice. English static markup is the
  no-script baseline for links. Add the existing chart links to the About
  keyboard focus cycle in document order. Preserve the first Tab to Coffee,
  wrap and Escape. About prose retains its English language annotation.
  Handpan 101 and About copy are unchanged.
- App lane inserts a one-line const LOCALIZED_CHART_ROUTES declaration before
  its first use. Its value is an object of locale keys, each containing a map
  from English chart href to localized href, including the hub. The guide
  worker derives it from the existing discover/prefix inputs and verifies
  the matching committed generated output exists in the published directory.
  Integrator runs tools/gen_scale_page.py --sync-app-locales after both lanes
  merge. The same command with --check verifies drift and is invoked by the
  existing Python locale suite. Keep the mode separate from --all so the
  current generation and fixture site-root contracts stay intact. Use this
  inventory as both supported arrival-locale set and outbound availability.
  Hant is the existing release locale. No Hans publication or route probe.
- The header's outgoing native/capability, clipboard, and fallback URL
  omits the accepted locale hint and preserves other query parameters and
  the app fragment. Keep full current href for asynchronous staleness
  detection. Ordinary app URLs with no valid arrival hint keep the existing
  behavior. Existing scale exports already use locale-neutral share links.
  Keep canonical/hreflang, indexes, static English routes, and analytics
  privacy. There is no locale redirect.

## Execution and gates

The [coordination record](2026-11-30-zh-language-handoff-coordination.md)
assigns the app JS/markup and app unit tests to one isolated worker; the
generator, generated Hant pages and Python guide tests to another. The
integrator owns the browser tests, floors, merged generated app line and
release. Workers do not run the host browser. Keep one browser lease.
Both implementation lanes run after reviews and share the interface above.

1. The integrator first adds a durable real-browser case with a fresh English
   browser. Click D Kurd 10 Practice from its Hant guide. Assert the same
   deck, a Traditional Chinese app with Automatic selected, and Explore
   returning to the Hant hub. Record the observed red on the composed base.
   Run the same journey with saved English and check English UI and hub.
2. The app worker repairs language resolution, resolves existing links
   by their static hrefs, and ensures neutral share URLs. Prove precedence,
   no persistence, unsupported or multiple hints, and independently
   expected clipboard, native and fallback values. Keep current-location
   staleness and storage semantics. Use existing app unit primitives.
3. The generator worker repairs static app links and implements inventory
   sync/check. Run tools/gen_scale_page.py --lang zh-Hant --all and its
   --check version, plus --all --check for English and both guide Python
   suites. Compare each fragment with the prior payload, including built-in,
   shared text and the alternate. Assert all 17 hub Practice entries, 16
   guide Practice/Add actions and localized Home destinations. Audit every
   root-relative localized app anchor, including cross and Also try links. Existing
   tests comparing full localized and English app hrefs must now verify
   independent expected hint and byte-equivalent fragments. Prove inventory
   equality with committed published pages. English generated guide and hub
   HTML must match the composed base byte-for-byte.
4. Integrator merges both local lanes, syncs and checks the app inventory,
   validates generated sources, and runs the app unit suite, both guide
   suites, selected locale and share/navigation browser tests, and existing
   Full Screen coverage. Browser evidence includes a typed alternate,
   real clicks and keyboard traversal, explicit English and Hant, browser
   Automatic without hint, invalid hints, reload, Back/Forward, settings
   change, actual localized About chart and English Neotone fallback,
   and links with guide JS disabled. Use real Tab and Enter to reach and
   open the About chart, with visible focus. At 390 × 844 and desktop check
   geometry and 44px menu-control hit target and confirm inline chart links
   remain visible and tabbable. Retain a meaningful killing mutant for each new test
   group. Run directly affected existing share, language/navigation and
   generator mutants and tools/refresh_mutants.py --check. Depend on
   independently specified assertions and record executed counts. Existing
   browser suite and helpers suffice. Obtain independent review of the
   exact final diff and address findings.
5. Verify existing main composition, push the exact final head to #1193,
   run full hosted Validate, and re-check the current projected DEV merge.
   Promote through a same-head DEV companion once green. Compare published
   app and localized routes to the exact merged tree, with noindex and
   canonical checks. Repeat real served journeys in both directions and
   verify all 17 hub Practice destinations. If Pages serves an older edge
   response, poll and compare fresh source bytes before posting a URL.
   Owner iPhone Safari handoff is a distinct check from Chrome evidence.

Use the smallest demonstrated recovery when exact CI fails, including
reproducing the affected assertion against the same revision. Re-run review
and exact gate after a correction. If a DEV rollout requires recovery, use
the standard DEV revert path and verify the served result first. If main
approval is pending, record the preview and required production decision.

## Continuation

The first step after engineering and design pass is the red browser case
against c399c015, followed by immediate app and generator implementation
dispatch. Notify the owner of review pass and record exact plan, current
revision, and next action in the tracker. The user authorized the repair
and shipping the RC. Existing explicit production approval remains required.

## Review and first verification

The prompt critique passed with findings incorporated. Swarm scheduling S1–S4
approved two isolated workers, a single browser lease and one composed CI
candidate. Independent engineering passed with nits and independent design
passed with the About keyboard acceptance added. Native gstack produced the
engineering brief but could not write its local analytics log (EPERM), so the
engineering verdict was recorded via the independent read-only review. The
Kurd cross/Also try links, manifest-vs-published checks, one-time hint
resolution and normal share-route staleness are included. Refresh the About
resize/open focus and app language mutants if their anchors changed.

The new ZH-HANDOFF browser case executed once against c399c015. It reached
the same D Kurd 10 scale, then failed on observed en vs expected zh-Hant.
App and guide generation lanes started immediately afterward.
