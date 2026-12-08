#!/usr/bin/env python3
"""Generate the additive scale preview/player together, or preflight their copy."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "data/embed-registry/archive.v1.json"
CURRENT = ROOT / "data/embed-registry/current.v1.json"
PLAYER = "embed/v1/scale/index.html"
PREVIEW = "embed/v1/scale-preview/index.html"
MANIFEST = "embed/v1/scale-cohort.v1.json"
PLAYER_URL = "/embed/v1/scale/"
PREVIEW_URL = "/embed/v1/scale-preview/"

# The rules are narrow path scopes, including on the canonical public host.
PLAYER_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; "
              "base-uri 'none'; form-action 'none'; frame-ancestors https:")
PREVIEW_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; frame-src 'self'; "
               "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
POLICIES = {
    PLAYER_URL: {"! X-Robots-Tag": "", "X-Robots-Tag": "noindex",
                 "Referrer-Policy": "no-referrer", "Content-Security-Policy": PLAYER_CSP},
    PREVIEW_URL: {"! X-Robots-Tag": "", "X-Robots-Tag": "noindex",
                  "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
                  "Content-Security-Policy": PREVIEW_CSP},
}


def policy_blocks():
    return {route: "\n".join([route, *(f"  {key}: {value}" if value else f"  {key}"
                                      for key, value in rules.items())])
            for route, rules in POLICIES.items()}


def check_policy():
    headers = (ROOT / "_headers").read_text()
    for route, block in policy_blocks().items():
        if headers.count("\n" + route + "\n") != 1 or block not in headers.strip().split("\n\n"):
            raise ValueError(f"invalid registry route policy: {route}")
    sitemap = (ROOT / "sitemap.xml").read_text()
    if PLAYER_URL in sitemap or PREVIEW_URL in sitemap:
        raise ValueError("widget routes must stay out of the sitemap")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def archive_inputs():
    return {"archive": digest(ARCHIVE.read_bytes()), "current": digest(CURRENT.read_bytes())}


def manifest(files):
    return {"schema": 1, "files": {name: digest(body) for name, body in files.items()}, **archive_inputs()}


def preflight():
    # The publisher only compares committed bytes. It never regenerates them
    # or writes anything until the complete cohort passes.
    check_policy()
    actual = (ROOT / MANIFEST).read_bytes()
    expected = manifest({name: (ROOT / name).read_bytes() for name in (PLAYER, PREVIEW)})
    if actual != json_bytes(expected):
        raise ValueError("mixed or damaged widget cohort; regenerate the two pages together")


def practice_routes(archive, current):
    active = {record["id"]: record for record in archive["records"]
              if current.get(record["id"]) == record["revision"]}
    guides = {key: record for key, record in active.items() if key.startswith("guide.")}
    routes = {}
    for key, record in active.items():
        candidates = [key] if key in guides else [
            guide for guide, candidate in guides.items()
            if candidate["body"]["drawing"] == record["body"]["drawing"]
        ]
        if len(candidates) != 1:
            continue
        slug = candidates[0].removeprefix("guide.")
        path = f"/scales/{slug}/"
        page = ROOT / path.lstrip("/") / "index.html"
        if page.is_file():
            routes[key + "@" + record["revision"]] = path
    return routes


def expected_files(args):
    from gen_embed_registry import read
    from gen_embed_scale_author import authoring_page
    from gen_embed_snapshot_player import generate as generate_player

    check_policy()
    proof = ["--adopt"] if args.adopt else ["--prior", str(args.prior.resolve())]
    # Freshness, schema/digest checks and the verified previous-release
    # superset must all succeed before emitting either page.
    verification = subprocess.run([sys.executable, ROOT / "tools/gen_embed_registry.py", "--check", *proof],
                                  cwd=ROOT, text=True, capture_output=True, check=False)
    if verification.returncode:
        raise ValueError(verification.stderr.strip())
    current = read(CURRENT)["current"]
    routes = practice_routes(read(ARCHIVE), current)
    player = generate_player(ARCHIVE, authoring_credit=True, practice_routes=routes)
    if player.count('<meta name="robots" content="noindex">') != 1:
        raise ValueError("player must carry exactly one noindex directive")
    pages = {PLAYER: player.encode(), PREVIEW: authoring_page(ARCHIVE, current["builtin.kurd"], routes).encode()}
    return {**pages, MANIFEST: json_bytes(manifest(pages))}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--preflight", action="store_true")
    trust = parser.add_mutually_exclusive_group()
    trust.add_argument("--prior", type=Path)
    trust.add_argument("--adopt", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.preflight:
            if args.prior is not None or args.adopt:
                raise ValueError("use archive provenance with generation or --check")
            preflight()
            return 0
        if args.prior is None and not args.adopt:
            raise ValueError("supply the trusted --prior archive or explicit first --adopt")
        expected = expected_files(args)
        different = [ROOT / name for name, body in expected.items()
                     if not (ROOT / name).is_file() or (ROOT / name).read_bytes() != body]
        if args.check:
            for path in different:
                print(f"{path.relative_to(ROOT)}: missing or stale widget cohort artifact", file=sys.stderr)
            return int(bool(different))
        from gen_embed_registry import replace

        for name, body in expected.items():
            path = ROOT / name
            if path in different:
                path.parent.mkdir(parents=True, exist_ok=True)
                replace(path, body)
        return 0
    except (OSError, ValueError) as error:
        print(f"gen_embed_scale_cohort: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
