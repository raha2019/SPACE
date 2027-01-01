"use strict";
/* ==================================================================
   LAYOUT REPORT (PDF) — one file with everything the Analysis shows:
   the score and how it was built, the gate, every issue with its fix,
   each heatmap drawn over the plan with its results and the code checks
   behind it, the work-zone checks, and the equipment list.

   Report.exportPdf() runs each floor plan of the project in turn (the
   same switch Plans.scoreAll uses), runs every heatmap through the one
   sim pipeline (runSingleSim → _simResultCache / _simLastGrid), draws
   the plan with PlanRender and the elements onto a canvas, and writes
   the PDF itself: no library. Text is real text (Helvetica, WinAnsi);
   pictures are JPEGs. Arial has Helvetica's widths, so a canvas measures
   the text for wrapping.
   ================================================================== */
(function(){

const PG = { w:612, h:792, m:42 };                    // US Letter, points
const CW = PG.w - 2 * PG.m;                            // content width
// the light palette (css/light.css, docs/BRANDING.md): paper is always light
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const RGB = {
  ink:hex("#18202e"), dim:hex("#465268"), mute:hex("#5f6b80"), line:hex("#dde3ec"), band:hex("#f2f5fa"),
  pass:hex("#16804f"), warn:hex("#9a5b00"), fail:hex("#c8303f"), info:hex("#2f5fcc"),
};
const STATUS = { pass:["PASS", RGB.pass], warn:["CHECK", RGB.warn], fail:["FAIL", RGB.fail] };
const SEV = { crit:["CRITICAL", RGB.fail], warn:["WARNING", RGB.warn], notice:["NOTICE", RGB.info] };
const HEAT = [   // metric → heatmap, legend (colour as it shows on white, label)
  { metric:"egress", sim:"egress" }, { metric:"access", sim:"ada" }, { metric:"fire", sim:"fire" },
  { metric:"noise", sim:"noise" }, { metric:"air", sim:"fumes" },
];
const mix = (c, a) => c.map(v => (v * a + 255 * (1 - a)) / 255);
function legendOf(k){
  const lim = typeof NFPA_MAX_TRAVEL_DISTANCE_FT !== "undefined" ? NFPA_MAX_TRAVEL_DISTANCE_FT : 200;
  return ({
    ada:    [[[55,185,95],.55,"44 in or more clear"], [[230,165,45],.65,"36 to 44 in"], [[220,55,55],.65,"under 36 in (narrow spot)"]],
    egress: [[[50,140,240],.7,"Exit"], [[55,185,55],.55,"Near"], [[230,140,40],.65,"Toward the limit"], [[220,50,50],.65,`Beyond ${lim} ft`]],
    noise:  [[[55,185,95],.45,"under 70 dBA"], [[230,210,50],.55,"70 to 85 dBA"], [[230,140,40],.65,"85 to 90 dBA"], [[220,45,45],.7,"over 90 dBA (shift average)"]],
    fire:   [[[19,236,19],.6,"Low risk"], [[236,19,19],.6,"High fire risk"]],
    fumes:  [[[171,48,232],.6,"Light odor"], [[232,140,48],.7,"Strong fumes"]],
  })[k] || [];
}

// ---------------- text: WinAnsi + widths ----------------
const CP = { 0x20AC:0x80,0x201A:0x82,0x0192:0x83,0x201E:0x84,0x2026:0x85,0x2020:0x86,0x2021:0x87,0x02C6:0x88,0x2030:0x89,0x0160:0x8A,0x2039:0x8B,
  0x0152:0x8C,0x017D:0x8E,0x2018:0x91,0x2019:0x92,0x201C:0x93,0x201D:0x94,0x2022:0x95,0x2013:0x96,0x2014:0x97,0x02DC:0x98,0x2122:0x99,0x0161:0x9A,
  0x203A:0x9B,0x0153:0x9C,0x017E:0x9E,0x0178:0x9F };
const SUB = { "≤":"<=", "≥":">=", "→":"->", "←":"<-", "↔":"<->", "✓":"OK", "✔":"OK", "✗":"x", "✕":"x", "⚠":"!", "−":"-", "≈":"~", "ⓘ":"(i)", "⟷":"<->", "⇅":"" };
function clean(s){
  s = String(s == null ? "" : s).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  let o = "";
  for(const ch of s){
    if(SUB[ch] != null){ o += SUB[ch]; continue; }
    const c = ch.codePointAt(0);
    if(c === 9 || c === 10 || c === 13){ o += " "; continue; }
    if(c < 32) continue;
    if(c <= 0x7E || (c >= 0xA0 && c <= 0xFF) || CP[c]){ o += ch; continue; }
    if(c > 0xFFFF || (c >= 0x2190 && c <= 0x2BFF) || (c >= 0xFE00 && c <= 0xFE0F)) continue;   // emoji, arrows, symbols
    o += "?";
  }
  return o.replace(/\s+/g, " ").trim();
}
const win = s => { let o = ""; for(const ch of s){ const c = ch.codePointAt(0); o += String.fromCharCode(CP[c] || (c <= 0xFF ? c : 63)); } return o; };
const pdfStr = s => "(" + win(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
let _mctx = null;
function textW(s, size, bold){
  if(!_mctx) _mctx = document.createElement("canvas").getContext("2d");
  _mctx.font = `${bold ? "bold " : ""}100px Arial, Helvetica, sans-serif`;
  return _mctx.measureText(s).width * size / 100;
}
function wrap(s, w, size, bold){
  const words = clean(s).split(" "), lines = []; let cur = "";
  for(const wd of words){
    const t = cur ? cur + " " + wd : wd;
    if(textW(t, size, bold) <= w || !cur){ cur = t; continue; }
    lines.push(cur); cur = wd;
  }
  if(cur) lines.push(cur);
  // a single word wider than the line: cut it
  return lines.flatMap(l => { if(textW(l, size, bold) <= w) return [l]; const out = []; let c = "";
    for(const ch of l){ if(textW(c + ch, size, bold) > w && c){ out.push(c); c = ch; } else c += ch; } if(c) out.push(c); return out; });
}

// ---------------- the PDF document ----------------
function Doc(){
  const pages = [], images = [];
  let pg = null;
  const f = n => (+n).toFixed(2);
  const col = (c, stroke) => `${f(c[0])} ${f(c[1])} ${f(c[2])} ${stroke ? "RG" : "rg"}`;
  const d = {
    y:0, pages, images,
    page(){ pg = { ops:[], imgs:new Set() }; pages.push(pg); d.y = PG.m + 14; return pg; },
    room(h){ return d.y + h <= PG.h - PG.m - 20; },
    ensure(h){ if(!d.room(h)) d.page(); },
    text(x, y, s, o){ o = o || {}; const size = o.size || 9.5, t = clean(s); if(!t) return 0;
      const w = textW(t, size, o.bold);
      const xx = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
      pg.ops.push(`BT /${o.bold ? "F2" : "F1"} ${f(size)} Tf ${col(o.color || RGB.ink)} ${f(xx)} ${f(PG.h - y)} Td ${pdfStr(t)} Tj ET`);
      return w; },
    rect(x, y, w, h, o){ o = o || {};
      if(o.fill) pg.ops.push(`q ${col(o.fill)} ${f(x)} ${f(PG.h - y - h)} ${f(w)} ${f(h)} re f Q`);
      if(o.stroke) pg.ops.push(`q ${col(o.stroke, true)} ${f(o.lw || 0.6)} w ${f(x)} ${f(PG.h - y - h)} ${f(w)} ${f(h)} re S Q`); },
    line(x1, y1, x2, y2, o){ o = o || {}; pg.ops.push(`q ${col(o.color || RGB.line, true)} ${f(o.lw || 0.6)} w ${f(x1)} ${f(PG.h - y1)} m ${f(x2)} ${f(PG.h - y2)} l S Q`); },
    addImage(cv){
      const data = atob(cv.toDataURL("image/jpeg", 0.88).split(",")[1]);
      images.push({ w:cv.width, h:cv.height, data }); return images.length - 1; },
    image(i, x, y, w, h){ pg.imgs.add(i); pg.ops.push(`q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(PG.h - y - h)} cm /Im${i} Do Q`); },
    // the logo (js/brand.js), drawn as lines: x, top y, height of the letters, part
    brand(x, y, h, part){ pg.ops.push(Brand.pdf(x, PG.h - y, h, { part })); },
    // a wrapped paragraph at the cursor; returns its height
    para(s, o){ o = o || {}; const size = o.size || 9.5, lh = o.lh || size * 1.32, x = o.x != null ? o.x : PG.m, w = o.w || CW;
      const lines = wrap(s, w, size, o.bold); let h = 0;
      for(const l of lines){ d.ensure(lh); d.text(x, d.y + size, l, { size, bold:o.bold, color:o.color }); d.y += lh; h += lh; }
      d.y += o.after != null ? o.after : 3; return h; },
    h1(s){ d.ensure(40); d.text(PG.m, d.y + 17, s, { size:17, bold:true }); d.y += 26; },
    h2(s, right){ d.ensure(34); d.y += 6; d.text(PG.m, d.y + 12, s, { size:12.5, bold:true });
      if(right) d.text(PG.w - PG.m, d.y + 12, right, { size:10, bold:true, color:RGB.dim, align:"right" });
      d.y += 17; d.line(PG.m, d.y, PG.w - PG.m, d.y, { color:RGB.line }); d.y += 7; },
    h3(s){ d.ensure(26); d.y += 3; d.text(PG.m, d.y + 10, s, { size:10.5, bold:true, color:RGB.dim }); d.y += 15; },
    pill(x, y, label, c, size){ size = size || 7.5; const w = textW(clean(label), size, true) + 8;
      d.rect(x, y, w, size + 5, { fill:mix(c.map(v => v * 255), 0.16) }); d.text(x + 4, y + size + 1.6, label, { size, bold:true, color:c }); return w; },
    /* cols:[{label,w,align}], rows:[[cell]] where a cell is text or {t,color,bold,pill,sub} */
    table(cols, rows, o){ o = o || {}; const size = o.size || 8.6, lh = size * 1.3, pad = 4;
      const head = () => { d.ensure(lh + 2 * pad + lh); d.rect(PG.m, d.y, CW, lh + pad * 1.4, { fill:RGB.band }); let x = PG.m;
        for(const c of cols){ d.text(c.align === "right" ? x + c.w - pad : x + pad, d.y + size + 2.2, c.label, { size:size - 0.6, bold:true, color:RGB.dim, align:c.align === "right" ? "right" : "left" }); x += c.w; }
        d.y += lh + pad * 1.4; };
      head();
      for(const r of rows){
        const cells = r.map((c, i) => { const v = c && typeof c === "object" ? c : { t:c };
          const w = cols[i].w - 2 * pad;
          const subs = (Array.isArray(v.sub) ? v.sub : v.sub ? [v.sub] : []).map(x => typeof x === "object" ? x : { t:x });
          return { v, lines: v.pill ? [clean(v.t)] : wrap(v.t, w, size, v.bold), sub: subs.flatMap(x => wrap(x.t, w, size - 1.2).map(l => ({ l, color:x.color || RGB.mute }))) }; });
        const h = Math.max(...cells.map(c => c.lines.length * lh + c.sub.length * (lh - 1.5))) + pad * 1.4;
        if(!d.room(h)){ d.page(); head(); }
        let x = PG.m;
        cells.forEach((c, i) => { const cl = cols[i]; let yy = d.y + pad * 0.7;
          if(c.v.pill){ if(c.lines[0]) d.pill(x + pad, yy, c.lines[0], c.v.color || RGB.info, size - 1.4); }
          else for(const l of c.lines){ d.text(cl.align === "right" ? x + cl.w - pad : x + pad, yy + size, l, { size, bold:c.v.bold, color:c.v.color, align:cl.align === "right" ? "right" : "left" }); yy += lh; }
          if(c.v.pill) yy += lh;
          for(const l of c.sub){ d.text(x + pad, yy + size - 1.2, l.l, { size:size - 1.2, color:l.color }); yy += lh - 1.5; }
          x += cl.w; });
        d.y += h; d.line(PG.m, d.y, PG.w - PG.m, d.y, { color:RGB.line, lw:0.4 });
      }
      d.y += 8; },
    // the finished file
    bytes(title, footer){
      pages.forEach((p, i) => { pg = p;
        d.line(PG.m, PG.h - PG.m + 4, PG.w - PG.m, PG.h - PG.m + 4, { color:RGB.line, lw:0.4 });
        d.brand(PG.m, PG.h - PG.m + 8.2, 8, "mark");
        d.text(PG.m + 11, PG.h - PG.m + 15, footer, { size:7.2, color:RGB.mute });
        d.text(PG.w - PG.m, PG.h - PG.m + 15, `Page ${i + 1} of ${pages.length}`, { size:7.2, color:RGB.mute, align:"right" }); });
      const objs = [], add = s => (objs.push(s), objs.length);
      const cat = add(""), root = add(""), info = add(`<< /Title ${pdfStr(clean(title))} /Producer (SPACE) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}) >>`);
      const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
      const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
      const im = images.map(x => add(`<< /Type /XObject /Subtype /Image /Width ${x.w} /Height ${x.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${x.data.length} >>\nstream\n${x.data}\nendstream`));
      const kids = pages.map(p => { const c = p.ops.join("\n"), cid = add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
        const xo = p.imgs.size ? ` /XObject << ${[...p.imgs].map(i => `/Im${i} ${im[i]} 0 R`).join(" ")} >>` : "";
        return add(`<< /Type /Page /Parent ${root} 0 R /MediaBox [0 0 ${PG.w} ${PG.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xo} >> /Contents ${cid} 0 R >>`); });
      objs[cat - 1] = `<< /Type /Catalog /Pages ${root} 0 R >>`;
      objs[root - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
      let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"; const offs = [];
      objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
      const xref = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("");
      out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      const b = new Uint8Array(out.length); for(let i = 0; i < out.length; i++) b[i] = out.charCodeAt(i) & 255;
      return b; },
  };
  return d;
}

// ---------------- the plan as a picture ----------------
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
function themed(svg){
  const vars = {}; for(const kv of (PlanRender.THEME.paper + "--sans:Arial,Helvetica,sans-serif;--mono:Consolas,monospace;").split(";")){ const i = kv.indexOf(":"); if(i > 0) vars[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
  return svg.replace(/var\((--[\w-]+)(?:,([^)]*))?\)/g, (m, k, fb) => vars[k] || (fb || "").trim() || "#888");
}
function boundsOf(model, els){
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const put = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
  for(const id in (model.nodes || {})) put(model.nodes[id].x, model.nodes[id].y);
  for(const e of els){ const r = Math.hypot(e.w, e.h) / 2; put(e.x - r, e.y - r); put(e.x + r, e.y + r); }
  if(!isFinite(x1)) return null;
  return { x1:x1 - 2, y1:y1 - 2, x2:x2 + 2, y2:y2 + 2 };
}
async function planCanvas(model, els, fr, grid, maxW, maxH){
  const b = boundsOf(model, els); if(!b) return null;
  const wFt = b.x2 - b.x1, hFt = b.y2 - b.y1, s = Math.min((maxW || 1500) / wFt, (maxH || 1200) / hFt);
  const W = Math.max(1, Math.round(wFt * s)), H = Math.max(1, Math.round(hFt * s));
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  const X = x => (x - b.x1) * s, Y = y => (y - b.y1) * s;
  // the heatmap under the plan, as in the editor
  if(grid && fr && grid.wU > 0 && grid.hU > 0 && !grid.stretched && typeof simCellsToCanvas === "function"){
    const rx = grid.rx * fr.wFt / grid.wU, ry = grid.ry * fr.hFt / grid.hU;
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(simCellsToCanvas(grid.cols, grid.rows, new Uint32Array(grid.buf)), X(fr.ox), Y(fr.oy), grid.cols * rx * s, grid.rows * ry * s);
    ctx.restore();
  }
  // rooms, walls, doors and windows (PlanRender, as the editor draws them)
  const PPF = PlanRender.PPF, unit = (model.unit || (state.scale && state.scale.unit) || "ft");
  const body = PlanRender.svg(model, { zoom:s / PPF, unit, labels:true, dims:false });
  const svg = themed(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${b.x1 * PPF} ${b.y1 * PPF} ${wFt * PPF} ${hFt * PPF}">${body}</svg>`);
  try{ ctx.drawImage(await loadImg("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)), 0, 0, W, H); }catch(e){ console.warn("[report] plan drawing failed", e); }
  // the elements
  const FF = { table:"rgba(196,160,110,.30)", shelf:"rgba(150,160,178,.32)", cart:"rgba(170,176,190,.28)", cabinet:"rgba(120,128,142,.40)", chair:"rgba(110,120,140,.32)" };
  const fs = Math.max(9, Math.min(13, s * 0.9));
  const labels = [];
  for(const e of els){
    const def = allZoneDefs().find(x => x.id === e.defId); if(!def) continue;
    const furn = typeof isFurnitureDef === "function" && isFurnitureDef(def) ? def.subtype : null;
    const fill = e.floor ? "rgba(90,140,220,.06)" : e.structural ? "rgba(91,100,117,.55)" : furn ? (FF[furn] || FF.table) : "rgba(120,140,170,.20)";
    const stroke = e.floor ? "#8aa4cc" : e.structural ? "#5b6475" : furn === "table" ? "#a8845a" : (def.color || "#6c7a96");
    ctx.save(); ctx.translate(X(e.x), Y(e.y)); ctx.rotate((e.rot || 0) * Math.PI / 180);
    ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = 1.4; if(e.floor) ctx.setLineDash([6, 4]);
    const w = e.w * s, h = e.h * s, sh = def.shapes && def.shapes[0];
    ctx.beginPath();
    if((sh && (sh.type === "ellipse" || sh.type === "circle")) || furn === "chair") ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if(sh && sh.type === "polygon" && Array.isArray(sh.points)) sh.points.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](-w / 2 + p.x / 100 * w, -h / 2 + p.y / 100 * h));
    else ctx.rect(-w / 2, -h / 2, w, h);
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    if(!(e.structural && !e.floor && Math.min(e.w, e.h) < 2.5) && furn !== "chair") labels.push({ e, t:def.short || def.label || def.id, big:e.floor });
  }
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for(const l of labels){
    ctx.font = `600 ${l.big ? fs + 1 : fs}px Arial, Helvetica, sans-serif`;
    const t = clean(l.t), tw = ctx.measureText(t).width, x = X(l.e.x), y = Y(l.e.y);
    ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillRect(x - tw / 2 - 2, y - fs * 0.62, tw + 4, fs * 1.24);
    ctx.fillStyle = "#2c3748"; ctx.fillText(t, x, y);
  }
  return cv;
}

// ---------------- gather one floor plan ----------------
function simRows(k, r){
  const u = (state.scale && state.scale.unit) || "ft", pct = (a, b) => b > 0 ? (a / b * 100).toFixed(1) + "%" : "0%", out = [];
  const row = (a, b, c) => out.push([a, String(b), c || ""]);
  if(k === "ada"){ const c = r.corr || {}; row("Open floor under 36 in clear (narrow spots, not necessarily on a route)", `${pct(c.fail || 0, c.free || 0)} of the open floor`, c.fail > 0 ? "fail" : "pass");
    row("Open floor 36 to 44 in clear", pct(c.marginal || 0, c.free || 0), c.marginal > 0 ? "warn" : "pass"); row("Narrow doors", (r.doors || []).length, (r.doors || []).length ? "warn" : "pass"); }
  else if(k === "egress"){ const ec = r.exitCap || {}, lim = typeof NFPA_MAX_TRAVEL_DISTANCE_FT !== "undefined" ? NFPA_MAX_TRAVEL_DISTANCE_FT : 200, dl = typeof NFPA_MAX_DEAD_END_FT !== "undefined" ? NFPA_MAX_DEAD_END_FT : 20;
    row("Exits", ec.exitCount, ec.exitCount > 0 ? "pass" : "fail"); row("Longest travel to an exit", `${(r.maxTravel || 0).toFixed(0)} ${u} (limit ${lim})`, r.maxTravel > lim ? "fail" : "pass");
    row("Occupant load", r.occupants); row("Exit capacity", ec.capacity, ec.capacity >= r.occupants ? "pass" : "warn"); row("Longest dead end", `${(r.deadEnd || 0).toFixed(0)} ${u} (limit ${dl})`, r.deadEnd > dl ? "warn" : "pass"); }
  else if(k === "noise"){ row("Noise sources", r.sources != null ? r.sources : "-"); row("Loudest spot", `${(r.maxDb || 0).toFixed(0)} dBA`, r.pelCells > 0 ? "fail" : r.actionCells > 0 ? "warn" : "pass");
    row("Average level", `${(r.meanDb || 0).toFixed(0)} dBA`); row("Floor at or over the action level (85 dBA)", pct(r.actionCells, r.totalCells), r.actionCells > 0 ? "warn" : "pass"); row("Floor at or over the limit (90 dBA)", pct(r.pelCells, r.totalCells), r.pelCells > 0 ? "fail" : "pass"); }
  else if(k === "fire"){ row("Extinguishers", r.count, r.count > 0 ? "pass" : "fail"); row("Tools that can start a fire", r.tools); row("Not covered", r.beyond, r.beyond > 0 ? "warn" : "pass");
    if(r.worst) row("Highest exposure", `${r.worst.label} (${r.worst.covered ? "covered" : "not covered"})`, r.worst.covered ? "pass" : "fail"); }
  else if(k === "fumes"){ row("Fume sources", r.sources); row("Hoods / exhaust", r.hoods, r.hoods > 0 ? "pass" : r.sources > 0 ? "warn" : "pass"); row("Not captured", r.uncovered, r.uncovered > 0 ? "warn" : "pass");
    if(r.worst) row("Strongest plume", `${r.worst.label} (${r.worst.captured ? "captured" : "not captured"})`, r.worst.captured ? "pass" : "fail"); }
  return out;
}
const copy = o => o == null ? o : JSON.parse(JSON.stringify(o));
async function gatherPlan(name){
  if(typeof evaluate === "function") evaluate();
  if(window.PlanSync) PlanSync.sync({ render:false });
  const fr = window.PlanSync && PlanSync.frame(), model = state.engineModel || { nodes:{}, walls:[], openings:[], rooms:[] };
  const els = window.PlanSync ? PlanSync.elements() : [];
  const P = { name, score:state.score, gate:state.gate, scoreMath:copy(state.scoreMath), metricRows:copy(state.metricRows || {}), metricTerms:copy(state.metricTerms || {}),
              metricInfo:copy(state.metricInfo || {}), metrics:copy(state.metrics || {}), flags:copy(state.flags || []),
              cc:state.codeChecks_ && !state.codeChecks_.error ? copy(state.codeChecks_.groups) : [],
              wz:state.workZones_ && !state.workZones_.error && state.workZones_.hasZones ? copy(state.workZones_.rows) : [],
              rooms:(model.rooms || []).filter(r => PlanRender.validRoom(model, r)).map(r => { const a = PlanRender.polyArea(model, r.nodes); return { name:r.name, area:a, occ:typeof occText === "function" ? occText(a, r) : "" }; }),
              items:els.filter(e => !e.structural).length, heat:{} };
  P.base = await planCanvas(model, els, fr, null);
  if(typeof runSingleSim === "function" && typeof SIM_CANVAS_IDS !== "undefined" && fr){
    for(const h of HEAT){
      const cid = SIM_CANVAS_IDS[h.sim]; delete _simLastGrid[cid]; _simResultCache[h.sim] = null;
      try{ runSingleSim(h.sim); }catch(e){ console.warn("[report] heatmap", h.sim, e); }
      const res = _simResultCache[h.sim], g = _simLastGrid[cid];
      P.heat[h.sim] = { rows:res ? simRows(h.sim, res) : [], img:res && g ? await planCanvas(model, els, fr, g) : null };
    }
  }
  return P;
}

// ---------------- writing it ----------------
const gateTxt = g => (STATUS[g] || ["-", RGB.mute]);
const statusCell = s => STATUS[s] ? { t:STATUS[s][0], pill:true, color:STATUS[s][1] } : { t:String(s || "").toUpperCase(), pill:!!s, color:RGB.info };
function srcTxt(r){
  const S = (window.CodeChecks && CodeChecks.SOURCES) || {};
  return (r.src || []).map(c => c.at ? `${(S[c.id] || {}).title || c.id}, ${c.at}` : ((S[c.id] || {}).title || c.id)).join("; ");
}
function picture(d, cv, maxH){
  if(!cv) return;
  if(cv._pdfIdx == null) cv._pdfIdx = d.addImage(cv);
  const i = cv._pdfIdx; let w = CW, h = cv.height * w / cv.width;
  if(h > maxH){ h = maxH; w = cv.width * h / cv.height; }
  d.ensure(h + 6); d.rect(PG.m + (CW - w) / 2 - 0.5, d.y - 0.5, w + 1, h + 1, { stroke:RGB.line });
  d.image(i, PG.m + (CW - w) / 2, d.y, w, h); d.y += h + 8;
}
function legend(d, k){
  const L = legendOf(k); if(!L.length) return;
  d.ensure(16); let x = PG.m;
  for(const [c, a, t] of L){ d.rect(x, d.y + 1, 9, 9, { fill:mix(c, a) }); x += 13; x += d.text(x, d.y + 8.6, t, { size:8, color:RGB.dim }) + 12; }
  d.y += 18;
}
function scoreBlock(d, score, gate, sub){
  d.ensure(56);
  const y0 = d.y;
  const w = d.text(PG.m, y0 + 34, score == null ? "-" : String(score), { size:38, bold:true });
  d.text(PG.m + w + 4, y0 + 34, "/ 100", { size:11, color:RGB.mute });
  const g = gateTxt(gate); d.pill(PG.m + w + 44, y0 + 22, g[0], g[1], 9);
  if(sub) d.text(PG.m + w + 44, y0 + 46, sub, { size:8.5, color:RGB.dim });
  d.y = y0 + 58;
}
function writePlan(d, P, multi){
  d.page();
  d.h1(multi ? `Floor plan: ${P.name}` : "Layout and score");
  if(!P.base){ d.para("Nothing is drawn on this floor plan yet, so it isn't scored.", { color:RGB.dim }); return; }
  const cnt = { crit:0, warn:0, notice:0 }; for(const f of P.flags) if(cnt[f.severity] != null) cnt[f.severity]++;
  scoreBlock(d, P.score, P.gate, `${cnt.crit} critical, ${cnt.warn} warning${cnt.warn === 1 ? "" : "s"}, ${cnt.notice} notice${cnt.notice === 1 ? "" : "s"} · ${P.items} item${P.items === 1 ? "" : "s"} on the plan`);
  picture(d, P.base, 340);
  if(P.rooms.length) d.table([{ label:"Room", w:250 }, { label:"Area", w:120, align:"right" }, { label:"Occupancy", w:CW - 370 }],
    P.rooms.map(r => [r.name || "Room", `${Math.round(r.area)} sq ft`, r.occ]));

  // how the score was built
  const S = P.scoreMath;
  if(S){
    d.h2("How the score was built");
    d.para("Each check scores pass 5, check 3.5, fail 1 to 3 (by the share of items that pass). A bar is half its average check plus half its worst. Points = 20 + 80 × (bar - 1) / 4, so a bar of 1 gives 20 and 5 gives 100. The score is the weighted average of the points.", { size:8.6, color:RGB.dim, after:6 });
    d.table([{ label:"Bar", w:200 }, { label:"Bar (1-5)", w:80, align:"right" }, { label:"Points", w:80, align:"right" }, { label:"Weight", w:80, align:"right" }, { label:"Adds", w:CW - 440, align:"right" }],
      S.bars.map(b => b.v == null ? [b.label, { t:"n/a", color:RGB.mute }, "-", `${Math.round(b.w * 100)}%`, "-"]
        : [b.label, (+b.v).toFixed(2), (+b.pts).toFixed(1), `${Math.round(b.w * 100)}%`, (b.pts * b.w).toFixed(2)]));
    d.para(`Weighted average = ${(+S.sum).toFixed(2)} ÷ ${(+S.wsum).toFixed(2)} = ${(+S.avg).toFixed(2)}, rounded ${S.rounded}.`, { size:9 });
    if(S.weightsFrom) d.para(`Weights by room use: this floor plan's weights are its rooms' weights blended by floor area (${S.weightsFrom.map(x => `${x.label} ${Math.round(x.frac * 100)}%${x.own ? "" : ", global weights"}`).join("; ")}).`, { size:9, color:RGB.dim });
    const why = [S.reasons.checksFail.length ? `failing code checks (${S.reasons.checksFail.join("; ")})` : "",
                 (S.reasons.zonesFail || []).length ? `work zones (${S.reasons.zonesFail.join("; ")})` : "",
                 S.reasons.layoutCrit ? `${S.reasons.layoutCrit} critical layout issue${S.reasons.layoutCrit > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
    d.para(`Gate: ${gateTxt(S.gate)[0]}.` + (S.gate === "fail" ? ` It fails because of ${why}. A failing layout is capped at 59, so the score is ${S.final}.` : ` No cap: the score is ${S.final}.`), { size:9, bold:S.gate === "fail" });
  }

  // issues
  d.h2("Issues", P.flags.length ? `${P.flags.length}` : "none");
  if(!P.flags.length) d.para("No issues found.", { color:RGB.dim });
  const order = { crit:0, warn:1, notice:2 };
  for(const f of P.flags.slice().sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3))){
    const sv = SEV[f.severity] || ["NOTE", RGB.info];
    d.ensure(30); d.pill(PG.m, d.y, sv[0], sv[1]); const pw = 60;
    const tl = wrap(f.title, CW - pw - 8, 9.5, true);
    tl.forEach((l, i) => { if(i) d.ensure(13); d.text(PG.m + pw + 6, d.y + 9, l, { size:9.5, bold:true }); d.y += 12.5; });
    if(f.why) d.para(f.why, { x:PG.m + pw + 6, w:CW - pw - 6, size:8.4, color:RGB.dim, after:1 });
    if(f.fix) d.para("Fix: " + f.fix, { x:PG.m + pw + 6, w:CW - pw - 6, size:8.4, after:6 });
  }

  // one section per heatmap: the picture, its results and the code checks behind it
  for(const h of HEAT){
    const md = METRIC_DEFS.find(m => m.id === h.metric); if(!md) continue;
    const H = P.heat[h.sim] || {}, v = P.metrics[md.id];
    d.page(); d.h2(md.label, v == null ? "not scored" : `bar ${(+v).toFixed(2)} / 5`);
    if(H.img){ picture(d, H.img, 270); legend(d, h.sim); }
    else d.para("No heatmap: draw the walls and place the equipment first.", { color:RGB.mute });
    if(H.rows && H.rows.length){ d.h3("Heatmap results");
      d.table([{ label:"Measure", w:CW - 170 }, { label:"Value", w:170 }], H.rows.map(r => [r[0], { t:r[1], bold:true }])); }
    const rows = P.cc.filter(g => (md.groups || []).includes(g.id)).flatMap(g => g.rows);
    if(rows.length){ d.h3("Code checks");
      d.table([{ label:"", w:58 }, { label:"Check", w:220 }, { label:"Value", w:120 }, { label:"Limit", w:CW - 398 }],
        rows.map(r => [statusCell(r.status), { t:r.label, bold:true, sub:[r.items && r.items.length ? { t:`Affected: ${r.items.slice(0, 8).join("; ")}${r.items.length > 8 ? ` and ${r.items.length - 8} more` : ""}.`, color:RGB.dim } : null, srcTxt(r) ? `Source: ${srcTxt(r)}` : null].filter(Boolean) }, r.value, r.limit])); }
  }
  // work zones and the design bars
  d.page();
  const wzv = P.metrics.workzones;
  d.h2("Work zones", wzv == null ? "not scored" : `bar ${(+wzv).toFixed(2)} / 5`);
  if(P.wz.length) d.table([{ label:"", w:58 }, { label:"Check", w:250 }, { label:"Value", w:CW - 308 }],
    P.wz.map(r => [statusCell(r.status), { t:r.label, bold:true, sub:r.items && r.items.length ? r.items.slice(0, 8).join("; ") : "" }, r.value]));
  else d.para((P.metricInfo.workzones || "No machine has work zones placed yet") + ".", { color:RGB.dim });
  for(const id of ["congestion", "safety"]){
    const md = METRIC_DEFS.find(m => m.id === id); if(!md) continue;
    const v = P.metrics[id], terms = P.metricTerms[id];
    d.h2(md.label, v == null ? "not scored" : `bar ${(+v).toFixed(2)} / 5`);
    if(terms && terms.length) d.table([{ label:"Part", w:CW - 110 }, { label:"Adds", w:110, align:"right" }], terms.map(([t, x], i) => [t, i ? (x < 0 ? "-" : "+") + Math.abs(x).toFixed(2) : (+x).toFixed(2)]));
    else d.para((P.metricInfo[id] || "Nothing to measure") + ": left out of the score.", { color:RGB.dim });
  }
}
function writeEquipment(d){
  if(!window.Boe) return;
  const all = Boe.items(); if(!all.length) return;
  d.page(); d.h1("Equipment list");
  d.para(`${all.length} item${all.length === 1 ? "" : "s"} in this configuration${window.Plans && Plans.multi() ? ", across every floor plan" : ""}, by room.`, { color:RGB.dim, after:8 });
  const W = window.Workstations;
  const status = x => { const st = Boe.status(x);
    return st.state === "placed" ? { t:"Placed", color:RGB.pass } : st.state === "wrong" ? { t:`In ${st.where} on the plan`, color:RGB.fail }
         : st.state === "elsewhere" ? { t:`On the plan in ${st.where}`, color:RGB.warn } : st.state === "toplace" ? { t:"To place", color:RGB.warn } : { t:st.state || "", color:RGB.dim }; };
  const fpOf = r => { const pr = r.planRoom && Boe.planRoomById(r.planRoom); return pr && window.Plans && Plans.multi() ? pr.fpName : ""; };
  const group = Boe.rooms().map(r => ({ name:fpOf(r) ? `${r.name} (${fpOf(r)})` : r.name, defs:all.filter(x => x.boeRoom === r.id) })).concat([{ name:"Not in a room", defs:all.filter(x => !Boe.room(x.boeRoom)) }]).filter(g => g.defs.length);
  for(const g of group){
    d.h2(g.name, `${g.defs.length} item${g.defs.length === 1 ? "" : "s"}`);
    d.table([{ label:"Tag", w:62 }, { label:"Item", w:180 }, { label:"Make · model", w:120 }, { label:"Workstation", w:86 }, { label:"On the plan", w:CW - 448 }],
      g.defs.map(x => { const L = x.library || {}, ws = W && W.of(x);
        const surf = typeof isSurfaceDef === "function" && isSurfaceDef(x);
        return [x.tag || "", { t:x.label, bold:true }, [L.make, L.model].filter(Boolean).join(" "), ws ? W.name(ws) : (surf ? { t:"none (table only)", color:RGB.mute } : ""), status(x)]; }), { size:8.2 });
  }
}

let _busy = false;
async function exportPdf(opts){
  opts = opts || {};
  if(_busy) return false; _busy = true;
  const say = (m, ms) => { if(window.Engine && Engine.isOpen && Engine.isOpen()) Engine.notify(m); else if(window.ProjectViews && ProjectViews.toast) ProjectViews.toast(m, null, ms); };
  say("Building the report: running every heatmap…");
  await new Promise(r => setTimeout(r, 30));
  const wasChip = document.querySelector(".hm-chip.sim-active:not(#simClearBtn)");
  try{
    const proj = (window.Projects && Projects.active && Projects.active()) || {};
    const pname = proj.name || "Layout";
    const cfgName = k => (typeof _cfgName === "function" ? _cfgName(k) : (PRESETS[k] && PRESETS[k].name)) || "Current configuration";
    const multiAll = !!(window.Plans && Plans.multi());
    // what to include (opts from the Export report dialog; default: every floor plan, the configuration shown)
    const allIds = multiAll ? Plans.list().map(e => e.id) : [null];
    const planIds = Array.isArray(opts.plans) && opts.plans.length ? allIds.filter(id => opts.plans.includes(id)) : allIds;
    const cfgKeys = Array.isArray(opts.configs) && opts.configs.length ? Object.keys(PRESETS).filter(k => opts.configs.includes(k)) : [state.preset];
    if(!planIds.length || !cfgKeys.length) throw new Error("nothing selected");
    const multi = multiAll && (planIds.length > 1 || allIds.length > 1);
    const backPlan = multiAll ? Plans.activeId() : null, backCfg = state.preset;
    const sets = [];
    try{
      for(const key of cfgKeys){
        if(key !== state.preset) loadPreset(key);
        const plans = [];
        for(const id of planIds){
          if(multiAll && id !== Plans.activeId()) Plans.switchTo(id, { quiet:true });
          plans.push(await gatherPlan(multiAll ? (Plans.nameOf ? Plans.nameOf(id) : (Plans.list().find(e => e.id === id) || {}).name) : ""));
        }
        sets.push({ key, name:cfgName(key), plans });
      }
    } finally {
      if(multiAll && Plans.activeId() !== backPlan) Plans.switchTo(backPlan, { quiet:true });
      if(state.preset !== backCfg){ loadPreset(backCfg); if(typeof rebuildTabs === "function") rebuildTabs(); }
      if(typeof evaluate === "function") evaluate();
      if(window.PlanSync) PlanSync.sync({ render:false });
      if(window.Engine && Engine.reload) Engine.reload();
      if(typeof render === "function") render();
    }
    // the score of one configuration: the average of the floor plans that have something on them (as Plans.projectScore)
    for(const S of sets){
      S.scored = S.plans.filter(p => p.base && p.items > 0 && Number.isFinite(p.score));
      S.total = !multi ? { score:S.plans[0].score, gate:S.plans[0].gate } : !S.scored.length ? null
        : { score:Math.round(S.scored.reduce((a, p) => a + p.score, 0) / S.scored.length),
            gate:S.scored.some(p => p.gate === "fail") ? "fail" : S.scored.some(p => p.gate === "warn") ? "warn" : "pass" };
    }
    const several = sets.length > 1, part = multi && planIds.length < allIds.length;
    const cfg = sets.map(S => S.name).join(", ");
    const d = Doc(); d.page();
    if(!several){
      const S = sets[0], plans = S.plans, scored = S.scored, total = S.total;
      // cover
      d.y = PG.m; d.brand(PG.m, d.y, 34, "full");
      d.text(PG.w - PG.m, d.y + 12, multi ? "Facility report" : "Layout report", { size:11, bold:true, color:RGB.dim, align:"right" }); d.y += 34 * Brand.fullHeight + 24;
      d.para(pname, { size:24, bold:true, lh:28, after:2 });
      if(multi) d.para(part ? `${plans.length} of ${allIds.length} floor plans: ${plans.map(p => p.name).join(", ")}` : `The whole facility: ${plans.length} floor plans (${plans.map(p => p.name).join(", ")})`, { size:11, color:RGB.dim, after:1 });
      d.para(`Configuration: ${cfg}`, { size:11, color:RGB.dim, after:1 });
      d.para(`Prepared ${new Date().toLocaleDateString(undefined, { year:"numeric", month:"long", day:"numeric" })}`, { size:11, color:RGB.dim, after:16 });
      scoreBlock(d, total ? total.score : null, total ? total.gate : null, multi ? `Facility score: the average of ${scored.length} floor plan${scored.length === 1 ? "" : "s"}${scored.length < plans.length ? ` (${plans.length - scored.length} not drawn yet)` : ""}` : "Weighted score");
      if(multi) d.table([{ label:"Floor plan", w:250 }, { label:"Score", w:80, align:"right" }, { label:"Gate", w:80 }, { label:"Items on the plan", w:CW - 410, align:"right" }],
        plans.map(p => [{ t:p.name, bold:true }, p.base && p.score != null ? String(p.score) : "-", p.base ? statusCell(p.gate) : { t:"not drawn yet", color:RGB.mute }, String(p.items)]));
      // key findings: what fails or needs a look, across the floor plans
      const sevOrder = { crit:0, warn:1 };
      const keys = plans.flatMap(p => p.flags.filter(f => sevOrder[f.severity] != null).map(f => ({ f, plan:p.name })))
        .sort((a, b) => sevOrder[a.f.severity] - sevOrder[b.f.severity]);
      d.h2("Key findings", keys.length ? `${keys.filter(k => k.f.severity === "crit").length} critical · ${keys.filter(k => k.f.severity === "warn").length} warnings` : "none");
      if(!keys.length) d.para("No critical issues or warnings.", { color:RGB.dim });
      else d.table([{ label:"", w:70 }, { label:"Finding", w:multi ? CW - 190 : CW - 70 }].concat(multi ? [{ label:"Floor plan", w:120 }] : []),
        keys.slice(0, 8).map(k => [{ t:SEV[k.f.severity][0], pill:true, color:SEV[k.f.severity][1] }, k.f.title].concat(multi ? [k.plan] : [])), { size:8.6 });
      if(keys.length > 8) d.para(`and ${keys.length - 8} more, listed under Issues for each floor plan.`, { size:8.6, color:RGB.dim });
      if(multi && scored.length){
        const cols = scored.slice(0, 5), cw = Math.min(90, (CW - 170) / cols.length);
        d.h2("The bars by floor plan");
        d.table([{ label:"Bar", w:CW - cw * cols.length }].concat(cols.map(p => ({ label:p.name, w:cw, align:"right" }))),
          METRIC_DEFS.map(md => [md.label].concat(cols.map(p => { const v = p.metrics[md.id]; return v == null ? { t:"n/a", color:RGB.mute } : { t:(+v).toFixed(2), bold:true }; }))), { size:8.4 });
        if(scored.length > 5) d.para("Each floor plan's own pages show its bars.", { size:8.4, color:RGB.dim });
      }
      if(!multi && plans[0].scoreMath){ d.h2("The bars");
        d.table([{ label:"Bar", w:CW - 220 }, { label:"Bar (1-5)", w:110, align:"right" }, { label:"Weight", w:110, align:"right" }],
          plans[0].scoreMath.bars.map(b => [b.label, b.v == null ? { t:"n/a", color:RGB.mute } : { t:(+b.v).toFixed(2), bold:true }, `${Math.round(b.w * 100)}%`]), { size:8.6 }); }
      d.h2("About this report");
      d.para(`Inside${multi ? ": every floor plan at a glance, then for each floor plan" : ""}: the plan with its equipment, how the score was built, every issue with a fix, and a page per heatmap with the code checks behind it; then work zones, the layout bars and the equipment list.`, { size:9 });
      d.para("Preliminary model estimate. Not for regulatory use. The checks compare the drawn layout with published limits (IBC, NFPA, ADA, OSHA and others named on each check); they don't replace a review by the authority having jurisdiction. Sizes, noise levels and hazards come from the equipment library and may be estimates.", { size:8.6, color:RGB.dim });

      if(multi && scored.length){
        d.page(); d.h1("The facility");
        d.para("Every floor plan at a glance; each has its own pages after this one.", { color:RGB.dim, after:8 });
        for(const p of plans){ if(!p.base) continue;
          d.ensure(220); d.h3(`${p.name}  ·  ${p.score == null ? "-" : p.score} / 100  ·  ${gateTxt(p.gate)[0]}`); picture(d, p.base, 200); }
      }
      for(const P of plans) writePlan(d, P, multi);
    } else {
      // several configurations: a cover comparing them, then each configuration's floor plans
      d.y = PG.m; d.brand(PG.m, d.y, 34, "full");
      d.text(PG.w - PG.m, d.y + 12, multi ? "Facility report" : "Layout report", { size:11, bold:true, color:RGB.dim, align:"right" }); d.y += 34 * Brand.fullHeight + 24;
      d.para(pname, { size:24, bold:true, lh:28, after:2 });
      const pl = sets[0].plans;
      if(multi) d.para(part ? `${pl.length} of ${allIds.length} floor plans: ${pl.map(p => p.name).join(", ")}` : `The whole facility: ${pl.length} floor plans (${pl.map(p => p.name).join(", ")})`, { size:11, color:RGB.dim, after:1 });
      d.para(`${sets.length} configurations compared: ${cfg}`, { size:11, color:RGB.dim, after:1 });
      d.para(`Prepared ${new Date().toLocaleDateString(undefined, { year:"numeric", month:"long", day:"numeric" })}`, { size:11, color:RGB.dim, after:16 });
      d.h2("Configurations compared", multi ? "the score is the average of the floor plans drawn" : "");
      const cols = multi ? pl.slice(0, 4) : [], cw = cols.length ? Math.min(80, (CW - 290) / cols.length) : 0;
      d.table([{ label:"Configuration", w:CW - 150 - cw * cols.length }, { label:"Score", w:70, align:"right" }, { label:"Gate", w:80 }].concat(cols.map(p => ({ label:p.name, w:cw, align:"right" }))),
        sets.map(S => [{ t:S.name, bold:true }, S.total && S.total.score != null ? String(S.total.score) : "-", S.total ? statusCell(S.total.gate) : { t:"not drawn yet", color:RGB.mute }]
          .concat(cols.map((c, i) => { const p = S.plans[i]; return p && p.base && p.score != null ? String(p.score) : { t:p && !p.base ? "not drawn yet" : "-", color:RGB.mute }; }))));
      if(cols.length < pl.length) d.para("Each configuration's pages show every floor plan's score.", { size:8.4, color:RGB.dim });
      const sevOrder = { crit:0, warn:1 };
      const keys = sets.flatMap(S => S.plans.flatMap(p => p.flags.filter(f => sevOrder[f.severity] != null).map(f => ({ f, plan:p.name, cfg:S.name }))))
        .sort((a, b) => sevOrder[a.f.severity] - sevOrder[b.f.severity]);
      d.h2("Key findings", keys.length ? `${keys.filter(k => k.f.severity === "crit").length} critical · ${keys.filter(k => k.f.severity === "warn").length} warnings, across the configurations` : "none");
      if(!keys.length) d.para("No critical issues or warnings.", { color:RGB.dim });
      else d.table([{ label:"", w:70 }, { label:"Finding", w:CW - 70 - 110 - (multi ? 100 : 0) }, { label:"Configuration", w:110 }].concat(multi ? [{ label:"Floor plan", w:100 }] : []),
        keys.slice(0, 10).map(k => [{ t:SEV[k.f.severity][0], pill:true, color:SEV[k.f.severity][1] }, k.f.title, k.cfg].concat(multi ? [k.plan] : [])), { size:8.4 });
      if(keys.length > 10) d.para(`and ${keys.length - 10} more, listed under Issues for each floor plan.`, { size:8.4, color:RGB.dim });
      d.h2("About this report");
      d.para("Inside: for each configuration, its floor plans at a glance, then for each floor plan the plan with its equipment, how the score was built, every issue with a fix, and a page per heatmap with the code checks behind it; then the equipment list.", { color:RGB.dim });
      d.para("Preliminary model estimate. Not for regulatory use. The checks compare the drawn layout with published limits (IBC, NFPA, ADA, OSHA and others named on each check); they don't replace a review by the authority having jurisdiction.", { size:8.6, color:RGB.dim });
      for(const S of sets){
        d.page(); d.h1(`Configuration: ${S.name}`);
        scoreBlock(d, S.total ? S.total.score : null, S.total ? S.total.gate : null, multi ? `The average of ${S.scored.length} floor plan${S.scored.length === 1 ? "" : "s"}` : "");
        if(multi) for(const p of S.plans){ if(!p.base) continue; d.ensure(220); d.h3(`${p.name}  ·  ${p.score == null ? "-" : p.score} / 100  ·  ${gateTxt(p.gate)[0]}`); picture(d, p.base, 200); }
        for(const P of S.plans) writePlan(d, Object.assign({}, P, { name:multi ? `${P.name} · ${S.name}` : S.name }), true);
      }
    }
    writeEquipment(d);

    const bytes = d.bytes(`${pname} - layout report`, `${pname} · ${cfg} · Preliminary model estimate. Not for regulatory use.`);
    const fname = `${pname.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Layout"} - ${multi ? "facility" : "layout"} report.pdf`;
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type:"application/pdf" })); a.download = fname;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    say(`Downloaded <b>${fname.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</b> (${d.pages.length} pages).`);
    Report._last = { pages:d.pages.length, images:d.images.length, bytes:bytes.length, plans:sets[0].plans.length, configs:sets.map(S => S.key), name:fname };
    return true;
  } catch(e){ console.error("[report]", e); say("The report couldn't be made: " + String(e && e.message || e).replace(/</g, "&lt;")); return false; }
  finally{
    _busy = false;
    // put the heatmap shown before back (the main page's, then the editor's)
    if(wasChip && typeof runSingleSim === "function"){ const k = Object.keys(SIM_CANVAS_IDS).find(x => wasChip.id.toLowerCase() === ("sim" + x + "btn")); if(k) runSingleSim(k); else clearSimOverlays(); }
    else if(typeof clearSimOverlays === "function") clearSimOverlays();
    if(window.Engine && Engine.isOpen && Engine.isOpen() && Engine.rerunSim) Engine.rerunSim();
  }
}

/* Export report…: pick the floor plans (rooms) and configurations to include; every one is ticked
   at first. With one floor plan and one configuration there is nothing to pick: it exports at once. */
function openExport(){
  if(_busy) return;
  const esc = t => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const plans = window.Plans && Plans.multi() ? Plans.list().map(e => ({ id:e.id, name:Plans.nameOf ? Plans.nameOf(e.id) : e.name })) : [];
  const cfgName = k => (typeof _cfgName === "function" ? _cfgName(k) : (PRESETS[k] && PRESETS[k].name)) || k;
  const cfgs = Object.keys(PRESETS).map(k => ({ id:k, name:cfgName(k) }));
  if(plans.length < 2 && cfgs.length < 2) return exportPdf({});
  const old = document.getElementById("reportDlg"); if(old) old.remove();
  const group = (key, title, list, note) => list.length < 2 ? "" : `<fieldset class="rp-group" data-g="${key}"><legend>${title}<span class="rp-all"><button type="button" class="link-btn" data-all="${key}">All</button> · <button type="button" class="link-btn" data-none="${key}">None</button></span></legend>`+
    list.map(x => `<label class="rp-row"><input type="checkbox" name="${key}" value="${esc(x.id)}" checked> ${esc(x.name)}${x.id === (key === "cfg" ? state.preset : Plans.activeId()) ? ` <small>(shown now)</small>` : ""}</label>`).join("")+
    `<div class="help-text">${note}</div></fieldset>`;
  const bd = document.createElement("div"); bd.className = "modal-backdrop open"; bd.id = "reportDlg"; bd.style.zIndex = "9000";
  bd.innerHTML = `<div class="modal rp-modal" role="dialog" aria-modal="true" aria-labelledby="rpTitle">
    <div class="modal-hdr"><h2 id="rpTitle">Export report (PDF)</h2><button type="button" class="mh-close" data-x aria-label="Close">✕</button></div>
    <div class="modal-body">
      ${group("plan", "Floor plans", plans, "Each floor plan gets its pages: the plan, its score, issues and every heatmap. The facility score averages the ones you pick.")}
      ${group("cfg", "Configurations", cfgs, "With more than one, the report compares them first, then each configuration has its own pages.")}
      <div class="help-text rp-size" id="rpSize"></div>
    </div>
    <div class="modal-ftr"><button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="rpGo">Export PDF</button></div></div>`;
  document.body.appendChild(bd);
  const picked = g => [...bd.querySelectorAll(`input[name="${g}"]:checked`)].map(i => i.value);
  const sync = () => { const np = plans.length < 2 ? 1 : picked("plan").length, nc = cfgs.length < 2 ? 1 : picked("cfg").length, go = bd.querySelector("#rpGo");
    go.disabled = !np || !nc;
    bd.querySelector("#rpSize").textContent = !np || !nc ? "Pick at least one of each." : `${np * nc} floor-plan section${np * nc === 1 ? "" : "s"}${nc > 1 ? ` (${np} floor plan${np === 1 ? "" : "s"} × ${nc} configurations)` : ""}. Bigger reports take longer to build.`; };
  const close = () => bd.remove();
  bd.addEventListener("click", ev => {
    const t = ev.target;
    if(t === bd || t.closest("[data-x]")) return close();
    if(t.dataset.all || t.dataset.none){ bd.querySelectorAll(`input[name="${t.dataset.all || t.dataset.none}"]`).forEach(i => { i.checked = !!t.dataset.all; }); sync(); }
  });
  bd.addEventListener("change", sync);
  bd.addEventListener("keydown", ev => { if(ev.key === "Escape") close(); });
  bd.querySelector("#rpGo").addEventListener("click", () => {
    const opts = { plans:plans.length < 2 ? null : picked("plan"), configs:cfgs.length < 2 ? null : picked("cfg") };
    close(); exportPdf(opts);
  });
  sync(); bd.querySelector("#rpGo").focus();
}

window.Report = { exportPdf, openExport, _clean:clean, _wrap:wrap, _Doc:Doc };
})();
