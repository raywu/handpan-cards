// Lane T, device-side oracle (plan 2026-12-25-short-links-updating.md rev 12, 21.7): the executable model of the short-link
// device state machine, run at its CI bounds. Spec: plan 21.2 (invariants I1, I2), 21.5, 22.5, 23.5, 24.3, 24.5.
// The model is tests/helpers/short_links_device_model.js (the rev 12 scratch model.js, byte-identical, plus its explorer).
const test = require("node:test");
const assert = require("node:assert/strict");
const DM = require("./helpers/short_links_device_model.js");

const reset = () => { DM.setFix({}); DM.setDrain({}); DM.setExemptX8Off(false); };

// 21.7: exhaustive explorer, depth-aware deduplication. State counts are deterministic and pinned, so a change to the model shows.
const EXHAUSTIVE = [
  ["twoTabs", 7, 227656], ["twoDev", 6, 132626], ["builtin", 7, 160522], ["clock", 6, 73606], ["switch", 6, 34924],
  ["store", 6, 89532], ["lost", 6, 31011], ["three", 6, 90163], ["stale", 6, 60264],
];
for (const [cfg, depth, states] of EXHAUSTIVE) {
  test(`exhaustive ${cfg} depth ${depth}: no counterexample to I1 or I2`, () => {
    reset();
    const r = DM.exhaustive(cfg, depth, 1e9);
    assert.equal(r.cx, null, JSON.stringify(r.cx) + JSON.stringify(r.trace));
    assert.equal(r.states, states);
  });
}

test("12 configurations", () => { assert.equal(Object.keys(DM.CONFIGS).length, 12); });

test("random, reboot drain: 20,000 traces of depth 30 per configuration, all twelve", () => {
  reset();
  let traces = 0;
  for (const cfg of Object.keys(DM.CONFIGS)) {
    const r = DM.random(cfg, 20000, 30, 4242);
    assert.equal(r.cx, null, cfg + " " + JSON.stringify(r.cx) + JSON.stringify(r.trace));
    traces += r.n;
  }
  assert.equal(traces, 240000);
});

test("random, no-reboot drain: 3,000 traces of depth 30 per configuration, all twelve", () => {
  reset(); DM.setDrain({ reboot: false });
  let traces = 0;
  for (const cfg of Object.keys(DM.CONFIGS)) {
    const r = DM.random(cfg, 3000, 30, 4343);
    assert.equal(r.cx, null, cfg + " " + JSON.stringify(r.cx) + JSON.stringify(r.trace));
    traces += r.n;
  }
  reset();
  assert.equal(traces, 36000);
});

// 22.5, 23.5, 24.5: the 44 directed scenarios.
function tabOf(s, dev) { return Object.values(s.tabs).find(t => t.alive && t.dev === dev); }
// steps may be functions of the state (to name tabs and ties created during the run)
function run(name, cfgName, steps, fix, expect) {
  DM.setFix(fix || {}); DM.setDrain({});
  const cfg = DM.CONFIGS[cfgName]; const s = DM.initState(cfg); const done = [];
  for (const st of steps) {
    const e = typeof st === 'function' ? st(s) : st;
    if (!DM.enabled(s, cfg).some(x => JSON.stringify(x) === JSON.stringify(e))) { return { name, pass: false, error: 'step not enabled: ' + JSON.stringify(e) }; }
    DM.apply(s, e); done.push(e);
    if (s.ghost.viol) break;
  }
  if (!s.ghost.viol) DM.drain(s);
  const v = DM.checkI1(s);
  const rows = Object.values(s.server.rows).map(r => [r.id, r.live ? 'live' : 'dead', r.owner, r.scale]);
  const pass = expect === 'cx' ? !!v : !v;
  const r = { name, pass, v, s, rows, error: false };
  return r;
}

const B = s => tabOf(s, 'B').id, BT = s => tabOf(s, 'B').snap[0], A = s => tabOf(s, 'A').id;
const SC1 = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['hook', 'A']];
const SC2 = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], ['hook', 'A']];
const S1 = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['pull', 'B'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['hook', 'A']];
const S2 = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['signout', 'A'], ['signin', 'A']];
const AGE = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['wait']];
const AGE_R = [['push', 'A'], ['pull', 'B'], s => ['settle', B(s), BT(s)], s => ['signout', 'B'], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], ['signin', 'B'], ['pull', 'B'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['wait']];
// B's device link is made signed out after B already holds the scale; A's Delete removes it from B by sync before B's first account put
const AGE_R2 = [['twin', 'B'], s => ['refresh', B(s)], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], ['push', 'A'], ['pull', 'B'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['pull', 'B'], ['wait']];
const CAP = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['twin', 'B'], ['push', 'B'], ['pull', 'A'], s => ['settle', 'A0.0', tabOf(s, 'A').snap.find(t => t !== 'a0')], s => ['fire', 'A0.0', tabOf(s, 'A').snap.find(t => t !== 'a0')], ['net', 0, 'ok'],
  ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], s => ['delete', 'A0.0', tabOf(s, 'A').snap.find(t => t !== 'a0')], ['commit', 'A0.0', 'okPub']];
const FULL = [['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['fill', 'A'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['net', 0, 'drop'], ['unfill', 'A']];
const ORPHAN = [['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['lssync', 'A1.1'], ['delete', 'A1.1', 'a0'], ['commit', 'A1.1', 'crashPending'], ['orphan', 'A', 'land']];
const SWITCH = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['pull', 'B'], ['signout', 'A'], ['signin', 'A'], ['push', 'A'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['hook', 'A']];
const SWITCH_B = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['pull', 'B'], ['signout', 'A'], ['signin', 'A'], s => ['delete', B(s), BT(s)], s => ['commit', B(s), 'okPub'], ['push', 'B'], ['hook', 'B']];
// CX18: A's own tombstone observation (deleted_at D1) must survive A's later pull of the row after B revived and Reset it (D2)
const PULLP = SC1.slice(0, -1).concat([['pull', 'A'], ['hook', 'A']]);
// CX21: B's device-link create is still in flight when B's probe for the removed twin is answered; the create lands later
const RESERVE = [['reload', 'A0.0'], ['twin', 'B'], ['push', 'A'], ['delete', 'A0.2', 'a0'], ['commit', 'A0.2', 'okUnpub'], ['refresh', 'B0.1'], ['edit', 'B0.1', 'w3'], ['fire', 'B0.1', 'w3'], ['pull', 'B'], ['push', 'A'], ['pull', 'B'], ['hook', 'B'], ['net', 1, 'ok']];
const out = [];
out.push(run('SC1 revival then Reset (deleted_at check on)', 'builtin', SC1, {}, 'ok'));
out.push(run('SC1 known-bad: no check on scale_delete', 'builtin', SC1, { revCheck: false }, 'cx'));
out.push(run('PULLP pull after revival and Reset keeps own deleted_at', 'builtin', PULLP, {}, 'ok'));
out.push(run('RESERVE probe answered before the create lands', 'clockDev', RESERVE, {}, 'ok'));
out.push(run('RESERVE known-bad: no reservation of an absent item', 'clockDev', RESERVE, { probeReserve: false }, 'cx'));
out.push(run('PULLP known-bad: a pull overwrites the own p record', 'builtin', PULLP, { pullOverwritesP: true }, 'cx'));
out.push(run('SC2 revival (rule L + check on)', 'builtin', SC2, {}, 'ok'));
out.push(run('SC2 known-bad: no rule L and no check', 'builtin', SC2, { ruleL: false, revCheck: false }, 'cx'));
out.push(run('SC2 rule L off alone (deleted_at check covers it)', 'builtin', SC2, { ruleL: false }, 'ok'));
out.push(run('S1 (reviewer) Delete, other device tomb-keep then Reset: link dies', 'builtin', S1, {}, 'ok'));
out.push(run('S1 known-bad: compare rev (rev 9 rule)', 'builtin', S1, { cmp: 'rev' }, 'cx'));
const s2 = run('S2 (reviewer) Delete, sign-out before push, sign-in: scale and link come back', 'twoDev', S2, {}, 'ok');
out.push(s2);
out.push(run('AGE s record unsent 31 days, still sent', 'clock', AGE, {}, 'ok'));
out.push(run('AGE known-bad: drop s after 30 days', 'clock', AGE, { ageDrop: true }, 'cx'));
out.push(run('AGE-R probe-pending records 31 days, still probed', 'clock', AGE_R, {}, 'ok'));
out.push(run('AGE-R known-bad: drop r (and so its link records) after 30 days', 'clockDev', AGE_R2, { ageDrop: 'r' }, 'cx'));
out.push(run('AGE-R2 control', 'clockDev', AGE_R2, {}, 'ok'));
out.push(run('CAP two queued account deletes on one device', 'twoDev', CAP, {}, 'ok'));
out.push(run('CAP known-bad: cap of 1 drops the oldest', 'twoDev', CAP, { sCap: 1 }, 'cx'));
out.push(run('FULL Delete while setItem throws, delete request dropped', 'store', FULL, {}, 'ok'));
out.push(run('FULL known-bad: no memory fallback', 'store', FULL, { memFallback: false }, 'cx'));
out.push(run('ORPHAN commit lands after its tab died', 'store', ORPHAN, {}, 'ok'));
out.push(run('ORPHAN known-bad: no saved lock before the fresh read', 'store', ORPHAN, { savedLock: false }, 'cx'));
out.push(run('SWITCH A signs out of U, into V, deletes its copy: U link stays', 'switch', SWITCH, {}, 'ok'));
out.push(run('SWITCH-B B deletes under U while A is V: U link dies', 'switch', SWITCH_B, {}, 'ok'));
// rev 11 (V1): reviewer RV1 = SC1 with A's hook delayed until after B's revival and Reset
const RV1 = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['hook', 'A']];
out.push(run('RV1 (reviewer) hook delayed past revival and Reset: link stays (deleted_at from the push reply)', 'builtin', RV1, {}, 'ok'));
out.push(run('RV1 known-bad: push reply without deleted_at (p only from the pull)', 'builtin', RV1, { replyDeletedAt: false }, 'cx'));
out.push(run('RV1 known-bad: rev 10 separate deleted_at read', 'builtin', RV1, { splitRead: true }, 'cx'));
// V2: A's tombstone reply is lost; A's pull observes its own tombstone before B revives and Resets
const SEL = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A', 'lostDel'], ['pull', 'A'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['hook', 'A']];
out.push(run('SEL lost reply, pull-observed p carries deleted_at: link stays', 'lost', SEL, {}, 'ok'));
out.push(run('SEL known-bad: main select (no deleted_at in the pull)', 'lost', SEL, { pullDeletedAt: false }, 'cx'));
const LOSTK = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A', 'lostDel'], ['pull', 'A'], ['hook', 'A']];
out.push(run('LOSTK lost reply, no revival: the pull-observed p kills the link', 'lost', LOSTK, {}, 'ok'));
// X8 (residual): A's tombstone reply is lost and B revives and Resets before A's next pull
const X8 = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A', 'lostDel'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['pull', 'A'], ['hook', 'A']];
const x8 = run('X8 residual: lost reply, revival and Reset before the pull (exempted, counted)', 'lost', X8, {}, 'ok'); out.push(x8);
DM.setExemptX8Off(true); out.push(run('X8 with the exemption off: the link dies (I2), the residual is real', 'lost', X8, {}, 'cx')); DM.setExemptX8Off(false);
// V3: deletedAt through a JS Date loses microseconds, so every scale_delete answers moved
out.push(run('DATE known-bad: Date round trip (S1 link survives the Delete)', 'builtin', S1, { dateRoundTrip: true }, 'cx'));
// rev 12 (W1, reviewer): three devices on one account, no lost reply. B deletes offline; C deletes and pushes; A's offline edit
// revives the scale (tomb-keep, then un-delete) and A Resets it; B reconnects, its pull observes the Reset's tombstone.
const C = s => tabOf(s, 'C').id, CT = s => tabOf(s, 'C').snap[0];
const THREE = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['pull', 'B'], ['pull', 'C'],
  s => ['delete', B(s), BT(s)], s => ['commit', B(s), 'okPub'], s => ['delete', C(s), CT(s)], s => ['commit', C(s), 'okPub'], ['push', 'C'],
  ['edit', 'A0.0', 'a0'], ['pull', 'A'], ['push', 'A'], ['reset', 'A0.0', 'a0'], ['push', 'A'], ['pull', 'B'], ['hook', 'B']];
const three = run('THREE (reviewer W1) pull-observed p after another device revived and Reset: link dies, exempted and counted as X8', 'three', THREE, {}, 'ok'); out.push(three);
DM.setExemptX8Off(true); out.push(run('THREE with the exemption off: I2, the wider residual is real', 'three', THREE, {}, 'cx')); DM.setExemptX8Off(false);
out.push(run('THREE known-bad of the checker: rev 11 X8 tag (own lost reply only) leaves it unexempted (I2)', 'three', THREE, { x8Narrow: true }, 'cx'));
const threeC = run('THREE-C the same with B pushing first (its tombstone push conflicts, then the pull): exempted and counted as X8', 'three', THREE.slice(0, -2).concat([['push', 'B'], ['pull', 'B'], ['hook', 'B']]), {}, 'ok'); out.push(threeC);
const threeCtl = run('THREE control: B never pressed Delete, the link stays', 'three', THREE.filter((x, i) => i !== 6 && i !== 7), {}, 'ok'); out.push(threeCtl);
// rev 12 (W2): A's tombstone push is served, but its reply arrives after the scope went stale (another tab refreshed the token);
// B revives and Resets before A's next pull. The reply writes A's p record before the syncStill check.
const STALE = [['push', 'A'], ['pull', 'B'], s => ['edit', B(s), BT(s)], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A', 'stale'], ['sreply', 'A'], ['pull', 'B'], ['push', 'B'], s => ['settle', B(s), BT(s)], s => ['fire', B(s), BT(s)], ['net', 0, 'ok'], s => ['reset', B(s), BT(s)], ['push', 'B'], ['pull', 'A'], ['hook', 'A']];
const st = run('STALE reply after a token refresh elsewhere, p written before syncStill: link stays', 'stale', STALE, {}, 'ok'); out.push(st);
const stb = run('STALE known-bad: main order (reply dropped at !syncStill): link dies, counted as X8', 'stale', STALE, { replyBeforeStill: false }, 'ok'); out.push(stb);
DM.setExemptX8Off(true); out.push(run('STALE known-bad with the exemption off: I2', 'stale', STALE, { replyBeforeStill: false }, 'cx')); out.push(run('STALE with the exemption off: still no violation', 'stale', STALE, {}, 'ok')); DM.setExemptX8Off(false);
// rev 12 (W2): the stale reply arrives after A signed out of U and into V; its p record is keyed by U (the request's user)
const STALE_SW = [['push', 'A'], ['settle', 'A0.0', 'a0'], ['fire', 'A0.0', 'a0'], ['net', 0, 'ok'], ['delete', 'A0.0', 'a0'], ['commit', 'A0.0', 'okPub'], ['push', 'A', 'stale'], ['signout', 'A'], ['signin', 'A'], ['sreply', 'A'], ['pull', 'A'], ['push', 'A'], ['hook', 'A']];
const sw = run('STALE-SW reply lands after a switch to V: p keyed by U, no V call, the U link waits (X3)', 'stale', STALE_SW, {}, 'ok');
out.push(sw);

const results = out;
reset();
test("44 directed scenarios ran", () => { assert.equal(results.length, 44); });
for (const r of results) {
  test("directed: " + r.name, () => { assert.equal(r.error, false, String(r.error)); assert.ok(r.pass, JSON.stringify(r.v)); });
}
const byName = (prefix) => results.find((r) => r.name.startsWith(prefix));
test("X8 exemption counts named in 24.5", () => {
  assert.equal(byName("X8 residual").s.ghost.x8, 1);
  assert.equal(byName("THREE (reviewer W1)").s.ghost.x8, 1);
  assert.equal(byName("THREE-C").s.ghost.x8, 1);
  assert.equal(byName("THREE control").s.ghost.x8 || 0, 0);
  assert.equal(byName("STALE reply after a token refresh").s.ghost.x8 || 0, 0);
  assert.equal(byName("STALE known-bad: main order").s.ghost.x8, 1);
});
test("S2 and STALE-SW end states (22.5, 24.5)", () => {
  const s2 = byName("S2 (reviewer)").s;
  assert.deepEqual(Object.keys(s2.devices.A.idb.entries).length, 1);
  assert.equal(s2.server.saved["U:a0"].deleted, false);
  const sw = byName("STALE-SW").s;
  assert.deepEqual(Object.keys(sw.devices.A.central).filter((k) => /^[ps]:/.test(k)).sort(), ["p:U:a0", "s:U:a0:a0"]);
});

// 21.7, 24.3: the receipt test. Each load-bearing safeguard switched off must fail: by a recorded counterexample trace
// (random or exhaustive search, rev 12 run, replayed here) or by its directed scenario; the same trace with every
// safeguard on must pass. Four switches are not load-bearing (21.5) and have no trace.
const RECEIPTS = [
  { bad: "ageDropR", cfg: "clockDev", inv: "I1b", trace: [["reload","A0.0"],["edit","A0.2","a0"],["fire","A0.2","a0"],["net",0,"lost"],["push","A"],["pull","B"],["settle","A0.2","a0"],["settle","A0.2","a0"],["hook","B"],["delete","B0.1","t5"],["commit","B0.1","okUnpub"],["push","B"],["settle","B0.1","t5"],["settle","B0.1","t5"],["fire","B0.1","t5"],["hook","A"],["settle","A0.2","a0"],["push","A"],["fire","A0.2","a0"],["settle","B0.1","t5"],["refresh","B0.1"],["twin","B"],["push","A"],["net",0,"ok"],["pull","A"],["hook","A"],["wait"],["net",0,"drop"],["fire","A0.2","a0"],["hook","B"]] },
  { bad: "ageDropS", cfg: "clock", inv: "I1c", trace: [["signout","B"],["push","A"],["hook","A"],["fire","A0.0","a0"],["delete","A0.0","a0"],["commit","A0.0","landedCrash"],["wait"]] },
  { bad: "cmpRev", cfg: "builtin", inv: "I1c", trace: [["settle","A0.0","a0"],["reload","B0.1"],["push","A"],["fire","A0.0","a0"],["net",0,"lost"],["pull","B"],["push","B"],["pull","B"],["edit","A0.0","a0"],["delete","B0.2","t5"],["commit","B0.2","landedCrash"],["push","B"],["pull","A"],["pull","B"],["settle","A0.0","a0"],["pull","B"],["hook","A"],["reset","A0.0","a0"],["push","A"],["fire","A0.0","a0"],["hook","A"],["push","B"],["pull","A"],["pull","A"],["hook","B"],["push","A"],["hook","A"],["hook","A"],["push","B"],["hook","A"]] },
  { bad: "dateRoundTrip", cfg: "twoTabs", inv: "I1c", trace: [["signin","A"],["push","A"],["hook","A"],["pull","A"],["hook","A"],["reload","A1.1"],["delete","A1.2","a0"],["fire","A0.0","a0"]] },
  { bad: "deletePathBudgeted", cfg: "store", inv: "I1c", trace: [["reload","A0.0"],["edit","A0.2","a0"],["fire","A0.2","a0"],["delete","A1.1","a0"],["signin","A"],["commit","A1.1","crashPending"],["net",0,"drop"],["pull","A"],["settle","A1.5","a0"],["fill","A"],["settle","A0.2","a0"],["settle","A1.5","a0"],["hook","A"],["hook","A"],["settle","A1.5","a0"],["push","A"],["unfill","A"],["settle","A0.2","a0"],["settle","A0.2","a0"],["orphan","A","land"],["fire","A0.2","a0"],["refresh","A0.2"],["net",0,"lost"],["push","A"],["fire","A1.5","a0"],["refresh","A1.5"],["net",0,"drop"],["pull","A"],["signout","A"],["hook","A"]] },
  { bad: "intentLiveness", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["delete","A0.0","a0"],["lssync","A1.2"],["fire","A1.2","a0"],["commit","A0.0","landedCrash"]] },
  { bad: "keepAdopted", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["edit","A1.1","a0"],["fire","A1.1","a0"],["push","A"],["settle","A1.1","a0"],["fire","A1.1","a0"],["signout","A"],["delete","A1.1","a0"]] },
  { bad: "marker", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["fire","A1.2","a0"],["net",0,"lost"],["settle","A1.2","a0"],["delete","A0.0","a0"]] },
  { bad: "markerBootDrop", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["delete","A1.2","a0"],["commit","A1.2","landedCrash"],["settle","A0.0","a0"],["fire","A0.0","a0"]] },
  { bad: "noDropRevival", cfg: "builtin", inv: "I2", trace: [["push","A"],["pull","B"],["hook","B"],["fire","B0.1","t2"],["edit","B0.1","t2"],["push","B"],["reset","B0.1","t2"],["delete","A0.0","a0"]] },
  { bad: "noMemFallback", cfg: "store", inv: "I1c", trace: [["fill","A"],["signin","A"],["push","A"],["hook","A"],["delete","A1.1","a0"],["commit","A1.1","crashPending"],["fire","A0.0","a0"]] },
  { bad: "noReplyField", cfg: "builtin", inv: "I2", trace: [["push","A"],["pull","A"],["pull","B"],["push","A"],["delete","B0.1","t2"],["commit","B0.1","okPub"],["push","A"],["push","A"],["edit","A0.0","a0"],["hook","A"],["reload","B0.1"],["push","B"],["pull","A"],["push","B"],["pull","A"],["hook","A"],["push","B"],["hook","A"],["push","B"],["fire","A0.0","a0"],["pull","A"],["push","B"],["push","B"],["push","A"],["net",0,"lost"],["reset","A0.0","a0"],["hook","A"],["hook","B"],["hook","B"],["hook","A"]] },
  { bad: "noSavedLock", cfg: "store", inv: "I1a", trace: [["fill","A"],["unfill","A"],["signin","A"],["edit","A1.1","a0"],["fire","A1.1","a0"],["delete","A1.1","a0"],["commit","A1.1","crashPending"]] },
  { bad: "noSignOutPromote", cfg: "store", inv: "I1c", trace: [["edit","A1.1","a0"],["fire","A1.1","a0"],["net",0,"drop"],["settle","A1.1","a0"],["lssync","A0.0"],["delete","A0.0","a0"],["signin","A"],["commit","A0.0","crashPending"],["pull","A"],["push","A"],["pull","A"],["fill","A"],["orphan","A","land"],["fire","A1.1","a0"],["lssync","A1.1"],["net",0,"lost"],["settle","A0.4","a0"],["pull","A"],["pull","A"],["push","A"],["unfill","A"],["signout","A"],["hook","A"],["settle","A1.1","a0"],["reload","A1.1"],["net",0,"drop"],["net",1,"drop"],["net",0,"drop"],["fire","A0.4","a0"],["hook","A"]] },
  { bad: "notOkFreshRead", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["fire","A1.2","a0"],["net",0,"lost"],["delete","A1.2","a0"],["commit","A1.2","landedNotOk"]] },
  { bad: "orphanProbe", cfg: "builtin", inv: "I1b", trace: [["edit","A0.0","a0"],["fire","A0.0","a0"],["push","A"],["pull","B"],["delete","B0.1","t4"],["commit","B0.1","landedCrash"],["push","B"],["pull","A"]] },
  { bad: "perKey", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["fire","A1.2","a0"],["net",0,"lost"],["settle","A1.2","a0"],["delete","A0.0","a0"]] },
  { bad: "probeRev9", cfg: "twoDev", inv: "I1b", trace: [["twin","B"],["push","B"],["hook","B"],["pull","B"],["delete","B0.1","w2"],["edit","A0.0","a0"],["fire","A0.0","a0"]] },
  { bad: "pullNoDeletedAt", cfg: "three", inv: "I2", trace: [["reload","B0.1"],["push","C"],["push","A"],["push","B"],["hook","A"],["pull","C"],["delete","C0.2","t4"],["pull","B"],["settle","A0.0","a0"],["commit","C0.2","okUnpub"],["settle","B0.3","t5"],["delete","B0.3","t5"],["commit","B0.3","okUnpub"],["refresh","C0.2"],["settle","B0.3","t5"],["hook","C"],["edit","A0.0","a0"],["fire","A0.0","a0"],["net",0,"ok"],["push","B"],["pull","C"],["refresh","B0.3"],["hook","A"],["pull","A"],["push","A"],["settle","A0.0","a0"],["pull","B"],["settle","A0.0","a0"],["settle","B0.3","t8"],["reset","B0.3","t8"]] },
  { bad: "pullOverwritesP", cfg: "builtin", inv: "I2", trace: [["pull","B"],["push","A"],["hook","A"],["push","A"],["pull","B"],["push","A"],["delete","B0.1","t2"],["push","A"],["commit","B0.1","okPub"],["hook","A"],["pull","B"],["reload","B0.1"],["edit","A0.0","a0"],["fire","A0.0","a0"],["hook","B"],["settle","A0.0","a0"],["push","B"],["pull","A"],["push","A"],["net",0,"drop"],["hook","A"],["push","A"],["push","B"],["push","A"],["pull","A"],["fire","A0.0","a0"],["net",0,"lost"],["reset","A0.0","a0"],["push","B"],["pull","A"]] },
  { bad: "revCheck", cfg: "builtin", inv: "I2", trace: [["reload","A0.0"],["pull","A"],["push","A"],["settle","A0.2","a0"],["hook","B"],["pull","B"],["settle","B0.1","t3"],["edit","B0.1","t3"],["fire","A0.2","a0"],["net",0,"lost"],["pull","A"],["delete","A0.2","a0"],["commit","A0.2","okPub"],["fire","B0.1","t3"],["pull","A"],["hook","A"],["hook","A"],["hook","A"],["net",0,"drop"],["push","A"],["push","B"],["pull","B"],["push","A"],["push","A"],["push","B"],["hook","A"],["reset","B0.1","t3"],["hook","A"],["push","B"],["hook","A"]] },
  { bad: "ruleLandCheck", cfg: "twoDev", inv: "I2", trace: [["push","B"],["twin","B"],["refresh","B0.1"],["hook","A"],["delete","A0.0","a0"],["settle","B0.1","w2"],["pull","B"],["reload","B0.1"],["push","B"],["edit","A0.0","a0"],["commit","A0.0","landedCrash"],["pull","A"],["settle","B0.3","w2"],["edit","A0.4","t5"],["delete","B0.3","w2"],["settle","B0.3","w2"],["pull","B"],["fire","B0.3","w2"],["hook","B"],["fire","B0.3","w2"],["commit","B0.3","landedCrash"],["push","B"],["push","B"],["pull","A"],["fire","A0.4","t5"],["pull","B"],["hook","B"],["push","A"],["net",0,"ok"],["signout","B"]] },
  { bad: "sCap1", cfg: "builtin", inv: "I1c", trace: [["push","A"],["pull","B"],["hook","B"],["fire","B0.1","t2"],["net",0,"lost"],["delete","B0.1","t2"],["reset","B0.1","t2"],["push","B"]] },
  { bad: "splitRead", cfg: "builtin", inv: "I2", trace: [["pull","B"],["push","A"],["hook","A"],["push","A"],["pull","B"],["push","A"],["delete","B0.1","t2"],["push","A"],["commit","B0.1","okPub"],["hook","A"],["pull","B"],["reload","B0.1"],["edit","A0.0","a0"],["fire","A0.0","a0"],["hook","B"],["settle","A0.0","a0"],["push","B"],["pull","A"],["push","A"],["net",0,"drop"],["hook","A"],["push","A"],["push","B"],["push","A"],["pull","A"],["fire","A0.0","a0"],["net",0,"lost"],["reset","A0.0","a0"],["push","B"],["pull","A"]] },
  { bad: "sweep", cfg: "twoTabs", inv: "I1a", trace: [["signin","A"],["signout","A"],["reload","A1.1"],["edit","A1.2","a0"],["fire","A1.2","a0"],["net",0,"lost"],["settle","A1.2","a0"],["delete","A0.0","a0"]] },
  { bad: "x8Narrow", cfg: "three", inv: "I2", trace: [["pull","B"],["push","A"],["hook","C"],["reload","A0.0"],["delete","A0.3","a0"],["pull","C"],["commit","A0.3","landedCrash"],["pull","C"],["delete","C0.2","t4"],["pull","C"],["commit","C0.2","landedCrash"],["pull","A"],["hook","B"],["pull","A"],["hook","B"],["hook","A"],["pull","C"],["pull","B"],["edit","B0.1","t7"],["push","A"],["pull","B"],["push","A"],["push","B"],["fire","B0.1","t7"],["push","C"],["net",0,"lost"],["hook","C"],["push","C"],["reset","B0.1","t7"],["pull","B"]] },
];
const DIRECTED_ONLY = { noProbeReserve: "RESERVE known-bad", noEarlyReply: "STALE known-bad with the exemption off" };
test("receipts: 26 recorded counterexample traces, each fails with its switch off and passes with every safeguard on", () => {
  assert.equal(RECEIPTS.length, 26);
  for (const { bad, cfg, inv, trace } of RECEIPTS) {
    assert.ok(DM.BADS[bad], bad);
    DM.setFix(DM.BADS[bad]); DM.setDrain({});
    const off = DM.runTrace(DM.CONFIGS[cfg], trace);
    assert.ok(!off.bad, bad + ": trace not enabled with the switch off");
    assert.ok(off.cx, bad + ": no violation with the switch off");
    assert.equal(off.cx.inv, inv, bad);
    DM.setFix({});
    const on = DM.runTrace(DM.CONFIGS[cfg], trace);
    assert.ok(!on.bad, bad + ": trace not enabled with every safeguard on");
    assert.equal(on.cx, null, bad + ": fails with every safeguard on");
  }
  reset();
});
test("receipts: every switch is a recorded trace, a directed scenario, or not load-bearing", () => {
  const covered = new Set([...RECEIPTS.map((r) => r.bad), ...Object.keys(DIRECTED_ONLY), ...DM.LOAD_BEARING_EXCLUDED]);
  assert.deepEqual([...covered].sort(), Object.keys(DM.BADS).sort());
  for (const name of Object.values(DIRECTED_ONLY)) assert.ok(byName(name) && byName(name).pass, name);
});
test("receipts: the four switches of 21.5 stay not load-bearing (no directed scenario fails)", () => {
  assert.deepEqual(DM.LOAD_BEARING_EXCLUDED.slice().sort(), ["guardOnlyAtSchedule", "noSignOutFlush", "ruleGOld", "ruleLOff"]);
  assert.ok(byName("SC2 rule L off alone").pass);
});
