/* TUTOR.check - the reply check for the Tutor pilot page.
 *
 * Plain script, no module wrapper: tools/build_tutor_page.py inlines it
 * verbatim into tutor.html after the engine core copy. It reads
 * HPE.core.midiFromName for every pitch, so a reply is judged by the same
 * arithmetic as the scale engine. Pure: no DOM, no storage, no network.
 */
var TUTOR = (typeof TUTOR !== "undefined") ? TUTOR : {};

TUTOR.check = (function () {
  "use strict";

  var ACCIDENTAL = { "#": "#", "\u266f": "#", "b": "b", "\u266d": "b" };
  var PITCH_RE = /(?<![A-Za-z0-9])([A-G])(#|b|\u266f|\u266d)?([0-8])(?![0-9A-Za-z\/#\u266f\u266d])/g;
  var NAME_RE = /(?<![A-Za-z0-9])([A-G])(#|b|\u266f|\u266d)(?![0-9A-Za-z\/#\u266f\u266d])/g;
  var BARE_RE = /(?<![A-Za-z0-9])[B-G](?![A-Za-z0-9#\u266f\u266d\/])/g;
  var CHORD_AFTER_RE = /^\s*(?:power\s+chord|chord|card)(?![A-Za-z0-9])/i;
  var LABEL_RE = /outside this scale/i;
  var RULE1_SPLIT = /[.!?,;\n]/;
  var RULE2_SPLIT = /[.;!?:\n]/;
  var MAX_REPLY_BYTES = 4000;

  var NAMED = {
    "minor second": 1, "major second": 2, "minor third": 3, "major third": 4,
    "perfect fourth": 5, "tritone": 6, "perfect fifth": 7, "minor sixth": 8,
    "major sixth": 9, "minor seventh": 10, "major seventh": 11,
    "perfect octave": 12, "octave": 12
  };
  var SHORT = {
    m2: 1, M2: 2, m3: 3, M3: 4, P4: 5, P5: 7, m6: 8, M6: 9, m7: 10, M7: 11, P8: 12
  };
  var GENERIC = {
    second: [1, 2], third: [3, 4], fourth: [5, 6], fifth: [6, 7, 8],
    sixth: [8, 9], seventh: [10, 11]
  };
  var PITCH_SRC = "(?<![A-Za-z0-9])[A-G](?:#|b|\\u266f|\\u266d)?[0-8](?![0-9A-Za-z\\/#\\u266f\\u266d])";
  var PAIR_RE = new RegExp("(" + PITCH_SRC + ")\\s*(?:to|and|\\u2013|-)\\s*(" + PITCH_SRC + ")", "g");
  var INTERVAL_RE = new RegExp(
    "\\b(?:(minor|major|perfect)\\s+(second|third|fourth|fifth|sixth|seventh|octave)" +
    "|(tritone|octave)|(a|an)\\s+(second|third|fourth|fifth|sixth|seventh))\\b", "i");
  var SHORT_RE = /(?<![A-Za-z0-9])([mMP][2-8])(?![A-Za-z0-9])/;

  function utf8Bytes(text) {
    return new TextEncoder().encode(text).length;
  }

  function midiOf(letter, accidental, octave) {
    return HPE.core.midiFromName(letter, ACCIDENTAL[accidental] || null, octave);
  }

  function playableMidis(layout) {
    var out = [];
    Object.keys(layout).forEach(function (key) { out.push(layout[key][2]); });
    return out;
  }

  function clauses(text, splitter) {
    return text.split(splitter);
  }

  // Strip markdown emphasis from one line: every ** and __, then a single * or _
  // wrapping the whole line.
  function stripLine(line) {
    var s = line.replace(/\*\*/g, "").replace(/__/g, "");
    var m = /^(\s*)([*_])(.*)\2(\s*)$/.exec(s);
    return m ? m[1] + m[3] + m[4] : s;
  }

  function stripEmphasis(text) {
    return text.split("\n").map(stripLine).join("\n");
  }

  function tokens(clause) {
    var found = [];
    var m;
    PITCH_RE.lastIndex = 0;
    while ((m = PITCH_RE.exec(clause))) {
      found.push({ kind: "pitch", key: m[1] + (ACCIDENTAL[m[2]] || "") + m[3],
        midi: midiOf(m[1], m[2], Number(m[3])), end: m.index + m[0].length });
    }
    NAME_RE.lastIndex = 0;
    while ((m = NAME_RE.exec(clause))) {
      found.push({ kind: "name", key: m[1] + ACCIDENTAL[m[2]],
        pc: ((midiOf(m[1], m[2], 4) % 12) + 12) % 12, end: m.index + m[0].length });
    }
    return found;
  }

  function chordForm(clause, token) {
    return CHORD_AFTER_RE.test(clause.slice(token.end));
  }

  function notesFail(text, layout) {
    var midis = playableMidis(layout);
    var classes = midis.map(function (m) { return m % 12; });
    var labelled = {};
    var per = clauses(text, RULE1_SPLIT).map(function (clause) {
      var list = tokens(clause);
      var isLabel = LABEL_RE.test(clause);
      if (isLabel) list.forEach(function (t) { labelled[t.key] = true; });
      return { clause: clause, list: list };
    });
    var unchecked = 0;
    var failed = false;
    per.forEach(function (row) {
      row.list.forEach(function (t) {
        if (chordForm(row.clause, t)) { unchecked++; return; }
        if (labelled[t.key]) return;
        if (t.kind === "pitch" ? midis.indexOf(t.midi) < 0 : classes.indexOf(t.pc) < 0) failed = true;
      });
      var bare = row.clause.match(BARE_RE);
      if (bare) unchecked += bare.length;
    });
    return { failed: failed, unchecked: unchecked };
  }

  function claimed(rest) {
    var words = rest.split(/\s+/).filter(function (w) { return /[A-Za-z0-9]/.test(w); }).slice(0, 6).join(" ");
    var m = INTERVAL_RE.exec(words);
    if (!m) {
      var short = SHORT_RE.exec(words);
      return short && SHORT[short[1]] !== undefined ? [SHORT[short[1]]] : null;
    }
    if (m[1]) {
      var value = NAMED[(m[1] + " " + m[2]).toLowerCase()];
      return value === undefined ? [] : [value];
    }
    if (m[3]) return [NAMED[m[3].toLowerCase()]];
    return GENERIC[m[5].toLowerCase()];
  }

  function intervalFail(text) {
    var failed = false;
    clauses(text, RULE2_SPLIT).forEach(function (clause) {
      var m;
      PAIR_RE.lastIndex = 0;
      while ((m = PAIR_RE.exec(clause))) {
        var a = tokens(m[1])[0];
        var b = tokens(m[2])[0];
        var allowed = claimed(clause.slice(m.index + m[0].length));
        if (!a || !b || allowed === null) continue;
        if (allowed.indexOf(Math.abs(b.midi - a.midi)) < 0) failed = true;
      }
    });
    return failed;
  }

  function probeOf(text) {
    var lines = stripEmphasis(text).split("\n");
    for (var i = lines.length - 1; i >= 0; i--) {
      var m = /^\s*(\d+)\.\s.*\?\s*$/.exec(lines[i]);
      if (m) return { number: Number(m[1]), text: lines[i].trim() };
    }
    return null;
  }

  function cutOff(text, hitLength) {
    if (hitLength) return true;
    var lines = stripEmphasis(text).split("\n").filter(function (l) { return l.trim() !== ""; });
    var last = lines.length ? lines[lines.length - 1] : "";
    return /^\s*\d+\.\s/.test(last) && !/\?\s*$/.test(last);
  }

  // check(text, layout, pending, hitLength) -> {ok, kind, unchecked, probe}
  function check(text, layout, pending, hitLength) {
    var notes = notesFail(text, layout);
    var base = { unchecked: notes.unchecked, probe: null };
    function fail(kind) { return { ok: false, kind: kind, unchecked: base.unchecked, probe: null }; }
    if (utf8Bytes(text) > MAX_REPLY_BYTES) return fail("length");
    if (notes.failed) return fail("notes");
    if (intervalFail(text)) return fail("interval");
    var probe = probeOf(text);
    if (!probe) return fail(cutOff(text, hitLength) ? "truncated" : "numbering");
    var allowed = pending === 0 ? [1] : [pending, pending + 1];
    if (allowed.indexOf(probe.number) < 0) return fail("numbering");
    return { ok: true, kind: null, unchecked: base.unchecked, probe: probe };
  }

  function estimate(message) {
    return utf8Bytes(message.content) + 8;
  }

  // The newest contiguous run of the stored transcript plus the new learner
  // message: starts on a user message, at most 40 messages and an estimate of
  // at most 11000. The new message and the reply holding the pending question
  // (the newest stored message, with the user message before it) always stay.
  function selectMessages(stored, draft) {
    var all = stored.map(function (m) { return { role: m.role, content: m.content }; });
    all.push({ role: "user", content: draft });
    var start = 0;
    var floor = Math.max(0, all.length - 3);
    function total(from) {
      var sum = 0;
      for (var i = from; i < all.length; i++) sum += estimate(all[i]);
      return sum;
    }
    while (start < floor && (all.length - start > 40 || total(start) > 11000 || all[start].role !== "user")) {
      start++;
    }
    return all.slice(start);
  }

  function fingerprint(layout) {
    return Object.keys(layout).sort(function (a, b) { return a - b; })
      .map(function (key) { return layout[key][2]; }).join("-");
  }

  return {
    check: check,
    selectMessages: selectMessages,
    fingerprint: fingerprint,
    stripEmphasis: stripEmphasis,
    probeOf: probeOf,
    utf8Bytes: utf8Bytes
  };
})();
