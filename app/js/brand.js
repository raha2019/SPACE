"use strict";
/* ==================================================================
   BRAND — the SPACE logo, drawn once and used everywhere.

   The logo is the word SPACE. The opening under the A's crossbar is a
   doorway, and one dot at its right side is the doorknob. The A alone is
   the mark and the app icon. The full version adds what the letters stand
   for, in the same drawn capitals (no font needed).
   Rules: docs/BRANDING.md.

   Everything is lines, Bézier curves and a dot, so the same shapes give
   the page's inline SVG, the files in app/brand/ (tools/build_brand.mjs)
   and the drawing operators in the PDF report (report.js).
   Change the logo here, then run: npm run brand
   ================================================================== */
(function(root){

const NAME = "Spatial Planning Analyzer Configuration Engine";
const COLORS = {   // word: the letters and the doorknob; name: the full name; first: its five initials
  light: { word:"#18202e", name:"#465268", first:"#2563d8" },   // on white / light surfaces
  dark:  { word:"#e6ecf5", name:"#9aa6bd", first:"#5aa9ff" },   // on dark surfaces
  white: { word:"#ffffff", name:"#ffffff", first:"#ffffff" },   // one colour: on brand blue or a photo
  black: { word:"#000000", name:"#000000", first:"#000000" },   // one colour: engraving, laser, stamps
  page:  { word:"var(--text)", name:"var(--text-dim)", first:"var(--accent)" },   // follows the app theme
};
const BLUE = "#2563d8";

// ---- a path as [op, ...numbers] with op M, L, C or Z ----
function Path(){
  const p = [], K = 0.5522847;
  const o = {
    p,
    m(x, y){ p.push(["M", x, y]); return o; },
    l(...xy){ for(let i = 0; i < xy.length; i += 2) p.push(["L", xy[i], xy[i + 1]]); return o; },
    // a circle arc in quarter turns from angle a (in quarters, 0 = right, 1 = down), n quarters (negative = the other way)
    arc(cx, cy, r, a, n){
      const s = Math.sign(n), at = q => [Math.round(Math.cos(q * Math.PI / 2)), Math.round(Math.sin(q * Math.PI / 2))];
      for(let i = 0; i < Math.abs(n); i++){
        const [c1, s1] = at(a + s * i), [c2, s2] = at(a + s * (i + 1));
        p.push(["C", cx + r * (c1 - s * K * s1), cy + r * (s1 + s * K * c1), cx + r * (c2 + s * K * s2), cy + r * (s2 - s * K * c2), cx + r * c2, cy + r * s2]);
      }
      return o; },
    z(){ p.push(["Z"]); return o; },
  };
  return o;
}

// ---- the letters: capitals 28 high, lines `pen` thick, in a box from (0, 0) ----
const CAP = 28;
function letter(ch, pen){
  const i = pen / 2, B = CAP - i, P = Path(), r = (14 - i) / 2, R = 14 - i;
  switch(ch){
    case "S": return { w:22.5, p:P.m(19, i).l(i + r, i).arc(i + r, i + r, r, 3, -2).l(22.5 - i - r, 14).arc(22.5 - i - r, 14 + r, r, 3, 2).l(i, B).p };
    case "P": return { w:22.5, p:P.m(i, CAP).l(i, i, 16 - i, i).arc(16 - i, i + 6.5, 6.5, 3, 2).l(i, i + 13).p };
    case "A": return { w:22, p:P.m(i, CAP).l(i, 11).arc(11, 11, 11 - i, 2, 2).l(22 - i, CAP).m(i, 13).l(22 - i, 13).p };   // the bar is high: the opening has a door's shape
    case "C": return { w:21, p:P.m(21, i).l(14, i).arc(14, 14, R, 3, -2).l(21, B).p };
    case "E": return { w:17, p:P.m(17, i).l(i, i, i, B, 17, B).m(i, 14).l(15, 14).p };
    // the rest are only in the full name
    case "F": return { w:16, p:P.m(16, i).l(i, i, i, CAP).m(i, 14).l(14, 14).p };
    case "G": return { w:23, p:P.m(21, i).l(14, i).arc(14, 14, R, 3, -2).l(23 - i, B, 23 - i, 14, 14, 14).p };
    case "I": return { w:pen, p:P.m(i, 0).l(i, CAP).p };
    case "L": return { w:16, p:P.m(i, 0).l(i, B, 16, B).p };
    case "N": return { w:22, p:P.m(i, CAP).l(i, 0).m(22 - i, 0).l(22 - i, CAP).m(i, 1.4).l(22 - i, 26.6).p };
    case "O": return { w:27, p:P.m(13.5, i).arc(13.5, 14, R, 3, 4).z().p };
    case "R": return { w:22.5, p:P.m(i, CAP).l(i, i, 16 - i, i).arc(16 - i, i + 6.5, 6.5, 3, 2).l(i, i + 13).m(16 - i, i + 13).arc(16 - i, i + 19.5, 6.5, 3, 1).l(22.5 - i, CAP).p };
    case "T": return { w:20, p:P.m(0, i).l(20, i).m(10, i).l(10, CAP).p };
    case "U": return { w:22, p:P.m(i, 0).l(i, 17).arc(11, 17, 11 - i, 2, -2).l(22 - i, 0).p };
    case "Y": return { w:22, p:P.m(1.6, 1).l(11, 15.5, 20.4, 1).m(11, 15).l(11, CAP).p };
    case "Z": return { w:20, p:P.m(1, i).l(16, i, 4, B, 19.5, B).p };
  }
  throw new Error("brand.js: no letter " + ch);
}
const shift = (p, dx, dy, k = 1) => p.map(c => [c[0]].concat(c.slice(1).map((v, i) => v * k + (i % 2 ? dy : dx))));

// ---- the word ----
const PEN = 5, WORD = [], MARK_W = 22, KNOB = { x:0, y:21.8, r:1.8 };
const KNOB_X = 13.3;                                    // in the A's box: right of the middle of the opening
let WORD_W = 0;
{ const gap = { S:6.5, P:4.5, A:5, C:6, E:0 };
  for(const ch of "SPACE"){ const g = letter(ch, PEN); if(ch === "A") KNOB.x = WORD_W + KNOB_X; WORD.push(...shift(g.p, WORD_W, 0)); WORD_W += g.w + gap[ch]; } }
const MARK = letter("A", PEN).p;

// ---- the full name: two lines under the word, both as wide as it ----
const NAME_PEN = 4, NAME_GAP = 7, NAME_LINES = ["SPATIAL PLANNING ANALYZER", "CONFIGURATION ENGINE"];
const nameLine = (s, k, track) => {                     // track: extra space after every letter, to fill the width
  const first = [], other = []; let x = 0, start = true;
  for(const ch of s){
    if(ch === " "){ x += (13 + track) * k; start = true; continue; }
    const g = letter(ch, NAME_PEN); (start ? first : other).push(...shift(g.p, x, 0, k)); start = false; x += (g.w + 6 + track) * k; }
  return { first, other, w:x - (6 + track) * k };
};
const NAME_K = WORD_W / nameLine(NAME_LINES[0], 1, 0).w;
const LINES = NAME_LINES.map((s, n) => {
  const slack = WORD_W - nameLine(s, NAME_K, 0).w, l = nameLine(s, NAME_K, slack / (s.length - 1) / NAME_K), y = CAP + NAME_GAP + n * CAP * NAME_K * 1.75;
  return { first:shift(l.first, 0, y), other:shift(l.other, 0, y) };
});
const FULL_H = CAP + NAME_GAP + CAP * NAME_K * 2.75;

// ---- SVG ----
const num = n => String(+n.toFixed(3));
const svgD = p => p.map(c => c[0] + c.slice(1).map(num).join(" ")).join("");
const line = (p, pen, col) => `<path d="${svgD(p)}" fill="none" stroke="${col}" stroke-width="${num(pen)}"/>`;
const knob = (x, r, col) => `<circle cx="${num(x)}" cy="${KNOB.y}" r="${r}" fill="${col}"/>`;
const wordBody = c => line(WORD, PEN, c.word) + knob(KNOB.x, KNOB.r, c.word);
const markBody = (col, small) => line(MARK, PEN, col) + knob(small ? KNOB_X - 0.4 : KNOB_X, small ? 2.2 : KNOB.r, col);   // small: a bigger knob, so it survives at 16 px
const nameBody = c => LINES.map(l => line(l.other, NAME_PEN * NAME_K, c.name) + line(l.first, NAME_PEN * NAME_K, c.first)).join("");
function svg(w, h, body, o, label){
  const size = o.height ? ` width="${num(w * o.height / h)}" height="${num(o.height)}"` : "";
  const name = o.hidden ? ` aria-hidden="true"` : ` role="img" aria-label="${label || "SPACE"}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}"${size}${name}>${body}</svg>`;
}
const colors = o => COLORS[o.on || "page"];
/** The logo: the word. o: { on: a COLORS key, height, hidden } */
const logo = (o = {}) => svg(WORD_W, CAP, wordBody(colors(o)), o);
/** The word with the full name under it. */
const full = (o = {}) => svg(WORD_W, FULL_H, wordBody(colors(o)) + nameBody(colors(o)), o, `SPACE: ${NAME}`);
/** The A alone. */
const mark = (o = {}) => svg(MARK_W, CAP, markBody(colors(o).word, o.height && o.height <= 24), o);
/** The app icon: the white A on brand blue. square: no rounded corners (iOS); maskable: also smaller, for Android's own shapes. */
const icon = (o = {}) => { const k = o.maskable ? 1.75 : 2.3;
  return svg(96, 96, `<rect width="96" height="96"${o.square || o.maskable ? "" : ` rx="20"`} fill="${BLUE}"/><g transform="translate(${num(48 - MARK_W * k / 2)} ${num(48 - CAP * k / 2)}) scale(${k})">${markBody("#ffffff", o.small)}</g>`, o); };

// ---- PDF drawing operators: top-left at (x, y) in points from the page's bottom-left, y up ----
const rgb = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
const pdfD = p => p.map(c => c[0] === "Z" ? "h" : c.slice(1).map(num).join(" ") + " " + { M:"m", L:"l", C:"c" }[c[0]]).join(" ");
const pdfLine = (p, pen, col) => `${rgb(col)} RG ${num(pen)} w ${pdfD(p)} S`;
const pdfKnob = (x, col) => `${rgb(col)} rg ${pdfD(Path().m(x, KNOB.y - KNOB.r).arc(x, KNOB.y, KNOB.r, 3, 4).z().p)} f`;
/** o: { on, part:"logo" (default), "full" or "mark" }; height is the letters' height. */
function pdf(x, y, height, o = {}){
  const c = COLORS[o.on || "light"], k = height / CAP, n5 = n => n.toFixed(5), part = o.part || "logo";
  const ops = part === "mark" ? [pdfLine(MARK, PEN, c.word), pdfKnob(KNOB_X, c.word)] : [pdfLine(WORD, PEN, c.word), pdfKnob(KNOB.x, c.word)];
  if(part === "full") for(const l of LINES) ops.push(pdfLine(l.other, NAME_PEN * NAME_K, c.name), pdfLine(l.first, NAME_PEN * NAME_K, c.first));
  return `q ${n5(k)} 0 0 ${n5(-k)} ${num(x)} ${num(y)} cm 0 J 0 j ${ops.join(" ")} Q`;
}

root.Brand = { NAME, COLORS, logo, full, mark, icon, pdf, ratio:WORD_W / CAP, fullRatio:WORD_W / FULL_H, fullHeight:FULL_H / CAP };

// ---- fill the page's logo spots: <a data-brand="logo" data-brand-height="17">SPACE</a> ----
if(typeof document !== "undefined")
  document.querySelectorAll("[data-brand]").forEach(e => { e.innerHTML = (e.dataset.brand === "mark" ? mark : logo)({ height:+e.dataset.brandHeight || 17 }); });
})(typeof window !== "undefined" ? window : globalThis);
