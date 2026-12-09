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

# The rules are narrow path scopes, including on the canonical public host.
PLAYER_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; "
              "base-uri 'none'; form-action 'none'; frame-ancestors https:")
PREVIEW_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; frame-src 'self'; "
               "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
def policy_blocks(schema):
    common = ["  ! X-Robots-Tag", "  X-Robots-Tag: noindex", "  Referrer-Policy: no-referrer"]
    player = f"/embed/v{schema}/scale/"
    preview = f"/embed/v{schema}/scale-preview/"
    return {
        player: "\n".join([player, *common, f"  Content-Security-Policy: {PLAYER_CSP}"]),
        preview: "\n".join([preview, *common, "  X-Frame-Options: DENY", f"  Content-Security-Policy: {PREVIEW_CSP}"]),
    }


def check_policy(schema):
    headers = (ROOT / "_headers").read_text()
    sitemap = (ROOT / "sitemap.xml").read_text()
    for route, block in policy_blocks(schema).items():
        if headers.count("\n" + route + "\n") != 1 or block not in headers.strip().split("\n\n"):
            raise ValueError(f"invalid registry route policy: {route}")
        if route in sitemap:
            raise ValueError("widget routes must stay out of the sitemap")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def registry_files(schema):
    directory = ROOT / "data/embed-registry"
    return directory / f"archive.v{schema}.json", directory / f"current.v{schema}.json"


def cohort_files(schema):
    directory = f"embed/v{schema}"
    return (f"{directory}/scale/index.html", f"{directory}/scale-preview/index.html",
            f"{directory}/scale-cohort.v{schema}.json")


def manifest(files, schema):
    archive, current = registry_files(schema)
    return {"schema": schema, "files": {name: digest(body) for name, body in files.items()},
            "archive": digest(archive.read_bytes()), "current": digest(current.read_bytes())}


def preflight(schema):
    # The publisher only compares committed bytes. It never regenerates them
    # or writes anything until the complete cohort passes.
    check_policy(schema)
    player, preview, receipt = cohort_files(schema)
    actual = (ROOT / receipt).read_bytes()
    expected = manifest({name: (ROOT / name).read_bytes() for name in (player, preview)}, schema)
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

    schema = args.schema
    check_policy(schema)
    archive_path, current_path = registry_files(schema)
    proof = ["--adopt"] if args.adopt else ["--prior", str(args.prior.resolve())]
    # Freshness, schema/digest checks and the verified previous-release
    # superset must all succeed before emitting either page.
    verification = subprocess.run([sys.executable, ROOT / "tools/gen_embed_registry.py", "--schema",
                                   str(schema), "--check", *proof],
                                  cwd=ROOT, text=True, capture_output=True, check=False)
    if verification.returncode:
        raise ValueError(verification.stderr.strip())
    current = read(current_path)["current"]
    routes = practice_routes(read(archive_path), current)
    player = generate_player(archive_path, authoring_credit=True, practice_routes=routes, registry_schema=schema)
    if player.count('<meta name="robots" content="noindex">') != 1:
        raise ValueError("player must carry exactly one noindex directive")
    player_path, preview_path, receipt = cohort_files(schema)
    preview = authoring_page(archive_path, current["builtin.kurd"], routes, registry_schema=schema)
    pages = {player_path: player.encode(), preview_path: preview.encode()}
    return {**pages, receipt: json_bytes(manifest(pages, schema))}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--preflight", action="store_true")
    trust = parser.add_mutually_exclusive_group()
    trust.add_argument("--prior", type=Path)
    trust.add_argument("--adopt", action="store_true")
    parser.add_argument("--schema", type=int, choices=(1, 2), default=1)
    args = parser.parse_args(argv)
    try:
        if args.preflight:
            if args.prior is not None or args.adopt:
                raise ValueError("use archive provenance with generation or --check")
            preflight(args.schema)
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
