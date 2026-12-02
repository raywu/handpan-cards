# Localization parity release checks

Use this contract for changes to localized app screens or public pages, including translation, navigation, metadata, and accessibility. Apply it when an English change affects existing translations too. Include the receipt in the PR body even when you create the PR with `gh pr create --body-file`. Shared layouts and behavior are preferred where practical.

## Compare source and candidate

- Pin the exact English source SHA, route or app state, and the localized candidate SHA, locale, route and entry path. Recheck and repin if relevant English content or behavior changes during review.
- Inventory corresponding headings, sections, captions, diagrams, links, credits, citations, menus, dialogs, and primary and secondary actions. Include reachable Resources destinations and preserve no-JavaScript access where the English surface supports it.
- Compare the same journeys and modes at 320px or the surface's established narrow constraint, 380px, and desktop. Check reading order, wrapping, clipping, focus, keyboard and touch, landmarks, accessible names, and target fit. Use real and fallback fonts where copy affects fit. Allow line breaks and typography to adapt to the language.
- Exercise affected navigation, including Back, progression controls, and primary and secondary Practice destinations. Compare the meaning of each action and the exact scale or deck carried by its fragment. Check app language on Automatic and with a saved preference when the journey enters the app.
- Have a fluent reviewer assess natural language, equivalent meaning and instructions, names, labels, diagram and source fidelity, and accessibility text. When a destination is available only in another language, identify that in the label and annotate the relevant text with its actual language. Record the reviewer, revision, coverage, and any unresolved copy.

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
- Matching content, action and destination inventory, with no-JS behavior where applicable
- Browser results and counts, viewports, fonts, keyboard/touch and accessibility evidence
- Copy reviewer, revision, reviewed scope and any open wording
- Canonical, alternate, HTTP and discovery checks for public pages
- Adaptations or deferrals, evidence, fallback, approval and follow-up owner
- Independent reviews, exact hosted Validate and verified served DEV revision
```
