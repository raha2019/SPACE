"use strict";
/* ------------------------------------------------------------------
   4. STATE
   ------------------------------------------------------------------ */
const state = {
  preset:"current",
  zones:{},                 // id -> {x,y,w,h,rotation,included,activeUse}
  trafficMode:"normal",
  activeUse:false,
  showClearance:false,
  showFlow:true,
  showSidebar:true,
  showLabels:true,
  showToolsOnly:false,
  // X/Y coordinate reference grid on the stage (Layout Builder).
  showGrid:false,
  // Editable header metadata, persisted via autosave + export.
  projectInfo:{
    project: "Invention Studio Layout Optimization for Safety and Accessibility",
    lab:     "",                 // (no longer shown: the footer carries the author and version)
    build:   "",
  },
  // How the Elements sidebar groups rows.
  elementsSort: "risk",   // "risk" | "category"
  // Dismissible prototype banner — true once the user closes it.
  bannerDismissed: false,
  // Heatmap grid resolution: "coarse" | "medium" | "fine".
  simResolution: "medium",
  // Width of the left sidebar column in px (user-resizable via divider).
  leftColWidth: null,
  // Optional numeric override (multiplier of the base grid resolution).
  // When set, takes precedence over simResolution.
  simResolutionFactor: null,
  // When true, the last-run analysis is re-fired after every render()
  // (debounced) so the heatmap stays in sync with layout edits.
  analysisLive: false,
  analysisLastSim: null,
  // User-editable tool groups. id is a stable slug; color is the swatch.
  categories:[
    { id:"general",   label:"General",      color:"#5aa9ff" },
    { id:"hand",      label:"Hand Tools",   color:"#7cc4ff" },
    { id:"power",     label:"Power Tools",  color:"#f0b441" },
    { id:"cutting",   label:"Cutting",      color:"#ef5d6f" },
    { id:"finishing", label:"Finishing",    color:"#34c98a" },
    { id:"assembly",  label:"Assembly",     color:"#a3cf4a" },
  ],
  flags:[],
  metrics:{},
  score:0,
  gate:"pass",
  selectedId:null,
  customElements:[],        // tool-type custom elements
  structuralElements:[],    // walls, floors, doors
  fpbPlan:null,             // last Floor Plan Builder plan (feet); re-seeds the embedded editor
  amenityElements:[],       // eyewash, fire ext, etc.
  editingId:null,
  editingType:null,         // "tool" | "structural" | "amenity" — paired with editingId
  // Unit & scale state
  units:"ft",               // "ft" or "m"; only displayed once scale exists
  scale:null,               // {pxPerUnit, unit, stageWidthPx, stageHeightPx} once calibrated
  // Retained imported assets so Export Project can re-bundle them
  imports:{
    floorPlan:null,         // {filename, dataUrl, width, height, importedAt}
    config:null,            // {filename, text, importedAt}
  },
  defaultStageBg:null,
  // UI state for collapsible status banner
  statusCollapsed:false,
  // Heatmap overlay — null = off, else a METRIC_DEFS key.
  heatmapMetric:null,
  transformPanelPos:null,
  // Analysis room scope: array of floor element ids to restrict sims/metrics
  // to. null/empty = all rooms (or whole stage if no rooms drawn).
  analysisRooms:null,
  // Elements panel tab: "tools" | "plan".
  elTab:"tools",
  elScope:"plan",         // Tools list: "plan" (this floor plan) | "all" (whole project) | "room:<list room id>" | "room:none"
  // Imported asset libraries (the built-in starter library is fetched, not stored).
  assetLibraries:[],
  // Library items as they were when placed: "library/id@rev" → asset (js/asset_library.js, versions).
  assetPins:{},
  // Workstations (js/workstations.js): wsId → { id, type, n, anchor } and the
  // shared arrangement of each kind of station: type → { name, slots }.
  workstations:{},
  wsTypes:{},
  // Traffic datasets (sign-in / sign-out logs) and the one selected as
  // "Expected traffic" (drives the time-lapse and the score's congestion).
  trafficDatasets:[],
  trafficActiveId:null,
  // User-overridden wall-type colors from the draw editor's key.
  wallTypeColors:null,
  // User preference weighting for the weighted-metrics score. null = use the
  // METRIC_DEFS defaults; otherwise a map metricId -> fractional weight.
  // Saved in the autosave snapshot and the exported configuration.
  metricWeights:null,
  // Weights by room use: occUse id ("shop", "class"…) → { metricId: weight }.
  // A use that isn't here follows the global weights above. A floor plan's
  // weights are its rooms' use weights blended by floor area (useWeightBlend).
  useWeights:null,
};

/* WEIGHTS. Global: the user's override or the built-in default. By room use:
   a use can have its own set (state.useWeights[use]); a floor plan's weight for
   a metric is the area-weighted blend of its rooms' use weights (rooms in the
   analysis scope; none drawn → the global weights). The score, the optimizer
   and the report all read metricWeight(). */
function globalMetricWeight(id){
  if(state.metricWeights && Number.isFinite(state.metricWeights[id])) return state.metricWeights[id];
  const md = METRIC_DEFS.find(m => m.id === id);
  return md ? md.weight : 0;
}
// A room use's weight for a metric: its own set, else the global weight.
function useMetricWeight(useId, id){
  const u = state.useWeights && state.useWeights[useId];
  return u && Number.isFinite(u[id]) ? u[id] : globalMetricWeight(id);
}
const hasUseWeights = useId => !!(state.useWeights && state.useWeights[useId]);
// The floor plan's room uses by share of floor area: [{ use, label, area, frac, own }].
function useWeightBlend(){
  const rooms = typeof occupancyRooms === "function" ? occupancyRooms() : [];
  const by = new Map(); let tot = 0;
  for(const x of rooms){ const u = roomOccUse(x.room), a = Math.max(0, +x.area || 0); if(!a) continue; tot += a;
    if(!by.has(u.id)) by.set(u.id, { use:u.id, label:u.label, area:0 }); by.get(u.id).area += a; }
  if(!tot) return [];
  return [...by.values()].sort((a, b) => b.area - a.area).map(b => Object.assign(b, { frac:b.area / tot, own:hasUseWeights(b.use) }));
}
// Effective weight for a metric on the floor plan shown (blend = useWeightBlend(), optional).
function metricWeight(id, blend){
  const b = blend || useWeightBlend();
  if(!b.length || !b.some(x => x.own)) return globalMetricWeight(id);
  return b.reduce((t, x) => t + x.frac * useMetricWeight(x.use, id), 0);
}
function metricWeightTotal(blend){
  const b = blend || useWeightBlend();
  let t = 0; for(const md of METRIC_DEFS) t += metricWeight(md.id, b);
  return t || 1;
}
/* Suggested starting weights per room use (a judgement call, not from a code):
   shops raise fire, noise, fumes and work zones; classrooms and assembly rooms
   raise getting out, access and room to move; storage is mostly fire. */
const USE_WEIGHT_PRESETS = {
  shop:       { egress:0.20, access:0.10, fire:0.20, noise:0.20, air:0.15, congestion:0.10, safety:0.15, workzones:0.20 },
  industrial: { egress:0.20, access:0.10, fire:0.20, noise:0.20, air:0.15, congestion:0.10, safety:0.15, workzones:0.20 },
  class:      { egress:0.25, access:0.20, fire:0.10, noise:0.10, air:0.05, congestion:0.20, safety:0.05, workzones:0.05 },
  assembly:   { egress:0.30, access:0.20, fire:0.10, noise:0.05, air:0.05, congestion:0.25, safety:0.05, workzones:0 },
  seats:      { egress:0.30, access:0.20, fire:0.10, noise:0.05, air:0.05, congestion:0.25, safety:0.05, workzones:0 },
  standing:   { egress:0.30, access:0.20, fire:0.10, noise:0.05, air:0.05, congestion:0.25, safety:0.05, workzones:0 },
  exercise:   { egress:0.20, access:0.15, fire:0.10, noise:0.10, air:0.10, congestion:0.25, safety:0.15, workzones:0.05 },
  business:   { egress:0.20, access:0.20, fire:0.10, noise:0.10, air:0.05, congestion:0.20, safety:0.05, workzones:0.05 },
  storage:    { egress:0.20, access:0.05, fire:0.30, noise:0,    air:0.10, congestion:0.20, safety:0.15, workzones:0 },
};
function suggestedUseWeights(useId){ const p = USE_WEIGHT_PRESETS[useId]; const o = {}; for(const md of METRIC_DEFS) o[md.id] = p && Number.isFinite(p[md.id]) ? p[md.id] : globalMetricWeight(md.id); return o; }
function defaultMetricWeights(){
  const o = {}; for(const md of METRIC_DEFS) o[md.id] = md.weight; return o;
}

/* ------------------------------------------------------------------
   4.5  PERSISTENCE — autosave snapshot to localStorage so the user's
   imports, custom elements, edited positions, and per-preset edits
   survive a page reload. Save is debounced so drags don't thrash
   storage; restore happens at init() before the first render().
   ------------------------------------------------------------------ */
const _PERSIST_KEY = "space.v1.app";
let _persistTimer = null;

/* The imported floor-plan image (a base64 data URL, often several MB) used to
   ride along in every autosave: each save re-stringified the whole image on
   the main thread, and images over ~5 MB exceeded the localStorage quota so
   saving silently stopped. The image now lives in IndexedDB (written once per
   new image); the snapshot keeps only a `dataUrlInIdb` flag. Until the
   IndexedDB write has succeeded the image stays inline, so nothing is lost if
   IndexedDB is unavailable. */
const _IDB_NAME = "space-v3", _IDB_STORE = "blobs", _IDB_FP_KEY = "floorPlan";
let _idbPromise = null;
function _idbOpen(){
  if(_idbPromise) return _idbPromise;
  _idbPromise = new Promise((resolve, reject) => {
    if(typeof indexedDB === "undefined"){ reject(new Error("IndexedDB unavailable")); return; }
    const rq = indexedDB.open(_IDB_NAME, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(_IDB_STORE);
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
  return _idbPromise;
}
function _idbPut(key, val){
  return _idbOpen().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(_IDB_STORE, "readwrite");
    tx.objectStore(_IDB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}
function _idbGet(key){
  return _idbOpen().then(db => new Promise((resolve, reject) => {
    const rq = db.transaction(_IDB_STORE, "readonly").objectStore(_IDB_STORE).get(key);
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  }));
}
// Each image has its own IndexedDB key (fp.idbKey, "img:<id>"), written once
// and never changed, so every floor plan of a project keeps its own image.
// Images from before floor plans had keys use the project's "floorPlan" key.
function newPlanImageKey(){ return "img:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
const _imgKeyOf = fp => (fp && fp.idbKey) || _IDB_FP_KEY;
const _fpSig = fp => _imgKeyOf(fp) + "|" + (fp && fp.dataUrl ? fp.dataUrl.length : 0);
const _fpStored = new Set();   // "<key>|<length>" confirmed written to IndexedDB
let _fpStoringSig = null;      // the one being written
function _importsForSave(){
  const imp = state.imports, fp = imp && imp.floorPlan;
  if(!fp || !fp.dataUrl) return imp;
  const sig = _fpSig(fp);
  if(_fpStored.has(sig)){
    return Object.assign({}, imp, { floorPlan: Object.assign({}, fp, { dataUrl: null, dataUrlInIdb: true }) });
  }
  if(_fpStoringSig !== sig){
    const url = fp.dataUrl, key = _imgKeyOf(fp);
    _fpStoringSig = sig;
    _idbPut(key, url)
      .then(() => { _fpStored.add(sig); _fpStoringSig = null; saveAppState(); })   // re-save without the image
      .catch(e => { _fpStoringSig = null; console.warn("[persist] floor-plan image not stored in IndexedDB:", e && e.message); });
  }
  return imp;   // inline until the IndexedDB copy exists
}
// Read a floor-plan image (data URL) back from IndexedDB; null when missing.
function loadPlanImage(fp){
  if(!fp) return Promise.resolve(null);
  if(fp.dataUrl) return Promise.resolve(fp.dataUrl);
  if(!fp.dataUrlInIdb || typeof indexedDB === "undefined") return Promise.resolve(null);
  return _idbGet(_imgKeyOf(fp)).then(url => url || null).catch(() => null);
}
// Store an image under its own key now (a floor plan being put away keeps its image).
function storePlanImage(fp){
  if(!fp || !fp.dataUrl) return Promise.resolve(false);
  if(!fp.idbKey) fp.idbKey = newPlanImageKey();
  const sig = _fpSig(fp);
  if(_fpStored.has(sig)) return Promise.resolve(true);
  return _idbPut(fp.idbKey, fp.dataUrl).then(() => { _fpStored.add(sig); return true; }).catch(() => false);
}
function planImageStored(fp){ return !!(fp && fp.dataUrl && _fpStored.has(_fpSig(fp))); }
// After loadAppState(): fetch the floor-plan image back from IndexedDB when the
// snapshot only carries the flag. Resolves true when an image was restored.
function restoreFloorPlanFromIdb(){
  const fp = state.imports && state.imports.floorPlan;
  if(!fp || fp.dataUrl || !fp.dataUrlInIdb) return Promise.resolve(false);
  return _idbGet(_imgKeyOf(fp)).then(url => {
    if(!url) return false;
    if((state.imports && state.imports.floorPlan) !== fp) return false;   // another floor plan was opened meanwhile
    fp.dataUrl = url;
    delete fp.dataUrlInIdb;
    _fpStored.add(_fpSig(fp));
    return true;
  }).catch(() => false);
}

function saveAppState(){
  if(_persistTimer) clearTimeout(_persistTimer);
  _persistTimer = setTimeout(_writeAppState, 300);
}
// Write the snapshot now (e.g. before switching projects). Returns true on success.
function saveAppStateNow(){
  if(_persistTimer){ clearTimeout(_persistTimer); _persistTimer = null; }
  return _writeAppState();
}
function _writeAppState(){
  _persistTimer = null;
  if(window.__spaceSwitching) return false;     // a project switch owns the storage until the reload
    try {
      // the visible alternative's edits (incl. what's on the plan) live in PRESETS too
      if(state.preset && PRESETS[state.preset]) _snapshotPresetZones(state.preset);
      const snap = {
        v: 1,
        zoneDefs: ZONE_DEFS,
        presets: PRESETS,
        regions: REGIONS,
        state: {
          preset: state.preset,
          zones: state.zones,
          trafficMode: state.trafficMode,
          workZoneMode: state.workZoneMode,   // operator zones: "active" (marked Active use) | "worst"
          activeUse: state.activeUse,
          showClearance: state.showClearance,
          showFlow: state.showFlow,
          showSidebar: state.showSidebar,
          showGrid: state.showGrid,
          units: state.units,
          scale: state.scale,
          customElements: state.customElements,
          structuralElements: state.structuralElements,
          amenityElements: state.amenityElements,
          heatmapMetric: state.heatmapMetric,
          imports: _importsForSave(),      // floor-plan image kept in IndexedDB
          statusCollapsed: state.statusCollapsed,
          bannerDismissed: state.bannerDismissed,
          elementsSort: state.elementsSort,
          projectInfo: state.projectInfo,
          categories: state.categories,
          simResolution: state.simResolution,
          simResolutionFactor: state.simResolutionFactor,
          leftColWidth: state.leftColWidth,
          analysisLive: state.analysisLive,
          analysisLastSim: state.analysisLastSim,
          transformPanelPos: state.transformPanelPos,
          analysisRooms: state.analysisRooms,
          showToolsOnly: state.showToolsOnly,
          elTab: state.elTab,
          elScope: state.elScope,
          assetLibraries: state.assetLibraries,
          assetPins: state.assetPins,
          workstations: state.workstations,
          wsTypes: state.wsTypes,
          trafficDatasets: state.trafficDatasets,
          trafficActiveId: state.trafficActiveId,
          wallTypeColors: state.wallTypeColors,
          metricWeights: state.metricWeights,
          useWeights: state.useWeights,
          fpbPlan: state.fpbPlan,          // last Floor Plan Builder plan (re-seeds the editor)
          engineModel: state.engineModel,  // Layout Engine feet model (was never persisted)
          engineRules: state.engineRules,
          codeChecks: state.codeChecks,    // Code checks assumptions + field noise readings  // Layout Engine rule thresholds (was never persisted)
          planFrame: state.planFrame,      // engine-feet → stage mapping (fit mode)
          boe: state.boe,                  // equipment list: rooms, links (items live on the defs)
          plans: (window.Plans && Plans.forSave) ? Plans.forSave() : state.plans,   // floor plans (images in IndexedDB)
        },
      };
      localStorage.setItem(_PERSIST_KEY, JSON.stringify(snap));
      if(window.Projects && Projects.noteSaved) Projects.noteSaved();
      return true;
    } catch(e){
      console.warn("[persist] save failed:", e && e.message);
      return false;
    }
}
// Copy the live zones (position + on-the-plan) into PRESETS[key].
function _snapshotPresetZones(key){
  const p = PRESETS[key]; if(!p) return;
  if(!p.zones) p.zones = {};
  for(const [id, z] of Object.entries(state.zones || {})){
    if(!z) continue;
    const o = { x: z.x, y: z.y, w: z.w, h: z.h, rotation: z.rotation || 0 };
    if(z.included === false) o.included = false;
    if(z.plan) o.plan = z.plan;            // the floor plan it stands on (multi-plan projects)
    p.zones[id] = o;
  }
}

function loadAppState(){
  try {
    const raw = localStorage.getItem(_PERSIST_KEY);
    if(!raw) return false;
    const snap = JSON.parse(raw);
    if(!snap || snap.v !== 1) return false;
    // Mutate the const arrays/object in place to preserve any references
    // held in other modules.
    ZONE_DEFS.length = 0;
    if(Array.isArray(snap.zoneDefs)) ZONE_DEFS.push(...snap.zoneDefs);
    for(const k of Object.keys(PRESETS)) delete PRESETS[k];
    if(snap.presets && typeof snap.presets === "object") Object.assign(PRESETS, snap.presets);
    REGIONS.length = 0;
    if(Array.isArray(snap.regions)) REGIONS.push(...snap.regions);
    if(snap.state && typeof snap.state === "object") Object.assign(state, snap.state);
    // the old global "Active-use footprints" switch is gone: per-machine Active use + workZoneMode replace it
    state.activeUse = false;
    return true;
  } catch(e){
    console.warn("[persist] load failed:", e && e.message);
    return false;
  }
}

function clearAppState(){
  try { localStorage.removeItem(_PERSIST_KEY); } catch(e){}
}

/* Recompute element % dimensions from their stored absolute (wReal/hReal)
   so a scale change keeps each element's real-world footprint. Built-in
   elements without wReal/hReal are left alone. Call after scale or
   floor-plan changes. */
function refitElementsToScale(){
  if(!hasScale()) return;
  function fit(def){
    if(!def || !Number.isFinite(def.wReal) || !Number.isFinite(def.hReal)) return;
    const cur = currentUnit();
    // The stored real dims were entered under def.realUnit, which may differ
    // from the current unit (e.g. an element made in meters, then the floor
    // plan recalibrated in feet). Convert first so the element keeps its true
    // real-world footprint, then re-stamp the unit so it stays consistent.
    if(def.realUnit && def.realUnit !== cur){
      def.wReal = convertUnits(def.wReal, def.realUnit, cur);
      def.hReal = convertUnits(def.hReal, def.realUnit, cur);
    }
    def.realUnit = cur;
    const newW = unitsToPct(def.wReal, "x");
    const newH = unitsToPct(def.hReal, "y");
    if(Number.isFinite(newW) && newW > 0) def.w = newW;
    if(Number.isFinite(newH) && newH > 0) def.h = newH;
    const z = state.zones[def.id];
    // a zone on another floor plan is in that plan's stage %; it is refit when that plan is shown
    if(z && (!window.Plans || !Plans.multi() || Plans.zoneOnActive(z))){ z.w = def.w; z.h = def.h; }
  }
  for(const d of state.customElements)     fit(d);
  for(const d of state.structuralElements)  fit(d);
  for(const d of state.amenityElements)     fit(d);
  for(const d of ZONE_DEFS)                 fit(d);
}

/* ------------------------------------------------------------------
   5. UTILITY MATH
   ------------------------------------------------------------------ */

/* Real-units helpers. Internally all geometry is stored as 0..100% of
   the stage. Once a scale has been calibrated, we can convert between
   percent and real-world units (feet/meters) for display and input.
   Returns null when no scale is set. */
// Congestion assumption for the score, from the traffic dataset selected as
// "Expected traffic": heavy → "peak", light → "summer", otherwise "normal".
// No dataset → "normal" (no adjustment). See trafficActiveLevel() in sim_traffic.js.
function trafficScoreMode(){
  const lvl = (typeof trafficActiveLevel === "function") ? trafficActiveLevel() : null;
  return lvl === "heavy" ? "peak" : lvl === "light" ? "summer" : "normal";
}
function hasScale(){ return !!(state.scale && state.scale.pxPerUnit); }
function currentUnit(){ return state.scale ? state.scale.unit : state.units; }

/* Linear length-unit conversion. Supports the app's display units (feet /
   meters, with a few aliases); unknown units fall through unchanged so a
   conversion is never lossy-by-guessing. 1 ft = 0.3048 m exactly. */
const _UNIT_TO_M = { m:1, meter:1, meters:1, ft:0.3048, foot:0.3048, feet:0.3048 };
function convertUnits(v, from, to){
  if(!Number.isFinite(v) || !from || !to || from === to) return v;
  const fm = _UNIT_TO_M[from], tm = _UNIT_TO_M[to];
  if(!fm || !tm) return v;
  return v * fm / tm;
}

function stageDimsPx(){
  // Pixel dimensions of the floor plan image currently driving the
  // stage. Falls back to the loaded image if no calibration yet.
  if(state.scale && state.scale.stageWidthPx){
    return { w: state.scale.stageWidthPx, h: state.scale.stageHeightPx };
  }
  if(state.imports && state.imports.floorPlan){
    return { w: state.imports.floorPlan.width, h: state.imports.floorPlan.height };
  }
  // Default Matterport aspect.
  return { w: 1600, h: 994 };
}

function stageDimsUnits(){
  if(!hasScale()) return null;
  const px = stageDimsPx();
  return { w: px.w / state.scale.pxPerUnit, h: px.h / state.scale.pxPerUnit };
}

// Percent ↔ units conversions. `axis` is 'x' or 'y'.
function pctToUnits(pct, axis){
  const du = stageDimsUnits();
  if(!du) return null;
  return (pct / 100) * (axis === 'y' ? du.h : du.w);
}
function unitsToPct(u, axis){
  const du = stageDimsUnits();
  if(!du) return null;
  return (u / (axis === 'y' ? du.h : du.w)) * 100;
}

// Format a percent value as either real units (when calibrated) or
// the percent itself. Used everywhere the user reads a dimension.
function fmtDim(pct, axis){
  if(hasScale()){
    const v = pctToUnits(pct, axis);
    return v.toFixed(2) + " " + state.scale.unit;
  }
  return (+pct).toFixed(1) + "%";
}

// Label suffix for inputs — shows the active unit or "%".
function unitLabel(){
  return hasScale() ? state.scale.unit : "%";
}

function rect(z){
  // Returns {x1,y1,x2,y2,cx,cy} in normalized coordinates.
  // Defensive: when a scoring/render rule names a zone id that hasn't
  // been loaded (e.g. partial elements bundle), return a degenerate rect
  // placed far off-stage so distance/overlap checks naturally fail.
  if(!z) return {x1:1e6,y1:1e6,x2:1e6,y2:1e6,cx:1e6,cy:1e6,w:0,h:0};
  return {
    x1:z.x, y1:z.y, x2:z.x+z.w, y2:z.y+z.h,
    cx:z.x+z.w/2, cy:z.y+z.h/2, w:z.w, h:z.h,
  };
}
function overlapArea(a,b){
  const w = Math.max(0, Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1));
  const h = Math.max(0, Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  return w*h;
}
function rectDist(a,b){
  // Min edge-to-edge distance between two axis-aligned rects.
  const dx = Math.max(0, Math.max(a.x1-b.x2, b.x1-a.x2));
  const dy = Math.max(0, Math.max(a.y1-b.y2, b.y1-a.y2));
  return Math.hypot(dx,dy);
}
function dist(ax,ay,bx,by){ return Math.hypot(ax-bx, ay-by); }

/* ------------------------------------------------------------------
   ROOM-SCOPED ANALYSIS — restrict sims/metrics to selected floor rooms.
   ------------------------------------------------------------------ */
// All drawn floor rooms that are currently included.
function allFloorRooms(){
  return allZoneDefs().filter(d =>
    d.elementClass === "structural" && d.subtype === "floor" &&
    state.zones[d.id] && state.zones[d.id].included !== false);
}
// Rooms the analysis should run in: the user's selection, or ALL rooms when
// nothing is selected. Empty array means "no rooms drawn" → whole stage.
function getAnalysisRooms(){
  const floors = allFloorRooms();
  if(!floors.length) return [];
  const sel = state.analysisRooms;
  if(!Array.isArray(sel) || !sel.length) return floors;        // default: all rooms
  const picked = floors.filter(f => sel.includes(f.id));
  return picked.length ? picked : floors;
}
// A room's outline as stage-% polygon points (local polygon → stage coords).
function roomPolygonPct(def){
  const z = state.zones[def.id]; if(!z) return null;
  const sh = def.shapes && def.shapes[0];
  if(sh && sh.type === "polygon" && Array.isArray(sh.points)){
    return sh.points.map(p => ({ x: z.x + (p.x/100)*z.w, y: z.y + (p.y/100)*z.h }));
  }
  // bbox fallback
  return [ {x:z.x,y:z.y}, {x:z.x+z.w,y:z.y}, {x:z.x+z.w,y:z.y+z.h}, {x:z.x,y:z.y+z.h} ];
}
function _pointInPolyPct(x, y, pts){
  let inside = false;
  for(let i=0, j=pts.length-1; i<pts.length; j=i++){
    const xi=pts[i].x, yi=pts[i].y, xj=pts[j].x, yj=pts[j].y;
    if(((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/((yj-yi)||1e-9) + xi)) inside = !inside;
  }
  return inside;
}
// True if a stage-% point lies in the analysis scope (selected rooms, or
// everywhere when no rooms are drawn).
function pointInAnalysisScope(x, y){
  const rooms = getAnalysisRooms();
  if(!rooms.length) return true;                 // no rooms → whole stage
  for(const f of rooms){
    const poly = roomPolygonPct(f);
    if(poly && _pointInPolyPct(x, y, poly)) return true;
  }
  return false;
}
function roomScopeActive(){ return getAnalysisRooms().length > 0; }
// Combined area of the analysis-scope rooms in real units² (for occupant
// load / density). Falls back to whole-stage area when no rooms are drawn.
function analysisScopeAreaUnits(){
  const du = stageDimsUnits();
  const rooms = getAnalysisRooms();
  if(!rooms.length || !du) return du ? du.w * du.h : null;
  let aPct = 0;   // shoelace area in %²
  for(const f of rooms){
    const poly = roomPolygonPct(f); if(!poly) continue;
    let s = 0;
    for(let i=0;i<poly.length;i++){ const a=poly[i], b=poly[(i+1)%poly.length]; s += a.x*b.y - b.x*a.y; }
    aPct += Math.abs(s)/2;
  }
  // %² → units²
  return (aPct/10000) * du.w * du.h;
}
function clamp(v,lo,hi){ return Math.max(lo,Math.min(hi,v)); }

/* Clamp a zone's top-left (x,y) so its ROTATED footprint stays on the stage.
   Zones rotate about their center, so the on-stage extent is the rotated
   axis-aligned bounding box: effW = |w·cos|+|h·sin|, effH = |w·sin|+|h·cos|.
   Returns the clamped {x,y}. (Without this, dragging clamps to the unrotated
   w/h and a rotated element clips off the top/bottom or sides.) */
function clampZonePos(z, nx, ny){
  if(!z) return { x:nx, y:ny };
  const rot = (z.rotation || 0) * Math.PI / 180;
  const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const effW = z.w * c + z.h * s;
  const effH = z.w * s + z.h * c;
  let cx = nx + z.w / 2, cy = ny + z.h / 2;          // current center
  cx = (effW >= 100) ? 50 : clamp(cx, effW / 2, 100 - effW / 2);
  cy = (effH >= 100) ? 50 : clamp(cy, effH / 2, 100 - effH / 2);
  return { x: cx - z.w / 2, y: cy - z.h / 2 };
}
function segIntersectRect(p1,p2,r){
  // Check if a line segment p1-p2 intersects rect r (Liang-Barsky-ish).
  const x1=p1.x,y1=p1.y,x2=p2.x,y2=p2.y;
  const dx=x2-x1, dy=y2-y1;
  let t0=0,t1=1;
  const p=[-dx,dx,-dy,dy], q=[x1-r.x1, r.x2-x1, y1-r.y1, r.y2-y1];
  for(let i=0;i<4;i++){
    if(p[i]===0){ if(q[i]<0) return false; }
    else{
      const t=q[i]/p[i];
      if(p[i]<0){ if(t>t1) return false; if(t>t0) t0=t; }
      else      { if(t<t0) return false; if(t<t1) t1=t; }
    }
  }
  return true;
}

/* ------------------------------------------------------------------
   SIM OBSTACLE FOOTPRINT — shared by the ADA & egress grids.
   Returns { test(xFt,yFt)->bool, aabb:{x1,y1,x2,y2} } in feet for an
   element's blocking footprint, RESPECTING ROTATION (rotated rect, not
   AABB). When includeOperator is true (Active Use mode + the tool's
   active-use toggle), the operator footprint(s) are added so a present
   operator also blocks. Geometry is in stage feet (stageW/stageH).
   ------------------------------------------------------------------ */
function _ptInRotRect(xf, yf, s){
  const dx = xf - s.cx, dy = yf - s.cy;
  const c = Math.cos(-s.ang), si = Math.sin(-s.ang);
  const lx = dx * c - dy * si, ly = dx * si + dy * c;
  return Math.abs(lx) <= s.hw && Math.abs(ly) <= s.hh;
}
function _ptInRotEllipse(xf, yf, s){
  const dx = xf - s.cx, dy = yf - s.cy;
  const c = Math.cos(-s.ang), si = Math.sin(-s.ang);
  const lx = dx * c - dy * si, ly = dx * si + dy * c;
  const rx = s.rx || 1e-6, ry = s.ry || 1e-6;
  return (lx*lx)/(rx*rx) + (ly*ly)/(ry*ry) <= 1;
}
function _distToPolyEdges(x, y, pts){
  let best = Infinity;
  for(let i = 0, j = pts.length - 1; i < pts.length; j = i++){
    const a = pts[j], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, L2 = dx*dx + dy*dy || 1e-12;
    let t = ((x - a.x)*dx + (y - a.y)*dy) / L2; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (a.x + dx*t), y - (a.y + dy*t)); if(d < best) best = d;
  }
  return best;
}
// edgeTolFt (optional): a cell centre within this distance of a structural
// outline also counts as blocked. Grid callers pass ~0.71 × cell size (half a
// cell diagonal) so a thin diagonal wall always forms an unbroken barrier.
function simBlockerFootprint(def, z, stageW, stageH, includeOperator, edgeTolFt){
  const cxf = (z.x + z.w/2)/100 * stageW;
  const cyf = (z.y + z.h/2)/100 * stageH;
  const Wf  = z.w/100 * stageW, Hf = z.h/100 * stageH;
  const rot = (z.rotation || 0) * Math.PI/180;
  const cosR = Math.cos(rot), sinR = Math.sin(rot);
  // Structural polygons (drawn walls/doors — e.g. a diagonal or curved wall)
  // block by their true outline, not their bounding rectangle, which for a
  // diagonal wall blocked a large square of floor. Tools keep the rect.
  const sh0 = def && def.shapes && def.shapes[0];
  const shapes = [];
  const NONE = { test:() => false, aabb:{ x1:0, y1:0, x2:-1, y2:-1 } };
  if(def && isAboveDef(def)) return NONE;                       // a shelf above: no floor
  const cs = def && isChairDef(def) ? chairSimState(def, z, stageW, stageH) : null;
  if(cs && cs.kind === "tucked") return NONE;                   // tucked under its table
  if(cs && cs.kind === "seat"){ const q = cs.seat; shapes.push({ kind:"rect", cx:q.cx, cy:q.cy, hw:q.hw, hh:q.hh, ang:q.ang }); }
  else if(def && def.elementClass === "structural" && sh0 && sh0.type === "polygon" && Array.isArray(sh0.points) && sh0.points.length >= 3){
    const pts = sh0.points.map(p => {
      const lx = (p.x/100 - 0.5) * Wf, ly = (p.y/100 - 0.5) * Hf;
      return { x: cxf + lx*cosR - ly*sinR, y: cyf + lx*sinR + ly*cosR };
    });
    shapes.push({ kind:"poly", pts });
  } else {
    shapes.push({ kind:"rect", cx:cxf, cy:cyf, hw:Wf/2, hh:Hf/2, ang:rot });
  }

  if(includeOperator){
    const axisAng = ((def.principalAxis && def.principalAxis.angle) || 0) * Math.PI/180;
    const ops = (Array.isArray(def.operatorFootprints) && def.operatorFootprints.length)
      ? def.operatorFootprints
      : (def.operatorFootprint && def.operatorFootprint.type && def.operatorFootprint.type !== "none" ? [def.operatorFootprint] : []);
    for(const op of ops){
      if(!op || op.type === "none") continue;
      const ox = op.offsetX || 0, oy = op.offsetY || 0;     // local 0-100 from center
      const dxf = (ox/100) * Wf, dyf = (oy/100) * Hf;        // bbox-aligned feet
      const fx = cxf + (dxf*cosR - dyf*sinR);
      const fy = cyf + (dxf*sinR + dyf*cosR);
      if(op.type === "radius"){
        const r = (op.radius || 15)/100;
        shapes.push({ kind:"ellipse", cx:fx, cy:fy, rx:r*Wf, ry:r*Hf, ang:rot });
      } else if(op.type === "shape"){
        shapes.push({ kind:"rect", cx:fx, cy:fy, hw:(op.w||20)/100*Wf/2, hh:(op.h||15)/100*Hf/2, ang:rot + axisAng });
      }
    }
  }

  // AABB over all shapes (rough: use circumscribed radius per shape)
  let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
  for(const s of shapes){
    if(s.kind === "poly"){
      for(const p of s.pts){ x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
      continue;
    }
    const reach = (s.kind === "ellipse") ? Math.max(s.rx, s.ry)
                                         : Math.hypot(s.hw, s.hh);
    x1 = Math.min(x1, s.cx - reach); y1 = Math.min(y1, s.cy - reach);
    x2 = Math.max(x2, s.cx + reach); y2 = Math.max(y2, s.cy + reach);
  }
  const test = (xf, yf) => shapes.some(s =>
    s.kind === "poly"    ? (_pointInPolyPct(xf, yf, s.pts) || (edgeTolFt > 0 && _distToPolyEdges(xf, yf, s.pts) <= edgeTolFt)) :
    s.kind === "ellipse" ? _ptInRotEllipse(xf, yf, s) : _ptInRotRect(xf, yf, s));
  const pad = edgeTolFt > 0 ? edgeTolFt : 0;
  return { test, aabb:{ x1:x1-pad, y1:y1-pad, x2:x2+pad, y2:y2+pad } };
}

/* ------------------------------------------------------------------
   SIM PERFORMANCE HELPERS — shared by the %-sims, the optimizer and the
   Layout Engine sims.
   ------------------------------------------------------------------ */
// Hard ceiling on grid cells per sim, so a fine resolution on a large plan
// can never allocate millions of cells. ADA/egress are linear-time; noise
// costs ~sources × cells, so it gets a smaller budget.
const SIM_CELL_BUDGET     = { ada:250000, egress:250000, noise:20000 };
// Tighter budget for the optimizer, which evaluates ~1000× per run.
const SIM_OPT_CELL_BUDGET = { ada:60000,  egress:30000,  noise:6000 };

// Layout-Engine doors are real gaps in their wall. After walls are stamped
// into an occupancy grid (with their edge tolerance, which reaches a little
// into the opening), clear the door's own cells so the full clear width is
// walkable. Only blocked cells (1) are freed; exits (2) are left alone.
/* Tables, shelves and benches ("surfaces", def.surface) hold other items.
   A benchtop item (def.benchtop: 3D printer, desktop laser, solder station…)
   sitting on one isn't an overlap: it's where it belongs. It still counts as
   its own station and source for noise, fire, fumes and the code checks. */
// Furniture (elementClass "furniture"): tables, shelves, carts and cabinets
// that hold things, and chairs. It blocks walking like any object; tables,
// shelves and carts are surfaces; what's stored on it (flammability 0–3)
// adds to the fire picture.
const FURNITURE_TYPES = {
  table:   { label:"Table",   surface:true  },
  shelf:   { label:"Shelf",   surface:true  },
  cart:    { label:"Cart",    surface:true  },
  cabinet: { label:"Cabinet", surface:false },
  chair:   { label:"Chair",   surface:false },
  mat:     { label:"Mat",     surface:false, walkable:true },
};
const STORAGE_LEVELS = ["Nothing stored", "Parts & tools", "Combustible stock", "Flammable liquids"];
// A table / shelf's usable zone: strips `depth` ft deep along the chosen sides
// (front = the +y side). Stored as def.zoneSpec and turned into operator zones
// (in % of the footprint) for its current size, so resizing keeps the depth.
const FURNITURE_ZONE_DEFAULTS = { table:{ sides:["front","back"], depth:2.5 }, shelf:{ sides:["front"], depth:3 },
  cart:{ sides:[], depth:2 }, cabinet:{ sides:["front"], depth:3 }, chair:{ sides:[], depth:2 }, mat:{ sides:[], depth:2 } };
function furnitureZonesFromSpec(spec, wFt, dFt){
  if(!spec || !(spec.depth > 0) || !(wFt > 0) || !(dFt > 0)) return [];
  const out = [], hy = spec.depth / dFt * 100, hx = spec.depth / wFt * 100;
  for(const s of spec.sides || []){
    if(s === "front") out.push({ type:"shape", offsetX:0, offsetY:50 + hy / 2, w:100, h:+hy.toFixed(3) });
    if(s === "back")  out.push({ type:"shape", offsetX:0, offsetY:-(50 + hy / 2), w:100, h:+hy.toFixed(3) });
    if(s === "left")  out.push({ type:"shape", offsetX:-(50 + hx / 2), offsetY:0, w:+hx.toFixed(3), h:100 });
    if(s === "right") out.push({ type:"shape", offsetX:50 + hx / 2, offsetY:0, w:+hx.toFixed(3), h:100 });
  }
  return out;
}
const isFurnitureDef = d => !!(d && d.elementClass === "furniture");
const isChairDef     = d => isFurnitureDef(d) && d.subtype === "chair";
// Only furniture holds items: its type decides (FURNITURE_TYPES). The old def.surface flag on a
// machine is turned into a table when the project loads (migrateItemDef).
const isSurfaceDef   = d => !!(d && isFurnitureDef(d) && FURNITURE_TYPES[d.subtype] && FURNITURE_TYPES[d.subtype].surface);
const isBenchtopDef = d => !!(d && d.benchtop && !isSurfaceDef(d));
// Bring an older item up to date (idempotent; Boe.reconcile runs it on every evaluate):
// an item marked "holds items" (def.surface) becomes a table.
function migrateItemDef(d){
  if(!d || !d.surface) return false;
  if(!isFurnitureDef(d)){ d.elementClass = "furniture"; d.subtype = "table"; delete d.benchtop; }
  delete d.surface;
  return true;
}
// Walkable (def.walkable): a mat, floor tape, a rug, or a bare activity area.
// Its footprint is not an obstacle in any simulation, and anything may stand on it.
const isWalkableDef = d => !!(d && d.walkable);
/* LEVELS (def.level): where an item sits in height.
     floor  — stands on the floor (the default)
     on     — a benchtop item on a table or shelf (def.benchtop; simSurfaceUnder)
     above  — a shelf over a bench or on a wall: takes no floor, doesn't narrow
              aisles and never overlaps what's under it; what's stored on it still
              counts for fire, and it still counts for noise
     under  — a cabinet or drawers under a table: inside the table's footprint, so
              it overlaps nothing there; no chair tucks on that side of the table */
const ITEM_LEVELS = { floor:"On the floor", above:"Above (on a wall or over a bench)", under:"Under a table" };
const itemLevel  = d => d && (d.level === "above" || d.level === "under") ? d.level : (isBenchtopDef(d) ? "on" : "floor");
const isAboveDef = d => itemLevel(d) === "above";
const isUnderDef = d => itemLevel(d) === "under";
// Pairs that may overlap: a benchtop item on a surface, a chair tucked under a table / at a bench,
// anything on a walkable item (a machine on a mat), a shelf above anything on the floor,
// or a cabinet under a table.
function simOnSurfacePair(a, b){
  return isWalkableDef(a) || isWalkableDef(b) || isAboveDef(a) !== isAboveDef(b) ||
         (isUnderDef(a) && isSurfaceDef(b)) || (isUnderDef(b) && isSurfaceDef(a)) ||
         (isSurfaceDef(a) && isBenchtopDef(b)) || (isSurfaceDef(b) && isBenchtopDef(a)) ||
         (isChairDef(a) && isSurfaceDef(b)) || (isChairDef(b) && isSurfaceDef(a));
}
// The surface a benchtop def's centre sits on (zones in stage %), or null.
// Does this element's operator zone count as occupied? (Simulation settings ›
// Operator zones count: machines marked Active use, or every machine.)
/* MAXIMUM OCCUPANCY (IBC Table 1004.5): a room's floor area ÷ the occupant load
   factor of its use. The project's use is set in the Code checks report
   (state.codeChecks.occUse, default shop / vocational room, 50 net ft² per person);
   a room can have its own (engineModel room.occUse, in Edit plan's room panel).
   Shown per room as "max N people" (rounded down: whole people allowed in); the
   egress checks size exits for the occupant load, rounded up. */
const OCC_USES = [
  { id:"shop",       label:"Shop / vocational room",            ft2:50,  basis:"net" },
  { id:"class",      label:"Classroom / training",              ft2:20,  basis:"net" },
  { id:"assembly",   label:"Assembly: tables and chairs",       ft2:15,  basis:"net" },
  { id:"seats",      label:"Assembly: chairs only (not fixed)", ft2:7,   basis:"net" },
  { id:"standing",   label:"Assembly: standing space",          ft2:5,   basis:"net" },
  { id:"exercise",   label:"Exercise room",                     ft2:50,  basis:"gross" },
  { id:"industrial", label:"Industrial",                        ft2:100, basis:"gross" },
  { id:"business",   label:"Business / office",                 ft2:150, basis:"gross" },
  { id:"storage",    label:"Storage / mechanical",              ft2:300, basis:"gross" },
];
const OCC_SRC = "https://codes.iccsafe.org/content/IBC2021P1/chapter-10-means-of-egress";   // IBC 2021 §1004.5, Table 1004.5
const occUse = id => OCC_USES.find(u => u.id === id) || OCC_USES[0];
const projectOccUse = () => occUse(state.codeChecks && state.codeChecks.occUse);
const roomOccUse = room => (room && room.occUse) ? occUse(room.occUse) : projectOccUse();
function maxOccupancy(areaFt2, room){ return Math.max(0, Math.floor((+areaFt2 || 0) / roomOccUse(room).ft2 + 1e-9)); }
function occupantLoad(areaFt2, room){ return Math.max(0, Math.ceil((+areaFt2 || 0) / roomOccUse(room).ft2 - 1e-9)); }
// Drawn rooms on the floor plan shown (in the analysis scope), with their area in ft².
function occupancyRooms(){
  const m = state.engineModel; if(!m || !Array.isArray(m.rooms) || !m.rooms.length || typeof window === "undefined" || !window.PlanRender) return [];
  const sel = Array.isArray(state.analysisRooms) && state.analysisRooms.length ? state.analysisRooms : null;
  const out = [];
  for(const r of m.rooms){
    if(!PlanRender.validRoom(m, r)) continue;
    if(sel && !sel.includes("eng_" + r.id)) continue;
    out.push({ room:r, area:PlanRender.polyArea(m, r.nodes) });
  }
  return out;
}
// The occupant load exits are sized for: each drawn room's floor ÷ its use's ft² per
// person (rounded up per room), else the whole floor at the project's use. The egress
// heatmap, the code checks and the optimizer's egress objective all use this.
function totalOccupantLoad(floorFt2){
  const rooms = occupancyRooms();
  return rooms.length ? rooms.reduce((t, x) => t + occupantLoad(x.area, x.room), 0) : occupantLoad(floorFt2, null);
}
function occText(areaFt2, room){ const n = maxOccupancy(areaFt2, room); return `max ${n} ${n === 1 ? "person" : "people"}`; }

// AN ITEM'S TYPE: copies of one item group together in the lists. Duplicates and
// items made together carry the original's def.typeId; library items share their
// assetId; older items fall back to the name without its copy numbers
// ("Table 6 × 2.5 ft 2 3" → "Table 6 × 2.5 ft").
const labelBase = l => String(l == null ? "" : l).replace(/( \d+)+$/, "");
// The item's own name: a trailing number is dropped only when it is a copy number
// ("Drill press 2" beside "Drill press"), not part of the name ("Epson 3880").
function itemBaseName(d){ const l = String((d && d.label) || ""), b = labelBase(l);
  return b !== l && (typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).some(x => x !== d && labelBase(x.label) === b && String(x.label).length < l.length) ? b : l; }
function itemTypeKey(d){ return (d && (d.typeId || (d.library && d.library.assetId))) || labelBase(d && d.label); }
// Every item in the project of the same type as d (d included).
function itemsOfType(d){
  const key = itemTypeKey(d), all = typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs();
  return all.filter(x => x && x.elementClass !== "structural" && itemTypeKey(x) === key);
}
// A copy whose size is changed is a different item: it becomes its own type (its own
// id), and, if it came from a library item, no longer that library item (it keeps
// where it came from as library.derivedFrom). An item with no copies keeps its type
// (resizing a lone library item and saving it back updates that library item).
// w0/h0 = the old size, w1/h1 the new (ft).
function noteItemResized(d, w0, h0, w1, h1){
  if(!d || d.elementClass === "structural" || !(w0 > 0) || !(h0 > 0)) return false;
  if(Math.abs(w0 - w1) < 0.05 && Math.abs(h0 - h1) < 0.05) return false;
  return forkItemType(d);
}
// Make one copy its own type ("Only this one" in the Edit plan panel, or a resize):
// the other copies keep the old type; d gets its own id and, if it came from a
// library item, no longer is that item (library.derivedFrom remembers it).
// Returns false when d has no copies (it already is its own type).
function forkItemType(d){
  if(!d || d.elementClass === "structural") return false;
  const siblings = itemsOfType(d).filter(x => x !== d), L = d.library || {};
  if(!siblings.length) return false;                           // no copies: still the same item
  if(!siblings.some(x => x.typeId)) for(const x of siblings) x.typeId = itemTypeKey(x);   // keep the others together
  d.typeId = "t_" + d.id;
  if(L.assetId){ d.library = Object.assign({}, L, { derivedFrom:L.assetId + (L.library ? " (" + L.library + ")" : "") }); delete d.library.assetId; delete d.library.library; delete d.library.rev; delete d.library.skipRev; }
  return true;
}

/* CHAIRS IN THE SIMULATIONS (docs/ARCHITECTURE.md › Chairs in the simulations).
   A chair is its own asset (counted, tagged, on the asset list), but in the
   simulations it stands for where a person sits, not for fixed furniture.
   - PAIRED with a table / shelf / cart: drawn tucked under it or within
     CHAIR_PAIR_FT of one of its edges (the nearest), or paired by hand
     (def.chair.pair = the surface's id; "none" = never paired).
       · station idle and the chair tucks  → no floor (it's under the table)
       · station in use, worst case, or the chair can't tuck → a SEAT ZONE: the
         chair's own width, 1–2 ft deep (its depth), against that table edge.
         It is where the person sits; people can still stand beside it and use
         the rest of the table (the table's usable zone is checked separately).
   - LOOSE (not paired): an obstacle where it's drawn, in every mode.
   A chair tucks unless def.chair.tucks === false, or an item with level "under"
   (a cabinet) is under the table on that side. A station is IN USE in worst
   case, or when the chair, the table, or an item on the table is marked
   Active use. */
const CHAIR_PAIR_FT = 1.5, SEAT_MIN_FT = 1, SEAT_MAX_FT = 2;
const _unitsPerFt = () => (state.scale && state.scale.unit) === "m" ? 0.3048 : 1;
function _zoneRect(z, W, H){ return { cx:(z.x + z.w / 2) / 100 * W, cy:(z.y + z.h / 2) / 100 * H, w:z.w / 100 * W, h:z.h / 100 * H, rot:(z.rotation || 0) * Math.PI / 180 }; }
// The surface a chair is paired with, its side and seat zone (in W×H units; uf = units per ft).
function chairPairing(def, z, W, H, uf){
  if(!isChairDef(def) || !z || z.included === false) return null;
  const c = def.chair || {}; if(c.pair === "none") return null;
  uf = uf || _unitsPerFt();
  const C = _zoneRect(z, W, H), byHand = c.pair && c.pair !== "auto";
  let best = null;
  for(const s of allZoneDefs()){
    if(s === def || !isSurfaceDef(s) || isChairDef(s) || isAboveDef(s)) continue;
    if(byHand && s.id !== c.pair) continue;
    const sz = state.zones[s.id]; if(!sz || sz.included === false) continue;
    const S = _zoneRect(sz, W, H), co = Math.cos(S.rot), si = Math.sin(S.rot);
    const dx = C.cx - S.cx, dy = C.cy - S.cy, lx = dx * co + dy * si, ly = -dx * si + dy * co;   // chair centre, surface frame
    const ar = C.rot - S.rot, ca = Math.abs(Math.cos(ar)), sa = Math.abs(Math.sin(ar));
    const ex = ca * C.w / 2 + sa * C.h / 2, ey = sa * C.w / 2 + ca * C.h / 2;                // chair half-extents, surface frame
    const hw = S.w / 2, hh = S.h / 2;
    const sides = [
      { side:"front", out: ly - hh,  along: lx, half: hw, eN: ey, eT: ex, n:[0, 1],  edge: hh },
      { side:"back",  out: -ly - hh, along: lx, half: hw, eN: ey, eT: ex, n:[0, -1], edge: hh },
      { side:"right", out: lx - hw,  along: ly, half: hh, eN: ex, eT: ey, n:[1, 0],  edge: hw },
      { side:"left",  out: -lx - hw, along: ly, half: hh, eN: ex, eT: ey, n:[-1, 0], edge: hw },
    ];
    const sd = sides.reduce((a, b) => b.out > a.out ? b : a);
    const gap = sd.out - sd.eN;                                       // table edge → chair's near edge
    if(!byHand && (gap > CHAIR_PAIR_FT * uf || Math.abs(sd.along) > sd.half + sd.eT * 0.5)) continue;
    if(best && gap >= best.gap) continue;
    // seat zone: chair width × 1–2 ft, against the edge, where the chair is along it
    const depth = Math.min(SEAT_MAX_FT * uf, Math.max(SEAT_MIN_FT * uf, sd.eN * 2)), width = Math.min(sd.eT * 2, sd.half * 2);
    const a = Math.max(-sd.half + width / 2, Math.min(sd.half - width / 2, sd.along));
    const off = sd.edge + depth / 2;
    // the along-edge axis is x for front / back and y for left / right
    const sx = sd.n[1] ? a : sd.n[0] * off, sy = sd.n[1] ? sd.n[1] * off : a;
    const seat = { cx:S.cx + sx * co - sy * si, cy:S.cy + sx * si + sy * co,
                   hw:(sd.n[1] ? width : depth) / 2, hh:(sd.n[1] ? depth : width) / 2, ang:S.rot };
    // something under the table on this side keeps the chair out
    const under = allZoneDefs().find(u => { if(!isUnderDef(u)) return false; const uz = state.zones[u.id]; if(!uz || uz.included === false) return false;
      const U = _zoneRect(uz, W, H), ux = (U.cx - S.cx) * co + (U.cy - S.cy) * si, uy = -(U.cx - S.cx) * si + (U.cy - S.cy) * co;
      if(Math.abs(ux) > hw || Math.abs(uy) > hh) return false;
      return sd.n[1] ? Math.sign(uy) === sd.n[1] : Math.sign(ux) === sd.n[0]; });
    best = { surface:s, side:sd.side, gap, seat, under:under || null, byHand:!!byHand,
             tucks: c.tucks !== false && !under };
  }
  return best;
}
// Is the station a paired chair belongs to in use?
function chairStationInUse(def, p){
  if(state.workZoneMode === "worst") return true;
  const zc = state.zones[def.id], zs = p && state.zones[p.surface.id];
  if((zc && zc.activeUse) || (zs && zs.activeUse)) return true;
  return !!p && allZoneDefs().some(d => { const z = state.zones[d.id]; return z && z.activeUse && z.included !== false && simSurfaceUnder(d) === p.surface; });
}
// What a chair counts as right now: { kind:"loose" } (its own footprint), "tucked" (no floor) or "seat" (the seat zone).
function chairSimState(def, z, W, H, uf){
  const p = chairPairing(def, z, W, H, uf);
  if(!p) return { kind:"loose" };
  const inUse = chairStationInUse(def, p);
  return { kind: !inUse && p.tucks ? "tucked" : "seat", inUse, pairing:p, seat:p.seat };
}
// Seats per surface on the floor plan shown: [{ surface, chairs:[def] }].
function simSeats(){
  const du = typeof stageDimsUnits === "function" ? stageDimsUnits() : null; if(!du) return [];
  const out = new Map();
  for(const d of allZoneDefs()){ if(!isChairDef(d)) continue; const p = chairPairing(d, state.zones[d.id], du.w, du.h);
    if(!p) continue; if(!out.has(p.surface)) out.set(p.surface, []); out.get(p.surface).push(d); }
  return [...out].map(([surface, chairs]) => ({ surface, chairs }));
}

function workZoneOn(def, z){
  if(!def || !z || def.elementClass === "structural" || def.elementClass === "furniture") return false;
  return state.workZoneMode === "worst" || !!z.activeUse;
}

/* ACTIVITY ZONES (def.activityZones): an area people use as a safety cell —
   a VR / AR space, a robot or drone cell, a class area. While in use (marked
   Active use, or worst case) nobody else should be in it and walking routes
   should go around it; objects must never be left in it. Egress may cross it
   unless it is FENCED, in which case the fence blocks walking, ADA routes and
   egress at all times.
   Entry types:
     { type:"margin", ft, fenced, people }  — the item's footprint grown by
        `ft` feet on every side (keeps its size when the item is resized; with
        ft = 0 it is the footprint itself)
     { type:"shape" | "radius", …, fenced, people } — in % of the footprint,
        like the operator / maintenance zones. */
const activityZoneList = def => (def && Array.isArray(def.activityZones)) ? def.activityZones.filter(q => q && q.type && q.type !== "none") : [];
function activityZoneOn(def, z){ return !!(z && activityZoneList(def).length && (state.workZoneMode === "worst" || z.activeUse)); }
// Polygons (stage units) of one element's activity zones.
function simActivityShapes(def, z, stageW, stageH){
  const list = activityZoneList(def); if(!list.length || !z) return [];
  const uf = (state.scale && state.scale.unit === "m") ? 0.3048 : 1;
  const cx = (z.x + z.w/2) / 100 * stageW, cy = (z.y + z.h/2) / 100 * stageH, w = z.w / 100 * stageW, h = z.h / 100 * stageH;
  const rot = (z.rotation || 0) * Math.PI / 180, cr = Math.cos(rot), sr = Math.sin(rot);
  const axis = ((def.principalAxis && def.principalAxis.angle) || 0) * Math.PI / 180;
  const rect = (px, py, rw, rh, a) => { const c = Math.cos(a), s = Math.sin(a);
    return [[-rw/2,-rh/2],[rw/2,-rh/2],[rw/2,rh/2],[-rw/2,rh/2]].map(([x, y]) => ({ x:px + x*c - y*s, y:py + x*s + y*c })); };
  const out = [];
  for(const q of list){
    const lx = (q.offsetX || 0) / 100 * w, ly = (q.offsetY || 0) / 100 * h;
    const px = cx + lx*cr - ly*sr, py = cy + lx*sr + ly*cr;
    let pts = null;
    if(q.type === "margin"){ const m = Math.max(0, +q.ft || 0) * uf; pts = rect(cx, cy, w + 2*m, h + 2*m, rot); }
    else if(q.type === "shape") pts = rect(px, py, (q.w || 20) / 100 * w, (q.h || 15) / 100 * h, rot + axis);
    else if(q.type === "radius"){ const r = (q.radius || 15) / 100, n = 32; pts = [];
      for(let i = 0; i < n; i++){ const t = 2 * Math.PI * i / n, ex = r * w * Math.cos(t), ey = r * h * Math.sin(t); pts.push({ x:px + ex*cr - ey*sr, y:py + ex*sr + ey*cr }); } }
    if(!pts) continue;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for(const p of pts){ x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
    out.push({ pts, bb:{ x1, y1, x2, y2 }, fenced:!!q.fenced, people:(q.people != null && q.people !== "" && Number.isFinite(+q.people)) ? Math.max(0, Math.round(+q.people)) : 1,
               test:(x, y) => _pointInPolyPct(x, y, pts) });
  }
  return out;
}
// Fenced activity zones on the floor plan shown: they block walking, ADA and egress always.
function simFencedZones(stageW, stageH){
  const out = [];
  for(const d of allZoneDefs()){
    const z = state.zones[d.id]; if(!z || z.included === false) continue;
    for(const s of simActivityShapes(d, z, stageW, stageH)) if(s.fenced) out.push({ test:s.test, aabb:s.bb, def:d });
  }
  return out;
}
// Mark the fenced activity zones blocked in an occupancy grid (value `val`, never over an exit cell = 2).
function simStampFenced(grid, cols, rows, res, stageW, stageH, val){
  for(const f of simFencedZones(stageW, stageH)){
    const c1 = Math.max(0, Math.floor(f.aabb.x1/res)), c2 = Math.min(cols, Math.ceil(f.aabb.x2/res));
    const r1 = Math.max(0, Math.floor(f.aabb.y1/res)), r2 = Math.min(rows, Math.ceil(f.aabb.y2/res));
    for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++){
      const i = r*cols + c;
      if(grid[i] !== 2 && f.test((c+0.5)*res, (r+0.5)*res)) grid[i] = val === undefined ? 1 : val;
    }
  }
}
function simSurfaceUnder(def){
  if(!isBenchtopDef(def)) return null;
  const z = state.zones[def.id]; if(!z || z.included === false) return null;
  const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
  // a surface on the same floor plan as the item (zones of different plans share no coordinates)
  const fp = (typeof window !== "undefined" && window.Plans && Plans.multi()) ? Plans.planOfZone(z) : null;
  for(const s of (fp ? allZoneDefsAll() : allZoneDefs())){
    if(!isSurfaceDef(s) || s.id === def.id) continue;
    const q = state.zones[s.id]; if(!q || q.included === false) continue;
    if(fp && Plans.planOfZone(q) !== fp) continue;
    const a = -(q.rotation || 0) * Math.PI / 180, dx = cx - (q.x + q.w / 2), dy = cy - (q.y + q.h / 2);
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    if(Math.abs(lx) <= q.w / 2 && Math.abs(ly) <= q.h / 2) return s;
  }
  return null;
}
// Defs the optimizers shouldn't move: benchtop items on a surface and the surfaces carrying them.
function simSurfaceLocked(){
  const out = new Set();
  for(const d of allZoneDefs()){ const s = simSurfaceUnder(d); if(s){ out.add(d.id); out.add(s.id); } }
  return out;
}

function simCarveEngineDoors(grid, cols, rows, res, stageW, stageH){
  for(const def of (state.structuralElements || [])){
    if(def.subtype !== "door" || def.blocksMovement !== false || !Number.isFinite(def.clearWidthFt)) continue;
    const z = state.zones[def.id]; if(!z || z.included === false) continue;
    const { test, aabb } = simBlockerFootprint(def, z, stageW, stageH, false, 0);
    const c1 = Math.max(0, Math.floor(aabb.x1/res)), c2 = Math.min(cols, Math.ceil(aabb.x2/res));
    const r1 = Math.max(0, Math.floor(aabb.y1/res)), r2 = Math.min(rows, Math.ceil(aabb.y2/res));
    for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++){
      const i = r*cols + c;
      if(grid[i] === 1 && test((c+0.5)*res, (r+0.5)*res)) grid[i] = 0;
    }
  }
}

// Exact Euclidean distance transform (Felzenszwalb & Huttenlocher): for every
// cell, the distance (in cells) to the nearest cell with obstacle[i] = 1.
function simDistanceTransform(obstacle, cols, rows){
  const INF = 1e20, n = cols * rows, f = new Float64Array(n);
  for(let i = 0; i < n; i++) f[i] = obstacle[i] ? 0 : INF;
  const m = Math.max(cols, rows), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1), g = new Float64Array(m);
  const pass1 = (len) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for(let q = 1; q < len; q++){
      let sx = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while(sx <= z[k]){ k--; sx = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = sx; z[k + 1] = INF;
    }
    k = 0;
    for(let q = 0; q < len; q++){ while(z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + g[v[k]]; }
  };
  for(let c = 0; c < cols; c++){ for(let r = 0; r < rows; r++) g[r] = f[r * cols + c]; pass1(rows); for(let r = 0; r < rows; r++) f[r * cols + c] = d[r]; }
  for(let r = 0; r < rows; r++){ for(let c = 0; c < cols; c++) g[c] = f[r * cols + c]; pass1(cols); for(let c = 0; c < cols; c++) f[r * cols + c] = d[c]; }
  const out = new Float32Array(n); for(let i = 0; i < n; i++) out[i] = Math.sqrt(f[i]);
  return out;
}

// Smallest resolution ≥ res whose grid over wFt × hFt fits in maxCells.
function simCapRes(res, wFt, hFt, maxCells){
  if(!(res > 0) || !(wFt > 0) || !(hFt > 0) || !(maxCells > 0)) return res;
  let r = Math.max(res, Math.sqrt(wFt * hFt / maxCells));
  while(Math.ceil(wFt / r) * Math.ceil(hFt / r) > maxCells) r *= 1.05;
  return r;
}

// Run fn with the ADA / egress / noise grid resolutions temporarily capped
// to `budget` (default SIM_CELL_BUDGET); the user's settings are restored
// afterwards. Nested calls are safe (inner restores the outer's values).
function simWithCappedRes(wFt, hFt, budget, fn){
  const b = budget || SIM_CELL_BUDGET;
  const hasA = typeof ADA_GRID_RES_FT !== "undefined";
  const hasE = typeof EGRESS_GRID_RES_FT !== "undefined";
  const hasN = typeof NOISE_GRID_RES_FT !== "undefined";
  const sa = hasA ? ADA_GRID_RES_FT : 0, se = hasE ? EGRESS_GRID_RES_FT : 0, sn = hasN ? NOISE_GRID_RES_FT : 0;
  if(hasA) ADA_GRID_RES_FT    = simCapRes(sa, wFt, hFt, b.ada);
  if(hasE) EGRESS_GRID_RES_FT = simCapRes(se, wFt, hFt, b.egress);
  if(hasN) NOISE_GRID_RES_FT  = simCapRes(sn, wFt, hFt, b.noise);
  try { return fn(); }
  finally {
    if(hasA) ADA_GRID_RES_FT = sa;
    if(hasE) EGRESS_GRID_RES_FT = se;
    if(hasN) NOISE_GRID_RES_FT = sn;
  }
}

// Packed RGBA (one Uint32 per pixel) in the platform's byte order, so a grid
// can be written straight into an ImageData buffer. a is 0..1.
const _SIM_LE = new Uint8Array(new Uint32Array([0x0a0b0c0d]).buffer)[0] === 0x0d;
function simRGBA(r, g, b, a){
  const A = Math.round(Math.max(0, Math.min(1, a)) * 255);
  return _SIM_LE ? (((A << 24) | (b << 16) | (g << 8) | r) >>> 0)
                 : (((r << 24) | (g << 16) | (b << 8) | A) >>> 0);
}
// h in degrees, s / l / a in 0..1.
function simHSLA(h, s, l, a){
  h = (((h % 360) + 360) % 360) / 360;
  let r, g, b;
  if(s === 0){ r = g = b = l; }
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const hue = t => { if(t < 0) t += 1; if(t > 1) t -= 1;
      if(t < 1/6) return p + (q - p) * 6 * t; if(t < 1/2) return q;
      if(t < 2/3) return p + (q - p) * (2/3 - t) * 6; return p; };
    r = hue(h + 1/3); g = hue(h); b = hue(h - 1/3);
  }
  return simRGBA(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), a);
}
// Write a cols × rows grid of packed colors into a (reusable) canvas.
function simCellsToCanvas(cols, rows, buf, target){
  const c = target || document.createElement("canvas");
  if(c.width !== cols)  c.width  = cols;
  if(c.height !== rows) c.height = rows;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(cols, rows);
  new Uint32Array(img.data.buffer).set(buf);
  ctx.putImageData(img, 0, 0);
  return c;
}
// Paint a whole sim grid in ONE drawImage (no smoothing) instead of one
// fillRect + color-string parse per cell.
//   geo (optional) = { rx, ry, wU, hU }: cell size and stage size in stage
//   units. With it the grid is drawn at its TRUE extent (cols × rx may
//   overhang the stage by part of a cell) instead of being stretched to fit.
// The last grid painted for each sim canvas is kept in _simLastGrid so the
// Layout Engine can show exactly the same heatmap (one simulation, two views).
let _simOffCanvas = null;
const _simLastGrid = {};
function simBlitCells(ctx, cols, rows, buf, geo){
  _simOffCanvas = simCellsToCanvas(cols, rows, buf, _simOffCanvas);
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const dw = geo ? cols * geo.rx / geo.wU * W : W;
  const dh = geo ? rows * geo.ry / geo.hU * H : H;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(_simOffCanvas, 0, 0, dw, dh);
  ctx.restore();
  if(ctx.canvas && ctx.canvas.id){
    _simLastGrid[ctx.canvas.id] = { cols, rows, buf,
      rx: geo ? geo.rx : 0, ry: geo ? geo.ry : 0,
      wU: geo ? geo.wU : 0, hU: geo ? geo.hU : 0, stretched: !geo };
  }
}
// Per-cell "inside the analysis rooms" mask, computed ONCE per run (the old
// per-cell pointInAnalysisScope rebuilt the element list + room outlines for
// every cell). Returns null when no room scope is active.
// geo {rx, ry, wU, hU} = the grid's true cell size / stage size in units. The
// ADA/egress/noise grids round their cell count UP, so they reach past the
// stage edge; without geo the cells are assumed to tile the stage exactly
// (fire/fumes). A cell whose centre lies exactly on a room edge is inside,
// on every side, so an aligned grid never leaves a strip unpainted along the
// bottom/right walls while bleeding past the top/left ones.
function simScopeMask(cols, rows, geo){
  const rooms = (typeof getAnalysisRooms === "function") ? getAnalysisRooms() : [];
  if(!rooms.length) return null;
  const polys = rooms.map(roomPolygonPct).filter(p => p && p.length >= 3);
  if(!polys.length) return null;
  const cw = (geo && geo.wU > 0) ? geo.rx / geo.wU * 100 : 100 / cols;
  const ch = (geo && geo.hU > 0) ? geo.ry / geo.hU * 100 : 100 / rows;
  const EPS = 1e-6 * Math.max(cw, ch);
  const mask = new Uint8Array(cols * rows);
  for(let r = 0; r < rows; r++){
    const y = (r + 0.5) * ch;
    for(let c = 0; c < cols; c++){
      const x = (c + 0.5) * cw;
      for(const p of polys){ if(_pointInPolyPct(x, y, p) || _onPolyEdgePct(x, y, p, EPS)){ mask[r * cols + c] = 1; break; } }
    }
  }
  return mask;
}
function _onPolyEdgePct(x, y, pts, eps){
  for(let i = 0, j = pts.length - 1; i < pts.length; j = i++){
    const ax = pts[j].x, ay = pts[j].y, bx = pts[i].x, by = pts[i].y, dx = bx - ax, dy = by - ay;
    const L2 = dx*dx + dy*dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax)*dx + (y - ay)*dy) / L2)) : 0;
    const ex = ax + t*dx - x, ey = ay + t*dy - y;
    if(ex*ex + ey*ey <= eps*eps) return true;
  }
  return false;
}

/* "Active use" expands assembly/work zone footprints to simulate
   chairs, carts, bins, and project material spillover. Returns an
   inflated rect for proximity / overlap checks. */
function effectiveRect(id, z, activeUse){
  const r = rect(z);
  if(!z || !activeUse) return r;
  const expanding = ["asm1","asm2","craftland","electronics","bike","print3d"];
  if(expanding.includes(id)){
    const pad = 2.2;
    return { x1:r.x1-pad, y1:r.y1-pad, x2:r.x2+pad, y2:r.y2+pad,
             cx:r.cx, cy:r.cy, w:r.w+pad*2, h:r.h+pad*2 };
  }
  return r;
}

/* ------------------------------------------------------------------
   6. PRESET LOADING
   ------------------------------------------------------------------ */
function allZoneDefsAll(){
  // Every element def in the project, on any floor plan. Order matters:
  // built-ins first so their evaluation rules see them in the expected positions.
  return ZONE_DEFS
    .concat(state.customElements)
    .concat(state.structuralElements)
    .concat(state.amenityElements);
}
function allZoneDefs(){
  // The elements of the floor plan being shown. Sims, scoring, rendering and
  // the plan editor work on one floor plan at a time: an item placed on another
  // floor plan (zone.plan) is left out; items not on any plan stay (they can be
  // placed here). See js/plans.js.
  const all = allZoneDefsAll();
  return (window.Plans && Plans.multi()) ? all.filter(Plans.onActive) : all;
}

function loadPreset(name){
  // Snapshot the OUTGOING preset's edited positions back into PRESETS so
  // that switching tabs and coming back preserves what the user did.
  // Only runs when there's a meaningful state.zones to capture (i.e. on
  // every switch after the first preset load).
  if(state.preset && PRESETS[state.preset] && Object.keys(state.zones || {}).length){
    _snapshotPresetZones(state.preset);
  }

  state.preset = name;
  const preset = PRESETS[name];
  state.zones = {};
  for(const def of allZoneDefsAll()){
    const p0 = preset && preset.zones && preset.zones[def.id];
    const p = p0 || {x:50,y:50};
    // On the plan in this alternative? Elements made since the equipment list
    // (def.alts) start off the plan where they have no position yet; older ones
    // keep the old default (on the plan).
    let included = p0 ? p0.included !== false : !Array.isArray(def.alts);
    if(Array.isArray(def.alts) && !def.alts.includes(name)) included = false;
    state.zones[def.id] = {
      x: p.x, y: p.y,
      w: p.w !== undefined ? p.w : def.w,
      h: p.h !== undefined ? p.h : def.h,
      rotation: p.rotation || 0,
      included,                 // per-element evaluation/render toggle (false = not on the plan)
      activeUse: false,         // per-element active-use toggle
      locked: !!def.fixed,      // runtime lock; toggled from transform panel
    };
    if(p0 && p0.plan) state.zones[def.id].plan = p0.plan;   // the floor plan it stands on
  }
  // Engine-sourced structure isn't stored in presets — rebuild its zones.
  if(window.PlanSync) PlanSync.sync({ render:false });
  if(typeof rebuildTabs === "function" && typeof document !== "undefined" && document.getElementById("tabs")) rebuildTabs();   // the shown tab carries the ▾ menu
}
