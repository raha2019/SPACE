"use strict";
/* ==================================================================
   FLOOR PLANS — a project can have several floor plans: rooms that are
   not next to each other (another building, another floor), each with
   its own imported image, scale, walls, doors and rooms.

   One floor plan is shown at a time. Its plan data lives in the usual
   globals (state.scale, state.imports.floorPlan, state.engineModel,
   state.planFrame …), so the editor, the sims and the score need no
   change; the others are put away in state.plans.list[i].stash.
   Switching swaps them.

   Shared by the whole project: the element defs, the equipment list,
   the layout alternatives and traffic datasets. Each item records the
   floor plan it stands on in its zone (zone.plan, kept per alternative),
   so an alternative can move a machine to another building. A zone with
   no plan stands on the first floor plan (older projects).

   state.plans = { v:1, active:<id>, list:[{ id, name, stash?, scores? }] }
     stash  (not the open plan) = { scale, units, planFrame, engineModel,
              analysisRooms, field, floorPlan:{filename,width,height,idbKey,
              dataUrlInIdb, …} }   — the image itself is in IndexedDB
     scores = { <alternative>: { score, gate, at } }  last result per alternative
   ================================================================== */
(function(){

const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
const newId = () => "fp_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const emptyModel = () => ({ nodes:{}, walls:[], openings:[], rooms:[] });
const isEngDef = d => !!(window.PlanSync && PlanSync.isEngineDef(d));

function P(){
  const p = state.plans;
  if(p && Array.isArray(p.list) && p.list.length){
    if(!p.list.some(x => x.id === p.active)) p.active = p.list[0].id;
    return p;
  }
  state.plans = { v:1, active:null, list:[] };
  const id = newId();
  state.plans.list.push({ id, name:firstName() });
  state.plans.active = id;
  return state.plans;
}
function firstName(){
  const fp = state.imports && state.imports.floorPlan;
  const n = fp && fp.filename ? String(fp.filename).replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim() : "";
  return n && n.length <= 40 ? n : "Floor plan 1";
}
function list(){ return P().list; }
function multi(){ const p = state.plans; return !!(p && Array.isArray(p.list) && p.list.length > 1); }
function activeId(){ return P().active; }
function defaultId(){ return P().list[0].id; }
function get(id){ return P().list.find(x => x.id === id) || null; }
function active(){ return get(activeId()); }
function nameOf(id){ const e = get(id); return e ? e.name : ""; }

// Which floor plan a zone stands on (older zones: the first one).
function planOfZone(z){ return (z && z.plan && get(z.plan)) ? z.plan : defaultId(); }
function zoneOnActive(z){ return !z || planOfZone(z) === activeId(); }
// allZoneDefs() filter: engine structure is rebuilt for the open plan; items
// that aren't on a plan (to place) show on every plan.
function onActive(d){
  if(!d) return false;
  if(isEngDef(d)) return true;
  const z = state.zones[d.id];
  if(!z || z.included === false) return true;
  return planOfZone(z) === activeId();
}
function planOf(defOrId){
  const id = typeof defOrId === "string" ? defOrId : defOrId && defOrId.id;
  const z = id && state.zones[id];
  return z && z.included !== false ? planOfZone(z) : null;
}

/* ---------- the open plan's data <-> a stash ---------- */
function _takeActive(){
  const fp = state.imports && state.imports.floorPlan;
  const s = {
    scale: clone(state.scale) || null,
    units: state.units,
    planFrame: clone(state.planFrame) || null,
    engineModel: clone(state.engineModel) || emptyModel(),
    analysisRooms: clone(state.analysisRooms) || null,
    field: clone(state.codeChecks && state.codeChecks.field) || [],
    floorPlan: fp ? Object.assign({}, fp) : null,
  };
  if(s.engineModel) delete s.engineModel.elements;
  if(s.floorPlan && s.floorPlan.dataUrl && typeof storePlanImage === "function"){
    if(!s.floorPlan.idbKey) s.floorPlan.idbKey = (typeof newPlanImageKey === "function") ? newPlanImageKey() : "img:" + newId();
    storePlanImage(s.floorPlan).then(ok => { if(ok && typeof saveAppState === "function") saveAppState(); });
  }
  return s;
}
function _maxUid(){
  let u = 1;
  const seen = m => { if(m && Number.isFinite(m.uid)) u = Math.max(u, m.uid); };
  seen(state.engineModel);
  for(const e of P().list) if(e.stash) seen(e.stash.engineModel);
  return u;
}
function _putActive(s){
  s = s || {};
  const uid = _maxUid();
  state.scale = s.scale || null;
  if(s.units) state.units = s.units;
  state.planFrame = s.planFrame || null;
  state.engineModel = s.engineModel || emptyModel();
  // ids are unique across floor plans: the engine's counter continues from the highest
  state.engineModel.uid = Math.max(state.engineModel.uid || 1, uid);
  state.analysisRooms = s.analysisRooms || null;
  if(!state.codeChecks) state.codeChecks = {};
  state.codeChecks.field = s.field || [];
  state.imports.floorPlan = s.floorPlan || null;
}
// Paint the stage for the open plan's image (or none).
function applyStage(){
  const stage = document.getElementById("stage"); if(!stage) return;
  const fp = state.imports && state.imports.floorPlan;
  if(state.defaultStageBg === null) state.defaultStageBg = getComputedStyle(stage).backgroundImage;
  if(fp){
    stage.style.setProperty("--stage-aspect", `${fp.width} / ${fp.height}`);
    if(fp.dataUrl) stage.style.backgroundImage = `url('${fp.dataUrl}')`;
    else {
      stage.style.backgroundImage = "none";
      const want = fp;
      loadPlanImage(fp).then(url => {
        if(!url || (state.imports && state.imports.floorPlan) !== want) return;
        want.dataUrl = url; delete want.dataUrlInIdb;
        stage.style.backgroundImage = `url('${url}')`;
        if(window.Engine && Engine.render) try{ Engine.render(); }catch(e){}
      });
    }
  } else {
    stage.style.removeProperty("background-image");
    stage.style.removeProperty("--stage-aspect");
    if(window.PlanSync) PlanSync.applyStageAspect();
  }
}

/* ---------- switching ---------- */
// opts.quiet: no render / refresh / save (used while scoring every plan).
function switchTo(id, opts){
  opts = opts || {};
  const p = P(), cur = active(), next = get(id);
  if(!next || next === cur) return false;
  if(state.preset && PRESETS[state.preset] && typeof _snapshotPresetZones === "function") _snapshotPresetZones(state.preset);
  cur.stash = _takeActive();
  _putActive(next.stash);
  delete next.stash;
  p.active = id;
  _afterSwap(opts);
  return true;
}
function _afterSwap(opts){
  opts = opts || {};
  applyStage();
  if(window.Engine && typeof Engine.reload === "function") Engine.reload();
  if(typeof refitElementsToScale === "function") refitElementsToScale();
  if(window.PlanSync) PlanSync.sync({ render:false });
  if(opts.quiet) return;
  if(typeof refreshStatusBars === "function") refreshStatusBars();
  if(typeof evaluate === "function") evaluate();
  if(typeof render === "function") render();
  if(window.Engine && Engine.render && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()){
    try{ Engine.refreshPalette && Engine.refreshPalette(); Engine.render(); }catch(e){}
  }
  renderPicker();
  if(window.ProjectViews) ProjectViews.refresh();
  if(typeof saveAppState === "function") saveAppState();
}

/* ---------- add / rename / remove ---------- */
function add(name, opts){
  opts = opts || {};
  const p = P();
  const nm = String(name || "").trim() || ("Floor plan " + (p.list.length + 1));
  const e = { id:newId(), name:nm, stash:{ scale:null, planFrame:null, engineModel:emptyModel(), floorPlan:null, field:[] } };
  p.list.push(e);
  if(opts.open !== false) switchTo(e.id);
  else renderPicker();
  return e.id;
}
function rename(id, name){
  const e = get(id), n = String(name || "").trim();
  if(!e || !n) return false;
  e.name = n;
  renderPicker();
  if(window.ProjectViews) ProjectViews.refresh();
  if(typeof saveAppState === "function") saveAppState();
  return true;
}
// Remove a floor plan: what stood on it goes back to "to place" (in every
// alternative); list rooms linked to its rooms are unlinked by Boe.reconcile.
function remove(id){
  const p = P();
  if(p.list.length < 2 || !get(id)) return false;
  if(id === p.active){ const other = p.list.find(x => x.id !== id); switchTo(other.id, { quiet:true }); }
  const isDefault = id === defaultId();
  const off = z => { if(z && z.included !== false && (z.plan === id || (!z.plan && isDefault))){ z.included = false; delete z.plan; } };
  for(const k in PRESETS) for(const zid in (PRESETS[k].zones || {})) off(PRESETS[k].zones[zid]);
  for(const zid in state.zones) off(state.zones[zid]);
  // zones with no plan meant "the first plan"; pin them before the first plan changes
  if(isDefault){
    const nextDefault = p.list.find(x => x.id !== id).id;
    const pin = z => { if(z && !z.plan) z.plan = nextDefault; };
    for(const k in PRESETS) for(const zid in (PRESETS[k].zones || {})) pin(PRESETS[k].zones[zid]);
    for(const zid in state.zones) pin(state.zones[zid]);
  }
  p.list = p.list.filter(x => x.id !== id);
  if(p.list.length === 1) for(const zid in state.zones) if(state.zones[zid]) delete state.zones[zid].plan;
  _afterSwap();
  return true;
}

// Take the image off the floor plan shown. The scale and the stage frame stay,
// so walls, rooms and equipment keep their real-world positions.
function removeImage(){
  if(!state.imports || !state.imports.floorPlan) return false;
  state.imports.floorPlan = null;
  if(state.scale && state.scale.pxPerUnit) state.planFrame = { ox:0, oy:0 };
  _afterSwap();
  return true;
}

/* ---------- reading any plan (for the equipment list) ---------- */
function modelOf(id){
  if(id === activeId()) return state.engineModel || null;
  const e = get(id); return e && e.stash ? e.stash.engineModel || null : null;
}
function _hasImage(fp, scale){ return !!(fp && (fp.dataUrl || fp.dataUrlInIdb || fp.idbKey) && scale && scale.pxPerUnit); }
// engine feet <-> stage % mapping of any floor plan (null without a scale)
function frameOf(id){
  if(id === activeId()) return window.PlanSync ? PlanSync.frame() : null;
  const e = get(id), s = e && e.stash; if(!s || !s.scale || !s.scale.pxPerUnit) return null;
  const fp = s.floorPlan;
  const wPx = s.scale.stageWidthPx || (fp && fp.width) || 1600, hPx = s.scale.stageHeightPx || (fp && fp.height) || 994;
  const k = s.scale.unit === "m" ? 1 / 0.3048 : 1;
  const img = _hasImage(fp, s.scale), pf = s.planFrame || {};
  return { ox: img ? 0 : (pf.ox || 0), oy: img ? 0 : (pf.oy || 0),
           wFt: wPx / s.scale.pxPerUnit * k, hFt: hPx / s.scale.pxPerUnit * k, mode: img ? "image" : "fit" };
}
function hasImage(id){
  if(id === activeId()) return !!(state.imports && state.imports.floorPlan);
  const e = get(id); return !!(e && e.stash && e.stash.floorPlan);
}

/* ---------- scores ---------- */
// After each evaluate(): remember the open plan's score for this alternative.
function noteScore(){
  if(!state.plans) return;
  const e = active(); if(!e) return;
  e.scores = e.scores || {};
  const items = allZoneDefs().filter(d => d.elementClass !== "structural" && state.zones[d.id] && state.zones[d.id].included !== false).length;
  e.scores[state.preset || "current"] = { score:state.score, gate:state.gate, items, at:Date.now() };
}
function scoreOf(id, key){
  const e = get(id); key = key || state.preset || "current";
  return e && e.scores && e.scores[key] || null;
}
// Combined project score for an alternative: the mean of the floor plans'
// scores (FAIL if any plan fails). null until every plan has been scored.
function projectScore(key){
  key = key || state.preset || "current";
  const all = list().map(e => { const r = scoreOf(e.id, key); if(r) return r;
    const m = modelOf(e.id); return m && ((m.walls || []).length || (m.rooms || []).length) ? null : { items:0 }; });
  if(all.some(r => !r)) return null;
  const rows = all.filter(r => r.items !== 0 && Number.isFinite(r.score));   // an empty floor plan doesn't count
  if(!rows.length) return null;
  const score = Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length);
  const gate = rows.some(r => r.gate === "fail") ? "fail" : rows.some(r => r.gate === "warn") ? "warn" : "pass";
  return { score, gate, plans:rows.length };
}
// Score every floor plan for the shown alternative, then come back.
function scoreAll(){
  if(_scoring) return projectScore();
  _scoring = true;
  try { return _scoreAll(); } finally { _scoring = false; renderPicker(); }
}
function _scoreAll(){
  const back = activeId();
  for(const e of list().slice()){
    if(e.id === activeId()){ if(typeof evaluate === "function") evaluate(); continue; }
    switchTo(e.id, { quiet:true });
    if(typeof evaluate === "function") evaluate();
  }
  if(activeId() !== back) switchTo(back);
  else _afterSwap();
  return projectScore();
}

/* ---------- save / export / import ---------- */
function forSave(){
  const p = state.plans; if(!p) return undefined;
  return { v:1, active:p.active, list:p.list.map(e => {
    const o = { id:e.id, name:e.name };
    if(e.scores) o.scores = e.scores;
    if(e.stash){
      o.stash = Object.assign({}, e.stash);
      const fp = e.stash.floorPlan;
      if(fp && fp.dataUrl && (typeof planImageStored !== "function" || planImageStored(fp)))
        o.stash.floorPlan = Object.assign({}, fp, { dataUrl:null, dataUrlInIdb:true });
    }
    return o;
  }) };
}
// Every floor plan for a project file, images included (async: put-away
// images are read back from IndexedDB).
function collect(){
  const p = P();
  return Promise.all(p.list.map(e => {
    const isAct = e.id === p.active;
    const s = isAct ? _takeActiveLight() : (e.stash || {});
    const fp = s.floorPlan;
    return loadPlanImage(fp).then(url => {
      const m = s.engineModel || emptyModel();
      const out = { id:e.id, name:e.name,
        scale: s.scale || null,
        planFrame: s.planFrame || null,
        engineModel: { nodes:m.nodes || {}, walls:m.walls || [], openings:m.openings || [], rooms:m.rooms || [], gridFt:m.gridFt, unit:m.unit, uid:m.uid, layoutLocked:m.layoutLocked || undefined },
        floorPlan: fp ? { filename:fp.filename, width:fp.width, height:fp.height, importedAt:fp.importedAt, dataUrl:url || null } : null };
      if(Array.isArray(s.field) && s.field.length) out.field = s.field;
      if(s.analysisRooms) out.analysisRooms = s.analysisRooms;
      return out;
    });
  })).then(plans => ({ active:p.active, list:plans }));
}
function _takeActiveLight(){
  return { scale:state.scale, planFrame:state.planFrame, engineModel:state.engineModel, analysisRooms:state.analysisRooms,
           field:state.codeChecks && state.codeChecks.field, floorPlan:state.imports && state.imports.floorPlan };
}
// From a project file's `plans` (see collect). Images are stored under new keys.
function importAll(plans){
  if(!plans || !Array.isArray(plans.list) || !plans.list.length) return false;
  const list = plans.list.filter(x => x && x.id).map(x => {
    const fp = x.floorPlan ? Object.assign({}, x.floorPlan) : null;
    if(fp){ delete fp.dataUrlInIdb; if(fp.dataUrl){ fp.idbKey = (typeof newPlanImageKey === "function") ? newPlanImageKey() : "img:" + newId(); if(typeof storePlanImage === "function") storePlanImage(fp); } else fp.dataUrl = null; }
    const m = x.engineModel && typeof x.engineModel === "object" ? clone(x.engineModel) : emptyModel();
    delete m.elements;
    return { id:x.id, name:x.name || "Floor plan",
             stash:{ scale:x.scale || null, units:x.scale && x.scale.unit || undefined, planFrame:x.planFrame || null, engineModel:m,
                     analysisRooms:x.analysisRooms || null, field:Array.isArray(x.field) ? x.field : [], floorPlan:fp && (fp.dataUrl ? fp : null) } };
  });
  const act = list.find(x => x.id === plans.active) || list[0];
  state.plans = { v:1, active:act.id, list };
  _putActive(act.stash);
  delete act.stash;
  _afterSwap({ quiet:true });
  return true;
}

/* ---------- the floor-plan bar (Layout & analysis) ---------- */
const esc = s => String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function scoreChip(r){
  if(!r || !Number.isFinite(r.score)) return `<span class="fp-score dim" title="Not scored yet: nothing drawn, or still being scored">–</span>`;
  return `<span class="fp-score g-${esc(r.gate || "pass")}">${r.score}</span>`;
}
function renderPicker(){
  if(window.Engine && typeof Engine.syncPlans === "function") try{ Engine.syncPlans(); }catch(e){}
  const host = typeof document !== "undefined" && document.getElementById ? document.getElementById("planBar") : null;
  if(!host) return;
  const p = P(), key = state.preset || "current";
  const tabs = p.list.map(e => `<button type="button" class="fp-tab${e.id === p.active ? " on" : ""}" data-fp="${esc(e.id)}" title="${e.id === p.active ? "Shown — double-click to rename" : "Show this floor plan"}">${esc(e.name)} ${scoreChip(scoreOf(e.id, key))}</button>`).join("");
  const ps = multi() ? projectScore(key) : null;
  host.innerHTML = `<span class="st-label">Floor plans</span><div class="fp-tabs" role="tablist">${tabs}</div>` +
    `<button type="button" class="tb-icon fp-add" id="fpAddBtn" title="Add a floor plan: another building, floor or room with its own image">+</button>` +
    (multi() ? `<button type="button" class="fp-proj" id="fpScoreAll" title="Whole facility: the average of the floor plans' scores for this configuration (FAIL if any fails). Every floor plan is scored when the project opens; click to score them all again.">Facility ${ps ? `<b class="g-${esc(ps.gate)}">${ps.score}</b>` : `<b class="dim">–</b>`} <span class="fp-re" aria-hidden="true">↻</span></button>` : "") +
    `<div class="menu-wrap"><button type="button" class="btn tb-btn tb-icon-btn" id="fpMoreBtn" aria-label="Floor plan actions" title="Floor plan actions">···</button>` +
    `<div class="pop-menu pm-right" id="fpMenu" role="menu" hidden>` +
      `<button class="pm-item" data-fpact="image">${state.imports && state.imports.floorPlan ? "Replace" : "Import"} this floor plan's image…</button>` +
      `<button class="pm-item" data-fpact="rename">Rename this floor plan…</button>` +
      `<button class="pm-item" data-fpact="add">Add a floor plan…</button>` +
      (multi() ? `<button class="pm-item danger" data-fpact="remove">Remove this floor plan…</button>` : "") +
    `</div></div>`;
  autoScore(key);
}
// Every floor plan gets a score without pressing anything: once per configuration per session,
// any drawn plan without one is scored (the same switch as scoreAll, a moment after the page settles).
const _autoTried = new Set();
let _scoring = false;
function autoScore(key){
  if(_scoring || !multi() || typeof evaluate !== "function") return;
  const missing = list().filter(e => !scoreOf(e.id, key) && (() => { const m = modelOf(e.id); return !!(m && ((m.walls || []).length || (m.rooms || []).length)); })());
  const sig = key + ":" + missing.map(e => e.id).join(",");
  if(!missing.length || _autoTried.has(sig)) return;
  _autoTried.add(sig);
  setTimeout(() => { if(!_scoring) scoreAll(); }, 400);
}
// The weights changed (they reach every floor plan): the other plans' scores are
// stale, so drop them and let autoScore score those plans again.
function rescoreOthers(){
  if(!multi()) return;
  const key = state.preset || "current", cur = activeId();
  for(const e of list()) if(e.id !== cur && e.scores) delete e.scores[key];
  _autoTried.clear(); renderPicker();
}
function askAdd(){
  const name = prompt("Name the new floor plan (a building, a floor, or a room on its own):", "Floor plan " + (list().length + 1));
  if(name === null) return null;
  const id = add(name);
  if(confirm("Import a floor-plan image for “" + nameOf(id) + "” now?\n\nYou can also draw it in Edit plan without an image.")){
    const f = document.getElementById("importImageInput"); if(f) f.click();
  }
  return id;
}
function askRename(id){
  id = id || activeId();
  const n = prompt("Rename this floor plan:", nameOf(id));
  if(n !== null) rename(id, n);
}
function askRemove(id){
  id = id || activeId();
  if(!multi()) return;
  if(confirm("Remove the floor plan “" + nameOf(id) + "”?\n\nIts image, walls and rooms are deleted. Equipment standing on it stays on the equipment list as To place.")) remove(id);
}
function wire(){
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-fp],#fpAddBtn,#fpScoreAll,#fpMoreBtn,[data-fpact]");
    if(!t) { const m = document.getElementById("fpMenu"); if(m && !m.hidden) m.hidden = true; return; }
    if(t.dataset.fp){ if(t.dataset.fp !== activeId()) switchTo(t.dataset.fp); return; }
    if(t.id === "fpAddBtn") return void askAdd();
    if(t.id === "fpScoreAll") return void scoreAll();
    if(t.id === "fpMoreBtn"){ const m = document.getElementById("fpMenu"); if(m) m.hidden = !m.hidden; e.stopImmediatePropagation(); return; }
    const act = t.dataset.fpact, m = document.getElementById("fpMenu"); if(m) m.hidden = true;
    if(act === "image"){ const f = document.getElementById("importImageInput"); if(f) f.click(); }
    else if(act === "rename") askRename();
    else if(act === "add") askAdd();
    else if(act === "remove") askRemove();
  });
  document.addEventListener("dblclick", e => {
    const t = e.target.closest && e.target.closest("[data-fp]");
    if(t && t.dataset.fp === activeId()) askRename(t.dataset.fp);
  });
}
if(typeof document !== "undefined" && document.addEventListener) wire();

window.Plans = { list, multi, activeId, defaultId, get, active, nameOf, planOfZone, zoneOnActive, onActive, planOf,
                 switchTo, add, rename, remove, removeImage, modelOf, frameOf, hasImage, applyStage,
                 noteScore, scoreOf, projectScore, scoreAll, rescoreOthers, forSave, collect, importAll,
                 renderPicker, askAdd, askRename, askRemove, ensure:P };
})();
