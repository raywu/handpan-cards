# Localization parity release checks

Use this contract for changes to localized app screens or public pages, including translation, navigation, metadata, and accessibility. Apply it when an English change affects existing translations too. Include the receipt in the PR body even when you create the PR with `gh pr create --body-file`. Shared layouts and behavior are preferred where practical.

## Include companion pages

For a new public-language release, inventory the full published English cohort. Include the scales hub, every scale guide, and all companion pages, including Handpan 101, Neotone, and linked guides such as F♯ Serenity. Include any new English companion that supports the same journeys. Verify app Resources links and the About dialog in the same locale. Record About as an app state.

Compare each companion's actions, practice destinations, diagrams, credits, citations, and accessible labels. Record the English route and localized counterpart or app entry path for each item. When the owner approves an exception, label the fallback with its actual language and track the deferred counterpart in a follow-up. Only published counterparts belong in discovery metadata.

## Compare source and candidate

- Pin the exact English source SHA, route or app state, and the localized candidate SHA, locale, route and entry path. Recheck and repin if relevant English content or behavior changes during review.
- Inventory corresponding headings, sections, captions, diagrams, links, credits, citations, menus, dialogs, and primary and secondary actions. Include reachable Resources destinations and preserve no-JavaScript access where the English surface supports it.
- Compare the same journeys and modes at 320px or the surface's established narrow constraint, 380px, and desktop. Check reading order, wrapping, clipping, focus, keyboard and touch, landmarks, accessible names, and target fit. Use real and fallback fonts where copy affects fit. Allow line breaks and typography to adapt to the language.
- Exercise affected navigation, including Back, progression controls, and primary and secondary Practice destinations. Compare the meaning of each action and the exact scale or deck carried by its fragment. Check app language on Automatic and with a saved preference when the journey enters the app.
- Have a fluent reviewer assess natural language, equivalent meaning and instructions, names, labels, diagram and source fidelity, and accessibility text. When a destination is available only in another language, identify that in the label and annotate the relevant text with its actual language. Record the reviewer, revision, coverage, and any unresolved copy.

## Use a conversational voice and precise music terms

- Write for the locale’s readers in the register they use in conversation. Prefer short, concrete directions that name the next action. Use the locale’s established terms for the concepts the player needs to learn, including scale, chord, progression, and root. Keep a small glossary in the review when terms recur across surfaces.
- Verify instructions against the actual screen and task. Distinguish musical actions from screen actions, and notes from their positions on the instrument. In Chinese, for example, use 彈 or 弹 in everyday directions about playing a chord, and keep 和弦進行 or 和弦进行 for a chord progression. Use the terminology a fluent reviewer would expect for a specific playing technique.
- Read the whole journey in context, including accessibility labels, walkthrough prompts, captions, and search snippets. Search wording can reflect local vocabulary and intent while preserving the source’s facts. Record representative before-and-after examples, intended audience and register, the reviewed terminology, and any unresolved wording in the parity receipt.

## Protect search and discovery

For indexable public pages, verify the document language, localized metadata and structured data, a self-canonical URL, reciprocal alternates for published counterparts only, and expected sitemap and static links. Preserve English canonicals, paths, and navigation. Verify that DEV stays noindex. A live HTTP or rendered check establishes technical availability. Track observed indexing, search performance, and answer-engine results separately after release.

Search-facing wording may use locale-specific terminology and evidenced query intent while preserving factual meaning and functionality. Record intentional adaptations or deferrals with the source element, reason, evidence, fallback destination and label if applicable, and reviewer or owner decision. Add a follow-up owner and issue for deferred scope. A missing function or untranslated destination in the approved scope blocks release until resolved or explicitly accepted by the owner.

## Review and release evidence

The release reviewer requests changes when the receipt is missing or a material gap remains. A planned check or stale result does not satisfy this requirement. Record named executed checks and counts at the exact candidate, independent engineering and design review, copy review, and QA on the actually served DEV revision. A missing browser, zero selected tests, or unresolved failure leaves the corresponding check pending. Follow the existing [browser runbook](browser.md) and [test contract](../../tests/CONTRACT.md). Main still requires owner approval.

One prior regression shows why action inventory matters. At the parent of `1196351d7`, the English hub offered 17 Practice actions and the Traditional Chinese hub offered zero. At `1196351d7` and `108a574e`, both hubs offered 17 with the same Practice target fragments. A page-render check alone would have missed the missing actions.

### Pasteable PR receipt

```markdown
## Localization parity
- English source SHA, route or app state
- Candidate SHA, locale, routes and entry paths
- Companion inventory with English and localized routes, including Handpan 101, Neotone, F♯ Serenity, and the About dialog entry
- Matching content, action and destination inventory, with no-JS behavior where applicable
- Browser results and counts, viewports, fonts, keyboard/touch and accessibility evidence
- Fluent copy reviewer, revision, reviewed scope, audience/register, key music terms, representative before-and-after wording, and open items
- Canonical, alternate, HTTP and discovery checks for public pages
- Adaptations or deferrals, evidence, fallback, approval and follow-up owner
- Independent reviews, exact hosted Validate and verified served DEV revision
```
