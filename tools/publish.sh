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
if [ -d embed/v1 ]; then
    for page in player/index.html preview/index.html; do
        if [ ! -f "embed/v1/$page" ]; then
            echo "publish.sh: incomplete widget, missing embed/v1/$page" >&2
            exit 1
        fi
    done
fi
mkdir -p "$out"
for f in index.html 404.html sitemap.xml robots.txt llms.txt _headers _redirects og.png apple-touch-icon.png favicon.ico; do
  cp "$f" "$out/$f"
done
for d in scales handpan-101 brand; do
  cp -R "$d" "$out/$d"
done
# Localized trees include the generated scales hub and detail-page progression widgets.
for d in zh-hant zh-hans ja de fonts; do
  if [ -d "$d" ]; then
    cp -R "$d" "$out/$d"
  fi
done
if [ -d embed/v1 ]; then
  for page in player preview; do
    mkdir -p "$out/embed/v1/$page"
    cp "embed/v1/$page/index.html" "$out/embed/v1/$page/index.html"
  done
fi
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
