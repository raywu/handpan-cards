'use strict';
// Executable model of the short-link device-side state machine (plan rev 12, §21 to §24)
// plus a server stub enforcing rule G (create form), rule L, the deleted_at check, adoption,
// the faithful probe and the kill evidence. Explores bounded traces and checks:
//   I1: at quiescence, no live link row survives an explicit Delete that stands
//       (a: rows minted by the deleted tie; b: unadopted rows of the scale's lineage;
//        c: account rows of (owner, scale) whose server row is deleted by a standing Delete of that key).
//   I2: no link row is tombstoned without an explicit Delete (device: of its minting tie;
//       account and probe: a standing Delete of the (owner, scale) key).
// A Delete is undone only by a server un-delete of the same key or a revive-base of the same key on
// the deleting device. A tombstone-to-tombstone re-delete (another device's Reset) does NOT undo it (rev 10, R4).

const DEFAULT_FIX = {
  marker: true,          // permanent deleted-tie record + in-memory deletedTies (C1)
  markerBootDrop: false, // known-bad: drop the marker at boot once the tie is gone
  perKey: true,          // one localStorage key per record (C5)
  sweep: true,           // marker sweep (C2)
  intentLiveness: true,  // intents removed only on writer death (C4)
  notOkFreshRead: true,  // !ok resolved by a fresh read (C3)
  guardAtSend: true,
  orphanProbe: true,     // C9
  ruleGLive: true,       // C10
  ruleL: true,
  revCheck: true,        // C8 check on scale_delete
  cmp: 'delAt',          // rev 10 R4: compare deleted_at ('rev' = rev 9 rule, known-bad)
  retryOnTouchOnly: true,
  keepAdopted: true,     // C6
  signOutFlush: true,    // C11
  ageDrop: false,        // R1 known-bad: drop s and r records 30 days after they were written
  sCap: 0,               // R1 known-bad: at most sCap queued account deletes, the oldest dropped (0 = no cap)
  deletePathBudgeted: false, // R7 known-bad: delete-path writes obey the IR-QUOTA budget
  memFallback: true,     // R7: delete-path write that throws is kept in tab memory and sent at once
  savedLock: true,       // R9: intent clean-up takes the saved lock and reads in a fresh IDB transaction
  probeAttach: true,     // rev 10 (R5): the probe adopts into (U, rid) unless kill evidence matches; retried every cycle until answered
  probeReserve: true,    // rev 10 (CX21): the probe reserves a tombstone for an item id with no row, so a create still in flight gets 410
  probeFaithful: false,  // rev 9 C9 as written (adopt only on a live saved row; probe only at boot and on touched cycles): known-bad
  signOutPromote: true,  // rev 10: sign-out promotes intents of gone ties before the flush
  dropRevival: true,     // R8: s (and p) records dropped when a live local entry maps to their rid again
  pullOverwritesP: false, // known-bad: a pull overwrites this device's own tombstone observation
  hookDropRevived: true, // R8: s records dropped on revival by the rid of the p record that lists the tie
  replyDeletedAt: true,  // rev 11 (owner 2026-12-27, V1): push_scales' reply carries deleted_at for each accepted row; the p record of an accepted tombstone is written from that reply
  splitRead: false,      // known-bad (rev 10 design, reviewer V1): p written pending, deleted_at read by a separate select in a later hook
  pullDeletedAt: true,   // rev 11 (V2): syncPull selects deleted_at, so a pull-observed p record carries it
  dateRoundTrip: false,  // known-bad (V3): deletedAt passed through a JS Date (microseconds lost), so it never equals the server value
  x3OnI1b: false,        // known-bad of the checker (V6): rev 10 exempted I1b rows by X3, which is about account deletes only
  x8Narrow: false,       // known-bad of the checker (rev 12, W1): rev 11's X8 tag (only after this device's own lost reply)
  replyBeforeStill: true // rev 12 (W2): an accepted tombstone reply writes its p record before the syncStill check, keyed by the scope's user
};

let FIX = { ...DEFAULT_FIX };
let DRAIN = { reboot: true };

const clone = o => JSON.parse(JSON.stringify(o));
const sk = (u, rid) => u + ':' + rid;

function initState(cfg) {
  const s = {
    clock: 0, nid: 0, day: 0, cap: cfg.cap || 0,
    server: { rows: {}, saved: {}, kills: {}, srev: 0 },
    ghost: { delReq: {}, ev: {}, parent: {}, viol: null, memLost: {} },
    tieLin: {}, devices: {}, tabs: {}, net: [],
    budget: { signIn: {}, signOut: {}, twin: 0, edit: 0, reset: 0, del: 0, reloads: 0, wait: 0, fill: 0, crashPending: 0, lost: 0 },
    kind: cfg.kind, signInAs: cfg.signInAs || 'U'
  };
  for (const d of cfg.devices) {
    s.devices[d.name] = { idb: { entries: {}, used: [] }, central: {}, side: { user: d.signedIn ? (d.user || 'U') : null, base: {}, alias: {} }, cursor: 0, touched: [], tabIds: [], full: false, orphans: [] };
    for (let i = 0; i < d.tabs; i++) newTab(s, d.name, i);
  }
  const first = cfg.devices[0].name;
  addTie(s, first, 'a0', 'S0');
  for (const id of s.devices[first].tabIds) s.tabs[id].snap = Object.keys(s.devices[first].idb.entries);
  return s;
}

function newTab(s, dev, slot) {
  const id = dev + slot + '.' + (s.nid++);
  s.tabs[id] = { id, dev, slot, alive: true, snap: Object.keys(s.devices[dev].idb.entries), cache: clone(s.devices[dev].central), mem: {}, pendDel: [], delTies: [], queued: [], commits: [], retry: [] };
  s.devices[dev].tabIds[slot] = id;
  return id;
}

function addTie(s, dev, tie, lin) {
  const D = s.devices[dev];
  D.idb.entries[tie] = { lin, dirty: true };
  D.idb.used.push(tie);
  s.tieLin[tie] = lin;
}

const live = (D, t) => !!D.idb.entries[t];
const gone = (D, t) => D.idb.used.includes(t) && !D.idb.entries[t];
const remoteOf = (D, t) => D.side.alias[t] || t;
const inBase = (D, rid) => Object.prototype.hasOwnProperty.call(D.side.base, rid);

// ---------- local store ----------
function allRecs(tab) {
  if (!FIX.perKey) return tab.cache.ALL || {};
  return Object.keys(tab.mem).length ? { ...tab.cache, ...tab.mem } : tab.cache;
}
// delete-path writes (rev 10 R7): intent, deleted-tie, account delete, observed tombstone, removal,
// and every link record that is not `active` (delete-only keeps a delete right, deleting is a kill in flight)
const deletePath = (key, val) => 'idspr'.includes(key[0]) || (key[0] === 'l' && val.state !== 'active');
function memHolds(s, D, t) {
  return D.tabIds.map(id => s.tabs[id]).some(tb => tb && tb.alive && Object.entries(tb.mem).some(([k, v]) => (k[0] === 'd' || k[0] === 'i') && v.tie === t));
}
function markMemLost(s, D, t) { if (memHolds(s, D, t)) s.ghost.memLost[t] = 1; } // X5: the drop could not see a Delete held only in memory
function evict(s, D) {
  const keys = Object.keys(D.central);
  for (const [k, v] of Object.entries(D.central)) {
    if (k[0] !== 'l' || v.state === 'deleting' || !gone(D, v.tie)) continue;
    if (D.central['d:' + v.tie] || D.central['r:' + v.tie] || keys.some(x => x.startsWith('i:' + v.tie + ':'))) continue;
    markMemLost(s, D, v.tie);
    delete D.central[k];
  }
}
function lsWrite(s, tab, key, val) {
  const D = s.devices[tab.dev];
  if (!FIX.perKey) {
    const map = clone(tab.cache.ALL || {});
    if (val === null) delete map[key]; else map[key] = clone(val);
    D.central.ALL = clone(map); tab.cache.ALL = map;
    return true;
  }
  if (val === null) { delete D.central[key]; delete tab.cache[key]; delete tab.mem[key]; return true; }
  const dp = deletePath(key, val);
  if (s.cap && !(key in D.central) && (!dp || FIX.deletePathBudgeted)) {
    if (Object.keys(D.central).length >= s.cap) evict(s, D);
    if (Object.keys(D.central).length >= s.cap) return false;
  }
  if (D.full) {
    if (dp && FIX.memFallback) { tab.mem[key] = clone(val); return 'mem'; }
    return false;
  }
  D.central[key] = clone(val); tab.cache[key] = clone(val); delete tab.mem[key];
  return true;
}
function flushMem(s, tab) {
  const D = s.devices[tab.dev];
  if (D.full || !Object.keys(tab.mem).length) return;
  const mem = tab.mem; tab.mem = {};
  for (const [k, v] of Object.entries(mem)) { D.central[k] = clone(v); tab.cache[k] = clone(v); }
  for (const k of Object.keys(mem)) if (k[0] === 'd') for (const [ik, r] of recsOf(tab, 'i')) if (r.tie === mem[k].tie) lsWrite(s, tab, ik, null);
}
const recsOf = (tab, kind) => Object.entries(allRecs(tab)).filter(([k]) => k.startsWith(kind + ':'));
const linkRecs = (tab, t) => recsOf(tab, 'l').filter(([, r]) => r.tie === t);
const hasMarker = (tab, t) => FIX.marker && (tab.delTies.includes(t) || !!allRecs(tab)['d:' + t]);
const pFor = (tab, r) => recsOf(tab, 'p').map(([, v]) => v).find(v => v.user === r.user && v.rid === r.rid); // R8: one s record per (user, tie, rid)

function ageSweep(s, tab) {
  if (!FIX.ageDrop) return;
  for (const kind of (FIX.ageDrop === true ? ['s', 'r'] : [FIX.ageDrop])) for (const [k, r] of recsOf(tab, kind)) if (r.day + 30 < s.day) lsWrite(s, tab, k, null);
}

// ---------- guard ----------
function cleanIntents(s, tab) {
  const D = s.devices[tab.dev];
  for (const [k, r] of recsOf(tab, 'i')) {
    if (tab.pendDel.includes(r.tie)) continue;
    if (!FIX.intentLiveness) {
      if (!live(D, r.tie)) continue;
      if (tab.snap.includes(r.tie)) lsWrite(s, tab, k, null); // "older than 60 s"
      continue;
    }
    const w = s.tabs[r.tab];
    if (w && w.alive) continue;
    if (FIX.savedLock && D.orphans.some(o => o.tie === r.tie)) continue; // the fresh read waits for the in-flight commit
    if (live(D, r.tie)) lsWrite(s, tab, k, null);
    else if (gone(D, r.tie)) deleteFor(s, tab, r.tie, r.user, r.rid); // rev 10: a running tab promotes too
  }
}
function blocked(s, tab, t) {
  if (!tab.snap.includes(t)) return true;
  if (tab.pendDel.includes(t)) return true;
  if (hasMarker(tab, t)) return true;
  if (recsOf(tab, 'i').some(([, r]) => r.tie === t)) return true;
  if (linkRecs(tab, t).some(([, r]) => r.state === 'deleting')) return true;
  return false;
}

// ---------- network ----------
function send(s, tab, kind, args) { s.net.push({ tab: tab.id, dev: tab.dev, kind, args, n: s.nid++ }); }

function devName(s, tie) { return Object.keys(s.devices).find(n => s.devices[n].idb.used.includes(tie)); }
function tieDeleted(s, tie) { const n = tie && devName(s, tie); return !!(n && s.ghost.delLogged && s.ghost.delLogged[tie] && gone(s.devices[n], tie)); }
function undone(e, i, d) { return e.slice(i + 1).some(x => x.rid === d.rid && (x.kind === 'undelete' || (x.kind === 'revive' && x.dev === d.dev))); }
function deleteStands(s, lin) {
  const e = s.ghost.ev[root(s, lin)] || [];
  return e.some((d, i) => d.kind === 'delete' && !undone(e, i, d));
}
function deleteStandsKey(s, key) {
  return Object.values(s.ghost.ev).some(e => e.some((d, i) => d.kind === 'delete' && d.rid === key && !undone(e, i, d)));
}
function i2check(s, row, via, key, x8) {
  const ok = via === 'device' ? tieDeleted(s, row.tie) : deleteStandsKey(s, key);
  if (!ok && x8 && !EXEMPT_X8_OFF) { s.ghost.x8 = (s.ghost.x8 || 0) + 1; return; } // X8: the p record came from a pull after this device's own tombstone reply was lost
  if (!ok) s.ghost.viol = s.ghost.viol || { inv: 'I2', via, row: clone(row), key, at: s.clock };
}
let EXEMPT_X8_OFF = false;
function tomb(s, id, via, key, x8) { const r = s.server.rows[id]; i2check(s, r, via, key, x8); r.live = false; }
function root(s, lin) { while (s.ghost.parent[lin]) lin = s.ghost.parent[lin]; return lin; }
function lev(s, lin, kind, dev, rid) { lin = root(s, lin); (s.ghost.ev[lin] = s.ghost.ev[lin] || []).push({ kind, at: s.clock, dev: dev || null, rid: rid || null }); }
function merge(s, a, b) { a = root(s, a); b = root(s, b); if (a === b) return; s.ghost.ev[a] = (s.ghost.ev[a] || []).concat(s.ghost.ev[b] || []).sort((x, y) => x.at - y.at); delete s.ghost.ev[b]; s.ghost.parent[b] = a; }
function markLeft(s, D, t) { s.ghost.leftKey = s.ghost.leftKey || {}; if (!(t in s.ghost.leftKey)) s.ghost.leftKey[t] = sk(D.side.user, remoteOf(D, t)); }
function logDelete(s, t) {
  if (!s.ghost.delLogged) s.ghost.delLogged = {};
  if (s.ghost.delLogged[t]) return;
  s.ghost.delLogged[t] = 1;
  const dn = devName(s, t), D = s.devices[dn];
  // the key the scale had when it left; when it left while signed out, the key it had when Delete was pressed signed in
  const left = (s.ghost.leftKey && s.ghost.leftKey[t]) || sk(D.side.user, remoteOf(D, t));
  const press = s.ghost.pressKey && s.ghost.pressKey[t];
  for (const key of [...new Set([left, press].filter(k => k && !k.startsWith('null:')))].concat(left.startsWith('null:') && !press ? [left] : [])) lev(s, s.tieLin[t], 'delete', dn, key);
}
const cmpVal = sv => FIX.cmp === 'rev' ? sv.rev : sv.delAt;

function serve(s, req) {
  const S = s.server, a = req.args;
  switch (req.kind) {
    case 'dput': {
      const r = S.rows[a.id];
      if (!r) { S.rows[a.id] = { id: a.id, tie: a.tie, live: true, hash: a.secret, owner: null, scale: null, lin: a.lin, created: a.minted }; return { st: 'created' }; }
      if (!r.live) return { st: 'gone410' };
      if (r.hash !== a.secret) return { st: 'forbidden' };
      if (r.owner) return { st: 'adopted' };
      return { st: 'updated' };
    }
    case 'ddel': {
      const r = S.rows[a.id];
      if (!r) { S.rows[a.id] = { id: a.id, tie: a.tie, live: false, hash: a.secret, owner: null, scale: null, lin: a.lin, created: s.clock }; return { st: 'ok' }; }
      if (!r.live) return { st: 'ok' };
      if (r.hash !== a.secret) return { st: 'forbidden' };
      tomb(s, a.id, 'device'); return { st: 'ok' };
    }
    case 'probe':
      if (FIX.probeAttach && !FIX.probeFaithful) {
        const key = sk(a.user, a.rid), sv = S.saved[key];
        const reserved = [];
        if (FIX.probeReserve) for (const it of a.items) if (!S.rows[it.id]) { S.rows[it.id] = { id: it.id, tie: a.tie, live: false, hash: it.secret, owner: null, scale: null, lin: null, created: s.clock }; reserved.push(it.id); }
        if (!sv) return { st: 'deleted', killed: reserved };
        if (FIX.orphanProbe && sv.deleted && S.kills[key] !== undefined && S.kills[key] === cmpVal(sv)) {
          const killed = [];
          for (const it of a.items) { const r = S.rows[it.id]; if (r && r.live && r.hash === it.secret && !r.owner) { tomb(s, it.id, 'account', key); killed.push(it.id); } }
          return { st: 'deleted', killed: killed.concat(reserved) };
        }
        const adopted = [];
        for (const it of a.items) { const r = S.rows[it.id]; if (r && r.live && r.hash === it.secret && (!r.owner || (r.owner === a.user && r.scale === a.rid))) { r.owner = a.user; r.scale = a.rid; adopted.push(it.id); } }
        return { st: 'ok', adopted, killed: reserved };
      }
      if (FIX.probeFaithful) {
        const key = sk(a.user, a.rid), sv = S.saved[key];
        const mine = Object.values(S.rows).filter(r => r.live && r.owner === a.user && r.scale === a.rid);
        if (sv && !sv.deleted) {
          const adopted = [];
          for (const it of a.items) { const r = S.rows[it.id]; if (r && r.live && r.hash === it.secret && (!r.owner || (r.owner === a.user && r.scale === a.rid))) { r.owner = a.user; r.scale = a.rid; adopted.push(it.id); } }
          return { st: 'ok', adopted };
        }
        const killed = [];
        if (FIX.orphanProbe && !mine.length && sv && sv.deleted && S.kills[key] !== undefined && S.kills[key] === cmpVal(sv)) {
          for (const it of a.items) { const r = S.rows[it.id]; if (r && r.live && r.hash === it.secret && !r.owner) { tomb(s, it.id, 'account', key); killed.push(it.id); } }
        }
        return { st: 'deleted', killed };
      }
    // falls through (rev 9 probe shape)
    case 'aput': {
      const key = sk(a.user, a.rid), sv = S.saved[key];
      const mine = () => Object.values(S.rows).filter(r => r.live && r.owner === a.user && r.scale === a.rid);
      if (!mine().length) {
        const refuse = FIX.ruleGLive ? !(sv && !sv.deleted) : !!(sv && sv.deleted);
        if (refuse) {
          const killed = [];
          if (FIX.orphanProbe && req.kind === 'probe' && sv && sv.deleted && S.kills[key] !== undefined && S.kills[key] === cmpVal(sv)) {
            for (const it of a.items) { const r = S.rows[it.id]; if (r && r.live && r.hash === it.secret && !r.owner) { tomb(s, it.id, 'account', key); killed.push(it.id); } }
          }
          return { st: 'deleted', killed };
        }
      }
      const adopted = [];
      for (const it of a.items) {
        const r = S.rows[it.id];
        if (r && r.live && r.hash === it.secret && (!r.owner || (r.owner === a.user && r.scale === a.rid))) { r.owner = a.user; r.scale = a.rid; adopted.push(it.id); }
      }
      if (!mine().length && req.kind === 'aput') {
        S.rows[a.proposed] = { id: a.proposed, tie: null, live: true, hash: null, owner: a.user, scale: a.rid, lin: sv ? sv.lin : a.lin, created: a.minted };
      }
      return { st: 'ok', adopted };
    }
    case 'sdel': {
      const key = sk(a.user, a.rid), sv = S.saved[key];
      if (FIX.ruleL && sv && !sv.deleted) return { st: 'live' };
      if (FIX.revCheck && sv) {
        const mine = FIX.cmp === 'rev' ? a.rev : a.delAt;
        if (mine != null && cmpVal(sv) !== mine) return { st: 'moved' };
      }
      for (const r of Object.values(S.rows)) if (r.live && r.owner === a.user && r.scale === a.rid) tomb(s, r.id, 'account', key, a.x8);
      if (FIX.orphanProbe && sv && sv.deleted) S.kills[key] = cmpVal(sv);
      return { st: 'deleted' };
    }
  }
}

function reply(s, req, res) {
  const tab = s.tabs[req.tab];
  if (!tab || !tab.alive) return;
  const a = req.args;
  const get = k => allRecs(tab)[k];
  const setRec = (k, f) => { const r = get(k); if (r) lsWrite(s, tab, k, { ...r, ...f }); };
  if (!res) return;
  if (req.kind === 'dput') {
    const k = 'l:' + a.tie + ':' + a.id;
    if (res.st === 'gone410' || res.st === 'forbidden') lsWrite(s, tab, k, null);
    else if (res.st === 'adopted') { const r = get(k); if (r && r.state === 'active') setRec(k, { state: 'delete-only' }); }
  } else if (req.kind === 'aput' || req.kind === 'probe') {
    for (const id of res.adopted || []) for (const [k, r] of recsOf(tab, 'l')) if (r.id === id && r.state === 'active') lsWrite(s, tab, k, FIX.keepAdopted ? { ...r, state: 'delete-only' } : null);
    for (const id of res.killed || []) for (const [k, r] of recsOf(tab, 'l')) if (r.id === id) lsWrite(s, tab, k, null);
    if (req.kind === 'aput' && res.st === 'deleted' && !tab.retry.includes(a.tie)) tab.retry.push(a.tie);
    if (req.kind === 'probe' && FIX.probeAttach && !FIX.probeFaithful) // an answered item is never probed again; the r record stays
      for (const it of a.items) for (const [k, r] of recsOf(tab, 'l')) if (r.id === it.id && r.state === 'active') lsWrite(s, tab, k, { ...r, state: 'delete-only' });
  } else if (req.kind === 'ddel') {
    for (const [k, r] of recsOf(tab, 'l')) if (r.id === a.id) lsWrite(s, tab, k, null);
  } else if (req.kind === 'sdel') {
    lsWrite(s, tab, a.key, null);
  }
}

// ---------- client operations ----------
function settle(s, tab, t) { if (!FIX.guardAtSend && blocked(s, tab, t)) return; if (!tab.queued.includes(t)) tab.queued.push(t); }

function fire(s, tab, t) {
  tab.queued = tab.queued.filter(x => x !== t);
  const D = s.devices[tab.dev];
  flushMem(s, tab);
  cleanIntents(s, tab);
  if (FIX.sweep) sweepMarked(s, tab);
  if (FIX.guardAtSend && blocked(s, tab, t)) return;
  if (!tab.snap.includes(t)) return;
  const rid = remoteOf(D, t);
  if (D.side.user && inBase(D, rid)) {
    const items = linkRecs(tab, t).filter(([, r]) => r.state === 'active').map(([, r]) => ({ id: r.id, secret: r.secret }));
    send(s, tab, 'aput', { tie: t, rid, user: D.side.user, items, proposed: 'k' + (s.nid++), lin: s.tieLin[t], minted: s.clock });
    return;
  }
  let act = linkRecs(tab, t).filter(([, r]) => r.state === 'active');
  if (!act.length) {
    const id = 'k' + (s.nid++);
    const rec = { tie: t, id, secret: 's' + id, state: 'active', minted: s.clock };
    if (!lsWrite(s, tab, 'l:' + t + ':' + id, rec)) return; // store full or over budget: long link, no put
    act = [['l:' + t + ':' + id, rec]];
  }
  for (const [, r] of act) send(s, tab, 'dput', { tie: t, id: r.id, secret: r.secret, lin: s.tieLin[t], minted: r.minted });
}

function sendDeleting(s, tab) {
  for (const [, r] of recsOf(tab, 'l')) if (r.state === 'deleting') send(s, tab, 'ddel', { tie: r.tie, id: r.id, secret: r.secret, lin: s.tieLin[r.tie] });
}

function sweepMarked(s, tab) {
  for (const [k, r] of recsOf(tab, 'l')) if (r.state !== 'deleting' && hasMarker(tab, r.tie)) {
    lsWrite(s, tab, k, { ...r, state: 'deleting' });
    send(s, tab, 'ddel', { tie: r.tie, id: r.id, secret: r.secret, lin: s.tieLin[r.tie] });
  }
}

function writeS(s, tab, u, t, rids) {
  for (const rid of new Set(rids)) {
    const key = 's:' + u + ':' + t + ':' + rid;
    if (allRecs(tab)[key]) continue;
    if (FIX.sCap) {
      const others = recsOf(tab, 's').sort((x, y) => x[1].day - y[1].day || (x[0] < y[0] ? -1 : 1));
      while (others.length >= FIX.sCap) lsWrite(s, tab, others.shift()[0], null);
    }
    lsWrite(s, tab, key, { user: u, tie: t, rid, day: s.day });
  }
}

function deleteFor(s, tab, t, user, rid) {
  logDelete(s, t);
  let durable = true;
  if (FIX.marker) { durable = lsWrite(s, tab, 'd:' + t, { tie: t }) === true; if (!tab.delTies.includes(t)) tab.delTies.push(t); }
  for (const [k, r] of linkRecs(tab, t)) {
    if (r.state !== 'deleting') lsWrite(s, tab, k, { ...r, state: 'deleting' });
    send(s, tab, 'ddel', { tie: t, id: r.id, secret: r.secret, lin: s.tieLin[t] });
  }
  const D = s.devices[tab.dev];
  const users = [...new Set([user, D.side.user].filter(Boolean))];
  for (const u of users) writeS(s, tab, u, t, [...(u === user && rid ? [rid] : []), ...(u === D.side.user ? [remoteOf(D, t)] : [])]);
  if (durable) for (const [k, r] of recsOf(tab, 'i')) if (r.tie === t) lsWrite(s, tab, k, null); // the intent stays until `d` is stored
  tab.pendDel = tab.pendDel.filter(x => x !== t);
}

function deleteStart(s, tab, t) {
  const D = s.devices[tab.dev];
  const rid = D.side.user ? remoteOf(D, t) : null;
  lsWrite(s, tab, 'i:' + t + ':' + tab.id, { tie: t, user: D.side.user, rid, tab: tab.id });
  if (s.ghost.delReq[t] === undefined) s.ghost.delReq[t] = s.clock;
  if (rid) { s.ghost.pressKey = s.ghost.pressKey || {}; if (!(t in s.ghost.pressKey)) s.ghost.pressKey[t] = sk(D.side.user, rid); }
  tab.pendDel.push(t);
  tab.commits.push({ tie: t, user: D.side.user, rid });
  s.budget.del++;
}

function commitResolve(s, tab, outcome) {
  const c = tab.commits.shift();
  const D = s.devices[tab.dev];
  const t = c.tie;
  if (outcome === 'crashPending') { D.orphans.push({ tie: t }); s.budget.crashPending++; reload(s, tab); return; }
  const landed = outcome !== 'notLanded' && live(D, t);
  if (landed) { markLeft(s, D, t); delete D.idb.entries[t]; logDelete(s, t); }
  const ok = landed && (outcome === 'okPub' || outcome === 'okUnpub');
  if (outcome === 'landedCrash' && landed) { reload(s, tab); return; }
  if (ok) {
    if (outcome === 'okPub') tab.snap = tab.snap.filter(x => x !== t);
    deleteFor(s, tab, t, c.user, c.rid);
  } else if (FIX.notOkFreshRead) {
    if (live(D, t)) { lsWrite(s, tab, 'i:' + t + ':' + tab.id, null); tab.pendDel = tab.pendDel.filter(x => x !== t); }
    else deleteFor(s, tab, t, c.user, c.rid);
  } else {
    lsWrite(s, tab, 'i:' + t + ':' + tab.id, null); tab.pendDel = tab.pendDel.filter(x => x !== t);
  }
}

function orphanResolve(s, dev, land) {
  const D = s.devices[dev];
  const o = D.orphans.shift();
  if (land && live(D, o.tie)) { markLeft(s, D, o.tie); delete D.idb.entries[o.tie]; logDelete(s, o.tie); }
}

function reload(s, tab) {
  for (const v of Object.values(tab.mem)) for (const t of (v.ties || [v.tie])) if (t) s.ghost.memLost[t] = 1;
  tab.alive = false;
  const id = newTab(s, tab.dev, tab.slot);
  boot(s, s.tabs[id]);
}

function sendProbes(s, tab, D, touched) {
  if (!FIX.orphanProbe || !D.side.user) return;
  for (const [, rr] of recsOf(tab, 'r')) {
    if (rr.user !== D.side.user || !gone(D, rr.tie) || hasMarker(tab, rr.tie)) continue;
    if (FIX.probeFaithful && touched && !touched.has(rr.rid)) continue;
    const attach = FIX.probeAttach && !FIX.probeFaithful;
    const items = linkRecs(tab, rr.tie).filter(([, r]) => attach ? r.state === 'active' : r.state !== 'deleting').map(([, r]) => ({ id: r.id, secret: r.secret }));
    if (items.length) send(s, tab, 'probe', { rid: rr.rid, tie: rr.tie, user: D.side.user, items, lin: null });
  }
}

function boot(s, tab) {
  const D = s.devices[tab.dev];
  ageSweep(s, tab);
  for (const [k, r] of recsOf(tab, 'i')) {
    if (gone(D, r.tie)) deleteFor(s, tab, r.tie, r.user, r.rid);
    else if (FIX.intentLiveness) {
      const w = s.tabs[r.tab];
      if (w && w.alive) continue;
      if (FIX.savedLock && D.orphans.some(o => o.tie === r.tie)) continue;
      lsWrite(s, tab, k, null);
    } else lsWrite(s, tab, k, null);
  }
  dropRevived(s, tab, D);
  sendDeleting(s, tab);
  if (FIX.sweep) sweepMarked(s, tab);
  for (const [k, r] of recsOf(tab, 'l')) {
    if (r.state === 'deleting' || !gone(D, r.tie) || hasMarker(tab, r.tie)) continue;
    if (FIX.orphanProbe && allRecs(tab)['r:' + r.tie]) continue;
    markMemLost(s, D, r.tie);
    lsWrite(s, tab, k, null);
  }
  if (FIX.markerBootDrop) for (const [k, r] of recsOf(tab, 'd')) if (gone(D, r.tie) && !linkRecs(tab, r.tie).length) lsWrite(s, tab, k, null);
  if (FIX.probeFaithful || FIX.probeAttach) sendProbes(s, tab, D, null);
}

// ---------- sync ----------
function tiesFor(D, rid) { const a = Object.keys(D.side.alias).filter(t => D.side.alias[t] === rid); return a.length ? a : [rid]; }
// p records: the accepted push of this device's own tombstone always writes; a pull writes only when none exists (rev 10)
// ghost (rev 12, W1): this device pressed Delete on key, no reply to an accepted tombstone push of key reached it since,
// and a server un-delete (another device's revival) came after that Delete
function revivedSinceOwnDelete(s, dev, key) {
  const seen = (s.ghost.ownTomb && s.ghost.ownTomb[dev + '|' + key]) || 0; // how many of this device's Deletes of key a reply has covered
  const dels = [];
  for (const e of Object.values(s.ghost.ev)) e.forEach((d, i) => { if (d.kind === 'delete' && d.dev === dev && d.rid === key) dels.push({ at: d.at, revived: e.slice(i + 1).some(x => x.kind === 'undelete' && x.rid === key) }); });
  dels.sort((x, y) => x.at - y.at);
  return dels.some((d, i) => i >= seen && d.revived);
}
function ownDeletes(s, dev, key) { return Object.values(s.ghost.ev).reduce((n, e) => n + e.filter(d => d.kind === 'delete' && d.dev === dev && d.rid === key).length, 0); }
function markOwnTomb(s, dev, key) { (s.ghost.ownTomb = s.ghost.ownTomb || {})[dev + '|' + key] = ownDeletes(s, dev, key); }
function writeP(s, tab, u, rid, row, ties, own) {
  const key = 'p:' + u + ':' + rid;
  if (!own && !FIX.pullOverwritesP && allRecs(tab)[key]) return;
  const lk = s.ghost.lostKey && s.ghost.lostKey[tab.dev + '|' + sk(u, rid)];
  // ghost X8 tag on a pull-observed record. Rev 12 (W1): any pull-observed tombstone taken after another device revived the scale
  // this device deleted (lost or discarded reply, conflicting push, or no push at all). Rev 11's narrower tag (own lost reply) is x8Narrow.
  const lost = own || !row ? 0 : (FIX.x8Narrow ? (lk !== undefined && row.delAt !== lk ? 1 : 0) : (revivedSinceOwnDelete(s, tab.dev, sk(u, rid)) ? 1 : 0));
  const rec = { user: u, rid, rev: row ? row.rev : null, delAt: row && (own || FIX.pullDeletedAt) ? row.delAt : null, ties };
  if (lost) rec.x8 = 1;
  lsWrite(s, tab, key, rec);
}
function dropRevived(s, tab, D) {
  if (!D.side.user || !FIX.dropRevival) return;
  for (const [k, r] of recsOf(tab, 's')) {
    if (r.user !== D.side.user) continue;
    // R8: the rids the deleted tie stands for: its alias in the current sidecar, and the rid of the p record listing it
    if (Object.keys(D.idb.entries).some(t => remoteOf(D, t) === r.rid)) lsWrite(s, tab, k, null);
  }
  for (const [k, p] of recsOf(tab, 'p')) if (p.user === D.side.user && Object.keys(D.idb.entries).some(t => remoteOf(D, t) === p.rid)) lsWrite(s, tab, k, null);
}
function hasPendingTomb(s, D) {
  const u = D.side.user;
  return Object.keys(D.side.base).some(rid => !Object.keys(D.idb.entries).some(t => remoteOf(D, t) === rid) && s.server.saved[sk(u, rid)] && s.server.saved[sk(u, rid)].rev === D.side.base[rid]);
}
function lockTab(s, dev) { const id = s.devices[dev].tabIds[0]; return s.tabs[id]; }

function pull(s, dev) {
  const D = s.devices[dev]; const u = D.side.user; if (!u) return;
  const tab = lockTab(s, dev);
  let maxRev = D.cursor;
  for (const [key, row] of Object.entries(s.server.saved)) {
    if (!key.startsWith(u + ':')) continue;
    const rid = key.slice(u.length + 1);
    if (row.rev > D.cursor) D.touched.push(rid);
    if (row.rev > maxRev) maxRev = row.rev;
    const ties = Object.keys(D.idb.entries).filter(t => remoteOf(D, t) === rid);
    if (ties.length) {
      const t = ties[0];
      if (row.deleted) {
        if (inBase(D, rid)) {
          if (D.idb.entries[t].dirty) { D.side.base[rid] = row.rev; /* tomb-keep */ }
          else {
            if (FIX.orphanProbe) lsWrite(s, tab, 'r:' + t, { tie: t, rid, user: u, day: s.day });
            writeP(s, tab, u, rid, row, tiesFor(D, rid));
            markLeft(s, D, t); delete D.idb.entries[t]; delete D.side.base[rid];
          }
        }
      } else if (!inBase(D, rid) || D.side.base[rid] < row.rev) { if (!D.idb.entries[t].dirty) D.side.base[rid] = row.rev; }
    } else if (!row.deleted) {
      if (inBase(D, rid) && D.side.base[rid] >= row.rev) continue;
      lev(s, row.lin, 'revive', dev, sk(u, rid)); // sync gives the scale back to this device: undoes this device's Delete of the same key
      const cand = Object.keys(D.idb.entries).find(t => s.tieLin[t].slice(0, 2) === row.lin.slice(0, 2) && !inBase(D, remoteOf(D, t)) && !s.server.saved[sk(u, remoteOf(D, t))]);
      if (cand) { merge(s, row.lin, s.tieLin[cand]); D.side.alias[cand] = rid; D.side.base[rid] = row.rev; D.idb.entries[cand].dirty = false; }
      else { const t = 't' + (s.nid++); addTie(s, dev, t, row.lin); D.idb.entries[t].dirty = false; D.side.alias[t] = rid; D.side.base[rid] = row.rev; }
    } else if (inBase(D, rid)) { writeP(s, tab, u, rid, row, tiesFor(D, rid)); delete D.side.base[rid]; }
    else if (recsOf(tab, 's').some(([, r]) => r.user === u && r.rid === rid)) writeP(s, tab, u, rid, row, tiesFor(D, rid)); // rev 10: a queued account delete's own rid, e.g. after a re-sign-in
  }
  D.cursor = maxRev;
  dropRevived(s, tab, D);
  tab.snap = Object.keys(D.idb.entries);
}

function push(s, dev, mode) {
  const lostDel = mode === 'lostDel', stale = mode === 'stale';
  const D = s.devices[dev]; const u = D.side.user; if (!u) return;
  const S = s.server;
  for (const t of Object.keys(D.idb.entries)) {
    const rid = remoteOf(D, t), e = D.idb.entries[t], key = sk(u, rid);
    if (!e.dirty && inBase(D, rid)) continue;
    const base = inBase(D, rid) ? D.side.base[rid] : null;
    const cur = S.saved[key];
    D.touched.push(rid);
    if (!cur) { if (base !== null) continue; S.saved[key] = { deleted: false, rev: ++S.srev, lin: s.tieLin[t], delAt: null }; }
    else if (base === null && !cur.deleted) continue;
    else if (base !== null && base !== cur.rev) continue;
    else { if (cur.deleted) lev(s, cur.lin, 'undelete', null, key); cur.deleted = false; cur.delAt = null; cur.rev = ++S.srev; }
    D.side.base[rid] = S.saved[key].rev; e.dirty = false;
  }
  for (const rid of Object.keys(D.side.base)) {
    if (Object.keys(D.idb.entries).some(t => remoteOf(D, t) === rid)) continue;
    const key = sk(u, rid), cur = S.saved[key];
    D.touched.push(rid);
    if (!cur) { writeP(s, lockTab(s, dev), u, rid, null, tiesFor(D, rid), true); delete D.side.base[rid]; continue; }
    if (D.side.base[rid] !== cur.rev) continue;
    if (cur.deleted) lev(s, cur.lin, 'redelete', dev, key); else cur.delAt = s.clock;
    cur.deleted = true; cur.rev = ++S.srev;
    if (lostDel) { s.ghost.lostKey = s.ghost.lostKey || {}; s.ghost.lostKey[dev + '|' + key] = cur.delAt; continue; } // served, reply lost: base and alias stay (X1/X8)
    if (stale) { // rev 12 (W2): served, the reply arrives after the scope went stale (another tab refreshed the token, a sign-out or a switch);
      // syncPush returns at !syncStill, so settlePush never runs: base and alias stay. The reply event (sreply) may come after any other event.
      if (!FIX.replyBeforeStill) { s.ghost.lostKey = s.ghost.lostKey || {}; s.ghost.lostKey[dev + '|' + key] = cur.delAt; }
      (s.stale = s.stale || []).push({ dev, u, rid, row: { rev: cur.rev, delAt: cur.delAt, lin: cur.lin }, ties: tiesFor(D, rid) });
      continue;
    }
    markOwnTomb(s, dev, key); // ghost: the reply to this accepted tombstone push reached the device (with or without the field)
    // rev 11: the reply row {scale_id, rev, deleted_at} comes from the same server step that wrote the tombstone
    if (FIX.splitRead) lsWrite(s, lockTab(s, dev), 'p:' + u + ':' + rid, { user: u, rid, rev: cur.rev, delAt: 'PENDING', ties: tiesFor(D, rid) });
    else if (FIX.replyDeletedAt) writeP(s, lockTab(s, dev), u, rid, cur, tiesFor(D, rid), true);
    // without the field (known-bad / a server not yet migrated) no p record is written here; the pull-observed one is the fallback
    delete D.side.base[rid];
    for (const [t, r] of Object.entries(D.side.alias)) if (r === rid) delete D.side.alias[t];
  }
}

function sendScaleDeletes(s, tab, D) {
  for (const [k, r] of recsOf(tab, 's')) {
    if (r.user !== D.side.user) continue;
    const p = pFor(tab, r);
    if (!p || p.delAt === 'PENDING') continue;
    if (Object.keys(D.idb.entries).some(t => remoteOf(D, t) === p.rid)) { lsWrite(s, tab, k, null); continue; }
    if (!inBase(D, p.rid)) send(s, tab, 'sdel', { user: r.user, rid: p.rid, rev: p.rev, delAt: FIX.dateRoundTrip && p.delAt != null ? p.delAt + 0.5 : p.delAt, key: k, x8: p.x8 || 0 });
  }
}

function hook(s, dev) {
  const D = s.devices[dev];
  const tab = lockTab(s, dev);
  flushMem(s, tab);
  ageSweep(s, tab);
  const touched = new Set(D.touched);
  cleanIntents(s, tab);
  for (const t of tab.snap) if (touched.has(remoteOf(D, t))) settle(s, tab, t);
  for (const t of [...tab.retry]) if (!FIX.retryOnTouchOnly || touched.has(remoteOf(D, t))) { tab.retry = tab.retry.filter(x => x !== t); settle(s, tab, t); }
  if (FIX.hookDropRevived) dropRevived(s, tab, D);
  if (FIX.splitRead && D.side.user) for (const [k, p] of recsOf(tab, 'p')) if (p.delAt === 'PENDING' && p.user === D.side.user) {
    const sv = s.server.saved[sk(p.user, p.rid)];
    if (!sv) continue;
    if (!sv.deleted) { for (const [sk2, r] of recsOf(tab, 's')) if (r.user === p.user && r.rid === p.rid) lsWrite(s, tab, sk2, null); lsWrite(s, tab, k, null); continue; }
    lsWrite(s, tab, k, { ...p, delAt: sv.delAt }); // rev 10's read: rev equal exact; rev moved and deleted: take it (rev 10 X6)
  }
  sendScaleDeletes(s, tab, D);
  sendDeleting(s, tab);
  if (FIX.sweep) sweepMarked(s, tab);
  sendProbes(s, tab, D, FIX.probeFaithful ? touched : null);
  D.touched = [];
}

// ---------- events ----------
function enabled(s, cfg) {
  const ev = [];
  for (const tab of Object.values(s.tabs)) {
    if (!tab.alive) continue;
    const D = s.devices[tab.dev];
    for (const t of tab.snap) {
      ev.push(['settle', tab.id, t]);
      if (live(D, t) && !tab.pendDel.includes(t) && s.budget.del < cfg.maxDel) ev.push(['delete', tab.id, t]);
      if (s.kind === 'builtin' && live(D, t) && s.budget.reset < 1) ev.push(['reset', tab.id, t]);
      if (live(D, t) && s.budget.edit < cfg.maxEdit) ev.push(['edit', tab.id, t]);
    }
    for (const t of tab.queued) ev.push(['fire', tab.id, t]);
    if (tab.commits.length) {
      for (const o of ['okPub', 'okUnpub', 'landedNotOk', 'notLanded', 'landedCrash']) ev.push(['commit', tab.id, o]);
      if (cfg.orphan && s.budget.crashPending < 1) ev.push(['commit', tab.id, 'crashPending']);
    }
    if (tab.snap.join() !== Object.keys(D.idb.entries).join()) ev.push(['refresh', tab.id]);
    if (JSON.stringify(tab.cache) !== JSON.stringify(D.central)) ev.push(['lssync', tab.id]);
    if (s.budget.reloads < cfg.maxReload) ev.push(['reload', tab.id]);
  }
  s.net.forEach((r, i) => { for (const m of ['ok', 'lost', 'drop']) ev.push(['net', i, m]); });
  for (const [name, D] of Object.entries(s.devices)) {
    if (D.side.user) { ev.push(['pull', name]); ev.push(['push', name]); if (cfg.lostReply && s.budget.lost < 1 && hasPendingTomb(s, D)) ev.push(['push', name, 'lostDel']); if (cfg.staleReply && !s.budget.stale && hasPendingTomb(s, D)) ev.push(['push', name, 'stale']); }
    if (s.stale && s.stale.some(x => x.dev === name)) ev.push(['sreply', name]);
    ev.push(['hook', name]);
    if (!D.side.user && !s.budget.signIn[name] && cfg.signIn) ev.push(['signin', name]);
    if (D.side.user && !s.budget.signOut[name] && cfg.signOut) ev.push(['signout', name]);
    if (cfg.twin && name !== Object.keys(s.devices)[0] && s.budget.twin < 1) ev.push(['twin', name]);
    if (cfg.full && !D.full && s.budget.fill < 1) ev.push(['fill', name]);
    if (D.full) ev.push(['unfill', name]);
    if (D.orphans.length) { ev.push(['orphan', name, 'land']); ev.push(['orphan', name, 'abort']); }
  }
  if (s.budget.wait < (cfg.maxWait || 0)) ev.push(['wait']);
  return ev;
}

function apply(s, e) {
  s.clock++;
  const [k, a, b] = e;
  const tab = s.tabs[a];
  switch (k) {
    case 'settle': settle(s, tab, b); break;
    case 'fire': fire(s, tab, b); break;
    case 'delete': deleteStart(s, tab, b); break;
    case 'commit': commitResolve(s, tab, b); break;
    case 'reset': {
      const D = s.devices[tab.dev]; markLeft(s, D, b); delete D.idb.entries[b]; s.ghost.resetTies = s.ghost.resetTies || {}; s.ghost.resetTies[b] = 1; tab.snap = tab.snap.filter(x => x !== b);
      lev(s, s.tieLin[b], 'reset'); s.budget.reset++; break;
    }
    case 'edit': s.devices[tab.dev].idb.entries[b].dirty = true; s.budget.edit++; settle(s, tab, b); break;
    case 'refresh': tab.snap = Object.keys(s.devices[tab.dev].idb.entries); break;
    case 'lssync': tab.cache = clone(s.devices[tab.dev].central); break;
    case 'reload': s.budget.reloads++; reload(s, tab); break;
    case 'net': {
      const req = s.net.splice(a, 1)[0];
      if (b === 'drop') { reply(s, req, null); break; }
      const res = serve(s, req);
      reply(s, req, b === 'ok' ? res : null);
      break;
    }
    case 'pull': pull(s, a); break;
    case 'push': if (b === 'lostDel') s.budget.lost++; if (b === 'stale') s.budget.stale = 1; push(s, a, b); break;
    case 'sreply': { // rev 12 (W2): the stale reply's p record, keyed by the request's (scope's) user, whatever the sidecar holds now
      const mine = s.stale.filter(x => x.dev === a); s.stale = s.stale.filter(x => x.dev !== a); if (!s.stale.length) delete s.stale;
      if (FIX.replyBeforeStill) for (const x of mine) { markOwnTomb(s, a, sk(x.u, x.rid)); writeP(s, lockTab(s, a), x.u, x.rid, x.row, x.ties, true); }
      break;
    }
    case 'hook': hook(s, a); break;
    case 'signin': s.devices[a].side = { user: s.signInAs, base: {}, alias: {} }; s.devices[a].cursor = 0; s.budget.signIn[a] = 1; break;
    case 'signout': {
      {
        const lt = lockTab(s, a), D = s.devices[a];
        if (lt && lt.alive) {
          // rev 10: before the sidecar goes, every intent of a gone tie is promoted, so its account delete names this user
          if (FIX.signOutPromote) lt.cache = clone(D.central); // X7: sign-out reads the shared store after cross-tab propagation
          if (FIX.signOutPromote) for (const [, r] of recsOf(lt, 'i')) if (gone(D, r.tie) && !(FIX.savedLock && D.orphans.some(o => o.tie === r.tie))) deleteFor(s, lt, r.tie, r.user, r.rid);
          if (FIX.signOutFlush) sendScaleDeletes(s, lt, D);
        }
      }
      s.devices[a].side = { user: null, base: {}, alias: {} }; s.devices[a].cursor = 0; s.devices[a].touched = []; s.budget.signOut[a] = 1; break;
    }
    case 'twin': { const t = 'w' + (s.nid++); addTie(s, a, t, 'S0w'); lev(s, 'S0w', 'create'); s.budget.twin++; break; }
    case 'fill': s.devices[a].full = true; s.budget.fill++; break;
    case 'unfill': s.devices[a].full = false; break;
    case 'orphan': orphanResolve(s, a, b === 'land'); break;
    case 'wait': s.day += 31; s.budget.wait++; break;
  }
}

// ---------- quiescence ----------
function drain(s) {
  for (const name of Object.keys(s.devices)) if (s.stale && s.stale.some(x => x.dev === name)) apply(s, ['sreply', name]);
  for (const name of Object.keys(s.devices)) { while (s.devices[name].orphans.length) apply(s, ['orphan', name, 'land']); s.devices[name].full = false; }
  for (const tab of Object.values(s.tabs)) if (tab.alive) flushMem(s, tab);
  for (let round = 0; round < 8; round++) {
    let guard = 0;
    while (s.net.length && guard++ < 500) apply(s, ['net', 0, 'ok']);
    for (const tab of Object.values(s.tabs)) if (tab.alive) while (tab.commits.length) apply(s, ['commit', tab.id, 'okPub']);
    for (const tab of Object.values(s.tabs)) if (tab.alive) { apply(s, ['refresh', tab.id]); apply(s, ['lssync', tab.id]); }
    if (round === 0 && DRAIN.reboot) for (const tab of Object.values(s.tabs)) if (tab.alive) reload(s, tab);
    for (const name of Object.keys(s.devices)) { apply(s, ['pull', name]); apply(s, ['push', name]); }
    while (s.net.length && guard++ < 1000) apply(s, ['net', 0, 'ok']);
    for (const name of Object.keys(s.devices)) { apply(s, ['pull', name]); apply(s, ['hook', name]); }
    for (const tab of Object.values(s.tabs)) if (tab.alive) { apply(s, ['lssync', tab.id]); apply(s, ['refresh', tab.id]); for (const t of tab.snap) { settle(s, tab, t); fire(s, tab, t); } }
    for (const tab of Object.values(s.tabs)) if (tab.alive) { cleanIntents(s, tab); if (FIX.sweep) sweepMarked(s, tab); sendDeleting(s, tab); }
  }
  while (s.net.length) apply(s, ['net', 0, 'ok']);
}

function linMatch(s, t, lin) { return t && s.tieLin[t] && root(s, s.tieLin[t]) === root(s, lin); }
function memLostRow(s, r) { return Object.keys(s.ghost.memLost).some(t => t === r.tie || linMatch(s, t, r.lin)); }
function x3(s, r, user) {
  return Object.values(s.devices).some(D => Object.entries(D.central).some(([k, v]) => k.startsWith('s:') && D.side.user !== v.user && (!user || v.user === user) && linMatch(s, v.tie, r.lin)));
}

function checkI1(s) {
  if (s.ghost.viol) return s.ghost.viol;
  const anyLive = lin => Object.values(s.devices).some(D => Object.keys(D.idb.entries).some(t => root(s, s.tieLin[t]) === root(s, lin))) ||
    Object.values(s.server.saved).some(v => root(s, v.lin) === root(s, lin) && !v.deleted);
  for (const r of Object.values(s.server.rows)) {
    if (!r.live) continue;
    if (memLostRow(s, r)) continue; // X5: delete-path records only in the memory of a tab that died with storage refusing writes
    if (r.tie && tieDeleted(s, r.tie)) return { inv: 'I1a', why: 'row minted by an explicitly deleted tie is live', row: clone(r) };
    if (!r.owner) {
      if (!deleteStands(s, r.lin) || anyLive(r.lin)) continue;
      if (r.tie && s.ghost.resetTies && s.ghost.resetTies[r.tie]) continue; // X4 (D5)
      const holders = Object.values(s.devices).filter(D => Object.entries(D.central).some(([k, v]) => k === 'ALL' ? Object.values(v).some(x => x.id === r.id) : v && v.id === r.id));
      // X2: every holder is signed out, or signed into another account than the one whose sync removed the tie
      if (holders.length && holders.every(D => !D.side.user || !Object.entries(D.central).some(([k, v]) => k === 'r:' + r.tie && v.user === D.side.user))) continue;
      if (FIX.x3OnI1b && x3(s, r)) continue; // rev 10 applied X3 here; rev 11 (V6) does not
      return { inv: 'I1b', why: 'unadopted live row of a scale whose explicit Delete stood', row: clone(r) };
    }
    const key = sk(r.owner, r.scale), sv = s.server.saved[key];
    if (!sv || !sv.deleted || !deleteStandsKey(s, key)) continue;
    if (Object.values(s.devices).some(D => D.side.user === r.owner && Object.keys(D.idb.entries).some(t => remoteOf(D, t) === r.scale))) continue;
    if (x3(s, r, r.owner)) continue; // X3
    return { inv: 'I1c', why: 'account row of a deleted scale whose explicit Delete stood', row: clone(r) };
  }
  return null;
}

module.exports = { setExemptX8Off: v => { EXEMPT_X8_OFF = !!v; }, initState, enabled, apply, drain, checkI1, clone, DEFAULT_FIX, setFix: f => { FIX = { ...DEFAULT_FIX, ...f }; }, setDrain: d => { DRAIN = { reboot: true, ...d }; } };

// ---------- explorer (rev 12 scratch run.js, receipts.js and shrink.js, appended unchanged; the model above is byte-identical to model.js) ----------
const CONFIGS = {
  twoTabs:   { kind: 'custom', devices: [{ name: 'A', tabs: 2, signedIn: false }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: true, signOut: true, twin: false },
  twoDev:    { kind: 'custom', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 2, maxEdit: 2, maxReload: 1, signIn: true, signOut: true, twin: true },
  builtin:   { kind: 'builtin', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: false, signOut: false, twin: false },
  full:      { kind: 'custom', devices: [{ name: 'A', tabs: 2, signedIn: false }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 2, maxEdit: 2, maxReload: 2, signIn: true, signOut: true, twin: true },
  clock:     { kind: 'builtin', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: true, signOut: true, twin: false, maxWait: 1 },
  switch:    { kind: 'custom', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 2, maxEdit: 1, maxReload: 1, signIn: true, signOut: true, twin: false, signInAs: 'V' },
  clockDev:  { kind: 'custom', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: false, signOut: false, twin: true, maxWait: 1 },
  store:     { kind: 'custom', devices: [{ name: 'A', tabs: 2, signedIn: false }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: true, signOut: true, twin: false, cap: 4, full: true, orphan: true },
  // rev 11: the builtin and twoDev configurations plus one push whose accepted tombstone reply is lost (X1, X8)
  lost:      { kind: 'builtin', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: false, signOut: false, twin: false, lostReply: true },
  lostDev:   { kind: 'custom', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 2, maxEdit: 2, maxReload: 1, signIn: true, signOut: true, twin: true, lostReply: true },
  // rev 12 (W1): three devices on one account, the reviewer's configuration (no lost reply)
  three:     { kind: 'builtin', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }, { name: 'C', tabs: 1, signedIn: true }], maxDel: 2, maxEdit: 1, maxReload: 1, signIn: false, signOut: false, twin: false },
  // rev 12 (W2): edited built-in, two devices, sign-out and sign-in as another account (V), plus one tombstone push whose reply arrives after the scope went stale
  stale:     { kind: 'builtin', devices: [{ name: 'A', tabs: 1, signedIn: true }, { name: 'B', tabs: 1, signedIn: true }], maxDel: 1, maxEdit: 1, maxReload: 1, signIn: true, signOut: true, twin: false, signInAs: 'V', staleReply: true }
};
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
function random(cfgName, traces, depth, seed) {
  const cfg = CONFIGS[cfgName]; const r = rng(seed); let x8 = 0;
  for (let i = 0; i < traces; i++) {
    let s = initState(cfg); const trace = [];
    for (let d = 0; d < depth; d++) {
      const ev = enabled(s, cfg); if (!ev.length) break;
      const e = ev[Math.floor(r() * ev.length)]; trace.push(e); apply(s, e);
      if (s.ghost.viol) return { cx: s.ghost.viol, trace, i };
    }
    drain(s); const v = checkI1(s);
    if (v) return { cx: v, trace, i };
    if (s.ghost.x8) x8++;
  }
  return { cx: null, n: traces, x8 };
}
function exhaustive(cfgName, depth, cap) {
  const cfg = CONFIGS[cfgName]; const shards = Array.from({ length: 64 }, () => new Map()); let states = 0, leaves = 0, x8 = 0;
  const stack = [[initState(cfg), [], 0]];
  while (stack.length) {
    const [s, trace, d] = stack.pop();
    const key = JSON.stringify([s.server, s.devices, s.tabs, s.net.map(n => [n.kind, n.args, n.tab]), s.budget, s.ghost.ev, s.ghost.memLost, s.ghost.lostKey, s.day, s.stale, s.ghost.ownTomb]);
    const h = require("crypto").createHash('md5').update(key).digest('base64').slice(0, 16); const seen = shards[h.charCodeAt(0) & 63]; const prev = seen.get(h); if (prev !== undefined && prev <= d) continue; seen.set(h, d); states++; if (process.env.PROG && states % 500000 === 0) process.stderr.write(`${cfgName} d${depth} ${states} states ${Math.round(process.uptime())}s\n`);
    if (states > cap) return { cx: null, states, leaves, x8, truncated: true };
    const t = clone(s); drain(t); leaves++; if (t.ghost.x8) x8++;
    const v = checkI1(t); if (v) return { cx: v, trace, states };
    if (d >= depth) continue;
    for (const e of enabled(s, cfg)) { const n = clone(s); apply(n, e); if (n.ghost.viol) return { cx: n.ghost.viol, trace: trace.concat([e]), states }; stack.push([n, trace.concat([e]), d + 1]); }
  }
  return { cx: null, states, leaves, x8 };
}
const BADS = {
  marker: { marker: false }, markerBootDrop: { markerBootDrop: true }, perKey: { perKey: false }, sweep: { sweep: false },
  intentLiveness: { intentLiveness: false }, notOkFreshRead: { notOkFreshRead: false }, orphanProbe: { orphanProbe: false },
  keepAdopted: { keepAdopted: false }, revCheck: { revCheck: false }, ruleLandCheck: { ruleL: false, revCheck: false },
  cmpRev: { cmp: 'rev' }, ageDropS: { ageDrop: 's' }, ageDropR: { ageDrop: 'r' }, sCap1: { sCap: 1 },
  probeRev9: { probeFaithful: true }, deletePathBudgeted: { deletePathBudgeted: true }, noMemFallback: { memFallback: false },
  noSavedLock: { savedLock: false }, noSignOutPromote: { signOutPromote: false }, noDropRevival: { dropRevival: false },
  pullOverwritesP: { pullOverwritesP: true }, noSignOutFlush: { signOutFlush: false }, guardOnlyAtSchedule: { guardAtSend: false },
  ruleGOld: { ruleGLive: false }, ruleLOff: { ruleL: false }, noProbeReserve: { probeReserve: false },
  noReplyField: { replyDeletedAt: false }, splitRead: { splitRead: true }, pullNoDeletedAt: { pullDeletedAt: false }, dateRoundTrip: { dateRoundTrip: true },
  x8Narrow: { x8Narrow: true }, noEarlyReply: { replyBeforeStill: false }
};
function runTrace(cfg, trace) {
  const s = initState(cfg);
  for (const e of trace) { if (!enabled(s, cfg).some(x => JSON.stringify(x) === JSON.stringify(e))) return { bad: true }; apply(s, e); if (s.ghost.viol) return { cx: s.ghost.viol, s }; }
  drain(s); const v = checkI1(s); return { cx: v, s };
}
const LOAD_BEARING_EXCLUDED = ["noSignOutFlush", "guardOnlyAtSchedule", "ruleGOld", "ruleLOff"];
Object.assign(module.exports, { CONFIGS, random, exhaustive, runTrace, BADS, LOAD_BEARING_EXCLUDED });
