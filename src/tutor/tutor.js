/* Tutor pilot page: owner-only chat about the D Kurd 10 layout.
 *
 * Plain script inlined by tools/build_tutor_page.py after the engine core copy,
 * the TUTOR_KURD data and TUTOR.check. It reads the app's stored sign-in
 * read-only, talks to the same-origin Function and renders every reply with
 * textContent after the engine check passes. It never writes the app's keys.
 */
var TUTOR = (typeof TUTOR !== "undefined") ? TUTOR : {};

const TUTOR_HOST = "handpan-cards-dev.pages.dev";
const TUTOR_PROJECT = "https://cknlvnxyjwcjzzrmlhum.supabase.co";

/* Server-sent-event parser. Two envelopes are known: {"response": text} and
 * {"choices":[{"delta":{"content": text}}]}. Everything else is ignored, and
 * the key set of the first unrecognised frame is kept (names only). */
TUTOR.sse = (function () {
  "use strict";

  function create() {
    var buffer = "";
    var out = { text: "", reasoning: 0, hitLength: false, done: false, unknown: null, sawFirstText: false };

    function frame(data) {
      if (data === "[DONE]") { out.done = true; return; }
      var obj;
      try { obj = JSON.parse(data); } catch (error) { return; }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
      var known = false;
      if (typeof obj.response === "string") {
        known = true;
        if (obj.response) { out.text += obj.response; out.sawFirstText = true; }
      }
      var choice = Array.isArray(obj.choices) ? obj.choices[0] : null;
      if (choice && typeof choice === "object") {
        known = true;
        var delta = choice.delta && typeof choice.delta === "object" ? choice.delta : {};
        if (typeof delta.content === "string" && delta.content) { out.text += delta.content; out.sawFirstText = true; }
        if (typeof delta.reasoning_content === "string" && delta.reasoning_content) out.reasoning++;
        if (choice.finish_reason === "length") out.hitLength = true;
      }
      if (typeof obj.reasoning_content === "string" && obj.reasoning_content) { known = true; out.reasoning++; }
      if (obj.usage) known = true;
      if (!known && out.unknown === null) out.unknown = Object.keys(obj).sort();
    }

    function line(raw) {
      var s = raw.replace(/\r$/, "");
      if (s.slice(0, 5) !== "data:") return;
      frame(s.slice(5).replace(/^ /, ""));
    }

    return {
      push: function (chunk) {
        buffer += chunk;
        var lines = buffer.split("\n");
        buffer = lines.pop();
        for (var i = 0; i < lines.length; i++) line(lines[i]);
      },
      finish: function () {
        if (buffer) line(buffer);
        buffer = "";
        return out;
      },
      peek: function () { return out; }
    };
  }

  return { create: create };
})();

(function () {
  "use strict";
  if (typeof document === "undefined") return;

  var SESSION_KEY = "hpfc.sync.v1";
  var MARK_KEY = "hpfc.tutor.v1.owner";
  var STATS_KEY = "hpfc.tutor.v1.stats";
  var STORE_KEY = "hpfc.tutor.v1." + TUTOR.check.fingerprint(TUTOR_KURD.fields);
  var MAX_STORED = 120;
  var MARGIN_MS = 30000;
  var KINDS = ["notes", "interval", "numbering", "truncated", "length"];

  var $ = function (id) { return document.getElementById(id); };
  var main = document.querySelector("main");
  var transcript = $("transcript");
  var form = document.querySelector("#composer form");
  var reply = $("reply");
  var send = $("send");
  var viewport = window.visualViewport;

  var screen = "checking";
  var probing = false;
  var stored = [];
  var loaded = false;
  var opened = false;
  var sessionOnly = false;
  var replyPending = false;
  var limitReached = false;
  var failDraft = null;
  var lastDraft = null;
  var reprobe = false;
  var failCount = 0;
  var allowance = { remaining: null, cap: null };
  var following = false;
  var composition = false;

  function make(kind, label, className) {
    var node = document.createElement(kind);
    if (label) node.textContent = label;
    if (className) node.className = className;
    return node;
  }

  /* ---- sign-in: read-only view of the app's stored session -------------- */

  function readSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || s.v !== 1 || typeof s.userId !== "string" || typeof s.access !== "string" ||
          typeof s.refresh !== "string" || s.project !== TUTOR_PROJECT) return null;
      if (s.deleting || s.refreshing) return null;
      if (!(s.accessExp > Date.now() + MARGIN_MS)) return null;
      return { access: s.access };
    } catch (error) {
      return null;
    }
  }

  /* ---- layout helpers (v10) --------------------------------------------- */

  function nearLatest() {
    return main.scrollHeight - main.scrollTop - main.clientHeight <= 2;
  }
  function pin() { main.scrollTop = main.scrollHeight; }
  function fit() {
    if (viewport && Math.abs(viewport.scale - 1) < 0.05) {
      var box = document.body.style;
      var height = Math.round(viewport.height) + "px";
      var top = Math.round(viewport.offsetTop) + "px";
      if (box.height !== height) box.height = height;
      if (box.top !== top) box.top = top;
    }
    if (following) pin();
  }
  main.addEventListener("scroll", function () { following = nearLatest(); }, { passive: true });
  ["wheel", "touchmove"].forEach(function (type) {
    main.addEventListener(type, function () { following = false; }, { passive: true });
  });
  if (viewport) ["resize", "scroll"].forEach(function (type) { viewport.addEventListener(type, fit); });
  window.addEventListener("resize", fit);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(function () { if (following) pin(); }).observe(transcript);
  }

  /* ---- screens ---------------------------------------------------------- */

  function show(id, on) { $(id).hidden = !on; }

  function showGate(name, title, text, link) {
    screen = name;
    $("gate-title").textContent = title;
    $("gate-text").textContent = text;
    show("gate-link", Boolean(link));
    show("gate", true);
    show("invalid", false);
    show("resume", false);
    show("transcript", false);
    show("composer", false);
    show("notice", false);
    fit();
  }

  var gates = {
    host: function () { showGate("host", "Not available here", "The Tutor pilot runs only on the DEV site.", false); },
    signin: function () {
      showGate("signin", "Sign in on Practice first", "Open Practice, then come back to the Tutor.", true);
    },
    owner: function () { showGate("owner", "This page is for the pilot owner", "This account is not the pilot owner.", false); },
    off: function () { showGate("off", "Tutor is off", "The Tutor is switched off for now.", false); },
    network: function () {
      showGate("network", "Couldn't reach the tutor", "Check your connection, then reload this page.", false);
    }
  };

  function showInvalid() {
    screen = "invalid";
    document.title = "Lesson unavailable · Handpan Theory";
    $("page-title").textContent = "Lesson unavailable";
    show("chat-title", false);
    show("gate", false);
    show("invalid", true);
    show("resume", false);
    show("transcript", false);
    show("composer", false);
    show("notice", false);
  }

  function showNotice(text, retry) {
    $("notice-text").textContent = text;
    show("notice-retry", Boolean(retry));
    show("notice", true);
    $("announcement").textContent = text;
    if (following || nearLatest()) pin();
  }

  function clearNotice() { show("notice", false); }

  /* ---- storage ---------------------------------------------------------- */

  function temporary() {
    sessionOnly = true;
    var note = $("storage-note");
    note.hidden = false;
    note.textContent = "Temporary session. Your replies stay only while this page is open.";
  }

  function load() {
    if (loaded) return;
    loaded = true;
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw === null) return;
      var value = JSON.parse(raw);
      var ok = value && value.v === 1 && Array.isArray(value.messages) &&
        value.messages.every(function (m, i) {
          return m && typeof m.content === "string" && m.content &&
            m.role === (i % 2 === 0 ? "user" : "assistant");
        }) && value.messages.length % 2 === 0;
      if (!ok) throw new Error("invalid record");
      stored = value.messages;
    } catch (error) {
      temporary();
      stored = [];
    }
  }

  function save() {
    if (sessionOnly) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ v: 1, messages: stored }));
    } catch (error) {
      temporary();
    }
  }

  function writeMark(on) {
    try {
      if (on) localStorage.setItem(MARK_KEY, "1");
      else localStorage.removeItem(MARK_KEY);
    } catch (error) {
      /* the mark is a convenience only */
    }
  }

  /* ---- pilot stats ------------------------------------------------------ */

  function today() { return new Date().toISOString().slice(0, 10); }

  function freshStats() {
    return { day: today(), first: [], full: [], fails: {}, unchecked: 0, reasoning: 0, unknown: null };
  }

  function loadStats() {
    try {
      var s = JSON.parse(localStorage.getItem(STATS_KEY));
      if (s && s.day === today() && Array.isArray(s.first) && Array.isArray(s.full)) {
        s.fails = s.fails && typeof s.fails === "object" ? s.fails : {};
        return s;
      }
    } catch (error) {
      /* fall through to a fresh record */
    }
    return freshStats();
  }

  function saveStats(stats) {
    try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (error) { /* stats are optional */ }
  }

  function median(list) {
    if (!list.length) return null;
    var sorted = list.slice().sort(function (a, b) { return a - b; });
    var mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function seconds(ms) { return ms === null ? "none yet" : (ms / 1000).toFixed(1) + " s"; }

  function paintStats() {
    var stats = loadStats();
    var parts = [];
    if (allowance.cap !== null) parts.push("Turns today " + (allowance.cap - allowance.remaining) + " of " + allowance.cap);
    parts.push("first word " + seconds(median(stats.first)));
    parts.push("full reply " + seconds(median(stats.full)));
    var failed = KINDS.filter(function (k) { return stats.fails[k]; })
      .map(function (k) { return k + " " + stats.fails[k]; });
    parts.push("failed checks " + (failed.length ? failed.join(", ") : "none"));
    parts.push("unchecked mentions " + stats.unchecked);
    parts.push("reasoning frames " + stats.reasoning);
    var line = $("stats");
    line.textContent = parts.join(" · ");
    line.hidden = false;
  }

  /* ---- transcript ------------------------------------------------------- */

  function turn(speaker) {
    var item = make("li", "", speaker === "You" ? "turn user" : "turn");
    item.append(make("span", speaker, "speaker"));
    return item;
  }

  function lastProbe() {
    for (var i = stored.length - 1; i >= 0; i--) {
      if (stored[i].role === "assistant") return TUTOR.check.probeOf(stored[i].content);
    }
    return null;
  }

  function repaint() {
    var intro = turn("Tutor");
    intro.append(make("p", "Ask anything about D Kurd 10, or write \u201cstart\u201d and the tutor opens with a question."));
    transcript.replaceChildren(intro);
    var newest = -1;
    stored.forEach(function (m, i) { if (m.role === "assistant") newest = i; });
    stored.forEach(function (m, i) {
      if (m.role === "user") {
        var learner = turn("You");
        learner.append(make("p", m.content));
        transcript.append(learner);
        return;
      }
      var coach = turn("Tutor");
      var probe = TUTOR.check.probeOf(m.content);
      var lines = TUTOR.check.stripEmphasis(m.content).split("\n").map(function (l) { return l.trim(); });
      var at = probe ? lines.lastIndexOf(probe.text) : -1;
      lines.forEach(function (text, j) {
        if (!text) return;
        var p = make("p", text, j === at ? "question" : "");
        if (j === at && i === newest) p.id = "pending-question";
        coach.append(p);
      });
      transcript.append(coach);
    });
  }

  function citedChord() {
    var re = /(?<![A-Za-z0-9])([A-G][^\s,.;:!?()]*)\s+(?:power\s+chord|chord|card)(?![A-Za-z0-9])/gi;
    for (var i = stored.length - 1; i >= 0; i--) {
      if (stored[i].role !== "assistant") continue;
      var found = null;
      var m;
      re.lastIndex = 0;
      while ((m = re.exec(stored[i].content))) {
        var label = m[1].replace(/\u266d/g, "b").replace(/\u266f/g, "#");
        if (TUTOR_KURD.labels.indexOf(label) >= 0) found = label;
      }
      if (found) return found;
    }
    return null;
  }

  function paintResume() {
    var resume = stored.length > 0 && !opened;
    show("resume", resume);
    show("transcript", !resume);
    show("composer", !resume);
    if (resume) {
      var chord = citedChord();
      var probe = lastProbe();
      $("resume-topic").textContent = chord ? chord + " chord" : TUTOR_KURD.name;
      $("resume-question").textContent = probe ? probe.text : "Ask anything about " + TUTOR_KURD.name + ".";
    }
    fit();
  }

  function pendingNumber() {
    var probe = lastProbe();
    return probe ? probe.number : 0;
  }

  function syncSend() {
    reply.disabled = limitReached;
    send.disabled = limitReached || replyPending || !reply.value.trim();
  }

  function limitNotice() {
    limitReached = true;
    syncSend();
    showNotice("Today's tutor limit is used. It resets at 00:00 UTC.", false);
  }

  /* ---- owner check ------------------------------------------------------ */

  function openChat() {
    screen = "chat";
    show("gate", false);
    show("invalid", false);
    document.title = "Tutor D Kurd 10 \u00b7 Handpan Theory";
    load();
    repaint();
    paintResume();
    syncSend();
    paintStats();
    if (allowance.remaining === 0) limitNotice();
    if (!document.getElementById("resume").hidden) return;
    following = true;
    fit();
  }

  function validMe(body) {
    return body && Number.isInteger(body.remaining) && Number.isInteger(body.cap) && typeof body.resetsAt === "string";
  }

  async function start() {
    if (probing) return;
    probing = true;
    try {
      var session = readSession();
      if (!session) { gates.signin(); return; }
      var res;
      try {
        res = await fetch("/api/tutor/me", { headers: { Authorization: "Bearer " + session.access }, cache: "no-store" });
      } catch (error) {
        gates.network();
        return;
      }
      if (res.status === 401) { gates.signin(); return; }
      if (res.status === 403) { writeMark(false); gates.owner(); return; }
      if (res.status === 404) { gates.off(); return; }
      var body = null;
      if (res.status === 200) {
        try { body = await res.json(); } catch (error) { body = null; }
      }
      if (!validMe(body)) { gates.network(); return; }
      allowance = { remaining: Math.max(0, body.remaining), cap: body.cap };
      writeMark(true);
      if (location.search.length > 1) { showInvalid(); return; }
      openChat();
    } catch (error) {
      gates.network();
    } finally {
      probing = false;
      if (reprobe) { reprobe = false; recheck(); }
    }
  }

  function again() {
    if (probing) { reprobe = true; return; }
    if (screen === "signin" || screen === "network") start();
  }

  function signedOut() {
    if (screen !== "chat" || replyPending || readSession()) return false;
    gates.signin();
    return true;
  }

  function recheck() {
    if (!signedOut()) again();
  }

  /* ---- a turn ----------------------------------------------------------- */

  function showWaiting(value) {
    var pendingQuestion = $("pending-question");
    if (pendingQuestion) pendingQuestion.removeAttribute("id");
    var learner = turn("You");
    learner.append(make("p", value));
    var typing = turn("Tutor");
    typing.id = "tutor-typing";
    var dots = make("span", "", "tutor-dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(make("i"), make("i"), make("i"));
    typing.append(dots);
    transcript.append(learner, typing);
    $("announcement").textContent = "Tutor is preparing a reply.";
  }

  function recordStats(update) {
    var stats = loadStats();
    update(stats);
    saveStats(stats);
  }

  function fail(kind, value) {
    recordStats(function (s) { s.fails[kind] = (s.fails[kind] || 0) + 1; });
    if (failDraft !== value) { failDraft = value; failCount = 0; }
    failCount++;
    reply.value = value;
    repaint();
    var giveUp = failCount >= 2;
    showNotice(giveUp ? "Couldn't get a checked reply. Try rephrasing." : "That reply didn't pass the note check.", !giveUp);
    paintStats();
  }

  function problem(text, value) {
    reply.value = value;
    repaint();
    showNotice(text, true);
  }

  function commit(value, text) {
    stored.push({ role: "user", content: value }, { role: "assistant", content: text });
    while (stored.length > MAX_STORED) stored.splice(0, 2);
    save();
    failDraft = null;
    lastDraft = null;
    failCount = 0;
    reply.value = "";
    repaint();
    clearNotice();
    $("announcement").textContent = text;
    if (following) pin();
  }

  async function sendTurn(value) {
    var session = readSession();
    if (!session) { reply.value = value; gates.signin(); return; }
    replyPending = true;
    lastDraft = value;
    clearNotice();
    opened = true;
    reply.value = "";
    syncSend();
    following = nearLatest() || following;
    showWaiting(value);
    if (following) pin();
    var started = performance.now();
    var res;
    try {
      res = await fetch("/api/tutor/turn", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.access, "Content-Type": "application/json" },
        body: JSON.stringify({ scale: "kurd", pending: pendingNumber(), messages: TUTOR.check.selectMessages(stored, value) }),
        cache: "no-store"
      });
    } catch (error) {
      replyPending = false;
      syncSend();
      problem("Couldn't reach the tutor. Try again.", value);
      return;
    }
    try {
      await finishTurn(res, value, started);
    } catch (error) {
      problem("Couldn't reach the tutor. Try again.", value);
    } finally {
      replyPending = false;
      syncSend();
      signedOut();
    }
  }

  async function finishTurn(res, value, started) {
    if (res.status === 401) { reply.value = value; repaint(); gates.signin(); return; }
    if (res.status === 403) { writeMark(false); reply.value = value; gates.owner(); return; }
    if (res.status === 404) { reply.value = value; gates.off(); return; }
    if (res.status === 429) {
      reply.value = value;
      repaint();
      allowance.remaining = 0;
      paintStats();
      limitNotice();
      return;
    }
    if (res.status !== 200) { problem("Couldn't reach the tutor. Try again.", value); return; }
    var parser = TUTOR.sse.create();
    var decoder = new TextDecoder();
    var first = null;
    if (res.body && typeof res.body.getReader === "function") {
      var reader = res.body.getReader();
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        parser.push(decoder.decode(chunk.value, { stream: true }));
        if (first === null && parser.peek().sawFirstText) first = performance.now() - started;
      }
      parser.push(decoder.decode());
    } else {
      parser.push(await res.text());
    }
    var out = parser.finish();
    var elapsed = performance.now() - started;
    if (allowance.cap !== null) allowance.remaining = Math.max(0, allowance.remaining - 1);
    recordStats(function (s) {
      if (first !== null) s.first.push(Math.round(first));
      s.full.push(Math.round(elapsed));
      s.reasoning += out.reasoning;
      if (!out.text && out.unknown && !s.unknown) s.unknown = out.unknown;
    });
    if (!out.text.trim()) {
      problem("No reply came through. Try again.", value);
      paintStats();
      return;
    }
    var verdict = TUTOR.check.check(out.text, TUTOR_KURD.fields, pendingNumber(), out.hitLength);
    recordStats(function (s) { s.unchecked += verdict.unchecked; });
    if (!verdict.ok) { fail(verdict.kind, value); return; }
    commit(value, out.text);
    paintStats();
  }

  /* ---- events ----------------------------------------------------------- */

  reply.addEventListener("input", syncSend);
  reply.addEventListener("compositionstart", function () { composition = true; });
  reply.addEventListener("compositionend", function () { composition = false; });
  reply.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || composition || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) form.requestSubmit(send);
  });
  reply.addEventListener("focus", function () {
    if (!stored.length || nearLatest()) following = true;
    fit();
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var value = reply.value.trim();
    if (!value || replyPending || limitReached) return;
    sendTurn(value);
  });

  $("notice-retry").addEventListener("click", function () {
    var value = lastDraft !== null ? lastDraft : reply.value.trim();
    if (!value || replyPending) return;
    sendTurn(value);
  });

  $("resume-chat").addEventListener("click", function () {
    opened = true;
    paintResume();
    following = true;
    fit();
    reply.focus({ preventScroll: true });
  });

  $("return-practice").addEventListener("click", function (event) {
    try {
      var referrer = document.referrer && new URL(document.referrer);
      if (referrer && referrer.origin === location.origin && history.length > 1) {
        event.preventDefault();
        history.back();
      }
    } catch (error) {
      /* the direct link still works */
    }
  });

  window.addEventListener("pageshow", recheck);
  window.addEventListener("storage", function (event) {
    if (event.key === SESSION_KEY) recheck();
  });

  if (location.hostname !== TUTOR_HOST) gates.host();
  else start();
})();
