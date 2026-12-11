/* HPE.cardRender - shared card markup and pan SVG for cards and editor previews.
 * Plain script, inlined verbatim. Load after core, fontdata, pdf, pdfdeck and
 * pdfcards. Drawing consumes materialized fields, geometry and draw options.
 * Preserve the indentation inside multiline SVG literals: render hashes pin it. */
var HPE = (typeof HPE !== "undefined") ? HPE : {};
HPE.cardRender = (function () {
"use strict";

const pc = (d, f) => HPE.core.pc(d.fields[f][2]);
// Screen-only palette, ordered from C through B.
const PITCH_COLORS = Object.freeze([
  "#7dc7f4", "#bea2ea", "#e9c454", "#f28d9e", "#73d4ba", "#f2a36e",
  "#9eacf1", "#b6d971", "#dd97d2", "#d8ba9c", "#8dbdbe", "#e9df83",
]);
function pitchAppearance(d, id, role) {
  const pitchClass = pc(d, id);
  return {
    fill: PITCH_COLORS[pitchClass],
    attrs: ` data-pitch-field="${id}" data-pitch-class="${pitchClass}" data-pitch-role="${role}"`,
  };
}

function chordSets(d, ch) {
  const pcs = new Set(ch.fields.map(f => pc(d, f)));
  const rpc = pc(d, ch.roots[0]);
  const blue = new Set(), green = new Set();
  for (const f in d.fields) {
    const p = pc(d, +f);
    if (p === rpc) blue.add(+f);
    else if (pcs.has(p)) green.add(+f);
  }
  return { blue, green, rpc };
}
const esc = s => s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
// esc() is sized for TEXT CONTENT, where a double quote is an ordinary
// character. In an ATTRIBUTE a double quote ends the attribute and everything
// after it is markup, so attribute position needs the extra escape. Kept
// separate rather than folded into esc() because the card path's bytes are
// pinned against tools/hifi.py per field by tests/test_render_agreement.py.
// Not every attribute in this file needs this treatment - most of the app's
// other quoted attributes are hardcoded literals, not deck-derived text - so
// escA marks the places carrying DECK-DERIVED text, which a generated deck
// controls.
const escA = s => esc(s).replace(/"/g, "&quot;");

/* ---------------- diagram label sizing ----------------
   ONE rule sizes every glyph the pan draws, and tools/hifi.py carries the
   same constants and the same arithmetic for print:

     name   = r * labelRatio(zone)   (HPE.pdfcards owns the three ratios)
     number = r_note * NUM_RATIO

   `r` is the field's own drawn radius, so the ding, the top shell and the
   bottom shell all come out of one expression - the geom's f_ding / f_note /
   f_bnote / f_num figures are OUTPUTS of this rule, not figures anything
   reads. The radius is the whole of the "scale down with the number of
   notes" response: more fields on one pan means smaller fields, and a
   smaller field draws a smaller label. There is deliberately no density
   factor on top of it - one would double-count density and shrink the
   busiest deck, the hardest to read already, further still.

   Each ratio is src/engine/layout.js's own solver constant (F_NOTE_RATIO
   0.765, F_BNOTE_RATIO 0.784, and 0.675 for the ding - the larger of the two
   built-in ding ratios, not the engine's F_DING_RATIO 0.6) times 1.05. This
   file used to multiply every diagram name by that 1.05 while print
   multiplied by nothing, so the two renderers were 5% apart. One rule cannot
   be exact parity with the solver AND leave this side unshrunk; the owner
   chose no-shrink, so the 5% is baked in.

   That 1.05 is NOT the size of the change, here or in print. The solver's
   ratios come from Pygmy alone, while the Hijaz/Amara geom literals were
   tuned independently (f_note/r_note 0.6737, f_ding/r_ding 0.675,
   f_num/r_note 0.5526), and this rule takes the LARGER of the two families
   per zone - the only choice that shrinks nothing. On this side that leaves
   Hijaz and Amara unchanged in the ding, +13.6% in the rim and inner fields
   and +15.8% on the index number (which carries no 1.05 at all), and Pygmy
   +12.5% in the ding with its rim, inner and bottom fields unchanged. Print
   grows 5% on top of each of those. The per-zone table is in CLAUDE.md under
   "Where the ratios come from, and what actually changed".
   Safe above the solver's budget because in the app the field circle itself
   bounds a name; ext comes from f_num on generated decks only. */
const labelSize = HPE.pdfcards.labelSize;
const numSize = HPE.pdfcards.numSize;
const OCTAVE_RATIO = HPE.core.LABEL_RULE.OCTAVE_RATIO;

/* pan()'s two per-field emitters, hoisted so pan() is the loop only. `sets` is
 * chordSets()'s {blue, green}; C is the deck's colours. */
function panField(sets, C, x, y, r, id, isBottom, pitchFor, colorLayout) {
  const st = sets.blue.has(id) ? "root" : sets.green.has(id) ? "tone" : isBottom ? "offb" : "off";
  const pitch = pitchFor && (colorLayout || st === "root" || st === "tone")
    ? pitchFor(id, colorLayout ? "layout" : st) : null;
  if (pitch) {
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${pitch.fill}" stroke="#242424"
      stroke-width="2"${pitch.attrs}/>`;
  }
  let out = "";
  if (st === "offb")
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#9e9e9e" stroke-width="1.2" stroke-dasharray="3 3"/>`;
  else
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#000" stroke-width="1.1"/>`;
  if (st === "root" || st === "tone") {
    out += `<circle cx="${x}" cy="${y}" r="${r*0.87}" fill="none" stroke="${st==="root"?C.root:C.tone}" stroke-width="${r*0.24}"/>`;
    out += `<circle cx="${x}" cy="${y}" r="${r*0.74}" fill="none" stroke="#000" stroke-width="0.9"/>`;
  }
  return out;
}
function panLabel(x, y, name, oct, fs, col, rootId = null) {
  const root = rootId === null ? "" : ` class="pitch-root-mark" data-pitch-root-field="${rootId}" font-weight="700" text-decoration="underline"`;
  return `<text x="${x}" y="${y + fs*0.34}" text-anchor="middle" fill="${col}"${root}
      font-family="Nunito Sans, sans-serif" font-size="${fs}">${esc(name)}<tspan
      font-size="${fs*OCTAVE_RATIO}" dy="${fs*0.18}">${oct}</tspan></text>`;
}
/* The Neotone card's pan: every figure comes from HPE.pdfcards.neoPlan, the
 * same plan print draws, in a y-down frame of R = 100. Shapes are analytic
 * paths (no clip paths), so print and app emit the same vectors. */
function neoSvg(d, sets, C, R, pitchFor, colorLayout) {
  const PD = HPE.pdfcards.PROFILE_DRAW, stk = PD.stroke, g = d.geom;
  const plan = HPE.pdfcards.neoPlan(d.fields, g, (id) =>
    sets.blue.has(+id) ? "root" : sets.green.has(+id) ? "tone" : "off");
  const colour = (s) => (s === "root" ? C.root : C.tone);
  const tintHex = (hex) => "#" + [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return Math.round((v + (1 - v) * 0.5) * 255).toString(16).padStart(2, "0");
  }).join("");
  const r4 = (v) => Math.round(v * 10000) / 10000;
  const pos = (u, th) => [r4(R * u * Math.cos(th * Math.PI / 180)), r4(-R * u * Math.sin(th * Math.PI / 180))];
  const path = (ops, th) => {
    const a = th * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    return ops.map((op) => {
      if (op[0] === "h") return "Z";
      const pts = [];
      for (let i = 1; i < op.length; i += 2)
        pts.push(r4(R * (op[i] * ca - op[i + 1] * sa)) + " " + r4(-R * (op[i] * sa + op[i + 1] * ca)));
      return (op[0] === "m" ? "M" : "C") + pts.join(" ");
    }).join("");
  };
  const out = R * stk.outline;
  const fieldPitch = field => pitchFor && field && (colorLayout || field.st !== "off")
    ? pitchFor(field.id, colorLayout ? "layout" : field.st) : null;
  const name = (x, y, field, size) =>
    panLabel(x, y, field.name, field.oct, size * R, "#242424", pitchFor && field.st === "root" ? field.id : null);
  const ring = (x, y, r, w, col) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${col}" stroke-width="${w}"/>`;
  let s = `<circle r="${R * PD.decor.r}" fill="none" stroke="#bbb" stroke-width="${R * stk.decor}"/>`;
  const dy = (g.ding_dy || 0) * R, dr = R * g.r_ding;
  const dingLit = plan.ding.st !== "off";
  const dingPitch = fieldPitch(plan.ding);
  const dingFill = dingPitch?.fill ?? (plan.hasMut && dingLit ? tintHex(colour(plan.ding.st)) : "#fff");
  s += `<circle cx="0" cy="${dy}" r="${dr}" fill="${dingFill}" stroke="#000" stroke-width="${dingPitch ? out * 1.8 : out}"${dingPitch?.attrs ?? ""}/>`;
  if (dingLit && !plan.hasMut && !dingPitch)
    s += ring(0, dy, dr - R * (stk.decor + stk.main_band / 2), R * stk.main_band, colour(plan.ding.st));
  s += name(0, dy, plan.ding, plan.dingSize);
  const lines = [];
  for (const t of plan.tones) {
    const [x, y] = pos(t.orbit, t.theta), rr = R * t.r;
    const mainPitch = fieldPitch(t.main), lensPitch = fieldPitch(t.lens);
    const mainFill = mainPitch?.fill ?? (plan.hasMut && t.main && t.main.st !== "off" ? tintHex(colour(t.main.st)) : "#fff");
    const mainStroke = mainPitch ? out * 1.8 : out;
    s += `<circle cx="${x}" cy="${y}" r="${rr}" fill="${mainFill}" stroke="#000" stroke-width="${mainStroke}"${mainPitch?.attrs ?? ""}/>`;
    if (plan.hasMut) {
      const f = plan.fig;
      const lensFill = lensPitch?.fill ?? (!t.lens ? "#f3f1f5" : t.lens.st !== "off" ? tintHex(colour(t.lens.st)) : "#fff");
      s += `<path d="${path(f.lens, t.theta)}" fill="${lensFill}" stroke="none"${lensPitch?.attrs ?? ""}/>`;
      s += `<circle cx="${x}" cy="${y}" r="${rr}" fill="none" stroke="#000" stroke-width="${mainStroke}"/>`;
      s += `<path d="${path(f.lens, t.theta)}" fill="none" stroke="#000" stroke-width="${lensPitch ? out * 1.8 : out}" stroke-linejoin="round"/>`;
    } else if (t.main.st !== "off" && !mainPitch) {
      s += ring(x, y, rr - R * (stk.decor + stk.main_band / 2), R * stk.main_band, colour(t.main.st));
    }
  }
  for (const t of plan.tones) {
    if (t.main) {
      const [x, y] = pos(plan.nameU(t), t.theta);
      s += name(x, y, t.main, plan.nameSize(t));
      const [nx, ny] = pos(plan.numberU(t), t.theta), fs = Math.max(plan.numSize(t) * R, 3.6);
      lines.push(`<text x="${nx}" y="${r4(ny + fs*0.34)}" text-anchor="middle" fill="#333"
      font-family="Nunito Sans, sans-serif" font-weight="400" font-size="${fs}">${t.main.label}</text>`);
    }
    if (t.lens) {
      const [x, y] = pos(plan.lensNameU, t.theta);
      s += name(x, y, t.lens, HPE.pdfcards.neoLensSize(plan, t.lens.name, t.lens.oct, HPE.pdfcards.profileRadius(g)));
      const [nx, ny] = pos(plan.mnumU, t.theta), fs = Math.max(plan.mnumSize(t) * R, 3.6);
      lines.push(`<text x="${nx}" y="${r4(ny + fs*0.34)}" text-anchor="middle" fill="${pitchFor ? "#92510f" : "#E27005"}"
      font-family="Nunito Sans, sans-serif" font-weight="600" font-size="${fs}">${t.lens.label}</text>`);
    }
  }
  return s + lines.join("");
}
/* ---------------- SVG pan ---------------- */
/* The scale page selects a note by TAPPING THE PAN, so pan() can emit an
 * optional layer of transparent hit targets over the fields it already drew.
 * Optional, and off by default, because the card path shares this renderer and
 * tests/test_render_agreement.py pins its output against tools/hifi.py per
 * field: with no third argument the bytes are the ones print agrees with. */
function pan(d, ch, opts) {
  // opts.hit, when present, is the seat editor's layer: { meta: id -> {ring,
  // label}, picked: id | null, rover: id | null, flash: [id, id] }. Without it
  // the output is the card path's, byte for byte. opts.scale ({ rim, inner,
  // bottom } radius factors) and opts.push ({ id: units } to move a number
  // label away from its note) are the editor's too and default to nothing.
  const hit = opts && opts.hit ? opts.hit : null;
  const scale = opts && opts.scale ? opts.scale : null;
  const push = opts && opts.push ? opts.push : null;
  const interactive = !!hit;
  const picked = hit && hit.picked != null ? String(hit.picked) : null;
  const pickedRing = picked !== null ? hit.meta[picked].ring : null;
  const veils = [];
  const seatMarks = [];
  const armMarks = [];
  const pickMarks = [];
  const flashMarks = [];
  const hits = [];
  const sameHits = [];
  const g = d.geom, R = 100;
  // A null chord is the UNHIGHLIGHTED render the scale sheet's pan preview
  // uses: no chord has been chosen there, so every field draws in its
  // unlit state. The card path always passes a chord and is unaffected.
  const sets = ch ? chordSets(d, ch) : { blue: new Set(), green: new Set() };
  const { blue, green } = sets;
  const C = d.colors;
  // Full-layout images opt in only without a chord. Flashcards retain their
  // existing root and chord tones, even if an export caller passes both options.
  const colorLayout = ch == null && opts?.colorLayout === true;
  const pitchFor = colorLayout || opts?.pitchColors ? (id, role) => pitchAppearance(d, id, role) : null;
  const rootMark = id => pitchFor && blue.has(id) ? id : null;
  const hasBottom = !!g.bottom;
  // Generated decks carry the solver's own extent (ENGINE-SPEC section 11);
  // the built-in geom literals have no ext key, so they keep the derivation.
  const ext = g.ext ? R * g.ext
            : hasBottom ? R * (g.bottom + g.r_bnote + g.n_out) + 14 : R * 1.06;
  // data-ext travels with the interactive layer because the hit radius can only
  // be computed from the MEASURED width, and the sizer needs the viewBox scale
  // to convert CSS pixels into it. The card path emits neither.
  // A paired-area profile deck is drawn from geom.place on the print extent:
  // its acoustic ext, bottom, inner_ring, r_note and n_* are stale, unread.
  const placed = g.place || null;
  const vb = placed ? R * HPE.pdfcards.profileExtent(g) : ext;
  let s = `<svg viewBox="${-vb} ${-vb} ${2*vb} ${2*vb}"${
    interactive ? ` data-ext="${vb}"` : ""} xmlns="http://www.w3.org/2000/svg">`;

  const P = (orb, ang) => [orb * Math.cos(ang * Math.PI / 180), -orb * Math.sin(ang * Math.PI / 180)];

  if (hasBottom && !placed)
    s += `<circle r="${R*g.bottom}" fill="none" stroke="#e2e2e2" stroke-width="1.4" stroke-dasharray="4 4"/>`;
  s += `<circle r="${R}" fill="none" stroke="#000" stroke-width="2"/>`;
  if (g.inner_ring && !placed)
    s += `<circle r="${R*g.inner_ring}"${opts?.innerRingDy ? ` cy="${R*opts.innerRingDy}"` : ""} fill="none" stroke="#000" stroke-width="1"/>`;

  if (placed) s += neoSvg(d, sets, C, R, pitchFor, colorLayout);
  const numFs = placed ? 0 : numSize(R * g.r_note);
  for (const fid in d.fields) {
    const id = +fid;
    const [name, oct, , zone, homeAng, lab] = d.fields[fid];
    const slot = placed ? placed[fid] : null;
    const ang = slot ? slot[0] : homeAng;
    const g = slot ? { rim: slot[1], inner: slot[1], bottom: slot[1], r_note: slot[2], r_bnote: slot[2] } : d.geom;
    if (zone === "ding") {
      if (!placed) {
        const dy = (g.ding_dy || 0) * R, rr = R * g.r_ding;
        s += panField(sets, C, 0, dy, rr, id, false, pitchFor, colorLayout);
        s += panLabel(0, dy, name, oct, labelSize(rr, zone), "#242424", rootMark(id));
      }
      continue;
    }
    const isB = zone === "bottom";
    const orb = R * (slot && slot[3] === "mutant" ? slot[4] : isB ? g.bottom : zone === "inner" ? g.inner : g.rim);
    const rr  = R * (isB ? g.r_bnote : g.r_note) * (scale ? scale[zone] : 1);
    const [x, y] = P(orb, ang);
    if (!placed) {
      if (scale) s += `<g data-editor-drawn-zone="${zone}">`;
      s += panField(sets, C, x, y, rr, id, isB, pitchFor, colorLayout);
      const lit = colorLayout || blue.has(id) || green.has(id);
      s += panLabel(x, y, name, oct, labelSize(rr, zone),
                 isB && !lit ? (pitchFor ? "#59544d" : "#8a8a8a") : "#242424", rootMark(id));
      let nr, col, fs = numFs;
      const out = push && push[id] ? push[id] : 0;
      if (isB) { nr = orb + rr + R * g.n_out + out; col = pitchFor ? "#92510f" : "#E27005"; }
      else if (zone === "rim" && g.rim_num_out) { nr = orb + rr + R * g.n_in + out; col = "#333"; }
      else { nr = orb - rr - R * g.n_in - out; col = "#333"; }
      const alternate = zone === "inner" && g.innerLabels?.[id];
      const [nx, ny] = alternate ? [R * alternate[0], -R * alternate[1]] : P(nr, ang);
      s += `<text x="${nx}" y="${ny + fs*0.34}" text-anchor="middle" fill="${col}"
      font-family="Nunito Sans, sans-serif" font-weight="${isB?600:400}" font-size="${fs}">${lab}</text>`;
      if (scale && !placed) s += "</g>";
    }
    // The ding is skipped above and so never reaches here: it has no seat.
    if (interactive) {
      const m = hit.meta[id];
      const at = `cx="${x}" cy="${y}"`;
      if (picked !== null) {
        if (String(id) === picked) {
          pickMarks.push(`<circle class="pansel" ${at} r="${rr * 1.2}" fill="rgba(226,112,5,.22)"`
            + ` stroke="#E27005" stroke-width="${PANSEL_PX}" vector-effect="non-scaling-stroke" pointer-events="none"/>`
            + `<circle class="pansel-ink" ${at} r="${rr * 1.27}" fill="none" stroke="#272219"`
            + ` stroke-width="${PANSEL_INK_PX}" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        } else if (m.ring === pickedRing && String(hit.arm) === String(id)) {
          armMarks.push(`<circle class="panarm" ${at} r="${rr * 1.12}" fill="rgba(226,112,5,.22)" stroke="#E27005"`
            + ` stroke-width="2.5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        } else if (m.ring === pickedRing) {
          seatMarks.push(`<circle class="panseat" ${at} r="${rr * 1.12}" fill="none" stroke="#E27005"`
            + ` stroke-width="2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        } else {
          veils.push(`<circle class="panveil" ${at} r="${rr}" fill="#f1ece1" opacity=".55" pointer-events="none"/>`);
        }
      }
      if (hit.flash && hit.flash.map(String).includes(String(id)))
        flashMarks.push(`<circle class="panflash" ${at} r="${rr * 1.12}" fill="none" stroke="#E27005"`
          + ` stroke-width="3" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
      const node = `<circle class="panhit" data-field="${id}" data-ring="${m.ring}" ${at} r="${rr}"`
        + ` data-r="${rr}" fill="transparent" tabindex="${String(hit.rover) === String(id) ? 0 : -1}"`
        + ` role="button" aria-pressed="${String(id) === picked}" aria-label="${escA(m.label)}"/>`
        + `<circle class="panfocus" ${at} r="${rr * 1.32}" fill="none" stroke="#272219"`
        + ` stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
      (picked !== null && m.ring === pickedRing ? sameHits : hits).push({ at: m.order, node });
    }
  }
  // After every field, so a target is never painted under the pan it selects.
  // The picked ring's targets come last: where a target of another ring laps
  // one of the picked ring's, the picked ring wins the tap.
  if (interactive) {
    const byOrder = (a2, b2) => a2.at - b2.at;
    s += veils.join("") + seatMarks.join("") + armMarks.join("") + pickMarks.join("") + flashMarks.join("")
      + `<g class="panhits">${hits.sort(byOrder).concat(sameHits.sort(byOrder)).map((h) => h.node).join("")}</g>`;
  }
  return s + "</svg>";
}


const PANSEL_PX = 2.2;
const PANSEL_INK_PX = 1;

function englishIsland(lang) {
  return lang === "en" ? "" : ' lang="en"';
}
function headerHTML(d, ch, n, uiSub, lang) {
  const deg = d.degrees[String(pc(d, ch.roots[0]))] || "";
  // The card face carries no controls (menu-shell, 2026-09-28): the print
  // row moved into the settings panel's "Print this deck" group, so this
  // function never emits one. The `noPrints` parameter was removed (R1,
  // 2026-09-29) along with the legacy print-sheet call site that passed it.
  return `<div class="hdr">
    <div class="l"${englishIsland(lang)}>${esc(d.name)}<br><span class="num">#${n}</span>
      ${deg ? `&nbsp;<span class="deg">${esc(deg)}</span>` : ""}</div>
    <div class="r"${uiSub ? "" : englishIsland(lang)}>${esc(ch.subtitle)}</div></div>`;
}
function nameHTML(ch, big, lang) {
  const len = (ch.main + ch.sup).length;
  const size = big ? `clamp(34px, ${Math.min(19, 120/len)}vw, ${len > 7 ? 64 : 92}px)` : "inherit";
  return `<div class="bigname"${englishIsland(lang)} style="font-size:${size}">${esc(ch.main)}${ch.sup ? `<sup>${esc(ch.sup)}</sup>` : ""}</div>`;
}
function linesHTML(d, ch, pitchColors, lang) {
  const C = d.colors, rpc = pc(d, ch.roots[0]);
  const seg = (arr, render) => arr.map(render).join(`<span class="sepc"> - </span>`);
  const voiced = (id, label) => {
    const isRoot = pc(d, id) === rpc;
    if (pitchColors) {
      const pitch = pitchAppearance(d, id, isRoot ? "root" : "tone");
      const root = isRoot ? ' class="pitch-root-mark"' : "";
      return `<span${root}${pitch.attrs} style="--pitch-color:${pitch.fill}">${label}</span>`;
    }
    return `<span style="color:${isRoot ? C.root : C.tone}">${label}</span>`;
  };
  const notes = seg(ch.fields, f => {
    const [nm, oc] = d.fields[f];
    return voiced(f, `${esc(nm)}<sub>${oc}</sub>`);
  });
  const nums = seg(ch.fields, f => voiced(f, esc(d.fields[f][5])));
  const nb = d.geom && d.geom.place ? 0 : ch.fields.filter(f => d.fields[f][3] === "bottom").length;
  return `<div class="lines"${pitchColors ? " data-pitch-colors" : ""}>
    ${nb ? `<div class="badge"${englishIsland(lang)}>${nb} BOTTOM NOTE${nb > 1 ? "S" : ""}</div>` : ""}
    <div class="notesline"${englishIsland(lang)}>${notes}</div>
    <div class="numline"${englishIsland(lang)}>${nums}</div></div>`;
}

return {
  pan, headerHTML, nameHTML, linesHTML,
  PITCH_COLORS, chordSets, esc, escA, labelSize, numSize,
};
})();
