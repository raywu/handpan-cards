#!/usr/bin/env python3
"""Regenerate the eight Note Dots waitlist shells from the shared template."""

import argparse
import hashlib
from html import escape
import json
from pathlib import Path
from string import Template


ROOT = Path(__file__).resolve().parents[1]
LOCALES = ("en", "de", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant")
FEATURED_COUNTRIES = frozenset("AU CA CN DE ES FR GB HK IN IT JP NL SG TW US VN".split())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="report source drift without writing")
    parser.add_argument("--with-account", action="store_true", help="inline the Account runtime from Main")
    args = parser.parse_args()
    if args.with_account:
        try:
            from note_dots_account import compose
            source = (ROOT / "index.html").read_text(encoding="utf-8")
        except (ImportError, OSError) as error:
            parser.exit(1, f"Canonical Note Dots Account source is unavailable: {error}\n")
    template = Template((ROOT / "src/note-dots/waitlist.html").read_text(encoding="utf-8"))
    source_dir = ROOT / "src/note-dots"
    countries = json.loads((source_dir / "countries.json").read_text(encoding="utf-8"))
    expected_codes = set(countries["en"])
    if len(expected_codes) != 249 or set(countries) != set(LOCALES) or any(
        set(labels) != expected_codes or any(not name for name in labels.values()) for labels in countries.values()
    ):
        parser.exit(1, "Country option sets must match the pinned assigned codes across all locales.\n")
    if len(FEATURED_COUNTRIES) != 16 or not FEATURED_COUNTRIES <= expected_codes:
        parser.exit(1, "Featured countries must be 16 distinct assigned ISO codes.\n")
    messages = {}
    for locale in LOCALES:
        locale_data = json.loads((ROOT / f"data/i18n/{locale}.json").read_text(encoding="utf-8"))
        copy = {key.removeprefix("note_dots."): value for key, value in locale_data.items()
                if key.startswith("note_dots.")}
        if not all(copy.get(key, "").strip() for key in ("country_featured", "country_more")):
            parser.exit(1, f"Country option groups require localized labels for {locale}.\n")
        messages[locale] = copy
    controller = (source_dir / "waitlist-country.js").read_bytes()
    controller_path = f"dots/waitlist-country-{hashlib.sha256(controller).hexdigest()}.js"
    manifest = ROOT / "dots/waitlist-country-assets.json"
    previous = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else []
    assets = sorted(set(previous) | {controller_path})
    drift = []
    for relative, content in (
        (controller_path, controller),
        (manifest.relative_to(ROOT).as_posix(), (json.dumps(assets, indent=2) + "\n").encode("utf-8")),
    ):
        path = ROOT / relative
        if args.check:
            if not path.is_file() or path.read_bytes() != content:
                drift.append(path.relative_to(ROOT))
        else:
            path.write_bytes(content)
    for locale in LOCALES:
        copy = messages[locale]
        prefix = "" if locale == "en" else f"/{locale.lower()}"
        values = {key: escape(value, quote=True) for key, value in copy.items()}
        featured = []
        remaining = []
        for code, label in countries[locale].items():
            option = f'      <option value="{escape(code, quote=True)}">{escape(label)}</option>'
            (featured if code in FEATURED_COUNTRIES else remaining).append(option)
        country_options = [
            f'      <optgroup label="{values["country_featured"]}">',
            *featured,
            '      </optgroup>',
            f'      <optgroup label="{values["country_more"]}">',
            *remaining,
            '      </optgroup>',
        ]
        values.update(
            country_controller=controller_path,
            country_options="\n".join(country_options),
            lang=locale,
            product=f"{prefix}/dots",
            app=f"/?lang={locale}" if prefix else "/",
            copy=json.dumps(copy, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c"),
        )
        html = template.substitute(values)
        if args.with_account:
            try:
                html = compose(html, source)
            except ValueError as error:
                parser.exit(1, f"Cannot compose Note Dots Account for {locale}: {error}\n")
        parent = ROOT / locale.lower() if prefix else ROOT
        path = parent / "dots/waitlist/index.html"
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != html:
                drift.append(path.relative_to(ROOT))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(html, encoding="utf-8")
    for path in drift:
        print(f"Generated waitlist differs from source: {path}")
    return bool(drift)


if __name__ == "__main__":
    raise SystemExit(main())
