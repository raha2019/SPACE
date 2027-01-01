"use strict";
/* ==================================================================
   CODE CHECKS — the heatmaps as numbers, each measured against a
   published limit, with how it's calculated and how to check it on site.

   computeCodeChecks() → { groups:[{ id, title, rows:[row] }], stations, … }
   row = { id, label, value, limit, status:"pass"|"warn"|"fail"|"info"|"na",
           ref, how, verify, items:[…] }

   Geometry: a fine grid (≈3 in) over the floor in feet. Obstacles are the
   same footprints the heatmaps use (walls, machines, safety items).
     • clear half-width at each cell = exact Euclidean distance transform
     • walking distance = 8-neighbour Dijkstra (simWalkDistance) through
       cells with ≥ 14 in half-width (a 28-in path, OSHA 1910.36(g)(2))
     • wheelchair route = cells with ≥ 18 in half-width (36 in, ADA 403.5.1)
   Noise: the noise heatmap's own model (inverse-square from each machine's
   level at 1 m, wall STC losses), evaluated at each workstation.

   Limits are the model codes most US makerspaces fall under (IBC 2021,
   NFPA 10-2022, OSHA 29 CFR 1910, ADA 2010 Standards, ANSI/ISEA Z358.1,
   ASHRAE 62.1). The code edition your jurisdiction adopted, and its
   authority having jurisdiction, decide what actually applies.
   ================================================================== */
(function(){

const LIM = {
  // OSHA 29 CFR 1910.95 / NIOSH 98-126
  noise: { action:85, pel:90, oshaThreshold:80, rel:85 },
  // IBC 2021, business / shop occupancy
  travel:     { off:200, on:300 },     // Table 1017.2 exit access travel distance (B)
  commonPath: { off:75,  on:100 },     // Table 1006.2.1 common path of egress travel (B)
  oneExitMaxOL: 49,                    // Table 1006.2.1 spaces with one exit (B, F)
  olf: 50,                             // Table 1004.5 shops and vocational rooms, net ft² / person
  inPerOcc: 0.2,                       // 1005.3.2 egress width per occupant (non-stair)
  doorIn: 32,                          // 1010.1.1 / ADA 404.2.3 door clear width
  sepFrac: { off:0.5, on:1/3 },        // 1007.1.1 exit separation vs diagonal
  walkHalfIn: 14,                      // OSHA 1910.36(g)(2): exit access ≥ 28 in wide
  // ADA 2010 Standards
  routeHalfIn: 18,                     // 403.5.1: 36 in clear width
  turnHalfIn: 30,                      // 304.3.1: 60 in turning circle
  reachFt: window.SafetyRules.LIMITS.reachFt,     // 305.3: 30 × 48 in clear floor space at the tool
  // NFPA 10-2022
  extA: window.SafetyRules.TRAVEL_FT.A,          // Table 6.2.1.1: Class A travel distance (other classes: SafetyRules.travelFt)
  extAreaPerUnit: window.SafetyRules.LIMITS.extAreaPerUnit,   // ordinary hazard, 4-A unit: 1,500 ft² per A (max 11,250)
  // ANSI/ISEA Z358.1-2014 §4.5.2 + Appendix B5: within 10 s ≈ 55 ft
  eyewash: window.SafetyRules.LIMITS.eyewash,
  hotWork: window.SafetyRules.LIMITS.hotWork,     // OSHA 1910.252(a)(2)(vii), NFPA 51B: combustibles near hot work
  // ASHRAE 62.1-2022 Table 6-1 (wood/metal shop) and Table 6-4 (woodwork shop exhaust)
  vent: { rp:10, ra:0.18, density:20 / 1000, exhaust:0.5 },
  // SFPE Handbook: unimpeded walking speed, door specific flow
  walk: { speed:3.9, flowPerFt:0.40, boundaryIn:6 },
};
// Where each limit comes from. URLs opened and checked 2026-11-29; `access`
// says whether the document can be read free. Anchors jump to the section.
const IBC = "https://codes.iccsafe.org/content/IBC2021P1/chapter-10-means-of-egress";
const ADA = "https://www.ada.gov/law-and-regs/design-standards/2010-stds/";
const SOURCES = {
  ibc:    { title:"International Building Code 2021, Chapter 10: Means of Egress", by:"International Code Council", url:IBC, access:"Free to read online (ICC Digital Codes)" },
  osha36: { title:"29 CFR 1910.36 — Design and construction requirements for exit routes", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36", access:"Free" },
  ada:    { title:"2010 ADA Standards for Accessible Design", by:"U.S. Department of Justice", url:ADA, access:"Free" },
  nfpa10: { title:"NFPA 10, Standard for Portable Fire Extinguishers, 2022 edition", by:"National Fire Protection Association", url:"https://www.nfpa.org/codes-and-standards/nfpa-10-standard-development/10", access:"Free read-only with a free NFPA account (2026 edition is now current)" },
  z358:   { title:"ANSI/ISEA Z358.1-2014 (R2020), Emergency Eyewash and Shower Equipment", by:"International Safety Equipment Association", url:"https://safetyequipment.org/worker_protections/emergency-eyewash-shower/", access:"Paid standard (summary free on the ISEA page)" },
  osha151:{ title:"29 CFR 1910.151 — Medical services and first aid", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.151", access:"Free" },
  osha95: { title:"29 CFR 1910.95 — Occupational noise exposure", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.95", access:"Free" },
  osha95a:{ title:"29 CFR 1910.95 Appendix A — Noise exposure computation", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.95AppA", access:"Free" },
  niosh:  { title:"Criteria for a Recommended Standard: Occupational Noise Exposure, Revised Criteria 1998 (Pub. 98-126)", by:"NIOSH", url:"https://www.cdc.gov/niosh/publications/numbered/98-126.html", access:"Free" },
  iso9921:{ title:"ISO 9921:2003, Ergonomics — Assessment of speech communication", by:"ISO", url:"https://webstore.ansi.org/standards/iso/iso99212003", access:"Paid standard" },
  sfpe:   { title:"SFPE Handbook of Fire Protection Engineering, 5th ed., ch. 59: Employing the Hydraulic Model in Assessing Emergency Movement", by:"Gwynne & Rosenbaum, Springer 2016", url:"https://link.springer.com/chapter/10.1007/978-1-4939-2565-0_59", access:"Paid (abstract free)" },
  acgih:  { title:"Industrial Ventilation: A Manual of Recommended Practice for Design, 31st ed.", by:"ACGIH", url:"https://www.acgih.org/ventilation/", access:"Paid" },
  osha94: { title:"29 CFR 1910.94 — Ventilation", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.94", access:"Free" },
  osha106:{ title:"29 CFR 1910.106 — Flammable liquids", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.106", access:"Free" },
  osha252:{ title:"29 CFR 1910.252 — Welding, cutting and brazing: general requirements", by:"OSHA", url:"https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.252", access:"Free" },
  z95:    { title:"ANSI/ASSP Z9.5-2022, Laboratory Ventilation", by:"ASSP", url:"https://webstore.ansi.org/standards/asse/ansiasspz92022", access:"Paid standard" },
  ashrae: { title:"ANSI/ASHRAE Standard 62.1-2022, Ventilation and Acceptable Indoor Air Quality", by:"ASHRAE", url:"https://www.ashrae.org/technical-resources/standards-and-guidelines/read-only-versions-of-ashrae-standards", access:"Free read-only with a free ASHRAE account (62.1-2025 is now current)" },
};
// A citation: [source id, the section/table, optional anchor on the source page].
const cite = (id, at, anchor) => ({ id, at, url:SOURCES[id].url + (anchor || "") });
const ibcAt = (sec, tbl) => cite("ibc", tbl ? `Table ${tbl}` : `§${sec}`, `#IBC2021P1_Ch10_Sec${sec}` + (tbl ? `_Tbl${tbl}` : ""));
const SPEECH = [[55, "normal voice"], [61, "raised voice"], [67, "loud voice"], [73, "very loud voice"], [Infinity, "shouting"]];

const settings = () => (state.codeChecks = Object.assign({ sprinklered:false, shiftHours:8, oaCfm:null, field:[], drillSec:null }, state.codeChecks || {}));
const attr = (d, k) => (d && d.variableAttrs && Number.isFinite(d.variableAttrs[k])) ? d.variableAttrs[k] : 0;
// the shared safety rules (safety_rules.js): the Rules panel and the heatmaps read the same ones
const SR = window.SafetyRules;
const isAmenity = d => d && d.elementClass === "amenity";
const isStruct  = d => d && d.elementClass === "structural";
const isFurn    = d => !!(d && d.elementClass === "furniture");
const isTool    = SR.isTool;      // tools and building services; a walkable item (mat, bare activity area) is floor
const isHotWork = SR.isHotWork;   // the item's "hot work" flag (older items: by name)
const isExt     = d => SR.extClassesOf(d).length > 0;   // extinguishers, and sand for Class D
const isEyewash = SR.isEyewash;
const isCapture = SR.isCapture;
const isChem    = SR.isChem;
const nameOf    = d => d.short || d.label || d.id;
const ft  = v => Math.round(v) + " ft";
const sqft = v => Math.round(v).toLocaleString() + " ft²";
const pct = (a, b) => b > 0 ? (100 * a / b).toFixed(a / b < 0.1 ? 1 : 0) + "%" : "—";
const worst = rows => rows.reduce((w, r) => ({ fail:3, warn:2, pass:1, info:0, na:0 }[r.status] > ({ fail:3, warn:2, pass:1, info:0, na:0 }[w]) ? r.status : w), "na");

// ---------------- grid over the floor ----------------
function buildGrid(res0){
  const du = stageDimsUnits(); if(!du) return null;
  const unit = (state.scale && state.scale.unit) || "ft", k = unit === "m" ? 1 / 0.3048 : 1;   // stage unit → ft
  const wFt = du.w * k, hFt = du.h * k;
  const res = (typeof simCapRes === "function") ? simCapRes(res0 || 0.25, wFt, hFt, 450000) : (res0 || 0.25);
  const cols = Math.ceil(wFt / res), rows = Math.ceil(hFt / res), n = cols * rows;
  const block = new Uint8Array(n), floor = new Uint8Array(n), door = new Uint8Array(n), exit = new Uint8Array(n);
  const items = [];
  let anyFloor = false;
  const raster = (it, arr) => {
    const c1 = Math.max(0, Math.floor(it.bb.x1 / res)), c2 = Math.min(cols, Math.ceil(it.bb.x2 / res));
    const r1 = Math.max(0, Math.floor(it.bb.y1 / res)), r2 = Math.min(rows, Math.ceil(it.bb.y2 / res));
    for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++) if(it.test((c + 0.5) * res, (r + 0.5) * res)) arr[r * cols + c] = 1;
  };
  for(const def of allZoneDefs()){
    const z = state.zones[def.id]; if(!z || z.included === false) continue;
    const fp = simBlockerFootprint(def, z, du.w, du.h, false, 0);
    const it = { def, z, test:(x, y) => fp.test(x / k, y / k),
                 bb:{ x1:fp.aabb.x1 * k, y1:fp.aabb.y1 * k, x2:fp.aabb.x2 * k, y2:fp.aabb.y2 * k },
                 cx:(z.x + z.w / 2) / 100 * wFt, cy:(z.y + z.h / 2) / 100 * hFt };
    items.push(it);
    if(isStruct(def) && def.subtype === "floor"){ raster(it, floor); anyFloor = true; continue; }
    if(def.cat === "exit"){ raster(it, exit); raster(it, door); continue; }
    if(isStruct(def) && def.subtype === "door"){ raster(it, door); continue; }
    if(_egressIsBlocking(def)) raster(it, block);
  }
  // fenced activity zones block walking and egress at all times
  if(typeof simFencedZones === "function") for(const f of simFencedZones(du.w, du.h))
    raster({ test:(x, y) => f.test(x / k, y / k), bb:{ x1:f.aabb.x1 * k, y1:f.aabb.y1 * k, x2:f.aabb.x2 * k, y2:f.aabb.y2 * k } }, block);
  // analysis scope (rooms picked in Simulation settings) narrows the floor
  const scope = (typeof simScopeMask === "function") ? simScopeMask(cols, rows, { rx:res / k, ry:res / k, wU:du.w, hU:du.h }) : null;
  for(let i = 0; i < n; i++){
    if(!anyFloor) floor[i] = 1;
    if(scope && !scope[i]) floor[i] = 0;
    if(door[i]) block[i] = 0;                 // a door is an opening in its wall
  }
  // obst: where nobody can stand (blocked, or off the floor). Clearance is
  // measured to walls and machines only: the walls already bound the floor,
  // and counting "outside" as an obstacle would pinch every exit door.
  const obst = new Uint8Array(n);
  for(let i = 0; i < n; i++) obst[i] = (block[i] || (!floor[i] && !door[i])) ? 1 : 0;
  const half = simDistanceTransform(block, cols, rows);         // cells
  for(let i = 0; i < n; i++) half[i] *= res;                     // → ft to the nearest obstacle cell centre
  return { du, k, unit, wFt, hFt, res, cols, rows, n, block, floor, door, exit, obst, half, items };
}
// Cells a person can be in, with at least halfFt of clearance (doors always pass: their width is checked on its own).
function passMask(G, halfFt){
  const m = new Uint8Array(G.n);
  for(let i = 0; i < G.n; i++) if(!G.obst[i] && (G.door[i] || G.half[i] >= halfFt)) m[i] = 1;
  return m;
}
// Free cells around an item's footprint, out to `margin` ft.
function ringCells(G, it, margin, mask){
  const out = [], res = G.res;
  const c1 = Math.max(0, Math.floor((it.bb.x1 - margin) / res)), c2 = Math.min(G.cols, Math.ceil((it.bb.x2 + margin) / res));
  const r1 = Math.max(0, Math.floor((it.bb.y1 - margin) / res)), r2 = Math.min(G.rows, Math.ceil((it.bb.y2 + margin) / res));
  for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++){ const i = r * G.cols + c; if(mask[i]) out.push(i); }
  return out;
}
const minOver = (dist, cells) => cells.reduce((m, i) => Math.min(m, dist[i]), Infinity);

// ---------------- noise at workstations ----------------
function noiseModel(){
  const du = stageDimsUnits(); if(!du || typeof _noiseGetSources !== "function") return null;
  const unit = (state.scale && state.scale.unit) || "ft", k = unit === "m" ? 1 / 0.3048 : 1;
  const res = NOISE_GRID_RES_FT;
  const cols = Math.max(1, Math.ceil(du.w / res)), rows = Math.max(1, Math.ceil(du.h / res));
  const stc = _noiseBuildStcGrid(du.w, du.h, cols, rows);
  const sources = _noiseGetSources(du.w, du.h);
  const ref = _noiseRefDist();
  const cell = (x, y) => [Math.max(0, Math.min(cols - 1, Math.round(x / res))), Math.max(0, Math.min(rows - 1, Math.round(y / res)))];
  // Level (dBA) from source s at point (x, y) in stage units — same formula as the heatmap.
  const levelAt = (s, x, y) => {
    const d = Math.max(ref, Math.hypot(x - s.cx, y - s.cy));
    const [c1, r1] = cell(s.cx, s.cy), [c2, r2] = cell(x, y);
    return s.dba - 20 * Math.log10(d / ref) - 0.5 * _noiseWallCrossings(stc, cols, rows, c1, r1, c2, r2);
  };
  return { du, k, res, cols, rows, stc, sources, ref, levelAt };
}
// OSHA dose (5-dB exchange, 80-dBA threshold, 1910.95 App. A) for H hours at
// a station whose machines each run their usage share of the time
// (independently). Exact over the on/off states of the 12 loudest sources.
function oshaDose(levels, H){
  const sorted = levels.slice().sort((a, b) => b.L - a.L);
  const top = sorted.slice(0, 12), rest = sorted.slice(12);
  let E0 = Math.pow(10, NOISE_AMBIENT_DBA / 10); for(const s of rest) E0 += s.p * Math.pow(10, s.L / 10);
  const m = top.length, e = top.map(s => Math.pow(10, s.L / 10));
  let D = 0;
  for(let mask = 0; mask < (1 << m); mask++){
    let P = 1, E = E0;
    for(let j = 0; j < m; j++){ if(mask & (1 << j)){ P *= top[j].p; E += e[j]; } else P *= (1 - top[j].p); }
    if(P <= 0) continue;
    const L = 10 * Math.log10(E);
    if(L >= LIM.noise.oshaThreshold) D += P * H / (8 / Math.pow(2, (L - 90) / 5));
  }
  return 100 * D;
}
function stationNoise(NM, G, H, fast){
  const out = [];
  if(!NM) return out;
  const amb = Math.pow(10, NOISE_AMBIENT_DBA / 10);
  for(const it of G.items){
    const d = it.def; if(!isTool(d)) continue;
    const x = it.cx / NM.k, y = it.cy / NM.k;
    const lv = NM.sources.map(s => ({ id:s.id, p:Number.isFinite(s.prob) ? s.prob : 1, L:NM.levelAt(s, x, y) }));
    const own = lv.find(s => s.id === d.id), others = lv.filter(s => s.id !== d.id);
    const Etot = lv.reduce((a, s) => a + s.p * Math.pow(10, s.L / 10), amb);
    const Eoth = others.reduce((a, s) => a + s.p * Math.pow(10, s.L / 10), amb);
    const leq = 10 * Math.log10(Etot), bg = 10 * Math.log10(Eoth);
    const niosh = 100 * (H / 8) * Math.pow(10, (leq - LIM.noise.rel) / 10);
    const dose = fast ? 0 : oshaDose(lv, H);      // fast (optimizer): NIOSH dose only
    const twa = dose > 0 ? 16.61 * Math.log10(dose / 100) + 90 : null;
    const loudest = others.slice().sort((a, b) => b.L - a.L)[0];
    const ppe = (d.variableAttrs && Array.isArray(d.variableAttrs.ppe)) ? d.variableAttrs.ppe : (Array.isArray(d.ppe) ? d.ppe : []);
    const hearingPPE = ppe.some(p => /hearing/i.test(p));
    const speech = SPEECH.find(([lim]) => bg < lim)[1];
    let status = "pass";
    if((twa != null && twa >= LIM.noise.pel) || niosh >= 100) status = hearingPPE ? "warn" : "fail";
    else if((twa != null && twa >= LIM.noise.action) || niosh >= 50) status = hearingPPE ? "pass" : "warn";
    out.push({ id:d.id, name:nameOf(d), own:own ? own.L : null, leq, bg, niosh, dose, twa, hearingPPE, speech, status,
               loudest:loudest && loudest.L > NOISE_AMBIENT_DBA ? { name:nameOf(allZoneDefs().find(x => x.id === loudest.id) || { id:loudest.id }), L:loudest.L } : null });
  }
  return out.sort((a, b) => b.leq - a.leq);
}
// Area where the shift-average level, or any one machine running, reaches 85 dBA.
function noiseAreas(NM, G){
  if(!NM || !NM.sources.length) return null;
  let floorN = 0, avg85 = 0, any85 = 0;
  const amb = Math.pow(10, NOISE_AMBIENT_DBA / 10);
  for(let r = 0; r < NM.rows; r++) for(let c = 0; c < NM.cols; c++){
    const x = (c + 0.5) * NM.res, y = (r + 0.5) * NM.res;
    const gc = Math.min(G.cols - 1, Math.floor(x * NM.k / G.res)), gr = Math.min(G.rows - 1, Math.floor(y * NM.k / G.res));
    const gi = gr * G.cols + gc; if(!G.floor[gi] || G.block[gi]) continue;
    floorN++;
    let E = amb, mx = -Infinity;
    for(const s of NM.sources){ const L = NM.levelAt(s, x, y); E += (Number.isFinite(s.prob) ? s.prob : 1) * Math.pow(10, L / 10); if(L > mx) mx = L; }
    if(10 * Math.log10(E) >= LIM.noise.action) avg85++;
    if(mx >= LIM.noise.action) any85++;
  }
  const cellFt2 = Math.pow(NM.res * NM.k, 2);
  return { floorFt2:floorN * cellFt2, avg85:avg85 * cellFt2, any85:any85 * cellFt2 };
}


// ---------------- the checks ----------------
// opts.fast: a coarser grid (1 ft), no area-wide noise pass and no exact OSHA
// dose — used inside the quick optimizer, which scores hundreds of layouts.
function computeCodeChecks(opts){
  opts = opts || {};
  const S = settings(), spr = S.sprinklered ? "on" : "off";
  const G = buildGrid(opts.fast ? 1.0 : 0.25);
  if(!G) return { error:"Code checks need a scaled plan. Draw the plan in Edit plan, or set the scale of an imported floor plan." };
  const cellFt2 = G.res * G.res;
  let floorN = 0; for(let i = 0; i < G.n; i++) if(G.floor[i]) floorN++;
  const floorFt2 = floorN * cellFt2;
  const walk = passMask(G, LIM.walkHalfIn / 12), route = passMask(G, LIM.routeHalfIn / 12);
  const exits = G.items.filter(it => it.def.cat === "exit");
  const exitSeeds = []; for(let i = 0; i < G.n; i++) if(G.exit[i]) exitSeeds.push(i);
  const groups = [];

  // ---------- Egress ----------
  {
    const rows = [];
    const dExit = simWalkDistance(walk, G.cols, G.rows, G.res, exitSeeds);
    let maxT = 0, beyond = 0, unreach = 0, walkN = 0;
    const lim = LIM.travel[spr];
    for(let i = 0; i < G.n; i++){
      if(!G.floor[i] || G.block[i] || G.door[i]) continue;
      if(!walk[i]){ continue; }
      walkN++;
      const d = dExit[i];
      if(!Number.isFinite(d)){ unreach++; continue; }
      if(d > maxT) maxT = d;
      if(d > lim) beyond++;
    }
    const how = "Walking distance from every point of the floor to the nearest exit door, around machines and walls (8-direction shortest path on a " +
      (G.res * 12).toFixed(0) + "-in grid, through gaps at least 28 in wide).";
    if(!exits.length) rows.push({ id:"exits", label:"Exit doors", value:"none marked", limit:"at least 1", status:"fail", src:[ibcAt("1006.2.1")],
      how:"Doors marked as an egress exit (select a door in Edit plan → Egress exit).", verify:"Every exit must lead outside or to an exit stair or corridor." });
    else {
      rows.push({ id:"travel", label:"Longest walk to an exit", value:ft(maxT), limit:`≤ ${lim} ft`, status:maxT <= lim ? (maxT > lim * 0.85 ? "warn" : "pass") : "fail",
        src:[ibcAt("1017.2","1017.2")], how,
        verify:"Walk it with a measuring wheel from the far corner of the room to the nearest exit door, staying in the aisles." });
      rows.push({ id:"unreach", label:"Floor with no 28-in path to an exit", value:sqft(unreach * cellFt2 < 2 ? 0 : unreach * cellFt2), limit:"0 ft²",
        status:unreach * cellFt2 < 2 ? "pass" : (unreach * cellFt2 < 10 ? "warn" : "fail"),     // < 2 ft²: grid corners, not a real pocket
        src:[cite("osha36","(g)(2): exit access at least 28 in wide", "")],
        how:"Floor (outside machines) where a person can stand but cannot get to an exit through gaps at least 28 in wide. Often a pocket boxed in by machines.",
        verify:"Look for spots you can only reach by squeezing between machines; tape-measure the narrowest gap." });
      // per drawn room (in the analysis scope) by its use; else the whole floor at the project's use
      const occRooms = occupancyRooms(), pu = projectOccUse();
      const OL = totalOccupantLoad(floorFt2);
      rows.push({ id:"ol", label:"Occupant load", value:OL + " people", limit:occRooms.length ? "each room's floor ÷ its use's ft² / person" : `floor ÷ ${pu.ft2} ft²`, status:"info", src:[ibcAt("1004.5","1004.5")],
        how:(occRooms.length ? occRooms.map(x => { const u = roomOccUse(x.room); return `${x.room.name || "Room"}: ${sqft(x.area)} ÷ ${u.ft2} ${u.basis} ft² (${u.label.toLowerCase()}) = ${occupantLoad(x.area, x.room)}`; }).join("; ") + ". "
                              : `${sqft(floorFt2)} of floor ÷ ${pu.ft2} ${pu.basis} ft² per person (${pu.label.toLowerCase()}). `) +
            "Rounded up for sizing exits; the posted maximum occupancy (each room's label) is rounded down. Codes size exits for this number, not for the people you expect.",
        verify:"Your fire marshal sets the posted occupancy and may use a different factor (e.g. 100 ft² gross for industrial areas)." });
      const need = OL <= LIM.oneExitMaxOL ? 1 : OL <= 500 ? 2 : OL <= 1000 ? 3 : 4;
      rows.push({ id:"nexits", label:"Number of exits", value:String(exits.length), limit:`≥ ${need}`, status:exits.length >= need ? "pass" : "fail", src:[ibcAt("1006.2.1"), ibcAt("1006.3.2")],
        how:`${OL} people: one exit is allowed up to ${LIM.oneExitMaxOL} people (if the common path is short enough), two up to 500.`, verify:"Count doors that lead to an exit route and are never locked from the inside." });
      const widthIn = exits.reduce((a, it) => a + (Number.isFinite(it.def.clearWidthFt) ? it.def.clearWidthFt * 12 : Math.min(it.bb.x2 - it.bb.x1, it.bb.y2 - it.bb.y1) * 12), 0);
      const cap = Math.floor(widthIn / LIM.inPerOcc);
      rows.push({ id:"cap", label:"Exit capacity", value:cap + " people", limit:`≥ ${OL}`, status:cap >= OL ? "pass" : "fail", src:[ibcAt("1005.3.2")],
        how:`${Math.round(widthIn)} in of exit door width ÷ 0.2 in per person.`, verify:"Measure each exit door's clear width (door open 90°, stop to stop)." });
      if(exits.length === 1){
        const cp = LIM.commonPath[spr];
        rows.push({ id:"common", label:"Common path (one exit: all of the walk)", value:ft(maxT), limit:`≤ ${cp} ft`, status:maxT <= cp ? "pass" : "fail", src:[ibcAt("1006.2.1")],
          how:"With one exit everyone shares the same path, so the whole walk counts as common path.", verify:"Same walk as above." });
      } else {
        let sep = 0; for(const a of exits) for(const b of exits) sep = Math.max(sep, Math.hypot(a.cx - b.cx, a.cy - b.cy));
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for(let r = 0; r < G.rows; r++) for(let c = 0; c < G.cols; c++) if(G.floor[r * G.cols + c]){ x1 = Math.min(x1, c); x2 = Math.max(x2, c); y1 = Math.min(y1, r); y2 = Math.max(y2, r); }
        const diag = Math.hypot((x2 - x1 + 1) * G.res, (y2 - y1 + 1) * G.res), need2 = diag * LIM.sepFrac[spr];
        rows.push({ id:"sep", label:"Distance between exits", value:ft(sep), limit:`≥ ${ft(need2)} (${S.sprinklered ? "⅓" : "½"} of the ${ft(diag)} diagonal)`, status:sep >= need2 ? "pass" : "fail",
          src:[ibcAt("1007.1.1")], how:"Straight-line distance between the two farthest-apart exits, against the longest diagonal of the floor.",
          verify:"So one fire can't block both exits: the exits should be at opposite ends." });
      }
      const flow = exits.reduce((a, it) => { const w = Number.isFinite(it.def.clearWidthFt) ? it.def.clearWidthFt * 12 : 36; return a + Math.max(0, (w - 2 * LIM.walk.boundaryIn) / 12) * LIM.walk.flowPerFt; }, 0);
      const tMove = maxT / LIM.walk.speed + (flow > 0 ? OL / flow : 0);
      const drill = Number.isFinite(S.drillSec) && S.drillSec > 0 ? S.drillSec : null;
      rows.push({ id:"evac", label:"Time to walk out (full occupant load)", value:`≈ ${Math.round(tMove)} s`, limit:drill ? `your drill: ${drill} s` : "time a drill", status:"info",
        src:[cite("sfpe","ch. 59 hydraulic model: walking speed, door flow")],
        how:`Walk ${ft(maxT)} at ${LIM.walk.speed} ft/s, plus ${OL} people through ${flow.toFixed(1)} people/s of door flow (0.40 people/s per ft of door width, less 6 in at each jamb). Excludes the time people take to notice the alarm and stop work (often 30–120 s).`,
        verify:"Time your next fire drill from the moment the first person starts moving to the last person out, and enter it under Assumptions." + (drill ? ` Model ${Math.round(tMove)} s vs drill ${drill} s: ${drill > tMove * 1.5 ? "slower than the model; look for slow pinch points or blocked doors." : "the model and the drill agree."}` : "") });
    }
    groups.push({ id:"egress", title:"Getting out", rows });
  }

  // ---------- Accessibility ----------
  {
    const rows = [];
    const dRoute = simWalkDistance(route, G.cols, G.rows, G.res, exitSeeds);
    const tools = G.items.filter(it => isTool(it.def) && !(it.def.subtype === "floor"));
    const reach = tools.map(it => ({ it, ok:Number.isFinite(minOver(dRoute, ringCells(G, it, LIM.reachFt, route))) }));
    const bad = reach.filter(r => !r.ok);
    rows.push({ id:"route", label:"Tools reachable on a 36-in route", value:`${reach.length - bad.length} of ${reach.length}`, limit:"all", status:!reach.length ? "na" : bad.length ? (bad.length / reach.length > 0.25 ? "fail" : "warn") : "pass",
      src:[cite("ada","§403.5.1 clear width","#403-walking-surfaces"), cite("ada","§305.3 clear floor space","#305-clear-floor-or-ground-space")], items:bad.map(b => nameOf(b.it.def)),
      how:"A path at least 36 in wide from an exit door to within 30 in of the tool (the depth of a 30 × 48 in wheelchair space beside it). Doors on the way only need their own 32 in.",
      verify:"Tape-measure the narrowest gap on the way to each listed tool. A wheelchair user walkthrough is the best check." });
    const roomDefs = G.items.filter(it => isStruct(it.def) && it.def.subtype === "floor");
    const turn = roomDefs.map(it => {
      let ok = false; const c1 = Math.max(0, Math.floor(it.bb.x1 / G.res)), c2 = Math.min(G.cols, Math.ceil(it.bb.x2 / G.res));
      const r1 = Math.max(0, Math.floor(it.bb.y1 / G.res)), r2 = Math.min(G.rows, Math.ceil(it.bb.y2 / G.res));
      for(let r = r1; r < r2 && !ok; r++) for(let c = c1; c < c2; c++){ const i = r * G.cols + c;
        if(G.half[i] >= LIM.turnHalfIn / 12 && Number.isFinite(dRoute[i]) && it.test((c + 0.5) * G.res, (r + 0.5) * G.res)){ ok = true; break; } }
      return { name:it.def.label, ok };
    });
    if(turn.length) rows.push({ id:"turn", label:"Rooms with a 60-in turning circle on the route", value:`${turn.filter(t => t.ok).length} of ${turn.length}`, limit:"all",
      status:turn.every(t => t.ok) ? "pass" : "fail", src:[cite("ada","§304.3 turning space","#304-turning-space")], items:turn.filter(t => !t.ok).map(t => t.name),
      how:"Somewhere in the room, reachable on the 36-in route, with 30 in of clearance in every direction.", verify:"Find a 5 ft × 5 ft clear square in the room." });
    const doors = G.items.filter(it => isStruct(it.def) && it.def.subtype === "door" && Number.isFinite(it.def.clearWidthFt));
    const narrow = doors.filter(it => it.def.clearWidthFt * 12 < LIM.doorIn);
    if(doors.length) rows.push({ id:"doors", label:"Doors at least 32 in clear", value:`${doors.length - narrow.length} of ${doors.length}`, limit:"all",
      status:narrow.length ? "fail" : "pass", src:[cite("ada","§404.2.3 door clear width","#404-doors-doorways-and-gates"), ibcAt("1010.1.1")], items:narrow.map(it => `${it.def.label}: ${Math.round(it.def.clearWidthFt * 12)} in`),
      how:"Door width from the plan. Clear width is less than the leaf: about 2 in less for a hinged door.", verify:"Measure with the door open 90°, from the face of the door to the opposite stop." });
    groups.push({ id:"ada", title:"Accessibility", rows });
  }

  // ---------- Fire extinguishers ----------
  {
    const rows = [];
    const exts = G.items.filter(it => isExt(it.def) && it.def.subtype !== "sand");
    const extsAll = G.items.filter(it => isExt(it.def));      // sand counts for Class D only
    if(!exts.length) rows.push({ id:"ext", label:"Fire extinguishers", value:"none placed", limit:`within ${LIM.extA} ft of everywhere`, status:"fail", src:[cite("nfpa10","§6.2.1")],
      how:"Place extinguishers from the Library (Safety).", verify:"" });
    else {
      // a walking-distance field per fire class, seeded at the extinguishers rated for it
      const fields = {};
      const fieldFor = k => { if(k in fields) return fields[k];
        const seeds = []; for(const it of extsAll) if(SR.extClassesOf(it.def).includes(k)) seeds.push(...ringCells(G, it, 1.5, walk));
        return (fields[k] = seeds.length ? simWalkDistance(walk, G.cols, G.rows, G.res, seeds) : null); };
      const dA = fieldFor("A");
      let mx = 0;
      if(dA) for(let i = 0; i < G.n; i++){ if(!G.floor[i] || !walk[i] || G.door[i]) continue; const d = dA[i]; if(!Number.isFinite(d)) continue; if(d > mx) mx = d; }
      rows.push({ id:"extA", label:"Longest walk to a Class A extinguisher", value:dA ? ft(mx) : "none rated Class A", limit:`≤ ${LIM.extA} ft`, status:dA && mx <= LIM.extA ? "pass" : "fail", src:[cite("nfpa10","Table 6.2.1.1 (Class A)")],
        how:"Walking distance (not straight line) from every point of the floor to the nearest extinguisher rated Class A (ABC dry chemical, water, foam, water mist). A CO₂ or Class D unit doesn't count here.", verify:"Walk it with a measuring wheel; check monthly that nothing blocks the extinguishers (NFPA 10 §7.2)." });
      // every item: an extinguisher for each fire class it can cause, within that class's travel distance
      const hz = G.items.filter(it => !isExt(it.def) && SR.fireClassesOf(it.def).length);
      const bad = [];
      for(const it of hz){ const cl = SR.fireClassesOf(it.def), miss = [];
        for(const k of cl){ const lim = SR.travelFt(k, cl), f = fieldFor(k), d = f ? minOver(f, ringCells(G, it, LIM.reachFt, walk)) : Infinity;
          if(!(d <= lim)) miss.push(`Class ${k} ${f ? (Number.isFinite(d) ? `${ft(d)} (≤ ${lim})` : "no path") : "none placed"}`); }
        if(miss.length) bad.push(`${nameOf(it.def)} (${cl.join(", ")}): ${miss.join("; ")}`); }
      const present = SR.CLASS_KEYS.filter(k => hz.some(it => SR.fireClassesOf(it.def).includes(k)));
      if(hz.length) rows.push({ id:"extCls", label:"An extinguisher for each fire class, within reach", value:`${hz.length - bad.length} of ${hz.length} items`,
        limit:present.map(k => `${k} ≤ ${SR.travelFt(k, [k])} ft`).join(" · "), status:bad.length ? "fail" : "pass", frac:1 - bad.length / hz.length,
        src:[cite("nfpa10","Tables 6.2.1.1 (A) and 6.3.1.1 (B), §6.4 (C), §6.5 (D), §6.6 (K)")], items:bad,
        how:`Each item's fire classes (its label in Edit plan: A ordinary combustibles, B flammable liquids, C energized electrical, D combustible metals, K cooking oil) need an extinguisher rated for that class within the walking distance: A ${SR.TRAVEL_FT.A} ft, B ${SR.TRAVEL_FT.B} ft (20-B or larger), C on the A or B pattern of the item, D ${SR.TRAVEL_FT.D} ft, K ${SR.TRAVEL_FT.K} ft. One ABC unit covers A, B and C; metal fires need a Class D unit (sand is a stopgap).`,
        verify:"Read the rating on each extinguisher label (e.g. 4-A:80-B:C) and check it lists every class of the machines near it." });
      const need = Math.max(1, Math.ceil(floorFt2 / LIM.extAreaPerUnit)), nA = exts.filter(it => SR.extClassesOf(it.def).includes("A")).length;
      rows.push({ id:"extN", label:"Number of Class A extinguishers for the floor area", value:String(nA), limit:`≥ ${need}`, status:nA >= need ? "pass" : "fail",
        src:[cite("nfpa10","Table 6.2.1.1 (ordinary hazard)")], how:`${sqft(floorFt2)} ÷ 6,000 ft² per 4-A extinguisher (1,500 ft² per A unit). Use 3,000 ft² for 2-A units.`,
        verify:"Read the A rating on each extinguisher label." });
    }
    // flammable liquids (Class B: resin wash, solvents, finishes) belong in an approved cabinet
    { const liq = G.items.filter(it => SR.usesFlammableLiquids(it.def)), cab = G.items.filter(it => SR.isFlammablesCabinet(it.def));
      if(liq.length) rows.push({ id:"flamcab", label:"Flammable liquids have a flammables cabinet", value:cab.length ? `${cab.length} cabinet${cab.length > 1 ? "s" : ""}` : "none placed", limit:"≥ 1",
        status:cab.length ? "pass" : "warn", src:[cite("osha106","1910.106(d)(3): storage cabinets")], items:liq.map(it => nameOf(it.def)),
        how:"Machines that use flammable liquids (Class B: IPA for resin wash, solvents, finishes). Keep the liquids in an approved flammables cabinet; OSHA allows at most 25 gal outside one in a room.",
        verify:"Check the cabinet is labelled \"Flammable — keep fire away\" and the doors close and latch by themselves." }); }
    // (outside the extinguisher block: it applies whether or not extinguishers are placed)
    // combustible storage near hot work (OSHA 1910.252(a)(2)(vii): within 35 ft needs a fire watch;
    // move it, or cover it and post one)
    const hot = G.items.filter(it => isHotWork(it.def));
    if(hot.length){
      const store = G.items.filter(it => isFurn(it.def) && attr(it.def, "flammability") >= 2);
      const gap = (a, b) => Math.hypot(Math.max(a.bb.x1 - b.bb.x2, b.bb.x1 - a.bb.x2, 0), Math.max(a.bb.y1 - b.bb.y2, b.bb.y1 - a.bb.y2, 0));
      // shielded: a wall or a welding curtain stands between them (OSHA 1910.252(a)(2)(iii): guards / curtains)
      const screens = G.items.filter(it => isStruct(it.def) && it.def.subtype === "wall");
      const ctr = it => ({ x:(it.bb.x1 + it.bb.x2) / 2, y:(it.bb.y1 + it.bb.y2) / 2 });
      const shielded = (a, b) => { const p = ctr(a), q = ctr(b), L = Math.hypot(q.x - p.x, q.y - p.y), n = Math.max(2, Math.ceil(L / 0.25));
        for(let i = 1; i < n; i++){ const x = p.x + (q.x - p.x) * i / n, y = p.y + (q.y - p.y) * i / n;
          if(a.test(x, y) || b.test(x, y)) continue;
          for(const w of screens) if(x >= w.bb.x1 && x <= w.bb.x2 && y >= w.bb.y1 && y <= w.bb.y2 && w.test(x, y)) return w.def.wallKind === "curtain" ? "curtain" : "wall"; }
        return null; };
      const near = store.map(s => { let best = null; for(const h of hot){ const g = gap(s, h); if(g >= LIM.hotWork || shielded(s, h)) continue; if(!best || g < best.g) best = { g, h }; } return best ? { s, ...best } : null; }).filter(Boolean);
      rows.push({ id:"hotwork", label:"Combustible storage away from hot work", value:store.length ? `${store.length - near.length} of ${store.length}` : "no combustible storage",
        limit:`≥ ${LIM.hotWork} ft from welding, cutting, grinding`, status:near.length ? "warn" : "pass", frac:store.length ? 1 - near.length / store.length : 1,
        src:[cite("osha252", "1910.252(a)(2)(vii): combustibles within 35 ft of hot work need a fire watch")],
        items:near.map(x => `${nameOf(x.s.def)} (${STORAGE_LEVELS[Math.min(3, attr(x.s.def, "flammability"))].toLowerCase()}): ${ft(x.g)} from ${nameOf(x.h.def)}`),
        how:`Shelves, cabinets, tables and carts holding combustible stock (wood, paper, cardboard, plastics, filament) or flammable liquids, measured edge to edge from welders, plasma cutters, torches and grinders (${hot.map(h => nameOf(h.def)).join(", ")}). Sparks and slag travel up to 35 ft; NFPA 51B uses the same distance. Storage behind a wall or a welding curtain (Edit plan › wall type) counts as shielded.`,
        verify:"Before hot work, walk 35 ft around it: move combustibles out, or cover them with welding blankets and keep a fire watch during and 30 min after the work." });
    }
    groups.push({ id:"fire", title:"Fire extinguishers", rows });
  }

  // ---------- Eyewash ----------
  {
    const rows = [];
    const chem = G.items.filter(it => isChem(it.def)), eye = G.items.filter(it => isEyewash(it.def));
    if(!chem.length) rows.push({ id:"eye", label:"Eyewash reach", value:"no chemical stations", limit:"—", status:"na", src:[cite("z358","§4.5.2")], how:"Tools rated for chemicals, or fumes 2+.", verify:"" });
    else if(!eye.length) rows.push({ id:"eye", label:"Eyewash reach", value:"no eyewash placed", limit:`≤ ${LIM.eyewash} ft walk`, status:"fail", src:[cite("z358","§4.5.2"), cite("osha151","1910.151(c)")],
      items:chem.map(it => nameOf(it.def)), how:"Stations rated for chemicals (resin, etching, finishing) need an eyewash within 10 seconds.", verify:"" });
    else {
      const seeds = []; for(const it of eye) seeds.push(...ringCells(G, it, 1.5, walk));
      const dEye = simWalkDistance(walk, G.cols, G.rows, G.res, seeds);
      const res = chem.map(it => ({ name:nameOf(it.def), d:minOver(dEye, ringCells(G, it, LIM.reachFt, walk)) }));
      const bad = res.filter(r => !(r.d <= LIM.eyewash));
      const mx = res.reduce((m, r) => Math.max(m, Number.isFinite(r.d) ? r.d : m), 0);
      rows.push({ id:"eye", label:"Chemical stations within 10 s of an eyewash", value:`${res.length - bad.length} of ${res.length} (longest ${ft(mx)})`, limit:`≤ ${LIM.eyewash} ft walk`,
        status:bad.length ? "fail" : "pass", src:[cite("z358","§4.5.2 and Appendix B5 (10 s ≈ 55 ft)")], items:bad.map(b => `${b.name}: ${Number.isFinite(b.d) ? ft(b.d) : "no path"}`),
        how:"10 seconds of walking is about 55 ft (App. B5). Walking distance around machines; the path should have no doors that open against you.",
        verify:"Time the walk with your eyes closed and a guide, from the station to the eyewash: it should take under 10 s." });
    }
    groups.push({ id:"eyewash", title:"Eyewash", rows });
  }

  // ---------- Noise ----------
  const NM = noiseModel();
  const H = Number.isFinite(S.shiftHours) && S.shiftHours > 0 ? S.shiftHours : 8;
  const stations = stationNoise(NM, G, H, opts.fast);
  {
    const rows = [];
    const A = opts.fast ? (NM && NM.sources.length ? { floorFt2:0, avg85:0, any85:0, skipped:true } : null) : noiseAreas(NM, G);
    if(!A) rows.push({ id:"noise", label:"Noise", value:"no machines with a noise level", limit:"—", status:"na", src:[cite("osha95","1910.95")], how:"Set Operating noise (dBA) on machines.", verify:"" });
    else {
      rows.push({ id:"zone", label:"Hearing-protection zone (any one machine running)", value:`${sqft(A.any85)} (${pct(A.any85, A.floorFt2)} of floor)`, limit:"mark it, keep quiet work out",
        status:"info", src:[cite("osha95","(i) hearing protectors")],
        how:"Floor where at least one machine, running on its own, puts 85 dBA or more at that spot. Post signs at its edge; people inside need hearing protection while it runs.",
        verify:"With the machine running, walk away from it with a sound meter until it reads below 85 dBA; that's the edge." });
      rows.push({ id:"avg", label:`Floor at or above 85 dBA averaged over a shift`, value:`${sqft(A.avg85)} (${pct(A.avg85, A.floorFt2)})`, limit:"0 ft² for desks and benches",
        status:A.avg85 > 0 ? "warn" : "pass", src:[cite("osha95","(c) hearing conservation program, 85 dBA action level")],
        how:`Average energy from every machine, each running its usage share of the time. Spending a ${H}-h shift in this area reaches the action level, which requires a hearing conservation program.`,
        verify:"Wear a noise dosimeter for a full shift at a station in this area (1910.95 App. A)." });
      const over = stations.filter(s => s.status === "fail"), warnS = stations.filter(s => s.status === "warn");
      rows.push({ id:"stations", label:"Workstations over the daily noise limit", value:`${over.length + warnS.length} of ${stations.length}`, limit:"0 without hearing protection",
        status:over.length ? "fail" : warnS.length ? "warn" : "pass", src:[cite("osha95","Table G-16 (90 dBA PEL), (c) 85 dBA action level"), cite("osha95a","dose and TWA formulas"), cite("niosh","85 dBA REL, 3-dB exchange")],
        items:over.concat(warnS).map(s => `${s.name}: ${s.twa != null ? s.twa.toFixed(0) + " dBA TWA, " : ""}NIOSH dose ${Math.round(s.niosh)}%${s.hearingPPE ? " (hearing protection listed)" : " (no hearing protection listed)"}`),
        how:`Someone working ${H} h at the station, with each machine running its usage share. OSHA dose: 5-dB exchange, 80-dBA threshold; TWA = 16.61·log10(D/100) + 90. NIOSH dose = 100 · (${H}/8) · 10^((Leq − 85)/10). Over the limit with hearing protection in the tool's PPE is a warning, without it a failure.`,
        verify:"A personal dosimeter on the operator for a shift. Spot checks: enter meter readings in the table below." });
      const quiet = stations.filter(s => (s.own == null || s.own < 70) && s.bg >= 61);
      rows.push({ id:"speech", label:"Quiet stations where you must raise your voice", value:String(quiet.length), limit:"0 for teaching / benches", status:quiet.length ? "warn" : "pass",
        src:[cite("iso9921","vocal effort levels at 1 m")], items:quiet.map(s => `${s.name}: ${s.bg.toFixed(0)} dBA from ${s.loudest ? s.loudest.name : "machines"} → ${s.speech}`),
        how:"Background from the other machines at benches and quiet tools. Talking at 1 m: normal voice is about 60 dBA, raised 66, loud 72, shouting 78; we allow 5 dB of speech over the noise.",
        verify:"Stand at the bench while the listed machine runs and try to talk to someone 1 m away." });
    }
    groups.push({ id:"noise", title:"Noise", rows });
  }

  // ---------- Fumes & ventilation ----------
  {
    const rows = [];
    const caps = G.items.filter(it => isCapture(it.def) && SR.isRunning(it.def, state.zones[it.def.id]));
    const src = G.items.filter(it => SR.isFumeSource(it.def));
    // edge-to-edge gap between two footprints' bounding boxes (0 when they touch)
    const gapFt = (a, b) => Math.hypot(Math.max(a.bb.x1 - b.bb.x2, b.bb.x1 - a.bb.x2, 0), Math.max(a.bb.y1 - b.bb.y2, b.bb.y1 - a.bb.y2, 0));
    if(src.length){
      const res = src.map(it => {
        const own = it.def.specs && Number.isFinite(it.def.specs.exhaustCfm) ? it.def.specs.exhaustCfm : null;
        let best = null; for(const c of caps){ const g = gapFt(it, c), reach = SR.captureReachFt(c.def);
          if(!best || g - reach < best.g - best.reach) best = { name:nameOf(c.def), g, reach }; }
        return { name:nameOf(it.def), own, best, ok:!!own || (best && best.g <= best.reach) };
      });
      const bad = res.filter(r => !r.ok);
      rows.push({ id:"capture", label:"Fume sources with local exhaust in reach", value:`${res.length - bad.length} of ${res.length}`, limit:"all", status:bad.length ? "fail" : "pass",
        src:[cite("acgih","DallaValle capture-velocity equation"), cite("osha94","1910.94"), cite("osha252","1910.252(c) ventilation"), cite("z95","hood face velocity")],
        items:res.map(r => `${r.name}: ${r.own ? `own exhaust ${r.own} cfm` : r.best ? `${r.best.name} ${ft(r.best.g)} away (reach ${r.best.reach} ft)` : "no capture device"}`),
        how:"A hood or arm only captures close to its opening. DallaValle: Q = V·(10x² + A). A 400 cfm arm with a 6-in inlet keeps the 100 fpm needed for soldering or welding fume only to x ≈ 0.7 ft, about one inlet diameter. So the device's reach (arm length, from its settings) has to put the inlet over the work. Machines with their own ducted exhaust (exhaustCfm in their specs, e.g. lasers) count as captured.",
        verify:"Smoke-tube test at the work point: the smoke should go straight into the inlet. Check hood face velocity with an anemometer (80–120 fpm for lab hoods, ANSI Z9.5)." });
    }
    const pz = Math.ceil(floorFt2 * LIM.vent.density), oa = LIM.vent.rp * pz + LIM.vent.ra * floorFt2, ex = LIM.vent.exhaust * floorFt2;
    const have = Number.isFinite(S.oaCfm) && S.oaCfm > 0 ? S.oaCfm : null;
    rows.push({ id:"oa", label:"Outdoor air needed", value:`${Math.round(oa).toLocaleString()} cfm`, limit:have ? `supplied: ${have.toLocaleString()} cfm` : "enter what your HVAC supplies",
      status:have ? (have >= oa ? "pass" : "fail") : "info", src:[cite("ashrae","Table 6-1, educational wood/metal shop")],
      how:`10 cfm per person × ${pz} people (20 per 1,000 ft²) + 0.18 cfm/ft² × ${sqft(floorFt2)}.`, verify:"Your HVAC test-and-balance report lists outdoor air per unit; or measure with a flow hood." });
    rows.push({ id:"exh", label:"General exhaust needed", value:`${Math.round(ex).toLocaleString()} cfm`, limit:"on top of local exhaust", status:"info", src:[cite("ashrae","Table 6-4, woodwork shop/classroom exhaust")],
      how:`0.5 cfm/ft² × ${sqft(floorFt2)}.`, verify:"Sum the exhaust fans' rated airflow, then measure: ratings drop with duct length." });
    groups.push({ id:"fumes", title:"Fumes & ventilation", rows });
  }

  // field noise checks: predicted single-machine level at a station vs the meter
  const field = (S.field || []).map(f => {
    const src = NM && NM.sources.find(s => s.id === f.src);
    const at = G.items.find(it => it.def.id === f.at);
    const pred = src && at ? NM.levelAt(src, at.cx / NM.k, at.cy / NM.k) : null;
    return Object.assign({}, f, { pred, err:(pred != null && Number.isFinite(f.measured)) ? f.measured - pred : null });
  });
  const errs = field.filter(f => f.err != null).map(f => f.err);
  const fit = errs.length ? { n:errs.length, bias:errs.reduce((a, b) => a + b, 0) / errs.length, rmse:Math.sqrt(errs.reduce((a, b) => a + b * b, 0) / errs.length) } : null;

  // the area rows can't be judged in the fast pass
  if(opts.fast) groups.forEach(g => g.rows.forEach(r => { if(r.id === "avg" || r.id === "zone") r.status = "na"; }));
  // share of items that pass, for rows counting "a of b" (partial credit in the score)
  groups.forEach(g => g.rows.forEach(r => {
    if(r.id === "stations"){ const n = stations.length; r.frac = n ? 1 - stations.filter(x => x.status !== "pass").length / n : 1; return; }
    const m = /^(\d+) of (\d+)/.exec(r.value); if(m && +m[2] > 0) r.frac = +m[1] / +m[2];
  }));
  groups.forEach(g => g.status = worst(g.rows));
  return { groups, stations, field, fit, floorFt2, res:G.res, settings:S, fast:!!opts.fast, wFt:G.wFt, hFt:G.hFt,
           sources:NM ? NM.sources.map(s => ({ id:s.id, name:nameOf(allZoneDefs().find(d => d.id === s.id) || { id:s.id }), dba:s.dba })) : [],
           places:G.items.filter(it => isTool(it.def)).map(it => ({ id:it.def.id, name:nameOf(it.def) })) };
}

// What to change when a check fails (Issues list "Suggested fix").
const FIX = {
  exits:"Mark the door(s) that lead outside as egress exits (select the door in Edit plan → Leads to: Outside / exit route).",
  travel:"Add an exit nearer the far end of the space, or open a straighter aisle to the nearest exit.",
  unreach:"Open a gap of at least 28 in between the machines that box in that area.",
  nexits:"Add another exit door at the other end of the space and mark it as an egress exit.",
  cap:"Widen the exit doors, or add another exit.",
  common:"Add a second exit, or move the exit closer to the far end.",
  sep:"Move one exit toward the opposite end, so a single fire can't block both.",
  route:"Widen the aisle to the listed tools to 36 in, or move them next to a wider aisle.",
  turn:"Leave a clear 5 ft × 5 ft area in each listed room.",
  doors:"Use doors with at least 32 in of clear width (a 36 in door).",
  ext:"Place fire extinguishers from the Library (Safety).",
  extA:"Add or move Class A extinguishers (ABC) so nowhere is more than 75 ft away on foot.",
  extCls:"Add an extinguisher rated for each missing class near the listed items (ABC covers A, B and C; metal fires need Class D).",
  flamcab:"Add a flammables cabinet from the Library (Safety) for the solvents and IPA.",
  extN:"Add extinguishers for the floor area.",
  hotwork:"Move the listed storage at least 35 ft from the hot-work area, or put the hot work behind a non-combustible screen and keep welding blankets and a fire watch.",
  eye:"Add an eyewash within 55 ft (10 s) of the listed stations, on a clear path.",
  avg:"Move quiet work (benches, electronics) out of the 85 dBA area, or enclose the loud machines with sound walls.",
  stations:"Require hearing protection at the listed stations (add it to their PPE), or move or enclose the loud machines.",
  speech:"Separate the listed benches from the loud machines with distance or a sound wall.",
  capture:"Put a fume extractor or hood within reach of the listed sources.",
  oa:"Raise the outdoor air supply to the required amount.",
};

// ---------------- for the score ----------------
// The score is built on these checks (scoring.js). Recomputing them is the
// expensive part, so the result is kept until the layout or an input changes.
let _cache = { sig:null, R:null }, _fastCache = { sig:null, R:null };
function layoutSignature(){
  const z = state.zones, parts = [];
  for(const id in z){ const q = z[id]; if(q) parts.push(id, +(+q.x).toFixed(3), +(+q.y).toFixed(3), +(+q.w).toFixed(3), +(+q.h).toFixed(3), q.rotation || 0, q.included === false ? 0 : 1, q.activeUse ? 1 : 0, q.ventOff ? 1 : 0); }
  const defs = allZoneDefs().map(d => [d.id, d.elementClass, d.subtype, d.cat, d.dba_active, d.schedule_prob, d.coverage, d.clearWidthFt, d.blocksMovement, d.stc,
    d.variableAttrs && [d.variableAttrs.flammability, d.variableAttrs.smellFumes, d.variableAttrs.chemical, d.variableAttrs.noiseDb, (d.variableAttrs.ppe || []).join()],
    (d.ppe || []).join?.(), d.specs && d.specs.exhaustCfm, d.shapes && d.shapes.length, d.walkable ? 1 : 0, d.activityZones || 0, d.fireClasses || 0, d.extClasses || 0, d.hotWork, d.arcFlash, d.captures, d.building ? 1 : 0, d.label]);
  return JSON.stringify([parts, defs, state.scale, state.analysisRooms, state.codeChecks, state.activeUse,
    ((state.engineModel && state.engineModel.rooms) || []).map(r => [r.id, r.occUse || "", (r.nodes || []).length])]);
}
function forScore(){
  const fast = !!(typeof window !== "undefined" && window.__SCORE_FAST);
  const sig = layoutSignature(), c = fast ? _fastCache : _cache;
  if(c.sig === sig && c.R) return c.R;
  let R; try { R = computeCodeChecks({ fast }); } catch(e){ console.warn("[code checks]", e); R = { error:String(e && e.message || e) }; }
  c.sig = sig; c.R = R;
  if(!fast){ _last = R; renderCard(R); }
  return R;
}

// ---------------- UI ----------------
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DOT = { pass:"Pass", warn:"Check", fail:"Fail", info:"Info", na:"n/a" };
let _last = null;

function renderCard(R){
  const host = document.getElementById("codeChecksBody"); if(!host) return;
  if(!R){ host.innerHTML = `<p class="cc-note">Each heatmap measured against the code limit it relates to, with how to check it on site. Recommendations only, not a certified code review.</p>`; return; }
  if(R.error){ host.innerHTML = `<p class="cc-note">${esc(R.error)}</p>`; return; }
  const n = { pass:0, warn:0, fail:0 }; R.groups.forEach(g => g.rows.forEach(r => { if(n[r.status] != null) n[r.status]++; }));
  host.innerHTML = `<div class="cc-tally"><span class="cc-s fail">${n.fail} fail</span><span class="cc-s warn">${n.warn} check</span><span class="cc-s pass">${n.pass} pass</span></div>` +
    R.groups.map(g => `<button type="button" class="cc-grp" data-cc-open="${g.id}"><span class="cc-dot ${g.status}"></span>${esc(g.title)}<small>${g.rows.filter(r => r.status === "fail").length ? g.rows.filter(r => r.status === "fail").length + " fail" : DOT[g.status]}</small></button>`).join("");
}

// Short label for the Source column, e.g. "IBC 2021 Table 1017.2", "OSHA 1910.95".
function shortName(c){
  const t = { ibc:"IBC 2021", osha36:"OSHA 1910.36", ada:"ADA 2010", nfpa10:"NFPA 10", z358:"ANSI Z358.1", osha151:"OSHA 1910.151", osha95:"OSHA 1910.95",
              osha95a:"OSHA 1910.95 App. A", niosh:"NIOSH 98-126", iso9921:"ISO 9921", sfpe:"SFPE Handbook", acgih:"ACGIH IV manual", osha94:"OSHA 1910.94",
              osha252:"OSHA 1910.252", z95:"ANSI Z9.5", ashrae:"ASHRAE 62.1" }[c.id] || c.id;
  const sec = (c.at.match(/^(Table [\d.\-]+|§[\d.]+)/) || [])[1];
  return sec ? `${t} ${sec}` : t;
}
function sourcesHtml(R){
  const used = new Set(); R.groups.forEach(g => g.rows.forEach(r => (r.src || []).forEach(c => used.add(c.id))));
  return `<section class="cc-sec cc-sources" id="cc-sources"><h3>Sources</h3><p class="cc-note">Where each limit comes from. The edition your jurisdiction adopted, and its building official or fire marshal, decide what applies.</p><ol>` +
    [...used].map(id => { const S = SOURCES[id]; return `<li><a href="${esc(S.url)}" target="_blank" rel="noopener noreferrer">${esc(S.title)}</a>. ${esc(S.by)}. <span class="cc-acc">${esc(S.access)}.</span></li>`; }).join("") +
    `</ol></section>`;
}
function rowHtml(r){
  return `<details class="cc-row ${r.status}"><summary><span class="cc-dot ${r.status}" title="${DOT[r.status]}"></span><span class="cc-l">${esc(r.label)}</span>` +
    `<span class="cc-v">${esc(r.value)}</span><span class="cc-lim">${esc(r.limit)}</span>` +
    `<span class="cc-src">${(r.src || []).map(c => `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" title="${esc(SOURCES[c.id].title)} — ${esc(c.at)}">${esc(shortName(c))}</a>`).join("<br>")}</span></summary>` +
    `<div class="cc-more">${r.items && r.items.length ? `<ul>${r.items.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}` +
    `<p><b>How it's calculated.</b> ${esc(r.how)}</p>${r.verify ? `<p><b>Check it on site.</b> ${esc(r.verify)}</p>` : ""}` +
    `<p class="cc-ref"><b>Source${(r.src || []).length > 1 ? "s" : ""}.</b> ${(r.src || []).map(c => `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(SOURCES[c.id].title)}</a>, ${esc(c.at)}`).join("; ")}</p></div></details>`;
}

function renderReport(R){
  const body = document.getElementById("ccReportBody"); if(!body) return;
  if(R.error){ body.innerHTML = `<p>${esc(R.error)}</p>`; return; }
  const S = R.settings;
  let h = `<div class="cc-assume"><b>Assumptions</b>
    <label><input type="checkbox" id="ccSprk" ${S.sprinklered ? "checked" : ""}> Building has sprinklers</label>
    <label>Shift <input type="number" id="ccShift" min="1" max="16" step="0.5" value="${S.shiftHours}"> h</label>
    <label>Outdoor air supplied <input type="number" id="ccOa" min="0" step="50" value="${S.oaCfm != null ? S.oaCfm : ""}" placeholder="cfm"> cfm</label>
    <label>Last drill <input type="number" id="ccDrill" min="0" step="5" value="${S.drillSec != null ? S.drillSec : ""}" placeholder="s"> s</label>
    <label>Rooms are used as <select id="ccOccUse">${OCC_USES.map(u => `<option value="${u.id}" ${projectOccUse().id === u.id ? "selected" : ""}>${esc(u.label)} (${u.ft2} ${u.basis} ft²/person)</option>`).join("")}</select></label></div>`;
  h += `<div class="cc-disc" role="note"><b>Recommendations only.</b> These checks are estimates from a simplified model of your layout, compared with model-code limits. They are not certified, and they don't replace the codes your jurisdiction adopted, review by your building official or fire marshal, or a qualified professional. <button type="button" class="link-btn" data-disclaimer>Full disclaimer</button></div>`;
  h += `<p class="cc-intro">Each row is a number from your layout against a published limit, with its source (links at the right, full list at the end). Open a row for the math and for a way to check it in the real room. ` +
       `These are model estimates; the code edition your jurisdiction adopted and its fire marshal / building official decide. Floor analysed: ${sqft(R.floorFt2)} on a ${(R.res * 12).toFixed(0)}-in grid.</p>`;
  for(const g of R.groups){
    h += `<section class="cc-sec" id="cc-${g.id}"><h3><span class="cc-dot ${g.status}"></span>${esc(g.title)}</h3>${g.rows.map(rowHtml).join("")}`;
    if(g.id === "noise" && R.stations.length){
      h += `<details class="cc-table-wrap"><summary>Every workstation (${R.stations.length})</summary><table class="cc-table"><thead><tr><th>Station</th><th title="Its own machine, at the operator">Own</th><th title="Shift-average level at the station (every machine at its usage share)">Leq</th><th>OSHA TWA</th><th>NIOSH dose</th><th>From other machines</th><th>To talk at 1 m</th></tr></thead><tbody>` +
        R.stations.map(s => `<tr class="${s.status}"><td><span class="cc-dot ${s.status}"></span>${esc(s.name)}</td><td>${s.own != null ? s.own.toFixed(0) : "—"}</td><td>${s.leq.toFixed(0)}</td><td>${s.twa != null ? s.twa.toFixed(0) : "&lt; 80"}</td><td>${Math.round(s.niosh)}%</td><td>${s.bg.toFixed(0)}${s.loudest ? ` <small>(${esc(s.loudest.name)})</small>` : ""}</td><td>${esc(s.speech)}</td></tr>`).join("") +
        `</tbody></table><p class="cc-note">dBA. TWA below 80 isn't counted by OSHA. A NIOSH dose of 100% is the daily limit.</p></details>`;
      h += fieldHtml(R);
    }
    h += `</section>`;
  }
  h += sourcesHtml(R);
  body.innerHTML = h;
  wireReport();
}
function fieldHtml(R){
  const opt = (list, sel) => list.map(o => `<option value="${esc(o.id)}" ${o.id === sel ? "selected" : ""}>${esc(o.name)}</option>`).join("");
  let h = `<div class="cc-field"><h4>Check the noise model with a sound meter</h4>
    <p class="cc-note">Run <b>one machine</b> doing normal work. Hold an A-weighted meter (Type 2, or a phone app with a calibrated external mic, slow response) at ear height at a station, and enter the reading. ` +
    `Within ±3 dB means the model matches your room. Readings that are consistently higher far from the machine mean the room is echoey (hard walls, concrete floor): the model treats sound as if the room were open air, so it reads low there. Readings off right at the machine mean its noise level (dBA at 1 m) needs updating.</p>`;
  if(!R.sources.length) return h + `<p class="cc-note">No machine has a noise level yet.</p></div>`;
  h += `<table class="cc-table"><thead><tr><th>Machine running</th><th>Measured at</th><th>Model</th><th>Meter</th><th>Difference</th><th></th></tr></thead><tbody>`;
  R.field.forEach((f, i) => { h += `<tr><td>${esc((R.sources.find(s => s.id === f.src) || {}).name || f.src)}</td><td>${esc((R.places.find(p => p.id === f.at) || {}).name || f.at)}</td>` +
    `<td>${f.pred != null ? f.pred.toFixed(1) : "—"}</td><td>${Number.isFinite(f.measured) ? f.measured.toFixed(1) : "—"}</td><td>${f.err != null ? (f.err > 0 ? "+" : "") + f.err.toFixed(1) + " dB" : "—"}</td>` +
    `<td><button type="button" class="link-btn" data-cc-del="${i}" aria-label="Remove this reading">Remove</button></td></tr>`; });
  h += `<tr class="cc-add"><td><select id="ccFSrc" aria-label="Machine running">${opt(R.sources)}</select></td><td><select id="ccFAt" aria-label="Where you measured">${opt(R.places)}</select></td>` +
    `<td id="ccFPred">—</td><td><input type="number" id="ccFVal" step="0.1" placeholder="dBA" aria-label="Meter reading in dBA"></td><td></td><td><button type="button" class="btn" id="ccFAdd">Add</button></td></tr></tbody></table>`;
  if(R.fit) h += `<p class="cc-fit ${Math.abs(R.fit.bias) <= 3 && R.fit.rmse <= 3 ? "pass" : R.fit.rmse <= 6 ? "warn" : "fail"}"><b>${R.fit.n} reading${R.fit.n > 1 ? "s" : ""}:</b> ` +
    `meter − model averages ${R.fit.bias > 0 ? "+" : ""}${R.fit.bias.toFixed(1)} dB, RMS error ${R.fit.rmse.toFixed(1)} dB. ` +
    (Math.abs(R.fit.bias) <= 3 && R.fit.rmse <= 3 ? "The model agrees with your room within meter accuracy." :
     R.fit.bias > 3 ? "Your room is louder than the model: likely reverberation. Treat the model's levels as a floor, or raise machine levels by the average difference." :
     R.fit.bias < -3 ? "Your room is quieter than the model: the machines' noise levels may be set too high. Measure each at 1 m and update it." :
     "Mixed: check the machine levels at 1 m first, then the readings far away.") + `</p>`;
  return h + `</div>`;
}
function wireReport(){
  const S = settings(), q = id => document.getElementById(id);
  const rerun = () => { runCodeChecks(); };
  const num = v => { const x = parseFloat(v); return Number.isFinite(x) && x > 0 ? x : null; };
  q("ccSprk") && q("ccSprk").addEventListener("change", e => { S.sprinklered = e.target.checked; save(); rerun(); });
  q("ccOccUse") && q("ccOccUse").addEventListener("change", e => { S.occUse = e.target.value; save(); rerun(); if(typeof render === "function") render(); if(window.Engine && Engine.render) Engine.render(); });
  q("ccShift") && q("ccShift").addEventListener("change", e => { S.shiftHours = num(e.target.value) || 8; save(); rerun(); });
  q("ccOa") && q("ccOa").addEventListener("change", e => { S.oaCfm = num(e.target.value); save(); rerun(); });
  q("ccDrill") && q("ccDrill").addEventListener("change", e => { S.drillSec = num(e.target.value); save(); rerun(); });
  const pred = () => { const R = _last, el = q("ccFPred"); if(!R || !el) return; const s = q("ccFSrc").value, a = q("ccFAt").value;
    const NM = noiseModel();
    const src = NM && NM.sources.find(x => x.id === s), def = allZoneDefs().find(d => d.id === a), z = def && state.zones[a];
    el.textContent = (src && z) ? NM.levelAt(src, (z.x + z.w / 2) / 100 * NM.du.w, (z.y + z.h / 2) / 100 * NM.du.h).toFixed(1) : "—"; };
  if(q("ccFSrc")){ q("ccFSrc").addEventListener("change", pred); q("ccFAt").addEventListener("change", pred); pred(); }
  q("ccFAdd") && q("ccFAdd").addEventListener("click", () => { const v = parseFloat(q("ccFVal").value); if(!Number.isFinite(v) || !q("ccFSrc").value || !q("ccFAt").value) { q("ccFVal").focus(); return; }
    S.field = (S.field || []).concat([{ src:q("ccFSrc").value, at:q("ccFAt").value, measured:v }]); save(); rerun(); });
  document.querySelectorAll("[data-cc-del]").forEach(b => b.addEventListener("click", () => { S.field.splice(+b.dataset.ccDel, 1); save(); rerun(); }));
}
const save = () => { if(typeof saveAppState === "function") saveAppState(); };

function runCodeChecks(){
  let R;
  try { R = computeCodeChecks(); _cache = { sig:layoutSignature(), R }; } catch(e){ console.error(e); R = { error:"Couldn't run the code checks: " + (e && e.message || e) }; }
  _last = R;
  renderCard(R);
  const bd = document.getElementById("codeChecksBackdrop");
  if(typeof evaluate === "function" && typeof render === "function" && !(typeof window !== "undefined" && window.__SCORE_FAST)){ evaluate(); render(); }
  if(bd && bd.classList.contains("open")){
    const open = [...document.querySelectorAll("#ccReportBody details[open]")].map(d => d.querySelector("summary") && d.querySelector("summary").textContent);
    const top = document.querySelector("#codeChecksBackdrop .modal-body"), y = top ? top.scrollTop : 0;
    renderReport(R);
    document.querySelectorAll("#ccReportBody details").forEach(d => { const s = d.querySelector("summary"); if(s && open.includes(s.textContent)) d.open = true; });
    if(top) top.scrollTop = y;
  }
  return R;
}
function openCodeChecks(groupId){
  const bd = document.getElementById("codeChecksBackdrop"); if(!bd) return;
  bd.classList.add("open");
  const R = runCodeChecks(); renderReport(R);
  if(groupId){ const el = document.getElementById("cc-" + groupId); if(el) el.scrollIntoView({ block:"start" }); }
  const c = document.getElementById("ccClose"); if(c) c.focus();
}
function closeCodeChecks(){ const bd = document.getElementById("codeChecksBackdrop"); if(bd) bd.classList.remove("open"); }
function wireCodeChecks(){
  const run = document.getElementById("ccRun"), open = document.getElementById("ccOpen"), close = document.getElementById("ccClose");
  if(run) run.addEventListener("click", () => runCodeChecks());
  if(open) open.addEventListener("click", () => openCodeChecks());
  if(close) close.addEventListener("click", closeCodeChecks);
  const bd = document.getElementById("codeChecksBackdrop");
  if(bd) bd.addEventListener("click", e => { if(e.target === bd) closeCodeChecks(); });
  document.addEventListener("keydown", e => { if(e.key === "Escape" && bd && bd.classList.contains("open")) closeCodeChecks(); });
  document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-cc-open]"); if(b) openCodeChecks(b.dataset.ccOpen); });
  renderCard(null);
}

window.CodeChecks = { SOURCES, FIX, forScore, compute:computeCodeChecks, run:runCodeChecks, open:openCodeChecks, close:closeCodeChecks, wire:wireCodeChecks, LIMITS:LIM, last:() => _last,
                      _grid:buildGrid, _pass:passMask };   // _grid/_pass: for tests
if(typeof document !== "undefined" && document.readyState !== "loading") setTimeout(wireCodeChecks, 0);
else if(typeof document !== "undefined") document.addEventListener("DOMContentLoaded", wireCodeChecks);
})();
