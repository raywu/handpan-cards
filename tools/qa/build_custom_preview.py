"""Stage the opt-in custom-preview fixture into the exact DEV Pages package."""

from hashlib import sha256
from html import escape
import json
from pathlib import Path
import shutil
import sys

DEV = "https://handpan-cards-dev.pages.dev"
ROUTE = "/qa/custom-preview/"
SOURCE = Path(__file__).resolve().parent / "custom_preview"


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise SystemExit(f"Custom preview QA could not locate one editor hook: {old!r}")
    return text.replace(old, new, 1)


def stage_app(target, fixtures):
    client = replace_once((SOURCE / "client.js").read_text(), "/* FIXTURES */ {}", json.dumps(fixtures))
    app = target.read_text()
    for asset in ("favicon.ico", "apple-touch-icon.png", "brand/mark.svg"):
        app = app.replace(f'href="{asset}"', f'href="/{asset}"').replace(f'src="{asset}"', f'src="/{asset}"')
    # Keep the saved-envelope schema intact while isolating all QA state.
    app = app.replace("localStorage.", "customPreviewStorage.")
    settings = 'const STORE_KEY = "hpfc";'
    app = replace_once(app, settings, client + "\n" + settings)
    app = replace_once(app, "indexedDB.open(SAVED_KEY)", 'indexedDB.open("qa-preview:" + SAVED_KEY)')
    app = replace_once(app, '"handpan-cards:saved-scales:v1"', '"qa-preview:handpan-cards:saved-scales:v1"')
    app = replace_once(app, "location.origin + location.pathname + SHARE_PREFIX + res.value",
                       'location.origin + (customPreviewQA ? "/" : location.pathname) + SHARE_PREFIX + res.value')
    app = replace_once(
        app, "  const model = editorModelFor(edit, kind);",
        "  const model = (!edit && customPreviewQA?.draft()?.value) || editorModelFor(edit, kind);",
    )
    app = replace_once(app, "    const tutorialEditor = ftueEditorGeneration === generation;",
                       "    if (!base) customPreviewQA?.saved(result.instanceId, d);\n"
                       "    const tutorialEditor = ftueEditorGeneration === generation;")
    app = replace_once(
        app, "function syncRoute() {\n  if (pageOpen || aboutOpen || subpage) return;",
        "function syncRoute() {\n  if (pageOpen || aboutOpen || subpage || (customPreviewQA && pendingPop)) return;",
    )
    app = replace_once(
        app, '''  const want = location.pathname + location.search + route;
  if (location.pathname + location.search + location.hash !== want) {
    history.replaceState(history.state, "", want);
  }''',
        '''  const want = customPreviewQA?.url(route) ?? location.pathname + location.search + route;
  if (location.pathname + location.search + location.hash !== want) {
    const promoted = customPreviewQA?.promoted(location.href, location.origin + want);
    history.replaceState(history.state, "", want);
    if (promoted) linkUIHref = location.href;
  }''',
    )
    app = replace_once(
        app, "const current = () => generation === linkUIGeneration && href === location.href &&",
        "const current = () => generation === linkUIGeneration &&\n"
        "    (href === location.href || customPreviewQA?.promoted(href, location.href)) &&",
    )
    app = replace_once(
        app, "const SYNC_CFG = !MOVE_ON_OLD &&",
        "const SYNC_CFG = !customPreviewQA && !MOVE_ON_OLD &&",
    )
    app = replace_once(
        app, "savedReady.then(ftueStartIfEligible);",
        "if (!customPreviewQA) savedReady.then(ftueStartIfEligible);",
    )
    target.write_text(app)


def stage(out):
    fixtures = json.loads((SOURCE / "fixtures.json").read_text())
    if set(fixtures) != {"standard", "neotone"}:
        raise SystemExit("Unrecognized custom preview QA fixture inventory")
    for name, fixture in fixtures.items():
        png = SOURCE / f"{name}.png"
        data = png.read_bytes()
        if sha256(data).hexdigest() != fixture["sha256"] or data[16:24] != bytes.fromhex("000004b000000276"):
            raise SystemExit(f"Custom preview QA image digest or dimensions do not match {name}")
        folder = out / ROUTE.strip("/") / name
        folder.mkdir(parents=True)
        shutil.copyfile(png, folder / "preview.png")
        url = DEV + ROUTE + name + "/"
        title = escape(fixture["title"])
        destination = ROUTE + "play/?preview-qa=recipient#s=" + escape(fixture["code"])
        (folder / "index.html").write_text(f'''<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>{title} · Handpan Theory</title>
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:title" content="{title} · Handpan Theory">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{url}preview.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Handpan diagram for {title}">
<meta name="twitter:card" content="summary_large_image">
<main><h1>{title}</h1><p><a href="{destination}">Open {title} in Handpan Theory</a></p></main>
<script>addEventListener("load", () => setTimeout(() => location.replace(document.querySelector("main a").href), 100))</script>
</html>
''')
    player = out / ROUTE.strip("/") / "play" / "index.html"
    player.parent.mkdir()
    shutil.copyfile(out / "index.html", player)
    stage_app(player, fixtures)


if __name__ == "__main__":
    stage(Path(sys.argv[1]))
