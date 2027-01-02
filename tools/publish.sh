#!/bin/sh
# Copies the published allowlist into an empty output dir (default _site).
# A copy, not a build step: every file is the committed bytes.
# Experimental payload revision: editor-guided-duplicate-feedback-20261127. Pages watches this publisher, not the companion page.
# Republish the generated widget player with scale-guide swipe parity.
set -eu
cd "$(dirname "$0")/.."
out="${1:-_site}"
if [ -d "$out" ] && [ -n "$(ls -A "$out")" ]; then
  echo "publish.sh: $out is not empty" >&2
  exit 1
fi
scale_article=e-romanian-hijaz-21
scale_article_routes="scales/$scale_article de/scales/$scale_article ja/scales/$scale_article
  zh-hant/scales/$scale_article zh-hans/scales/$scale_article
  es/scales/$scale_article fr/scales/$scale_article it/scales/$scale_article"
publish_scale_article=false
for article_dir in $scale_article_routes; do
  if [ -e "$article_dir" ] || [ -L "$article_dir" ]; then
    publish_scale_article=true
    break
  fi
done
if grep -Fq "/$scale_article/" sitemap.xml llms.txt; then
  publish_scale_article=true
fi
if [ "$publish_scale_article" = true ]; then
  for article_dir in $scale_article_routes; do
    if [ ! -f "$article_dir/index.html" ]; then
      echo "publish.sh: incomplete $scale_article family, missing $article_dir/index.html" >&2
      exit 1
    fi
  done
fi
for cohort in ja de; do
    if [ -d "$cohort" ]; then
        for page in handpan-101/index.html scales/index.html scales/*/index.html; do
            if [ ! -f "$cohort/$page" ]; then
                echo "publish.sh: incomplete $cohort cohort, missing $cohort/$page" >&2
                exit 1
            fi
        done
    fi
done
# Publish the custom-scale guide family together, including its discovery links.
set -- custom-scale de/custom-scale fr/custom-scale it/custom-scale es/custom-scale \
  ja/custom-scale zh-hant/custom-scale zh-hans/custom-scale
publish_custom_guides=false
for guide_dir do
  if [ -e "$guide_dir" ] || [ -L "$guide_dir" ]; then
    publish_custom_guides=true
    break
  fi
done
if grep -Fq '/custom-scale/' sitemap.xml llms.txt; then
  publish_custom_guides=true
fi
if [ "$publish_custom_guides" = true ]; then
  for guide_dir do
    if [ ! -f "$guide_dir/index.html" ]; then
      echo "publish.sh: incomplete custom-scale guide family, missing $guide_dir/index.html" >&2
      exit 1
    fi
  done
fi
if [ -d embed/v1 ]; then
    for page in player/index.html preview/index.html; do
        if [ ! -f "embed/v1/$page" ]; then
            echo "publish.sh: incomplete widget, missing embed/v1/$page" >&2
            exit 1
        fi
    done
fi
# Any new route declaration or artifact requires the complete cohort before
# output. An old-only build has neither the new artifacts nor route rules.
scale_cohort=
if [ -e embed/v1/scale ] || [ -e embed/v1/scale-preview ] || [ -e embed/v1/scale-cohort.v1.json ] ||
   grep -Eq '^(https://[^/]+)?/embed/v1/(scale|scale-preview)(/|$)' _headers; then
    python3 tools/gen_embed_scale_cohort.py --preflight
    scale_cohort="scale scale-preview"
fi
full_practice_cohort=
if [ -e embed/v2 ] ||
   grep -Eq '^(https://[^/]+)?/embed/v2/(scale|scale-preview)(/|$)' _headers; then
    python3 tools/gen_embed_scale_cohort.py --schema 2 --preflight
    full_practice_cohort="scale scale-preview"
fi
if [ -e scales/og ] ||
   grep -Fqs 'https://handpantheory.com/scales/og/' scales/*/index.html */scales/*/index.html; then
    node tools/gen_share_images.cjs --verify
    python3 tools/gen_scale_page.py --share-images-preflight
fi
# Note Dots uses an explicit allowlist so partial or mock routes never reach output.
note_dots=""
publish_note_dots=false
for dots_dir in dots */dots; do
  if [ -e "$dots_dir" ] || [ -L "$dots_dir" ]; then
    publish_note_dots=true
    break
  fi
done
if grep -Eq "/dots([/#?'\"[:space:]<]|$)" sitemap.xml llms.txt _headers _redirects index.html; then
  publish_note_dots=true
fi
if [ "$publish_note_dots" = true ]; then
  note_dots="$(python3 tools/check_note_dots_publish.py)"
  case "$note_dots" in
    *dots/waitlist/index.html*) python3 tools/build_note_dots_routes.py --with-account --check ;;
  esac
fi
mkdir -p "$out"
for f in index.html 404.html sitemap.xml robots.txt llms.txt _headers _redirects og.png apple-touch-icon.png favicon.ico; do
  cp "$f" "$out/$f"
done
for d in scales handpan-101 brand; do
  cp -R "$d" "$out/$d"
done
# Keep the existing localized trees. The new guide family admits only index.html.
for d in zh-hant zh-hans ja de; do
  if [ ! -d "$d" ]; then
    continue
  fi
  if [ "$publish_custom_guides" = false ] && [ "$publish_note_dots" = false ]; then
    cp -R "$d" "$out/$d"
    continue
  fi
  mkdir -p "$out/$d"
  for entry in "$d"/* "$d"/.[!.]* "$d"/..?*; do
    [ "$publish_custom_guides" = false ] || [ "$entry" != "$d/custom-scale" ] || continue
    [ "$entry" != "$d/dots" ] || continue
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      cp -R "$entry" "$out/$d/"
    fi
  done
done
if [ "$publish_note_dots" = true ]; then
  for route in $note_dots; do
    mkdir -p "$out/$(dirname "$route")"
    cp "$route" "$out/$route"
  done
  cat >> "$out/_headers" <<'EOF'

/dots/assets/compact-24.svg
  X-Robots-Tag: noindex

/dots/assets/large-72.svg
  X-Robots-Tag: noindex

/dots/assets/compact-24.pdf
  X-Robots-Tag: noindex

/dots/assets/large-72.pdf
  X-Robots-Tag: noindex
EOF
fi
if [ -d fonts ]; then
  cp -R fonts "$out/fonts"
fi
if [ "$publish_custom_guides" = true ]; then
  for guide_dir do
    mkdir -p "$out/$guide_dir"
    cp "$guide_dir/index.html" "$out/$guide_dir/index.html"
  done
fi
if [ "$publish_scale_article" = true ]; then
  for lang in es fr it; do
    article_dir="$lang/scales/$scale_article"
    mkdir -p "$out/$article_dir"
    cp "$article_dir/index.html" "$out/$article_dir/index.html"
  done
fi
if [ -d embed/v1 ]; then
  for page in player preview $scale_cohort; do
    mkdir -p "$out/embed/v1/$page"
    cp "embed/v1/$page/index.html" "$out/embed/v1/$page/index.html"
  done
fi
for page in $full_practice_cohort; do
    mkdir -p "$out/embed/v2/$page"
    cp "embed/v2/$page/index.html" "$out/embed/v2/$page/index.html"
done
if [ -f indexnow-key.txt ]; then
  cp indexnow-key.txt "$out/indexnow-key.txt"
fi
if [ -n "${CF_PAGES_BRANCH:-}" ] && [ "$CF_PAGES_BRANCH" != "main" ]; then
  cp qa-seed.html "$out/qa-seed.html"
fi
if [ "${CF_PAGES_BRANCH:-}" = "claude/rc-upgrade" ] && [ -f editor-pan-experiment.html ]; then
  cp editor-pan-experiment.html "$out/editor-pan-experiment.html"
fi
# Both editor previews share staged seat trades and Cyclops number placement.
# Keep the Balanced mock on the RC preview branch. Its HTML is outside the normal Pages watch paths.
if [ "${CF_PAGES_BRANCH:-}" = "claude/rc-upgrade" ] && [ -f editor-balanced-mock.html ]; then
  cp editor-balanced-mock.html "$out/editor-balanced-mock.html"
fi
if [ "${CF_PAGES_BRANCH:-}" = "claude/rc-upgrade" ]; then
  cp pitch-order-mock.html "$out/pitch-order-mock.html"
fi
if [ "${CF_PAGES_BRANCH:-}" = "claude/rc-upgrade" ] && [ -f buy-me-a-coffee-mock.html ]; then
  cp buy-me-a-coffee-mock.html "$out/buy-me-a-coffee-mock.html"
fi
if [ "${CF_PAGES_BRANCH:-}" = "claude/rc-upgrade" ] && [ -f buy-me-a-coffee-options.html ]; then
  cp buy-me-a-coffee-options.html "$out/buy-me-a-coffee-options.html"
fi
if [ "${CF_PAGES_BRANCH:-}" = "dev" ] && [ -f tutor.html ] && [ -f _routes.json ]; then
  cp tutor.html "$out/tutor.html"
  cp _routes.json "$out/_routes.json"
fi
if [ "${CF_PAGES_BRANCH:-}" = "dev" ]; then
  python3 tools/qa/build_custom_preview.py "$out"
fi
