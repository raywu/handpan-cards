"""Offline consistency check and integrator-only action reservations.

The checker cannot prove what was said, presented or run. See AGENTS.md and
tests/fixtures/codex_sweep_v1/contract.md before using any mutation command.
"""
from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys


LIMIT = 65536
READ = os.O_NOFOLLOW | os.O_NONBLOCK | os.O_RDONLY
SCHEMA_SHA = "deea6fc5b02eed2cbdd451930587a5671176e97f964efa94d6b9790f20fdcf0d"


def require(condition):
    if not condition:
        raise ValueError()


def digest(raw):
    return sha256(raw).hexdigest()


def encode(value):
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    require(len(raw) <= LIMIT)
    return raw


def key(value):
    return digest(encode(value))


def selected(row, fields):
    return {name: row[name] for name in fields.split()}


def unique(items):
    items = list(items)
    require(len(items) == len(set(items)))
    return set(items)


def index(rows, field):
    result = {row[field]: row for row in rows}
    require(len(result) == len(rows))
    return result


def pairs(entries):
    result = dict(entries)
    require(len(result) == len(entries))
    return result


def invalid(_):
    raise ValueError()


def depth(value, level=0):
    require(level <= 16)
    if isinstance(value, (list, dict)):
        for child in value.values() if isinstance(value, dict) else value:
            depth(child, level + 1)


def decode(raw):
    require(len(raw) <= LIMIT)
    obj = json.loads(raw.decode(), object_pairs_hook=pairs, parse_float=invalid, parse_constant=invalid)
    depth(obj)
    return obj


def utc(value):
    return datetime.fromisoformat(value[:-1] + "+00:00")


def now():
    return datetime.now(timezone.utc)


def schema():
    # Use the closed, independently pinned v1 definitions directly.
    path = Path(__file__).resolve().parents[1] / "tests/fixtures/codex_sweep_v1/schema.json"
    fd = os.open(path, READ)
    try:
        raw = os.read(fd, LIMIT + 1)
        require(digest(raw) == SCHEMA_SHA)
        return json.loads(raw)["$defs"]
    finally:
        os.close(fd)


def validate(value, spec, defs):
    """Only the vocabulary in the pinned document. All unions are nullable."""
    if isinstance(spec, str):
        if spec == "time":
            utc(value)
        spec = defs[spec]
    if "$ref" in spec:
        validate(value, spec["$ref"].split("/")[-1], defs)
    elif "anyOf" in spec:
        if value is not None:
            validate(value, spec["anyOf"][0], defs)
    elif "enum" in spec:
        require(value in spec["enum"])
    elif spec["type"] == "object":
        require(type(value) is dict)
        if "properties" in spec:
            require(value.keys() == spec["properties"].keys())
            for name, child in value.items():
                validate(child, spec["properties"][name], defs)
        else:
            require(spec["minProperties"] <= len(value) <= spec["maxProperties"])
            for name, child in value.items():
                validate(name, spec["propertyNames"], defs)
                validate(child, spec["additionalProperties"], defs)
    elif spec["type"] == "array":
        require(type(value) is list and spec["minItems"] <= len(value) <= spec["maxItems"])
        for child in value:
            validate(child, spec["items"], defs)
    elif spec["type"] == "string":
        require(type(value) is str and value.strip() and len(value) <= spec["maxLength"])
        value.encode()
        if spec["pattern"] != r"\S":
            require(re.fullmatch(spec["pattern"], value))
    elif spec["type"] == "integer":
        require(type(value) is int and spec["minimum"] <= value <= spec["maximum"])
    else:
        require(spec["type"] == "boolean" and type(value) is bool)


@contextmanager
def directory(path, parent=None):
    fd = os.open(path, READ | os.O_DIRECTORY, dir_fd=parent)
    try:
        info = os.fstat(fd)
        require(info.st_uid == os.getuid() and not info.st_mode & 0o022)
        yield fd
    finally:
        os.close(fd)


def private(info):
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid())
    require(not info.st_mode & 0o077 and info.st_size <= LIMIT)


def read(fd, name):
    require("/" not in name and name not in ("", ".", ".."))
    private(os.stat(name, dir_fd=fd, follow_symlinks=False))
    handle = os.open(name, READ, dir_fd=fd)
    try:
        info = os.fstat(handle)
        private(info)
        raw = os.read(handle, LIMIT + 1)
        require(len(raw) == info.st_size)
        return raw
    finally:
        os.close(handle)


def replace(fd, name, raw):
    tmp = ".sweep-" + secrets.token_hex(16)
    handle = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    with os.fdopen(handle, "wb") as out:
        out.write(raw)
        out.flush()
        os.fsync(handle)
    os.replace(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
    os.fsync(fd)
    require(read(fd, name) == raw)


def inventory(s):
    """Project the required issue/ref pairs before consulting any decisions."""
    inv = s["inventory"]
    cursor = "first"
    cursors = set()
    issues = set()
    required = set()
    for page in inv["pages"]:
        require(cursor and cursor == page["cursor"] and cursor not in cursors)
        cursors.add(cursor)
        cursor = page["next"]
        require(page["count"] == len(page["items"]))
        for item in page["items"]:
            issue = item["issue"]
            require(issue not in issues and issue not in ("afk", "preview-grant"))
            issues.add(issue)
            required.update((issue, ref) for ref in unique(item["refs"] or [None]))
    require(cursor is None and len(issues) == inv["count"])
    sources = {}
    local = set()
    for source in s["sources"]:
        k = source["key"]
        pair = k["issue"], k["ref"]
        require(pair not in sources and (k["ref"] is None) == (source["disposition"] == "none"))
        sources[pair] = source
        if source["category"] == "local":
            local.add(k["issue"])
    require(required == sources.keys())
    require(all((src["category"] == "local") == (issue in local)
                for (issue, _), src in sources.items()))
    retries = index(s["sync"], "retry")
    pending = {row["issue"] for row in retries.values()}
    readbacks = index(inv["readbacks"], "issue")
    require(readbacks.keys() <= issues - local)
    for row in readbacks.values():
        require(row["time"] <= s["captured"])
        if s["mode"] == "check-in":
            require(row["time"][:10] == s["captured"][:10])
    if s["mode"] == "check-in":
        require(issues - local - readbacks.keys() <= pending)
    return sources


def interview(s, sources):
    seen = set()
    slots = defaultdict(set)
    gates = set()
    pending = False
    due = 0
    stopped = set(s["stop"])
    answered = {"approved", "denied", "ambiguous", "consumed"}
    for d in s["decisions"]:
        pair = d["key"]["issue"], d["key"]["ref"]
        src = sources[pair]
        require(pair not in seen and src["key"] == d["key"])
        seen.add(pair)
        disposition = src["disposition"]
        require(disposition in answered or disposition == "ask")
        batch = d["batch"]
        require(d["slot"] not in slots[batch])
        slots[batch].add(d["slot"])
        if src["category"] == "gate":
            gates.add(batch)
        labels = unique(opt["label"].strip() for opt in d["payload"]["options"])
        require(all(len(label.split()) <= 5 for label in labels))
        payload = selected(d, "key batch slot payload")
        payload["cycle"] = s["cycle"]
        require(key(payload) == d["digest"])
        rec, answer = d["receipt"], d["answer"]
        require(bool(rec) == (d["attempt"] == "presented"))
        require(bool(answer) == (disposition in answered))
        if answer:
            require(rec and answer["message"] == src["proof"])
        if rec:
            require(rec["thread"] == s["thread"] and rec["digest"] == d["digest"])
            require(rec["time"] <= s["captured"])
            if rec["kind"] == "reply":
                require(answer and rec["id"] == answer["message"])
        if src["lane"] not in stopped:
            pending |= not rec or disposition == "ambiguous"
            due += d["attempt"] == "due"
    require(all(slots[batch] == {1} for batch in gates))
    for pair, src in sources.items():
        if pair not in seen:
            require(src["disposition"] not in answered)
            if src["disposition"] == "ask" and src["lane"] not in stopped:
                due += 1
    return pending or bool(due), due


def action_shape(action):
    require(bool(action["review"]) == (action["action"] == "review"))
    if action["review"]:
        require(len(action["revision"]) == 40)


def require_authority(lane, ledger, rows):
    # A reservation only excludes competing work. Recheck current source
    # coverage and the authority locator before granting any new token.
    require(rows and lane["authority"] and not lane["pause"])
    require(all(ledger[name]["state"] == "complete" for name in lane["prerequisites"]))
    for src in rows:
        require(src["disposition"] in ("none", "approved"))
        if src["disposition"] == "approved":
            require(src["proof"] == lane["authority"])


TERMINAL = ("success", "failure", "denied")


def queued(lane):
    state = lane["ledger"]["state"]
    return state == "ready" or state == "waiting" and not lane["dispatch"]


def claims(lanes, records):
    """The one answer to who holds a lease or capacity: (holder, lease, capacity, status).

    live: an intent or started reservation of any thread, the only holder other threads see.
    queued: a ready lane, or a wait with no dispatch, of this snapshot. released: this snapshot's lane whose dispatch ended.
    """
    rows = [(k, rec["lease"], rec["capacity"], "live") for k, rec in records.items() if "thread" in rec]
    for lane in lanes:
        dispatch = lane["dispatch"]
        if queued(lane):
            rows.append((lane["name"], lane["lease"], lane["capacity"], "queued"))
        elif dispatch and dispatch["result"] in TERMINAL:
            rows.append((lane["name"], lane["lease"], lane["capacity"], "released"))
    for column in (1, 2):
        for status in ("live", "queued"):
            unique(row[column] for row in rows if row[3] == status)
    return rows


def holder(rows, field, value, me):
    column = 1 if field == "lease" else 2
    found = {row[3] for row in rows if row[0] not in me and row[column] == value}
    return next((status for status in ("live", "queued", "released") if status in found), None)


def mine(lane):
    return {lane["name"]} | ({lane["dispatch"]["key"]} if lane["dispatch"] else set())


def contested(s, records):
    """Queued lanes whose claim would conflict. A wait with no dispatch only holds its lease and capacity."""
    rows = claims(s["lanes"], records)
    return [lane["name"] for lane in s["lanes"] if queued(lane) and (
        conflict(lane, records, s["lanes"], mine(lane)) if lane["ledger"]["state"] == "ready"
        else any(holder(rows, k, lane[k], mine(lane)) == "live" for k in ("lease", "capacity")))]


def lanes_check(s, ledger, sources, records):
    lanes = index(s["lanes"], "name")
    require({name: lane["ledger"] for name, lane in lanes.items()} == ledger)
    require(unique(s["stop"]) == {name for name in lanes if ledger[name]["state"] == "paused"})
    # Owner holds are scoped to the action represented by the source key.
    # Neither a new lane label nor changing retry/review metadata removes one.
    unique((a["action"], a["target"], a["revision"]) for a in (lane["action"] for lane in lanes.values()))
    groups = defaultdict(list)
    for src in sources.values():
        action = lanes[src["lane"]]["action"]
        require(all(action[k] == src["key"][k] for k in ("action", "target", "revision")))
        groups[src["lane"]].append(src)
    deps = {name: unique(lane["prerequisites"]) for name, lane in lanes.items()}
    ordered = set()
    ancestors = {}
    while len(ordered) < len(lanes):
        free = {name for name in lanes if deps[name] <= ordered} - ordered
        require(free)
        for name in free:
            ancestors[name] = deps[name].union(*(ancestors[p] for p in deps[name]))
        ordered.update(free)

    holds = claims(s["lanes"], records)
    ready = set()
    dispatched = set()
    waiting = set()
    pending = False
    stale = False
    for name, lane in lanes.items():
        state = ledger[name]["state"]
        action = lane["action"]
        action_shape(action)
        require(action["revision"] == ledger[name]["revision"])
        for attr, expected in (("block", "blocked"), ("pause", "paused"),
                               ("completion", "complete"), ("wait", "waiting")):
            require(bool(lane[attr]) == (state == expected))
        unmet = any(ledger[p]["state"] != "complete" for p in deps[name])
        rows = groups[name]
        statuses = {src["disposition"] for src in rows}
        unresolved = statuses & {"ask", "ambiguous", "scoped", "parked"}
        dispatch = lane["dispatch"]
        result = dispatch["result"] if dispatch else None
        if dispatch:
            require(dispatch["key"] == key(action))
            if result in ("intent", "unknown", "started"):
                dispatched.add(name)
            if result == "started" and state == "blocked":
                require(lane["block"]["kind"] == "uncertainty")
                pending = True
            if result in ("intent", "unknown"):
                require(state == "paused" or state == "blocked" and lane["block"]["kind"] == "uncertainty")
                pending |= state != "paused"
        if state == "ready":
            require(not dispatch)
            require_authority(lane, ledger, rows)
            ready.add(name)
        elif state == "waiting":
            wait = lane["wait"]
            require(result in (None, "started") and utc(wait["deadline"]) > now())
            pending |= wait["wake"] == "monitor"
            waiting.add(name)
        elif state == "complete":
            require(result in (None, "success") and not unresolved and "denied" not in statuses)
        elif state == "blocked":
            kind = lane["block"]["kind"]
            proof = lane["block"]["proof"]
            if kind == "owner":
                require(unresolved)
            elif kind == "dependency":
                require(deps[name])
                stale |= not unmet
            elif kind == "access":
                require(any(src["category"] == "access" and src["proof"] == proof for src in rows))
            elif kind == "denied":
                require("denied" in statuses or result == "denied")
            elif kind == "failure":
                require(result == "failure")
            elif kind == "uncertainty":
                require(result in ("intent", "unknown", "started"))
            else:
                status = holder(holds, kind, lane[kind], mine(lane))
                require(status)
                stale |= status == "released"
    # Paused dispatches and waits cannot justify parking questions.
    active = (ready | dispatched) - set(s["stop"]) - waiting
    for src in sources.values():
        if src["disposition"] == "parked":
            held = src["lane"]
            require(s["afk"]["state"] == "on" and any(
                n != held and held not in ancestors[n] and n not in ancestors[held] for n in active))
    return pending or stale or bool(ready), stale or bool(ready)


def pair(fd, root, thread, turn, cycle, defs, records):
    for value in (thread, turn, cycle):
        validate(value, "uuid", defs)
    raw = read(fd, thread + ".json")
    snap = read(fd, thread + ".sweep.json")
    ledger, s = decode(raw), decode(snap)
    validate(ledger, "ledger", defs)
    validate(s, "snapshot", defs)
    require((thread, turn, cycle) == (s["thread"], s["turn"], s["cycle"]))
    require(s["root"] == digest(str(root).encode()) and utc(s["captured"]) <= now())
    require(s["ledger_sha"] == digest(raw))
    sources = inventory(s)
    questions, due = interview(s, sources)
    work, ready = lanes_check(s, ledger, sources, records)
    pending = questions or work or bool(s["sync"])
    return s, digest(snap), (pending, due, ready)


def registry(fd, root, defs):
    records = {}
    for name in os.listdir(fd):
        if re.fullmatch(r"\.sweep-[0-9a-f]{32}", name):
            continue  # never published
        require(re.fullmatch(r"[0-9a-f]{64}\.json", name))
        record = decode(read(fd, name))
        active = record["state"] in ("intent", "started")
        validate(record, "active" if active else "terminal", defs)
        action_shape(record["action"])
        require(key(record["action"]) == name[:-5])
        if active:
            require(record["root"] == root)
            require(bool(record["job"]) == (record["state"] == "started"))
            require(not record["job"] or record["proof"])
        records[name[:-5]] = record
    unique(rec["token"] for rec in records.values())
    claims([], records)
    return records


def consistent(s, records):
    intents = {k for k, rec in records.items() if rec.get("thread") == s["thread"]}
    require(intents <= {lane["dispatch"]["key"] for lane in s["lanes"] if lane["dispatch"]})
    for lane in s["lanes"]:
        dispatch = lane["dispatch"]
        if not dispatch:
            continue
        rec = records[dispatch["key"]]
        require(rec["generation"] <= s["generation"] and rec["state"] == dispatch["result"])
        require(rec["authority"] == lane["authority"])
        if "thread" in rec:
            require(rec["thread"] == s["thread"])
            require(selected(rec, "owner capacity lease") == selected(lane, "owner capacity lease"))
            if lane["wait"]:
                require(lane["wait"]["job"] == rec["job"])
        require(dispatch["proof"] == (rec["proof"] or rec["evidence"]))


def conflict(q, records, lanes, me):
    action = q["action"]
    if key(action) in records:
        return True
    rows = claims(lanes, records)
    if any(holder(rows, k, q[k], me) == "live" for k in ("lease", "capacity")):
        return True
    for rec in records.values():
        if "thread" in rec:
            if action["review"] and rec["action"]["review"] and action["target"] == rec["action"]["target"]:
                return True
    previous = action["retry_of"]
    if previous:
        prior = records.get(previous)
        if not prior or prior["state"] != "failure":
            return True
        if dict(action, retry_of=prior["action"]["retry_of"]) != prior["action"]:
            return True
        while previous:
            prior = records[previous]
            if prior["authority"] == q["authority"]:
                return True
            previous = prior["action"]["retry_of"]
    return False


def transition(verb, q, old, lane):
    """Build the next durable record without dispatching anything."""
    token = None
    job, proof, result = q["job"], q["proof"], q["result"]
    if verb == "claim":
        require(not any((q["token"], job, proof, result, q["dead"])))
        require(lane["ledger"]["state"] == "ready" and not old)
        token = secrets.token_hex(32)
        state = "intent"
    else:
        require(old and lane["dispatch"] and "thread" in old and proof)
        require(all(old[k] == q[k] for k in ("thread", "owner", "capacity", "lease", "authority", "token")))
        require(old["generation"] <= q["generation"])
        if verb == "finish":
            require(old["state"] == "started" and old["job"] == job and not q["dead"])
            require(result in ("success", "failure", "denied"))
            state = result
        elif verb == "recover" and result == "no-start":
            require(old["state"] == "intent" and not job and q["dead"] and not lane["pause"])
            token = secrets.token_hex(32)
            state = "intent"
        else:
            require(old["state"] == "intent" and job and not q["dead"])
            require(result == ("started" if verb == "recover" else None))
            state = "started"

    rec = selected(q, "version action authority")
    rec.update(state=state, generation=q["generation"] + 1, token=token or q["token"], proof=proof)
    if state in ("intent", "started"):
        rec.update(selected(q, "repo root thread turn cycle owner capacity lease evidence job"))
    evidence = proof or q["evidence"]
    lane["dispatch"] = dict(key=key(q["action"]), result=state, proof=evidence)
    if not lane["pause"]:
        lane["wait"] = None
        if state == "success":
            lane["ledger"]["state"] = "complete"
            lane.update(block=None, completion=evidence)
        else:
            lane["ledger"]["state"] = "blocked"
            kind = state if state in ("failure", "denied") else "uncertainty"
            lane["block"] = dict(kind=kind, proof=evidence)
    return rec, token


def mutate(verb, path, root, fd, reg, defs):
    thread = os.environ["CODEX_THREAD_ID"]
    validate(thread, "uuid", defs)
    name = thread + ".request.json"
    require(path == str(root / ".context/codex-workstreams" / name))
    q = decode(read(fd, name))
    validate(q, "request", defs)
    require(thread == q["thread"] and os.environ["CODEX_TURN_ID"] == q["turn"])
    records = registry(reg, digest(str(root).encode()), defs)
    s, snapshot_sha, _ = pair(fd, root, thread, q["turn"], q["cycle"], defs, records)
    require(all(q[k] == s[k] for k in ("repo", "root", "ledger_sha")))
    lane = index(s["lanes"], "name")[q["lane"]]
    require(all(q[k] == lane[k] for k in ("action", "authority", "owner", "capacity", "lease")))
    action_key = key(q["action"])
    if verb == "claim" and conflict(q, records, s["lanes"], {q["lane"]}):
        return 1, "CONFLICT"
    require(snapshot_sha == q["snapshot_sha"] and q["generation"] == s["generation"])
    consistent(s, records)
    if verb == "recover" and q["result"] == "no-start":
        ledger = {row["name"]: row["ledger"] for row in s["lanes"]}
        rows = [src for src in s["sources"] if src["lane"] == lane["name"]]
        require_authority(lane, ledger, rows)
    rec, token = transition(verb, q, records.get(action_key), lane)
    validate(rec, "active" if "thread" in rec else "terminal", defs)
    s["generation"] = rec["generation"]
    ledger = {row["name"]: row["ledger"] for row in s["lanes"]}
    raw = encode(ledger)
    s["ledger_sha"] = digest(raw)
    snapshot = encode(s)
    records[action_key] = rec
    lanes_check(s, ledger, inventory(s), records)
    consistent(s, records)
    require(not contested(s, records))
    replace(reg, action_key + ".json", encode(rec))
    replace(fd, thread + ".json", raw)
    replace(fd, thread + ".sweep.json", snapshot)
    records = registry(reg, s["root"], defs)
    updated, updated_sha, _ = pair(fd, root, thread, q["turn"], q["cycle"], defs, records)
    require(updated_sha == digest(snapshot))
    consistent(updated, records)
    return 0, token or "OK"


def check(context, fd, root, thread, turn, cycle, defs):
    try:
        with directory("codex-reservations", context) as reg:
            records = registry(reg, digest(str(root).encode()), defs)
    except FileNotFoundError:
        # An offline interview can precede registry bootstrap. A known intent cannot.
        require("codex-reservations" not in os.listdir(context))
        records = {}
    s, _, result = pair(fd, root, thread, turn, cycle, defs, records)
    consistent(s, records)
    require(not contested(s, records))
    return result


def main(args):
    defs = schema()
    common = subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                     stderr=subprocess.DEVNULL, timeout=5)
    git = Path(common.decode().rstrip("\n")).resolve(strict=True)
    require(git.name == ".git")
    root = git.parent
    with directory(root) as parent, directory(".context", parent) as context, directory("codex-workstreams", context) as fd:
        if len(args) == 3 and args[0] in ("claim", "started", "recover", "finish"):
            require(args[1] == "--request")
            with directory("codex-reservations", context) as reg:
                fcntl.flock(context, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return mutate(args[0], args[2], root, fd, reg, defs)
        require(len(args) == 6 and args[::2] == ["--thread", "--turn", "--cycle"])
        fcntl.flock(context, fcntl.LOCK_SH | fcntl.LOCK_NB)
        pending, due, _ = check(context, fd, root, *args[1::2], defs)
        return (1, f"PENDING due={due}") if pending else (0, "OK due=0")


if __name__ == "__main__":
    try:
        code, output = main(sys.argv[1:])
    except Exception:
        code, output = 2, "INVALID"
    print(output)
    sys.exit(code)
