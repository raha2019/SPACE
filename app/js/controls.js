"use strict";
/* ------------------------------------------------------------------
   12. CONTROLS WIRING
   ------------------------------------------------------------------ */
function wireControls(){
  // Tabs
  document.getElementById("tabs").addEventListener("click",(e)=>{
    const m = e.target.closest("[data-altmenu]");
    if(m){ e.stopPropagation(); openConfigMenu(m.dataset.altmenu, m); return; }
    const b = e.target.closest("button[data-preset]");
    if(!b) return;
    if(b.dataset.preset === state.preset) return;
    document.querySelectorAll("#tabs button").forEach(x=>x.classList.remove("active"));
    b.classList.add("active");
    loadPreset(b.dataset.preset);
    evaluate();
    render();
  });

  // Traffic Mode lives in the Analysis modal now — its <select> is
  // wired inside openAnalysisModal() since it's created lazily.

  // Switch helper
  function bindSwitch(id, key, after){
    const el = document.getElementById(id);
    if(!el) return;   // toggle may have been removed from the UI
    if(state[key]) el.classList.add("on");
    el.addEventListener("click",()=>{
      state[key] = !state[key];
      el.classList.toggle("on", state[key]);
      if(after) after();
      evaluate(); render();
    });
  }
  bindSwitch("activeUse","activeUse");
  bindSwitch("showSidebar","showSidebar", applySidebarVisibility);
  bindSwitch("showLabels","showLabels", applyLabelsVisibility);
  bindSwitch("showToolsOnly","showToolsOnly", applyToolsOnly);
  bindSwitch("showGrid","showGrid");

  // (The old "Reset layout" item reloaded the alternative from its own saved
  //  copy, which autosave keeps current, so it changed nothing; it was removed.)

  // Optimize — one top-bar button with two modes (its menu is wired by
  // shell.js): "Quick arrange" = optimizeLayout() (optimize.js, weighted
  // score, one proposal); "Explore trade-offs" = #simMosaBtn, wired to
  // _runMosa() by sim_ui.js (Pareto front in the Results card).
  const _optQuick = document.getElementById("optQuickBtn");
  if(_optQuick) _optQuick.addEventListener("click", ()=>{
    if(typeof optimizeLayout === "function") optimizeLayout();
  });

  // Export
  document.getElementById("exportBtn").addEventListener("click", exportProject);
  for(const id of ["reportBtn", "scReport"]){ const b = document.getElementById(id); if(b) b.addEventListener("click", () => window.Report && Report.openExport()); }

  // Analysis is now an always-visible sidebar widget instead of a toolbar
  // button + modal. It is wired by wireAnalysisPanel() at init.

  // Disclaimer: shown on the first visit until "I understand" (remembered per
// browser, re-shown when DISCLAIMER_VERSION changes); any [data-disclaimer]
// button and ··· → About & disclaimer reopen it.
const DISCLAIMER_KEY = "space.disclaimerAck", DISCLAIMER_VERSION = "1";
function openDisclaimer(){ const bd = document.getElementById("disclaimerBackdrop"); if(!bd) return; bd.classList.add("open"); const b = document.getElementById("discAck"); if(b) b.focus(); }
function closeDisclaimer(ack){ const bd = document.getElementById("disclaimerBackdrop"); if(bd) bd.classList.remove("open");
  if(ack){ try{ localStorage.setItem(DISCLAIMER_KEY, DISCLAIMER_VERSION); }catch(e){} } }
function wireDisclaimer(){
  const q = id => document.getElementById(id);
  if(q("aboutBtn")) q("aboutBtn").addEventListener("click", openDisclaimer);
  if(q("discAck")) q("discAck").addEventListener("click", () => closeDisclaimer(true));
  if(q("discClose")) q("discClose").addEventListener("click", () => closeDisclaimer(false));
  document.addEventListener("click", e => { if(e.target.closest && e.target.closest("[data-disclaimer]")){ e.preventDefault(); openDisclaimer(); } });
  document.addEventListener("keydown", e => { const bd = q("disclaimerBackdrop"); if(e.key === "Escape" && bd && bd.classList.contains("open")) closeDisclaimer(false); });
  let seen = null; try{ seen = localStorage.getItem(DISCLAIMER_KEY); }catch(e){}
  if(seen !== DISCLAIMER_VERSION) openDisclaimer();
}

// Editable header metadata (Project / Lab / Build).
  wireProjectHeader();

  wireDisclaimer();

  // Sidebar sort selector.
  const sortSel = document.getElementById("elementsSort");
  if(sortSel){
    sortSel.value = state.elementsSort || "risk";
    sortSel.addEventListener("change", (e)=>{
      state.elementsSort = e.target.value;
      renderElementsList();
      if(typeof saveAppState === "function") saveAppState();
    });
  }

  // Tools list scope: this floor plan, the whole project or one room.
  const scopeSel = document.getElementById("elScope");
  if(scopeSel) scopeSel.addEventListener("change", e => {
    state.elScope = e.target.value;
    renderElementsList();
    if(typeof saveAppState === "function") saveAppState();
  });

  // Elements panel: Tools / Plan tabs and the filter box.
  document.querySelectorAll("#elementsCard [data-eltab]").forEach(tab => {
    tab.addEventListener("click", () => {
      state.elTab = tab.dataset.eltab;
      renderElementsList();
      if(typeof saveAppState === "function") saveAppState();
    });
  });
  const elFilter = document.getElementById("elFilter");
  if(elFilter) elFilter.addEventListener("input", () => renderElementsList());
  const elEditPlan = document.getElementById("elEditPlanLink");
  if(elEditPlan) elEditPlan.addEventListener("click", () => { if(typeof openLayoutEngine === "function") openLayoutEngine(); });

  document.getElementById("tabs").addEventListener("dblclick",(e)=>{
    const b = e.target.closest("button[data-preset]"); if(b) renameConfiguration(b.dataset.preset);
  });
  // Add / rename / delete configurations
  const addAlt = document.getElementById("addAltBtn");
  if(addAlt) addAlt.addEventListener("click", () => openNewConfiguration());
  const rmAlt = document.getElementById("removeAltBtn");
  if(rmAlt) rmAlt.addEventListener("click", () => deleteConfiguration(state.preset));
  wireNewConfiguration();
}

/* ------------------------------------------------------------------
   ALTERNATIVES — preset tabs are user-extendable. "current" is the
   immutable baseline and cannot be removed.
   ------------------------------------------------------------------ */
// CONFIGURATIONS (layout alternatives, PRESETS): a project starts with one,
// "Current configuration". + adds another — a copy of the one shown, or the
// floor plan only (same equipment list, nothing placed). Each tab can be renamed
// (double-click, or its ▾ menu) and deleted, except the first, which is the baseline.
const _cfgName = k => (PRESETS[k] && PRESETS[k].name) || (k === "current" ? "Current configuration" : k);
function rebuildTabs(){
  const tabsEl = document.getElementById("tabs");
  if(!tabsEl) return;
  const esc = s => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
  tabsEl.innerHTML = Object.keys(PRESETS).map(key => {
    const on = key === state.preset;
    return `<span class="cfg-tab${on ? " active" : ""}"><button data-preset="${esc(key)}" class="${on ? "active" : ""}" title="${esc(_cfgName(key))}${on ? " · double-click to rename" : ""}">${esc(_cfgName(key))}</button>` +
      (on ? `<button class="cfg-menu-btn" data-altmenu="${esc(key)}" aria-haspopup="menu" aria-label="Options for ${esc(_cfgName(key))}" title="Rename, duplicate or delete this configuration">▾</button>` : "") + `</span>`;
  }).join("");
  const rm = document.getElementById("removeAltBtn");
  if(rm){ rm.disabled = state.preset === "current" || Object.keys(PRESETS).length < 2; rm.textContent = "Delete this configuration"; }
}
function _cfgKey(name){
  const slug = "alt_" + (String(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "config");
  let key = slug, n = 2; while(PRESETS[key]){ key = slug + "_" + n; n++; } return key;
}
// mode: "copy" (the one shown, as it is) or "plan" (the floor plan and equipment list, nothing placed)
function addConfiguration(name, mode){
  name = String(name || "").trim(); if(!name) return null;
  const key = _cfgKey(name), from = state.preset;
  const zones = {};
  for(const [id, z] of Object.entries(state.zones)){
    const d = (typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).find(x => x.id === id);
    if(d && /^eng_/.test(id)) continue;                         // walls / doors come from the floor plan
    zones[id] = { x: z.x, y: z.y, w: z.w, h: z.h, rotation: z.rotation || 0 };
    const struct = d && d.elementClass === "structural";
    if(z.included === false || (mode === "plan" && !struct)) zones[id].included = false;
    if(z.plan) zones[id].plan = z.plan;
  }
  // the same equipment list (in "floor plan only" it waits in To place)
  for(const d of allZoneDefsAll()) if(Array.isArray(d.alts) && d.alts.includes(from) && !d.alts.includes(key)) d.alts.push(key);
  PRESETS[key] = { name, zones };
  loadPreset(key);
  rebuildTabs();
  evaluate(); render();
  if(typeof saveAppState === "function") saveAppState();
  if(window.ProjectViews && ProjectViews.refresh) ProjectViews.refresh();
  return key;
}
function addAlternative(){ openNewConfiguration(); }          // older callers
function renameConfiguration(key){
  if(!PRESETS[key]) return;
  const v = prompt("Rename this configuration:", _cfgName(key));
  if(v == null) return;
  const name = v.trim(); if(!name || name === _cfgName(key)) return;
  PRESETS[key].name = name;
  rebuildTabs();
  if(typeof saveAppState === "function") saveAppState();
  if(window.ProjectViews && ProjectViews.refresh) ProjectViews.refresh();
}
function deleteConfiguration(key){
  if(!PRESETS[key]) return;
  if(key === "current"){ alert(`"${_cfgName(key)}" is the first configuration, the one the others start from, so it can't be deleted. You can rename it.`); return; }
  if(Object.keys(PRESETS).length < 2) return;
  if(!confirm(`Delete the configuration "${_cfgName(key)}"?\n\nIts layout is removed. Equipment added only to it is removed too; the other configurations aren't changed.`)) return;
  // equipment listed only on this configuration goes with it
  const gone = [];
  for(const d of allZoneDefsAll()){
    if(!Array.isArray(d.alts) || !d.alts.includes(key)) continue;
    d.alts = d.alts.filter(k => k !== key);
    if(!d.alts.length) gone.push(d.id);
  }
  if(gone.length){ const drop = arr => arr.filter(d => !gone.includes(d.id));
    state.customElements = drop(state.customElements); state.amenityElements = drop(state.amenityElements);
    for(const id of gone){ delete state.zones[id]; for(const k in PRESETS) if(PRESETS[k].zones) delete PRESETS[k].zones[id]; } }
  const wasShown = state.preset === key;
  delete PRESETS[key];
  if(wasShown){ state.preset = null; loadPreset("current"); }
  rebuildTabs();
  evaluate(); render();
  if(typeof saveAppState === "function") saveAppState();
  if(window.ProjectViews && ProjectViews.refresh) ProjectViews.refresh();
}
function removeCurrentAlternative(){ deleteConfiguration(state.preset); }   // older callers
// the ▾ menu on the shown tab
function openConfigMenu(key, anchor){
  let m = document.getElementById("cfgMenu");
  if(!m){ m = document.createElement("div"); m.id = "cfgMenu"; m.className = "pop-menu cfg-menu"; m.setAttribute("role", "menu"); document.body.appendChild(m);
    document.addEventListener("click", ev => { if(!m.hidden && !m.contains(ev.target)) m.hidden = true; });
    document.addEventListener("keydown", ev => { if(ev.key === "Escape") m.hidden = true; }); }
  const first = key === "current", n = Object.keys(PRESETS).length;
  m.innerHTML = `<button role="menuitem" class="pm-item" data-cfg="rename">Rename…</button>` +
    `<button role="menuitem" class="pm-item" data-cfg="dup">Duplicate</button>` +
    `<button role="menuitem" class="pm-item danger" data-cfg="del" ${first || n < 2 ? "disabled" : ""} title="${first ? "The first configuration can't be deleted; rename it instead" : ""}">Delete…</button>`;
  m.onclick = ev => { const b = ev.target.closest("[data-cfg]"); if(!b || b.disabled) return; m.hidden = true;
    if(b.dataset.cfg === "rename") renameConfiguration(key);
    else if(b.dataset.cfg === "dup") addConfiguration(_cfgName(key) + " copy", "copy");
    else if(b.dataset.cfg === "del") deleteConfiguration(key); };
  const r = anchor.getBoundingClientRect();
  m.style.position = "fixed"; m.style.left = Math.round(r.left) + "px"; m.style.top = Math.round(r.bottom + 4) + "px"; m.style.zIndex = 1200;
  m.hidden = false;
}
// + : a dialog with the name and where it starts from
function openNewConfiguration(){
  const bd = document.getElementById("newCfgBackdrop"); if(!bd){ const v = prompt("Name the new configuration:"); if(v) addConfiguration(v, "copy"); return; }
  document.getElementById("newCfgName").value = "Configuration " + (Object.keys(PRESETS).length + 1);
  document.getElementById("newCfgFromName").textContent = _cfgName(state.preset);
  document.querySelector('input[name="newCfgMode"][value="copy"]').checked = true;
  bd.classList.add("open");
  setTimeout(() => { const i = document.getElementById("newCfgName"); i.focus(); i.select(); }, 0);
}
function wireNewConfiguration(){
  const bd = document.getElementById("newCfgBackdrop"); if(!bd || bd._wired) return; bd._wired = true;
  const close = () => bd.classList.remove("open");
  const go = () => { const name = document.getElementById("newCfgName").value.trim();
    if(!name){ document.getElementById("newCfgName").focus(); return; }
    const mode = (document.querySelector('input[name="newCfgMode"]:checked') || {}).value || "copy";
    close(); addConfiguration(name, mode); };
  document.getElementById("newCfgCreate").addEventListener("click", go);
  document.getElementById("newCfgCancel").addEventListener("click", close);
  document.getElementById("newCfgClose").addEventListener("click", close);
  document.getElementById("newCfgName").addEventListener("keydown", e => { if(e.key === "Enter") go(); if(e.key === "Escape") close(); });
  bd.addEventListener("click", e => { if(e.target === bd) close(); });
}

/* ------------------------------------------------------------------
   EDITABLE HEADER METADATA (Project / Lab / Build).
   Each value lives on state.projectInfo, persists via autosave, and is
   round-tripped through Export / Import Project.
   ------------------------------------------------------------------ */
function wireProjectHeader(){
  const fields = [
    { id: "piProject", key: "project" },
    { id: "piLab",     key: "lab" },
    { id: "piBuild",   key: "build" },
  ];
  if(!state.projectInfo) state.projectInfo = { project:"", lab:"", build:"" };
  for(const f of fields){
    const el = document.getElementById(f.id);
    if(!el) continue;
    el.textContent = state.projectInfo[f.key] || "";
    el.addEventListener("input", ()=>{
      state.projectInfo[f.key] = el.textContent.trim();
      if(typeof saveAppState === "function") saveAppState();
    });
    el.addEventListener("keydown", (e)=>{
      // Enter commits without inserting a newline.
      if(e.key === "Enter"){ e.preventDefault(); el.blur(); }
    });
  }
}

function applyProjectHeader(){
  // Re-paint the DOM from state.projectInfo (used after restore / import).
  if(!state.projectInfo) return;
  const map = { piProject:"project", piLab:"lab", piBuild:"build" };
  for(const id of Object.keys(map)){
    const el = document.getElementById(id);
    if(el) el.textContent = state.projectInfo[map[id]] || "";
  }
}

/* ------------------------------------------------------------------
   ANALYSIS — always-visible sidebar widget (#analysisCard in index.html).
   Replaces the old toolbar button + modal. Wires the run buttons, the
   Live-mode toggle, traffic mode, and the resolution controls. Reuses the
   existing sim helpers (runSingleSim / runAllSims / clearSimOverlays /
   setSimResolution). Note: _simSetActive() already toggles .sim-active on
   #simAdaBtn / #simEgressBtn / #simNoiseBtn and enables/disables
   #simClearBtn, so those highlight automatically after a run.
   ------------------------------------------------------------------ */
function wireAnalysisPanel(){
  const card = document.getElementById("analysisCard");
  if(!card || card._analysisWired) return;
  card._analysisWired = true;

  const runSim = (which) => {
    state.analysisLastSim = which;
    if(typeof saveAppState === "function") saveAppState();
    if(which === "all"){ if(typeof runAllSims === "function") runAllSims(); }
    else if(typeof runSingleSim === "function") runSingleSim(which);
    // Run All leaves _simActive null; mark the "All" chip explicitly.
    if(which === "all" && typeof _simMarkChips === "function") _simMarkChips("all");
  };

  const bind = (id, fn) => { const el = document.getElementById(id); if(el) el.addEventListener("click", fn); };
  bind("simAdaBtn",    () => runSim("ada"));
  bind("simEgressBtn", () => runSim("egress"));
  bind("simFireBtn",   () => runSim("fire"));
  bind("simNoiseBtn",  () => runSim("noise"));
  bind("simFumesBtn",  () => runSim("fumes"));
  bind("simZonesBtn",  () => runSim("zones"));
  bind("simAllBtn",    () => runSim("all"));
  bind("simClearBtn",  () => {
    if(typeof clearSimOverlays === "function") clearSimOverlays();
    state.analysisLastSim = null;
    if(typeof saveAppState === "function") saveAppState();
  });

  // Which operator zones count: machines in active use (default) or every machine.
  const wzm = document.getElementById("workZoneMode");
  if(wzm){
    wzm.value = state.workZoneMode === "worst" ? "worst" : "active";
    wzm.addEventListener("change", () => {
      state.workZoneMode = wzm.value === "worst" ? "worst" : "active";
      if(typeof saveAppState === "function") saveAppState();
      evaluate(); render();
      if(typeof _simActive !== "undefined" && _simActive && _simActive !== "traffic" && typeof runSingleSim === "function") runSingleSim(_simActive);
    });
  }

  // Live-mode toggle (reuses the .switch component).
  const live = document.getElementById("analysisLiveSwitch");
  if(live){
    live.classList.toggle("on", !!state.analysisLive);
    live.addEventListener("click", () => {
      state.analysisLive = !state.analysisLive;
      live.classList.toggle("on", state.analysisLive);
      _updateSettingsSummary();
      if(typeof saveAppState === "function") saveAppState();
    });
  }

  // "Expected traffic" lists the imported traffic datasets — wired by wireTraffic().

  // Resolution radios — picking one clears any numeric slider override.
  card.querySelectorAll('input[name="simRes"]').forEach(r => {
    r.checked = (r.value === (state.simResolution || "medium"));
    r.addEventListener("change", () => {
      if(!r.checked) return;
      state.simResolution = r.value;
      state.simResolutionFactor = null;
      if(typeof setSimResolution === "function") setSimResolution(r.value);
      const slider = document.getElementById("simResSlider");
      if(slider) slider.value = (r.value === "coarse" ? 2 : r.value === "fine" ? 0.5 : 1);
      _updateSimResReadout(card);
      if(typeof saveAppState === "function") saveAppState();
    });
  });

  // Numeric slider — takes precedence over the radios when used.
  const slider = document.getElementById("simResSlider");
  if(slider){
    const f0 = Number.isFinite(state.simResolutionFactor) && state.simResolutionFactor > 0
      ? state.simResolutionFactor
      : (state.simResolution === "coarse" ? 2 : state.simResolution === "fine" ? 0.5 : 1);
    slider.value = f0;
    slider.addEventListener("input", () => {
      const f = parseFloat(slider.value);
      if(!Number.isFinite(f) || f <= 0) return;
      state.simResolutionFactor = f;
      state.simResolution = f >= 1.5 ? "coarse" : f <= 0.75 ? "fine" : "medium";
      if(typeof setSimResolution === "function") setSimResolution(f);
      card.querySelectorAll('input[name="simRes"]').forEach(r => { r.checked = (r.value === state.simResolution); });
      _updateSimResReadout(card);
      _updateSettingsSummary();
      if(typeof saveAppState === "function") saveAppState();
    });
  }

  _updateSimResReadout(card);
  _updateSettingsSummary();
}

/* One-line summary under "Simulation settings" so the folded panel still
   says what the heatmaps are using. */
function _updateSettingsSummary(){
  const el = document.getElementById("settingsSummary");
  if(!el) return;
  const f = Number.isFinite(state.simResolutionFactor) && state.simResolutionFactor > 0
    ? state.simResolutionFactor
    : (state.simResolution === "coarse" ? 2 : state.simResolution === "fine" ? 0.5 : 1);
  const res = f >= 1.5 ? "Coarse" : f <= 0.75 ? "Fine" : "Medium";
  const sel = Array.isArray(state.analysisRooms) ? state.analysisRooms.length : 0;
  const rooms = sel ? `${sel} room${sel > 1 ? "s" : ""}` : "all rooms";
  el.textContent = `${res} resolution · ${rooms} · live ${state.analysisLive ? "on" : "off"}`;
}

/* Translate the current resolution factor into a human-friendly readout
   for the Analysis modal slider. Pulls the ADA grid res as a proxy
   since all three sims scale together. */
function _updateSimResReadout(bd){
  const out = bd.querySelector("#simResReadout");
  if(!out) return;
  const f = Number.isFinite(state.simResolutionFactor) && state.simResolutionFactor > 0
    ? state.simResolutionFactor
    : (state.simResolution === "coarse" ? 2 : state.simResolution === "fine" ? 0.5 : 1);
  // ADA's base resolution is 0.5 ft per cell.
  const cellFt = (0.5 * f).toFixed(2);
  out.textContent = `${f.toFixed(2)}× · ~${cellFt} ft/cell`;
}

function exportJSON(){ exportProject(); } // legacy alias

// The Layout Engine plan for a project file: the feet model, plus the stage
// frame when there is no floor-plan image (the stage is then sized by the plan).
function _exportPlan(){
  const m = state.engineModel;
  if(!m || !window.PlanSync || !PlanSync.hasStructure(m)) return undefined;
  const fr = PlanSync.frame();
  return {
    engineModel: { nodes:m.nodes, walls:m.walls, openings:m.openings, rooms:m.rooms, gridFt:m.gridFt, unit:m.unit, uid:m.uid, layoutLocked:m.layoutLocked || undefined },
    frame: (fr && fr.mode === "fit") ? { ox:fr.ox, oy:fr.oy, wFt:fr.wFt, hFt:fr.hFt } : null,
  };
}
// Inverse of _exportPlan, run by applyProject before positions are loaded so
// the stage has the plan's frame and the structure is synced.
function _importPlan(plan){
  if(!plan || !plan.engineModel || typeof plan.engineModel !== "object") return false;
  state.engineModel = JSON.parse(JSON.stringify(plan.engineModel));
  delete state.engineModel.elements;
  const f = plan.frame;
  if(f && f.wFt > 0 && f.hFt > 0){
    const PPF = 24;
    state.scale = { pxPerUnit:PPF, unit:"ft", stageWidthPx:f.wFt*PPF, stageHeightPx:f.hFt*PPF };
    state.units = "ft";
    state.planFrame = { ox:+f.ox || 0, oy:+f.oy || 0 };
    if(window.PlanSync) PlanSync.applyStageAspect();
  }
  if(window.Engine && typeof Engine.reload === "function") Engine.reload();
  if(window.PlanSync) PlanSync.sync({ render:false });
  return true;
}

function exportProject(){
  // One file: exports_<stamp>__project.json — elements, positions per
  // alternative, the equipment list, and every floor plan (image, scale,
  // walls / rooms). Put-away floor-plan images are read back from IndexedDB first.
  if(window.Plans && typeof Plans.collect === "function"){
    if(state.preset && PRESETS[state.preset] && typeof _snapshotPresetZones === "function") _snapshotPresetZones(state.preset);
    return Plans.collect().then(plans => _exportProjectNow(plans))
      .catch(e => { console.warn("[export] floor plans not collected:", e); _exportProjectNow(null); });
  }
  _exportProjectNow(null);
}
function _exportProjectNow(plans){
  const stamp = new Date().toISOString().slice(0,19).replace(/[:T]/g,"-");
  const _defsAll = (typeof allZoneDefsAll === "function") ? allZoneDefsAll() : allZoneDefs();

  // Rooms / walls / doors drawn in the Layout Engine are exported as the plan
  // itself (project.plan); their derived structural pieces are rebuilt on import.
  const _isEng = d => !!(window.PlanSync && PlanSync.isEngineDef(d));
  const _engIds = new Set(_defsAll.filter(_isEng).map(d => d.id));
  const _allDefs = _defsAll.filter(d => !_isEng(d));
  const elementDefs = _allDefs.map(d=>{
    // Round-trip everything the builder + import paths know about. Keys
    // not relevant to a given element-kind are simply omitted.
    const base = { id:d.id, label:d.label, risk:d.risk };
    if(d.description)    base.description = d.description;
    if(d.short && d.short !== d.label) base.short = d.short; // legacy carry
    if(d.cat)            base.cat = d.cat;
    if(d.beginner)       base.beginner = true;
    if(d.fixed)          base.fixed = true;
    if(Number.isFinite(d.w)) base.w = d.w;
    if(Number.isFinite(d.h)) base.h = d.h;
    // Absolute footprint so the element keeps its real-world size when
    // the floor-plan scale changes downstream.
    if(Number.isFinite(d.wReal)) base.wReal = d.wReal;
    if(Number.isFinite(d.hReal)) base.hReal = d.hReal;
    if(d.realUnit)       base.realUnit = d.realUnit;
    // Trash-can liner flag (only present on the amenity subtype).
    if(d.hasBag !== undefined) base.hasBag = d.hasBag;
    if(d.elementClass)   base.elementClass = d.elementClass;
    if(d.subtype)        base.subtype = d.subtype;
    if(d.operationRisk)  base.operationRisk = d.operationRisk;
    if(d.shapes)         base.shapes = d.shapes;
    if(d.principalAxis)  base.principalAxis = d.principalAxis;
    // New array shape, with legacy singular fallback. Empty arrays are
    // omitted to keep the JSON tidy.
    const _arrOrLegacy = (arr, legacy) => {
      if(Array.isArray(arr) && arr.length) return arr;
      if(legacy && legacy.type && legacy.type !== "none") return [legacy];
      return null;
    };
    const op = _arrOrLegacy(d.operatorFootprints,    d.operatorFootprint);
    const mt = _arrOrLegacy(d.maintenanceFootprints, d.maintenanceFootprint);
    const kb = _arrOrLegacy(d.kickbackVectors,       d.kickbackVector);
    const ma = _arrOrLegacy(d.materialVectors,       d.materialVector);
    if(op) base.operatorFootprints    = op;
    if(mt) base.maintenanceFootprints = mt;
    if(kb) base.kickbackVectors       = kb;
    if(ma) base.materialVectors       = ma;
    if(Array.isArray(d.activityZones) && d.activityZones.length) base.activityZones = d.activityZones;
    if(d.zoneSpec)       base.zoneSpec = d.zoneSpec;
    if(d.walkable)       base.walkable = true;
    // safety labels (safety_rules.js): fire classes, extinguisher rating, hazard flags, building service
    if(Array.isArray(d.fireClasses)) base.fireClasses = d.fireClasses.slice();
    if(Array.isArray(d.extClasses))  base.extClasses = d.extClasses.slice();
    for(const k of ["hotWork","arcFlash","captures"]) if(typeof d[k] === "boolean") base[k] = d[k];
    if(d.building)       base.building = true;
    if(d.fixed && d.elementClass !== "structural") base.fixed = true;
    if(d.typeId)         base.typeId = d.typeId;
    if(d.water)          base.water = d.water;
    if(Array.isArray(d.docs) && d.docs.length) base.docs = d.docs;
    if(d.approachZone)   base.approachZone = d.approachZone;
    if(d.viewZone)       base.viewZone = d.viewZone;
    if(d.variableAttrs)  base.variableAttrs = d.variableAttrs;
    if(Number.isFinite(d.dba_active))    base.dba_active    = d.dba_active;
    if(Number.isFinite(d.schedule_prob)) base.schedule_prob = d.schedule_prob;
    if(Number.isFinite(d.stcOverride))   base.stcOverride   = d.stcOverride;
    if(d.coverage !== undefined) base.coverage = d.coverage;
    if(d.icon)           base.icon = d.icon;
    if(Array.isArray(d.ppe) && d.ppe.length) base.ppe = d.ppe;
    // structural behaviour (walls / doors / blockers)
    if(typeof d.blocksMovement === "boolean") base.blocksMovement = d.blocksMovement;
    if(Number.isFinite(d.stc))           base.stc = d.stc;
    if(d.material)       base.material = d.material;
    if(Number.isFinite(d.clearWidthFt))  base.clearWidthFt = d.clearWidthFt;
    if(d.color)          base.color = d.color;
    if(d.countWalls !== undefined) base.countWalls = d.countWalls;
    if(d.doorSwing !== undefined)  base.doorSwing = d.doorSwing;
    if(d.unionAreaPct !== undefined) base.unionAreaPct = d.unionAreaPct;
    // library provenance, tables / shelves, and the equipment list
    if(d.library)        base.library = d.library;
    if(d.specs)          base.specs = d.specs;
    if(Array.isArray(d.sources) && d.sources.length) base.sources = d.sources;
    if(d.benchtop)       base.benchtop = true;
    if(d.boeRoom)        base.boeRoom = d.boeRoom;
    if(d.boeOn)          base.boeOn = d.boeOn;
    // workstations, levels and chairs (js/workstations.js, state.js › itemLevel / chairPairing)
    if(d.ws)             base.ws = d.ws;
    if(d.level)          base.level = d.level;
    if(d.chair)          base.chair = d.chair;
    if(d.tag)            base.tag = d.tag;
    if(Array.isArray(d.alts)) base.alts = d.alts.slice();
    return base;
  });

  const zones = Object.fromEntries(_allDefs.map(d=>{
    const z = state.zones[d.id]; if(!z) return [d.id, null];
    const out = {
      x:+z.x.toFixed(3), y:+z.y.toFixed(3),
      w:+z.w.toFixed(3), h:+z.h.toFixed(3),
    };
    if(z.rotation) out.rotation = +z.rotation.toFixed(1);
    if(z.included === false) out.included = false;
    if(z.plan) out.plan = z.plan;
    if(z.activeUse) out.activeUse = true;            // in use (work zones, activity zones)
    if(z.locked && !d.fixed) out.locked = true;      // locked in place
    return [d.id, out];
  }).filter(([,v])=>v));

  // Snapshot the currently-visible preset's edits back into PRESETS so
  // every alternative exports with the freshest positions.
  if(state.preset && PRESETS[state.preset] && typeof _snapshotPresetZones === "function") _snapshotPresetZones(state.preset);
  // Strip down each preset to just label + positions for the export.
  const presetsOut = {};
  for(const [key, p] of Object.entries(PRESETS)){
    presetsOut[key] = {
      name: p.name || key,
      zones: Object.fromEntries(
        Object.entries(p.zones || {}).filter(([id])=>!_engIds.has(id)).map(([id, z])=>{
          const out = { x: +Number(z.x).toFixed(3), y: +Number(z.y).toFixed(3) };
          if(Number.isFinite(z.w)) out.w = +Number(z.w).toFixed(3);
          if(Number.isFinite(z.h)) out.h = +Number(z.h).toFixed(3);
          if(z.rotation) out.rotation = +Number(z.rotation).toFixed(1);
          if(z.included === false) out.included = false;
          if(z.plan) out.plan = z.plan;
          return [id, out];
        })
      ),
    };
  }

  const fp = state.imports && state.imports.floorPlan;
  const project = {
    kind: "project",
    name: state.config && state.config.name ? state.config.name : "Invention Studio Project",
    generatedAt: new Date().toISOString(),
    floorPlan: fp ? { width: fp.width, height: fp.height, filename: fp.filename } : null,
    scale: state.scale ? {
      pixels: state.scale.pxPerUnit,    // px per 1 unit
      realLength: 1,
      unit: state.scale.unit,
      // stage size: needed to rebuild a calibrated stage that has no image
      stageWidthPx: state.scale.stageWidthPx || undefined,
      stageHeightPx: state.scale.stageHeightPx || undefined,
    } : null,
    activePreset: state.preset,
    projectInfo: state.projectInfo ? { ...state.projectInfo } : undefined,
    elementDefs,
    categories: (state.categories && state.categories.length) ? state.categories : undefined,
    metricWeights: state.metricWeights || undefined,
    useWeights: state.useWeights || undefined,
    // Live state.zones for backward-compat (positions of the currently
    // active preset). Tools that only know the old shape still work.
    zones,
    // Multi-alternative payload: positions per preset key. Importers
    // that know about this restore all alternatives at once.
    presets: presetsOut,
    regions: REGIONS && REGIONS.length ? REGIONS : undefined,
    plan: _exportPlan(),
    trafficDatasets: (state.trafficDatasets || []).length ? state.trafficDatasets.map(d => ({ id:d.id, name:d.name, rows:d.rows })) : undefined,
    trafficActiveId: state.trafficActiveId || undefined,
    // the library items this project uses, at the version it was made with
    assetPins: window.AssetLibrary ? AssetLibrary.usedPins() : undefined,
    // workstations (js/workstations.js): the stations and the shared arrangement of each kind
    workstations: Object.keys(state.workstations || {}).length ? state.workstations : undefined,
    wsTypes: Object.keys(state.wsTypes || {}).length ? state.wsTypes : undefined,
    workZoneMode: state.workZoneMode === "worst" ? "worst" : undefined,
    // code-check assumptions (sprinklers, shift, outdoor air, drill, room use) and field readings
    codeChecks: state.codeChecks ? Object.fromEntries(Object.entries(state.codeChecks).filter(([k, v]) => k !== "field" && v != null && !(Array.isArray(v) && !v.length))) : undefined,   // field readings travel with each floor plan
    analysisRooms: Array.isArray(state.analysisRooms) && state.analysisRooms.length ? state.analysisRooms.slice() : undefined,
    boe: state.boe && (state.boe.rooms || []).length ? state.boe : undefined,   // equipment list rooms + links
    // Every floor plan with its image embedded (the top-level floorPlan / scale /
    // plan above describe the one shown, for older readers).
    plans: plans || undefined,
  };
  if(project.boe) project.boe = Object.assign({}, project.boe, { pendingImport:undefined });

  function triggerDownload(href, filename){
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{
      if(href.startsWith("blob:")) URL.revokeObjectURL(href);
      a.remove();
    }, 200);
  }

  // 1) The project JSON.
  const txt = JSON.stringify(project, null, 2);
  const blob = new Blob([txt], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `exports_${stamp}__project.json`);

  // 2) The floor plan image as its own file — only when the project file
  //    couldn't carry it (images now travel inside project.plans).
  if(!plans && fp && fp.dataUrl){
    setTimeout(()=> triggerDownload(fp.dataUrl, `exports_${stamp}__${fp.filename || "floor-plan"}`), 300);
  }
  return project;
}

/* ------------------------------------------------------------------
   12.5  CONFIGURATION IMPORT
   -----------------------------------------------------------------
   Allows the user to load a JSON "configuration file" that defines:
     - A floor plan image (as a base64 data URI, recommended for
       portability, or an http(s) URL).
     - The image's pixel dimensions (used to set the stage aspect
       ratio so coordinates remain accurate).
     - A pixel-to-real-world scale (e.g. "100 pixels = 2 meters"),
       which is displayed in the UI and stored for future use by
       scoring rules that need real distances (e.g. minimum aisle
       widths, ADA clearances, etc).

   Expected JSON schema:
     {
       "name":  "Optional human-readable name",
       "description": "Optional notes",
       "floorPlan": {
         "image":  "data:image/jpeg;base64,..."  | "https://...",
         "width":  1600,                  // pixels (image natural width)
         "height": 994                    // pixels (image natural height)
       },
       "scale": {
         "pixels":    100,                // reference run on the image
         "realLength": 2,                 // what that run equals in reality
         "unit":      "m"                 // "m" | "ft" | "cm" | "in"
       }
     }
   ------------------------------------------------------------------ */

// Defaults derived from the originally embedded Matterport image.
const DEFAULT_CONFIG = {
  name: "Default — Matterport overhead (reference)",
  floorPlan: { width: 1600, height: 994 },  // image is embedded in CSS
  scale: null  // unknown — encourages the user to import a real one
};

state.config = null;          // null until a config is imported
state.defaultStageBg = null;  // cached so we can restore on "Clear"

function validateConfig(cfg){
  const errors = [];
  if(!cfg || typeof cfg !== "object"){
    errors.push("Config must be a JSON object.");
    return errors;
  }
  const hasFloorPlan = !!cfg.floorPlan;
  const hasScale     = !!cfg.scale;
  const hasZones     = cfg.zones && typeof cfg.zones === "object" && Object.keys(cfg.zones).length > 0;

  if(!hasFloorPlan && !hasScale && !hasZones){
    errors.push("Configuration must include at least one of: 'floorPlan', 'scale', 'zones'.");
  }
  if(hasFloorPlan){
    if(typeof cfg.floorPlan.image !== "string" || !cfg.floorPlan.image)
      errors.push("'floorPlan.image' must be a non-empty string (data URI or URL).");
    if(!Number.isFinite(cfg.floorPlan.width)  || cfg.floorPlan.width  <= 0)
      errors.push("'floorPlan.width' must be a positive number (pixels).");
    if(!Number.isFinite(cfg.floorPlan.height) || cfg.floorPlan.height <= 0)
      errors.push("'floorPlan.height' must be a positive number (pixels).");
  }
  if(hasScale){
    if(!Number.isFinite(cfg.scale.pixels)     || cfg.scale.pixels     <= 0)
      errors.push("'scale.pixels' must be a positive number.");
    if(!Number.isFinite(cfg.scale.realLength) || cfg.scale.realLength <= 0)
      errors.push("'scale.realLength' must be a positive number.");
    if(typeof cfg.scale.unit !== "string" || !cfg.scale.unit)
      errors.push("'scale.unit' must be a non-empty string (e.g. 'm', 'ft').");
  }
  return errors;
}

function formatScale(scale){
  if(!scale) return "no scale set";
  if(scale.pxPerUnit){
    return `${scale.pxPerUnit.toFixed(2)} px/${scale.unit}`;
  }
  const px = +scale.pixels;
  const rl = +scale.realLength;
  const u  = scale.unit;
  const pxPerUnit = px / rl;
  return `${px} px = ${rl} ${u}  (${pxPerUnit.toFixed(2)} px/${u})`;
}

function applyConfig(cfg){
  if(state.defaultStageBg === null){
    const stage = document.getElementById("stage");
    state.defaultStageBg = getComputedStyle(stage).backgroundImage;
  }
  const stage = document.getElementById("stage");

  // 1. Floor plan (optional — user may have imported the image separately).
  if(cfg.floorPlan && cfg.floorPlan.image){
    stage.style.backgroundImage = `url('${cfg.floorPlan.image}')`;
    stage.style.setProperty("--stage-aspect", `${cfg.floorPlan.width} / ${cfg.floorPlan.height}`);
  }

  // 2. Scale (optional).
  if(cfg.scale){
    const pxPerUnit = cfg.scale.pixels / cfg.scale.realLength;
    const widthPx  = (cfg.floorPlan && cfg.floorPlan.width)  || cfg.scale.stageWidthPx  || (state.scale && state.scale.stageWidthPx)  || null;
    const heightPx = (cfg.floorPlan && cfg.floorPlan.height) || cfg.scale.stageHeightPx || (state.scale && state.scale.stageHeightPx) || null;
    state.scale = {
      pxPerUnit,
      unit: cfg.scale.unit,
      stageWidthPx: widthPx,
      stageHeightPx: heightPx,
    };
    state.units = cfg.scale.unit;
    if(window.PlanSync) PlanSync.applyStageAspect();   // image-less stage: aspect from the scale
    if(typeof refitElementsToScale === "function") refitElementsToScale();
  }
  state.config = { ...cfg };

  // 2.5 User preference weighting for the weighted-metrics score.
  if(cfg.metricWeights && typeof cfg.metricWeights === "object"){
    state.metricWeights = { ...cfg.metricWeights };
  }
  if(cfg.useWeights && typeof cfg.useWeights === "object") state.useWeights = JSON.parse(JSON.stringify(cfg.useWeights));

  // 3. Zone positions (optional). Updates existing zones; skips ids not present.
  if(cfg.zones && typeof cfg.zones === "object"){
    let applied = 0, missing = [];
    for(const [id, p] of Object.entries(cfg.zones)){
      if(!state.zones[id]){ missing.push(id); continue; }
      if(Number.isFinite(p.x)) state.zones[id].x = p.x;
      if(Number.isFinite(p.y)) state.zones[id].y = p.y;
      if(Number.isFinite(p.w)) state.zones[id].w = p.w;
      if(Number.isFinite(p.h)) state.zones[id].h = p.h;
      if(Number.isFinite(p.rotation)) state.zones[id].rotation = p.rotation;
      applied++;
    }
    if(missing.length){
      console.warn(`[config] ${applied} positions applied; ${missing.length} not yet imported as elements: ${missing.join(", ")}`);
    }
  }

  refreshStatusBars();
  evaluate();
  render();
}

function clearConfig(){
  state.config = null;
  state.imports.config = null;
  // Only drop the scale if it came from this config (not from manual calibration).
  // Heuristic: if we have a floor plan import with its own scale, keep that;
  // otherwise drop scale entirely.
  if(!state.imports.floorPlan || !state.imports.floorPlan.scale){
    state.scale = null;
  } else {
    state.scale = { ...state.imports.floorPlan.scale };
  }
  refreshStatusBars();
  render();
}

/* ------------------------------------------------------------------
   ELEMENTS BUNDLE — load element definitions only (no positions).
   Goes through the Element Builder's "Import elements file" button.
   Each imported def becomes an EDITABLE custom element placed at
   (0, 0). Positions are assigned later via Import Configuration.
   ------------------------------------------------------------------ */
function validateElementsBundle(b){
  const errs = [];
  if(!b || typeof b !== "object") errs.push("Bundle must be a JSON object.");
  if(!Array.isArray(b.elementDefs) || !b.elementDefs.length)
    errs.push("'elementDefs' must be a non-empty array.");
  return errs;
}

function applyElementsBundle(bundle){
  const existingIds = new Set([
    ...ZONE_DEFS.map(d=>d.id),
    ...state.customElements.map(d=>d.id),
    ...state.structuralElements.map(d=>d.id),
    ...state.amenityElements.map(d=>d.id),
  ]);
  let added = 0, skipped = 0;
  for(const raw of bundle.elementDefs){
    if(!raw || !raw.id){ skipped++; continue; }
    if(existingIds.has(raw.id)){ skipped++; continue; }

    // Route each def to its proper collection so it behaves correctly
    // (structural → wall editor + structural rendering, amenity → amenity
    // marker + amenity editor, everything else → editable tool). Dumping
    // all of them into customElements made walls/amenities edit as tools.
    const def = { ...raw, custom: true };
    if(raw.elementClass === "structural")      state.structuralElements.push(def);
    else if(raw.elementClass === "amenity")    state.amenityElements.push(def);
    else                                       state.customElements.push(def);
    existingIds.add(def.id);

    // Default placement: top-left corner. User imports a configuration
    // file next to set proper coordinates. Initial lock state mirrors
    // def.fixed so original "fixed" defaults still apply, but the user
    // can toggle lock/unlock from the transform panel.
    state.zones[def.id] = {
      x: 0, y: 0,
      w: Number.isFinite(def.w) ? def.w : 8,
      h: Number.isFinite(def.h) ? def.h : 6,
      rotation: 0,
      included: true,
      activeUse: false,
      locked: !!def.fixed,
    };
    added++;
  }
  // Optional regions hint (kept for parity with prior bundle shape).
  if(Array.isArray(bundle.regions) && !REGIONS.length) REGIONS.push(...bundle.regions);

  evaluate();
  render();
  renderElementsList();
  if(skipped){
    console.warn(`[elements] imported ${added}, skipped ${skipped} (duplicate id or missing id).`);
  }
}

function importElementsFile(file){
  const reader = new FileReader();
  reader.onload = (e) => {
    let parsed;
    try { parsed = JSON.parse(e.target.result); }
    catch (err) { alert("Invalid JSON: " + err.message); return; }
    const errors = validateElementsBundle(parsed);
    if(errors.length){
      alert("Elements bundle is invalid:\n\n• " + errors.join("\n• "));
      return;
    }
    applyElementsBundle(parsed);
    // Refresh the Edit-Existing list inside the open builder modal.
    if(typeof renderChooserExisting === "function") renderChooserExisting();
  };
  reader.onerror = () => alert("Could not read the selected file.");
  reader.readAsText(file);
}

/* ------------------------------------------------------------------
   PROJECT FILE — unified format: elements + positions + scale in one JSON.
   Imported via the "Import Project" wizard (also delivered when a legacy
   bundle/config has elementDefs+zones). applyProject() routes through the
   existing elements-bundle and config code paths so behavior matches the
   step-by-step flow exactly.
   ------------------------------------------------------------------ */
function validateProject(p){
  const errs = [];
  if(!p || typeof p !== "object"){
    errs.push("Project must be a JSON object.");
    return errs;
  }
  if(p.elementDefs !== undefined && !Array.isArray(p.elementDefs))
    errs.push("'elementDefs' must be an array.");
  if(p.zones !== undefined && (typeof p.zones !== "object" || p.zones === null))
    errs.push("'zones' must be an object.");
  if(!p.elementDefs && !p.zones)
    errs.push("Project must include at least 'elementDefs' or 'zones'.");
  return errs;
}

// A project replaces the workspace: the previous project's elements,
// positions, building plan and field readings go first. (Importing used to
// merge: old tools and walls stayed, and an element with the same id kept its
// old values.) The floor-plan image and scale stay unless the project brings
// its own — older project files rely on a separately imported scale.
function _resetForProject(project){
  state.customElements = []; state.amenityElements = []; state.structuralElements = [];
  state.zones = {}; state.selectedId = null; state.editingId = null;
  state.analysisRooms = null;
  state.assetPins = project.assetPins && typeof project.assetPins === "object" ? JSON.parse(JSON.stringify(project.assetPins)) : {};
  state.workstations = project.workstations && typeof project.workstations === "object" ? JSON.parse(JSON.stringify(project.workstations)) : {};
  state.wsTypes = project.wsTypes && typeof project.wsTypes === "object" ? JSON.parse(JSON.stringify(project.wsTypes)) : {};
  // equipment list rooms + links; held until the plan is in (applyProject), so an
  // older project's list rooms are made from its drawn rooms, not from an empty plan
  state.boe = project.boe ? JSON.parse(JSON.stringify(project.boe)) : { v:0, rooms:[], nonEquip:[] };
  state.boe.pendingImport = true;
  state.codeChecks = Object.assign({}, state.codeChecks || {}, { field:[], drillSec:null, oaCfm:null });
  if(!project.presets) for(const k of Object.keys(PRESETS)) if(PRESETS[k]) PRESETS[k].zones = {};
  // floor plans: the file's own (project.plans), or one made from what is loaded
  state.plans = null;
  if(!project.plan){
    state.engineModel = { nodes:{}, walls:[], openings:[], rooms:[] };
    state.planFrame = null;
    if(window.Engine && typeof Engine.reload === "function") Engine.reload();
  }
}
function applyProject(project){
  _resetForProject(project);
  // 1. Elements — go through the bundle path so they're editable customs.
  //    With a plan, its derived structural pieces (eng_*) are rebuilt from it.
  const _defsIn = (Array.isArray(project.elementDefs) ? project.elementDefs : [])
    .filter(d => !(project.plan && d && typeof d.id === "string" && d.id.startsWith("eng_")));
  if(_defsIn.length){
    applyElementsBundle({
      elementDefs: _defsIn,
      regions: project.regions,
    });
  }
  // 1.5. User-defined categories (color + name swatches).
  if(Array.isArray(project.categories) && project.categories.length){
    state.categories = project.categories.map(c => ({...c}));
  }
  // 1.6. Editable header metadata.
  if(project.projectInfo && typeof project.projectInfo === "object"){
    state.projectInfo = { ...state.projectInfo, ...project.projectInfo };
    if(typeof applyProjectHeader === "function") applyProjectHeader();
  }
  // 2. Per-alternative positions. If the project carries a presets map,
  //    rebuild PRESETS entirely so every alternative tab shows up.
  if(project.presets && typeof project.presets === "object"){
    for(const k of Object.keys(PRESETS)) delete PRESETS[k];
    for(const [key, p] of Object.entries(project.presets)){
      PRESETS[key] = {
        name: p.name || key,
        zones: p.zones || {},
      };
    }
    if(typeof rebuildTabs === "function") rebuildTabs();
  }
  // 3. Floor plans. A file with `plans` carries every floor plan (image,
  //    scale, walls / rooms); older files carry one: its scale (the image was a
  //    separate file, imported in the wizard) and its Layout Engine plan.
  const _multi = project.plans && Array.isArray(project.plans.list) && project.plans.list.length && window.Plans;
  if(_multi){
    state.config = { name: project.name };
    if(project.metricWeights && typeof project.metricWeights === "object") state.metricWeights = { ...project.metricWeights };
    if(project.useWeights && typeof project.useWeights === "object") state.useWeights = JSON.parse(JSON.stringify(project.useWeights));
    Plans.importAll(project.plans);
  } else {
    if(project.scale || project.floorPlan){
      applyConfig({
        name: project.name,
        scale: project.scale,
        floorPlan: project.floorPlan,
      });
    }
    // 3.2 Layout Engine plan (rooms / walls / doors) + its stage frame.
    _importPlan(project.plan);
  }
  state.workZoneMode = project.workZoneMode === "worst" ? "worst" : "active";
  { const s = document.getElementById("workZoneMode"); if(s) s.value = state.workZoneMode; }
  // 3.3 Traffic datasets (sign-in / sign-out logs); older files carry one "trafficProfile".
  const _ds = Array.isArray(project.trafficDatasets) ? project.trafficDatasets
            : (project.trafficProfile && Array.isArray(project.trafficProfile.rows) ? [{ name:project.trafficProfile.name || "Usage log", rows:project.trafficProfile.rows }] : []);
  if(_ds.length && typeof trafficAddDataset === "function"){
    let activeNew = null;
    for(const d of _ds){
      if(!d || !Array.isArray(d.rows) || !d.rows.length) continue;
      const { ds } = trafficAddDataset(d.name || "Traffic dataset", d.rows, [], "project file");
      if(d.id && d.id === project.trafficActiveId) activeNew = ds.id;
      if(!activeNew && !project.trafficActiveId) activeNew = ds.id;
    }
    if(activeNew) trafficSetActive(activeNew);
    if(typeof _trafficSyncSelects === "function") _trafficSyncSelects();
  }
  // 3.5 Single-layout projects (the testcase/ demos, exported layouts) carry
  //     positions in a top-level `zones` map and no `presets`. PRESETS always
  //     holds the built-in empty placeholders, so step 4 used to load an empty
  //     "current" preset and every element landed at the default (50%, 50%).
  //     Treat top-level zones as the active preset's positions instead.
  if(!project.presets && project.zones && typeof project.zones === "object"){
    const key = project.activePreset || "current";
    if(!PRESETS[key]) PRESETS[key] = { name: key === "current" ? "Current configuration" : key, zones:{} };
    PRESETS[key].zones = Object.assign({}, project.zones);
  }
  // 4. Active preset — load it so its positions hit state.zones AFTER
  //    PRESETS has been rebuilt. Fall back to legacy top-level zones or
  //    the first preset, whichever exists.
  const preferred = project.activePreset && PRESETS[project.activePreset]
    ? project.activePreset
    : (Object.keys(PRESETS)[0] || "current");
  if(PRESETS[preferred]){
    // Clear the placeholder zones (elements were added at 0,0) so loadPreset's
    // "snapshot the outgoing preset" step doesn't copy those 0,0 placeholders
    // over the freshly-imported preset positions before re-reading them.
    state.zones = {};
    loadPreset(preferred);
  } else if(project.zones){
    // Legacy single-preset payload: apply zones onto whatever's there.
    applyConfig({ zones: project.zones });
  }
  if(typeof rebuildTabs === "function") rebuildTabs();
  // per-item state of the configuration shown: in use, locked in place
  if(project.zones && typeof project.zones === "object") for(const [id, z] of Object.entries(project.zones)){
    const q = state.zones[id]; if(!q || !z) continue;
    if(z.activeUse) q.activeUse = true;
    if(z.locked) q.locked = true;
  }
  if(project.codeChecks && typeof project.codeChecks === "object"){ const cc = Object.assign({}, project.codeChecks); delete cc.field; state.codeChecks = Object.assign({}, state.codeChecks || {}, cc); }
  if(Array.isArray(project.analysisRooms)) state.analysisRooms = project.analysisRooms.slice();
  if(state.boe) delete state.boe.pendingImport;
  // Re-render with the final positions (loadPreset ran after applyConfig's render).
  if(typeof refreshStatusBars === "function") refreshStatusBars();
  evaluate();
  render();
  if(window.Plans) Plans.renderPicker();
  if(window.ProjectViews) ProjectViews.refresh();
  // library items without work zones get the library's (placeholder) zones
  if(window.AssetLibrary && AssetLibrary.fillMissingZones) AssetLibrary.loadStarter().then(() => AssetLibrary.fillMissingZones()).catch(() => {});
}

function importConfigFromFile(file){
  const reader = new FileReader();
  reader.onload = (e) => {
    let parsed;
    try { parsed = JSON.parse(e.target.result); }
    catch (err) { alert("Invalid JSON: " + err.message); return; }

    // Unified project file (kind:"project", or any JSON with both
    // elementDefs AND zones). Route to applyProject; record the import.
    const looksLikeProject = parsed && (parsed.kind === "project" ||
      (Array.isArray(parsed.elementDefs) && parsed.zones));
    if(looksLikeProject){
      const errors = validateProject(parsed);
      if(errors.length){
        alert("Project file is invalid:\n\n• " + errors.join("\n• "));
        return;
      }
      state.imports.config = {
        filename: file.name,
        text: e.target.result,
        importedAt: new Date().toISOString(),
      };
      applyProject(parsed);
      // Refresh the wizard cards if it was open.
      state.pendingProjectImport = null;
      const bd = document.getElementById("projectImportBackdrop");
      if(bd && bd.classList.contains("open") && typeof _piRefreshCards === "function"){
        _piRefreshCards();
      }
      return;
    }

    const errors = validateConfig(parsed);
    if(errors.length){
      alert("Configuration file is missing required fields:\n\n• " + errors.join("\n• "));
      return;
    }
    // Stash the raw file content for re-download
    state.imports.config = {
      filename: file.name,
      text: e.target.result,
      importedAt: new Date().toISOString(),
    };
    applyConfig(parsed);
    // Refresh the wizard cards if it was open.
    state.pendingProjectImport = null;
    const bd = document.getElementById("projectImportBackdrop");
    if(bd && bd.classList.contains("open") && typeof _piRefreshCards === "function"){
      _piRefreshCards();
    }
  };
  reader.onerror = () => alert("Could not read the selected file.");
  reader.readAsText(file);
}

/* Import Project wizard — opens a 2-card chooser modal. Each card kicks
   off a step independently. The wizard remembers completion across steps
   so the user can do them in any order. */
function startProjectImportWizard(){
  const bd = document.getElementById("projectImportBackdrop");
  if(!bd) return;
  bd.classList.add("open");
  _piRefreshCards();
}

function closeProjectImportWizard(){
  const bd = document.getElementById("projectImportBackdrop");
  if(bd) bd.classList.remove("open");
  state.pendingProjectImport = null;
}

function _piRefreshCards(){
  // Floor-plan card reflects whether a floor plan + (optional) scale is loaded.
  const fpCard = document.querySelector('#projectImportBackdrop [data-pi-step="floor-plan"]');
  const fpStatus = document.getElementById("piStatusFloorPlan");
  const hasFP = !!(state.imports && state.imports.floorPlan);
  if(fpCard) fpCard.classList.toggle("done", hasFP);
  if(fpStatus){
    if(hasFP){
      const u = hasScale() ? `${state.scale.pxPerUnit.toFixed(1)} px/${state.scale.unit}` : "no scale";
      fpStatus.textContent = `Loaded · ${u}`;
    } else {
      fpStatus.textContent = "Not started";
    }
  }
  // Project-file card reflects whether a project / config has been imported.
  const pjCard = document.querySelector('#projectImportBackdrop [data-pi-step="project-file"]');
  const pjStatus = document.getElementById("piStatusProject");
  const hasCfg = !!(state.imports && state.imports.config);
  if(pjCard) pjCard.classList.toggle("done", hasCfg);
  if(pjStatus){
    if(hasCfg){
      const cnt = allZoneDefs().length;
      pjStatus.textContent = `Loaded · ${cnt} element${cnt === 1 ? "" : "s"}`;
    } else {
      pjStatus.textContent = "Not started";
    }
  }
}

function _piTriggerStep(step){
  if(step === "floor-plan"){
    state.pendingProjectImport = "step-floor-plan";
    document.getElementById("importImageInput").click();
  } else if(step === "project-file"){
    state.pendingProjectImport = "step-project-file";
    document.getElementById("importConfigInput").click();
  }
}

function wireProjectImportWizard(){
  const bd = document.getElementById("projectImportBackdrop");
  if(!bd) return;
  document.getElementById("piClose").addEventListener("click", closeProjectImportWizard);
  document.getElementById("piDone").addEventListener("click", closeProjectImportWizard);
  bd.addEventListener("click", (e)=>{
    if(e.target.id === "projectImportBackdrop") closeProjectImportWizard();
  });
  document.querySelectorAll('#projectImportBackdrop .chooser-card').forEach(card=>{
    card.addEventListener("click", ()=> _piTriggerStep(card.dataset.piStep));
  });
}

function wireConfigImport(){
  const btn = document.getElementById("importConfigBtn");
  const input = document.getElementById("importConfigInput");
  // The standalone button was removed (config import lives in the Import
  // Project wizard); the hidden input is still used by the wizard.
  if(btn) btn.addEventListener("click", () => input.click());
  input.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if(f) importConfigFromFile(f);
    input.value = "";
  });
  // Status-bar interactions. Clear buttons confirm first so an imported
  // floor plan / configuration can't be wiped from the scene by accident.
  document.getElementById("csClear").addEventListener("click", () => {
    if(!state.imports.config && !state.config) return;
    if(confirm("Clear the imported configuration and remove it from the scene?\n\nThis reverts the loaded configuration (and its scale source). It can't be undone."))
      clearConfig();
  });
  document.getElementById("cfgDownload").addEventListener("click", downloadImportedConfig);
  document.getElementById("fpDownload").addEventListener("click", downloadImportedFloorPlan);
  document.getElementById("fpClear").addEventListener("click", () => {
    if(!state.imports.floorPlan) return;
    if(confirm("Clear the imported floor plan and remove it from the scene?\n\nThis removes the floor-plan image and its scale. It can't be undone."))
      clearImportedFloorPlan();
  });
  document.getElementById("fpRecalibrate").addEventListener("click", ()=>{
    if(!state.imports.floorPlan){ alert("No floor plan imported."); return; }
    openCalibrationModal(state.imports.floorPlan, /*recalibrate*/ true);
  });
}

// Refreshes both rows in the loaded-status bar — floor plan + config.
function refreshStatusBars(){
  // Top bar: "<W> × <H> ft · <scale>"; the imported file names live in the
  // "···" menu, which only shows the floor-plan / file sections that apply.
  const fp = state.imports.floorPlan;
  const cfg = state.imports.config && state.config;
  const meta = document.getElementById("topMeta");
  if(meta){
    const parts = [];
    const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
    const u = (state.scale && state.scale.unit) || "ft";
    const r = v => (Math.round(v * 10) / 10).toString();
    if(du) parts.push(`${r(du.w)} × ${r(du.h)} ${u}`);
    if(hasScale()) parts.push(`${r(state.scale.pxPerUnit)} px/${u}`);
    else parts.push(fp ? "image loaded · no scale" : "no scale yet");
    meta.textContent = parts.join(" · ");
    const names = [fp && ("Floor plan: " + (fp.filename || "image")), cfg && ("Imported: " + (state.config.name || "configuration"))].filter(Boolean);
    meta.title = names.join("\n");
  }
  const fpSec = document.getElementById("menuFloorPlan");
  if(fpSec) fpSec.hidden = !fp;
  if(fp){ const n = document.getElementById("fpName"); if(n) n.textContent = fp.filename || "image"; }
  const cfgSec = document.getElementById("menuConfig");
  if(cfgSec) cfgSec.hidden = !cfg;
  if(cfg){ const n = document.getElementById("csName"); if(n) n.textContent = state.config.name || "configuration"; }
}

function downloadImportedFloorPlan(){
  const fp = state.imports.floorPlan;
  if(!fp){ alert("No floor plan to download."); return; }
  const a = document.createElement("a");
  a.href = fp.dataUrl;
  a.download = fp.filename || "floor-plan";
  document.body.appendChild(a);
  a.click();
  setTimeout(()=> a.remove(), 100);
}

function downloadImportedConfig(){
  const c = state.imports.config;
  if(!c){ alert("No configuration to download."); return; }
  const blob = new Blob([c.text], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = c.filename || "configuration.json";
  document.body.appendChild(a);
  a.click();
  setTimeout(()=>{ URL.revokeObjectURL(url); a.remove(); }, 100);
}

function clearImportedFloorPlan(){
  state.imports.floorPlan = null;
  state.scale = null;
  const stage = document.getElementById("stage");
  if(state.defaultStageBg !== null){
    stage.style.backgroundImage = state.defaultStageBg;
  } else {
    stage.style.removeProperty("background-image");
  }
  stage.style.removeProperty("--stage-aspect");
  refreshStatusBars();
  render();
}

/* ------------------------------------------------------------------
   12.6  ELEMENTS SIDEBAR
   -----------------------------------------------------------------
   Renders the list of all zones grouped by risk tier and wires
   click-to-select. The Show-Sidebar toggle controls visibility of
   the entire left column.
   ------------------------------------------------------------------ */
/* Elements panel. Two tabs:
     Tools — tools, amenities and zones, grouped by risk or category.
     Plan  — rooms (collapsed to one summary line; expand for their walls,
             doors and windows) plus any other structural pieces.
   Rows stay quiet: a risk dot, the name, the risk level. Include / active-use
   toggles show on hover or selection; a lock icon shows when locked; an
   excluded element is greyed and struck through. */
const _elOpenRooms = new Set();          // expanded rooms in the Plan tab (by def id)
const _EL_ICON = {
  eye:  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  users:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.5a3.2 3.2 0 0 1 0 6.4M18 14.4c1.8.8 3 2.6 3 4.6"/></svg>',
  lock: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  caret:'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  edit: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M3 21h4L19 9l-4-4L3 17v4z"/></svg>',
};
function _elEsc(s){ return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

// One summary line for a Layout-Engine room from its member pieces.
function _elRoomSummary(roomDef, kids){
  const walls = new Set(), doors = new Set(), exits = new Set(), wins = new Set();
  for(const d of kids){
    const rd = d.rawDraw || {};
    if(rd.engineKind === "wall") walls.add(rd.engineId);
    else if(d.subtype === "door"){ doors.add(rd.engineId); if(d.cat === "exit") exits.add(rd.engineId); }
    else if(rd.engineKind === "opening") wins.add(rd.engineId);
  }
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const parts = [n(walls.size, "wall", "walls")];
  if(doors.size) parts.push(n(doors.size, "door", "doors") + (exits.size ? ` (${exits.size} exit)` : ""));
  if(wins.size) parts.push(n(wins.size, "window", "windows"));
  return parts.join(" · ");
}
// Under its room a piece only needs its kind and size: "Wall · 30'",
// "Exit door · 3'-6\"", "Door · 3' · shared".
function _elPieceText(def){
  const rd = def.rawDraw || {}, m = state.engineModel;
  const kind = String(def.label || "").split(" · ")[0] || def.label;
  if(!m || !window.PlanRender || rd.source !== "engine") return def.label;
  const unit = (state.scale && state.scale.unit) || "ft";
  let len = null;
  if(rd.engineKind === "wall"){
    const w = (m.walls || []).find(x => x.id === rd.engineId);
    const a = w && m.nodes[w.a], b = w && m.nodes[w.b];
    if(a && b) len = Math.hypot(b.x - a.x, b.y - a.y);
  } else if(rd.engineKind === "opening"){
    const o = (m.openings || []).find(x => x.id === rd.engineId);
    if(o) len = o.w;
  }
  const shared = (rd.parentRooms || []).length > 1;
  return [kind, len != null ? PlanRender.dimText(len, unit) : null, shared ? "shared" : null].filter(Boolean).join(" · ");
}
function _elRoomArea(roomDef){
  const m = state.engineModel, rd = roomDef.rawDraw || {};
  if(!m || !window.PlanRender) return "";
  const r = (m.rooms || []).find(x => x.id === rd.engineId);
  if(!r || !PlanRender.validRoom(m, r)) return "";
  return PlanRender.areaTxt(PlanRender.polyArea(m, r.nodes), (state.scale && state.scale.unit) || "ft");
}

function _elRow(def, opts){
  const z = state.zones[def.id] || {};
  const fromEngine = !!(def.rawDraw && def.rawDraw.source === "engine");
  const structural = def.elementClass === "structural";
  const row = document.createElement("div");
  row.className = "el-row r" + def.risk;
  if(opts.depth > 0) row.classList.add("el-child");
  if(def.custom) row.classList.add("custom");
  if(state.selectedId === def.id) row.classList.add("selected");
  const elsewhere = !structural && window.Plans && Plans.multi() ? Plans.planOf(def) : null;
  const away = elsewhere && elsewhere !== Plans.activeId() ? elsewhere : null;
  if(away){ row.classList.add("el-elsewhere"); opts = Object.assign({}, opts, { aside:Plans.nameOf(away) }); }
  if(z.included === false) row.classList.add("excluded");
  row.dataset.id = def.id;
  const sw = riskSwatchColor(def);
  const incOn = z.included !== false, auOn = !!z.activeUse;
  const risk = (!structural && def.elementClass !== "amenity" && Number.isFinite(def.risk) && def.risk > 0) ? `R${def.risk}` : "";
  const caret = opts.room
    ? `<button type="button" class="el-caret${opts.open ? " open" : ""}" aria-expanded="${opts.open}" aria-label="${opts.open ? "Collapse" : "Expand"} ${_elEsc(def.label)}">${_EL_ICON.caret}</button>`
    : "";
  row.innerHTML = `
    ${caret}<span class="el-swatch" style="background:${sw.bg};border-color:${sw.border}"></span>
    <span class="el-label"><span class="el-name">${_elEsc(opts.text || def.label)}${(() => { const s = !structural && window.AssetLibrary && AssetLibrary.sourceOf ? AssetLibrary.sourceOf(def) : null;
      return s && s.kind !== "standard" ? ` <i class="src-tag ${s.kind}" title="${_elEsc(s.label)}">${s.kind === "custom" ? "Custom" : s.kind === "mine" ? "My library" : "Library"}</i>` : ""; })()}</span>${opts.sub ? `<span class="el-sub">${_elEsc(opts.sub)}</span>` : ""}</span>
    ${opts.aside ? `<span class="el-meta${away ? " el-where" : ""}"${away ? ` title="On the floor plan ${_elEsc(opts.aside)}: click to open it there"` : ""}>${_elEsc(opts.aside)}</span>` : ""}
    ${z.locked && !structural ? `<span class="el-lock" title="Locked">${_EL_ICON.lock}</span>` : ""}
    <span class="el-toggles">
      <button type="button" class="el-ico el-eng-edit" title="Edit in plan" aria-label="Edit ${_elEsc(def.label)} in the plan editor">${_EL_ICON.edit}</button>
      <button type="button" class="el-ico el-tog ${incOn ? "on" : ""}" data-tog="included" aria-pressed="${incOn}" title="${incOn ? "Included in the analysis — click to exclude" : "Excluded — click to include"}" aria-label="Include ${_elEsc(def.label)}">${_EL_ICON.eye}</button>
      ${structural ? "" : `<button type="button" class="el-ico el-tog ${auOn ? "on" : ""}" data-tog="activeUse" aria-pressed="${auOn}" title="Active use: expand the footprint for people and materials" aria-label="Active use for ${_elEsc(def.label)}">${_EL_ICON.users}</button>`}
    </span>
    ${risk ? `<span class="el-meta el-risk">${risk}</span>` : ""}
  `;
  row.addEventListener("click", (e)=>{
    const caretBtn = e.target.closest(".el-caret");
    if(caretBtn){
      e.stopPropagation();
      if(_elOpenRooms.has(def.id)) _elOpenRooms.delete(def.id); else _elOpenRooms.add(def.id);
      renderElementsList();
      return;
    }
    // on another floor plan: open that floor plan, then pick it there
    if(away && !e.target.closest(".el-eng-edit")){
      e.stopPropagation();
      Plans.switchTo(away);
      selectZone(def.id);
      renderElementsList();
      return;
    }
    if(e.target.closest(".el-eng-edit")){
      e.stopPropagation();
      if(away) Plans.switchTo(away);
      editInPlan(def.id);
      return;
    }
    const tog = e.target.closest(".el-tog");
    if(tog){
      e.stopPropagation();
      const zz = state.zones[def.id]; if(!zz) return;
      const key = tog.dataset.tog;
      if(key === "included") zz.included = !(zz.included !== false);
      else if(key === "activeUse") zz.activeUse = !zz.activeUse;
      evaluate(); render();
      return;
    }
    selectZone(def.id);
  });
  return row;
}

function _elGroupHeader(name, items, mode){
  const allInc = items.every(d => (state.zones[d.id] && state.zones[d.id].included !== false));
  const allAct = items.every(d => !!(state.zones[d.id] && state.zones[d.id].activeUse));
  const hdr = document.createElement("div");
  hdr.className = "el-group-hdr";
  const matchingCat = (mode === "category") ? (state.categories || []).find(c => c.label === name) : null;
  const catIdx   = matchingCat ? (state.categories || []).findIndex(c => c.id === matchingCat.id) : -1;
  const catCount = (state.categories || []).length;
  hdr.innerHTML = `
    <span class="el-group-name">${_elEsc(name)} <span class="el-group-n">${items.length}</span></span>
    ${matchingCat ? `<span class="el-cat-reorder">
      <button type="button" class="el-cat-move" data-move="up"   data-cat="${matchingCat.id}" title="Move category up"   ${catIdx <= 0 ? "disabled" : ""}>▲</button>
      <button type="button" class="el-cat-move" data-move="down" data-cat="${matchingCat.id}" title="Move category down" ${catIdx >= catCount - 1 ? "disabled" : ""}>▼</button>
    </span>` : ""}
    <span class="el-toggles">
      <button type="button" class="el-ico el-group-tog ${allInc ? "on" : ""}" data-grp-tog="included" title="Include / exclude every element in this group" aria-label="Include all in ${_elEsc(name)}">${_EL_ICON.eye}</button>
      <button type="button" class="el-ico el-group-tog ${allAct ? "on" : ""}" data-grp-tog="activeUse" title="Active use for every element in this group" aria-label="Active use for all in ${_elEsc(name)}">${_EL_ICON.users}</button>
    </span>`;
  hdr.querySelectorAll(".el-group-tog").forEach(tog => tog.addEventListener("click", (e) => {
    e.stopPropagation();
    const key = tog.dataset.grpTog, target = !(key === "included" ? allInc : allAct);
    const here = d => !(window.Plans && Plans.multi()) || !Plans.planOf(d) || Plans.planOf(d) === Plans.activeId();
    for(const d of items){ const z = state.zones[d.id]; if(!z || !here(d)) continue; z[key] = target; }
    evaluate(); render();
  }));
  // Up/down reorder for category headers (drives sidebar order and stage z-index).
  hdr.querySelectorAll(".el-cat-move").forEach(btn => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const arr = state.categories || [], i = arr.findIndex(c => c.id === btn.dataset.cat);
    const j = i + (btn.dataset.move === "up" ? -1 : 1);
    if(i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    renderElementsList();
    if(typeof render === "function") render();
    if(typeof saveAppState === "function") saveAppState();
  }));
  return hdr;
}

/* The Tools list's scope picker: this floor plan (with the items still to place), the whole
   project (every floor plan) or one room of the equipment list (wherever its items stand). */
function _elScopeTools(planTools, tab){
  const sel = document.getElementById("elScope"), row = sel && sel.parentElement;
  const multi = !!(window.Plans && Plans.multi());
  const B = window.Boe, rooms = B ? B.rooms() : [];
  const everyTool = (multi ? allZoneDefsAll() : allZoneDefs()).filter(d => d.elementClass !== "structural");
  const isItem = d => !B || !B.isItemDef || B.isItemDef(d);
  const inRoom = id => d => isItem(d) && (id === "none" ? !(B && B.room(d.boeRoom)) : d.boeRoom === id);
  let sc = state.elScope || "plan";
  if(sc === "all" && !multi) sc = "plan";
  if(sc.startsWith("room:")){ const id = sc.slice(5); if(id !== "none" && !rooms.some(r => r.id === id)) sc = "plan"; }
  if(sel){
    const esc = _elEsc, n = f => everyTool.filter(f).length;
    let h = `<option value="plan">${multi ? `This floor plan · ${esc(Plans.nameOf(Plans.activeId()))} (${planTools.length})` : `Whole project (${planTools.length})`}</option>`;
    if(multi) h += `<option value="all">Whole project · ${Plans.list().length} floor plans (${everyTool.length})</option>`;
    if(rooms.length){
      h += `<optgroup label="One room">`;
      for(const r of rooms.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))) h += `<option value="room:${esc(r.id)}">${esc(r.name)} (${n(inRoom(r.id))})</option>`;
      const loose = n(inRoom("none"));
      if(loose) h += `<option value="room:none">Not in a room (${loose})</option>`;
      h += `</optgroup>`;
    }
    sel.innerHTML = h; sel.value = sc;
    if(row) row.hidden = tab !== "tools" || (!multi && !rooms.length);
  }
  if(sc === "all") return everyTool;
  if(sc.startsWith("room:")) return everyTool.filter(inRoom(sc.slice(5)));
  return planTools;
}

function renderElementsList(){
  const listEl = document.getElementById("elementsList");
  if(!listEl) return;
  const all = allZoneDefs();
  const tab = state.elTab === "plan" ? "plan" : "tools";
  const sortSel = document.getElementById("elementsSort");
  if(sortSel){
    if(sortSel.value !== (state.elementsSort || "risk")) sortSel.value = state.elementsSort || "risk";
    sortSel.hidden = tab !== "tools";
  }
  document.querySelectorAll("#elementsCard [data-eltab]").forEach(t => {
    const on = t.dataset.eltab === tab;
    t.classList.toggle("on", on); t.setAttribute("aria-selected", on ? "true" : "false");
  });
  const q = ((document.getElementById("elFilter") || {}).value || "").trim().toLowerCase();
  const match = d => !q || String(d.label || d.id).toLowerCase().includes(q);
  const structural = all.filter(d => d.elementClass === "structural");
  const tools = _elScopeTools(all.filter(d => d.elementClass !== "structural"), tab);
  const tree = window.PlanSync ? PlanSync.treeOrder(structural) : structural.map(def => ({ def, depth:0 }));
  const topLevel = tree.filter(e => e.depth === 0);
  const rooms = topLevel.filter(e => e.def.subtype === "floor").length;
  const setN = (id, v) => { const el = document.getElementById(id); if(el) el.textContent = v; };
  setN("elTabToolsN", tools.length);
  setN("elTabPlanN", rooms ? `${rooms} room${rooms > 1 ? "s" : ""}` : (structural.length || ""));

  listEl.innerHTML = "";
  let shown = 0;
  if(tab === "tools"){
    const fam = d => window.SafetyRules ? SafetyRules.family(d) : (d.elementClass === "amenity" ? "safety" : "machine");
    const mode = state.elementsSort === "category" ? "category" : "risk";
    let groups;
    if(mode === "category"){
      const catMap = Object.fromEntries((state.categories || []).map(c => [c.id, c]));
      groups = {};
      for(const c of (state.categories || [])) groups[c.label] = tools.filter(d => d.cat === c.id && d.elementClass !== "amenity" && fam(d) !== "building");
      groups["Uncategorized"]    = tools.filter(d => (!d.cat || !catMap[d.cat]) && d.elementClass !== "amenity" && d.elementClass !== "furniture");
      groups["Safety"]           = tools.filter(d => d.elementClass === "amenity" && fam(d) === "safety");
      groups["Amenities"]        = tools.filter(d => d.elementClass === "amenity" && fam(d) === "amenity");
      groups["Building services"]= tools.filter(d => fam(d) === "building");
      groups["Furniture"]        = tools.filter(d => d.elementClass === "furniture");
    } else {
      // Built-in zones have no elementClass; Element Builder tools are "tool".
      const isTool = d => !d.elementClass || d.elementClass === "tool";
      const circ = d => d.cat === "corridor" || d.cat === "open";
      groups = {
        "Fixed":              tools.filter(d => d.fixed && d.elementClass !== "amenity"),
        "High (R4–R5)":       tools.filter(d => !d.fixed && isTool(d) && !circ(d) && (d.risk === 4 || d.risk === 5)),
        "Moderate (R2–R3)":   tools.filter(d => !d.fixed && isTool(d) && !circ(d) && (d.risk === 2 || d.risk === 3)),
        "Low (R1)":           tools.filter(d => !d.fixed && isTool(d) && !circ(d) && d.risk === 1),
        "Circulation / Open": tools.filter(d => !d.fixed && isTool(d) && circ(d)),
        "Safety":             tools.filter(d => d.elementClass === "amenity" && fam(d) === "safety"),
        "Amenities":          tools.filter(d => d.elementClass === "amenity" && fam(d) !== "safety"),
        "Furniture":          tools.filter(d => d.elementClass === "furniture"),
      };
      const placed = new Set(Object.values(groups).flat().map(d => d.id));
      groups["Other"] = tools.filter(d => !placed.has(d.id));
    }
    for(const [name, items0] of Object.entries(groups)){
      const items = items0.filter(match);
      if(!items.length) continue;
      listEl.appendChild(_elGroupHeader(name, items, mode));
      for(const def of items){ listEl.appendChild(_elRow(def, { depth:0 })); shown++; }
    }
  } else {
    // Plan: rooms collapse to one line; filtering opens every match.
    for(let i = 0; i < tree.length; i++){
      const { def, depth } = tree[i];
      if(depth > 0) continue;
      const kids = [];
      for(let k = i + 1; k < tree.length && tree[k].depth > 0; k++) kids.push(tree[k].def);
      const isRoom = def.subtype === "floor" && kids.length > 0;
      const kidMatches = kids.filter(match);
      if(!match(def) && !kidMatches.length) continue;
      const open = isRoom && (_elOpenRooms.has(def.id) || (q && kidMatches.length > 0));
      const isEngRoom = !!(def.rawDraw && def.rawDraw.engineKind === "room");
      listEl.appendChild(_elRow(def, { depth:0, room:isRoom, open,
        sub: isRoom ? [isEngRoom ? _elRoomArea(def) : "", _elRoomSummary(def, kids)].filter(Boolean).join(" · ") : "" }));
      shown++;
      if(open) for(const kd of (q ? kidMatches : kids)){ listEl.appendChild(_elRow(kd, { depth:1, text:_elPieceText(kd) })); shown++; }
    }
    if(!structural.length){
      listEl.innerHTML = `<div class="el-empty">No rooms or walls yet. Use <b>Edit plan</b> to draw them.</div>`;
    }
  }
  if(!shown && listEl.innerHTML === ""){
    listEl.innerHTML = `<div class="el-empty">${q ? "Nothing matches “" + _elEsc(q) + "”." : "No tools yet. Import a project or open the Element Builder."}</div>`;
  }
  const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  setN("elementCountPill", structural.length ? `${pl(tools.length, "tool")} · ${pl(structural.length, "plan piece")}` : pl(tools.length, "tool"));
}

function riskSwatchColor(def){
  // Mirrors the CSS .zone.rN colors at higher saturation for legibility.
  const map = {
    0: {bg:"rgba(155,165,185,.55)", border:"rgba(220,225,235,.85)"},
    1: {bg:"rgba(58,167,118,.55)",  border:"rgba(58,167,118,.95)"},
    2: {bg:"rgba(109,177,90,.55)",  border:"rgba(150,200,90,.95)"},
    3: {bg:"rgba(224,167,58,.6)",   border:"rgba(240,180,60,1)"},
    4: {bg:"rgba(232,123,59,.6)",   border:"rgba(240,140,60,1)"},
    5: {bg:"rgba(229,72,72,.65)",   border:"rgba(255,90,90,1)"},
  };
  return map[def.risk] || map[0];
}

/* Drag the divider between the left sidebar and the stage to resize
   the sidebar. Width is clamped to [180, 60% of viewport] and persists
   via state.leftColWidth so reloads remember the choice. */
function wireLeftColResizer(){
  // Whole-column width resizing was retired in favor of per-widget resizing
  // (each card body is vertically resizable). Left as a no-op so init() and
  // any persisted state.leftColWidth no longer force a fixed column width.
  return;
  /* eslint-disable no-unreachable */
  const resizer = document.getElementById("leftColResizer");
  const grid    = document.getElementById("appGrid");
  if(!resizer || !grid) return;

  const applyWidth = (w) => {
    const max = Math.max(220, Math.floor(window.innerWidth * 0.6));
    const clamped = Math.max(180, Math.min(max, w));
    grid.style.setProperty("--left-col-w", clamped + "px");
    state.leftColWidth = clamped;
  };

  // Restore previous width on first run.
  if(Number.isFinite(state.leftColWidth) && state.leftColWidth > 0){
    grid.style.setProperty("--left-col-w", state.leftColWidth + "px");
  }

  let dragging = false;
  let startX = 0, startW = 0;
  resizer.addEventListener("pointerdown", (e) => {
    dragging = true;
    try { resizer.setPointerCapture(e.pointerId); } catch(_){}
    resizer.classList.add("dragging");
    const leftCol = document.querySelector(".col.col-left");
    startX = e.clientX;
    startW = leftCol ? leftCol.getBoundingClientRect().width : 320;
    document.body.style.cursor = "col-resize";
    e.preventDefault();
  });
  resizer.addEventListener("pointermove", (e) => {
    if(!dragging) return;
    applyWidth(startW + (e.clientX - startX));
  });
  const stop = () => {
    if(!dragging) return;
    dragging = false;
    resizer.classList.remove("dragging");
    document.body.style.cursor = "";
    if(typeof saveAppState === "function") saveAppState();
  };
  resizer.addEventListener("pointerup",     stop);
  resizer.addEventListener("pointercancel", stop);
}

function applyLabelsVisibility(){
  // Toggle a body-level flag so the .zone CSS can hide its background /
  // border / shadow (the "boundary") in lockstep with the label.
  document.body.classList.toggle("no-labels", state.showLabels === false);
}

/* Analysis room-scope selector: checkboxes for each drawn room. Empty
   selection = all rooms. Re-rendered every render() so it tracks the rooms. */
function renderAnalysisRooms(){
  const host = document.getElementById("anRooms");
  _updateSettingsSummary();
  if(!host) return;
  const floors = (typeof allFloorRooms === "function") ? allFloorRooms() : [];
  if(!floors.length){
    host.innerHTML = '<div class="help-text" style="margin:0">No rooms drawn — the whole floor plan is analyzed.</div>';
    return;
  }
  const esc = s => String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const sel = Array.isArray(state.analysisRooms) ? state.analysisRooms : [];
  const allOn = sel.length === 0;
  let h = `<label class="an-room-chip${allOn?' on':''}"><input type="checkbox" data-room="__all" ${allOn?'checked':''}><span>All rooms</span></label>`;
  for(const f of floors){
    const on = allOn || sel.includes(f.id);
    h += `<label class="an-room-chip${on?' on':''}"><input type="checkbox" data-room="${f.id}" ${on?'checked':''}><span>${esc(f.label||f.id)}</span></label>`;
  }
  host.innerHTML = h;
  host.querySelectorAll('input[data-room]').forEach(cb=>{
    cb.addEventListener('change', ()=>{
      const id = cb.dataset.room;
      if(id === '__all'){
        state.analysisRooms = [];                       // all rooms
      } else {
        let cur = (Array.isArray(state.analysisRooms) && state.analysisRooms.length)
          ? [...state.analysisRooms] : floors.map(f=>f.id);
        if(cb.checked){ if(!cur.includes(id)) cur.push(id); }
        else { cur = cur.filter(x=>x!==id); }
        state.analysisRooms = (cur.length >= floors.length) ? [] : cur;  // [] = all
      }
      renderAnalysisRooms();
      if(typeof saveAppState === "function") saveAppState();
      evaluate(); render(true);
      if(typeof triggerLiveSim === "function") triggerLiveSim();
    });
  });
}

function applyToolsOnly(){
  document.body.classList.toggle("tools-only", state.showToolsOnly === true);
}

function applySidebarVisibility(){
  const grid = document.getElementById("appGrid");
  if(state.showSidebar) grid.classList.remove("no-sidebar");
  else grid.classList.add("no-sidebar");
}

/* ------------------------------------------------------------------
   12.7  SELECTION + TRANSFORM PANEL
   -----------------------------------------------------------------
   When a zone is clicked (or selected from the sidebar), a floating
   "format" panel anchored to the top-right of the stage opens. It
   exposes precise inputs for X, Y, W, H and rotation, similar to
   PowerPoint's selection inspector. Rotation is stored on the zone
   and rendered via CSS `transform: rotate()`. Note: feasibility
   scoring uses axis-aligned bounding rects, so rotation is visual
   only — for accurate scoring with rotated geometry, we would need
   oriented bounding-box overlap tests.
   ------------------------------------------------------------------ */
function selectZone(id){
  state.selectedId = id;
  render(); // re-renders zones + sidebar + transform panel
}

function deselectZone(){
  state.selectedId = null;
  render();
}

function isZoneLocked(id){
  const z = state.zones[id];
  return !!(z && z.locked);
}

// Open the plan editor on an element (tools, structure, engine pieces).
function editInPlan(id){
  if(typeof openLayoutEngine !== "function") return;
  const def = allZoneDefs().find(d => d.id === id);
  if(def && def.rawDraw && def.rawDraw.source === "engine")
    openLayoutEngine({ focus:{ kind:def.rawDraw.engineKind, id:def.rawDraw.engineId } });
  else openLayoutEngine(id ? { focus:{ kind:"element", id } } : {});
}

// The main page is for viewing: selecting an element shows its details here
// (read-only). Moving, resizing and editing happen in the plan editor.
function refreshTransformPanel(){
  const panel = document.getElementById("transformPanel");
  if(!panel) return;
  const def = state.selectedId && allZoneDefs().find(d => d.id === state.selectedId);
  const z = def && state.zones[def.id];
  if(!def || !z){ panel.classList.remove("open"); return; }
  panel.classList.add("open");
  document.getElementById("tpTitle").textContent = def.label;
  if(state.transformPanelPos){
    panel.style.left = state.transformPanelPos.left + "px";
    panel.style.top  = state.transformPanelPos.top  + "px";
    panel.style.right = "auto";
  }
  const esc = v => String(v == null ? "" : v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
  const u = (state.scale && state.scale.unit) || "ft", r1 = v => (Math.round(v * 10) / 10);
  const va = def.variableAttrs || {}, rows = [];
  const kind = def.elementClass === "structural" ? (def.subtype === "floor" ? "Floor / room" : (def.subtype || "Structure"))
             : def.elementClass === "amenity" ? ((window.SafetyRules && SafetyRules.FAMILIES[SafetyRules.family(def)] || {}).label || "Safety item") + (def.subtype ? ` · ${String(def.subtype).replace(/_/g, " ")}` : "")
             : def.elementClass === "furniture" ? "Furniture" + (def.subtype ? ` · ${def.subtype}` : "") : "Tool";
  rows.push(["Type", kind]);
  if(du) rows.push(["Size", `${r1(z.w / 100 * du.w)} × ${r1(z.h / 100 * du.h)} ${u}` + (z.rotation ? ` · ${Math.round(z.rotation)}°` : "")]);
  if(def.elementClass !== "structural" && def.elementClass !== "amenity" && Number.isFinite(def.risk)) rows.push(["Risk", `R${def.risk}`]);
  const dba = Number.isFinite(def.dba_active) ? def.dba_active : va.noiseDb;
  if(Number.isFinite(dba)) rows.push(["Operating noise", `${dba} dBA`]);
  if(Number.isFinite(va.flammability) && va.flammability > 0) rows.push(["Fire hazard", `${va.flammability} / 4`]);
  if(Number.isFinite(va.smellFumes) && va.smellFumes > 0) rows.push(["Fumes", `${va.smellFumes} / 4`]);
  if(def.coverage > 0) rows.push(["Reach", `${def.coverage} ft`]);
  const ppe = Array.isArray(va.ppe) && va.ppe.length ? va.ppe : (Array.isArray(def.ppe) ? def.ppe : []);
  if(ppe.length) rows.push(["PPE", ppe.join(", ")]);
  if(z.included === false) rows.push(["Analysis", "excluded"]);
  if(z.locked) rows.push(["Position", "locked"]);
  document.getElementById("tpRows").innerHTML = rows.map(([k, v]) => `<div class="tp-kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
}
function updateTransformPanelInputs(){ refreshTransformPanel(); }

function wireTransformPanel(){
  document.getElementById("tpClose").addEventListener("click", deselectZone);
  document.getElementById("tpEditInPlan").addEventListener("click", () => editInPlan(state.selectedId));
  // Drag the card by its header; the position sticks for the session.
  const panel = document.getElementById("transformPanel");
  const handle = panel.querySelector(".tp-hdr");
  let drag = null;
  handle.addEventListener("pointerdown", (e)=>{
    if(e.target.closest("button")) return;
    e.preventDefault();
    const r = panel.getBoundingClientRect(), stageR = stageEl.getBoundingClientRect();
    drag = { dx:e.clientX - r.left, dy:e.clientY - r.top, stageL:stageR.left, stageT:stageR.top,
             stageW:stageR.width, stageH:stageR.height, panelW:r.width, panelH:r.height };
    panel.classList.add("dragging");
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointermove", (e)=>{
    if(!drag) return;
    const left = Math.max(0, Math.min(drag.stageW - drag.panelW, e.clientX - drag.dx - drag.stageL));
    const top  = Math.max(0, Math.min(drag.stageH - drag.panelH, e.clientY - drag.dy - drag.stageT));
    panel.style.left = left + "px"; panel.style.top = top + "px"; panel.style.right = "auto";
    state.transformPanelPos = { left, top };
  });
  handle.addEventListener("pointerup", (e)=>{
    if(!drag) return;
    drag = null; panel.classList.remove("dragging");
    handle.releasePointerCapture(e.pointerId);
  });
  // Click on empty stage area deselects.
  stageEl.addEventListener("pointerdown", (e)=>{
    if(e.target === stageEl) deselectZone();
  });
}

/* ------------------------------------------------------------------
   12.8  IMAGE IMPORT (floor plan only — separate from configuration)
   -----------------------------------------------------------------
   Accepts PNG/JPG/SVG/WEBP/GIF and uses it as the stage background.
   For raster formats we measure natural dimensions and update the
   stage aspect ratio to match. SVG is also supported; if dimensions
   are missing, we fall back to the default aspect.

   DXF/DWG: NOT supported natively in-browser. We surface a clear
   message so the user knows to convert first (e.g. via Autodesk
   viewer export, LibreCAD, or a server-side converter).
   ------------------------------------------------------------------ */
function importFloorPlanImage(file){
  const validImage = /^image\/(png|jpe?g|svg\+xml|webp|gif)$/i.test(file.type || "");
  const ext = (file.name.split('.').pop() || "").toLowerCase();
  if(["dxf","dwg"].includes(ext)){
    alert(
      "DXF/DWG files can't be rendered directly in the browser. " +
      "Please export your CAD drawing as PNG, JPG, or SVG and import again.\n\n" +
      "Workflows that work today:\n" +
      "  • Autodesk Viewer → Export as image\n" +
      "  • LibreCAD / QCAD → File → Export → PNG/SVG\n" +
      "  • Inkscape can open SVG exports for clean-up"
    );
    return;
  }
  if(!validImage && !["png","jpg","jpeg","svg","webp","gif"].includes(ext)){
    alert("Unsupported file type. Please use PNG, JPG, SVG, WEBP, or GIF.");
    return;
  }
  const reader = new FileReader();
  reader.onload = (e)=>{
    const dataUrl = e.target.result;
    const probe = new Image();
    probe.onload = ()=>{
      const w = probe.naturalWidth || 1600;
      const h = probe.naturalHeight || 994;
      const payload = { dataUrl, width:w, height:h, filename:file.name, importedAt:new Date().toISOString() };
      openCalibrationModal(payload, /*recalibrate*/ false);
    };
    probe.onerror = ()=>{
      const payload = { dataUrl, width:1600, height:994, filename:file.name, importedAt:new Date().toISOString() };
      openCalibrationModal(payload, /*recalibrate*/ false);
    };
    probe.src = dataUrl;
  };
  reader.onerror = ()=> alert("Could not read the selected image.");
  reader.readAsDataURL(file);
}

function applyFloorPlan(opts){
  // what's on the plan, in feet, so it keeps its real position under the new image / scale
  const _keep = (opts.scale && window.PlanSync && PlanSync.frame()) ? PlanSync.elements().filter(e => !e.structural) : null;
  if(state.defaultStageBg === null){
    state.defaultStageBg = getComputedStyle(stageEl).backgroundImage;
  }
  stageEl.style.backgroundImage = `url('${opts.dataUrl}')`;
  stageEl.style.setProperty("--stage-aspect", `${opts.width} / ${opts.height}`);

  state.imports.floorPlan = {
    filename: opts.filename || "Imported floor plan",
    dataUrl: opts.dataUrl,
    width: opts.width,
    height: opts.height,
    importedAt: opts.importedAt || new Date().toISOString(),
    scale: opts.scale || null,
    // its own IndexedDB key: each floor plan of a project keeps its own image
    idbKey: (typeof newPlanImageKey === "function") ? newPlanImageKey() : undefined,
  };
  if(opts.scale){
    state.scale = {
      pxPerUnit: opts.scale.pxPerUnit,
      unit: opts.scale.unit,
      stageWidthPx: opts.width,
      stageHeightPx: opts.height,
    };
    state.units = opts.scale.unit;
    if(typeof refitElementsToScale === "function") refitElementsToScale();
    if(window.PlanSync){
      PlanSync.sync({ render:false });          // walls / rooms (feet) onto the image's frame
      if(_keep) for(const e of _keep) PlanSync.writeElement({ id:e.id, x:e.x, y:e.y, w:e.w, h:e.h, rot:e.rot });
    }
  }
  refreshStatusBars();
  evaluate();
  render();
  if(window.Plans) Plans.renderPicker();
  // calibrated from inside Edit plan: show the image under the drawing
  if(window.Engine && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()) try{ Engine.render(); Engine.fitView && Engine.fitView(); }catch(e){}
  if(typeof saveAppState === "function") saveAppState();
}

function wireImageImport(){
  const btn = document.getElementById("importImageBtn");
  const input = document.getElementById("importImageInput");
  // Standalone button removed (floor-plan import lives in the Import Project
  // wizard); the hidden input is still used by the wizard.
  if(btn) btn.addEventListener("click", ()=> input.click());
  input.addEventListener("change", e=>{
    const f = e.target.files[0];
    if(f) importFloorPlanImage(f);
    input.value = "";
  });
  // Import Project wizard entry point.
  const projBtn = document.getElementById("importProjectBtn");
  if(projBtn) projBtn.addEventListener("click", startProjectImportWizard);
}
