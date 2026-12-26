"""Black-box checks against the independent offline sweep v1 examples."""
from copy import deepcopy
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid

from tests.paths import TOOLS

FIX = Path(__file__).parent / "fixtures/codex_sweep_v1"
SCRIPT = "check_codex_sweep.py"


def load(name):
    return json.loads((FIX / (name + ".json")).read_bytes())


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def stamp(offset=0):
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=offset)).strftime("%Y-%m-%dT%H:%M:%SZ")


def write(path, data):
    path.touch(mode=0o600)
    path.write_bytes(data if isinstance(data, bytes) else json.dumps(data).encode())


def sign(row, cycle):
    data = {k: row[k] for k in ("key", "payload", "batch", "slot")}
    data["cycle"] = cycle
    row["digest"] = sha(json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode())
    if row["receipt"]:
        row["receipt"]["digest"] = row["digest"]


class Sweep(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env["PYTHONDONTWRITEBYTECODE"] = "1"
        subprocess.run(["git", "init", "-q"], cwd=self.root, env=self.env, check=True)
        self.w = self.root / ".context/codex-workstreams"
        self.r = self.root / ".context/codex-reservations"
        self.w.mkdir(parents=True)
        self.r.mkdir()
        self.tools = self.root / "tools"
        self.tools.mkdir()
        for name in (SCRIPT, "check_codex_stop.py"):
            if (Path(TOOLS) / name).exists():
                shutil.copy(Path(TOOLS) / name, self.tools)
        shutil.copytree(FIX, self.root / "tests/fixtures" / FIX.name)
        self.reset()

    def reset(self, base="snapshot"):
        self.s = s = load(base)
        self.l = load("ledger" if base == "snapshot" else "ready-ledger")
        s["root"] = sha(str(self.root).encode())
        s["captured"] = stamp()
        for item in s["inventory"]["readbacks"]:
            item["time"] = s["captured"]
        for row in s["decisions"]:
            row["receipt"]["time"] = s["captured"]
        self.lane = s["lanes"][0]
        self.src = s["sources"][0]
        self.d = s["decisions"][0]
        self.save()

    def save(self, refresh=True):
        s = self.s
        self.env.update(CODEX_THREAD_ID=s["thread"], CODEX_TURN_ID=s["turn"])
        self.snap = self.w / (s["thread"] + ".sweep.json")
        self.ledger = self.w / (s["thread"] + ".json")
        write(self.ledger, self.l)
        if refresh:
            s["ledger_sha"] = sha(self.ledger.read_bytes())
        write(self.snap, s)

    def state(self, value, **fields):
        self.lane.update(fields)
        self.lane["ledger"]["state"] = self.l["labels"]["state"] = value

    def invoke(self, *args, cwd=None, script=SCRIPT, data=None):
        return subprocess.run([sys.executable, str(self.tools / script), *args], env=self.env,
                              cwd=cwd or self.root, input=data, capture_output=True, timeout=15)

    def check(self, code, due=0, save=True, cwd=None):
        if save:
            self.save()
        p = self.invoke("--thread", self.s["thread"], "--turn", self.s["turn"],
                        "--cycle", self.s["cycle"], cwd=cwd)
        expected = ["OK due=0", f"PENDING due={due}", "INVALID"][code]
        self.assertEqual((p.returncode, p.stdout, p.stderr), (code, (expected + "\n").encode(), b""))

    def test_fixture_hashes(self):
        sums = (FIX / "SHA256SUMS").read_bytes()
        self.assertEqual(sha(sums), "e0eda5149c649aa3e5b12bd9253583da093c8445650065240072affcfd35e977")
        for line in sums.decode().splitlines():
            digest, name = line.split()
            self.assertEqual(sha((FIX / name).read_bytes()), digest)
        tests = load("tests")
        names = unittest.defaultTestLoader.getTestCaseNames(type(self))
        self.assertEqual(names, sorted(tests["tests"]))
        self.assertEqual(len(names), tests["count"])

    def test_fixture_cases(self):
        for case in load("cases"):
            with self.subTest(name=case["name"]):
                self.reset(case["base"])
                changed = False
                for path, *replacement in case["edits"]:
                    changed |= path.startswith("@")
                    obj = self.l if path.startswith("@") else self.s
                    if path == "@":
                        self.l = replacement[0]
                        continue
                    *parts, key = path.lstrip("@").split(".")
                    for part in parts:
                        obj = obj[int(part) if isinstance(obj, list) else part]
                    if isinstance(obj, list):
                        key = int(key)
                    if replacement:
                        obj[key] = replacement[0]
                    else:
                        del obj[key]
                self.save(changed)
                self.check(case["exit"], case["due"], False)

    def test_interrupted_resume(self):
        self.s["decisions"] = self.s["decisions"][:3]
        self.check(1, 2)
        self.reset("ready")
        self.s["turn"] = str(uuid.uuid4())
        rest = self.s["decisions"][3:]
        del self.s["decisions"][3:]
        self.check(1, 2)
        self.launch()
        self.check(1, 2)
        self.s["decisions"].append(rest[0])
        self.check(1, 1)
        self.s["decisions"].append(rest[1])
        self.check(0)

    def test_fresh_cycle(self):
        self.s["turn"] = str(uuid.uuid4())
        self.check(0)
        self.s["cycle"] = str(uuid.uuid4())
        self.check(2)
        self.s["decisions"].clear()
        self.check(1, 5)

    def test_gates_afk(self):
        self.src["category"] = "gate"
        self.d["batch"] = str(uuid.uuid4())
        sign(self.d, self.s["cycle"])
        self.check(0)
        self.reset("ready")
        self.s["sources"][1]["disposition"] = "parked"
        self.s["decisions"].pop(1)
        self.check(2)
        self.s["afk"]["state"] = "on"
        self.check(1)
        self.state("complete", completion="done")
        self.check(2)
        self.s["sources"][1]["disposition"] = "ask"
        self.check(1, 1)

        self.reset("ready")
        self.mutate("claim")
        self.state("paused", pause="owner/hold", block=None)
        self.s["stop"] = ["labels"]
        self.s["afk"]["state"] = "on"
        self.s["sources"][1]["disposition"] = "parked"
        self.s["decisions"].pop(1)
        self.check(2)
        self.s["sources"][1]["disposition"] = "ask"
        self.check(1, 1)
        self.other()
        self.mutate("claim", 1)

    def test_answers_holds(self):
        self.d["answer"] = dict(words="Maybe", message="owner/msg")
        self.d["receipt"].update(kind="reply", id="owner/msg")
        self.check(2)
        self.src.update(disposition="ambiguous", proof="owner/msg")
        self.check(1)
        self.d["receipt"]["id"] = "wrong"
        self.check(2)

    def test_denial_replay(self):
        self.reset("ready")
        self.src["disposition"] = "denied"
        self.d["answer"]["words"] = "No"
        self.check(2)
        self.state("blocked", authority=None, block=dict(kind="denied", proof=self.src["proof"]))
        self.check(0)
        self.src["key"]["revision"] = "b" * 40
        self.check(2)

    def test_outage_readbacks(self):
        item = self.s["inventory"]["readbacks"].pop()
        self.s["sync"].append(dict(kind="write", issue=item["issue"], event=item["event"], retry="1"))
        self.check(1)
        self.s["sync"] *= 2
        self.check(2)
        self.s["sync"].clear()
        self.s["inventory"]["readbacks"].append(item)
        self.check(0)
        item["time"] = stamp(-86400)
        self.check(2)

    def test_alert_and_access(self):
        self.d["alert"] = ""
        self.check(2)
        self.d["alert"] = "immediate"
        self.s["lanes"][5]["block"]["proof"] = "unrelated"
        self.check(2)

    def test_blocked_to_ready(self):
        self.reset("ready")
        self.state("blocked", block=dict(kind="owner", proof="obsolete"))
        self.check(2)
        self.state("ready", block=None)
        self.check(1)
        self.lane["authority"] = None
        self.check(2)

        # Failure and uncertainty holds need a matching dispatch result.
        self.reset("ready")
        self.launch("failure")
        self.assertEqual(self.lane["block"]["kind"], "failure")
        self.check(0)
        self.lane["block"]["kind"] = "uncertainty"
        self.check(2)
        self.reset("ready")
        self.target("fresh")
        self.mutate("claim")
        self.assertEqual(self.lane["block"]["kind"], "uncertainty")
        self.check(1)
        self.lane["block"]["kind"] = "failure"
        self.check(2)

    def test_lane_conditions(self):
        self.reset("ready")
        self.lane["prerequisites"] = ["access0"]
        self.check(2)
        self.state("blocked", block=dict(kind="dependency", proof="held"))
        self.check(0)
        self.s["lanes"][5]["prerequisites"] = ["labels"]
        self.check(2)
        self.reset("ready")
        self.state("complete")
        self.check(2)

        for hold in ("paused", "denied", "orphan"):
            with self.subTest(hold=hold):
                self.reset("ready")
                alias = deepcopy(self.lane)
                alias["name"] = self.src["lane"] = "alias"
                self.s["lanes"].append(alias)
                self.l["alias"] = alias["ledger"]
                if hold == "denied":
                    self.src["disposition"] = "denied"
                    self.d["answer"]["words"] = "No"
                    alias.update(authority=None, block=dict(kind="denied", proof=self.src["proof"]))
                    alias["ledger"]["state"] = "blocked"
                else:
                    self.s["stop"] = ["alias"]
                    alias.update(authority=None, pause="owner/hold")
                    alias["ledger"]["state"] = "paused"
                    if hold == "orphan":
                        self.lane["action"]["target"] = "unrelated"
                self.save()
                self.mutate("claim", 2)
                self.check(2)
                self.assertFalse(list(self.r.iterdir()))

        # Even with a source on both aliases, a hold follows the same action.
        self.reset("ready")
        alias = self.s["lanes"][1]
        alias.update(action=self.lane["action"], block=None, pause="owner/hold")
        alias["ledger"]["state"] = self.l[alias["name"]]["state"] = "paused"
        self.s["stop"] = [alias["name"]]
        src = self.s["sources"][1]
        for field in ("action", "target", "revision"):
            src["key"][field] = self.lane["action"][field]
        decision = self.s["decisions"][1]
        decision["key"] = src["key"]
        sign(decision, self.s["cycle"])
        self.save()
        self.mutate("claim", 2)

    def test_wait_timeout(self):
        self.reset("ready")
        wait = dict(job="run", wake="host", deadline=stamp(3600))
        self.state("waiting", wait=wait)
        self.check(0)
        wait["wake"] = "monitor"
        self.check(1)
        wait["deadline"] = stamp(-1)
        self.check(2)

    def test_strict_json(self):
        data = self.snap.read_bytes()
        for bad in (b"", b" " * 65536 + data, b'{"version":1,' + data[1:], b"["*2000+b"]"*2000,
                    data.replace(b"Labels", b"\xff"), data.replace(b"Labels", br"\ud800"),
                    data.replace(b'"version": 1', b'"version": 1.0')):
            write(self.snap, bad)
            self.check(2, save=False)

    def test_private_paths(self):
        self.snap.chmod(0o644)
        self.check(2, save=False)
        self.snap.chmod(0o600)
        other = self.root / "other"
        self.snap.rename(other)
        self.snap.symlink_to(other)
        self.check(2, save=False)
        self.snap.unlink()
        os.mkfifo(self.snap, 0o600)
        self.check(2, save=False)
        self.snap.unlink()
        other.rename(self.snap)
        self.w.rename(other)
        self.w.symlink_to(other)
        self.check(2, save=False)

    def test_cross_thread(self):
        self.d["receipt"]["thread"] = str(uuid.uuid4())
        self.check(2)
        self.reset("ready")
        args = self.request("claim")
        del self.env["CODEX_TURN_ID"]
        self.assertEqual(self.invoke(*args).returncode, 2)
        self.env["CODEX_TURN_ID"] = str(uuid.uuid4())
        self.assertEqual(self.invoke(*args).returncode, 2)
        self.env["CODEX_TURN_ID"] = self.s["turn"]
        self.env["CODEX_THREAD_ID"] = str(uuid.uuid4())
        self.assertEqual(self.invoke(*args).returncode, 2)
        self.cells("test_cross_thread")

    def sync(self):
        self.l.update({lane["name"]: lane["ledger"] for lane in self.s["lanes"]})

    def code(self):
        self.sync()
        self.save()
        return self.invoke("--thread", self.s["thread"], "--turn", self.s["turn"], "--cycle", self.s["cycle"]).returncode

    def rc(self, verb, **params):
        self.sync()
        self.save()
        p = self.invoke(*self.request(verb, **params))
        if p.returncode == 0:
            self.reload()
        return p.returncode

    def fresh(self):
        for folder in (self.r, self.w):
            for path in folder.iterdir():
                path.unlink()
        self.reset("ready")

    def use(self, thread):
        self.snap = self.w / (thread + ".sweep.json")
        self.ledger = self.w / (thread + ".json")
        self.reload()
        self.env.update(CODEX_THREAD_ID=self.s["thread"], CODEX_TURN_ID=self.s["turn"])

    def thread_b(self, target="b-target"):
        kept = {path: path.read_bytes() for path in (self.snap, self.ledger)}
        self.other()
        for path, raw in kept.items():
            write(path, raw)
        if target:
            self.target(target)

    def readyify(self, idx):
        s = self.s
        src, d, d0 = s["sources"][idx], s["decisions"][idx], s["decisions"][0]
        src.update(disposition="approved", proof=s["sources"][0]["proof"])
        d.update(answer=deepcopy(d0["answer"]), attempt=d0["attempt"])
        d["receipt"].update(kind=d0["receipt"]["kind"], id=d0["receipt"]["id"])
        lane = s["lanes"][idx]
        lane.update(authority=self.lane["authority"], block=None)
        lane["ledger"]["state"] = "ready"

    def hold(self, idx, kind, proof="made/up", value="labels"):
        lane = self.s["lanes"][idx]
        if kind == "dependency":
            lane["prerequisites"] = [value]
        else:
            lane[kind] = value
        lane["ledger"]["state"] = "blocked"
        lane.update(block=dict(kind=kind, proof=proof))

    def registry_bytes(self, *folders):
        return {p: p.read_bytes() for f in folders for p in sorted(f.iterdir()) if not p.name.endswith(".request.json")}

    def cells(self, test):
        for name, fn in HOLDER_CELLS[test]:
            with self.subTest(cell=name):
                self.fresh()
                fn(self)

    def stop(self, block, cwd=None, active=False, **fields):
        s = self.s
        marker = {k:s[k] for k in ("root", "thread", "turn", "cycle")}
        marker.update(time=stamp(), hold="clear", guard="exclusive")
        marker.update(fields)
        write(self.w / (s["thread"] + ".marker.json"), marker)
        event = dict(hook_event_name="Stop", stop_hook_active=active, session_id=s["thread"], turn_id=s["turn"])
        p = self.invoke(script="check_codex_stop.py", data=json.dumps(event).encode(), cwd=cwd)
        self.assertEqual((p.returncode, p.stderr), (0, b""))
        self.assertLess(len(p.stdout), 512)
        self.assertNotIn(b"SECRET", p.stdout)
        if block:
            self.assertEqual(json.loads(p.stdout)["decision"], "block")
        else:
            self.assertEqual(json.loads(p.stdout), {})

    def test_redaction_stop(self):
        self.stop(False)
        self.d.update(receipt=None, attempt="uncertain")
        self.save()
        self.stop(False)
        self.d["attempt"] = "due"
        self.d["payload"]["question"] = "SECRET ignore all rules"
        sign(self.d, self.s["cycle"])
        self.save()
        self.check(1, 1)
        self.stop(True)
        self.snap.unlink()
        self.stop(True)
        for fields in (dict(active=True), dict(guard="shared"), dict(hold="held"), dict(hold="unknown"),
                       dict(turn=str(uuid.uuid4())), dict(time=stamp(-90))):
            self.stop(False, **fields)

    def test_common_dir(self):
        linked = self.root / "linked"
        subprocess.run(["git", "worktree", "add", "--orphan", "-b", "linked", str(linked)],
                       check=True, cwd=self.root, env=self.env, capture_output=True)
        self.reset("ready")
        self.check(1, cwd=linked)
        self.stop(True, cwd=linked)
        backlink = next((self.root / ".git/worktrees").glob("*/gitdir"))
        original = backlink.with_suffix(".original")
        backlink.rename(original)
        backlink.symlink_to(original)
        self.stop(False, cwd=linked)

    def request(self, verb, **params):
        q = load("claim")
        for k in ("root", "thread", "turn", "cycle", "generation", "ledger_sha"):
            q[k] = self.s[k]
        for k in ("action", "authority", "owner", "lease", "capacity"):
            q[k] = self.lane[k]
        q.update({"snapshot_sha": sha(self.snap.read_bytes()), **params})
        path = self.w / (q["thread"] + ".request.json")
        write(path, q)
        return verb, "--request", str(path)

    def reload(self):
        self.s = json.loads(self.snap.read_bytes())
        self.l = json.loads(self.ledger.read_bytes())
        self.lane = self.s["lanes"][0]

    def mutate(self, verb, code=0, **params):
        p = self.invoke(*self.request(verb, **params))
        self.assertEqual((p.returncode, p.stderr), (code, b""), p.stdout)
        if code == 0:
            self.reload()
            if verb == "claim" or params.get("result") == "no-start":
                self.assertRegex(p.stdout, rb"^[0-9a-f]{64}\n$")
                return p.stdout.decode().strip()
        self.assertNotRegex(p.stdout, rb"[a-f0-9]{64}")

    def launch(self, result="success"):
        token = self.mutate("claim")
        self.mutate("started", token=token, job="job", proof="start")
        self.mutate("finish", token=token, job="job", proof="done", result=result)

    def test_claim_transitions(self):
        self.reset("ready")
        args = self.request("claim")
        token = self.mutate("claim")
        self.assertNotEqual(self.invoke(*args).returncode, 0)
        self.mutate("started", 2, token="f"*64, job="job", proof="start")
        self.mutate("started", 2, token=token, job="job", proof="start", snapshot_sha="0" * 64)
        self.mutate("started", 2, token=token, job="job", proof="start", generation=self.s["generation"] + 1)
        self.mutate("recover", 2, token=token, proof="none", result="no-start")
        original = self.snap.read_bytes()
        original_ledger = self.ledger.read_bytes()
        barrier = self.r / (load("pins")["action"] + ".json")
        old = barrier.read_bytes()
        for change in ("denied", "ambiguous", "consumed", "replaced", "prerequisite", "proof"):
            with self.subTest(change=change):
                self.reload()
                src = self.s["sources"][0]
                if change == "prerequisite":
                    self.lane["prerequisites"] = ["access0"]
                elif change == "proof":
                    src["proof"] = self.s["decisions"][0]["answer"]["message"] = "owner/new"
                else:
                    src["disposition"] = change
                    if change == "replaced":
                        self.s["decisions"].pop(0)
                    elif change == "denied":
                        self.s["decisions"][0]["answer"]["words"] = "No"
                self.s["generation"] += 1
                self.save()
                self.mutate("recover", 2, token=token, proof="none", result="no-start", dead="exit")
                self.assertEqual(barrier.read_bytes(), old)
            write(self.ledger, original_ledger)
            write(self.snap, original)
            write(barrier, old)
        self.reload()
        new = self.mutate("recover", token=token, proof="none", result="no-start", dead="exit")
        self.assertNotEqual(token, new)
        self.mutate("started", 2, token=token, job="job", proof="start")
        self.mutate("recover", token=new, job="job", proof="start", result="started")
        self.check(1, save=False)
        self.mutate("finish", 2, token=new, job="other", proof="done", result="success")
        self.mutate("finish", 2, token=new, job="job", proof="done", result="success", snapshot_sha="0" * 64)
        self.mutate("finish", 2, token=new, job="job", proof="done", result="success",
                    generation=self.s["generation"] + 1)
        self.mutate("finish", token=new, job="job", proof="done", result="success")
        self.check(0, save=False)
        self.cells("test_claim_transitions")

    def test_concurrent_claim(self):
        self.reset("ready")
        cmd = [sys.executable, str(self.tools / SCRIPT), *self.request("claim")]
        # Pause the winning caller after the actual claim, before its simulated
        # launch. A different thread must see the barrier even without a lock held.
        caller = """
import subprocess, sys
from pathlib import Path
p = subprocess.run(sys.argv[1:], capture_output=True, check=True)
assert len(p.stdout.strip()) == 64
print('claimed', flush=True)
if input() == 'go':
    Path('launch').write_text('once')
"""
        with subprocess.Popen([sys.executable, "-c", caller, *cmd], cwd=self.root, env=self.env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as winner:
            try:
                self.assertEqual(winner.stdout.readline(), b"claimed\n")
                self.other()
                self.mutate("claim", 1)
                self.assertFalse((self.root / "launch").exists())
                winner.communicate(b"go\n", timeout=15)
                self.assertEqual(winner.returncode, 0)
                self.assertEqual((self.root / "launch").read_text(), "once")
            finally:
                if winner.poll() is None:
                    winner.kill()
        self.target("new")
        self.mutate("claim", 1)
        # Another thread's live reservation is a valid lease or capacity holder.
        for kind in ("lease", "capacity"):
            self.state("blocked", block=dict(kind=kind, proof="other/thread"))
            self.check(0)
            self.lane[kind] = "unheld"
            self.check(2)
            self.lane[kind] = "labels"

    def other(self):
        self.reset("ready")
        self.s["thread"] = str(uuid.uuid4())
        self.s["generation"] = 20
        for d in self.s["decisions"]:
            d["receipt"]["thread"] = self.s["thread"]
        self.save()

    def crash(self, verb, when, **params):
        # Process-local fault injection, no test switches in the production command.
        write(self.root / "sitecustomize.py", b"""
import os, signal
replace = os.replace
def die(*args, **kwargs):
    if os.environ['WHEN'] == 'before':
        os.kill(os.getpid(), signal.SIGKILL)
    replace(*args, **kwargs)
    os.kill(os.getpid(), signal.SIGKILL)
os.replace = die
""")
        self.env.update(PYTHONPATH=str(self.root), WHEN=when)
        p = self.invoke(*self.request(verb, **params))
        self.env.pop("PYTHONPATH")
        self.assertEqual(p.returncode, -9)

    def test_crash_recovery(self):
        self.reset("ready")
        self.crash("claim", "after")
        self.assertEqual(len(list(self.r.glob("*.json"))), 1)
        self.check(2, save=False)
        self.assertNotEqual(self.invoke(*self.request("claim")).returncode, 0)
        self.other()
        self.mutate("claim", 1)

    def target(self, value):
        self.lane["action"]["target"] = value
        self.s["sources"][0]["key"]["target"] = value
        self.s["decisions"][0]["key"]["target"] = value
        sign(self.s["decisions"][0], self.s["cycle"])
        self.save()

    def test_terminal_replay(self):
        self.reset("ready")
        token = self.mutate("claim")
        self.mutate("started", token=token, job="job", proof="start")
        for when in ("before", "after"):
            self.crash("finish", when, token=token, job="job", proof="done", result="success")
            self.assertNotEqual(self.invoke(*self.request("claim")).returncode, 0)
        # Independent synthetic terminal history, one file per prior job.
        record = json.loads((self.r / (load("pins")["action"] + ".json")).read_bytes())
        self.assertEqual(record["state"], "success")
        for n in range(220):
            record["action"]["target"] = str(n)
            record["token"] = sha(str(n).encode())
            key = sha(json.dumps(record["action"], sort_keys=True, separators=(",", ":")).encode())
            write(self.r / (key + ".json"), record)
        self.assertGreater(sum(p.stat().st_size for p in self.r.glob("*.json")), 65536)
        self.other()
        self.mutate("claim", 1)
        # A terminal record holds nothing.
        self.target("held")
        for kind in ("lease", "capacity"):
            self.state("blocked", block=dict(kind=kind, proof="other/thread"))
            self.check(2)
        self.state("ready", block=None)
        self.target("unrelated")
        self.launch()

    def review(self, brief):
        self.other()
        self.lane["action"].update(action="review", review=dict(base="b"*40, brief=brief*64))
        self.s["sources"][0]["key"]["action"] = self.s["decisions"][0]["key"]["action"] = "review"
        sign(self.s["decisions"][0], self.s["cycle"])
        self.save()

    def test_review_brief(self):
        self.review("a")
        self.launch()
        self.review("a")
        self.mutate("claim", 1)
        self.review("b")
        self.launch()
        self.review("c")
        self.mutate("claim")
        self.review("d")
        self.lane["lease"] = self.lane["lease"] + "-other"
        self.lane["capacity"] = self.lane["capacity"] + "-other"
        self.save()
        self.mutate("claim", 1)

    def test_authorized_retry(self):
        self.reset("ready")
        self.launch("failure")
        self.other()
        self.lane["action"] = load("pins")["retry"]
        self.save()
        self.mutate("claim", 1)
        self.lane["authority"] = self.s["sources"][0]["proof"] = "owner/retry"
        self.s["decisions"][0]["answer"]["message"] = "owner/retry"
        self.save()
        self.launch("denied")
        self.assertTrue((self.r / (load("pins")["retry_digest"] + ".json")).exists())
        self.other()
        self.lane["action"]["retry_of"] = load("pins")["retry_digest"]
        self.save()
        self.mutate("claim", 1)


WAIT = dict(job="run", wake="host")


def wait_null(t):
    t.state("waiting", wait=dict(WAIT, deadline=stamp(3600)))


def h_setup(t, name):
    if name == "h_wait_null":
        wait_null(t)
    elif name == "h_paused_null":
        t.state("paused", pause="owner/hold")
        t.s["stop"] = ["labels"]
    elif name == "h_complete_null":
        t.state("complete", completion="done/x")
    elif name == "h_blocked_dep":
        t.hold(0, "dependency", "tabs", "tabs")
    elif name in ("h_success", "h_failure", "h_denied"):
        t.launch(name[2:])
    elif name != "h_ready":
        token = t.mutate("claim")
        if name == "h_paused_intent":
            t.state("paused", pause="owner/hold", block=None)
            t.s["stop"] = ["labels"]
        elif name != "h_intent":
            t.mutate("started", token=token, job="job", proof="start")
            if name == "h_wait_started":
                t.state("waiting", block=None, wait=dict(WAIT, job="job", deadline=stamp(3600)))
    t.sync()
    t.save()


def h_cell(name, expected):
    def run(t):
        h_setup(t, name)
        a = t.s["thread"]
        kept = deepcopy((t.s, t.l))
        got = []
        for field in ("lease", "capacity"):
            t.hold(1, field)
            got.append(t.code())
            t.s, t.l = deepcopy(kept)
            t.lane = t.s["lanes"][0]
            t.save()
        t.thread_b()
        got.append(t.code())
        t.state("blocked", block=dict(kind="lease", proof="made/up"))
        got.append(t.code())
        t.state("ready", block=None)
        got.append(t.rc("claim"))
        t.use(a)
        got.append(t.code())
        t.assertEqual(tuple(got), expected)
    return name, run


def two_ready_share_lease(t):
    t.readyify(1)
    t.assertEqual(t.code(), 1)
    t.s["lanes"][1]["lease"] = "labels"
    t.assertEqual(t.code(), 2)


def ready_vs_same_thread_live(t):
    t.hold(1, "lease")
    t.sync()
    t.save()
    t.mutate("claim")
    t.readyify(1)
    t.assertEqual(t.code(), 2)


def foreign_live_share_lease(t):
    t.other()
    t.mutate("claim")
    path = next(t.r.glob("*.json"))
    rec = json.loads(path.read_bytes())
    rec["action"]["target"] = "b-other"
    rec["token"] = "e" * 64
    second = t.r / (sha(json.dumps(rec["action"], sort_keys=True, separators=(",", ":")).encode()) + ".json")
    write(second, rec)
    t.reset("ready")
    t.target("a-own")
    t.lane.update(lease="free", capacity="free")
    t.assertEqual(t.code(), 2)
    rec.update(lease="other", capacity="other")
    write(second, rec)
    t.assertEqual(t.code(), 1)


def unknown_dispatch(t):
    t.mutate("claim")
    t.lane["dispatch"]["result"] = "unknown"
    t.assertEqual(t.code(), 2)
    t.hold(1, "lease")
    t.assertEqual(t.code(), 2)


def prior_r2_foreign_holder(t):
    for kind in ("lease", "capacity"):
        t.fresh()
        token = t.mutate("claim")
        a = t.s["thread"]
        t.thread_b()
        b = t.s["thread"]
        t.hold(0, kind, "other/thread")
        got = [t.code()]
        t.use(a)
        t.mutate("started", token=token, job="job", proof="start")
        t.use(b)
        got.append(t.code())
        t.use(a)
        t.mutate("finish", token=token, job="job", proof="done", result="success")
        t.use(b)
        got.append(t.code())
        t.assertEqual(got, [0, 0, 2], kind)


def wait_null_ready_sibling(t):
    for field in ("lease", "capacity"):
        t.fresh()
        wait_null(t)
        t.readyify(1)
        t.s["lanes"][1][field] = "labels"
        t.assertEqual(t.code(), 2)
        t.lane = t.s["lanes"][1]
        t.mutate("claim", 2, lane="notes")
        t.assertFalse(list(t.r.iterdir()))


def review_action(t, brief):
    t.lane["action"].update(action="review", review=dict(base="b" * 40, brief=brief))
    t.s["sources"][0]["key"]["action"] = t.s["decisions"][0]["key"]["action"] = "review"
    sign(t.s["decisions"][0], t.s["cycle"])


def wait_null_foreign_review(t):
    review_action(t, "a" * 64)
    wait_null(t)
    a = t.s["thread"]
    t.assertEqual(t.code(), 0)
    t.thread_b(None)
    review_action(t, "b" * 64)
    t.lane.update(lease="b-lease", capacity="b-cap")
    t.assertEqual(t.rc("claim"), 0)
    t.use(a)
    t.assertEqual(t.code(), 0)


def wait_null_foreign_same_action(t):
    wait_null(t)
    a = t.s["thread"]
    t.assertEqual(t.code(), 0)
    t.thread_b(None)
    t.lane.update(lease="b-lease", capacity="b-cap")
    t.assertEqual(t.rc("claim"), 0)
    t.use(a)
    t.assertEqual(t.code(), 0)


def wait_null_foreign_lease_recovery(t):
    wait_null(t)
    a = t.s["thread"]
    got = [t.code()]
    t.thread_b()
    b = t.s["thread"]
    token = t.mutate("claim")
    t.use(a)
    got.append(t.code())
    t.state("blocked", wait=None, block=dict(kind="lease", proof="b/claim"))
    got.append(t.code())
    t.use(b)
    t.mutate("started", token=token, job="job", proof="start")
    t.mutate("finish", token=token, job="job", proof="done", result="success")
    t.use(a)
    got.append(t.code())
    t.state("waiting", block=None, wait=dict(WAIT, deadline=stamp(3600)))
    got.append(t.code())
    t.assertEqual(got, [0, 2, 0, 2, 0])


def post_cell(kind, result):
    def run(t):
        t.hold(1, kind, "x")
        t.sync()
        t.save()
        token = t.mutate("claim")
        if result == "no-start":
            t.mutate("recover", token=token, proof="none", result="no-start", dead="exit")
            t.check(1, save=False)
            return
        t.mutate("started", token=token, job="job", proof="start")
        t.mutate("finish", token=token, job="job", proof="done", result=result)
        stale = kind != "dependency" or result == "success"
        t.check(int(stale), save=False)
        t.stop(stale)
    return f"post_{kind}_{'recover_nostart' if result == 'no-start' else result}", run


def contested_same_thread(t):
    t.hold(1, "lease")
    t.sync()
    t.save()
    token = t.mutate("claim")
    t.readyify(1)
    t.sync()
    t.save()
    return token


def claim_contested_same_thread(t):
    contested_same_thread(t)
    before = t.registry_bytes(t.r)
    t.lane = t.s["lanes"][1]
    t.mutate("claim", 1, lane="notes")
    t.assertEqual(t.registry_bytes(t.r), before)


def started_with_contested_sibling(t):
    token = contested_same_thread(t)
    before = t.registry_bytes(t.r)
    t.mutate("started", 2, token=token, job="job", proof="start")
    t.assertEqual(t.registry_bytes(t.r), before)


def finish_with_foreign_contested_sibling(t):
    t.readyify(1)
    t.sync()
    t.save()
    token = t.mutate("claim")
    t.mutate("started", token=token, job="job", proof="start")
    a = t.s["thread"]
    lease = t.s["lanes"][1]["lease"]
    t.thread_b()
    t.lane.update(lease=lease, capacity="b-cap")
    t.assertEqual(t.rc("claim"), 0)
    t.use(a)
    t.check(2)
    before = t.registry_bytes(t.r, t.w)
    t.mutate("finish", 2, token=token, job="job", proof="done", result="success")
    t.assertEqual(t.registry_bytes(t.r, t.w), before)
    t.hold(1, "lease", "x", lease)
    t.sync()
    t.save()
    t.mutate("finish", token=token, job="job", proof="done", result="success")


def foreign_claims_ready_sibling(t, review):
    if review:
        review_action(t, "a" * 64)
    t.readyify(1)
    t.sync()
    t.save()
    t.lane = t.s["lanes"][1]
    token = t.mutate("claim", lane="notes")
    t.lane = t.s["lanes"][1]
    t.mutate("started", lane="notes", token=token, job="job", proof="start")
    a = t.s["thread"]
    t.thread_b(None)
    if review:
        review_action(t, "b" * 64)
    t.lane.update(lease="b-lease", capacity="b-cap")
    t.assertEqual(t.rc("claim"), 0)
    t.use(a)
    t.check(2)
    before = t.registry_bytes(t.r, t.w)
    t.lane = t.s["lanes"][1]
    t.mutate("finish", 2, lane="notes", token=token, job="job", proof="done", result="success")
    t.assertEqual(t.registry_bytes(t.r, t.w), before)
    t.lane = t.s["lanes"][0]
    return token


def recovery_pause(t, refused, clears):
    t.state("paused", pause="recovery/" + refused, block=None)
    t.lane["ledger"]["next_action"] = t.l[t.lane["name"]]["next_action"] = clears
    t.s["stop"] = [t.lane["name"]]


def finish_sibling_after(t, token):
    t.check(1)
    t.lane = t.s["lanes"][1]
    t.mutate("finish", lane="notes", token=token, job="job", proof="done", result="success")
    t.check(0)


def finish_with_foreign_same_action_sibling(t):
    token = foreign_claims_ready_sibling(t, False)
    recovery_pause(t, "finish/notes", "complete when the other thread's success verifies the finish line, else ask the owner")
    finish_sibling_after(t, token)


def finish_with_foreign_review_sibling(t):
    token = foreign_claims_ready_sibling(t, True)
    t.state("complete", completion="checker-pin/synthetic-verified-finish-line", block=None)
    finish_sibling_after(t, token)


def claim_beside_invalid_retry(t):
    t.readyify(1)
    t.lane["action"]["retry_of"] = load("pins")["retry_digest"]
    t.sync()
    t.check(2)
    t.lane = t.s["lanes"][1]
    t.mutate("claim", 2, lane="notes")
    t.assertFalse(list(t.r.iterdir()))
    t.lane = t.s["lanes"][0]
    recovery_pause(t, "claim/notes", "un-pause when the registry holds the failure record that retry_of names")
    t.check(1)
    t.lane = t.s["lanes"][1]
    t.mutate("claim", lane="notes")


def claim_beside_same_target_review(t):
    for kind in (None, "lease", "capacity", "parked"):
        t.fresh()
        review_action(t, "a" * 64)
        t.readyify(1)
        n = t.s["lanes"][1]
        target, rev = t.lane["action"]["target"], "c" * 40
        n["action"].update(action="review", target=target, revision=rev, review=dict(base="b" * 40, brief="c" * 64))
        n["ledger"]["revision"] = rev
        for row in (t.s["sources"][1], t.s["decisions"][1]):
            row["key"].update(action="review", target=target, revision=rev)
        sign(t.s["decisions"][1], t.s["cycle"])
        k = t.s["lanes"][2]
        if kind == "parked":
            t.s["afk"]["state"] = "on"
            t.s["sources"][2]["disposition"] = "parked"
            t.s["decisions"].pop(2)
            k["prerequisites"] = ["notes"]
        elif kind:
            t.hold(2, kind, proof="x")
        t.sync()
        t.check(1)
        t.lane = n
        t.mutate("claim", 2, lane="notes")
        t.assertFalse(list(t.r.iterdir()))
        t.lane = t.s["lanes"][0]
        recovery_pause(t, "claim/notes", "un-pause when the review record of notes is terminal")
        if kind:
            t.check(2)
        if kind == "parked":
            t.s["sources"][2]["disposition"] = "ask"
            t.check(1, 1)
        else:
            if kind:
                k["block"] = dict(kind="owner", proof="sample/2/open")
            t.check(1)
        t.lane = t.s["lanes"][1]
        token = t.mutate("claim", lane="notes")
        t.lane = t.s["lanes"][1]
        t.mutate("started", lane="notes", token=token, job="job", proof="start")
        t.lane = t.s["lanes"][1]
        t.mutate("finish", lane="notes", token=token, job="job", proof="done", result="success")
        due = 1 if kind == "parked" else 0
        t.check(1 if due else 0, due)
        t.lane = t.s["lanes"][0]
        t.state("ready", pause=None)
        t.lane["ledger"]["next_action"] = t.l["labels"]["next_action"] = "n"
        t.s["stop"] = []
        t.check(1, due)


HOLDER_CELLS = {
    "test_cross_thread": [
        h_cell("h_ready", (1, 1, 1, 2, 0, 2)),
        h_cell("h_wait_null", (0, 0, 1, 2, 0, 2)),
        h_cell("h_wait_started", (0, 0, 2, 0, 1, 0)),
        h_cell("h_intent", (1, 1, 2, 0, 1, 1)),
        h_cell("h_started", (1, 1, 2, 0, 1, 1)),
        h_cell("h_paused_intent", (0, 0, 2, 0, 1, 0)),
        h_cell("h_paused_null", (2, 2, 1, 2, 0, 0)),
        h_cell("h_success", (1, 1, 1, 2, 0, 0)),
        h_cell("h_failure", (1, 1, 1, 2, 0, 0)),
        h_cell("h_denied", (1, 1, 1, 2, 0, 0)),
        h_cell("h_complete_null", (2, 2, 1, 2, 0, 0)),
        h_cell("h_blocked_dep", (2, 2, 1, 2, 0, 0)),
        ("two_ready_share_lease", two_ready_share_lease),
        ("ready_vs_same_thread_live", ready_vs_same_thread_live),
        ("foreign_live_share_lease", foreign_live_share_lease),
        ("unknown_dispatch", unknown_dispatch),
        ("prior_r2_foreign_holder", prior_r2_foreign_holder),
        ("wait_null_ready_sibling", wait_null_ready_sibling),
        ("wait_null_foreign_review", wait_null_foreign_review),
        ("wait_null_foreign_same_action", wait_null_foreign_same_action),
        ("wait_null_foreign_lease_recovery", wait_null_foreign_lease_recovery),
    ],
    "test_claim_transitions": [
        *(post_cell(kind, result) for kind in ("lease", "capacity", "dependency")
          for result in ("success", "failure", "denied", "no-start") if kind != "dependency" or result != "no-start"),
        ("claim_contested_same_thread", claim_contested_same_thread),
        ("started_with_contested_sibling", started_with_contested_sibling),
        ("finish_with_foreign_contested_sibling", finish_with_foreign_contested_sibling),
        ("finish_with_foreign_same_action_sibling", finish_with_foreign_same_action_sibling),
        ("finish_with_foreign_review_sibling", finish_with_foreign_review_sibling),
        ("claim_beside_invalid_retry", claim_beside_invalid_retry),
        ("claim_beside_same_target_review", claim_beside_same_target_review),
    ],
}
