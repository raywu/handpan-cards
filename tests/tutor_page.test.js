// The Tutor pilot page: the reply check, the generated page and its guards.
//
// Every expectation here is derived from data/decks.json or the plan's own
// literals, never from constants read out of the code under test
// (tests/CONTRACT.md rules 1 and 2). The browser cases live in
// tests/e2e.test.js.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(REPO, ...parts), "utf8");

const KURD_ROW = JSON.parse(read("data", "decks.json")).find((d) => d.id === "kurd");
const KURD_FIELDS = Object.fromEntries(Object.entries(KURD_ROW.fields).filter(([k]) => Number(k) <= 9));
const KURD_LABELS = KURD_ROW.chords.map((c) => c.main + c.sup);

function sandbox(files) {
  const context = vm.createContext({ TextEncoder, TextDecoder, console });
  for (const file of files) vm.runInContext(read(...file.split("/")), context, { filename: file });
  return context;
}
const checkContext = sandbox(["src/engine/core.js", "src/tutor/check.js"]);
const run = (expr, vars) => {
  Object.assign(checkContext, vars);
  return vm.runInContext(expr, checkContext);
};
// check() on text that carries its own valid first probe unless one is given.
const verdict = (text, { pending = 0, hit = false, probe = true } = {}) =>
  run("TUTOR.check.check(text, fields, pending, hit)",
    { text: probe ? text + "\n" + (pending + 1) + ". Which note do you hear?" : text, fields: KURD_FIELDS, pending, hit });
const passes = (text, opts) => assert.deepStrictEqual(
  { ok: verdict(text, opts).ok }, { ok: true }, "should pass: " + text);
const fails = (text, kind, opts) => {
  const v = verdict(text, opts);
  assert.strictEqual(v.ok, false, "should fail: " + text);
  assert.strictEqual(v.kind, kind, "kind of: " + text);
};

/* ---- the reply check ----------------------------------------------------- */

test("check: a playable pitch passes and one above the top note fails", () => {
  passes("Play D4 next.");
  fails("D5 is the top note.", "notes");
});

test("check: a chord-form token is exempt only when 'chord' or 'card' follows it", () => {
  passes("Try the D5 power chord and the C5 chord.");
  fails("D5 is the top note.", "notes");
});

test("check: chord names with digits are not read as pitches", () => {
  passes("Try the C11 chord, then D7sus4, F6/9 and Bbmaj7.");
});

test("check: the outside-this-scale label exempts a pitch, and only with the label", () => {
  for (const pitch of ["B3", "F#4", "Eb4"]) {
    passes(pitch + " is outside this scale.");
    fails("Play " + pitch + ".", "notes");
  }
});

test("check: a comma ends the label's clause, a full stop sentence form passes", () => {
  fails("Try B3, which is outside this scale.", "notes");
  passes("B3 is outside this scale. Try it after D4.");
});

test("check: accidental note names are judged by pitch class, Unicode accidentals by midi", () => {
  passes("Bb and F work together.");
  fails("Eb is in this scale.", "notes");
  passes("A#3 is field 2.");
  passes("B\u266d3 is field 2.");
  fails("A#3 and G#3 are both there.", "notes");
});

test("check: an interval claim must match the semitone distance", () => {
  passes("D4 to F4 is a minor third.");
  fails("D4 to F4 is a major third.", "interval");
  passes("D4 to A4 is a fifth.");
  fails("D4 to F4 is a fifth.", "interval");
  passes("D4\u2013F4 is a minor third.");
  passes("D4 and A4 make a perfect fifth.");
  fails("D4 and A4 make a perfect fourth.", "interval");
});

test("check: a gap named in the next sentence is not an interval claim", () => {
  passes("D4 and F4. That gap is a major third.");
});

test("check: the label exempts the note rule only, never an interval claim", () => {
  fails("D4 to F4 is a major third, and B3 is outside this scale.", "interval");
  passes("B3 to D4 is a minor third, and B3 is outside this scale.");
  fails("Play B3, and C#4 is outside this scale.", "notes");
  passes("D4 to F4 is a minor third; B3 is outside this scale.");
});

test("check: question numbering follows the pending number", () => {
  passes("1. Tap D4\n2. Tap F4\nWhat now?\n3. What do you hear?", { pending: 2, probe: false });
  passes("Look at this.\n2. What is the root?", { pending: 2, probe: false });
  passes("Look at this.\n3. What is the root?", { pending: 2, probe: false });
  fails("Look at this.\n4. What is the root?", "numbering", { pending: 2, probe: false });
  fails("A reply with no numbered question.", "numbering", { pending: 2, probe: false });
  passes("Look.\n3. What is the root?\nReady?", { pending: 2, probe: false });
});

test("check: before the first question only probe 1 passes", () => {
  passes("Hello.\n1. Which note is the ding?", { pending: 0, probe: false });
  fails("Hello.\n0. Which note is the ding?", "numbering", { pending: 0, probe: false });
  fails("Hello.\n2. Which note is the ding?", "numbering", { pending: 0, probe: false });
});

test("check: emphasis markers are stripped before the probe is read", () => {
  const v = verdict("Think about it.\n**3. Which note is higher?**", { pending: 2, probe: false });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.probe.number, 3);
  assert.strictEqual(v.probe.text, "3. Which note is higher?");
});

test("check: unchecked counts chord-form tokens and bare letters, not the article A", () => {
  assert.strictEqual(verdict("Try the D5 power chord.").unchecked, 1);
  assert.strictEqual(verdict("Try the F and the G.").unchecked, 2);
  assert.strictEqual(verdict("A good start is the ding.").unchecked, 0);
});

test("check: a reply cut off before its question ends is truncated, not numbering", () => {
  fails("Look.\n3. Which note sits", "truncated", { pending: 2, probe: false });
  fails("Look at the notes.", "truncated", { pending: 2, probe: false, hit: true });
  fails("A complete reply with no numbered line.", "numbering", { pending: 2, probe: false, hit: false });
});

test("check: a reply over 4000 UTF-8 bytes is rejected as length", () => {
  fails("x".repeat(3990), "length");
  passes("y".repeat(3900));
});

/* ---- the message window --------------------------------------------------- */

function transcriptOf(pairs) {
  const stored = [];
  for (let i = 0; i < pairs; i++) {
    stored.push({ role: "user", content: "learner " + i });
    stored.push({ role: "assistant", content: ("tutor " + i + " ").padEnd(3990, "z") + "\n" + (i + 1) + ". Next?" });
  }
  return stored;
}
const bytes = (m) => Buffer.byteLength(m.content, "utf8") + 8;

test("selectMessages: a 60-message transcript is windowed to 40 or fewer, starting on the user", () => {
  const stored = transcriptOf(30);
  const window = run("TUTOR.check.selectMessages(stored, draft)", { stored, draft: "my new answer" });
  assert.ok(window.length <= 40, "at most 40 messages, got " + window.length);
  assert.strictEqual(window[0].role, "user");
  assert.strictEqual(window.at(-1).content, "my new answer");
  assert.ok(window.some((m) => m.content.includes("30. Next?")), "the reply holding the pending question stays");
  assert.ok(window.reduce((sum, m) => sum + bytes(m), 0) <= 11000, "estimate within 11000");
});

test("selectMessages: a short transcript is sent whole, with only role and content", () => {
  const stored = [{ role: "user", content: "hi", extra: 1 }, { role: "assistant", content: "hello\n1. Ready?", probe: {} }];
  const window = run("TUTOR.check.selectMessages(stored, draft)", { stored, draft: "yes" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(window)), [
    { role: "user", content: "hi" }, { role: "assistant", content: "hello\n1. Ready?" }, { role: "user", content: "yes" }]);
});

test("fingerprint: built from the midi list, never from a name", () => {
  assert.strictEqual(run("TUTOR.check.fingerprint(fields)", { fields: KURD_FIELDS }), "50-57-58-60-62-64-65-67-69-72");
});

/* ---- the stream parser ----------------------------------------------------- */

const sseContext = sandbox(["src/engine/core.js", "src/tutor/check.js", "src/tutor/tutor.js"]);
function parse(chunks) {
  sseContext.chunks = chunks;
  return JSON.parse(vm.runInContext(
    "(function(){var p=TUTOR.sse.create();chunks.forEach(function(c){p.push(c);});return JSON.stringify(p.finish());})()", sseContext));
}

test("sse: both known envelopes parse and a split chunk joins", () => {
  const a = parse(['data: {"response":"Hel"}\n\ndata: {"resp', 'onse":"lo"}\n\ndata: [DONE]\n\n']);
  assert.strictEqual(a.text, "Hello");
  assert.strictEqual(a.done, true);
  const b = parse(['data: {"choices":[{"delta":{"content":"Hi "}}]}\n', 'data: {"choices":[{"delta":{"content":"there"},"finish_reason":"length"}]}\n']);
  assert.strictEqual(b.text, "Hi there");
  assert.strictEqual(b.hitLength, true);
});

test("sse: reasoning frames are counted, never shown; unknown frames keep only their key names", () => {
  const out = parse(['data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n',
    'data: {"choices":[{"delta":{"content":"ok"}}]}\n', 'data: {"usage":{"total_tokens":3}}\n', 'data: {"zeta":"secret","alpha":1}\n']);
  assert.strictEqual(out.text, "ok");
  assert.strictEqual(out.reasoning, 1);
  assert.deepStrictEqual(out.unknown, ["alpha", "zeta"]);
});

test("sse: a multi-byte character split across chunks is the caller's decoder, text frames carry it whole", () => {
  assert.strictEqual(parse(['data: {"response":"B\u266d3"}\n']).text, "B\u266d3");
});

/* ---- the generated page ---------------------------------------------------- */

const py = (args, input) => spawnSync("python3", args, { cwd: REPO, encoding: "utf8", input });

test("tutor.html matches its generator", () => {
  const r = py(["tools/build_tutor_page.py", "--check"]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

function dataRegion() {
  const html = read("tutor.html");
  const m = /<!-- tutor:data begin[^\n]*-->\n<script>\n([\s\S]*?)<\/script>\n<!-- tutor:data end -->/.exec(html);
  assert.ok(m, "the data region exists");
  return m[1];
}
function pageKurd() {
  const m = /^const TUTOR_KURD = (.*);$/m.exec(dataRegion());
  assert.ok(m, "TUTOR_KURD line exists");
  return JSON.parse(m[1]);
}

test("TUTOR_KURD fields are the kurd fields 0-9 of data/decks.json: D3 A3 Bb3 C4 D4 E4 F4 G4 A4 C5", () => {
  const fields = pageKurd().fields;
  assert.deepStrictEqual(fields, KURD_FIELDS);
  assert.deepStrictEqual(Object.values(fields).map((f) => f[0] + f[1]),
    ["D3", "A3", "Bb3", "C4", "D4", "E4", "F4", "G4", "A4", "C5"]);
});

test("TUTOR_KURD labels are the kurd chord main+sup labels and the name has no 'deck'", () => {
  const kurd = pageKurd();
  assert.deepStrictEqual(kurd.labels, KURD_LABELS);
  assert.strictEqual(kurd.name, "D Kurd 10");
});

test("the engine core region equals src/engine/core.js byte for byte", () => {
  const html = read("tutor.html");
  const m = /<!-- tutor:engine-core begin[^\n]*-->\n<script>\n([\s\S]*?)<\/script>\n<!-- tutor:engine-core end -->/.exec(html);
  assert.ok(m, "the core region exists");
  assert.strictEqual(m[1], read("src", "engine", "core.js"));
});

test("kurd_json escapes '<' so a data value cannot close the script element", () => {
  const r = py(["-c", 'import tools.build_tutor_page as b; print(b.kurd_json({"name": "</script><b>"}))']);
  assert.strictEqual(r.status, 0, r.stderr);
  const printed = r.stdout.trim();
  assert.ok(!printed.includes("<"), "no raw '<': " + printed);
  assert.strictEqual(JSON.parse(printed).name, "</script><b>");
  assert.ok(!dataRegion().includes("<"), "the generated data region holds no '<'");
});

test("the page has no <script src, is noindex and its CSP only connects to itself", () => {
  const html = read("tutor.html");
  assert.ok(!/<script[^>]*\ssrc=/i.test(html), "no external script");
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
  assert.match(html, /http-equiv="Content-Security-Policy" content="[^"]*connect-src 'self'[;"]/);
  assert.ok(!/connect-src[^;"]*(https?:|\*)/.test(html), "connect-src names no other origin");
});

test("the page is not discoverable: sitemap, llms.txt and robots.txt never name it", () => {
  for (const file of ["sitemap.xml", "llms.txt", "robots.txt"]) {
    assert.ok(!/tutor/i.test(read(file)), file + " must not mention the Tutor page");
  }
});

/* ---- static scans ------------------------------------------------------------ */

function scanTutorJs(text) {
  const found = [];
  if (/\b(?:setItem|removeItem)\(\s*(?:["'`]hpfc\.sync|SESSION_KEY)/.test(text)) found.push("session write");
  if (/refresh_token/.test(text)) found.push("refresh token");
  if (/navigator\.locks/.test(text)) found.push("web lock");
  if (/gtag/.test(text)) found.push("analytics");
  if (/\bfetch\(\s*(?:["'`](?:https?:|\/\/)|[^)]*TUTOR_PROJECT)/.test(text)) found.push("absolute fetch");
  if (/\/auth\/v1/.test(text) || /\/rest\/v1/.test(text)) found.push("provider path");
  const hosts = text.match(/supabase\.co/g) || [];
  const line = text.split("\n").filter((l) => l.includes("supabase.co"));
  if (hosts.length !== 1 || !/^const TUTOR_PROJECT = "https:\/\/[a-z0-9]+\.supabase\.co";$/.test(line[0] || "")) found.push("supabase.co count");
  return found;
}
const scanSinks = (text) => /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write\b/.test(text);
const scanWord = (text) => /\bdecks?\b/i.test(text.replace(/#deck=[a-z0-9-]+/g, ""));

test("tutor.js: no session write, refresh, lock, analytics, absolute fetch or provider path", () => {
  assert.deepStrictEqual(scanTutorJs(read("src", "tutor", "tutor.js")), []);
});

test("tutor.js scan: each forbidden form is caught alone", () => {
  const clean = read("src", "tutor", "tutor.js");
  const bad = {
    "session write": 'localStorage.setItem("hpfc.sync.v1", "x");',
    "refresh token": 'var r = "refresh_token";',
    "web lock": "navigator.locks.request('a');",
    analytics: "gtag('event');",
    "absolute fetch": 'fetch("https://cknlvnxyjwcjzzrmlhum.supabase.co/x");',
    "provider path": 'var p = "/rest/v1/x";',
    "supabase.co count": 'var q = "a.supabase.co";',
  };
  for (const [name, snippet] of Object.entries(bad)) {
    assert.ok(scanTutorJs(clean + "\n" + snippet).includes(name), name + " must be flagged");
  }
  assert.ok(scanTutorJs(clean + "\nfetch(TUTOR_PROJECT + '/x');").includes("absolute fetch"));
});

test("no HTML-parsing DOM sink in tutor.js or check.js", () => {
  for (const f of ["tutor.js", "check.js"]) assert.strictEqual(scanSinks(read("src", "tutor", f)), false, f);
  assert.strictEqual(scanSinks("el.innerHTML = reply"), true);
  assert.strictEqual(scanSinks("document.write(x)"), true);
});

test("no visible text or literal in src/tutor says 'deck', and '#deck=' routes are exempt by name", () => {
  for (const f of fs.readdirSync(path.join(REPO, "src", "tutor"))) {
    assert.strictEqual(scanWord(read("src", "tutor", f)), false, f);
  }
  assert.strictEqual(scanWord("a notice about this deck"), true);
  assert.strictEqual(scanWord('"/#deck=d-kurd-10"'), false);
  assert.strictEqual(scanWord('"/#deck=d-kurd-10 deck"'), true);
});

/* ---- the message window against the real handler (lane F's fakes) --------- */

test("message window: a 60-message stored transcript becomes a window the real handler accepts", async () => {
  const fakes = require("./helpers/tutor_fakes.js");
  const stored = [];
  for (let i = 0; i < 60; i++) {
    stored.push(i % 2 === 0
      ? { role: "user", content: "learner " + i }
      : { role: "assistant", content: (i === 59 ? "Good. 30. Which note sits above D4?" : "reply " + i + " ") + "x".repeat(3900) });
  }
  const windowed = run("TUTOR.check.selectMessages(stored, 'next question')", { stored });
  assert.ok(windowed.length <= 40);
  assert.strictEqual(windowed[0].role, "user");
  assert.strictEqual(windowed.at(-1).content, "next question");
  assert.ok(windowed.some((m) => m.content.startsWith("Good. 30.")), "the probe-30 reply is inside the window");

  const env = fakes.makeEnv();
  const original = globalThis.fetch;
  globalThis.fetch = fakes.makeFetch();
  try {
    const onRequest = await fakes.loadHandler();
    const res = await onRequest({
      request: fakes.request("POST", "/api/tutor/turn", {
        token: fakes.TOKEN, body: { scale: "kurd", pending: 30, messages: windowed },
      }),
      env,
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(env.AI.calls.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});
