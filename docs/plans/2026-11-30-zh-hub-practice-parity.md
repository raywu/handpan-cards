# Practice links on the localized scales hub

The Chinese hub generator predates the English Practice links release and
still calls the sibling-link renderer. Its styles already include the
Practice-row layout. Use the English hub as the design for both Chinese
scripts. Give each translated chart row a localized Practice button that
opens the same scale as the English row. The chart link continues to open
the matching localized guide.

Use one shared row and section renderer. Preserve English output byte for
byte. Match the English Neotone section using the same destinations and
working F# Serenity Practice link. Label the two English chart destinations
in Chinese since localized Neotone guides are outside this release. The
general Neotone overview has no single preset, so its row remains chart-only.
Keep existing localized copy, route inventory, canonicals, language alternates,
and saved app language behavior. Update only generator sources, the generated
Traditional Chinese hub, and focused regression coverage.

The SEO lane owns tools/gen_scale_page.py, tools/scale_page_zh.json,
tests/test_zh_scale_pages.py, and zh-hant/scales/index.html in
`/private/tmp/hpc-zh-hant-release-ct`. Add a test that fails on the old hub
and checks one chart link and the exact Practice payload per row against
English and the guide, both Chinese locale variants, missing copy and
Neotone fallback. Rebuild, verify English byte identity and the existing
route inventory, and run the Chinese and scale page suites and generated
checks. In Chromium check 320px, 380px and wide layouts, touch targets
and focus, and open all 17 Practice links to verify the chosen scales.
Require independent exact review, full hosted CI and the merged served DEV
checks before renewed owner QA of the updated main PR.

## DEV deployment recovery

Exact 1196351d passed all hosted checks and DEV merged to the projected tree
at 17a8d565. The shared public preview kept the old hub bytes and GitHub
recorded no Pages check or status for that push. The same DEV project
previously built after a publish-script comment change when an unwatched
function-only revision was skipped. Add one useful comment to that script
documenting that the localized static trees include their hubs. Preserve
the complete before/after publish inventories and bytes. Revalidate the
new exact release head and merge its same-head DEV PR, which changes only
the plan and watched comment relative to the already integrated candidate.
Verify the actual served revision and keep production approval separate.
