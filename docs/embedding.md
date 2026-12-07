# Generate a chord card embed in code

For a single page, open **Embed this scale** from the scale guide or the app’s **Menu → Scales** section. Copy the HTML and paste it into an HTML or embed block. Preview the page before publishing and check the installed player once live. If your website removes the iframe, confirm you are using an HTML or embed block and ask your site administrator whether it allows iframes.

Use the repository’s Node CLI for repeatable website builds. Give it the widget’s host origin as an argument and one JSON tuning record on standard input.

```sh
printf '%s\n' '{"catalog":"d-kurd-10","brand":"co"}' |
  node tools/embed_widget.cjs https://handpantheory.com
```

Use the production origin on public websites. Use the DEV origin for testing.

- On success, the JSON result has `ok: true`. Insert its `embed` field as HTML. It contains one iframe using the same player as the onboarding preview.
- For integrations that create their own iframe, `embedPlayer` is the iframe URL and `player` is the standalone destination. Match the iframe settings in the generated HTML. If your website blocks iframes, you can add a regular link to `player` manually so visitors can open the same tuning in its own page. Recopy the embed code to replace snippets created when the link was included.
- Read supported IDs from `embed/v1/catalog.json`. Keep different tunings separate even when their names are similar. Set `brand` to `credit`, `co`, or `none`. The optional `practice` value of `"1"` is available with `"brand":"none"`.
- If input is invalid or cannot preserve the specified layout, the CLI exits nonzero with `ok: false`, a `code` and a `message`. Ask the editor to verify the tuning before applying a suggested catalog layout.
