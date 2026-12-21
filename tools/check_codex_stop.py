"""Inert synthetic Stop harness. No hook installation or host guarantees."""
import fcntl
import json
import os
from pathlib import Path
import stat
import sys

sys.dont_write_bytecode = True
import check_codex_sweep as sweep


def reminder():
    return {"decision": "block", "reason": "Reconcile the current work and outstanding owner questions."}


def git_file(fd, name):
    handle = os.open(name, sweep.READ, dir_fd=fd)
    try:
        sweep.require(stat.S_ISREG(os.fstat(handle).st_mode))
        raw = os.read(handle, 4097)
        sweep.require(len(raw) <= 4096)
        return raw.decode().rstrip("\n")
    finally:
        os.close(handle)


def in_scope(root):
    cwd = Path.cwd()
    with sweep.directory(root) as base, sweep.directory(".git", base) as common:
        if cwd == root:
            return True
        # Only a linked checkout pointing into this primary's worktree directory.
        with sweep.directory(cwd) as checkout:
            raw = git_file(checkout, ".git")
        sweep.require(raw.startswith("gitdir: "))
        link = Path(raw[8:])
        sweep.require(link.parent == root / ".git/worktrees" and link.name not in ("", ".", ".."))
        with sweep.directory("worktrees", common) as trees, sweep.directory(link.name, trees) as worktree:
            return git_file(worktree, "gitdir") == str(cwd / ".git")


def stop():
    defs = sweep.schema()
    event = sweep.decode(sys.stdin.buffer.read(sweep.LIMIT + 1))
    sweep.validate(event, "event", defs)
    thread, turn = os.environ["CODEX_THREAD_ID"], os.environ["CODEX_TURN_ID"]
    if event["stop_hook_active"] or (thread, turn) != (event["session_id"], event["turn_id"]):
        return {}
    root = Path(__file__).resolve().parents[1]
    if not in_scope(root):
        return {}
    with sweep.directory(root) as parent, sweep.directory(".context", parent) as context, \
            sweep.directory("codex-workstreams", context) as fd:
        fcntl.flock(context, fcntl.LOCK_SH | fcntl.LOCK_NB)
        marker = sweep.decode(sweep.read(fd, thread + ".marker.json"))
        sweep.validate(marker, "marker", defs)
        if (marker["hold"] != "clear" or marker["guard"] != "exclusive"
                or marker["root"] != sweep.digest(str(root).encode())
                or (thread, turn) != (marker["thread"], marker["turn"])
                or not 0 <= (sweep.now() - sweep.utc(marker["time"])).total_seconds() <= 60):
            return {}
        try:
            _, due, ready = sweep.check(context, fd, root, thread, turn, marker["cycle"], defs)
        except Exception:
            return reminder()
        return reminder() if due or ready else {}


if __name__ == "__main__":
    try:
        result = stop()
    except Exception:
        result = {}
    print(json.dumps(result))
