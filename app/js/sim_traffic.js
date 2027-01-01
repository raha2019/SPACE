"use strict";
/* ==================================================================
   TRAFFIC — how the space is used over time, from sign-in / sign-out
   logs ("traffic datasets"; format + interpretation: docs/TRAFFIC_PROFILES.md).
   Its own view on the plan (Analysis | Traffic), a dataset manager, and the
   dataset chosen as "Expected traffic" sets the score's congestion level.

     person, tool, sign_in, sign_out
     Bob,   Miter Saw, 2026-09-14 07:00, 2026-09-14 08:00
     Jimmy, Wood CNC,  2026-09-14 07:30, 2026-09-14 12:00

   • Each row is a session: that person at that tool from sign_in until
     sign_out. The tool column is matched to an element on the plan by
     id, then name, then short name (case-insensitive).
   • The log is cut into time steps (5 / 15 / 30 / 60 min). A session
     counts in a step in proportion to the part of the step it covers.
   • Three heatmaps, played back step by step:
       People     — where people are working during the step
       Noise      — sound from the machines in use during the step
                    (same propagation model as the Noise simulation)
       Total use  — person-hours accumulated since the start of the log
   Times are read as wall-clock times; time zones are ignored.
   ================================================================== */

/* ---------------- pure part (no DOM; unit-tested) ---------------- */

const TRAFFIC_MAX_FRAMES = 2400;           // longer logs get a bigger step automatically
const TRAFFIC_SIGMA_FT   = 3;              // spread of one person around their tool
const TRAFFIC_QUIET_DBA  = 55;             // below this the noise layer stays clear

// "2026-09-14 07:00", "2026-09-14T07:00:00", "9/14/2026 7:00 AM", "2026-09-14 7:00 pm".
// With `dateHint` ("2026-09-14" or "9/14/2026") a bare time ("7:00 AM") is allowed.
// Returns ms since the epoch of that wall-clock time read as UTC, or null.
function trafficParseTime(s, dateHint){
  s = String(s == null ? "" : s).trim().replace(/(Z|[+-]\d{2}:?\d{2})$/i, "");
  if(!s) return null;
  if(dateHint && /^\d{1,2}:\d{2}(:\d{2})?\s*(am|pm)?$/i.test(s)) s = String(dateHint).trim() + " " + s;
  let y, mo, d, h, mi, sec = 0, ap = null, m;
  if((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?$/i))){
    [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number); sec = Number(m[6] || 0); ap = m[7];
  } else if((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i))){
    [mo, d, y, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number); sec = Number(m[6] || 0); ap = m[7];
    if(y < 100) y += 2000;
  } else return null;
  if(ap){ if(h < 1 || h > 12) return null; h = (h % 12) + (/pm/i.test(ap) ? 12 : 0); }
  if(mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, sec);
  const chk = new Date(t);
  return chk.getUTCDate() === d ? t : null;              // rejects 2026-02-30
}
function trafficFmtTime(t, withDate){
  const d = new Date(t), h = d.getUTCHours(), mi = d.getUTCMinutes();
  const hm = `${((h + 11) % 12) + 1}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  if(!withDate) return hm;
  const wd = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getUTCDay()];
  const mo = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  return `${wd} ${d.getUTCDate()} ${mo} · ${hm}`;
}
function _trafficIso(t){ return new Date(t).toISOString().slice(0, 16); }   // "2026-09-14T07:00"

function _csvRows(text){
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  const first = lines.find(l => l.trim()) || "";
  const delim = [",", ";", "\t"].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const out = [];
  lines.forEach((line, i) => {
    if(!line.trim()) return;
    const cells = []; let cur = "", inQ = false;
    for(let k = 0; k < line.length; k++){
      const ch = line[k];
      if(inQ){ if(ch === '"'){ if(line[k + 1] === '"'){ cur += '"'; k++; } else inQ = false; } else cur += ch; }
      else if(ch === '"') inQ = true;
      else if(ch === delim){ cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    out.push({ line:i + 1, cells:cells.map(c => c.trim()) });
  });
  return out;
}
const _TRAFFIC_COLS = {
  person:["person","name","user","member","who","maker"],
  tool:["tool","machine","equipment","station","asset","resource"],
  signIn:["signin","checkin","in","start","timein","starttime","from"],
  signOut:["signout","checkout","out","end","timeout","endtime","to"],
  date:["date","day"],
};
const _normHdr = h => String(h).toLowerCase().replace(/[^a-z]/g, "");

// Parse a CSV or JSON usage log → { name, rows:[{person,tool,signIn,signOut,line}], errors:[] }.
// Rows keep wall-clock ISO strings ("2026-09-14T07:00"); signOut "" = still signed in.
function trafficParseText(text, filename){
  const errors = [], rows = [];
  const src = String(text || "").trim();
  let name = filename ? String(filename).replace(/\.[^.]+$/, "") : "Usage log";
  const push = (r, line) => {
    const person = String(r.person == null ? "" : r.person).trim(), tool = String(r.tool == null ? "" : r.tool).trim();
    const tin = trafficParseTime(r.signIn, r.date), tout = (r.signOut == null || String(r.signOut).trim() === "") ? null : trafficParseTime(r.signOut, r.date);
    if(!person || !tool){ errors.push({ line, reason:"missing person or tool" }); return; }
    if(tin == null){ errors.push({ line, reason:`can't read sign-in time “${r.signIn}”` }); return; }
    if(r.signOut != null && String(r.signOut).trim() !== "" && tout == null){ errors.push({ line, reason:`can't read sign-out time “${r.signOut}”` }); return; }
    if(tout != null && tout <= tin){ errors.push({ line, reason:"sign-out is not after sign-in" }); return; }
    rows.push({ person, tool, signIn:_trafficIso(tin), signOut:tout == null ? "" : _trafficIso(tout), line });
  };
  if(src.startsWith("{") || src.startsWith("[")){
    let obj; try { obj = JSON.parse(src); } catch(e){ return { name, rows, errors:[{ line:0, reason:"not valid JSON" }] }; }
    const list = Array.isArray(obj) ? obj : obj && obj.sessions;
    if(!Array.isArray(list)) return { name, rows, errors:[{ line:0, reason:`expected a "sessions" array` }] };
    if(obj && obj.name) name = obj.name;
    list.forEach((s, i) => push({ person:s.person, tool:s.tool, date:s.date,
      signIn:s.signIn != null ? s.signIn : (s.sign_in != null ? s.sign_in : s.in),
      signOut:s.signOut != null ? s.signOut : (s.sign_out != null ? s.sign_out : s.out) }, i + 1));
    return { name, rows, errors };
  }
  const table = _csvRows(src);
  if(!table.length) return { name, rows, errors:[{ line:0, reason:"the file is empty" }] };
  const hdr = table[0].cells.map(_normHdr), col = {};
  for(const k in _TRAFFIC_COLS){ const i = hdr.findIndex(h => _TRAFFIC_COLS[k].includes(h)); if(i >= 0) col[k] = i; }
  const missing = ["person","tool","signIn","signOut"].filter(k => col[k] == null);
  if(missing.length) return { name, rows, errors:[{ line:1, reason:`missing column(s): ${missing.map(k => ({person:"person",tool:"tool",signIn:"sign_in",signOut:"sign_out"})[k]).join(", ")}` }] };
  for(const r of table.slice(1)){
    const c = k => (col[k] == null ? "" : (r.cells[col[k]] || ""));
    push({ person:c("person"), tool:c("tool"), signIn:c("signIn"), signOut:c("signOut"), date:col.date != null ? c("date") : null }, r.line);
  }
  return { name, rows, errors };
}

// Match rows to elements on the plan. defs: [{id,label,short}], placed: Set of ids on the plan.
// → { sessions:[{person,toolId,toolLabel,t0,t1,open}], unmatched:{tool:count}, offPlan:{label:count}, start, end }
function trafficBuild(rows, defs, placed){
  const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const byId = new Map(), byLabel = new Map(), byShort = new Map();
  for(const d of defs){
    if(!d || d.elementClass === "structural") continue;
    byId.set(norm(d.id), d);
    if(d.label && !byLabel.has(norm(d.label))) byLabel.set(norm(d.label), d);
    if(d.short && !byShort.has(norm(d.short))) byShort.set(norm(d.short), d);
  }
  const unmatched = {}, offPlan = {}, sessions = [];
  let maxT = -Infinity;
  for(const r of rows){ const a = trafficParseTime(r.signIn), b = r.signOut ? trafficParseTime(r.signOut) : null; if(a != null) maxT = Math.max(maxT, a); if(b != null) maxT = Math.max(maxT, b); }
  for(const r of rows){
    const k = norm(r.tool), d = byId.get(k) || byLabel.get(k) || byShort.get(k);
    if(!d){ unmatched[r.tool] = (unmatched[r.tool] || 0) + 1; continue; }
    if(placed && !placed.has(d.id)){ offPlan[d.label] = (offPlan[d.label] || 0) + 1; continue; }
    const t0 = trafficParseTime(r.signIn); if(t0 == null) continue;
    let t1 = r.signOut ? trafficParseTime(r.signOut) : null; const open = t1 == null;
    if(open) t1 = Math.max(maxT, t0 + 60 * 60000);          // still signed in: until the log ends (≥ 1 h)
    if(!(t1 > t0)) continue;
    sessions.push({ person:r.person, toolId:d.id, toolLabel:d.short || d.label, t0, t1, open });
  }
  const start = sessions.length ? Math.min(...sessions.map(s => s.t0)) : null;
  const end = sessions.length ? Math.max(...sessions.map(s => s.t1)) : null;
  return { sessions, unmatched, offPlan, start, end };
}

// Cut [start, end] into steps; each frame lists the sessions overlapping it
// and the fraction of the step each covers.  → { stepMin, frames:[{t0,t1,active:[{i,frac}],people}] }
function trafficFrames(built, stepMin){
  let step = Math.max(1, stepMin | 0);
  const { sessions, start, end } = built;
  if(start == null) return { stepMin:step, frames:[] };
  const floorTo = (t, m) => Math.floor(t / (m * 60000)) * m * 60000;
  let t0 = floorTo(start, step), span = end - t0;
  while(Math.ceil(span / (step * 60000)) > TRAFFIC_MAX_FRAMES){ step *= 2; t0 = floorTo(start, step); span = end - t0; }
  const n = Math.max(1, Math.ceil(span / (step * 60000))), ms = step * 60000, frames = [];
  for(let f = 0; f < n; f++) frames.push({ t0:t0 + f * ms, t1:t0 + (f + 1) * ms, active:[], people:0 });
  sessions.forEach((s, i) => {
    const a = Math.max(0, Math.floor((s.t0 - t0) / ms)), b = Math.min(n - 1, Math.ceil((s.t1 - t0) / ms) - 1);
    for(let f = a; f <= b; f++){
      const fr = frames[f], ov = Math.min(s.t1, fr.t1) - Math.max(s.t0, fr.t0);
      if(ov > 0) fr.active.push({ i, frac:ov / ms });
    }
  });
  for(const fr of frames) fr.people = new Set(fr.active.map(a => sessions[a.i].person)).size;
  return { stepMin:step, frames };
}

// Totals for the summary: people, sessions, person-hours, peak, busiest tools.
function trafficStats(built, framed){
  const { sessions } = built, byTool = {};
  let hours = 0;
  for(const s of sessions){ const h = (s.t1 - s.t0) / 3600000; hours += h;
    const t = byTool[s.toolId] || (byTool[s.toolId] = { toolId:s.toolId, label:s.toolLabel, hours:0, sessions:0 }); t.hours += h; t.sessions++; }
  let peak = 0, peakAt = null;
  for(const fr of framed.frames) if(fr.people > peak){ peak = fr.people; peakAt = fr.t0; }
  return { sessions:sessions.length, people:new Set(sessions.map(s => s.person)).size, personHours:hours,
           peak, peakAt, open:sessions.filter(s => s.open).length,
           byTool:Object.values(byTool).sort((a, b) => b.hours - a.hours) };
}

/* ---------------- traffic datasets (state + level; no DOM) ----------------
   state.trafficDatasets = [{ id, name, source, importedAt, rows, errors }]
   state.trafficActiveId = the dataset chosen as "Expected traffic": it is the
   one the Traffic view plays back, and it sets the score's congestion level. */

// How busy a dataset makes the space: its busiest moment (people at once)
// against the number of workstations (tools) on the plan.
//   < 30 % → "light" · 30–70 % → "normal" · ≥ 70 % → "heavy"
function trafficLevelFor(peak, stations){
  const util = peak / Math.max(1, stations);
  return { util, level: util >= 0.7 ? "heavy" : util >= 0.3 ? "normal" : "light" };
}
function trafficDatasets(){ return Array.isArray(state.trafficDatasets) ? state.trafficDatasets : []; }
function trafficActive(){ return trafficDatasets().find(d => d.id === state.trafficActiveId) || null; }
function trafficActiveName(){ const d = trafficActive(); return d ? d.name : ""; }
function _trafficStations(){
  return _trafficDefs().filter(d => d && d.elementClass !== "structural" && d.elementClass !== "amenity" &&
    state.zones[d.id] && state.zones[d.id].included !== false && !(d.cat === "corridor" || d.cat === "open" || d.cat === "exit")).length;
}
// Summary of a dataset on the current plan (cached per dataset + plan tools).
const _tdCache = new Map();
function trafficDatasetSummary(ds){
  const defs = _trafficDefs(), placed = _trafficPlaced();
  const key = ds.id + "|" + ds.rows.length + "|" + [...placed].sort().join(",");
  if(_tdCache.has(key)) return _tdCache.get(key);
  const built = trafficBuild(ds.rows, defs, placed), framed = trafficFrames(built, 15), st = trafficStats(built, framed);
  const stations = _trafficStations();
  const out = { built, stats:st, stations, ...trafficLevelFor(st.peak, stations) };
  if(_tdCache.size > 40) _tdCache.clear();
  _tdCache.set(key, out);
  return out;
}
// Level of the "Expected traffic" dataset, or null when none is chosen.
function trafficActiveLevel(){
  const ds = trafficActive(); if(!ds || !ds.rows || !ds.rows.length) return null;
  const s = trafficDatasetSummary(ds);
  return s.stats.sessions ? s.level : null;
}
function _trafficNewId(){ return "ds_" + Math.random().toString(36).slice(2, 9); }
// Add (or replace, by name) a dataset; the first one becomes active.
function trafficAddDataset(name, rows, errors, source){
  const list = trafficDatasets().slice();
  const i = list.findIndex(d => d.name === name);
  const ds = { id:i >= 0 ? list[i].id : _trafficNewId(), name, source:source || "", importedAt:new Date().toISOString(),
               rows, errors:(errors || []).slice(0, 50) };
  if(i >= 0) list[i] = ds; else list.push(ds);
  state.trafficDatasets = list;
  if(!trafficActive()) state.trafficActiveId = ds.id;
  return { ds, replaced:i >= 0 };
}
function trafficSetActive(id){ state.trafficActiveId = id && trafficDatasets().some(d => d.id === id) ? id : null; }
function trafficRename(id, name){ const d = trafficDatasets().find(x => x.id === id); if(d && String(name).trim()) d.name = String(name).trim(); }
function trafficDelete(id){
  state.trafficDatasets = trafficDatasets().filter(d => d.id !== id);
  if(state.trafficActiveId === id) state.trafficActiveId = state.trafficDatasets.length ? state.trafficDatasets[0].id : null;
}
// A dataset as CSV (the import format), e.g. to download it again.
function trafficDatasetCsv(ds){
  const q = v => /[",\n;]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const t = v => v ? v.replace("T", " ") : "";
  return "person,tool,sign_in,sign_out\n" + ds.rows.map(r => [q(r.person), q(r.tool), t(r.signIn), t(r.signOut)].join(",")).join("\n") + "\n";
}
// Older saves kept one log in state.trafficProfile → becomes a dataset.
function trafficMigrate(){
  if(state.trafficProfile && Array.isArray(state.trafficProfile.rows) && state.trafficProfile.rows.length){
    const p = state.trafficProfile;
    trafficAddDataset(p.name || "Usage log", p.rows, p.errors, p.source);
  }
  delete state.trafficProfile;
  if(!Array.isArray(state.trafficDatasets)) state.trafficDatasets = [];
  if(state.trafficActiveId && !trafficActive()) state.trafficActiveId = null;
}

/* ---------------- heatmaps + player (DOM) ---------------- */

const _tl = { built:null, framed:null, stats:null, idx:0, layer:"people", step:15, playing:false, timer:null, cache:null, key:"" };

function _trafficDefs(){ return (typeof allZoneDefs === "function") ? allZoneDefs() : []; }
function _trafficPlaced(){ const s = new Set(); for(const d of _trafficDefs()){ const z = state.zones[d.id]; if(z && z.included !== false) s.add(d.id); } return s; }

// (Re)build sessions + frames from the stored log.
function _trafficPrepare(){
  const p = trafficActive();
  if(!p || !Array.isArray(p.rows) || !p.rows.length){ _tl.built = _tl.framed = _tl.stats = null; return false; }
  _tl.built = trafficBuild(p.rows, _trafficDefs(), _trafficPlaced());
  _tl.framed = trafficFrames(_tl.built, _tl.step);
  _tl.stats = trafficStats(_tl.built, _tl.framed);
  _tl.idx = Math.min(_tl.idx, Math.max(0, _tl.framed.frames.length - 1));
  _tl.cache = null;
  return true;
}

// Fields that depend only on the layout: per-tool spread kernels (people,
// total use) and per-tool noise fields. Rebuilt when the layout changes.
function _trafficFields(){
  const du = stageDimsUnits(); if(!du) return null;
  const used = [...new Set(_tl.built.sessions.map(s => s.toolId))];
  const pos = {};
  for(const id of used){ const z = state.zones[id]; if(!z) continue;
    pos[id] = { x:(z.x + z.w / 2) / 100 * du.w, y:(z.y + z.h / 2) / 100 * du.h }; }
  const key = JSON.stringify([du.w, du.h, pos, (state.structuralElements || []).length, NOISE_GRID_RES_FT]);
  if(_tl.cache && _tl.key === key) return _tl.cache;
  // people / total-use grid
  const res = simCapRes(1, du.w, du.h, 60000);
  const cols = Math.ceil(du.w / res), rows = Math.ceil(du.h / res);
  const geo = { rx:res, ry:res, wU:du.w, hU:du.h };
  const kernels = {};
  const sig = TRAFFIC_SIGMA_FT, R = 3 * sig;
  // A person's spread stays inside the room their tool is in (no glow through walls).
  const rooms = (typeof allFloorRooms === "function") ? allFloorRooms().map(roomPolygonPct).filter(pl => pl && pl.length >= 3) : [];
  const toPct = (x, y) => ({ x:x / du.w * 100, y:y / du.h * 100 });
  const inRoom = (pl, x, y) => { const q = toPct(x, y); return _pointInPolyPct(q.x, q.y, pl) || _onPolyEdgePct(q.x, q.y, pl, 1e-6); };
  for(const id in pos){
    const p = pos[id], idx = [], w = [];
    const room = rooms.find(pl => inRoom(pl, p.x, p.y)) || null;
    const c0 = Math.max(0, Math.floor((p.x - R) / res)), c1 = Math.min(cols - 1, Math.floor((p.x + R) / res));
    const r0 = Math.max(0, Math.floor((p.y - R) / res)), r1 = Math.min(rows - 1, Math.floor((p.y + R) / res));
    for(let r = r0; r <= r1; r++) for(let c = c0; c <= c1; c++){
      const dx = (c + 0.5) * res - p.x, dy = (r + 0.5) * res - p.y, d2 = dx * dx + dy * dy;
      if(d2 > R * R) continue;
      if(room && !inRoom(room, (c + 0.5) * res, (r + 0.5) * res)) continue;
      idx.push(r * cols + c); w.push(Math.exp(-d2 / (2 * sig * sig)));
    }
    kernels[id] = { idx:Int32Array.from(idx), w:Float32Array.from(w) };
  }
  // noise fields for the tools in the log that make noise
  let noise = null;
  const srcs = [];
  for(const id in pos){
    const d = _trafficDefs().find(x => x.id === id); if(!d) continue;
    const dba = Number.isFinite(d.dba_active) ? d.dba_active : (d.variableAttrs && Number.isFinite(d.variableAttrs.noiseDb) ? d.variableAttrs.noiseDb : null);
    if(dba != null && dba > NOISE_AMBIENT_DBA) srcs.push({ id, dba, prob:1, cx:pos[id].x, cy:pos[id].y });
  }
  if(srcs.length){
    simWithCappedRes(du.w, du.h, null, () => {
      const nres = NOISE_GRID_RES_FT, ncols = Math.ceil(du.w / nres), nrows = Math.ceil(du.h / nres);
      const stc = _noiseBuildStcGrid(du.w, du.h, ncols, nrows);
      const pre = _noisePrecompute(srcs, stc, ncols, nrows, du.w, du.h);
      const lin = pre.map(f => { const o = new Float32Array(f.length); for(let i = 0; i < f.length; i++) o[i] = Math.pow(10, f[i] / 10); return o; });
      const byId = {}; srcs.forEach((s, i) => { byId[s.id] = lin[i]; });
      noise = { cols:ncols, rows:nrows, geo:{ rx:nres, ry:nres, wU:du.w, hU:du.h }, byId, mask:simScopeMask(ncols, nrows, { rx:nres, ry:nres, wU:du.w, hU:du.h }) };
    });
  }
  // total use at the end of the log: scale for the cumulative layer
  const tot = new Float32Array(cols * rows), hrs = {};
  for(const s of _tl.built.sessions) hrs[s.toolId] = (hrs[s.toolId] || 0) + (s.t1 - s.t0) / 3600000;
  for(const id in hrs){ const k = kernels[id]; if(!k) continue; for(let j = 0; j < k.idx.length; j++) tot[k.idx[j]] += hrs[id] * k.w[j]; }
  let totMax = 0; for(let i = 0; i < tot.length; i++) if(tot[i] > totMax) totMax = tot[i];
  _tl.cache = { du, cols, rows, geo, kernels, noise, totMax, mask:simScopeMask(cols, rows, geo), pos, moments:null };
  _tl.key = key;
  return _tl.cache;
}

const _TL_PEOPLE = [ [0.05, [70,130,240,0.30]], [0.25, [60,190,200,0.42]], [0.6, [230,200,60,0.50]], [1.2, [240,140,40,0.60]], [2.0, [225,60,60,0.68]] ];
const _TL_TOTAL  = [ [0.02, [70,130,240,0.28]], [0.15, [60,190,200,0.40]], [0.35, [230,200,60,0.50]], [0.6, [240,140,40,0.60]], [0.85, [225,60,60,0.68]] ];
function _tlBand(v, bands){ let c = 0; for(const [th, rgba] of bands) if(v >= th) c = simRGBA(...rgba); return c; }

// Paint frame `idx` of the current layer on the stage and record the grid.
function _trafficPaint(){
  const F = _trafficFields(); if(!F) return null;
  const fr = _tl.framed.frames[_tl.idx]; if(!fr) return null;
  const canvas = simGetCanvas("traffic"), stage = document.getElementById("stage");
  canvas.style.display = "";                  // created hidden; the player owns its visibility
  canvas.width = stage.offsetWidth; canvas.height = stage.offsetHeight;
  const ctx = canvas.getContext("2d");
  const S = _tl.built.sessions;
  if(_tl.layer === "noise"){
    if(!F.noise){ ctx.clearRect(0, 0, canvas.width, canvas.height); return { quiet:true }; }
    const N = F.noise, n = N.cols * N.rows, acc = new Float64Array(n), w = {};
    for(const a of fr.active){ const id = S[a.i].toolId; w[id] = Math.max(w[id] || 0, a.frac); }
    for(const id in w){ const f = N.byId[id]; if(!f) continue; const k = w[id]; for(let i = 0; i < n; i++) acc[i] += k * f[i]; }
    const amb = Math.pow(10, NOISE_AMBIENT_DBA / 10), buf = new Uint32Array(n);
    const PEL = simRGBA(220,45,45,0.65), ACT = simRGBA(230,140,40,0.55), MOD = simRGBA(230,210,50,0.42), LOW = simRGBA(55,185,95,0.30);
    let peak = NOISE_AMBIENT_DBA;
    for(let i = 0; i < n; i++){
      if(N.mask && !N.mask[i]) continue;
      const db = 10 * Math.log10(acc[i] + amb); if(db > peak) peak = db;
      if(db < TRAFFIC_QUIET_DBA) continue;
      buf[i] = db >= OSHA_PEL_DBA ? PEL : db >= OSHA_ACTION_LEVEL_DBA ? ACT : db >= 70 ? MOD : LOW;
    }
    simBlitCells(ctx, N.cols, N.rows, buf, N.geo);
    return { peakDb:peak };
  }
  const n = F.cols * F.rows, v = new Float32Array(n);
  if(_tl.layer === "cumulative"){
    const hrs = {};
    for(const s of S){ const ov = Math.min(s.t1, fr.t1) - s.t0; if(ov > 0) hrs[s.toolId] = (hrs[s.toolId] || 0) + ov / 3600000; }
    for(const id in hrs){ const k = F.kernels[id]; if(!k) continue; for(let j = 0; j < k.idx.length; j++) v[k.idx[j]] += hrs[id] * k.w[j]; }
    if(F.totMax > 0) for(let i = 0; i < n; i++) v[i] /= F.totMax;
  } else {
    for(const a of fr.active){ const k = F.kernels[S[a.i].toolId]; if(!k) continue; for(let j = 0; j < k.idx.length; j++) v[k.idx[j]] += a.frac * k.w[j]; }
  }
  const bands = _tl.layer === "cumulative" ? _TL_TOTAL : _TL_PEOPLE, buf = new Uint32Array(n);
  for(let i = 0; i < n; i++){ if(F.mask && !F.mask[i]) continue; buf[i] = _tlBand(v[i], bands); }
  simBlitCells(ctx, F.cols, F.rows, buf, F.geo);
  return {};
}

function _tlEsc(s){ return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }

/* ---- moments: who is where, how loud it is at each busy workstation ---- */
// Level (dBA) at each active tool's spot in frame fr, with every active tool running.
function _tlCell(N, p){ const c = Math.min(N.cols - 1, Math.max(0, Math.floor(p.x / N.geo.rx))), r = Math.min(N.rows - 1, Math.max(0, Math.floor(p.y / N.geo.ry))); return r * N.cols + c; }
function _tlStationDb(F, fr){
  const N = F && F.noise, S = _tl.built.sessions, out = {};
  if(!N) return out;
  const w = {}; for(const a of fr.active){ const id = S[a.i].toolId; w[id] = Math.max(w[id] || 0, a.frac); }
  const amb = Math.pow(10, NOISE_AMBIENT_DBA / 10);
  for(const id in w){ const p = F.pos[id]; if(!p) continue; const cell = _tlCell(N, p); let acc = 0;
    for(const j in w){ const f = N.byId[j]; if(f) acc += w[j] * f[cell]; }
    out[id] = 10 * Math.log10(acc + amb); }
  return out;
}
// The busiest moment (most people) and the loudest workstation moment of the log.
function _tlMoments(F){
  if(!F || !_tl.framed) return null;
  const key = _tl.step + "|" + _tl.framed.frames.length;
  if(F.moments && F.moments.key === key) return F.moments;
  const frames = _tl.framed.frames, st = _tl.stats;
  let loud = { db:-Infinity, idx:-1, toolId:null };
  if(F.noise) frames.forEach((fr, i) => { const db = _tlStationDb(F, fr); for(const id in db) if(db[id] > loud.db) loud = { db:db[id], idx:i, toolId:id }; });
  const busy = st && st.peakAt != null ? frames.findIndex(f => f.t0 === st.peakAt) : -1;
  F.moments = { key, busy, loud:loud.idx >= 0 ? loud : null };
  return F.moments;
}
// The room a tool stands in: its equipment-list room name when linked, else the drawn room's.
function _tlRoomName(toolId){
  const d = _trafficDefs().find(x => x.id === toolId);
  if(d && window.Boe){ const st = Boe.status(d); if(st.here) return st.here.name; if(st.planRoom) return st.planRoom.name; }
  return "Outside the rooms";
}
if(typeof document !== "undefined" && typeof document.addEventListener === "function") document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-tl-jump]"); if(!b) return;
  const i = +b.dataset.tlJump; if(!(i >= 0)) return; trafficPlay(false);
  if(b.dataset.tlLayer && b.dataset.tlLayer !== _tl.layer){ const lb = document.querySelector(`[data-tl-layer="${b.dataset.tlLayer}"]`); if(lb){ lb.click(); } else _tl.layer = b.dataset.tlLayer; }
  trafficSeek(i); });

function _trafficResultsHtml(paint){
  const st = _tl.stats, fr = _tl.framed.frames[_tl.idx], S = _tl.built.sessions;
  const row = (k, v, cls) => (typeof _simRow === "function") ? _simRow(k, v, cls || "") : `<div class="sim-row"><span>${k}</span><b>${v}</b></div>`;
  let h = `<div class="sim-header"><span class="sim-title">Traffic · ${_tlEsc(trafficActiveName())}</span></div><div class="sim-disclaimer">Plays this dataset's sign-ins back on the current layout.</div>`;
  h += `<div class="sim-section"><div class="tl-now">${_tlEsc(trafficFmtTime(fr.t0, true))} – ${_tlEsc(trafficFmtTime(fr.t1))}</div>`;
  const now = {};
  for(const a of fr.active){ const s = S[a.i]; (now[s.toolLabel] = now[s.toolLabel] || []).push(s.person); }
  h += row("People in the space", String(fr.people), fr.people >= Math.max(3, st.peak) ? "warn" : "");
  const lines = Object.entries(now).map(([t, ps]) => `<li><b>${_tlEsc(t)}</b> — ${_tlEsc([...new Set(ps)].join(", "))}</li>`);
  h += lines.length ? `<ul class="tl-list">${lines.join("")}</ul>` : `<div class="tl-empty">Nobody signed in during this step.</div>`;
  // people per room
  const byRoom = {};
  for(const a of fr.active){ const s = S[a.i], rn = _tlRoomName(s.toolId); (byRoom[rn] = byRoom[rn] || new Set()).add(s.person); }
  const rooms = Object.entries(byRoom).sort((a, b) => b[1].size - a[1].size), maxN = Math.max(1, ...rooms.map(r => r[1].size));
  if(rooms.length > 1 || (rooms.length === 1 && rooms[0][0] !== "Outside the rooms"))
    h += `<div class="tl-rooms" aria-label="People in each room">${rooms.map(([n, set]) => `<div class="tl-room"><span>${_tlEsc(n)}</span><span class="tl-bar"><i style="width:${Math.round(set.size / maxN * 100)}%"></i></span><b>${set.size}</b></div>`).join("")}</div>`;
  // people working in the 85 dBA zone right now
  const F = _trafficFields(), dbAt = F ? _tlStationDb(F, fr) : {};
  const loudNow = Object.entries(dbAt).filter(([, db]) => db >= OSHA_ACTION_LEVEL_DBA);
  if(loudNow.length){
    const ppl = new Set(), tools = [];
    for(const [id, db] of loudNow.sort((a, b) => b[1] - a[1])){ for(const a of fr.active) if(S[a.i].toolId === id) ppl.add(S[a.i].person); const s = S.find(x => x.toolId === id); tools.push(`${s ? s.toolLabel : id} ${Math.round(db)} dBA`); }
    h += `<div class="tl-alert" role="status"><b>${ppl.size} ${ppl.size === 1 ? "person is" : "people are"} working at ${Math.round(loudNow[0][1])} dBA or more right now</b> (${_tlEsc(tools.slice(0, 3).join(", "))}): over the 85 dBA action level, so hearing protection is required (OSHA 1910.95).</div>`;
  }
  if(_tl.layer === "noise" && paint) h += row("Loudest point now", paint.quiet ? "—" : `${Math.round(paint.peakDb)} dBA`, paint.peakDb >= OSHA_PEL_DBA ? "bad" : paint.peakDb >= OSHA_ACTION_LEVEL_DBA ? "warn" : "good");
  const mo = _tlMoments(F);
  if(mo && (mo.busy >= 0 || mo.loud)){
    const fx = i => trafficFmtTime(_tl.framed.frames[i].t0, true);
    h += `<div class="tl-jumps">`;
    if(mo.busy >= 0) h += `<button type="button" class="tl-jump" data-tl-jump="${mo.busy}"><b>Busiest: ${st.peak} ${st.peak === 1 ? "person" : "people"}</b><span>${_tlEsc(fx(mo.busy))} · jump there</span></button>`;
    if(mo.loud){ const s = S.find(x => x.toolId === mo.loud.toolId);
      h += `<button type="button" class="tl-jump" data-tl-jump="${mo.loud.idx}" data-tl-layer="noise"><b>Loudest workstation: ${Math.round(mo.loud.db)} dBA</b><span>${_tlEsc(s ? s.toolLabel : "")} · ${_tlEsc(fx(mo.loud.idx))} · jump there</span></button>`; }
    h += `</div>`;
  }
  h += `</div><div class="sim-section">`;
  h += row("Whole log", `${st.sessions} sessions · ${st.people} people · ${st.personHours.toFixed(1)} person-h`);
  h += row("Busiest moment", st.peakAt != null ? `${st.peak} people · ${trafficFmtTime(st.peakAt, true)}` : "—");
  h += row("Most used", st.byTool.slice(0, 3).map(t => `${t.label} ${t.hours.toFixed(1)} h`).join(" · ") || "—");
  const um = Object.entries(_tl.built.unmatched), op = Object.entries(_tl.built.offPlan);
  if(um.length) h += `<div class="tl-warn">Not matched to anything on the plan (skipped): ${um.map(([t, n]) => `“${_tlEsc(t)}” ×${n}`).join(", ")}.</div>`;
  if(op.length) h += `<div class="tl-warn">Excluded from the plan (skipped): ${op.map(([t, n]) => `${_tlEsc(t)} ×${n}`).join(", ")}.</div>`;
  if(st.open) h += `<div class="tl-warn">${st.open} session${st.open > 1 ? "s have" : " has"} no sign-out; counted until the log ends.</div>`;
  const legend = _tl.layer === "noise"
    ? [["#37b95f","&lt; 70 dBA"],["#e6d232","70–85"],["#e68c28","85–90"],["#dc2d2d","≥ 90"]]
    : _tl.layer === "cumulative" ? [["#4682f0","little use"],["#3cbec8",""],["#e6c83c",""],["#f08c28",""],["#e13c3c","most use"]]
    : [["#4682f0","passing"],["#3cbec8",""],["#e6c83c","1 person"],["#f08c28",""],["#e13c3c","2+ people"]];
  h += `<div class="tl-legend">${legend.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}</div></div>`;
  return h;
}

function _trafficDrawSpark(){
  const cv = document.getElementById("tlSpark"); if(!cv || !_tl.framed) return;
  const w = cv.clientWidth || 300, h = cv.clientHeight || 30, dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const fr = _tl.framed.frames, max = Math.max(1, _tl.stats.peak), bw = w / fr.length;
  for(let i = 0; i < fr.length; i++){
    const bh = fr[i].people / max * (h - 4);
    ctx.fillStyle = i === _tl.idx ? "#5aa9ff" : "rgba(154,166,189,.55)";
    ctx.fillRect(i * bw, h - bh, Math.max(1, bw - (bw > 3 ? 1 : 0)), bh);
  }
}

function _trafficShowFrame(){
  if(!_tl.framed || !_tl.framed.frames.length) return;
  const paint = _trafficPaint();
  const sl = document.getElementById("tlSlider"); if(sl){ sl.max = _tl.framed.frames.length - 1; sl.value = _tl.idx; }
  const tm = document.getElementById("tlTime"); if(tm) tm.textContent = trafficFmtTime(_tl.framed.frames[_tl.idx].t0, true);
  _trafficDrawSpark();
  if(typeof _simShowCard === "function") _simShowCard(_trafficResultsHtml(paint));
}
function trafficSeek(i){
  if(!_tl.framed) return;
  _tl.idx = Math.max(0, Math.min(_tl.framed.frames.length - 1, i | 0));
  _trafficShowFrame();
}
function trafficPlay(on){
  _tl.playing = on == null ? !_tl.playing : !!on;
  const b = document.getElementById("tlPlay");
  if(b){ b.textContent = _tl.playing ? "❚❚" : "▶"; b.setAttribute("aria-label", _tl.playing ? "Pause" : "Play"); }
  clearInterval(_tl.timer); _tl.timer = null;
  if(!_tl.playing) return;
  if(_tl.framed && _tl.idx >= _tl.framed.frames.length - 1) _tl.idx = 0;
  _tl.timer = setInterval(() => {
    if(!_tl.framed || _tl.idx >= _tl.framed.frames.length - 1){ trafficPlay(false); return; }
    _tl.idx++; _trafficShowFrame();
  }, 450);
}
function trafficHide(){
  trafficPlay(false);
  const bar = document.getElementById("trafficBar"); if(bar) bar.hidden = true;
  const cv = document.getElementById("simCanvasTraffic"); if(cv) cv.style.display = "none";
}

// Traffic view: play back the "Expected traffic" dataset.
function runTrafficCheck(){
  if(typeof _simSetActive === "function"){ _simSetActive("traffic"); _simShowOnlyCanvas("traffic"); }
  if(!stageDimsUnits()){ simShowError("Traffic playback needs a scaled plan. Import a project or draw one with Edit plan."); trafficHide(); return; }
  if(!trafficDatasets().length){
    simShowError("No traffic datasets yet. Use “Manage datasets…” to import a sign-in / sign-out log (CSV or JSON).");
    trafficHide(); return;
  }
  if(!_trafficPrepare()){ simShowError("Choose a dataset to play back."); trafficHide(); return; }
  if(!_tl.framed.frames.length){
    simShowError(`None of the sessions in “${trafficActiveName()}” match a tool on this plan. Check the tool names (see the format guide).`);
    trafficHide(); return;
  }
  const bar = document.getElementById("trafficBar"); if(bar) bar.hidden = false;
  _trafficShowFrame();
}

// Plan view mode: "analysis" (safety heatmaps) or "traffic" (dataset playback).
function setViewMode(mode){
  state.viewMode = mode === "traffic" ? "traffic" : "analysis";
  const traffic = state.viewMode === "traffic";
  document.querySelectorAll("[data-viewmode]").forEach(b => {
    const on = b.dataset.viewmode === state.viewMode;
    b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false");
  });
  const at = document.getElementById("analysisTools"), tt = document.getElementById("trafficTools");
  if(at) at.hidden = traffic; if(tt) tt.hidden = !traffic;
  if(typeof clearSimOverlays === "function") clearSimOverlays();
  if(traffic) runTrafficCheck();
}

function _tlEscA(s){ return _tlEsc(s).replace(/"/g, "&quot;"); }
// Both dataset menus (Traffic toolbar + Simulation settings) list the datasets.
function _trafficSyncSelects(){
  const list = trafficDatasets(), act = state.trafficActiveId || "";
  for(const id of ["trafficDataset", "analysisTrafficMode"]){
    const sel = document.getElementById(id); if(!sel) continue;
    sel.innerHTML = `<option value="">${list.length ? "None (normal traffic)" : "No datasets imported"}</option>` +
      list.map(d => `<option value="${_tlEscA(d.id)}">${_tlEsc(d.name)}</option>`).join("");
    sel.value = act;
  }
  const note = document.getElementById("trafficLevelNote");
  if(note){
    const ds = trafficActive();
    if(!ds) note.innerHTML = list.length ? "No dataset chosen: the score assumes normal traffic."
      : "Import traffic datasets in <b>Traffic › Manage datasets…</b>; until then the score assumes normal traffic.";
    else { const s = trafficDatasetSummary(ds);
      note.innerHTML = s.stats.sessions
        ? `<b>${s.level[0].toUpperCase() + s.level.slice(1)} traffic</b> — busiest moment ${s.stats.peak} people at ${s.stations} workstation${s.stations === 1 ? "" : "s"} (${Math.round(s.util * 100)}%).`
        : `<span class="tl-warn-inline">None of “${_tlEsc(ds.name)}” matches this plan's tools; the score assumes normal traffic.</span>`; }
  }
}
function _trafficChanged(){
  _tl.built = _tl.framed = null;
  _trafficSyncSelects(); _trafficRenderManager();
  if(typeof saveAppState === "function") saveAppState();
  if(typeof evaluate === "function"){ evaluate(); render(); }        // congestion level feeds the score
  if(state.viewMode === "traffic") runTrafficCheck();
}

// ---- Traffic manager ----
let _tmStatus = "";
function _trafficRenderManager(){
  const host = document.getElementById("tmList"); if(!host) return;
  const list = trafficDatasets();
  let h = _tmStatus ? `<div class="tm-status" role="status">${_tmStatus}</div>` : "";
  if(!list.length) h += `<div class="tm-empty">No datasets yet. Import a sign-in / sign-out log: one row per session with the person, the tool, and when they signed in and out.</div>`;
  for(const ds of list){
    const s = trafficDatasetSummary(ds), st = s.stats, on = ds.id === state.trafficActiveId;
    const um = Object.entries(s.built.unmatched);
    h += `<div class="tm-row${on ? " active" : ""}">
      <label class="tm-use" title="Use as expected traffic"><input type="radio" name="tmActive" value="${_tlEscA(ds.id)}" ${on ? "checked" : ""} aria-label="Use ${_tlEscA(ds.name)}"></label>
      <div class="tm-main">
        <input class="tm-name" data-rename="${_tlEscA(ds.id)}" value="${_tlEscA(ds.name)}" aria-label="Dataset name">
        <div class="tm-meta">${ds.rows.length} sessions · ${st.people} people` +
          (s.built.start != null ? ` · ${_tlEsc(trafficFmtTime(s.built.start, true))} → ${_tlEsc(trafficFmtTime(s.built.end, true))}` : "") + `</div>
        <div class="tm-meta">${st.sessions ? `Busiest ${st.peak} people (${Math.round(s.util * 100)}% of ${s.stations} workstations) → <b>${s.level} traffic</b>` : "Nothing matches this plan yet"}${on ? " · <b>in use</b>" : ""}</div>` +
        (um.length ? `<div class="tm-warn">Not on this plan: ${um.slice(0, 6).map(([t, n]) => `“${_tlEsc(t)}” ×${n}`).join(", ")}${um.length > 6 ? "…" : ""}</div>` : "") +
        (ds.errors && ds.errors.length ? `<div class="tm-warn">${ds.errors.length} row${ds.errors.length > 1 ? "s" : ""} skipped at import</div>` : "") + `
      </div>
      <div class="tm-btns">
        <button type="button" class="btn tb-btn" data-dl="${_tlEscA(ds.id)}">Download CSV</button>
        <button type="button" class="btn tb-btn tm-del" data-del="${_tlEscA(ds.id)}">Delete</button>
      </div>
    </div>`;
  }
  host.innerHTML = h;
  host.querySelectorAll('input[name="tmActive"]').forEach(r => r.addEventListener("change", () => { trafficSetActive(r.value); _tmStatus = ""; _trafficChanged(); }));
  host.querySelectorAll("[data-rename]").forEach(inp => inp.addEventListener("change", () => { trafficRename(inp.dataset.rename, inp.value); _tmStatus = ""; _trafficChanged(); }));
  host.querySelectorAll("[data-dl]").forEach(b => b.addEventListener("click", () => {
    const ds = trafficDatasets().find(d => d.id === b.dataset.dl); if(!ds) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([trafficDatasetCsv(ds)], { type:"text/csv" }));
    a.download = ds.name.replace(/[^\w.-]+/g, "_") + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 200);
  }));
  host.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => {
    const ds = trafficDatasets().find(d => d.id === b.dataset.del); if(!ds) return;
    if(!confirm(`Delete the traffic dataset “${ds.name}”?`)) return;
    trafficDelete(ds.id); _tmStatus = `Deleted “${_tlEsc(ds.name)}”.`; _trafficChanged();
  }));
}
function openTrafficManager(){
  const bd = document.getElementById("trafficManagerBackdrop"); if(!bd) return;
  _trafficRenderManager(); bd.classList.add("open");
  const b = document.getElementById("tmImport"); if(b) b.focus();
}
function closeTrafficManager(){
  const bd = document.getElementById("trafficManagerBackdrop"); if(bd) bd.classList.remove("open");
  _tmStatus = "";
  const b = document.getElementById("trafficManageBtn"); if(b && state.viewMode === "traffic") b.focus();
}

// Import one file's text as a dataset (also used by tests). Returns the parse result.
function trafficImportText(text, filename){
  const r = trafficParseText(text, filename);
  if(r.rows.length){
    const { ds, replaced } = trafficAddDataset(r.name, r.rows, r.errors, filename);
    if(!trafficActive()) trafficSetActive(ds.id);
    r.datasetId = ds.id; r.replaced = replaced;
  }
  return r;
}

function wireTraffic(){
  trafficMigrate();
  document.querySelectorAll("[data-viewmode]").forEach(b => b.addEventListener("click", () => setViewMode(b.dataset.viewmode)));
  for(const id of ["trafficDataset", "analysisTrafficMode"]){
    const sel = document.getElementById(id);
    if(sel) sel.addEventListener("change", () => { trafficSetActive(sel.value); _trafficChanged(); });
  }
  const mb = document.getElementById("trafficManageBtn"); if(mb) mb.addEventListener("click", openTrafficManager);
  const cl = document.getElementById("tmClose"), dn = document.getElementById("tmDone");
  if(cl) cl.addEventListener("click", closeTrafficManager);
  if(dn) dn.addEventListener("click", closeTrafficManager);
  const bd = document.getElementById("trafficManagerBackdrop");
  if(bd) bd.addEventListener("keydown", e => { if(e.key === "Escape") closeTrafficManager(); });
  const imp = document.getElementById("tmImport"), file = document.getElementById("trafficFile");
  if(imp && file) imp.addEventListener("click", () => file.click());
  if(file) file.addEventListener("change", async () => {
    const files = [...file.files]; file.value = "";
    const msgs = [];
    for(const f of files){
      const r = trafficImportText(await f.text(), f.name);
      if(!r.rows.length) msgs.push(`<span class="tl-warn-inline">Couldn't import ${_tlEsc(f.name)}: ${_tlEsc(r.errors.slice(0, 3).map(e => (e.line ? `line ${e.line}: ` : "") + e.reason).join("; "))}</span>`);
      else msgs.push(`${r.replaced ? "Replaced" : "Imported"} “${_tlEsc(r.name)}” (${r.rows.length} sessions)` +
        (r.errors.length ? ` — ${r.errors.length} row${r.errors.length > 1 ? "s" : ""} skipped: ${_tlEsc(r.errors.slice(0, 3).map(e => `line ${e.line}: ${e.reason}`).join("; "))}${r.errors.length > 3 ? "…" : ""}` : "") + ".");
    }
    _tmStatus = msgs.join("<br>");
    _trafficChanged();
  });
  const sl = document.getElementById("tlSlider");
  if(sl) sl.addEventListener("input", () => { trafficPlay(false); trafficSeek(+sl.value); });
  const play = document.getElementById("tlPlay"); if(play) play.addEventListener("click", () => trafficPlay());
  const stepSel = document.getElementById("tlStep");
  if(stepSel) stepSel.addEventListener("change", () => {
    const t = _tl.framed && _tl.framed.frames[_tl.idx] ? _tl.framed.frames[_tl.idx].t0 : null;
    _tl.step = +stepSel.value || 15; _trafficPrepare();
    if(t != null && _tl.framed.frames.length) _tl.idx = Math.max(0, _tl.framed.frames.findIndex(f => f.t1 > t));
    _trafficShowFrame();
  });
  document.querySelectorAll("[data-tl-layer]").forEach(b => b.addEventListener("click", () => {
    _tl.layer = b.dataset.tlLayer;
    document.querySelectorAll("[data-tl-layer]").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on ? "true" : "false"); });
    _trafficShowFrame();
  }));
  const sp = document.getElementById("tlSpark");
  if(sp) sp.addEventListener("click", e => { if(!_tl.framed) return; const r = sp.getBoundingClientRect();
    trafficPlay(false); trafficSeek(Math.floor((e.clientX - r.left) / r.width * _tl.framed.frames.length)); });
  state.viewMode = "analysis";
  _trafficSyncSelects();
}
