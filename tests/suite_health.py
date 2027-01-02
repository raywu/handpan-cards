#!/usr/bin/env python3
"""Guards against a suite that passes because it ran nothing.

`unittest discover` and `node --test` both exit 0 when they collect zero tests,
and a decorated skip is easy to miss in a log. CI asserts a floor on the number
of tests actually executed, and that nothing was skipped - except the e2e suite,
which legitimately skips when no browser is present.

FLOORS carries ONE ROW PER TEST FILE. A lane that adds tests raises only its own
row; nobody inserts or reorders lines. Rows pre-seeded at 0 name files that do
not exist yet - a 0 row for a missing file is not an error, it is a placeholder
so the later lane edits a number instead of the table's shape.

The per-file rows must still cover the aggregate floors this file has always
enforced (python 40, node unit 12, node unit+e2e 17). Those aggregates are
MINIMUMS, checked below with >=, so a lane raising its own row is fine and only
a table that no longer reaches an aggregate is an error. "Never lower someone
else's row" is a reviewer rule (tests/CONTRACT.md), not something arithmetic can
see.
"""
import glob
import io
import json
import os
import re
import signal
import subprocess
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from tests import paths  # noqa: E402

# path -> minimum number of tests that must RUN in that file.
FLOORS = {
    # python
    "tests/test_deck_data.py": 28,
    "tests/test_pdf_build.py": 9,
    "tests/test_gen_deck.py": 33,
    "tests/test_print.py": 59,
    "tests/test_render_agreement.py": 60,
    "tests/test_fixture_integrity.py": 50,
    "tests/test_failure_diagnosability.py": 23,
    "tests/test_readme_currency.py": 11,
    "tests/test_sync_schema_lint.py": 14,
    "tests/test_suite_health.py": 33,
    "tests/test_font_subset.py": 7,
    "tests/test_pdf_emitter.py": 7,
    "tests/test_pdf_deck_adapter.py": 4,
    "tests/test_pdf_parity.py": 16,
    "tests/test_icons.py": 19,
    "tests/test_scale_pages.py": 159,
    "tests/test_site_files.py": 41,
    "tests/test_ci_scope.py": 36,
    "tests/test_web_fonts.py": 10,
    "tests/test_zh_scale_pages.py": 39,
    "tests/test_note_dots_publish.py": 6,
    "tests/test_romanian_hijaz_21.py": 11,
    "tests/test_short_links_schema_lint.py": 14,
    # node
    "tests/app.test.js": 851,
    "tests/gen_share_images.test.js": 29,  # static lead thumbnails and interrupted generation
    "tests/e2e.test.js": 470,
    "tests/e2e_sync.test.js": 51,
    "tests/harness.test.js": 67,
    # pre-seeded for the scale-engine lanes; each lane raises its own row only.
    "tests/core.test.js": 123,
    "tests/import.test.js": 131,
    "tests/import_gold.test.js": 8,
    "tests/voicing.test.js": 18,
    "tests/layout.test.js": 175,
    "tests/naming.test.js": 37,
    "tests/select.test.js": 55,
    "tests/share.test.js": 154,
    "tests/link_corpus.test.js": 14,
    "tests/editor_model.test.js": 53,
    "tests/editor_shell.test.js": 176,
    "tests/editor_e2e.test.js": 606,
    "tests/editor_freeze.test.js": 8,
    "tests/embed_snapshot.test.js": 9,
    "tests/embed_snapshot_player.test.js": 3,
    "tests/embed_snapshot_projection.test.js": 10,
    "tests/embed_snapshot_resolve.test.js": 8,
    "tests/embed_snapshot_serialize.test.js": 8,
    "tests/storage_corpus.test.js": 25,
    "tests/preview.test.js": 2,
    "tests/pdf.test.js": 16,
    "tests/pdfcards.test.js": 82,
    "tests/coverage_merge.test.js": 18,
    "tests/mutation_harness.test.js": 55,
    "tests/pdf_builtin.test.js": 13,
    "tests/sequence.test.js": 59,
    "tests/swipe.test.js": 21,
    "tests/sync.test.js": 211,
    "tests/e2e_note_dots_waitlist.test.js": 18,
    "tests/e2e_note_dots_composed.test.js": 1,
    "tests/note-dots-waitlist.test.js": 30,
    "tests/sync_opaque_probe.test.js": 7,
    "tests/sync_v6_v7.test.js": 9,
    "tests/scale.test.js": 15,
    "tests/persist.test.js": 11,
    "tests/pgenv.test.js": 3,
    "tests/short_links_worker.test.js": 25,
    "tests/short_links_contract.test.js": 76,
    "tests/short_links_device_model.test.js": 62,
    "tests/short_links_app.test.js": 57,
    "tests/e2e_short_links.test.js": 5,
}

# The e2e suites are the only ones allowed to vanish: they skip themselves
# when no browser is present, which is a supported configuration. (The 3
# settle() self-tests in harness.test.js do not need a browser, but the file
# still carries the same skip-if-no-browser guard as e2e.test.js, so it must
# be listed here too.)
E2E_FILES = {
    "tests/e2e.test.js", "tests/harness.test.js", "tests/editor_e2e.test.js",
    "tests/editor_freeze.test.js", "tests/e2e_sync.test.js",
    "tests/e2e_note_dots_waitlist.test.js", "tests/e2e_note_dots_composed.test.js",
    "tests/e2e_short_links.test.js",
}

# Aggregate floors, unchanged since the constants this table replaced.
LEGACY_PYTHON = 40
LEGACY_NODE_UNIT = 12
LEGACY_NODE_FULL = 17

PY_FILES = [p for p in FLOORS if p.endswith(".py")]
JS_FILES = [p for p in FLOORS if p.endswith(".js")]


def validate_floors(floors):
    """Raise if the per-file rows no longer reach the aggregate floors.

    The aggregates are MINIMUMS: raising a row is always fine, and the table only
    breaks when the rows stop covering an aggregate.
    """
    py = [p for p in floors if p.endswith(".py")]
    js = [p for p in floors if p.endswith(".js")]
    for name, got, want in (
        ("python", sum(floors[p] for p in py), LEGACY_PYTHON),
        ("node unit", sum(floors[p] for p in js if p not in E2E_FILES), LEGACY_NODE_UNIT),
        ("node total", sum(floors[p] for p in js), LEGACY_NODE_FULL),
    ):
        if got < want:
            raise AssertionError(
                f"{name} per-file floors sum to {got}, "
                f"below the aggregate floor {want}")


validate_floors(FLOORS)
# A lane raising a pre-seeded 0 row must not break this file at import time.
validate_floors({**FLOORS, "tests/core.test.js": 8})


def module_of(path):
    return path[:-3].replace("/", ".")


def exists(path):
    return os.path.exists(os.path.join(paths.ROOT, path))


class PerFileResult(unittest.TextTestRunner.resultclass):
    """Tallies executed tests by the file the TestCase was defined in."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.by_module = {}

    def startTest(self, test):
        mod = type(test).__module__
        self.by_module[mod] = self.by_module.get(mod, 0) + 1
        super().startTest(test)


def check_python():
    loader = unittest.TestLoader()
    suite = loader.discover(start_dir="tests", top_level_dir=paths.ROOT)
    if loader.errors:
        for e in loader.errors:
            print(e)
        return ["python: test discovery raised errors"]
    # Captured, not discarded: a red python suite used to report a bare verdict
    # with its tracebacks streamed to /dev/null, which is the same defect the
    # node path carried and the same reason main was unexplainably red.
    captured = io.StringIO()
    runner = unittest.TextTestRunner(verbosity=0, stream=captured,
                                     resultclass=PerFileResult)
    result = runner.run(suite)
    problems = []
    print(f"python: ran {result.testsRun}, skipped {len(result.skipped)}, "
          f"failures {len(result.failures)}, errors {len(result.errors)}")

    for path in sorted(PY_FILES):
        floor = FLOORS[path]
        ran = result.by_module.get(module_of(path), 0)
        if not exists(path):
            if floor:
                problems.append(f"{path}: floor is {floor} but the file does not exist")
            continue
        print(f"  {path}: ran {ran}, floor {floor}")
        if ran < floor:
            problems.append(f"{path}: only {ran} tests ran, floor is {floor}")

    counted = sum(result.by_module.get(module_of(p), 0) for p in PY_FILES)
    extra = result.testsRun - counted
    if extra:
        print(f"  (+{extra} python test(s) in files with no floor row)")
    if result.testsRun < LEGACY_PYTHON:
        problems.append(f"python: only {result.testsRun} tests ran in total, "
                        f"aggregate floor is {LEGACY_PYTHON}")
    if result.skipped:
        problems.append("python: skipped tests are not allowed: "
                        + ", ".join(str(s[0]) for s in result.skipped))
    if result.unexpectedSuccesses:
        problems.append("python: suite is not green "
                        f"({len(result.unexpectedSuccesses)} unexpected success(es))")
    if result.failures or result.errors:
        print(f"--- python: {len(result.failures)} failing, {len(result.errors)} "
              f"erroring test(s), the suite's own output follows ---")
        print(excerpt(captured.getvalue()))
        print("--- end of python output ---")
        problems.append("python: suite is not green")
    return problems


# `node --test` runs with no per-test deadline here, so a suite that wedges -
# a browser that never reports ready, a server socket that never binds - used to
# hang this script forever and burn a whole CI job with no log. Every node suite
# therefore runs under a wall clock. The slowest suite is the e2e one, which
# ran the whole file in about 140s on CI before the footer-lip tests (2026-10-20)
# and overran 180s with them, so the budget became 300s; the sheet-polish lip
# clearance tests (2026-10-21) took the file past 300s on CI, so it became 420s;
# the combined sheet-polish release (every test bounded by its own 90s-or-less
# timeout, so no hang) overran 420s on CI, so it became 900s; the file then ran
# 849-897s on CI (2026-11-10), so it is 1500s. Every node file now prints its wall clock (timed_run) so the next
# sizing is measured. tests/mutation_check.sh
# keeps its own 180s SUITE_TIMEOUT: it runs a filtered subset per mutant, never
# the whole file. NODE_SUITE_TIMEOUT overrides this one.
NODE_TIMEOUT = int(os.environ.get("NODE_SUITE_TIMEOUT", "1500"))


# How much of a failing suite's own output to reprint. A return code with no
# text is unexplainable from a CI log (three main-is-red incidents in one day
# proved it), and an unbounded dump of 219 mutant runs is worse than silence.
# The TimeoutExpired path above already settled on a 2000-char bound; the
# failure path needs BOTH ends - the first failure says what broke, the trailing
# TAP summary says how much - so a long stream keeps 2000 characters of each and
# elides the middle.
EXCERPT_HEAD = 2000
EXCERPT_TAIL = 2000


def excerpt(out):
    """A bounded, both-ends view of a suite's output."""
    if len(out) <= EXCERPT_HEAD + EXCERPT_TAIL:
        return out
    elided = len(out) - EXCERPT_HEAD - EXCERPT_TAIL
    return (out[:EXCERPT_HEAD]
            + f"\n... [{elided} characters elided] ...\n"
            + out[-EXCERPT_TAIL:])


# excerpt() elides the middle of a long stream, and the middle is where a lone
# failure's name can sit (H4: ff0ea50 attempt 1, `ran 256, failed 1`, name
# unrecoverable). The failing tests are therefore listed on their own, with
# their own caps: at most FAILING_MAX_ENTRIES tests, each at most
# FAILING_ENTRY_CHARS characters (the name, then the first diagnostic line).
# The count of those left off is recorded, so a truncated list says so.
FAILING_MAX_ENTRIES = 20
FAILING_ENTRY_CHARS = 300

_TAP_NOT_OK = re.compile(r"^\s*not ok \d+ - (.*)$")
_TAP_ANY_RESULT = re.compile(r"^\s*(?:not )?ok \d+\b|^\s*# Subtest:")
_TAP_DIRECTIVE = re.compile(r"\s+# (?:SKIP|TODO)\b.*$", re.I)


def _entry(name, detail):
    text = name if not detail else f"{name} -- {detail}"
    if len(text) > FAILING_ENTRY_CHARS:
        text = text[:FAILING_ENTRY_CHARS - 3] + "..."
    return text


def failing_tests(tap):
    """-> (entries, omitted): every `not ok` test in a TAP stream as
    "name -- first diagnostic line", bounded by FAILING_MAX_ENTRIES and
    FAILING_ENTRY_CHARS. A suite-level `not ok` that only reports that a
    subtest failed is skipped: the failing subtest is already listed."""
    lines = tap.splitlines()
    found = []
    for i, line in enumerate(lines):
        m = _TAP_NOT_OK.match(line)
        if not m or _TAP_DIRECTIVE.search(m.group(1)):
            continue
        name = m.group(1).strip()
        detail = ""
        subtests_only = False
        for j in range(i + 1, len(lines)):
            nxt = lines[j]
            if _TAP_ANY_RESULT.match(nxt):
                break
            if "failureType: 'subtestsFailed'" in nxt:
                subtests_only = True
            em = re.match(r"^\s*(?:error|message):\s*(.*)$", nxt)
            if em and not detail:
                detail = em.group(1).strip()
                if detail in ("|", "|-", "|+", ">", ">-"):
                    detail = next((l.strip() for l in lines[j + 1:j + 6]
                                   if l.strip()), "")
        if not subtests_only:
            found.append(_entry(name, detail))
    return found[:FAILING_MAX_ENTRIES], max(0, len(found) - FAILING_MAX_ENTRIES)


def print_failing(entries, omitted, indent="  "):
    for e in entries:
        print(f"{indent}FAILED: {e}")
    if omitted:
        print(f"{indent}... and {omitted} more failing test(s) not listed")


# A timed-out suite is SIGTERMed first, and only then SIGKILLed. The suite's own
# process group is not the whole tree: the spawn in `launchOnce` (tests/helpers/cdp.js) spawns Chrome
# `detached: true`, i.e. setsid(2), so the browser leads its OWN group and a
# killpg of node's group never reaches it. What does reach it is cdp.js's
# SIGTERM/SIGINT/SIGHUP reaper (tests/helpers/cdp.js:79-100), which kills the
# browser group and removes its profile dir. SIGKILL is uncatchable, so killing
# outright defeats that reaper and leaves an orphan Chrome plus an hpfc-prof
# directory behind for every timeout - the starvation queue row 69 is about.
# Grace is the reaper's whole budget: it only signals and rmdirs.
GROUP_TERM_GRACE = 10

# Draining after the kill is bounded too. The pipes were inherited by the whole
# tree, so anything that escaped the group still holds the write end and an
# unbounded communicate() blocks until THAT process exits - the hang this path
# exists to prevent, reappearing one level down. Output from a suite that had
# to be killed is a nicety; returning is not.
DRAIN_TIMEOUT = 5


def _kill_group(proc, sig):
    """Signal the suite's process group, tolerating a tree that already died.

    The group id is proc.pid itself - start_new_session=True makes node a
    session leader, so its pgid IS its pid. Asking os.getpgid() instead would
    lose the group in the exact case that needs it: once node has exited, it is
    a zombie whose getpgid(2) raises ESRCH on macOS while its group lives on.
    The pid cannot have been recycled underneath us either, because nothing has
    reaped it yet - the timeout path never waited.
    """
    try:
        os.killpg(proc.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


def _text(buf):
    """TimeoutExpired carries its partial output as BYTES even in text mode."""
    if buf is None:
        return ""
    return buf if isinstance(buf, str) else buf.decode("utf-8", "replace")


def _drain(proc, timeout):
    """-> (stdout, stderr, drained) within `timeout`.

    `drained` is False when the deadline passed with the pipes still open, which
    is the only direct evidence that something in the tree is still running:
    proc.poll() speaks for the DIRECT child alone, and node can be reaped while
    a worker of its own outlives it holding the write end.

    Whatever the suite wrote before the deadline comes off the exception rather
    than being thrown away - a killed suite's output is the only explanation a
    CI log gets, and this is the one path where a later read cannot recover it.
    """
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        return stdout, stderr, True
    except subprocess.TimeoutExpired as exc:
        return _text(exc.stdout), _text(exc.stderr), False


def _reap(proc):
    """Wait on the Popen and close its pipes, on every exit path.

    communicate() already does both when it returns normally, but a timed-out
    read - or one cut short by a signal reaching US (see the BaseException
    clause in run_node_file) - can leave the Popen a zombie: unwaited, with its
    pipe file objects still open. That is exactly what Popen.__del__ warns
    about ("subprocess NNNN is still running"), and it does so on every such
    run, not only a killed one - row 108.
    """
    try:
        proc.wait(timeout=0)
    except Exception:
        pass
    for stream in (proc.stdout, proc.stderr):
        try:
            if stream is not None:
                stream.close()
        except Exception:
            pass


NO_NODE = "node: no `node` binary found on PATH"


def timed_run(path):
    """run_node_file(path), printing its wall clock so a budget is sized from
    a measurement."""
    start = time.monotonic()
    result = run_node_file(path)
    print(f"  {path}: wall {time.monotonic() - start:.1f}s")
    return result


def run_node_file(path, *, name_pattern=None):
    """-> (total, failed, skipped, cancelled, returncode, output) for one node
    test file.

    A suite that overruns NODE_TIMEOUT returns totals of None with the timeout
    named in the output, so the caller reports a problem instead of raising.

    cancelled and returncode exist because `failed > 0` is not the only way
    node --test reports red (finding 11 bounce, F2, 2026-10-01): on node 22, a
    test that overruns its own `{ timeout }` option, or a describe-scoped
    before()/after() hook that throws, reports `# fail 0 # cancelled N` and
    still exits non-zero. A caller that only checked `failed` would call that
    green.
    """
    command = ["node", "--test", "--test-reporter=tap"]
    if name_pattern is not None:
        command.extend(["--test-name-pattern", name_pattern])
    command.append(path)
    try:
        proc = subprocess.Popen(command,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, cwd=paths.ROOT, start_new_session=True)
    except FileNotFoundError:
        # probe_browser already reports this politely, but check_node runs the
        # UNIT files regardless of have_browser, so without this guard a
        # node-less machine kills the gate with a traceback instead of a
        # problem naming the cause.
        return None, None, None, None, None, NO_NODE

    try:
        try:
            stdout, stderr = proc.communicate(timeout=NODE_TIMEOUT)
        except subprocess.TimeoutExpired:
            _kill_group(proc, signal.SIGTERM)
            stdout, stderr, drained = _drain(proc, GROUP_TERM_GRACE)
            if not drained:
                # Escalate on the DRAIN, not on proc.poll(): the pipes still being
                # open is what says a group member outlived the grace, and poll()
                # would report the tree down the moment node itself was reaped.
                _kill_group(proc, signal.SIGKILL)
                stdout, stderr, _ = _drain(proc, DRAIN_TIMEOUT)
            # Both ends, via the shared excerpt() - not a tail-only slice: a
            # long stderr must not evict the short TAP summary that says what
            # ran (row 109).
            return None, None, 0, 0, None, (
                f"{path}: TIMED OUT after {NODE_TIMEOUT}s - the suite hung and was killed.\n"
                f"{excerpt(stdout + stderr)}")
    except BaseException:
        # start_new_session=True above puts node in its own session so the
        # TimeoutExpired path can killpg it reliably - but that also removes
        # node from a local terminal's foreground process group, so a Ctrl-C
        # during THIS communicate() (KeyboardInterrupt, here as anywhere else)
        # never reaches node: cdp.js's SIGINT reaper
        # (tests/helpers/cdp.js:79-100) never runs, and a headless Chrome plus
        # its hpfc-prof-* profile dir are orphaned (row 107, and row 98's local
        # variant of the same leak). Deliver the signal ourselves before it
        # propagates.
        _kill_group(proc, signal.SIGTERM)
        _drain(proc, GROUP_TERM_GRACE)
        raise
    finally:
        _reap(proc)
    out = stdout + stderr
    for line in out.splitlines():
        if "SV_PG_TAPS" in line:
            print(line.lstrip("# ").strip(), flush=True)

    def field(name):
        m = re.search(rf"^# {name} (\d+)$", out, re.M)
        return int(m.group(1)) if m else None

    return (field("tests"), field("fail"), field("skipped") or 0,
            field("cancelled") or 0, proc.returncode, out)


# Every other subprocess in this file is bounded (NODE_TIMEOUT, the drains).
# This probe used to be the exception: a wedged findBrowser() hung the whole
# script forever with no log (row 110).
PROBE_TIMEOUT = 10


def probe_browser():
    """-> (have_browser, problem). problem is None unless the probe itself hung,
    exited abnormally, or `node` could not be found at all - none of which mean
    "no browser installed", so none of them may be folded into have_browser=False
    without a problem alongside it (a caller that trusts have_browser alone to
    pick the aggregate floor would otherwise exit green over an e2e suite that
    never ran).
    """
    try:
        proc = subprocess.Popen(
            ["node", "-e", "process.stdout.write(String(require('./tests/helpers/cdp.js').findBrowser()))"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            cwd=paths.ROOT, start_new_session=True)
    except FileNotFoundError:
        return False, "node: browser probe could not run - no `node` binary found"

    try:
        try:
            stdout, stderr = proc.communicate(timeout=PROBE_TIMEOUT)
        except subprocess.TimeoutExpired:
            _kill_group(proc, signal.SIGTERM)
            stdout, stderr, drained = _drain(proc, GROUP_TERM_GRACE)
            if not drained:
                _kill_group(proc, signal.SIGKILL)
                stdout, stderr, _ = _drain(proc, DRAIN_TIMEOUT)
            return False, (f"node: browser probe timed out after {PROBE_TIMEOUT}s "
                           f"- findBrowser() hung")
    finally:
        _reap(proc)

    if proc.returncode != 0:
        return False, (f"node: browser probe exited {proc.returncode}: "
                       f"{excerpt(stdout + stderr)}")
    return stdout.strip() not in ("", "null"), None


def check_node():
    have_browser, probe_problem = probe_browser()
    print(f"node: browser {'yes' if have_browser else 'no'}")

    problems = [probe_problem] if probe_problem else []
    total_counted = 0
    # Glob, so a new tests/*.test.js file cannot slip in with no floor at all.
    found = sorted(
        os.path.relpath(f, paths.ROOT).replace(os.sep, "/")
        for f in glob.glob(os.path.join(paths.ROOT, "tests", "*.test.js")))
    for path in found:
        if path not in FLOORS:
            problems.append(f"{path}: no FLOORS row in tests/suite_health.py "
                            f"- add one (0 is a fine starting value)")
    for path in sorted(set(JS_FILES) | set(found)):
        floor = FLOORS.get(path, 0)
        if not exists(path):
            if floor:
                problems.append(f"{path}: floor is {floor} but the file does not exist")
            continue
        if path in E2E_FILES and not have_browser:
            print(f"  {path}: not run, no browser installed")
            continue
        total, failed, skipped, cancelled, returncode, out = timed_run(path)
        if total is None:
            if "TIMED OUT" in out:
                print(f"  {path}: TIMED OUT after {NODE_TIMEOUT}s")
                print(f"--- {path}: timed out, its own output follows ---")
                print(out)
                print(f"--- end of {path} output ---")
                problems.append(f"{path}: timed out after {NODE_TIMEOUT}s "
                                f"- the suite hung (raise NODE_SUITE_TIMEOUT only "
                                f"if it is genuinely this slow)")
            elif out == NO_NODE:
                problems.append(f"{path}: {NO_NODE}")
            else:
                problems.append(f"{path}: could not parse TAP summary")
            continue
        total_counted += total
        print(f"  {path}: ran {total}, failed {failed}, skipped {skipped}, floor {floor}")
        if total < floor:
            problems.append(f"{path}: only {total} tests ran, floor is {floor}")
        # failed > 0 is not the only red: node 22 reports a per-test timeout or
        # a throwing before()/after() hook as `fail 0, cancelled > 0` with a
        # non-zero exit code (F2, 2026-10-01).
        if failed or cancelled or returncode:
            print(f"--- {path}: failed={failed} cancelled={cancelled} "
                  f"exit={returncode}, its own output follows ---")
            print_failing(*failing_tests(out))
            print(excerpt(out))
            print(f"--- end of {path} output ---")
            problems.append(f"{path}: suite is not green")
        if skipped:
            # node emits "ok N - <test name> # SKIP" - the name comes BEFORE the
            # marker, so the reason has to be matched ahead of "# SKIP".
            browser_skips = len(re.findall(r"^ok .*(?:browser|chrom).*# SKIP", out, re.M | re.I))
            if have_browser or browser_skips < skipped:
                problems.append(f"{path}: {skipped} skipped test(s), "
                                f"{browser_skips} explained by a missing browser")
            else:
                print(f"  note: {skipped} skipped because no browser is installed")

    aggregate = LEGACY_NODE_FULL if have_browser else LEGACY_NODE_UNIT
    print(f"node: ran {total_counted} in total, aggregate floor {aggregate}")
    if total_counted < aggregate:
        problems.append(f"node: only {total_counted} tests ran in total, "
                        f"aggregate floor is {aggregate}")
    return problems


# --- Finding 11 (2026-09-30 quality refactor) -------------------------------
#
# suite-health used to RE-RUN every python and node suite that python-tests and
# js-tests had just run, on its own job, in parallel - three CI jobs executing
# the same tests for one aggregate verdict.
#
# The fix keeps check_python()/check_node() as the local gate, with every
# verdict they gave (every test above drives them directly, several by
# monkeypatching their module globals; CheckNodeFloorTest pins the per-file floor)
# and adds a second path alongside them: the python-tests and js-tests CI jobs
# now call emit_python()/emit_js() to RUN the suites once and serialize RESULTS
# - not just counts, but per-file pass/fail/skip tallies and a failing suite's
# own output - to a JSON artifact. The suite-health job then calls verify(),
# which applies every check check_python()/check_node() used to apply (a floor
# miss, a skip, a malformed run, an unregistered JS file) to that JSON, with no
# suite execution of its own. A missing or malformed artifact is itself a
# failure - there is no silent fallback to running suites, because a fallback
# is exactly the re-run this finding removes.
#
# collect_python()/collect_js() intentionally duplicate check_python()/
# check_node()'s execution logic rather than refactoring them to share it: the
# existing tests above patch check_node()'s free variables (run_node_file,
# probe_browser, FLOORS, JS_FILES, glob.glob) directly, so reshaping check_node
# to call collect_js() under the hood would require every one of those patches
# to keep working through an extra layer of indirection for no behavioural
# gain - check_python()/check_node() stay as the "run everything, right here"
# path a developer invokes directly with no CI plumbing at all.


def _last_line(traceback_text):
    """The assertion message is the traceback's last non-blank line."""
    lines = [l.strip() for l in traceback_text.splitlines() if l.strip()]
    return lines[-1] if lines else ""


def collect_python():
    """Run every python suite once; return raw per-file data, no FLOORS applied."""
    loader = unittest.TestLoader()
    suite = loader.discover(start_dir="tests", top_level_dir=paths.ROOT)
    if loader.errors:
        return {"discovery_errors": [str(e) for e in loader.errors]}
    captured = io.StringIO()
    runner = unittest.TextTestRunner(verbosity=0, stream=captured,
                                     resultclass=PerFileResult)
    result = runner.run(suite)
    bad = [(t, tb) for t, tb in result.failures + result.errors]
    listed = [_entry(str(t), _last_line(tb)) for t, tb in bad]
    return {
        "failing_tests": listed[:FAILING_MAX_ENTRIES],
        "failing_tests_omitted": max(0, len(listed) - FAILING_MAX_ENTRIES),
        "total_run": result.testsRun,
        "by_module": result.by_module,
        "skipped": [str(s[0]) for s in result.skipped],
        "failures": len(result.failures),
        "errors": len(result.errors),
        "unexpected_successes": len(result.unexpectedSuccesses),
        "output_excerpt": excerpt(captured.getvalue())
        if (result.failures or result.errors) else "",
    }


def emit_python(outfile):
    """Run the python suites and write collect_python()'s data to `outfile`.

    Exit code reflects whether the suite ITSELF is green (failures, errors,
    unexpected successes - what unittest's own wasSuccessful() counts) -
    floor/skip verdicts are verify()'s job, not this job's.
    """
    data = collect_python()
    os.makedirs(os.path.dirname(os.path.abspath(outfile)) or ".", exist_ok=True)
    with open(outfile, "w") as f:
        json.dump(data, f, indent=2)
    if "discovery_errors" in data:
        print("python: test discovery raised errors")
        for e in data["discovery_errors"]:
            print(e)
        return 1
    print(f"python: ran {data['total_run']}, skipped {len(data['skipped'])}, "
          f"failures {data['failures']}, errors {data['errors']}, "
          f"unexpected successes {data['unexpected_successes']}")
    print_failing(data.get("failing_tests", []),
                  data.get("failing_tests_omitted", 0))
    if data["output_excerpt"]:
        print(data["output_excerpt"])
    return 1 if (data["failures"] or data["errors"]
                 or data["unexpected_successes"]) else 0


EDITOR_E2E = "tests/editor_e2e.test.js"
EDITOR_REQUIRED = {
    "EDITOR-EXIT-CLEAN", "EDITOR-EXIT-INVALID", "EDITOR-EXIT-KEEP", "EDITOR-EXIT-SAVE",
    "EDITOR-RC-STANDARD-GROW",
    "EDITOR-RC-TYPED-GUIDED",
    "EDITOR-RC-LANDSCAPE",
    "EDITOR-RC-GUIDED-STABLE",
    "EDITOR-RC-CYCLOPS-SNAP",
    "EDITOR-RC-CYCLOPS-TOUCH",
    "EDITOR-RC-GUIDED-SAVE",
    "EDITOR-RC-NEOTONE-SAVE",
    "EDITOR-RC-DUPLICATE",
    "EDITOR-RC-DUPLICATE-REDUCED",
    "EDITOR-RC-REFUSED-GUIDES",
    "EDITOR-RC-DRAWER",
    "EDITOR-RC-FORM",
}

_EDITOR_TAP = re.compile(r"^\s*(ok|not ok) \d+ - (EDITOR-[A-Z0-9-]+): (.+)$", re.M)


def editor_cases(tap):
    """Extract tagged leaf results from the existing editor TAP stream."""
    cases = []
    for match in _EDITOR_TAP.finditer(tap):
        outcome, case_id, title = match.groups()
        directive = _TAP_DIRECTIVE.search(title)
        status = "pass" if outcome == "ok" else "fail"
        if directive:
            status = directive.group().strip().split()[1].lower()
            title = title[:directive.start()]
        else:
            diagnostic = re.match(r"\n[ \t]+---\n(.*?)^[ \t]+\.\.\.$",
                                  tap[match.end():], re.M | re.S)
            if diagnostic and re.search(r"^\s+failureType: ['\"]cancel",
                                        diagnostic[1], re.M):
                status = "cancelled"
        cases.append({"id": case_id, "name": title, "status": status})
    return cases


def editor_case_problems(cases, required=None):
    required = EDITOR_REQUIRED if required is None else required
    return [
        case_id for case_id in sorted(required)
        if [case["status"] for case in cases if case["id"] == case_id] != ["pass"]
    ]


def discover_js():
    return sorted(
        os.path.relpath(f, paths.ROOT).replace(os.sep, "/")
        for f in glob.glob(os.path.join(paths.ROOT, "tests", "*.test.js")))


def js_partition(found, shard):
    # Keep the longest browser and shell files apart. Distribute smaller files
    # deterministically, including files added after the schedule was measured.
    large = {
        "tests/editor_shell.test.js": 1,
        "tests/e2e.test.js": 1,
        "tests/editor_e2e.test.js": 2,
        "tests/app.test.js": 2,
        "tests/e2e_sync.test.js": 2,
    }
    smaller = (path for path in found if path not in large)
    assignment = large | {path: 1 + index % 2 for index, path in enumerate(smaller)}
    return [path for path in found if assignment[path] == shard]


def collect_js(shard=None):
    """Run each selected JS file once, using the unchanged per-file runner."""
    have_browser, probe_problem = probe_browser()
    found = discover_js()
    if shard is not None:
        found = js_partition(found, shard)
    files = {}
    any_red = False
    for path in found:
        if path in E2E_FILES and not have_browser:
            files[path] = {"skipped_no_browser": True}
            any_red |= path == EDITOR_E2E
            continue
        started = time.monotonic()
        total, failed, skipped, cancelled, returncode, out = timed_run(path)
        elapsed = round(time.monotonic() - started, 2)
        if total is None:
            files[path] = {"total": None, "error": out}
            any_red = True
            continue
        entry = {"total": total, "failed": failed, "skipped": skipped,
                 "elapsed_seconds": elapsed, "browser_skips": 0, "cancelled": cancelled, "returncode": returncode}
        if path == EDITOR_E2E:
            entry["editor_cases"] = editor_cases(out)
            entry["editor_required_without_pass"] = editor_case_problems(entry["editor_cases"])
            any_red |= bool(entry["editor_required_without_pass"])
        if skipped:
            entry["browser_skips"] = len(
                re.findall(r"^ok .*(?:browser|chrom).*# SKIP", out, re.M | re.I))
        # failed > 0 is not the only red: node 22 reports a per-test timeout or
        # a throwing before()/after() hook as `fail 0, cancelled > 0` with a
        # non-zero exit code (F2, 2026-10-01) - record both so verify_js, which
        # reads this artifact instead of re-running node, can see it too.
        if failed or cancelled or returncode:
            entry["output_excerpt"] = excerpt(out)
            entry["failing_tests"], entry["failing_tests_omitted"] = failing_tests(out)
            any_red = True
        files[path] = entry
    return {
        "have_browser": have_browser,
        "probe_problem": probe_problem,
        "found": found,
        "files": files,
    }, any_red


def emit_js(outfile, shard=None):
    """Run the node suites and write collect_js()'s data to `outfile`."""
    data, any_red = collect_js() if shard is None else collect_js(shard)
    if shard is not None:
        data["shard"] = shard
        any_red |= not data["have_browser"]
    os.makedirs(os.path.dirname(os.path.abspath(outfile)) or ".", exist_ok=True)
    with open(outfile, "w") as f:
        json.dump(data, f, indent=2)
    print(f"node: browser {'yes' if data['have_browser'] else 'no'}")
    if data["probe_problem"]:
        print(f"node: browser probe problem: {data['probe_problem']}")
        any_red = True
    for path, entry in data["files"].items():
        if entry.get("skipped_no_browser"):
            print(f"  {path}: not run, no browser installed")
            continue
        if entry.get("total") is None:
            print(f"  {path}: ERROR: {entry.get('error')}")
            continue
        print(f"  {path}: ran {entry['total']}, failed {entry['failed']}, "
              f"skipped {entry['skipped']}")
        print_failing(entry.get("failing_tests", []),
                      entry.get("failing_tests_omitted", 0), indent="    ")
        if entry.get("output_excerpt"):
            print(entry["output_excerpt"])
    return 1 if any_red else 0


def _load_artifact(path, required_keys):
    """-> (data, None) or (None, problem string). Never raises."""
    if not os.path.exists(path):
        return None, f"missing artifact: {path}"
    try:
        with open(path) as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
        return None, f"malformed artifact {path}: {e}"
    if not isinstance(data, dict):
        return None, f"malformed artifact {path}: expected a JSON object"
    missing = required_keys - set(data)
    if missing:
        return None, f"malformed artifact {path}: missing key(s) {sorted(missing)}"
    return data, None


_PY_ARTIFACT_KEYS = {"total_run", "by_module", "skipped", "failures", "errors",
                     "unexpected_successes"}
_JS_ARTIFACT_KEYS = {"have_browser", "found", "files"}


def verify_python(data):
    """Apply the same checks check_python() applied, from a recorded run."""
    if "discovery_errors" in data:
        return ["python: test discovery raised errors: "
                + "; ".join(data["discovery_errors"])]
    problems = []
    by_module = data["by_module"]
    for path in sorted(PY_FILES):
        floor = FLOORS[path]
        ran = by_module.get(module_of(path), 0)
        if not exists(path):
            if floor:
                problems.append(f"{path}: floor is {floor} but the file does not exist")
            continue
        if ran < floor:
            problems.append(f"{path}: only {ran} tests ran, floor is {floor}")
    if data["total_run"] < LEGACY_PYTHON:
        problems.append(f"python: only {data['total_run']} tests ran in total, "
                        f"aggregate floor is {LEGACY_PYTHON}")
    if data["skipped"]:
        problems.append("python: skipped tests are not allowed: "
                        + ", ".join(data["skipped"]))
    if data["failures"] or data["errors"] or data["unexpected_successes"]:
        problems.append("python: suite is not green")
    return problems


def verify_js(data):
    """Apply the same checks check_node() applied, from a recorded run."""
    problems = []
    have_browser = data["have_browser"]
    if data.get("probe_problem"):
        problems.append(data["probe_problem"])
    found = data["found"]
    files = data["files"]
    for path in found:
        if path not in FLOORS:
            problems.append(f"{path}: no FLOORS row in tests/suite_health.py "
                            f"- add one (0 is a fine starting value)")
    total_counted = 0
    for path in sorted(set(JS_FILES) | set(found)):
        floor = FLOORS.get(path, 0)
        if not exists(path):
            if floor:
                problems.append(f"{path}: floor is {floor} but the file does not exist")
            continue
        entry = files.get(path)
        if entry is None:
            if floor:
                problems.append(f"{path}: no result in artifact, floor is {floor}")
            continue
        if path == EDITOR_E2E:
            absent = editor_case_problems(entry.get("editor_cases", []))
            if absent:
                problems.append(f"{path}: required editor cases without a pass: {', '.join(absent)}")
        if entry.get("skipped_no_browser"):
            continue
        if entry.get("total") is None:
            problems.append(f"{path}: {excerpt(entry.get('error', 'no result recorded'))}")
            continue
        # C182-1: "cancelled"/"returncode" must be PRESENT, not defaulted to 0 -
        # a missing key is itself a malformed artifact (an emit_js regression),
        # and a silent 0 would read as green.
        missing = {"cancelled", "returncode"} - set(entry)
        if missing:
            problems.append(f"{path}: malformed artifact entry: missing key(s) "
                            f"{sorted(missing)}")
            continue
        total, failed, skipped = entry["total"], entry["failed"], entry["skipped"]
        cancelled = entry["cancelled"]
        returncode = entry["returncode"]
        total_counted += total
        if total < floor:
            problems.append(f"{path}: only {total} tests ran, floor is {floor}")
        # failed > 0 is not the only red: node 22 reports a per-test timeout or
        # a throwing before()/after() hook as `fail 0, cancelled > 0` with a
        # non-zero exit code (F2, 2026-10-01).
        if failed or cancelled or returncode:
            problems.append(f"{path}: suite is not green")
            for name in entry.get("failing_tests", [])[:FAILING_MAX_ENTRIES]:
                problems.append(f"{path}: FAILED: {str(name)[:FAILING_ENTRY_CHARS]}")
        if skipped:
            browser_skips = entry.get("browser_skips", 0)
            if have_browser or browser_skips < skipped:
                problems.append(f"{path}: {skipped} skipped test(s), "
                                f"{browser_skips} explained by a missing browser")
    aggregate = LEGACY_NODE_FULL if have_browser else LEGACY_NODE_UNIT
    if total_counted < aggregate:
        problems.append(f"node: only {total_counted} tests ran in total, "
                        f"aggregate floor is {aggregate}")
    return problems


def verify(py_path, js_path):
    """-> list of problems, reading both artifacts instead of running suites."""
    problems = []
    # The python artifact has two valid shapes - the usual counts, or just
    # discovery_errors (loader.discover() itself blew up) - so it is loaded
    # by hand here rather than through _load_artifact's single required-key set.
    if not os.path.exists(py_path):
        py_err = f"missing artifact: {py_path}"
        py_data = None
    else:
        try:
            with open(py_path) as f:
                py_data = json.load(f)
            py_err = None
            if not isinstance(py_data, dict):
                py_err = f"malformed artifact {py_path}: expected a JSON object"
                py_data = None
            elif "discovery_errors" not in py_data:
                missing = _PY_ARTIFACT_KEYS - set(py_data)
                if missing:
                    py_err = f"malformed artifact {py_path}: missing key(s) {sorted(missing)}"
                    py_data = None
        except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
            py_err = f"malformed artifact {py_path}: {e}"
            py_data = None
    js_data, js_err = _load_artifact(js_path, _JS_ARTIFACT_KEYS)

    if py_err:
        problems.append(py_err)
    else:
        problems += verify_python(py_data)
    if js_err:
        problems.append(js_err)
    else:
        problems += verify_js(js_data)
    return problems


def merge_js_shards(first, second):
    """Match each CI artifact against discovery on the aggregator checkout."""
    found = discover_js()
    files = {}
    for shard, data in enumerate((first, second), 1):
        if data.get("shard") != shard:
            raise ValueError(f"wrong JS shard identity: expected {shard}")
        if data.get("have_browser") is not True or data.get("probe_problem"):
            raise ValueError(f"JS shard {shard} did not have a working browser")
        expected = js_partition(found, shard)
        entries = data.get("files")
        if (data.get("found") != expected or not isinstance(entries, dict)
                or set(entries) != set(expected) or files.keys() & entries.keys()):
            raise ValueError(f"JS shard {shard} does not match its exact file inventory")
        if any(not isinstance(entry, dict) or entry.get("skipped_no_browser")
               for entry in entries.values()):
            raise ValueError(f"JS shard {shard} has missing or skipped-browser results")
        files.update(entries)
    if set(files) != set(found):
        raise ValueError("merged JS file inventory differs from checkout")
    return {"have_browser": True, "probe_problem": None, "found": found, "files": files}


def emit_merged_js(first, second, outfile):
    try:
        shards = []
        for path in (first, second):
            shard, error = _load_artifact(path, _JS_ARTIFACT_KEYS)
            if error:
                raise ValueError(error)
            shards.append(shard)
        merged = merge_js_shards(*shards)
        with open(outfile, "w") as stream:
            json.dump(merged, stream, indent=2)
    except (OSError, ValueError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--emit-python", metavar="OUTFILE",
                    help="run the python suites once and write their results here")
    ap.add_argument("--emit-js", metavar="OUTFILE",
                    help="run the node suites once and write their results here")
    ap.add_argument("--verify", nargs=2, metavar=("PY_JSON", "JS_JSON"),
                    help="verify two previously emitted artifacts; runs nothing")
    ap.add_argument("--js-shard", type=int, choices=(1, 2), help="emit one CI JS shard")
    ap.add_argument("--merge-js", nargs=3, metavar=("SHARD_1", "SHARD_2", "OUTFILE"))
    args = ap.parse_args()
    if args.js_shard is not None and not args.emit_js:
        ap.error("--js-shard requires --emit-js")
    if args.merge_js:
        sys.exit(emit_merged_js(*args.merge_js))

    if args.emit_python:
        sys.exit(emit_python(args.emit_python))
    if args.emit_js:
        sys.exit(emit_js(args.emit_js, args.js_shard))
    if args.verify:
        issues = verify(*args.verify)
        print()
        if issues:
            for i in issues:
                print("FAIL:", i)
            sys.exit(1)
        print("SUITE HEALTH OK")
        sys.exit(0)

    # No flags: the original all-in-one local path, unchanged - run every
    # suite directly and apply every check, with no artifacts involved.
    issues = check_python() + check_node()
    print()
    if issues:
        for i in issues:
            print("FAIL:", i)
        sys.exit(1)
    print("SUITE HEALTH OK")
