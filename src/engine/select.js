/* HPE.select - candidate selection, ranking and the generated deck object.
 *
 * Plain script, no module wrapper: index.html is a single self-contained file
 * by contract, so this text has to be inlinable verbatim. `var`, not `const`,
 * so the namespace lands on the global object of a node:vm context too.
 * Loads AFTER core.js, voicing.js, layout.js and naming.js and reads all four.
 *
 * Normative source: docs/ENGINE-SPEC.md sections 1 (result contract), 5
 * (collapse rules, the 6-note trim), 7 (D9 root octave), 8 (candidates,
 * ranking, dedup, canonical order), 9-10 (naming and degrees, never
 * re-implemented here), 11 (the deck object), 12 (deck identity), 13 (palette,
 * mirror, auto name), 16 and 17.
 */
var HPE = (typeof HPE !== "undefined") ? HPE : {};

(function (HPE) {
  "use strict";

  /* ---- section 8: the ranking tiers ------------------------------------- */

  var NAME_MAX = 16;                  /* section 13: the auto name's cap      */
  var ELLIPSIS = "…";

  /* Ranking and canonical order share one tier order (section 8):
   * triads > power > sus4 > 7ths > extended. */
  var TIERS = ["triad", "power", "sus", "seventh", "extended"];

  /* Section 5: the losing spellings of a coinciding pitch set. sus4 beats
   * sus2, m7 beats 6, m7b5 beats m6. `sus2` is listed for completeness - the
   * section 16 quality table carries no sus2 entry, so that clause is vacuous
   * under the shipped vocabulary. */
  var COLLAPSE_LOSERS = ["sus2", "6", "m6"];

  /* Section 13: the D6 palette set, index 0-9. */
  var PALETTES = [
    {root: "#E0559A", tone: "#E2761B"},
    {root: "#6D40A3", tone: "#C9971E"},
    {root: "#0B7B75", tone: "#DD8F00"},
    {root: "#E2761B", tone: "#E0559A"},
    {root: "#C9971E", tone: "#6D40A3"},
    {root: "#DD8F00", tone: "#0B7B75"},
    {root: "#2563B0", tone: "#C0452C"},
    {root: "#3B7A2A", tone: "#B3263A"},
    {root: "#C0452C", tone: "#2563B0"},
    {root: "#B3263A", tone: "#3B7A2A"}
  ];

  function core() { return need("core"); }
  function voicing() { return need("voicing"); }
  function layout() { return need("layout"); }
  function naming() { return need("naming"); }

  function need(name) {
    if (!HPE[name]) {
      throw new Error("HPE.select requires HPE." + name + ": load " + name +
        ".js first");
    }
    return HPE[name];
  }

  // Finding 10 (2026-09-30 quality-refactor plan): pc/isDing now live once,
  // in HPE.core.
  function pc(n) {
    return core().pc(n);
  }

  function has(list, value) {
    for (var i = 0; i < list.length; i += 1) if (list[i] === value) return true;
    return false;
  }

  function ids(fields) {
    var out = [];
    for (var id in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, id)) out.push(id);
    }
    out.sort(function (a, b) { return Number(a) - Number(b); });
    return out;
  }

  function isDing(record) { return core().isDing(record); }
  function isTopShell(record) { return record[3] !== "ding" && record[3] !== "bottom"; }

  /* Every pitch class present on a field the predicate accepts. */
  function pcsWhere(fields, predicate) {
    var list = ids(fields);
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var record = fields[list[i]];
      if (!predicate(record)) continue;
      var value = pc(record[2]);
      if (!has(out, value)) out.push(value);
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function anyField(fields) { return true; }
  function nonDing(record) { return !isDing(record); }

  /* ---- section 8: raw candidates ---------------------------------------- */

  // A quality is a candidate for a root only when every one of its interval
  // pitch classes (the root's included) sits on a NON-DING field - the ding
  // never appears in a voicing, so a ding-only pitch class is neither a root
  // nor a chord tone. An `extended`-tier quality additionally needs every one
  // of its tones on the TOP shell.
  //
  // The eligibility test reads the quality's TABULATED intervals, not the
  // 6-note-trimmed set: section 8 speaks of "its interval pitch classes", and
  // the trim of section 5 is a voicing step.
  function candidates(fields) {
    var qualities = naming().QUALITIES;
    var roots = pcsWhere(fields, nonDing);
    var playable = roots;
    var top = pcsWhere(fields, isTopShell);

    var suffixes = [];
    for (var key in qualities) {
      if (Object.prototype.hasOwnProperty.call(qualities, key)) suffixes.push(key);
    }
    suffixes.sort(function (a, b) { return qualities[a].rank - qualities[b].rank; });

    var out = [];
    for (var r = 0; r < roots.length; r += 1) {
      for (var s = 0; s < suffixes.length; s += 1) {
        var quality = qualities[suffixes[s]];
        if (!has(TIERS, quality.tier)) continue;
        var available = quality.tier === "extended" ? top : playable;
        var fits = true;
        for (var i = 0; i < quality.intervals.length; i += 1) {
          if (!has(available, pc(roots[r] + quality.intervals[i]))) {
            fits = false;
            break;
          }
        }
        if (!fits) continue;
        out.push({
          root: roots[r],
          suffix: suffixes[s],
          tier: quality.tier,
          rank: quality.rank,
          intervals: quality.intervals.slice()
        });
      }
    }
    return out;
  }

  /* ---- section 5: the pitch-set collapse --------------------------------- */

  // The pitch set a candidate actually sounds: the 6-note-trimmed interval set
  // over the root, as pitch classes.
  function pitchSet(candidate) {
    var reduced = voicing().reduceIntervals(candidate.intervals);
    var out = [];
    for (var i = 0; i < reduced.length; i += 1) out.push(pc(candidate.root + reduced[i]));
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  // Deterministic preference inside one coinciding pitch set: the losing
  // spellings of section 5 go first, then the section 8 ranking tie-breaks.
  function preferenceRank(a, b, tonicPc) {
    var loserA = has(COLLAPSE_LOSERS, a.suffix) ? 1 : 0;
    var loserB = has(COLLAPSE_LOSERS, b.suffix) ? 1 : 0;
    if (loserA !== loserB) return loserA - loserB;
    var tierA = TIERS.indexOf(a.tier);
    var tierB = TIERS.indexOf(b.tier);
    if (tierA !== tierB) return tierA - tierB;
    var degreeA = pc(a.root - tonicPc);
    var degreeB = pc(b.root - tonicPc);
    if (degreeA !== degreeB) return degreeA - degreeB;
    return a.rank - b.rank;
  }

  // Candidates whose pitch sets coincide yield ONE candidate. Where the group's
  // survivors differ only by root - the symmetric sets, diminished 7th and
  // augmented - section 8's tie-break picks the root: the tonic, else the
  // lowest scale degree.
  function collapse(fields, list, tonicPc) {
    var groups = {};
    var order = [];
    var i;
    for (i = 0; i < list.length; i += 1) {
      var key = pitchSet(list[i]).join(",");
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(list[i]);
    }

    var degreeOrder = pcsWhere(fields, anyField).slice().sort(function (a, b) {
      return pc(a - tonicPc) - pc(b - tonicPc);
    });

    var winners = [];
    for (i = 0; i < order.length; i += 1) {
      var group = groups[order[i]];
      if (group.length === 1) { winners.push(group[0]); continue; }

      var best = group[0];
      var j;
      for (j = 1; j < group.length; j += 1) {
        if (preferenceRank(group[j], best, tonicPc) < 0) best = group[j];
      }

      // A symmetric set: every survivor spells the same quality on a different
      // root, so the root is chosen by the section 8 tie-break rather than by
      // the ranking order.
      var sameQuality = true;
      var symmetricRoots = [];
      for (j = 0; j < group.length; j += 1) {
        if (group[j].suffix !== best.suffix) sameQuality = false;
        if (group[j].suffix === best.suffix) symmetricRoots.push(group[j].root);
      }
      if (sameQuality && symmetricRoots.length > 1) {
        var chosen = naming().symmetricRoot(symmetricRoots, tonicPc, degreeOrder);
        for (j = 0; j < group.length; j += 1) {
          if (group[j].root === chosen) best = group[j];
        }
      }
      winners.push(best);
    }
    return winners;
  }

  /* ---- voicing (section 5, 6, 7) ----------------------------------------- */

  // Root-instance enumeration (2026-09-16): a chord is voiced once per
  // playable ROOT-FIELD INSTANCE, not once per root pitch class. The HOME
  // card is rooted on the lowest instance that is NOT on the bottom shell;
  // when the pitch class lives only on the bottom shell (Pygmy Db), the
  // HIGHEST bottom instance is home instead (owner decision D4) - the naive
  // "lowest wins" fallback demotes the shipped Db card and invents a new one.
  //
  // An alternate earns its card only when a NON-ROOT tone moves field AND the
  // register class changes. A candidate where only the root moves is the
  // shape the shipped Amara 9 cards omit five times over, so
  // reproducing Amara exactly and keeping those are not simultaneously
  // satisfiable (decision 3).
  var ALTERNATE_CAP = 3;                /* cards per chord name */

  function registerClass(fields, ding, candidateFields) {
    var bottom = 0;
    var lowest = null;
    for (var i = 0; i < candidateFields.length; i += 1) {
      var record = fields[String(candidateFields[i])];
      if (record[3] === "bottom") bottom = 1;
      if (lowest === null || record[2] < lowest) lowest = record[2];
    }
    return bottom + "|" + Math.floor((lowest - ding) / 12);
  }

  function rootInstances(fields, rootPc) {
    var list = [];
    var all = ids(fields);
    for (var i = 0; i < all.length; i += 1) {
      var record = fields[String(all[i])];
      if (isDing(record)) continue;
      if (pc(record[2]) === pc(rootPc)) list.push(all[i]);
    }
    list.sort(function (a, b) {
      return fields[String(a)][2] - fields[String(b)][2];
    });
    return list;
  }

  function homeIndex(fields, instances) {
    for (var i = 0; i < instances.length; i += 1) {
      if (fields[String(instances[i])][3] !== "bottom") return i;
    }
    return instances.length - 1;        /* D4: bottom-only, highest wins */
  }

  function dingMidi(fields) {
    var all = ids(fields);
    for (var i = 0; i < all.length; i += 1) {
      if (isDing(fields[all[i]])) return fields[all[i]][2];
    }
    throw new Error("select: deck has no ding field");
  }

  // `choose` takes the root PITCH CLASS, not the root field: D9 fixes the
  // octave (queue row 23). A not-ok result drops the candidate - `isLegal`
  // checks the note count only, so it is not a pitch-class guard (row 31).
  function voice(fields, list) {
    var out = [];
    var seen = {};
    var ding = dingMidi(fields);
    for (var i = 0; i < list.length; i += 1) {
      var candidate = list[i];
      var instances = rootInstances(fields, candidate.root);
      var picked = [];
      for (var r = 0; r < instances.length; r += 1) {
        var got = voicing().choose(fields, candidate.root, candidate.intervals,
          {rootId: instances[r]});
        if (!got.ok) continue;
        picked.push({rootId: instances[r], value: got.value});
      }
      // No dedupe pass here: the root field leads every voicing key and
      // differs per instance, so two instances can never collide.
      if (!picked.length) continue;

      var homeAt = homeIndex(fields, picked.map(function (p) { return p.rootId; }));
      var home = picked[homeAt];
      var homeTones = home.value.fields.slice(1).join(",");
      var homeClass = registerClass(fields, ding, home.value.fields);
      var kept = [home];
      for (r = 0; r < picked.length; r += 1) {
        if (picked[r] === home) continue;
        if (kept.length >= ALTERNATE_CAP) break;
        if (picked[r].value.fields.slice(1).join(",") === homeTones) continue;
        if (registerClass(fields, ding, picked[r].value.fields) === homeClass) continue;
        kept.push(picked[r]);
      }

      for (r = 0; r < kept.length; r += 1) {
        var key = kept[r].value.fields.join(",");
        if (seen[key]) continue;        /* section 5: one fields list per deck */
        seen[key] = true;
        var rootMidi = fields[String(kept[r].rootId)][2];
        var homeMidi = fields[String(home.rootId)][2];
        out.push({
          root: candidate.root,
          rootId: kept[r].rootId,
          voicingClass: rootMidi === homeMidi ? ""
            : (rootMidi < homeMidi ? "LOW" : "HIGH"),
          suffix: candidate.suffix,
          tier: candidate.tier,
          rank: candidate.rank,
          intervals: candidate.intervals,
          fields: kept[r].value.fields.slice(),
          roots: kept[r].value.roots.slice()
        });
      }
    }
    return out;
  }

  function topShellTones(fields, candidate) {
    var count = 0;
    for (var i = 0; i < candidate.fields.length; i += 1) {
      var record = fields[String(candidate.fields[i])];
      if (record && isTopShell(record)) count += 1;
    }
    return count;
  }

  /* ---- section 8: ranking and the canonical order ------------ */

  // triads > power > sus4 > 7ths > extended; within a tier, more top-shell
  // tones ranks higher; ties by root scale degree ascending from the tonic,
  // then by the quality's `rank`.
  //
  // D1 (2026-09-16): a chord's cards rank as ONE GROUP, scored by the HOME
  // card, and print HOME, LOW, HIGH inside the group. Ranking cards
  // individually puts an all-top-shell HIGH voicing ahead of a home card
  // that dips to the bottom shell (the second key is the top-shell tone
  // count, descending), which scatters a chord across the deck. Every sort key except
  // the grouping is byte-identical to before, so a deck with no alternates
  // ranks exactly as it did before this changed.
  var CLASS_ORDER = {"": 0, LOW: 1, HIGH: 2};

  function rank(fields, list, tonicPc) {
    var groups = {};
    var order = [];
    for (var i = 0; i < list.length; i += 1) {
      var name = list[i].root + "|" + list[i].suffix;
      if (!Object.prototype.hasOwnProperty.call(groups, name)) {
        groups[name] = [];
        order.push(name);
      }
      groups[name].push({item: list[i], at: i});
    }
    var decorated = [];
    for (i = 0; i < order.length; i += 1) {
      var members = groups[order[i]];
      var home = members[0];
      for (var m = 0; m < members.length; m += 1) {
        if (members[m].item.voicingClass === "") home = members[m];
      }
      members.sort(function (a, b) {
        if (!Object.prototype.hasOwnProperty.call(CLASS_ORDER, a.item.voicingClass)) {
          throw new Error("select: unknown voicing class " + JSON.stringify(a.item.voicingClass));
        }
        if (!Object.prototype.hasOwnProperty.call(CLASS_ORDER, b.item.voicingClass)) {
          throw new Error("select: unknown voicing class " + JSON.stringify(b.item.voicingClass));
        }
        var ca = CLASS_ORDER[a.item.voicingClass];
        var cb = CLASS_ORDER[b.item.voicingClass];
        if (ca !== cb) return ca - cb;
        return a.at - b.at;
      });
      decorated.push({
        members: members,
        at: home.at,
        top: topShellTones(fields, home.item),
        item: home.item
      });
    }
    decorated.sort(function (a, b) {
      var tierA = TIERS.indexOf(a.item.tier);
      var tierB = TIERS.indexOf(b.item.tier);
      if (tierA !== tierB) return tierA - tierB;
      if (a.top !== b.top) return b.top - a.top;
      var degreeA = pc(a.item.root - tonicPc);
      var degreeB = pc(b.item.root - tonicPc);
      if (degreeA !== degreeB) return degreeA - degreeB;
      if (a.item.rank !== b.item.rank) return a.item.rank - b.item.rank;
      return a.at - b.at;
    });
    var out = [];
    for (i = 0; i < decorated.length; i += 1) {
      var group = decorated[i].members;
      for (var g = 0; g < group.length; g += 1) out.push(group[g].item);
    }
    return out;
  }

  // Roots by scale degree ascending from the tonic; within a root, the tier
  // order; within a tier, by the quality's `rank`.
  function order(list, tonicPc) {
    var decorated = [];
    for (var i = 0; i < list.length; i += 1) decorated.push({item: list[i], at: i});
    decorated.sort(function (a, b) {
      var degreeA = pc(a.item.root - tonicPc);
      var degreeB = pc(b.item.root - tonicPc);
      if (degreeA !== degreeB) return degreeA - degreeB;
      var tierA = TIERS.indexOf(a.item.tier);
      var tierB = TIERS.indexOf(b.item.tier);
      if (tierA !== tierB) return tierA - tierB;
      if (a.item.rank !== b.item.rank) return a.item.rank - b.item.rank;
      return a.at - b.at;
    });
    var out = [];
    for (i = 0; i < decorated.length; i += 1) out.push(decorated[i].item);
    return out;
  }

  /* ---- section 9: naming a candidate ------------------------------------- */

  // A root is spelled as the SEED spells the field the voicing roots on, so a
  // pan written with F reads F and never E#.
  function spellingOf(fields, id) {
    var record = fields[String(id)];
    return record ? record[0] : null;
  }

  function spellingOfPc(fields, value) {
    var list = ids(fields);
    for (var i = 0; i < list.length; i += 1) {
      if (pc(fields[list[i]][2]) === pc(value)) return fields[list[i]][0];
    }
    return null;
  }

  // Section 8 / D4: an m7 is annotatable as `( = (X+3)6 )` and an m7b5 as
  // `( = (X+3)m6 )`, the 6-chord a minor third above the root. Generated decks
  // derive them mechanically.
  function equivalenceRoot(fields, candidate) {
    if (candidate.suffix !== "m7" && candidate.suffix !== "m7b5") return null;
    return spellingOfPc(fields, candidate.root + 3);
  }

  function card(fields, candidate) {
    var rootName = spellingOf(fields, candidate.roots[0]);
    var named = naming().name(rootName, candidate.suffix);
    var subtitle = naming().subtitle(rootName, candidate.suffix,
      equivalenceRoot(fields, candidate), candidate.voicingClass);
    return {
      main: named.main,
      sup: named.sup,
      subtitle: subtitle,
      fields: candidate.fields.slice(),
      roots: candidate.roots.slice()
    };
  }

  /* ---- section 17: the NO_THIRDS warning --------------------------------- */

  // No root on the pan has a third above it on the top shell. A root is any
  // pitch class on a non-ding field (section 8).
  function noThirds(fields) {
    var roots = pcsWhere(fields, nonDing);
    var top = pcsWhere(fields, isTopShell);
    for (var i = 0; i < roots.length; i += 1) {
      if (has(top, pc(roots[i] + 3)) || has(top, pc(roots[i] + 4))) return false;
    }
    return true;
  }

  function warning(code) {
    return {code: code, reason: core().REASONS[code].reason};
  }

  // A16: a pan whose smallest counted glyph prints under the floor. <N> is
  // floored to one decimal so the sentence never says "3.6 pt, under 3.6 pt".
  // Null when the pan is legible. The sheet calls this too, so the live line
  // and the deck's own warning are one sentence from one function.
  function smallLabels(geom) {
    var floor = layout().labelFloor(geom);
    if (!(floor < layout().LABEL_FLOOR_PT)) return null;
    var shown = (Math.floor(floor * 10) / 10).toFixed(1);
    return {
      code: "SMALL_LABELS",
      reason: core().REASONS.SMALL_LABELS.reason.split("<N>").join(shown)
    };
  }

  /* ---- section 13: the auto deck name ------------------------------------ */

  // `<DING PITCH CLASS> <PARENT DISPLAY> <N>`, N counting the TOP-SHELL fields
  // including the ding. Uppercase - except the ding's own spelling, which is
  // kept verbatim because uppercasing `Bb` would read as B natural. The 16-
  // character cap is unreachable for an auto name (2 + 1 + 8 + 1 + 2 = 14); the
  // ellipsis is kept so the cap is a fact of the code, not of the arithmetic.
  function autoName(fields, parentIndex) {
    var list = ids(fields);
    var top = 0;
    for (var i = 0; i < list.length; i += 1) {
      var record = fields[list[i]];
      if (isTopShell(record) || isDing(record)) top += 1;
    }
    var name = fields["0"][0] + " " + naming().PARENTS[parentIndex].display +
      " " + top;
    if (name.length > NAME_MAX) {
      name = name.slice(0, NAME_MAX - 1) + ELLIPSIS;
    }
    return name;
  }

  // The label build() gives a seed: the typed name, else autoName of the
  // explicit or inferred parent. null where autoName would throw (an explicit
  // parent outside PARENTS, or a seed with no ding).
  function deckName(seed) {
    var fields = seed && seed.fields;
    if (!fields || !fields["0"]) return null;
    var opts = seed.options || {};
    if (opts.name) return opts.name;
    var parent = opts.parent;
    if (parent === undefined || parent === null) {
      parent = naming().inferParent(pcsWhere(fields, anyField), pc(fields["0"][2]));
    } else if (!naming().PARENTS[parent]) {
      return null;
    }
    return autoName(fields, parent);
  }

  /* ---- section 11: build -------------------------------------------------- */

  function build(seed) {
    if (!seed || !seed.fields || !seed.fields["0"]) {
      return {ok: false, code: "NO_DING", reason: core().REASONS.NO_DING.reason};
    }
    var fields = seed.fields;
    var seedOptions = seed.options || {};
    var tonicPc = pc(fields["0"][2]);
    var panPcs = pcsWhere(fields, anyField);

    var parentIndex = (seedOptions.parent === undefined ||
                       seedOptions.parent === null)
      ? naming().inferParent(panPcs, tonicPc)
      : seedOptions.parent;
    var mirrors = layout().resolveMirrors({}, seedOptions);
    var anchor = seedOptions.anchor === "between" ? "between" : "one";
    var paletteIndex = seedOptions.palette || 0;

    var solved = layout().solve(fields,
      {mirror: mirrors.top, mirrorBottom: mirrors.bottom, anchor: anchor});
    if (!solved.ok) return solved;      // propagated unchanged (section 1)

    var warnings = [];
    var thirdless = noThirds(fields);
    if (thirdless) warnings.push(warning("NO_THIRDS"));
    var crowded = smallLabels(solved.value.geom);
    if (crowded) warnings.push(crowded);

    var list = candidates(fields);
    list = collapse(fields, list, tonicPc);
    list = voice(fields, list);
    list = rank(fields, list, tonicPc);
    list = order(list, tonicPc);

    var chords = [];
    for (var i = 0; i < list.length; i += 1) chords.push(card(fields, list[i]));

    var palette = PALETTES[paletteIndex];
    var deck = {
      id: core().deckId(fields),
      name: seedOptions.name ? seedOptions.name : autoName(fields, parentIndex),
      options: {
        palette: paletteIndex,
        mirror: mirrors.top,
        mirrorBottom: mirrors.bottom,
        anchor: anchor,
        parent: parentIndex
      },
      colors: {
        root: palette.root,
        tone: palette.tone,
        ga: palette.root,
        gb: palette.tone
      },
      degrees: naming().degrees(panPcs, tonicPc, parentIndex,
        {noThirds: thirdless}),
      geom: solved.value.geom,
      fields: solved.value.fields,
      chords: chords,
      warnings: warnings
    };

    return {ok: true, value: deck, warnings: warnings};
  }

  // Deferred layout options and the app's playable-deck result contract.
  // This computation does not register a deck or claim a seeded slot.
  function materialize(text, options, guard) {
    const seed = HPE.core.parseSeed(text, options);
    if (!seed.ok) return seed;
    const vetoed = guard ? guard(seed.value) : null;
    if (vetoed) return vetoed;
    const built = HPE.select.build(seed.value);
    if (!built.ok) return built;
    // D7 (Q23): a pan whose only fifth involves the ding builds `ok` with
    // `chords: []` (the ding never voices). Refusing here - before registerDeck
    // - is app-side UI copy, not an engine reason: the section 2 code enum is
    // closed and has no code for "no chords", so this carries none, the same
    // choice runGenerate already makes for "that scale is taken". Refusing
    // before registerDeck means nothing is saved and the current selection is
    // untouched; openShare shows this same `reason` on a zero-chord share link.
    if (!built.value.chords.length) {
      return { ok: false, reason: "This pan has no playable chords - try a different scale." };
    }
    // select.build resolves the palette, mirror and parent onto deck.options but
    // consumes the NAME (section 13 makes it the deck's name and drops it from
    // the options). The name is a seed option that has to travel - into the share
    // URL and into the saved record - so the app carries it back, which is why a
    // rename survives a reload while the id, which hashes fields only, does not
    // move (D14).
    if (seed.value.options.name) built.value.options.name = seed.value.options.name;
    // A Neotone profile places every note itself, so select.build's acoustic
    // geometry and options are replaced wholesale: the profile solve supplies the
    // geom (with `place`), and the deck keeps no mirror, anchor, seats, angles or
    // replaces (rule I1: a profile scale never owns a seeded slot). The deck keeps
    // the profile exactly as it was given, so a stored rev 1 record stays
    // byte-identical. A profile the engine cannot place (a migrated map with notes
    // left without a tonefield, or a solve refusal) renders as Standard
    // (ENGINE-SPEC 18.2) and keeps select.build's own geometry.
    const profile = seed.value.options.profile;
    if (profile) {
      const given = options && options.profile ? options.profile : profile;
      const clean = { id: profile.id, rev: profile.rev, map: profile.map.slice() };
      const between = seed.value.options.anchor === "between";
      const held = profile.unplaced && profile.unplaced.length;
      const placed = held ? null : HPE.layout.solve({ fields: seed.value.fields, options: between ? { profile: clean, anchor: "between" } : { profile: clean } }, {});
      if (placed && placed.ok) {
        built.value.geom = placed.value.geom;
        built.value.fields = placed.value.fields;
        for (const name of ["mirror", "mirrorBottom"]) delete built.value.options[name];
        if (!between) delete built.value.options.anchor;
        if (seed.value.options.parent == null) built.value.options.parent = null;
      }
      built.value.options.profile = JSON.parse(JSON.stringify(given));
      return built;
    }
    // The layout correction (D5-1/D5-2) is the same story one step further on:
    // core.parseSeed's option whitelist drops `seats`, and select.build solves the
    // GENERATED layout knowing nothing about it, so the correction is applied here
    // - to the note-to-seat assignment only, which is what layout.solve does with
    // it - and carried back onto the options so it travels. The solve takes the
    // mirrors and the anchor from the deck select.build just built, so a re-solve
    // never undoes them. The id hashes the fields alone, so a correction never
    // moves it (D14, D5-5). A seat list that names a seat outside its own ring is
    // refused by layout.solve, which is where a cross-ring arrangement dies.
    const wanted = options && options.seats !== undefined && options.seats !== null
      ? options.seats : null;
    // The bottom angles ride the same way (decision 5): carried past parseSeed,
    // handed to layout.solve beside the seats; slot 4 and the bottom labels come
    // back from them, so a seat keeps its number (rule N).
    const pinnedRing = ring => options && options.angles && Array.isArray(options.angles[ring]) &&
      options.angles[ring].some(a => a !== null && a !== undefined);
    const bottomAngles = pinnedRing("bottom") || pinnedRing("inner") ? options.angles : null;
    const guided = options?.guided && Object.keys(options.guided).length ? options.guided : null;
    if (wanted !== null || bottomAngles !== null || guided !== null) {
      const o = built.value.options;
      const asked = { mirror: !!o.mirror, mirrorBottom: !!o.mirrorBottom, anchor: o.anchor };
      if (wanted !== null) asked.seats = wanted;
      if (bottomAngles !== null) asked.angles = bottomAngles;
      const moved = HPE.layout.solve({ fields: seed.value.fields, options: guided === null ? {} : { guided } }, asked);
      if (!moved.ok) return moved;
      for (const id of Object.keys(moved.value.fields)) {
        if (built.value.fields[id]) {
          built.value.fields[id][4] = moved.value.fields[id][4];
          built.value.fields[id][5] = moved.value.fields[id][5];
        }
      }
      if (guided !== null) {
        built.value.geom = moved.value.geom;
        built.value.options.guided = JSON.parse(JSON.stringify(guided));
      } else if (moved.value.geom.innerLabels) built.value.geom.innerLabels = moved.value.geom.innerLabels;
      if (wanted !== null) built.value.options.seats = JSON.parse(JSON.stringify(wanted));
      if (bottomAngles !== null) built.value.options.angles = JSON.parse(JSON.stringify(bottomAngles));
    }
    if (seed.value.options.parent == null) built.value.options.parent = null;
    return built;
  }

  HPE.select = {
    build: build,
    materialize: materialize,
    smallLabels: smallLabels,
    candidates: candidates,
    collapse: collapse,
    voice: voice,
    noThirds: noThirds,
    autoName: autoName,
    deckName: deckName,
    PALETTES: PALETTES
  };
})(HPE);
