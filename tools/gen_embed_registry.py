#!/usr/bin/env python3
"""Generate or check the immutable public tuning registry. This does not publish it."""
import argparse
import json
from pathlib import Path
import subprocess
import os
import sys
import tempfile

sys.dont_write_bytecode = True
import gen_scale_page as guides


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data/embed-registry"
NODE = """
const fs = require("node:fs");
const { collectSources, planArchive, readArchive, readCurrent } = require(process.argv[1]);
const input = JSON.parse(fs.readFileSync(0, "utf8"));
try {
  const { schema } = input;
  const planned = planArchive(input.prior, input.local, collectSources(input.sources, schema), schema);
  readCurrent(planned.current, readArchive(planned.archive, schema), schema);
  if (input.check && input.current !== null) readCurrent(input.current, readArchive(input.local, schema), schema);
  process.stdout.write(JSON.stringify(planned));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
"""


def object_without_duplicates(pairs):
    checked = {}
    for key, value in pairs:
        if key in checked:
            raise ValueError(f"duplicate JSON key {key}")
        checked[key] = value
    return checked


def read(path):
    return json.loads(path.read_bytes(), object_pairs_hook=object_without_duplicates)


def read_if_present(path):
    if not path.exists():
        return None
    value = read(path)
    if value is None:
        raise ValueError(f"{path}: missing registry object")
    return value


def public_sources(schema=1):
    decks = read(ROOT / "data/decks.json")
    standard = [row for row in guides.load_rows() if not row.get("exact_share")]
    neotone = guides.load_neotone_row()
    guide_rows = [*standard, neotone, guides.serenity_row(neotone)]
    slugs = {row["slug"] for row in guide_rows}
    if len(slugs) != len(guide_rows) or slugs != guides.guide_slugs(standard):
        raise ValueError("guide source inventory is missing or ambiguous")

    # Reuse the generator's default starter selection for stock presets, without
    # coupling it to any guide's own picked progression or the user's settings.
    preset_rows = [{"slug": "builtin." + deck["id"], "deck": deck["id"], "pick": [1]} for deck in decks]
    data = guides.engine([*guide_rows, *preset_rows])["rows"]
    if schema == 2:
        full_rows = [
            {**row, "pick": list(range(1, data[row["slug"]]["count"] + 1))}
            for row in guide_rows
        ]
        data.update(guides.engine(full_rows)["rows"])
    return {
        "builtins": [
            {"deck": deck, "picks": [n for n in data[row["slug"]]["auto_pick"] if n <= len(deck["chords"])]}
            for deck, row in zip(decks, preset_rows)
        ],
        "guides": [
            {"slug": row["slug"], "label": row["name"], "deck": data[row["slug"]], "cards": data[row["slug"]]["cards"]}
            for row in guide_rows
        ],
    }


def planned_registry(prior, local, current, check, schema=1):
    proc = subprocess.run(["node", "-e", NODE, ROOT / "tools/embed_registry.cjs"], cwd=ROOT, text=True,
                          capture_output=True, check=False, input=json.dumps({
                              "prior": prior, "local": local, "current": current, "check": check,
                              "schema": schema, "sources": public_sources(schema),
                          }))
    if proc.returncode:
        raise ValueError(proc.stderr.strip())
    return json.loads(proc.stdout)


def rendered(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def replace(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        staged = Path(file.name)
        try:
            file.write(data)
            file.flush()
            os.chmod(staged, 0o644)
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def run(args):
    archive_path = args.output / f"archive.v{args.schema}.json"
    current_path = args.output / f"current.v{args.schema}.json"
    local = read_if_present(archive_path)
    current = read_if_present(current_path)
    if args.adopt and not args.check and (local is not None or current is not None):
        raise ValueError("the registry already exists; supply a trusted prior archive")
    if args.prior is not None and args.prior.resolve() in (archive_path.resolve(), current_path.resolve()):
        raise ValueError("the trusted prior archive must be separate from candidate output")
    prior = None if args.adopt else read(args.prior)
    if not args.adopt and prior is None:
        raise ValueError("the trusted prior archive cannot be empty")
    output = planned_registry(prior, local, current, args.check, args.schema)
    generated = [(archive_path, rendered(output["archive"])), (current_path, rendered(output["current"]))]
    different = [path for path, data in generated if not path.exists() or path.read_bytes() != data]
    if args.check:
        for path in different:
            print(f"{path}: missing or stale registry artifact", file=sys.stderr)
        return int(bool(different))
    args.output.mkdir(parents=True, exist_ok=True)
    for path, data in generated:
        if path in different:
            replace(path, data)
    print(f"{len(output['current']['current'])} public sources, {len(output['archive']['records'])} retained revisions")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    provenance = parser.add_mutually_exclusive_group(required=True)
    provenance.add_argument("--prior", type=Path, help="trusted archive from the independently verified release")
    provenance.add_argument("--adopt", action="store_true", help="explicit first adoption, before any registry was published")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--schema", type=int, choices=(1, 2), default=1,
                        help="registry version (2 includes all cards for Full Practice)")
    parser.add_argument("--check", action="store_true", help="check artifact bytes without writing any output")
    try:
        return run(parser.parse_args(argv))
    except (OSError, ValueError) as error:
        print(f"gen_embed_registry: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
