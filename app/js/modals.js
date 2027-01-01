"use strict";
/* ------------------------------------------------------------------
   12.95  SCALE CALIBRATION MODAL
   -----------------------------------------------------------------
   After importing a floor plan, the user clicks two points on the
   image and enters the real distance + unit. We solve px/unit from
   that and store it as state.scale. The whole UI then displays
   dimensions in those units.
   ------------------------------------------------------------------ */
let calState = null; // {payload, pt1, pt2, recalibrate}

function openCalibrationModal(payload, recalibrate){
  calState = { payload, pt1:null, pt2:null, recalibrate: !!recalibrate };
  const calImg = document.getElementById("calImage");
  // Once the image lays out we can size the SVG overlay to exactly match it.
  calImg.onload = () => { syncCalOverlay(); drawCalOverlay(); };
  calImg.src = payload.dataUrl;
  document.getElementById("calOverlay").innerHTML = "";
  document.getElementById("calConfirm").disabled = true;
  document.getElementById("calStatus").innerHTML = "Click <b>point 1</b> on the image.";
  document.getElementById("calibrationBackdrop").classList.add("open");
  // Pre-select unit from existing setting if any
  if(state.scale && state.scale.unit){
    document.getElementById("calUnit").value = state.scale.unit;
  } else {
    document.getElementById("calUnit").value = state.units || "ft";
  }
}

function closeCalibrationModal(){
  document.getElementById("calibrationBackdrop").classList.remove("open");
  calState = null;
}

/* Size and position the SVG overlay to exactly cover the rendered image
   (which may be aspect-fitted/letterboxed inside the wrapper). Without this,
   the overlay used the wrapper box and click markers drifted vertically. */
function syncCalOverlay(){
  const img  = document.getElementById("calImage");
  const wrap = document.getElementById("calCanvasWrap");
  const svg  = document.getElementById("calOverlay");
  if(!img || !wrap || !svg) return;
  const ir = img.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  svg.style.left   = (ir.left - wr.left) + "px";
  svg.style.top    = (ir.top  - wr.top)  + "px";
  svg.style.width  = ir.width  + "px";
  svg.style.height = ir.height + "px";
  svg.style.right  = "auto";
  svg.style.bottom = "auto";
}

function calCanvasClick(e){
  if(!calState) return;
  const img = document.getElementById("calImage");
  const rect = img.getBoundingClientRect();
  // Coordinates as percent of displayed image area
  const xPct = ((e.clientX - rect.left) / rect.width) * 100;
  const yPct = ((e.clientY - rect.top)  / rect.height) * 100;
  // Ignore clicks that land outside the image (e.g. in the letterbox margin).
  if(xPct < 0 || xPct > 100 || yPct < 0 || yPct > 100) return;
  if(!calState.pt1){
    calState.pt1 = { x:xPct, y:yPct };
    document.getElementById("calStatus").innerHTML = "Click <b>point 2</b> on the image.";
  } else if(!calState.pt2){
    calState.pt2 = { x:xPct, y:yPct };
    document.getElementById("calStatus").innerHTML = "Enter the real distance and click <b>Confirm Scale</b>.";
    document.getElementById("calConfirm").disabled = false;
  } else {
    // Restart
    calState.pt1 = { x:xPct, y:yPct };
    calState.pt2 = null;
    document.getElementById("calConfirm").disabled = true;
    document.getElementById("calStatus").innerHTML = "Click <b>point 2</b> on the image.";
  }
  drawCalOverlay();
}

function drawCalOverlay(){
  const svg = document.getElementById("calOverlay");
  if(!svg || !calState) return;
  syncCalOverlay();   // keep the overlay aligned to the image before drawing
  let html = "";
  const r = 1.2; // viewBox is 100x100 % space
  if(calState.pt1){
    html += `<circle class="cal-point" cx="${calState.pt1.x}" cy="${calState.pt1.y}" r="${r}"/>`;
  }
  if(calState.pt2){
    html += `<circle class="cal-point" cx="${calState.pt2.x}" cy="${calState.pt2.y}" r="${r}"/>`;
    html += `<line class="cal-line" x1="${calState.pt1.x}" y1="${calState.pt1.y}" x2="${calState.pt2.x}" y2="${calState.pt2.y}"/>`;
    const mx = (calState.pt1.x + calState.pt2.x)/2;
    const my = (calState.pt1.y + calState.pt2.y)/2;
    const v = parseFloat(document.getElementById("calDistance").value) || 0;
    const u = document.getElementById("calUnit").value;
    html += `<rect class="cal-label-bg" x="${mx-7}" y="${my-3}" width="14" height="4" rx="0.5"/>`;
    html += `<text class="cal-label" x="${mx}" y="${my+0.5}" text-anchor="middle">${v} ${u}</text>`;
  }
  svg.innerHTML = html;
}

function wireCalibrationModal(){
  document.getElementById("calClose").addEventListener("click", closeCalibrationModal);
  document.getElementById("calibrationBackdrop").addEventListener("click", (e)=>{
    if(e.target.id === "calibrationBackdrop") closeCalibrationModal();
  });
  document.getElementById("calCanvasWrap").addEventListener("click", calCanvasClick);
  // Re-align the overlay if the window resizes while calibrating (points are
  // stored as % of the image, so they stay valid — only the box moves).
  window.addEventListener("resize", ()=>{ if(calState) drawCalOverlay(); });
  document.getElementById("calClear").addEventListener("click", ()=>{
    if(!calState) return;
    calState.pt1 = null; calState.pt2 = null;
    document.getElementById("calConfirm").disabled = true;
    document.getElementById("calStatus").innerHTML = "Click <b>point 1</b> on the image.";
    drawCalOverlay();
  });
  document.getElementById("calDistance").addEventListener("input", drawCalOverlay);
  document.getElementById("calUnit").addEventListener("change", drawCalOverlay);
  document.getElementById("calSkip").addEventListener("click", ()=>{
    if(!calState) return;
    const p = calState.payload;
    // Apply without scale
    applyFloorPlan({ ...p, scale:null });
    closeCalibrationModal();
    _maybeAdvanceProjectImport();
  });
  document.getElementById("calConfirm").addEventListener("click", ()=>{
    if(!calState || !calState.pt1 || !calState.pt2) return;
    const dist = parseFloat(document.getElementById("calDistance").value);
    const unit = document.getElementById("calUnit").value;
    if(!Number.isFinite(dist) || dist <= 0){ alert("Please enter a positive real distance."); return; }
    const p = calState.payload;
    // Convert percent endpoints to pixel coordinates in the original image
    const x1px = (calState.pt1.x/100) * p.width;
    const y1px = (calState.pt1.y/100) * p.height;
    const x2px = (calState.pt2.x/100) * p.width;
    const y2px = (calState.pt2.y/100) * p.height;
    const linePx = Math.hypot(x2px-x1px, y2px-y1px);
    if(linePx < 1){ alert("Line too short to calibrate. Please pick more separated points."); return; }
    const pxPerUnit = linePx / dist;
    applyFloorPlan({ ...p, scale:{ pxPerUnit, unit } });
    closeCalibrationModal();
    _maybeAdvanceProjectImport();
  });
}

// If the Import Project wizard is currently open, refresh the step cards
// after the floor plan / calibration step finishes.
function _maybeAdvanceProjectImport(){
  if(!state.pendingProjectImport) return;
  state.pendingProjectImport = null;
  const bd = document.getElementById("projectImportBackdrop");
  if(bd && bd.classList.contains("open") && typeof _piRefreshCards === "function"){
    _piRefreshCards();
  }
}

/* ------------------------------------------------------------------
   12.9  ELEMENT BUILDER
   -----------------------------------------------------------------
   Defines custom zone types with rich attributes:
     • multi-shape footprint (rectangles + circles in local 0-100 coords)
     • principal axis (front-face) — angle + length
     • operator / maintenance / kickback / material risk zones
       each defined as none, radius, shape, or vector
     • variable attributes (flammability, collateral damage,
       maintenance frequency, noise dB, smell/fumes)
   The builder supports both Create and Edit modes (state.editingId).
   The current built-in feasibility rules target specific zone IDs;
   custom elements render with full overlays but won't trip the
   hardcoded rules until generic risk-based rules are added later.
   ------------------------------------------------------------------ */

// Working draft held outside state.customElements until Save / Update.
// Resets when openElementBuilder() is called.
let ebDraft = null;
let ebStructDraft = null;
let ebAmenityDraft = null;

function blankDraft(){
  return {
    label: "",
    description: "",
    risk: 2,
    operationRisk: 2,
    w: 8, h: 6,
    cat: "",
    beginner: false,
    // Shape coords during EDITING are in absolute % of stage (consistent
    // with how form inputs round-trip through builderInputToPct / Display).
    // saveCustomElement tightens the bounding around the shapes and
    // normalizes everything to local 0-100 of that bounding for storage.
    shapes: [
      { type:"rect", x:0, y:0, w:6, h:4, rotation:0 }
    ],
    principalAxis: { angle: 0, length: 40 },
    operatorFootprints:    [],   // each entry: { type, ...params }
    maintenanceFootprints: [],
    kickbackVectors:       [],
    materialVectors:       [],
    activityZones:         [],   // { type:"margin", ft, fenced, people } or shape / radius in %
    walkable: false,
    water: null,                 // { drain, leak 0–4 }
    docs: [],                    // [{ label, url }]
    variableAttrs: {
      flammability: 2,
      collateralDamage: 2,
      maintenanceFrequency: "weekly",
      noiseDb: 60,
      smellFumes: 1,
      // Required personal protective equipment (array of keys) and any
      // free-text mandatory safety practices. Feed the safety scoring.
      ppe: [],
      safetyPractices: "",
    },
  };
}

/* Builder-screen switching. The modal can be in one of:
     "chooser"    — initial cards (new tool / structural / amenity, or edit existing)
     "tool"       — full tool builder (tabs)
     "structural" — walls/door/floor builder
     "amenity"    — eyewash/fire-ext/etc. builder
*/
function showBuilderScreen(name){
  const map = { chooser:"screenChooser", tool:"screenTool",
                structural:"screenStructural", amenity:"screenAmenity", furniture:"screenFurniture" };
  Object.values(map).forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.style.display = (id === map[name]) ? "block" : "none";
  });
  // Footer button visibility per screen
  const backBtn = document.getElementById("ebBack");
  const saveBtn = document.getElementById("ebSave");
  if(name === "chooser"){
    backBtn.style.display = "none";
    saveBtn.style.display = "none";
    document.getElementById("ebSubtitle").textContent = "Choose what to create or edit";
  } else {
    backBtn.style.display = "inline-block";
    saveBtn.style.display = name === "furniture" ? "none" : "inline-block";   // that screen has its own Create
  }
}

function openElementBuilder(){
  state.editingId = null;
  state.editingType = null;
  ebDraft = null;
  document.getElementById("elementBuilderBackdrop").classList.add("open");
  document.getElementById("ebEditBanner").style.display = "none";
  showBuilderScreen("chooser");
  _chooserScope = null;          // each time: the room selected in Edit plan, else this floor plan
  renderChooserExisting();
}

// Called from chooser to enter the tool builder for a new tool.
function startNewTool(){
  state.editingId = null;
  state.editingType = "tool";
  ebDraft = blankDraft();
  showBuilderScreen("tool");
  document.getElementById("ebEditBanner").style.display = "none";
  document.getElementById("ebSave").textContent = "Add Element";
  document.getElementById("ebSubtitle").textContent = "Create a custom tool / workstation";
  switchBuilderTab("basic");
  loadDraftIntoForm();
  setTimeout(()=> document.getElementById("ebLabel").focus(), 50);
}

function startNewStructural(){
  state.editingId = null;
  state.editingType = "structural";
  ebStructDraft = blankStructuralDraft();
  showBuilderScreen("structural");
  document.getElementById("ebSave").textContent = "Add Structural";
  document.getElementById("ebSubtitle").textContent = "Create walls, floor space, or doors";
  loadStructuralDraftIntoForm();
}

function startNewAmenity(){
  state.editingId = null;
  state.editingType = "amenity";
  ebAmenityDraft = blankAmenityDraft();
  showBuilderScreen("amenity");
  document.getElementById("ebSave").textContent = "Add Safety Item";
  document.getElementById("ebSubtitle").textContent = "Create a safety / amenity item";
  renderAmenitySubtypes();
  loadAmenityDraftIntoForm();
}

function openElementBuilderForEdit(id){
  // Determine which collection it lives in.
  let def = state.customElements.find(d=>d.id===id);
  if(def){ openToolForEdit(def); return; }
  def = state.structuralElements.find(d=>d.id===id);
  if(def){ openStructuralForEdit(def); return; }
  def = state.amenityElements.find(d=>d.id===id);
  if(def){ openAmenityForEdit(def); return; }
  alert("Element not found.");
}

// Normalize legacy singular fields into the new array shape so old
// elements continue to render and edit. Each call returns a fresh array.
function _toArr(legacy, arr){
  const out = Array.isArray(arr) ? arr.map(e => ({...e})) : [];
  if(legacy && legacy.type && legacy.type !== "none") out.unshift({ ...legacy });
  return out;
}

function openToolForEdit(def){
  state.editingId = def.id;
  state.editingType = "tool";
  // Convert stored shapes & risk zones (local 0-100 of bounding) back to
  // absolute coords (% of stage) so the editor form shows real-unit
  // values consistent with what the user typed when creating them.
  // Use the size it is placed at (the plan editor resizes the placement, not
  // def.w/h). A tool with no footprint shapes (library / imported tools) starts
  // from one rectangle of that size, so saving keeps its size.
  const z0 = state.zones[def.id];
  const W = (z0 && z0.w > 0) ? z0.w : (def.w || 0), H = (z0 && z0.h > 0) ? z0.h : (def.h || 0);
  const absShapes = (def.shapes || []).map(sh => _denormShape(sh, W, H));
  if(!absShapes.length && W > 0 && H > 0) absShapes.push({ type:"rect", x:0, y:0, w:W, h:H, rotation:0 });
  const denormArr = arr => (arr || []).map(z => _denormRiskZone(z, W, H));
  ebDraft = JSON.parse(JSON.stringify({
    label: def.label,
    description: def.description || "",
    risk: def.risk, operationRisk: def.operationRisk || 2,
    w: W || def.w, h: H || def.h,
    cat: def.cat || "", beginner: !!def.beginner,
    shapes: absShapes.length ? absShapes : [{type:"rect", x:0, y:0, w:6, h:4, rotation:0}],
    principalAxis: def.principalAxis || {angle:0, length:40},
    operatorFootprints:    denormArr(_toArr(def.operatorFootprint,    def.operatorFootprints)),
    maintenanceFootprints: denormArr(_toArr(def.maintenanceFootprint, def.maintenanceFootprints)),
    kickbackVectors:       denormArr(_toArr(def.kickbackVector,       def.kickbackVectors)),
    materialVectors:       denormArr(_toArr(def.materialVector,       def.materialVectors)),
    activityZones:         denormArr(_toArr(null, def.activityZones)),
    walkable: !!def.walkable,
    water: def.water || null,
    docs: Array.isArray(def.docs) ? def.docs : [],
    variableAttrs: def.variableAttrs || blankDraft().variableAttrs,
    dba_active:    Number.isFinite(def.dba_active)    ? def.dba_active    : null,
    schedule_prob: Number.isFinite(def.schedule_prob) ? def.schedule_prob : null,
  }));
  document.getElementById("elementBuilderBackdrop").classList.add("open");
  showBuilderScreen("tool");
  document.getElementById("ebEditBanner").style.display = "flex";
  document.getElementById("ebSave").textContent = "Update Element";
  document.getElementById("ebSubtitle").textContent = `Editing: ${def.label}`;
  switchBuilderTab("basic");
  loadDraftIntoForm();
}

function openStructuralForEdit(def){
  // Rooms / walls / doors from the Layout Engine are edited there.
  if(def && def.rawDraw && def.rawDraw.source === "engine" && typeof openLayoutEngine === "function"){
    const eb = document.getElementById("elementBuilderBackdrop"); if(eb) eb.classList.remove("open");
    openLayoutEngine({ focus:{ kind:def.rawDraw.engineKind, id:def.rawDraw.engineId } });
    return;
  }
  // Elements drawn in the Floor Plan Builder reopen that editor (it reloads
  // the whole plan, so every piece is editable together).
  if(def && def.rawDraw && def.rawDraw.source === "fpb" && typeof openFpbModal === "function"){
    openFpbModal();
    return;
  }
  // Elements drawn in the classic wall editor are polygons — edit them there.
  if(def && def.rawDraw && typeof openWallDraw === "function"){
    openWallDraw();
    return;
  }
  state.editingId = def.id;
  state.editingType = "structural";
  ebStructDraft = JSON.parse(JSON.stringify({
    label: def.label,
    subtype: def.subtype || "wall",
    shapes: def.shapes || [],
    countWalls: !!def.countWalls,
    doorSwing: def.doorSwing || 90,
    stcOverride: Number.isFinite(def.stcOverride) ? def.stcOverride : null,
  }));
  document.getElementById("elementBuilderBackdrop").classList.add("open");
  showBuilderScreen("structural");
  document.getElementById("ebSave").textContent = "Update Structural";
  document.getElementById("ebSubtitle").textContent = `Editing: ${def.label}`;
  loadStructuralDraftIntoForm();
}

function openAmenityForEdit(def){
  state.editingId = def.id;
  state.editingType = "amenity";
  ebAmenityDraft = JSON.parse(JSON.stringify({
    label: def.label,
    subtype: def.subtype || "first_aid",
    w: def.w || 2, h: def.h || def.w || 2,
    coverage: def.coverage != null ? def.coverage : ((AMENITY_SUBTYPES.find(s => s.id === def.subtype) || {}).coverage || 0),   // a TV / kiosk has none
  }));
  document.getElementById("elementBuilderBackdrop").classList.add("open");
  showBuilderScreen("amenity");
  document.getElementById("ebSave").textContent = "Update Safety Item";
  document.getElementById("ebSubtitle").textContent = `Editing: ${def.label}`;
  renderAmenitySubtypes();
  loadAmenityDraftIntoForm();
}

function closeElementBuilder(){
  document.getElementById("elementBuilderBackdrop").classList.remove("open");
  state.editingId = null;
  state.editingType = null;
  document.dispatchEvent(new CustomEvent("space:builder-closed"));
  // The builder runs inside the plan editor: refresh it, and if an element was
  // just created, let the user click where it goes.
  if(window.Engine && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()){
    const id = _builderPlaceId; _builderPlaceId = null;
    if(typeof Engine.afterBuilder === "function") Engine.afterBuilder(id);
  }
}
// A new element made in the builder isn't dropped in the corner: it waits off
// the plan until the next click in the plan editor places it.
let _builderPlaceId = null;
function _builderCreated(id){
  const def = allZoneDefsAll().find(d => d.id === id);
  if(window.Boe && def){
    Boe.stampNew(def);
    // made from the Equipment list ("Custom item…"): it joins that room's list, not on the plan yet
    if(state.boePendingRoom !== undefined){
      def.boeRoom = state.boePendingRoom || null; delete state.boePendingRoom;
      const z = state.zones[id]; if(z) z.included = false;
      Boe.ensureTag(def);
      if(window.ProjectViews) ProjectViews.refresh();
      return;
    }
  }
  if(!(window.Engine && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen())) return;
  const z = state.zones[id]; if(z) z.included = false;
  _builderPlaceId = id;
}

function switchBuilderTab(name){
  document.querySelectorAll("#screenTool .modal-tab").forEach(t=>{
    t.classList.toggle("active", t.dataset.tab === name);
  });
  document.querySelectorAll("#screenTool .tab-panel").forEach(p=>{
    p.classList.toggle("active", p.dataset.tab === name);
  });
  if(name === "footprint" || name === "zones"){ renderBuilderLegends(); drawShapeCanvas(); }
  if(name === "export") refreshExportTab();
}

/* Element Builder → Export tab. Serializes just the current draft as a
   one-element elements-bundle JSON so it can be imported into another
   project verbatim. */
function refreshExportTab(){
  const preEl = document.getElementById("ebExportPreview");
  const fnEl  = document.getElementById("ebExportFilename");
  if(!preEl || !ebDraft) return;
  readFormIntoDraft();
  const def = buildDefFromDraft(ebDraft, ebDraft._exportId || _ebSlug(ebDraft.label || "element"));
  const bundle = {
    kind: "elements-bundle",
    name: (ebDraft.label || "Element") + " — single-element export",
    generatedAt: new Date().toISOString(),
    elementDefs: [def],
  };
  preEl.textContent = JSON.stringify(bundle, null, 2);
  if(fnEl && !fnEl.value){
    fnEl.value = `element_${_ebSlug(ebDraft.label || "element")}.json`;
  }
}

function _ebSlug(s){
  return String(s || "element").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "element";
}

function _ebExportDownload(){
  const preEl = document.getElementById("ebExportPreview");
  const fnEl  = document.getElementById("ebExportFilename");
  if(!preEl) return;
  refreshExportTab();
  const txt = preEl.textContent || "";
  if(!txt || txt === "—") return;
  const blob = new Blob([txt], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url;
  a.download = (fnEl && fnEl.value.trim()) || `element_${_ebSlug(ebDraft.label || "element")}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(()=>{ URL.revokeObjectURL(url); a.remove(); }, 200);
}

function _ebExportCopy(){
  const preEl = document.getElementById("ebExportPreview");
  if(!preEl) return;
  refreshExportTab();
  const txt = preEl.textContent || "";
  if(!txt || txt === "—") return;
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(txt).then(
      ()=>{ const btn = document.getElementById("ebExportCopy"); if(btn){ const o = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(()=>{ btn.textContent = o; }, 1200); } },
      ()=>{ alert("Could not copy — your browser blocked clipboard access."); }
    );
  } else {
    alert("Clipboard API unavailable in this browser.");
  }
}

/* "Edit existing" shows the elements of the floor plan you're working on (or one
   drawn room on it, or the whole project). Walls / doors / windows drawn in Edit
   plan aren't listed: they're edited there. */
let _chooserScope = null, _chooserQ = "";
function _chooserScopes(){
  const out = [];
  const multi = !!(window.Plans && Plans.multi());
  const fpName = window.Plans ? Plans.nameOf(Plans.activeId()) : "";
  out.push({ v:"plan", t: multi ? `This floor plan: ${fpName}` : "On the plan" });
  const rooms = window.Boe ? Boe.planRooms(window.Plans ? Plans.activeId() : undefined) : [];
  for(const r of rooms) out.push({ v:"room:" + r.id, t:`Room: ${r.name}` });
  out.push({ v:"all", t:"Whole project" });
  return out;
}
// The room selected in Edit plan, if any (the default scope).
// (the selected room, the room of the selected item, else the last room worked in)
function _engineRoomSel(){
  const M = window.Engine && Engine._M; if(!M) return null;
  const s = M.sel;
  if(s && s.kind === "room") return s.id;
  if(s && s.kind === "element" && window.Boe){ const d = Boe.defById(s.id), st = d && Boe.status(d); if(st && st.planRoom) return st.planRoom.id; }
  const here = window.Boe ? Boe.planRooms(window.Plans ? Plans.activeId() : undefined) : [];
  return M.lastRoom && here.some(r => r.id === M.lastRoom) ? M.lastRoom : null;
}
function _inChooserScope(d, scope){
  if(scope === "all") return true;
  if(window.PlanSync && PlanSync.isEngineDef(d)) return false;
  const z = state.zones[d.id], placed = !!(z && z.included !== false);
  const multi = !!(window.Plans && Plans.multi()), act = window.Plans ? Plans.activeId() : null;
  const st = window.Boe && d.elementClass !== "structural" ? Boe.status(d) : null;
  const listFp = () => { const lr = st && st.home, pr = lr && lr.planRoom && Boe.planRoomById(lr.planRoom); return pr ? pr : null; };
  if(scope === "plan"){
    if(placed) return !multi || Plans.planOf(d) === act;
    if(!multi) return true;
    const pr = listFp(); return !!(pr && pr.fp === act);
  }
  if(scope.startsWith("room:")){
    const rid = scope.slice(5);
    if(placed) return !!(st && st.planRoom && st.planRoom.id === rid);
    const pr = listFp(); return !!(pr && pr.id === rid);
  }
  return true;
}
function renderChooserExisting(){
  const listEl = document.getElementById("chooserExistingList");
  if(!listEl) return;
  // scope picker (defaults: the room selected in Edit plan, else this floor plan)
  const sel = document.getElementById("chooserScope"), qEl = document.getElementById("chooserQ");
  const scopes = _chooserScopes();
  const eng = _engineRoomSel();
  if(!_chooserScope || !scopes.some(s => s.v === _chooserScope)) _chooserScope = eng && scopes.some(s => s.v === "room:" + eng) ? "room:" + eng : "plan";
  if(sel){
    sel.innerHTML = scopes.map(s => `<option value="${s.v.replace(/"/g, "&quot;")}">${s.t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</option>`).join("");
    sel.value = _chooserScope;
    if(!sel._wired){ sel._wired = true; sel.addEventListener("change", () => { _chooserScope = sel.value; renderChooserExisting(); }); }
  }
  if(qEl && !qEl._wired){ qEl._wired = true; qEl.addEventListener("input", () => { _chooserQ = qEl.value; renderChooserExisting(); }); }
  const isEng = d => !!(window.PlanSync && PlanSync.isEngineDef(d));
  const everything = []
    .concat(state.customElements.map(d=>({d, type:"tool"})))
    .concat(state.structuralElements.filter(d => !isEng(d)).map(d=>({d, type:"structural"})))
    .concat(state.amenityElements.map(d=>({d, type:"amenity"})));
  const q = String(_chooserQ || "").trim().toLowerCase();
  const all = everything.filter(({d}) => _inChooserScope(d, _chooserScope) &&
    (!q || [d.label, d.short, d.subtype, d.library && d.library.make, d.library && d.library.model].join(" ").toLowerCase().includes(q)));
  const cnt = document.getElementById("chooserCount");
  if(cnt) cnt.textContent = everything.length ? `Showing ${all.length} of ${everything.length} elements in the project` + (_chooserScope !== "all" ? " · walls, doors and windows are edited in Edit plan" : "") : "";
  if(!all.length){
    listEl.innerHTML = `<div class="empty-custom">${everything.length ? "No elements here. Choose “Whole project” to see them all." : "No custom elements yet."}</div>`;
    return;
  }
  listEl.innerHTML = "";
  for(const {d, type} of all){
    const row = document.createElement("div");
    row.className = "custom-list-item";
    const typeTag = d.elementClass === "furniture" ? ((typeof FURNITURE_TYPES !== "undefined" && FURNITURE_TYPES[d.subtype] || {}).label || "Furniture")
                  : type === "tool" ? "Tool" : d.subtype;
    row.innerHTML = `
      <span class="cli-label">${d.label}</span>
      <span class="cli-meta">${typeTag}</span>
      <button class="cli-dup" data-id="${d.id}" title="Create a copy of this element">Duplicate</button>
      <button class="cli-edit" data-id="${d.id}">Edit</button>
      <button class="cli-del" data-id="${d.id}">Remove</button>
    `;
    row.querySelector(".cli-dup").addEventListener("click", ()=> duplicateElement(d.id, type));
    row.querySelector(".cli-edit").addEventListener("click", ()=> d.elementClass === "furniture" ? startFurniture(d) : openElementBuilderForEdit(d.id));
    row.querySelector(".cli-del").addEventListener("click", ()=>{
      if(type === "tool") deleteCustomElement(d.id);
      else if(type === "structural") deleteStructuralElement(d.id);
      else deleteAmenityElement(d.id);
    });
    listEl.appendChild(row);
  }
}

/* ---------- Table, shelf or storage: furniture at any size ----------
   startFurniture()      a new one (from the chooser, or Edit plan's "Table or shelf…")
   startFurniture(def)   edit an existing one (type, size, name, what's stored) */
const FU_PRESETS = {
  table:   [[4,2],[5,2.5],[6,2.5],[6,3],[8,3],[8,4]],
  shelf:   [[3,1.5],[4,1.5],[4,2],[6,2],[8,2]],
  cart:    [[2,1.5],[3,2],[4,2]],
  cabinet: [[3,1.5],[3,2],[4,2]],
  chair:   [[1.5,1.5],[2,2]],
  mat:     [[2,3],[3,3],[3,5],[4,6],[6,6]],
};
let _fuEdit = null, _fuType = "table", _fuSides = ["front","back"];
function _fuUnit(){ return (state.scale && state.scale.unit) === "m" ? "m" : "ft"; }
function _fuToFt(v){ return _fuUnit() === "m" ? v / 0.3048 : v; }
function _fuFromFt(v){ return _fuUnit() === "m" ? +(v * 0.3048).toFixed(2) : +(+v).toFixed(2); }
function _fuAutoName(){
  const lbl = (FURNITURE_TYPES[_fuType] || {}).label || "Table";
  const w = +document.getElementById("fuW").value, d = +document.getElementById("fuD").value;
  return `${lbl} ${w} × ${d} ${_fuUnit()}`;
}
function _fuRender(){
  document.querySelectorAll("#fuType button").forEach(b => { const on = b.dataset.k === _fuType; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  const surf = (FURNITURE_TYPES[_fuType] || {}).surface;
  const mat = _fuType === "mat";
  document.getElementById("fuTypeDesc").textContent = _fuType === "chair" ? "Takes up floor and narrows aisles; it can tuck under a table without counting as an overlap."
    : mat ? "Walkable: an anti-fatigue, VR or play mat. People walk over it and machines can stand on it, so it never blocks aisles, ADA routes or egress."
    : surf ? "Holds benchtop machines (3D printers, desktop lasers, solder stations…): they sit on it without counting as an overlap, and move with it."
    : "Closed storage: blocks the floor, holds no machines.";
  document.getElementById("fuStoreRow").style.display = _fuType === "chair" || mat ? "none" : "";
  document.getElementById("fuZoneRow").style.display = mat ? "none" : "";
  document.getElementById("fuZoneDesc").style.display = mat ? "none" : "";
  document.getElementById("fuActRow").style.display = mat ? "" : "none";
  document.getElementById("fuActDesc").style.display = mat ? "" : "none";
  document.getElementById("fuActUnit").textContent = _fuUnit();
  const actOn = document.getElementById("fuAct").checked;
  ["fuActFt","fuActPpl","fuActFence"].forEach(id => { document.getElementById(id).disabled = !actOn; });
  document.getElementById("fuUnit").textContent = _fuUnit();
  document.getElementById("fuZoneUnit").textContent = _fuUnit();
  document.querySelectorAll("#fuSides button").forEach(b => { const on = _fuSides.includes(b.dataset.side); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  document.getElementById("fuPresets").innerHTML = (FU_PRESETS[_fuType] || []).map(([w, d]) => { const a = _fuFromFt(w), b = _fuFromFt(d);
    return `<button type="button" class="fu-preset" data-w="${a}" data-d="${b}">${a} × ${b}</button>`; }).join("");
  const nm = document.getElementById("fuName"); nm.placeholder = _fuAutoName();
}
function startFurniture(def){
  _fuEdit = def || null;
  _fuType = def ? (def.subtype || "table") : "table";
  state.editingId = def ? def.id : null; state.editingType = "furniture";
  const k = def && def.realUnit === "m" ? 1 / 0.3048 : 1;
  const wFt = def && Number.isFinite(def.wReal) ? def.wReal * k : FU_PRESETS[_fuType][2][0];
  const dFt = def && Number.isFinite(def.hReal) ? def.hReal * k : FU_PRESETS[_fuType][2][1];
  document.getElementById("fuW").value = _fuFromFt(wFt);
  document.getElementById("fuD").value = _fuFromFt(dFt);
  document.getElementById("fuName").value = def ? def.label : "";
  const spec = (def && def.zoneSpec) || (FURNITURE_ZONE_DEFAULTS[_fuType] || { sides:[], depth:2.5 });
  _fuSides = (spec.sides || []).slice();
  document.getElementById("fuZoneD").value = _fuFromFt(spec.depth || 2.5);
  // a mat's activity zone (one "around the item" entry)
  const az = def && Array.isArray(def.activityZones) ? def.activityZones.find(q => q && q.type === "margin") : null;
  document.getElementById("fuAct").checked = !!az;
  document.getElementById("fuActFt").value = _fuFromFt(az ? (+az.ft || 0) : 3);
  document.getElementById("fuActPpl").value = az && az.people != null ? az.people : 1;
  document.getElementById("fuActFence").checked = !!(az && az.fenced);
  document.getElementById("fuStore").innerHTML = STORAGE_LEVELS.map((t, i) => `<option value="${i}">${t}</option>`).join("");
  document.getElementById("fuStore").value = String(def ? Math.min(3, Math.round((def.variableAttrs && def.variableAttrs.flammability) || 0)) : 1);
  document.getElementById("fuQty").value = "1";
  document.getElementById("fuQty").closest(".fu-row").style.display = def ? "none" : "";
  // which equipment-list room: the def's, else the one linked to the room selected in Edit plan
  const rs = window.Boe ? Boe.rooms() : [];
  const eng = _engineRoomSel(), engLr = eng && window.Boe ? Boe.roomByPlan(eng) : null;
  const cur = def ? def.boeRoom : (engLr ? engLr.id : "");
  const fr = document.getElementById("fuRoom");
  fr.innerHTML = `<option value="">Not in a room</option>` + rs.map(r => `<option value="${r.id}">${String(r.name).replace(/&/g,"&amp;").replace(/</g,"&lt;")}</option>`).join("");
  fr.value = cur || "";
  document.getElementById("fuCreate").textContent = def ? "Save" : "Create";
  document.getElementById("fuAfter").textContent = def ? "" : (typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()) ? "Then click on the plan to place it." : "It goes on the equipment list, ready to place.";
  document.getElementById("ebSubtitle").textContent = def ? `Edit ${def.label}` : "Table, shelf or storage";
  const eb = document.getElementById("elementBuilderBackdrop"); if(eb && !eb.classList.contains("open")){ eb.classList.add("open"); document.getElementById("ebEditBanner").style.display = "none"; }
  showBuilderScreen("furniture");
  _fuRender();
}
function _fuSave(){
  const w = _fuToFt(+document.getElementById("fuW").value), dpt = _fuToFt(+document.getElementById("fuD").value);
  if(!(w > 0.2) || !(dpt > 0.2)){ alert("Enter a width and depth larger than 0."); return; }
  const name = document.getElementById("fuName").value.trim() || _fuAutoName();
  const store = _fuType === "chair" ? 0 : +document.getElementById("fuStore").value;
  const roomId = document.getElementById("fuRoom").value || null;
  const qty = Math.max(1, Math.min(50, Math.round(+document.getElementById("fuQty").value || 1)));
  const apply = def => {
    def.elementClass = "furniture"; def.subtype = _fuType;
    def.wReal = +w.toFixed(3); def.hReal = +dpt.toFixed(3); def.realUnit = "ft";
    def.variableAttrs = Object.assign({}, def.variableAttrs, { flammability:store });
    if(window.Boe) def.boeRoom = roomId && Boe.room(roomId) ? roomId : null;
    delete def.surface;                       // the type decides (FURNITURE_TYPES)
    if(_fuType === "mat"){
      // walkable, no usable zone; optionally an activity zone around it (feet, kept when resized)
      def.walkable = true; def.variableAttrs.flammability = 0;
      delete def.zoneSpec; def.operatorFootprints = [];
      if(document.getElementById("fuAct").checked){
        const ft = _fuToFt(+document.getElementById("fuActFt").value), ppl = Math.round(+document.getElementById("fuActPpl").value);
        def.activityZones = [{ type:"margin", ft:+(ft >= 0 ? ft : 0).toFixed(2), fenced:document.getElementById("fuActFence").checked, people:ppl >= 0 ? ppl : 1 }];
      } else delete def.activityZones;
      return;
    }
    delete def.walkable;
    // usable zone: the sides people use, so deep (in feet; regenerated when resized)
    const zd = _fuToFt(+document.getElementById("fuZoneD").value);
    def.zoneSpec = { sides:_fuSides.slice(), depth:+(zd > 0 ? zd : 2.5).toFixed(2) };
    def.operatorFootprints = furnitureZonesFromSpec(def.zoneSpec, w, dpt);
  };
  if(_fuEdit){
    const def = _fuEdit; def.label = name; def.short = name.slice(0, 14);
    { const kf = def.realUnit === "m" ? 1 / 0.3048 : 1;
      if(typeof noteItemResized === "function" && Number.isFinite(def.wReal) && Number.isFinite(def.hReal)) noteItemResized(def, def.wReal * kf, def.hReal * kf, w, dpt); }
    apply(def);
    // resize it where it stands (keeps its centre); on another floor plan it's refit when shown
    const z = state.zones[def.id];
    if(z && z.included !== false && window.PlanSync && (!window.Plans || !Plans.multi() || Plans.planOf(def.id) === Plans.activeId())){
      const e = PlanSync.elements().find(x => x.id === def.id);
      if(e) PlanSync.writeElement({ id:def.id, x:e.x, y:e.y, w, h:dpt, rot:e.rot });
    }
    if(typeof saveAppState === "function") saveAppState();
    if(typeof evaluate === "function") evaluate(); if(typeof render === "function") render();
    if(window.ProjectViews) ProjectViews.refresh();
    _fuEdit = null; state.editingType = null;
    showBuilderScreen("chooser"); renderChooserExisting();
    return;
  }
  const taken = new Set(allZoneDefsAll().map(x => x.id));
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "furniture";
  let first = null;
  for(let i = 0; i < qty; i++){
    let id = "fu_" + slug, n = 2; while(taken.has(id)) id = "fu_" + slug + "_" + (n++);
    taken.add(id);
    const def = { id, label: qty > 1 ? `${name} ${i + 1}` : name, short:name.slice(0, 14), custom:true, risk:0, w:5, h:5, typeId:"fu_" + slug,
                  library:{ generic:true, notInLibrary:true } };
    apply(def);
    if(window.Boe) Boe.stampNew(def);
    state.customElements.push(def);
    state.zones[id] = { x:0, y:0, w:5, h:5, rotation:0, included:false, activeUse:false, locked:false };
    if(window.Boe) Boe.ensureTag(def);
    if(!first) first = id;
  }
  if(typeof refitElementsToScale === "function") refitElementsToScale();
  if(typeof saveAppState === "function") saveAppState();
  if(window.ProjectViews) ProjectViews.refresh();
  // in Edit plan, the next click places the first one; the rest wait in To place
  if(window.Engine && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()) _builderPlaceId = first;
  closeElementBuilder();
  if(typeof evaluate === "function") evaluate(); if(typeof render === "function") render();
}
function wireFurnitureScreen(){
  const t = document.getElementById("fuType"); if(!t) return;
  t.addEventListener("click", e => { const b = e.target.closest("button[data-k]"); if(!b) return;
    const nm = document.getElementById("fuName"), auto = !nm.value.trim() || nm.value.trim() === _fuAutoName();
    _fuType = b.dataset.k;
    const p = (FU_PRESETS[_fuType] || [])[Math.min(2, (FU_PRESETS[_fuType] || []).length - 1)];
    if(p && !_fuEdit){ document.getElementById("fuW").value = _fuFromFt(p[0]); document.getElementById("fuD").value = _fuFromFt(p[1]);
      const sp = FURNITURE_ZONE_DEFAULTS[_fuType]; if(sp){ _fuSides = sp.sides.slice(); document.getElementById("fuZoneD").value = _fuFromFt(sp.depth); } }
    if(auto) nm.value = "";
    _fuRender(); });
  document.getElementById("fuPresets").addEventListener("click", e => { const b = e.target.closest("[data-w]"); if(!b) return;
    document.getElementById("fuW").value = b.dataset.w; document.getElementById("fuD").value = b.dataset.d; _fuRender(); });
  ["fuW","fuD"].forEach(id => document.getElementById(id).addEventListener("input", _fuRender));
  document.getElementById("fuCreate").addEventListener("click", _fuSave);
  document.getElementById("fuAct").addEventListener("change", _fuRender);
  document.getElementById("fuSides").addEventListener("click", e => { const b = e.target.closest("[data-side]"); if(!b) return;
    const s = b.dataset.side; _fuSides = _fuSides.includes(s) ? _fuSides.filter(x => x !== s) : _fuSides.concat(s); _fuRender(); });
}

/* Duplicate a custom element (tool / structural / amenity): deep-clone with a
   fresh id, "(copy)" label, and a small position offset so it's visible. */
function duplicateElement(id, type){
  const coll = type === "tool" ? state.customElements
             : type === "structural" ? state.structuralElements
             : state.amenityElements;
  const def = coll.find(d => d.id === id);
  if(!def) return;
  const copy = JSON.parse(JSON.stringify(def));
  const taken = new Set(allZoneDefsAll().map(x => x.id));
  let base = id + "_copy", n = 2, nid = base;
  while(taken.has(nid)){ nid = base + "_" + n; n++; }
  copy.id = nid;
  copy.label = (def.label || "Element") + " (copy)";
  if(copy.short !== undefined) copy.short = copy.label.slice(0, 10);
  const off = 3;
  // Keep a drawn element's reload geometry consistent with its offset position.
  if(copy.rawDraw && Array.isArray(copy.rawDraw.points)){
    copy.rawDraw.points = copy.rawDraw.points.map(p => ({ x: clamp(p.x + off, 0, 100), y: clamp(p.y + off, 0, 100) }));
  }
  coll.push(copy);
  const z = state.zones[id];
  state.zones[nid] = z
    ? { ...z, x: clamp((z.x||0) + off, 0, 100 - (z.w||0)), y: clamp((z.y||0) + off, 0, 100 - (z.h||0)) }
    : { x:5, y:5, w: copy.w || 8, h: copy.h || 6, rotation:0, included:true, activeUse:false, locked: !!copy.fixed };
  evaluate(); render();
  renderChooserExisting();
  if(typeof saveAppState === "function") saveAppState();
}

/* --- Form ⇄ draft mapping ---
   ebDraft.w and ebDraft.h are stored as % of stage internally. When a
   scale is set we display them in the calibrated real unit (m/ft) and
   convert back on read. updateBuilderUnitLabels() refreshes the inline
   "(unit)" labels so the user knows which unit the input is in. */
function builderDisplayDim(pct, axis){
  return hasScale() ? +pctToUnits(pct, axis).toFixed(2) : +pct.toFixed(2);
}
function builderInputToPct(v, axis){
  if(!Number.isFinite(v)) return 0;
  return hasScale() ? unitsToPct(v, axis) : v;
}
function updateBuilderUnitLabels(){
  const u = unitLabel();
  for(const id of ["ebWUnit","ebHUnit","amWidthUnit","amHeightUnit","amCoverageUnit"]){
    const el = document.getElementById(id);
    if(el) el.textContent = hasScale() ? u : "% of stage";
  }
}

/* Union extent of every "physical" region the element occupies in local
   0..100 coords: footprint shapes + non-vector operator/maintenance/
   kickback/material zones. Vector cones are excluded because they
   extend to infinity (clipped by walls at render time).
   Pass an extents object instead of just shapes so we can capture all
   risk-zone kinds without duplicating the loop. */
function _absorbRect(box, x1, y1, x2, y2){
  if(x1 < box.x1) box.x1 = x1;
  if(y1 < box.y1) box.y1 = y1;
  if(x2 > box.x2) box.x2 = x2;
  if(y2 > box.y2) box.y2 = y2;
}

function _ebFullExtent(draft){
  const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  // 1. Footprint shapes (these set the baseline).
  for(const sh of (draft.shapes || [])){
    if(sh.type === "circle"){
      _absorbRect(box, (sh.x||0)-(sh.radius||0), (sh.y||0)-(sh.radius||0),
                       (sh.x||0)+(sh.radius||0), (sh.y||0)+(sh.radius||0));
    } else {
      _absorbRect(box, sh.x||0, sh.y||0, (sh.x||0)+(sh.w||0), (sh.y||0)+(sh.h||0));
    }
  }
  // 2. Operator / maintenance / kickback / material — radius + shape kinds.
  //    Vectors are skipped (infinite, wall-clipped).
  const zoneArrays = [
    draft.operatorFootprints,
    draft.maintenanceFootprints,
    draft.kickbackVectors,
    draft.materialVectors,
  ];
  for(const arr of zoneArrays){
    if(!Array.isArray(arr)) continue;
    for(const z of arr){
      if(!z || z.type === "vector" || z.type === "none") continue;
      if(z.type === "radius"){
        const r = z.radius || 0;
        _absorbRect(box, 50 - r, 50 - r, 50 + r, 50 + r);
      } else if(z.type === "shape"){
        const ox = z.offsetX || 0, oy = z.offsetY || 0;
        const w = z.w || 0,        h = z.h || 0;
        _absorbRect(box, 50 + ox - w/2, 50 + oy - h/2,
                         50 + ox + w/2, 50 + oy + h/2);
      }
    }
  }
  if(!Number.isFinite(box.x1)) return null;
  return { ...box, w: box.x2 - box.x1, h: box.y2 - box.y1 };
}

// Back-compat: kept for any callers that just want the shapes extent.
function _ebShapesExtent(shapes){
  return _ebFullExtent({ shapes });
}

/* Shape-only extent (no risk zones). Used as the *bounding* at save
   time so the rendered boundary tightly wraps the footprint. Risk zones
   live inside / can extend beyond the bounding — they don't enlarge it. */
function _ebOnlyShapeExtent(shapes){
  if(!shapes || !shapes.length) return null;
  const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for(const sh of shapes){
    if(sh.type === "circle"){
      _absorbRect(box, (sh.x||0)-(sh.radius||0), (sh.y||0)-(sh.radius||0),
                       (sh.x||0)+(sh.radius||0), (sh.y||0)+(sh.radius||0));
    } else {
      _absorbRect(box, sh.x||0, sh.y||0, (sh.x||0)+(sh.w||0), (sh.y||0)+(sh.h||0));
    }
  }
  if(!Number.isFinite(box.x1)) return null;
  return { ...box, w: box.x2 - box.x1, h: box.y2 - box.y1 };
}

/* Re-normalize one shape from absolute coords to local 0-100 of bounding. */
function _normShape(sh, ext){
  if(!ext || ext.w <= 0 || ext.h <= 0) return sh;
  if(sh.type === "circle"){
    return { ...sh,
      x: ((sh.x||0) - ext.x1) / ext.w * 100,
      y: ((sh.y||0) - ext.y1) / ext.h * 100,
      radius: (sh.radius || 0) / Math.min(ext.w, ext.h) * 100,
    };
  }
  return { ...sh,
    x: ((sh.x||0) - ext.x1) / ext.w * 100,
    y: ((sh.y||0) - ext.y1) / ext.h * 100,
    w: (sh.w || 0) / ext.w * 100,
    h: (sh.h || 0) / ext.h * 100,
  };
}

/* Re-normalize one risk-zone entry from absolute coords to local 0-100. */
function _normRiskZone(z, ext){
  if(!ext || ext.w <= 0 || ext.h <= 0) return z;
  const out = {...z};
  if(z.type === "radius"){
    out.radius = (z.radius || 0) / Math.min(ext.w, ext.h) * 100;
  } else if(z.type === "shape"){
    out.w = (z.w || 0) / ext.w * 100;
    out.h = (z.h || 0) / ext.h * 100;
    out.offsetX = (z.offsetX || 0) / ext.w * 100;
    out.offsetY = (z.offsetY || 0) / ext.h * 100;
  } else if(z.type === "vector"){
    out.offsetX = (z.offsetX || 0) / ext.w * 100;
    out.offsetY = (z.offsetY || 0) / ext.h * 100;
  }
  return out;
}

/* Inverse: local 0-100 of bounding (W,H) back to absolute coords.
   Used at openToolForEdit so the form starts with absolute values. */
function _denormShape(sh, W, H){
  if(!W || !H) return sh;
  if(sh.type === "circle"){
    return { ...sh,
      x: (sh.x||0) / 100 * W,
      y: (sh.y||0) / 100 * H,
      radius: (sh.radius || 0) / 100 * Math.min(W, H),
    };
  }
  return { ...sh,
    x: (sh.x||0) / 100 * W,
    y: (sh.y||0) / 100 * H,
    w: (sh.w || 0) / 100 * W,
    h: (sh.h || 0) / 100 * H,
  };
}

function _denormRiskZone(z, W, H){
  if(!W || !H) return z;
  const out = {...z};
  if(z.type === "radius"){
    out.radius = (z.radius || 0) / 100 * Math.min(W, H);
  } else if(z.type === "shape"){
    out.w = (z.w || 0) / 100 * W;
    out.h = (z.h || 0) / 100 * H;
    out.offsetX = (z.offsetX || 0) / 100 * W;
    out.offsetY = (z.offsetY || 0) / 100 * H;
  } else if(z.type === "vector"){
    out.offsetX = (z.offsetX || 0) / 100 * W;
    out.offsetY = (z.offsetY || 0) / 100 * H;
  }
  return out;
}

/* "Current size: 4.5 ft × 3 ft" readout under the Basic tab. */
function updateBuilderSizeReadout(){
  const out = document.getElementById("ebSizeReadoutValue");
  if(!out || !ebDraft) return;
  // Use the shape-only extent — that's what saveCustomElement uses as
  // the bounding, and what the user sees as the boundary on stage.
  const ext = _ebOnlyShapeExtent(ebDraft.shapes);
  if(!ext){ out.textContent = "—"; return; }
  const w = ext.w, h = ext.h;
  const u = unitLabel();
  if(hasScale()){
    out.textContent = `${builderDisplayDim(w,"x").toFixed(2)} × ${builderDisplayDim(h,"y").toFixed(2)} ${u}`;
  } else {
    out.textContent = `${w.toFixed(1)} × ${h.toFixed(1)} ${u}`;
  }
}

/* Editable color+name category picker used by the Element Builder Basic
   tab. Categories live on state.categories so they persist across
   reloads via the autosave snapshot. */
function renderCategoryPicker(){
  const host = document.getElementById("ebCategoryPicker");
  if(!host) return;
  const cats = (state.categories || []);
  const hidden = document.getElementById("ebCat");
  const current = (hidden && hidden.value) || (ebDraft && ebDraft.cat) || "";
  host.innerHTML = "";
  // Chip order doubles as stage-layering order: earlier categories
  // sit underneath, later ones on top. Drag to reorder.
  cats.forEach((c, idx) => {
    const chip = document.createElement("span");
    chip.className = "eb-cat-chip" + (c.id === current ? " selected" : "");
    chip.draggable = true;
    chip.dataset.catId = c.id;
    chip.title = `Drag to reorder — earlier = behind, later = in front (layer ${idx + 1} of ${cats.length})`;
    chip.innerHTML = `<span class="eb-cat-grip" aria-hidden="true">⋮⋮</span><span class="eb-cat-swatch" style="background:${c.color}"></span><span class="eb-cat-name">${c.label}</span><button type="button" class="eb-cat-del" title="Remove this category">×</button>`;
    chip.addEventListener("click", (e)=>{
      if(e.target.closest(".eb-cat-del")) return;
      if(hidden) hidden.value = c.id;
      if(ebDraft) ebDraft.cat = c.id;
      renderCategoryPicker();
    });
    chip.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/cat-id", c.id);
      e.dataTransfer.effectAllowed = "move";
      chip.classList.add("dragging");
    });
    chip.addEventListener("dragend", () => chip.classList.remove("dragging"));
    chip.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      chip.classList.add("drop-target");
    });
    chip.addEventListener("dragleave", () => chip.classList.remove("drop-target"));
    chip.addEventListener("drop", (e) => {
      e.preventDefault();
      chip.classList.remove("drop-target");
      const fromId = e.dataTransfer.getData("text/cat-id");
      if(!fromId || fromId === c.id) return;
      const arr = state.categories;
      const fromIdx = arr.findIndex(x => x.id === fromId);
      const toIdx   = arr.findIndex(x => x.id === c.id);
      if(fromIdx < 0 || toIdx < 0) return;
      const [moved] = arr.splice(fromIdx, 1);
      arr.splice(toIdx, 0, moved);
      renderCategoryPicker();
      if(typeof renderElementsList === "function") renderElementsList();
      if(typeof render === "function") render();
      if(typeof saveAppState === "function") saveAppState();
    });
    chip.querySelector(".eb-cat-del").addEventListener("click", (e)=>{
      e.stopPropagation();
      if(!confirm(`Remove category "${c.label}"? Elements using it will become uncategorized.`)) return;
      state.categories = (state.categories || []).filter(x=>x.id !== c.id);
      // Clear any element def that referenced this category.
      const clear = arr => { for(const d of arr || []) if(d.cat === c.id) delete d.cat; };
      clear(state.customElements); clear(state.structuralElements); clear(state.amenityElements);
      clear(ZONE_DEFS);
      if(ebDraft && ebDraft.cat === c.id) ebDraft.cat = "";
      if(hidden && hidden.value === c.id) hidden.value = "";
      renderCategoryPicker();
      if(typeof renderElementsList === "function") renderElementsList();
      if(typeof saveAppState === "function") saveAppState();
    });
    host.appendChild(chip);
  });
  // "+ Add" inline editor
  const adder = document.createElement("div");
  adder.className = "eb-cat-adder";
  adder.innerHTML = `
    <input type="color" id="ebCatNewColor" value="#5aa9ff" title="Pick a color" />
    <input type="text"  id="ebCatNewLabel" placeholder="New group name" maxlength="32" />
    <button type="button" class="btn ghost" id="ebCatNewAdd">+ Add</button>`;
  host.appendChild(adder);
  document.getElementById("ebCatNewAdd").addEventListener("click", ()=>{
    const label = document.getElementById("ebCatNewLabel").value.trim();
    const color = document.getElementById("ebCatNewColor").value || "#5aa9ff";
    if(!label){ alert("Enter a category name."); return; }
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    let id = slug, n = 2;
    while((state.categories || []).find(c=>c.id === id)){ id = slug + "_" + n; n++; }
    (state.categories = state.categories || []).push({ id, label, color });
    if(hidden) hidden.value = id;
    if(ebDraft) ebDraft.cat = id;
    renderCategoryPicker();
  });
}

function loadDraftIntoForm(){
  if(!ebDraft) return;
  updateBuilderUnitLabels();
  document.getElementById("ebLabel").value = ebDraft.label;
  const descEl = document.getElementById("ebDescription");
  if(descEl) descEl.value = ebDraft.description || "";
  document.getElementById("ebRisk").value = ebDraft.risk;
  document.getElementById("ebOpRisk").value = ebDraft.operationRisk;
  document.getElementById("ebCat").value = ebDraft.cat || "";
  document.getElementById("ebBeginner").value = String(ebDraft.beginner);
  { const wk = document.getElementById("ebWalkable"); if(wk) wk.value = String(!!ebDraft.walkable); }
  { const W = ebDraft.water || {}, lk = document.getElementById("ebLeak"), dr = document.getElementById("ebDrain"), dc = document.getElementById("ebDocs");
    if(lk) lk.value = String(Math.max(0, Math.min(4, +W.leak || 0))); if(dr) dr.checked = !!W.drain;
    if(dc) dc.value = (ebDraft.docs || []).map(x => `${x.label} | ${x.url}`).join("\n"); }
  updateBuilderSizeReadout();
  renderCategoryPicker();
  document.getElementById("ebAxisAngle").value = ebDraft.principalAxis.angle;
  document.getElementById("ebAxisLength").value = ebDraft.principalAxis.length;
  document.getElementById("ebFlam").value = ebDraft.variableAttrs.flammability;
  document.getElementById("ebCollat").value = ebDraft.variableAttrs.collateralDamage;
  document.getElementById("ebMaintFreq").value = ebDraft.variableAttrs.maintenanceFrequency;
  document.getElementById("ebNoise").value = ebDraft.variableAttrs.noiseDb;
  document.getElementById("ebSmell").value = ebDraft.variableAttrs.smellFumes;
  // PPE / safety practices.
  const _ppe = Array.isArray(ebDraft.variableAttrs.ppe) ? ebDraft.variableAttrs.ppe : [];
  document.querySelectorAll(".eb-ppe-cb").forEach(cb => { cb.checked = _ppe.includes(cb.dataset.ppe); });
  const _sp = document.getElementById("ebSafetyPractices");
  if(_sp) _sp.value = ebDraft.variableAttrs.safetyPractices || "";
  // Noise source: the operating dBA is the same "Operating Noise" field in
  // Variable Attributes (ebNoise); only schedule probability is separate.
  document.getElementById("ebSchedProb").value = (ebDraft.schedule_prob !== undefined && ebDraft.schedule_prob !== null) ? ebDraft.schedule_prob : "";
  updateBuilderPreview();
  renderShapeList();
  renderRiskZoneEditor("operator");
  renderRiskZoneEditor("maintenance");
  renderRiskZoneEditor("activity");
  renderRiskZoneEditor("kickback");
  renderRiskZoneEditor("material");
  drawShapeCanvas();
}

function readFormIntoDraft(){
  if(!ebDraft) return;
  ebDraft.label = document.getElementById("ebLabel").value.trim();
  const descEl2 = document.getElementById("ebDescription");
  ebDraft.description = descEl2 ? descEl2.value.trim() : "";
  ebDraft.risk = parseInt(document.getElementById("ebRisk").value, 10);
  ebDraft.operationRisk = parseInt(document.getElementById("ebOpRisk").value, 10);
  // ebW / ebH are gone — w/h is derived from the union extent of the
  // footprint shapes during saveCustomElement. updateBuilderSizeReadout()
  // shows the live derived size on the Basic tab.
  ebDraft.cat = document.getElementById("ebCat").value || "";
  ebDraft.beginner = document.getElementById("ebBeginner").value === "true";
  { const wk = document.getElementById("ebWalkable"); if(wk) ebDraft.walkable = wk.value === "true"; }
  { const lk = document.getElementById("ebLeak"), dr = document.getElementById("ebDrain"), dc = document.getElementById("ebDocs");
    const leak = lk ? +lk.value || 0 : 0, drain = !!(dr && dr.checked);
    ebDraft.water = (leak || drain) ? { drain, leak } : null;
    if(dc) ebDraft.docs = dc.value.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.split("|"); const url = (m.length > 1 ? m.slice(1).join("|") : m[0]).trim();
      return /^https?:\/\//i.test(url) ? { label:(m.length > 1 ? m[0].trim() : "Documentation") || "Documentation", url } : null; }).filter(Boolean); }
  ebDraft.principalAxis.angle = parseFloat(document.getElementById("ebAxisAngle").value) || 0;
  ebDraft.principalAxis.length = parseFloat(document.getElementById("ebAxisLength").value) || 0;
  ebDraft.variableAttrs.flammability = parseInt(document.getElementById("ebFlam").value, 10);
  ebDraft.variableAttrs.collateralDamage = parseInt(document.getElementById("ebCollat").value, 10);
  ebDraft.variableAttrs.maintenanceFrequency = document.getElementById("ebMaintFreq").value;
  ebDraft.variableAttrs.noiseDb = parseFloat(document.getElementById("ebNoise").value) || 0;
  ebDraft.variableAttrs.smellFumes = parseInt(document.getElementById("ebSmell").value, 10);
  // PPE / safety practices.
  ebDraft.variableAttrs.ppe = Array.from(document.querySelectorAll(".eb-ppe-cb"))
    .filter(cb => cb.checked).map(cb => cb.dataset.ppe);
  const _spIn = document.getElementById("ebSafetyPractices");
  ebDraft.variableAttrs.safetyPractices = _spIn ? _spIn.value.trim() : "";
  // Noise source: operating dBA = the Operating Noise field (variableAttrs.noiseDb).
  const probRaw = document.getElementById("ebSchedProb").value.trim();
  ebDraft.schedule_prob = probRaw === "" ? null : Math.max(0, Math.min(1, parseFloat(probRaw)));
}

function updateBuilderPreview(){
  const risk = parseInt(document.getElementById("ebRisk").value, 10) || 0;
  const sw = document.getElementById("ebPreviewSw");
  const txt = document.getElementById("ebPreviewTxt");
  const c = riskSwatchColor({risk});
  sw.style.background = c.bg;
  sw.style.borderColor = c.border;
  txt.textContent = `Display Risk ${risk} — ${RISK_TAGS[risk] || "—"}`;
}

/* --- Shape list editor (tab 2) --- */
/* Element Builder shape coords are now CENTERED — the user enters the
   shape's CENTER (cx, cy) relative to the element's center (0,0 = middle).
   We continue to store top-left-anchored coords internally so the render
   pipeline doesn't change. */
function _shapeCenter(sh){
  if(sh.type === "circle") return { cx: (sh.x||0) - 50, cy: (sh.y||0) - 50 };
  return { cx: ((sh.x||0) + (sh.w||0)/2) - 50, cy: ((sh.y||0) + (sh.h||0)/2) - 50 };
}
function _setShapeCenterX(sh, cx){
  if(sh.type === "circle") sh.x = cx + 50;
  else sh.x = (cx + 50) - (sh.w||0)/2;
}
function _setShapeCenterY(sh, cy){
  if(sh.type === "circle") sh.y = cy + 50;
  else sh.y = (cy + 50) - (sh.h||0)/2;
}

function renderShapeList(){
  const listEl = document.getElementById("ebShapeList");
  listEl.innerHTML = "";
  // When the floor plan has a scale, show every shape coord in real units
  // (ft/m). Otherwise stay in local 0..100 percent of the bounding box.
  const u = unitLabel();
  // Per-axis conversion: X-axis fields (Cx, W, radius) use stage-width
  // pixels-per-unit; Y-axis fields (Cy, H) use stage-height. Without
  // this split, 4 ft × 4 ft renders as a rectangle on non-square stages.
  const dvx = v => +(builderDisplayDim(v, "x")).toFixed(2);
  const dvy = v => +(builderDisplayDim(v, "y")).toFixed(2);
  const ivx = v => builderInputToPct(parseFloat(v), "x");
  const ivy = v => builderInputToPct(parseFloat(v), "y");
  const hdr = document.querySelector('#screenTool .shape-row-headers');
  if(hdr){
    hdr.innerHTML = `<div>Type</div><div>Cx (${u})</div><div>Cy (${u})</div><div>W / R (${u})</div><div>H (${u})</div><div></div>`;
  }
  ebDraft.shapes.forEach((sh, i)=>{
    const row = document.createElement("div");
    row.className = "shape-row";
    const c = _shapeCenter(sh);
    if(sh.type === "rect"){
      row.innerHTML = `
        <select data-idx="${i}" data-key="type">
          <option value="rect" selected>Rect</option>
          <option value="circle">Circle</option>
        </select>
        <input type="number" step="0.5" value="${dvx(c.cx)}" data-idx="${i}" data-key="cx" title="Center X (0 = element center)" />
        <input type="number" step="0.5" value="${dvy(c.cy)}" data-idx="${i}" data-key="cy" title="Center Y (0 = element center)" />
        <input type="number" min="0.1" step="0.5" value="${dvx(sh.w)}" data-idx="${i}" data-key="w" />
        <input type="number" min="0.1" step="0.5" value="${dvy(sh.h)}" data-idx="${i}" data-key="h" />
        <button class="sr-del" data-idx="${i}" title="Remove">×</button>
      `;
    } else {
      row.innerHTML = `
        <select data-idx="${i}" data-key="type">
          <option value="rect">Rect</option>
          <option value="circle" selected>Circle</option>
        </select>
        <input type="number" step="0.5" value="${dvx(c.cx)}" data-idx="${i}" data-key="cx" title="Center X (0 = element center)" />
        <input type="number" step="0.5" value="${dvy(c.cy)}" data-idx="${i}" data-key="cy" title="Center Y (0 = element center)" />
        <input type="number" min="0.1" step="0.5" value="${dvx(sh.radius)}" data-idx="${i}" data-key="radius" title="Radius" />
        <span class="sr-label" style="text-align:center;align-self:center">—</span>
        <button class="sr-del" data-idx="${i}" title="Remove">×</button>
      `;
    }
    listEl.appendChild(row);
  });
  listEl.querySelectorAll("input,select").forEach(inp=>{
    inp.addEventListener("input", e=>{
      const idx = parseInt(e.target.dataset.idx, 10);
      const key = e.target.dataset.key;
      const sh = ebDraft.shapes[idx];
      if(key === "type"){
        // Preserve the shape's center when converting between rect and circle.
        const c = _shapeCenter(sh);
        if(e.target.value === "circle"){
          ebDraft.shapes[idx] = { type:"circle",
            x: c.cx + 50, y: c.cy + 50,
            radius: Math.min(sh.w||20, sh.h||20)/2 };
        } else {
          const w = (sh.radius||10)*2, h = (sh.radius||10)*2;
          ebDraft.shapes[idx] = { type:"rect",
            x: (c.cx + 50) - w/2, y: (c.cy + 50) - h/2,
            w, h, rotation: 0 };
        }
        renderShapeList();
      } else if(key === "cx"){
        _setShapeCenterX(sh, ivx(e.target.value));
      } else if(key === "cy"){
        _setShapeCenterY(sh, ivy(e.target.value));
      } else if(key === "h"){
        sh.h = ivy(e.target.value);
      } else {
        // w, radius — X-axis
        sh[key] = ivx(e.target.value);
      }
      drawShapeCanvas();
    });
  });
  listEl.querySelectorAll(".sr-del").forEach(b=>{
    b.addEventListener("click", e=>{
      const idx = parseInt(e.currentTarget.dataset.idx, 10);
      ebDraft.shapes.splice(idx, 1);
      renderShapeList();
      drawShapeCanvas();
    });
  });
}

/* --- Risk-zone editor (tab 3) --- maps zone-kind → draft array. */
const RISK_ZONE_ARRAY_KEYS = {
  operator:    "operatorFootprints",
  maintenance: "maintenanceFootprints",
  kickback:    "kickbackVectors",
  material:    "materialVectors",
  activity:    "activityZones",
};

// Default type per zone. Material loading is a BOUNDED footprint (a staging
// clearance area) like operator/maintenance — not an infinite "vector" cone,
// which read as the tool's boundary and swept oddly on rotation. Kickback
// stays a vector (a hazard that travels until it hits a wall).
const RISK_ZONE_DEFAULT_TYPE = {
  operator:    "radius",
  maintenance: "shape",
  kickback:    "vector",
  material:    "shape",
  activity:    "margin",
};

// Activity zones keep their own settings (fenced, people inside) across type changes.
const _actExtra = e => ({ fenced: !!(e && e.fenced), people: e && e.people != null ? e.people : 1 });
// "Around the item" distance is stored in feet; shown in the plan's unit.
const _ftUnit = () => (state.scale && state.scale.unit === "m") ? "m" : "ft";
const _ftShow = ft => _ftUnit() === "m" ? +(ft * 0.3048).toFixed(2) : +(+ft).toFixed(2);
const _ftRead = v => _ftUnit() === "m" ? v / 0.3048 : v;
function _rzNewEntry(zone){
  if(zone === "activity") return { type:"margin", ft: 2, fenced:false, people:1 };
  const t = RISK_ZONE_DEFAULT_TYPE[zone] || "radius";
  if(t === "radius") return { type:"radius", radius: 15 };
  if(t === "shape")  return { type:"shape",  w: 20, h: 15, offsetX: 0, offsetY: 0 };
  return { type:"vector", angle: 0, angleSpread: 12, offsetX: 0, offsetY: 0 };
}

function _rzEntryHTML(zone, entry, i){
  const u = unitLabel();
  const allowed = (zone === "kickback")
    ? ["vector","radius","shape"]   // kickback is a travelling hazard → vector first
    : (zone === "activity") ? ["margin","shape","radius"]   // an area, never a cone
    : ["radius","shape","vector"];  // operator / maintenance / material → footprints first
  const typeOpts = allowed.map(t =>
    `<option value="${t}"${entry.type === t ? " selected" : ""}>${
      t === "radius" ? "Radius" : t === "shape" ? "Rectangle" : t === "margin" ? "Around the item" : "Vector"
    }</option>`).join("");

  let params = "";
  if(entry.type === "margin"){
    params = `
      <div class="rz-field"><label>Beyond the item (${_ftUnit()})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="ft" min="0" step="0.5" value="${_ftShow(entry.ft || 0)}" title="0 = the item's own footprint" /></div>`;
  } else if(entry.type === "radius"){
    params = `
      <div class="rz-field"><label>Radius (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="radius" min="0" step="0.5" value="${displayValue(entry.radius ?? 15, "x")}" /></div>`;
  } else if(entry.type === "shape"){
    // Migrate legacy `offset` to offsetX/offsetY once.
    if(entry.offsetX === undefined && entry.offset !== undefined){
      const angRad = ((ebDraft.principalAxis && ebDraft.principalAxis.angle) || 0) * Math.PI/180;
      entry.offsetX = Math.cos(angRad) * entry.offset;
      entry.offsetY = Math.sin(angRad) * entry.offset;
      delete entry.offset;
    }
    params = `
      <div class="rz-field"><label>Width (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="w" min="0" step="0.5" value="${displayValue(entry.w ?? 20, "x")}" /></div>
      <div class="rz-field"><label>Height (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="h" min="0" step="0.5" value="${displayValue(entry.h ?? 15, "y")}" /></div>
      <div class="rz-field"><label>Offset X (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="offsetX" step="0.5" value="${displayValue(entry.offsetX ?? 0, "x")}" /></div>
      <div class="rz-field"><label>Offset Y (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="offsetY" step="0.5" value="${displayValue(entry.offsetY ?? 0, "y")}" /></div>`;
  } else if(entry.type === "vector"){
    const spread = entry.angleSpread !== undefined ? entry.angleSpread : 12;
    const angle  = entry.angle !== undefined ? entry.angle : 0;
    const offX   = entry.offsetX !== undefined ? entry.offsetX : 0;
    const offY   = entry.offsetY !== undefined ? entry.offsetY : 0;
    params = `
      <div class="rz-field"><label>Angle (° from axis)</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="angle" min="-180" max="180" step="5" value="${angle}" /></div>
      <div class="rz-field"><label>Spread (° each side)</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="angleSpread" min="0" max="89" step="1" value="${spread}" /></div>
      <div class="rz-field"><label>Offset X (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="offsetX" step="0.5" value="${displayValue(offX, "x")}" /></div>
      <div class="rz-field"><label>Offset Y (${u})</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="offsetY" step="0.5" value="${displayValue(offY, "y")}" /></div>`;
  }

  if(zone === "activity") params += `
      <div class="rz-field"><label>People inside</label>
        <input type="number" data-z="${zone}" data-i="${i}" data-k="people" min="0" step="1" value="${entry.people != null ? entry.people : 1}" /></div>
      <div class="rz-field"><label><input type="checkbox" class="rz-fenced" data-z="${zone}" data-i="${i}"${entry.fenced ? " checked" : ""} /> Fenced</label></div>`;
  return `
    <div class="rz-entry" data-z="${zone}" data-i="${i}">
      <div class="rz-entry-hdr">
        <span class="rz-entry-label">#${i + 1}</span>
        <select class="rz-entry-type" data-z="${zone}" data-i="${i}">${typeOpts}</select>
        <button type="button" class="rz-entry-del" data-z="${zone}" data-i="${i}" title="Remove this entry">×</button>
      </div>
      <div class="rz-params-grid">${params}</div>
    </div>`;
}

function renderRiskZoneEditor(zone){
  const draftKey = RISK_ZONE_ARRAY_KEYS[zone];
  if(!ebDraft[draftKey]) ebDraft[draftKey] = [];
  const arr = ebDraft[draftKey];
  const paramsEl = document.querySelector(`.rz-params[data-zone-params="${zone}"]`);
  if(!paramsEl) return;

  if(!arr.length){
    paramsEl.innerHTML = `<div class="rz-empty">None. Click <b>+ Add</b> above to create one.</div>`;
    return;
  }
  paramsEl.innerHTML = arr.map((e, i) => _rzEntryHTML(zone, e, i)).join("");

  // Field inputs — update the matching entry.
  paramsEl.querySelectorAll("input[data-i]").forEach(inp=>{
    inp.addEventListener("input", e=>{
      const i = parseInt(e.target.dataset.i, 10);
      const k = e.target.dataset.k;
      const entry = ebDraft[draftKey][i];
      if(!entry) return;
      const raw = parseFloat(e.target.value);
      if(!Number.isFinite(raw)) return;
      if(k === "angle" || k === "angleSpread") entry[k] = raw;
      else if(k === "ft") entry.ft = Math.max(0, +_ftRead(raw).toFixed(3));
      else if(k === "people") entry.people = Math.max(0, Math.round(raw));
      else {
        // Per-axis: H / Cy / offsetY use Y-axis; W / Cx / offsetX /
        // radius use X-axis. Without the split, square inputs render as
        // rectangles on a non-square stage.
        const axis = (k === "h" || k === "cy" || k === "offsetY") ? "y" : "x";
        entry[k] = builderInputToPct(raw, axis);
      }
      drawShapeCanvas();
    });
  });

  paramsEl.querySelectorAll(".rz-fenced").forEach(cb=>{
    cb.addEventListener("change", e=>{
      const entry = ebDraft[draftKey][parseInt(e.target.dataset.i, 10)];
      if(entry){ entry.fenced = !!e.target.checked; drawShapeCanvas(); }
    });
  });

  // Type select per entry → reseed defaults for the new type.
  paramsEl.querySelectorAll(".rz-entry-type").forEach(sel=>{
    sel.addEventListener("change", e=>{
      const i = parseInt(e.target.dataset.i, 10);
      const newType = e.target.value;
      // Replace with a fresh entry of the new type (activity zones keep fenced / people).
      const keep = zone === "activity" ? _actExtra(ebDraft[draftKey][i]) : {};
      ebDraft[draftKey][i] = Object.assign((() => {
        if(newType === "margin") return { type:"margin", ft: 2 };
        if(newType === "radius") return { type:"radius", radius: 15 };
        if(newType === "shape")  return { type:"shape",  w: 20, h: 15, offsetX: 0, offsetY: 0 };
        return { type:"vector", angle: 0, angleSpread: 12, offsetX: 0, offsetY: 0 };
      })(), keep);
      renderRiskZoneEditor(zone);
      drawShapeCanvas();
    });
  });

  // Delete buttons.
  paramsEl.querySelectorAll(".rz-entry-del").forEach(btn=>{
    btn.addEventListener("click", e=>{
      const i = parseInt(e.target.dataset.i, 10);
      ebDraft[draftKey].splice(i, 1);
      renderRiskZoneEditor(zone);
      drawShapeCanvas();
    });
  });
}

/* Helpers: convert a stored % value to displayed real-units value
   and vice versa. When no scale is set, identity. Used by risk-zone
   inputs so the field labels match what the user reads. */
function displayValue(pct, axis){
  if(!hasScale()) return +(+pct).toFixed(2);
  return +(pctToUnits(pct, axis || 'x')).toFixed(2);
}
function inputValue(displayed){
  if(!hasScale()) return +displayed;
  return +(unitsToPct(displayed, 'x'));
}

/* --- Live preview canvas inside the builder --- */
// Layers in the preview: each can be shown / hidden from the legend under it,
// so the element's zones can be read one at a time or all overlaid. The reach
// rings use the same radii as the simulations and the plan editor's Layers.
const EB_LAYERS = [
  ["fp",    "Footprint",          "rgba(122,160,255,.55)"],
  ["axis",  "Principal axis",     "#f5d76e"],
  ["op",    "Operator",           "rgba(58,167,118,.8)"],
  ["mt",    "Maintenance",        "rgba(122,160,255,.8)"],
  ["kb",    "Kickback",           "#ff5e6e"],
  ["mat",   "Material loading",   "#e8a83b"],
  ["act",   "Activity zone",      "rgba(130,90,220,.85)"],
  ["noise", "Noise ≥ 85 dBA",     "#8a5cf6"],
  ["fire",  "Fire hazard reach",  "#e0663a"],
  ["fumes", "Fumes reach",        "#b58a00"],
];
const _ebLayerOn = { fp:true, axis:true, op:true, mt:true, kb:true, mat:true, act:true, noise:false, fire:false, fumes:false };
function renderBuilderLegends(){
  document.querySelectorAll("[data-eb-legend]").forEach(host => {
    host.innerHTML = EB_LAYERS.map(([k, lbl, col]) =>
      `<label class="eb-lg"><input type="checkbox" data-eb-layer="${k}" ${_ebLayerOn[k] ? "checked" : ""}><span class="eb-lg-sw" style="background:${col}"></span>${lbl}</label>`).join("") +
      (hasScale() ? "" : `<div class="eb-lg-note">Reach rings need a scaled plan.</div>`);
    if(!host._wired){ host._wired = true;
      host.addEventListener("change", e => { const k = e.target && e.target.dataset.ebLayer; if(!k) return;
        _ebLayerOn[k] = e.target.checked; renderBuilderLegends(); drawShapeCanvas(); }); }
  });
}
// Reach rings (plan units) from the Variable Attributes tab.
function _ebReachRings(){
  const out = [], num = id => { const el = document.getElementById(id); const v = el ? parseFloat(el.value) : NaN; return Number.isFinite(v) ? v : null; };
  const ft2u = ft => (state.scale && state.scale.unit === "m") ? ft * 0.3048 : ft;
  const dba = num("ebNoise"), flam = num("ebFlam"), fum = num("ebSmell");
  if(_ebLayerOn.noise && dba != null && dba > 85) out.push({ k:"noise", r: ft2u(3.2808 * Math.pow(10, (dba - 85) / 20)), col:"#8a5cf6", lbl:`85 dBA` });
  if(_ebLayerOn.fire  && flam > 0) out.push({ k:"fire",  r: 6 + 6 * flam, col:"#e0663a", lbl:`fire hazard` });
  if(_ebLayerOn.fumes && fum > 0)  out.push({ k:"fumes", r: 7 + 8 * fum,  col:"#b58a00", lbl:`fumes` });
  return out;
}
function drawShapeCanvas(){
  // Draw to both the Footprint tab canvas and the Zones tab canvas
  // so both stay in sync as the user edits.
  if(!ebDraft) return;
  drawShapeCanvasInto("ebCanvasGrid", "ebCanvasContent", "");
  drawShapeCanvasInto("ebCanvasGridZ", "ebCanvasContentZ", "Z");
  updateBuilderSizeReadout();
}

function drawShapeCanvasInto(gridId, contentId, suffix){
  const content = document.getElementById(contentId);
  const grid = document.getElementById(gridId);
  if(!content || !grid) return;

  // The draft stores everything in % of the stage, per axis. On a non-square
  // plan 1 % across ≠ 1 % down, so the preview converts y to x-% (× K) and
  // draws in true proportions: a 6 × 4 ft saw looks 6 × 4, rotations happen
  // in real space (like the scoring), and reach rings are round.
  const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
  const K = (du && du.w > 0 && du.h > 0) ? du.h / du.w : 1;
  const Y = v => v * K, f = v => (+v).toFixed(3);
  const shapes = ebDraft.shapes || [];
  const ext = _ebOnlyShapeExtent(shapes) || { x1:40, y1:40, x2:60, y2:60, w:20, h:20 };
  const cx0 = ext.x1 + ext.w / 2, cy0 = ext.y1 + ext.h / 2, cyK = Y(cy0);
  const ang = (ebDraft.principalAxis && ebDraft.principalAxis.angle) || 0;
  const angRad = ang * Math.PI / 180;
  const mWH = Math.min(ext.w, ext.h) || 1;
  // Radius zones / circles scale with the element's footprint on each axis
  // (as the plan and the scoring draw them).
  const radXY = r => ({ rx: r * ext.w / mWH, ry: Y(r * ext.h / mWH) });

  // extent of everything drawn, in preview units (x-%, y×K)
  let minX = ext.x1, minY = Y(ext.y1), maxX = ext.x2, maxY = Y(ext.y2);
  const expand = (x, y) => { if(x<minX)minX=x; if(y<minY)minY=y; if(x>maxX)maxX=x; if(y>maxY)maxY=y; };

  // 1) footprint shapes
  let inner = "";
  if(_ebLayerOn.fp) shapes.forEach(sh=>{
    if(sh.type === "rect"){
      inner += `<rect class="footprint-shape" x="${f(sh.x)}" y="${f(Y(sh.y))}" width="${f(sh.w)}" height="${f(Y(sh.h))}"${sh.rotation?` transform="rotate(${sh.rotation} ${f(sh.x+sh.w/2)} ${f(Y(sh.y+sh.h/2))})"`:""}/>`;
    } else if(sh.type === "circle"){
      const r = sh.radius || 0;
      inner += `<ellipse class="footprint-shape" cx="${f(sh.x)}" cy="${f(Y(sh.y))}" rx="${f(r)}" ry="${f(Y(r))}"/>`;
    } else if(sh.type === "polygon"){
      inner += `<polygon class="footprint-shape" points="${(sh.points||[]).map(p=>f(p.x)+","+f(Y(p.y))).join(" ")}"/>`;
    }
  });

  // 2) risk zones — centered on the element center
  function rzSVG(z, cls){
    if(!z || z.type === "none") return "";
    if(z.type === "radius"){
      const { rx, ry } = radXY(z.radius || 5);
      expand(cx0 - rx, cyK - ry); expand(cx0 + rx, cyK + ry);
      return `<ellipse class="${cls}" cx="${f(cx0)}" cy="${f(cyK)}" rx="${f(rx)}" ry="${f(ry)}"/>`;
    }
    const ox = z.offsetX !== undefined ? z.offsetX : (z.offset !== undefined ? Math.cos(angRad)*z.offset : 0);
    const oy = z.offsetY !== undefined ? z.offsetY : (z.offset !== undefined ? Math.sin(angRad)*z.offset : 0);
    const zx = cx0 + ox, zy = Y(cy0 + oy);
    if(z.type === "shape"){
      const w = z.w || 10, h = Y(z.h || 8);
      const c = Math.cos(angRad), s = Math.sin(angRad);
      for(const [dx, dy] of [[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]]) expand(zx + dx*c - dy*s, zy + dx*s + dy*c);
      return `<rect class="${cls}" x="${f(zx - w/2)}" y="${f(zy - h/2)}" width="${f(w)}" height="${f(h)}" transform="rotate(${ang} ${f(zx)} ${f(zy)})"/>`;
    }
    if(z.type === "vector"){
      const spread = (z.angleSpread !== undefined ? z.angleSpread : 12) * Math.PI / 180;
      const dir = angRad + (z.angle || 0) * Math.PI / 180;
      const L = Math.max(ext.w, Y(ext.h)) * 1.1;   // readable cone length (walls clip it on the plan)
      const tip = a => ({ x: zx + Math.cos(a) * L, y: zy + Math.sin(a) * L });
      const t1 = tip(dir - spread), t2 = tip(dir + spread);
      return `<polygon class="${cls}" points="${f(zx)},${f(zy)} ${f(t1.x)},${f(t1.y)} ${f(t2.x)},${f(t2.y)}"/>`;
    }
    return "";
  }
  if(_ebLayerOn.mt)  for(const e of (ebDraft.maintenanceFootprints || [])) inner += rzSVG(e, "mt-zone");
  if(_ebLayerOn.mat) for(const e of (ebDraft.materialVectors       || [])) inner += rzSVG(e, "mat-vector");
  if(_ebLayerOn.op)  for(const e of (ebDraft.operatorFootprints    || [])) inner += rzSVG(e, "op-zone");
  if(_ebLayerOn.kb)  for(const e of (ebDraft.kickbackVectors       || [])) inner += rzSVG(e, "kb-vector");
  if(_ebLayerOn.act) for(const e of (ebDraft.activityZones         || [])){
    const cls = "act-zone" + (e.fenced ? " fenced" : "");
    if(e.type !== "margin"){ inner += rzSVG(e, cls); continue; }
    // N ft beyond the footprint on every side (no scale: drawn as 0)
    const mU = (Math.max(0, +e.ft || 0)) * ((state.scale && state.scale.unit === "m") ? 0.3048 : 1);
    const mx = hasScale() ? unitsToPct(mU, "x") : 0, my = hasScale() ? Y(unitsToPct(mU, "y")) : 0;
    const x1 = ext.x1 - mx, y1 = Y(ext.y1) - my, w = ext.w + 2 * mx, h = Y(ext.h) + 2 * my;
    expand(x1, y1); expand(x1 + w, y1 + h);
    inner += `<rect class="${cls}" x="${f(x1)}" y="${f(y1)}" width="${f(w)}" height="${f(h)}"/>`;
  }

  // 2b) reach rings (noise / fire / fumes), same radii as the simulations
  const rings = hasScale() ? _ebReachRings() : [];
  for(const g of rings){
    const r = unitsToPct(g.r, "x"); if(!(r > 0)) continue;
    g.rr = r; expand(cx0 - r, cyK - r); expand(cx0 + r, cyK + r);
    inner += `<circle class="reach-ring" cx="${f(cx0)}" cy="${f(cyK)}" r="${f(r)}" style="stroke:${g.col};fill:${g.col}"/>`;
  }

  // 3) principal axis (length is % of the bounding box on each axis)
  const axLen = (ebDraft.principalAxis && ebDraft.principalAxis.length) || 0;
  if(axLen > 0 && _ebLayerOn.axis){
    const x2 = cx0 + Math.cos(angRad) * (axLen / 100) * ext.w / 2;
    const y2 = cyK + Math.sin(angRad) * (axLen / 100) * Y(ext.h) / 2;
    inner += `<line class="axis-arrow" x1="${f(cx0)}" y1="${f(cyK)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
  }

  // 4) viewBox around everything drawn (vector cones excluded: they are open-ended)
  const pad = Math.max(2, (maxX - minX) * 0.08, (maxY - minY) * 0.08);
  const vbX = minX - pad, vbY = minY - pad;
  const vbW = Math.max(1, (maxX - minX) + pad * 2), vbH = Math.max(1, (maxY - minY) + pad * 2);
  const fs = Math.max(vbW, vbH) * 0.035;
  for(const g of rings) if(g.rr) inner += `<text class="reach-lbl" x="${f(cx0)}" y="${f(cyK - g.rr - fs * 0.35)}" text-anchor="middle" font-size="${f(fs)}" style="fill:${g.col}">${g.lbl}</text>`;
  content.innerHTML = inner;

  // square grid (10 % of the plan's width) + centre cross
  let gl = "";
  for(let x = Math.floor(vbX/10)*10; x <= vbX+vbW; x += 10) gl += `<line class="grid-line" x1="${x}" y1="${f(vbY)}" x2="${x}" y2="${f(vbY+vbH)}"/>`;
  for(let y = Math.floor(vbY/10)*10; y <= vbY+vbH; y += 10) gl += `<line class="grid-line" x1="${f(vbX)}" y1="${y}" x2="${f(vbX+vbW)}" y2="${y}"/>`;
  gl += `<line class="center-line" x1="${f(cx0)}" y1="${f(vbY)}" x2="${f(cx0)}" y2="${f(vbY+vbH)}"/>`;
  gl += `<line class="center-line" x1="${f(vbX)}" y1="${f(cyK)}" x2="${f(vbX+vbW)}" y2="${f(cyK)}"/>`;
  grid.innerHTML = gl;

  const svgGrid    = grid.closest("svg")    || grid.parentNode;
  const svgContent = content.closest("svg") || content.parentNode;
  for(const svg of [svgGrid, svgContent]){
    if(svg && svg.setAttribute) svg.setAttribute("viewBox", `${f(vbX)} ${f(vbY)} ${f(vbW)} ${f(vbH)}`);
  }
}

/* --- Save / Update --- */
function saveCustomElement(){
  readFormIntoDraft();
  const d = ebDraft;
  if(!d.label){ alert("Please enter a name."); switchBuilderTab("basic"); return; }
  if(!d.shapes || !d.shapes.length){ alert("Add at least one footprint shape."); switchBuilderTab("footprint"); return; }
  // Bounding = shape extent ONLY (risk zones may extend beyond it
  // visually). All editing coords are in absolute % of stage; here we
  // tighten the bounding to the shape extent and re-normalize shapes &
  // risk zones to local 0-100 of the new bounding so the renderer draws
  // each piece at its true absolute size.
  const ext = _ebOnlyShapeExtent(d.shapes);
  if(!ext || ext.w <= 0 || ext.h <= 0){
    alert("Element must have a positive footprint area."); switchBuilderTab("footprint"); return;
  }
  d.w = ext.w; d.h = ext.h;
  d.shapes = d.shapes.map(sh => _normShape(sh, ext));
  for(const k of ["operatorFootprints","maintenanceFootprints","kickbackVectors","materialVectors","activityZones"]){
    if(Array.isArray(d[k])) d[k] = d[k].map(z => _normRiskZone(z, ext));
  }
  // If a scale is set, also remember the absolute size so the element
  // keeps its real-world footprint when the floor plan changes.
  if(hasScale()){
    d.wReal = pctToUnits(d.w, "x");
    d.hReal = pctToUnits(d.h, "y");
    d.realUnit = state.scale.unit;
  }

  if(state.editingId){
    // Update existing
    const idx = state.customElements.findIndex(x=>x.id===state.editingId);
    if(idx < 0){ alert("Editing target not found."); return; }
    const id = state.editingId;
    const prev = state.customElements[idx], next = buildDefFromDraft(d, id);
    // keep what the builder doesn't edit: where it came from (library, maker
    // specs, sources), its short name, colour, class
    for(const k of ["library","specs","sources","short","color","elementClass","subtype","ppe","surface","benchtop","typeId","boeRoom","boeOn","tag","alts","zoneSpec"]) if(prev[k] !== undefined && next[k] === undefined) next[k] = prev[k];
    // a furniture item's "sides people use" setting rebuilds its operator zone; zones drawn here replace it
    { const r = z => JSON.stringify(z || [], (k, v) => typeof v === "number" ? Math.round(v * 2) / 2 : v);   // ½ % of the footprint: rounding isn't an edit
      if(next.zoneSpec && r(next.operatorFootprints) !== r(prev.operatorFootprints)) delete next.zoneSpec; }
    // a copy saved at a different size is a different item: its own type / id
    if(typeof noteItemResized === "function" && Number.isFinite(prev.wReal) && Number.isFinite(prev.hReal) && Number.isFinite(next.wReal) && Number.isFinite(next.hReal)){
      const f = u => u === "m" ? 1 / 0.3048 : 1;
      state.customElements[idx] = prev;   // compared among its siblings as it was
      if(noteItemResized(prev, prev.wReal * f(prev.realUnit), prev.hReal * f(prev.realUnit), next.wReal * f(next.realUnit), next.hReal * f(next.realUnit))){ next.typeId = prev.typeId; next.library = prev.library; }
    }
    state.customElements[idx] = next;
    // Resize the live zone if w/h changed.
    const z = state.zones[id];
    if(z){
      // keep its centre (it may stand against a wall); only an unturned item is kept on the stage
      // by its box — a turned one's box isn't its extent
      const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
      z.w = d.w; z.h = d.h; z.x = cx - z.w / 2; z.y = cy - z.h / 2;
      if(!((z.rotation || 0) % 180)){ z.x = clamp(z.x, 0, 100 - z.w); z.y = clamp(z.y, 0, 100 - z.h); }
    }
  } else {
    // Create new — place at (0,0) so it matches the import workflow.
    const baseId = "custom_" + d.label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
    let id = baseId, n = 2;
    const taken = new Set(allZoneDefsAll().map(x=>x.id));
    while(taken.has(id)){ id = baseId + "_" + n; n++; }
    state.customElements.push(buildDefFromDraft(d, id));
    state.zones[id] = {
      x: 0, y: 0,
      w: d.w, h: d.h, rotation: 0,
      included: true, activeUse: false,
      locked: false,
    };
    _builderCreated(id);
  }
  document.dispatchEvent(new CustomEvent("space:element-saved", { detail:{ id:state.editingId || null } }));
  evaluate(); render();
  renderChooserExisting();
  closeElementBuilder();
}

function buildDefFromDraft(d, id){
  return {
    id,
    label: d.label,
    description: d.description || "",
    risk: clamp(d.risk, 0, 5),
    operationRisk: clamp(d.operationRisk, 1, 4),
    w: d.w, h: d.h,
    wReal: d.wReal,        // absolute width in d.realUnit (if set)
    hReal: d.hReal,        // absolute height in d.realUnit
    realUnit: d.realUnit,  // "ft" | "m" | etc.
    cat: d.cat || undefined,
    beginner: !!d.beginner,
    custom: true,
    fixed: false,
    shapes: JSON.parse(JSON.stringify(d.shapes)),
    principalAxis: { angle: d.principalAxis.angle, length: d.principalAxis.length },
    operatorFootprints:    JSON.parse(JSON.stringify(d.operatorFootprints    || [])),
    maintenanceFootprints: JSON.parse(JSON.stringify(d.maintenanceFootprints || [])),
    kickbackVectors:       JSON.parse(JSON.stringify(d.kickbackVectors       || [])),
    materialVectors:       JSON.parse(JSON.stringify(d.materialVectors       || [])),
    activityZones: (d.activityZones && d.activityZones.length) ? JSON.parse(JSON.stringify(d.activityZones)) : undefined,
    walkable: d.walkable ? true : undefined,
    water: d.water ? { drain:!!d.water.drain, leak:+d.water.leak || 0 } : undefined,
    docs: Array.isArray(d.docs) && d.docs.length ? d.docs.map(x => ({ label:x.label, url:x.url })) : undefined,
    variableAttrs: JSON.parse(JSON.stringify(d.variableAttrs)),
    // Noise source for sim_noise.js: the operating dBA IS the Operating Noise
    // attribute (variableAttrs.noiseDb); schedule probability is separate.
    // sim_noise filters out anything at/below ambient, so quiet tools are skipped.
    dba_active:    (d.variableAttrs && Number.isFinite(d.variableAttrs.noiseDb) && d.variableAttrs.noiseDb > 0) ? d.variableAttrs.noiseDb : undefined,
    schedule_prob: Number.isFinite(d.schedule_prob) ? d.schedule_prob : undefined,
  };
}

function renderCustomElementList(){
  const listEl = document.getElementById("ebCustomList");
  if(!listEl) return;
  if(!state.customElements.length){
    listEl.innerHTML = '<div class="empty-custom">No custom elements yet.</div>';
    return;
  }
  listEl.innerHTML = "";
  for(const def of state.customElements){
    const row = document.createElement("div");
    row.className = "custom-list-item";
    const mvTxt = def.fixed ? "Fixed" : "Moveable";
    const opR = def.operationRisk ? `· Op${def.operationRisk}` : "";
    row.innerHTML = `
      <span class="cli-label">${def.label}</span>
      <span class="cli-meta">R${def.risk} ${opR} · ${def.w}×${def.h} · ${mvTxt}</span>
      <button class="cli-edit" data-id="${def.id}">Edit</button>
      <button class="cli-del" data-id="${def.id}">Remove</button>
    `;
    row.querySelector(".cli-edit").addEventListener("click", ()=> openElementBuilderForEdit(def.id));
    row.querySelector(".cli-del").addEventListener("click", ()=> deleteCustomElement(def.id));
    listEl.appendChild(row);
  }
}

function deleteCustomElement(id){
  if(!confirm("Remove this custom element? This cannot be undone.")) return;
  state.customElements = state.customElements.filter(d=>d.id!==id);
  delete state.zones[id];
  if(state.selectedId === id) state.selectedId = null;
  if(state.editingId === id){
    state.editingId = null;
    closeElementBuilder();
  } else {
    evaluate(); render();
    renderChooserExisting();
  }
}

/* ==================================================================
   STRUCTURAL BUILDER  (walls / floor space / doors)
   ------------------------------------------------------------------
   Stored as state.structuralElements. A single structural element
   can have multiple shapes that, when overlapping, are treated as
   one merged area for dimension reporting (union extent + monte-carlo
   union area). Subtype affects rendering and downstream calculations:
     - wall: fixed, blocks movement
     - floor: defines usable area, optional "count walls" flag
     - door: fixed, has a swing direction
   ================================================================== */
const STRUCTURAL_DEFAULTS = {
  wall:  { color:"struct-wall"  },
  floor: { color:"struct-floor" },
  door:  { color:"struct-door"  },
};

function blankStructuralDraft(){
  return {
    label: "",
    subtype: "wall",
    shapes: [{ type:"rect", x:20, y:40, w:60, h:10 }],
    countWalls: false,
    doorSwing: 90,
    stcOverride: null,
  };
}

function loadStructuralDraftIntoForm(){
  if(!ebStructDraft) return;
  document.getElementById("sbType").value = ebStructDraft.subtype;
  document.getElementById("sbLabel").value = ebStructDraft.label;
  document.getElementById("sbCountWalls").value = String(ebStructDraft.countWalls);
  document.getElementById("sbDoorSwing").value = ebStructDraft.doorSwing;
  const stcEl = document.getElementById("sbStcOverride");
  if(stcEl) stcEl.value = Number.isFinite(ebStructDraft.stcOverride) ? ebStructDraft.stcOverride : "";
  document.getElementById("sbFloorWallToggleField").style.display =
    (ebStructDraft.subtype === "floor") ? "flex" : "none";
  document.getElementById("sbDoorSwingField").style.display =
    (ebStructDraft.subtype === "door") ? "flex" : "none";
  renderStructuralShapeList();
  drawStructuralCanvas();
}

function renderStructuralShapeList(){
  const listEl = document.getElementById("sbShapesList");
  if(!listEl) return;
  listEl.innerHTML = "";
  ebStructDraft.shapes.forEach((sh, i)=>{
    const row = document.createElement("div");
    row.className = "struct-shape-row";
    if(sh.type === "rect"){
      row.innerHTML =
        '<select data-idx="'+i+'" data-k="type">' +
          '<option value="rect" selected>Rect</option>' +
          '<option value="circle">Circle</option>' +
        '</select>' +
        '<input type="number" min="0" max="100" step="0.5" value="'+sh.x+'" data-idx="'+i+'" data-k="x" />' +
        '<input type="number" min="0" max="100" step="0.5" value="'+sh.y+'" data-idx="'+i+'" data-k="y" />' +
        '<input type="number" min="0.5" max="100" step="0.5" value="'+sh.w+'" data-idx="'+i+'" data-k="w" />' +
        '<input type="number" min="0.5" max="100" step="0.5" value="'+sh.h+'" data-idx="'+i+'" data-k="h" />' +
        '<button class="sr-del" data-idx="'+i+'" title="Remove">&times;</button>';
    } else {
      row.innerHTML =
        '<select data-idx="'+i+'" data-k="type">' +
          '<option value="rect">Rect</option>' +
          '<option value="circle" selected>Circle</option>' +
        '</select>' +
        '<input type="number" min="0" max="100" step="0.5" value="'+sh.x+'" data-idx="'+i+'" data-k="x" title="Center X" />' +
        '<input type="number" min="0" max="100" step="0.5" value="'+sh.y+'" data-idx="'+i+'" data-k="y" title="Center Y" />' +
        '<input type="number" min="0.5" max="50" step="0.5" value="'+(sh.radius || 5)+'" data-idx="'+i+'" data-k="radius" title="Radius" />' +
        '<span class="sr-label" style="text-align:center;align-self:center">-</span>' +
        '<button class="sr-del" data-idx="'+i+'" title="Remove">&times;</button>';
    }
    listEl.appendChild(row);
  });
  listEl.querySelectorAll("input,select").forEach(inp=>{
    inp.addEventListener("input", e=>{
      const idx = parseInt(e.target.dataset.idx, 10);
      const k = e.target.dataset.k;
      const sh = ebStructDraft.shapes[idx];
      if(k === "type"){
        if(e.target.value === "circle"){
          ebStructDraft.shapes[idx] = { type:"circle",
            x: (sh.x || 0) + (sh.w || 0)/2,
            y: (sh.y || 0) + (sh.h || 0)/2,
            radius: Math.min(sh.w || 10, sh.h || 10)/2 };
        } else {
          ebStructDraft.shapes[idx] = { type:"rect",
            x: Math.max(0, (sh.x || 50) - (sh.radius || 5)),
            y: Math.max(0, (sh.y || 50) - (sh.radius || 5)),
            w: (sh.radius || 5) * 2, h: (sh.radius || 5) * 2 };
        }
        renderStructuralShapeList();
      } else {
        sh[k] = parseFloat(e.target.value);
      }
      drawStructuralCanvas();
    });
  });
  listEl.querySelectorAll(".sr-del").forEach(b=>{
    b.addEventListener("click", e=>{
      const idx = parseInt(e.currentTarget.dataset.idx, 10);
      ebStructDraft.shapes.splice(idx, 1);
      renderStructuralShapeList();
      drawStructuralCanvas();
    });
  });
}

function drawStructuralCanvas(){
  if(!ebStructDraft) return;
  const grid = document.getElementById("sbCanvasGrid");
  const content = document.getElementById("sbCanvasContent");
  if(!grid || !content) return;
  let g = "";
  for(let i=10;i<100;i+=10){
    g += '<line class="grid-line" x1="0" y1="'+i+'" x2="160" y2="'+i+'"/>';
  }
  for(let i=16;i<160;i+=16){
    g += '<line class="grid-line" x1="'+i+'" y1="0" x2="'+i+'" y2="100"/>';
  }
  grid.innerHTML = g;

  const cls = STRUCTURAL_DEFAULTS[ebStructDraft.subtype].color + "-shape";
  let inner = "";
  ebStructDraft.shapes.forEach(sh=>{
    if(sh.type === "rect"){
      const x = sh.x * 1.6, w = sh.w * 1.6;
      inner += '<rect class="'+cls+'" x="'+x+'" y="'+sh.y+'" width="'+w+'" height="'+sh.h+'"/>';
    } else if(sh.type === "circle"){
      const cx = sh.x * 1.6;
      inner += '<circle class="'+cls+'" cx="'+cx+'" cy="'+sh.y+'" r="'+(sh.radius * 1.6)+'"/>';
    }
  });
  const ext = unionExtent(ebStructDraft.shapes);
  if(ext){
    const x = ext.x1 * 1.6;
    const w = (ext.x2 - ext.x1) * 1.6;
    inner += '<rect class="union-outline" x="'+x+'" y="'+ext.y1+'" width="'+w+'" height="'+(ext.y2-ext.y1)+'"/>';
  }
  content.innerHTML = inner;

  document.getElementById("sbDimCount").textContent = ebStructDraft.shapes.length;
  if(ext){
    const w = ext.x2 - ext.x1, h = ext.y2 - ext.y1;
    document.getElementById("sbDimExt").textContent = fmtDim(w,'x') + ' x ' + fmtDim(h,'y');
    const areaPct = unionAreaPct(ebStructDraft.shapes);
    document.getElementById("sbDimArea").textContent = hasScale()
      ? unionAreaReal(ebStructDraft.shapes)
      : areaPct.toFixed(2) + " %sq";
  } else {
    document.getElementById("sbDimExt").textContent = "-";
    document.getElementById("sbDimArea").textContent = "-";
  }
}

/* Bounding extent of all shapes in % coords. Returns null if empty. */
function unionExtent(shapes){
  if(!shapes || !shapes.length) return null;
  let x1=100, y1=100, x2=0, y2=0, any=false;
  for(const sh of shapes){
    if(sh.type === "rect"){
      x1 = Math.min(x1, sh.x); y1 = Math.min(y1, sh.y);
      x2 = Math.max(x2, sh.x + sh.w); y2 = Math.max(y2, sh.y + sh.h);
      any = true;
    } else if(sh.type === "circle"){
      x1 = Math.min(x1, sh.x - sh.radius); y1 = Math.min(y1, sh.y - sh.radius);
      x2 = Math.max(x2, sh.x + sh.radius); y2 = Math.max(y2, sh.y + sh.radius);
      any = true;
    }
  }
  return any ? {x1,y1,x2,y2} : null;
}

/* Approximate union area via monte-carlo sampling. Good enough for
   live preview at ~4k samples. */
function unionAreaPct(shapes){
  if(!shapes || !shapes.length) return 0;
  const ext = unionExtent(shapes);
  if(!ext) return 0;
  const N = 4000;
  let hits = 0;
  for(let i=0;i<N;i++){
    const px = ext.x1 + Math.random()*(ext.x2-ext.x1);
    const py = ext.y1 + Math.random()*(ext.y2-ext.y1);
    if(pointInAnyShape(px, py, shapes)) hits++;
  }
  const extArea = (ext.x2-ext.x1)*(ext.y2-ext.y1);
  return (hits / N) * extArea;
}

function unionAreaReal(shapes){
  if(!hasScale()) return "";
  const a = unionAreaPct(shapes);
  const du = stageDimsUnits();
  const realArea = (a / 10000) * du.w * du.h;
  return realArea.toFixed(2) + " " + state.scale.unit + "^2";
}

function pointInAnyShape(px, py, shapes){
  for(const sh of shapes){
    if(sh.type === "rect"){
      if(px >= sh.x && px <= sh.x + sh.w && py >= sh.y && py <= sh.y + sh.h) return true;
    } else if(sh.type === "circle"){
      const dx = px - sh.x, dy = py - sh.y;
      if(dx*dx + dy*dy <= sh.radius*sh.radius) return true;
    }
  }
  return false;
}

function saveStructuralElement(){
  const d = ebStructDraft;
  if(!d.label.trim()){ alert("Please enter a name."); return; }
  if(!d.shapes.length){ alert("Add at least one shape."); return; }

  const ext = unionExtent(d.shapes) || {x1:0,y1:0,x2:20,y2:20};
  const w = ext.x2 - ext.x1, h = ext.y2 - ext.y1;
  const subtype = d.subtype;

  // Re-base shapes to local 0..100% within the bounding box so they
  // render correctly via the composite SVG pipeline used on the stage.
  const localShapes = d.shapes.map(sh=>{
    if(sh.type === "rect"){
      return { type:"rect",
        x: ((sh.x - ext.x1) / w) * 100,
        y: ((sh.y - ext.y1) / h) * 100,
        w: (sh.w / w) * 100,
        h: (sh.h / h) * 100 };
    } else {
      return { type:"circle",
        x: ((sh.x - ext.x1) / w) * 100,
        y: ((sh.y - ext.y1) / h) * 100,
        radius: (sh.radius / Math.min(w, h)) * 100 };
    }
  });

  const buildDef = (id) => ({
    id, label: d.label.trim(),
    short: d.label.trim().slice(0,10),
    risk: 0,
    elementClass: "structural",
    subtype,
    custom: true,
    fixed: subtype === "wall" || subtype === "door",
    w, h,
    shapes: localShapes,
    rawShapes: JSON.parse(JSON.stringify(d.shapes)),
    countWalls: d.countWalls,
    doorSwing: d.doorSwing,
    unionAreaPct: unionAreaPct(d.shapes),
    stcOverride: Number.isFinite(d.stcOverride) ? d.stcOverride : undefined,
  });

  if(state.editingId){
    const idx = state.structuralElements.findIndex(x=>x.id===state.editingId);
    if(idx < 0){ alert("Editing target not found."); return; }
    const id = state.editingId;
    state.structuralElements[idx] = buildDef(id);
    const z = state.zones[id];
    if(z){ z.w = w; z.h = h; z.x = clamp(z.x, 0, 100-z.w); z.y = clamp(z.y, 0, 100-z.h); }
  } else {
    const slug = d.label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
    let id = "struct_" + (slug || subtype), n=2;
    const taken = new Set(allZoneDefsAll().map(x=>x.id));
    while(taken.has(id)){ id = "struct_" + (slug || subtype) + "_" + n; n++; }
    state.structuralElements.push(buildDef(id));
    state.zones[id] = {
      x: ext.x1, y: ext.y1, w, h, rotation:0,
      included:true, activeUse:false,
      locked: subtype === "wall" || subtype === "door",
    };
  }
  evaluate(); render();
  closeElementBuilder();
}

function deleteStructuralElement(id){
  if(!confirm("Remove this structural element?")) return;
  state.structuralElements = state.structuralElements.filter(d=>d.id!==id);
  delete state.zones[id];
  if(state.selectedId === id) state.selectedId = null;
  if(state.editingId === id){ closeElementBuilder(); }
  else { evaluate(); render(); renderChooserExisting(); }
}

/* ==================================================================
   AMENITY BUILDER  (eyewash, fire ext, etc.)
   ------------------------------------------------------------------
   Single-point items with a coverage radius. Subtype drives the
   icon, default coverage, and downstream calculations (fire ext
   reduces fire risk, eyewash reduces chem-exposure risk, etc).
   ================================================================== */
const AMENITY_SUBTYPES = [
  { id:"eyewash",          icon:"EW",  label:"Eye-Wash",           coverage:15, desc:"Required within 10s travel of hazards." },
  { id:"shower",           icon:"SH",  label:"Emergency Shower",   coverage:18, desc:"Required for chemical exposure stations." },
  { id:"first_aid",        icon:"+",   label:"First Aid Kit",      coverage:20, desc:"Should be visible from work areas." },
  { id:"fire_extinguisher",icon:"FX",  label:"Fire Extinguisher",  coverage:12, desc:"Reduces local fire risk." },
  { id:"sand",             icon:"SA",  label:"Sand Bucket",        coverage:8,  desc:"For metal / Class D fires." },
  { id:"sink",             icon:"SK",  label:"Sink",               coverage:10, desc:"Hand-washing access." },
  { id:"fume_hood",        icon:"FH",  label:"Fume Hood",          coverage:6,  desc:"Local exhaust for fumes / dust. Has a Running switch." },
  { id:"fume_extractor",   icon:"FE",  label:"Fume Extractor",     coverage:4,  desc:"Arm or filter unit for soldering, laser or welding fume. Has a Running switch." },
  { id:"aed",              icon:"AED", label:"AED",                coverage:0,  desc:"Automated external defibrillator." },
  { id:"spill_kit",        icon:"SP",  label:"Spill Kit",          coverage:0,  desc:"Absorbents for oil, coolant and solvent spills." },
  { id:"flammables_cabinet",icon:"FL", label:"Flammables Cabinet", coverage:0,  desc:"Approved storage for solvents and IPA (OSHA 1910.106)." },
  { id:"trash",            icon:"TR",  label:"Trash Can",          coverage:6,  desc:"Waste receptacle. Toggle bag liner per unit.", hasBag:true },
  { id:"display",          icon:"TV",  label:"TV / Display",       coverage:0,  desc:"Should be visible: tall items in front of it are noted." },
  { id:"kiosk",            icon:"KI",  label:"Sign-in Kiosk",      coverage:0,  desc:"Needs an accessible approach: 30 × 48 in clear, on a 36-in route." },
  { id:"floor_drain",      icon:"FD",  label:"Floor Drain",        coverage:0,  desc:"Where waterjets, sinks and wet machines drain; walkable." },
];
// A safety item / amenity whose type isn't in the list above (a library AED, spill kit…):
// edited as itself, keeping its own name, icon and type.
function _amenitySub(d, prev){
  return AMENITY_SUBTYPES.find(s => s.id === d.subtype) ||
    { id:d.subtype, icon:(prev && (prev.short || prev.icon)) || String(d.label || "?").slice(0, 2).toUpperCase(), label:d.label || d.subtype || "Safety item", coverage:d.coverage || 0 };
}

function blankAmenityDraft(){
  return {
    label: "",
    subtype: "fire_extinguisher",
    w: 2, h: 2,
    coverage: 12,
  };
}

function renderAmenitySubtypes(){
  const grid = document.getElementById("amSubtypeGrid");
  if(!grid) return;
  grid.innerHTML = "";
  // grouped: Safety · Amenities · Building services (safety_rules.js › SUBTYPE_GROUP)
  const G = window.SafetyRules ? SafetyRules.SUBTYPE_GROUP : {}, F = window.SafetyRules ? SafetyRules.FAMILIES : {};
  const subs = ["safety","amenity","building"].flatMap(g => AMENITY_SUBTYPES.filter(sub => (G[sub.id] || "safety") === g).map((sub, i) => ({ sub, head:i === 0 ? ((F[g] || {}).plural || g) : null })));
  for(const { sub, head } of subs){
    if(head){ const hd = document.createElement("div"); hd.className = "amenity-subtype-head"; hd.textContent = head; grid.appendChild(hd); }
    const card = document.createElement("div");
    card.className = "amenity-subtype-card" + (sub.id === ebAmenityDraft.subtype ? " selected" : "");
    card.innerHTML =
      '<div class="as-icon">' + sub.icon + '</div>' +
      '<div class="as-title">' + sub.label + '</div>' +
      '<div class="as-desc">' + sub.desc + '</div>';
    card.addEventListener("click", ()=>{
      ebAmenityDraft.subtype = sub.id;
      ebAmenityDraft.coverage = sub.coverage;
      if(!ebAmenityDraft.label.trim()) ebAmenityDraft.label = sub.label;
      renderAmenitySubtypes();
      loadAmenityDraftIntoForm();
    });
    grid.appendChild(card);
  }
}

function loadAmenityDraftIntoForm(){
  if(!ebAmenityDraft) return;
  updateBuilderUnitLabels();
  document.getElementById("amLabel").value = ebAmenityDraft.label;
  document.getElementById("amWidth").value  = builderDisplayDim(ebAmenityDraft.w, "x");
  document.getElementById("amHeight").value = builderDisplayDim(ebAmenityDraft.h, "y");
  document.getElementById("amCoverage").value = builderDisplayDim(ebAmenityDraft.coverage, "x");
  // Show bag toggle only for subtypes that support it (e.g. Trash Can).
  const sub = AMENITY_SUBTYPES.find(s=>s.id === ebAmenityDraft.subtype);
  const bagField = document.getElementById("amBagField");
  if(bagField){
    bagField.style.display = (sub && sub.hasBag) ? "" : "none";
    const cb = document.getElementById("amHasBag");
    if(cb) cb.checked = !!ebAmenityDraft.hasBag;
  }
}

function saveAmenityElement(){
  const d = ebAmenityDraft;
  if(!d.subtype){ alert("Pick a safety/amenity type."); return; }
  const prev0 = state.editingId ? state.amenityElements.find(x=>x.id===state.editingId) : null;
  const sub = _amenitySub(d, prev0);
  const label = (d.label || sub.label).trim();
  if(!label){ alert("Please enter a name."); return; }
  if(!Number.isFinite(d.w) || d.w <= 0 || !Number.isFinite(d.h) || d.h <= 0){ alert("Width and height must be positive."); return; }

  const buildDef = (id) => Object.assign({
    id, label,
    short: sub.icon,
    risk: 0,
    elementClass: "amenity",
    subtype: d.subtype,
    custom: true,
    fixed: false,
    w: d.w, h: d.h,
    coverage: d.coverage > 0 ? d.coverage : undefined,
    icon: sub.icon,
    hasBag: sub.hasBag ? !!d.hasBag : undefined,
  }, d.subtype === "display" ? { viewZone:{ ft:15, spread:35 } } : d.subtype === "kiosk" ? { approachZone:{ w:2.5, d:4 } } : {});

  if(state.editingId){
    const idx = state.amenityElements.findIndex(x=>x.id===state.editingId);
    if(idx < 0){ alert("Editing target not found."); return; }
    const id = state.editingId;
    const prev = state.amenityElements[idx], next = buildDef(id);
    // keep what this form doesn't edit: where it came from, its footprint and zones (in % of the
    // footprint, so they follow the new size), a display's viewing area, a kiosk's approach space
    for(const k of ["library","specs","sources","description","color","surface","benchtop","typeId","boeRoom","boeOn","tag","alts","water","docs","shapes","principalAxis","operatorFootprints","maintenanceFootprints",
                    "kickbackVectors","materialVectors","activityZones","approachZone","viewZone","walkable","zoneSpec"]) if(prev[k] !== undefined) next[k] = prev[k];
    if(prev.short && !AMENITY_SUBTYPES.some(s => s.id === d.subtype)) next.short = prev.short;
    if(typeof hasScale === "function" && hasScale()){ next.wReal = pctToUnits(d.w, "x"); next.hReal = pctToUnits(d.h, "y"); next.realUnit = state.scale.unit; }
    state.amenityElements[idx] = next;
    const z = state.zones[id];
    if(z){ z.w = d.w; z.h = d.h; }
    document.dispatchEvent(new CustomEvent("space:element-saved", { detail:{ id } }));
  } else {
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
    let id = "amenity_" + (slug || d.subtype), n=2;
    const taken = new Set(allZoneDefsAll().map(x=>x.id));
    while(taken.has(id)){ id = "amenity_" + (slug || d.subtype) + "_" + n; n++; }
    state.amenityElements.push(buildDef(id));
    state.zones[id] = {
      x: 0, y: 0,
      w: d.w, h: d.h, rotation:0,
      included:true, activeUse:false,
      locked: false,
    };
    _builderCreated(id);
  }
  evaluate(); render();
  closeElementBuilder();
}

function deleteAmenityElement(id){
  if(!confirm("Remove this safety/amenity item?")) return;
  state.amenityElements = state.amenityElements.filter(d=>d.id!==id);
  delete state.zones[id];
  if(state.selectedId === id) state.selectedId = null;
  if(state.editingId === id){ closeElementBuilder(); }
  else { evaluate(); render(); renderChooserExisting(); }
}


function wireElementBuilder(){
  wireFurnitureScreen();
  // Opened from the plan editor (Edit plan › In this project › New element…).
  const ebBtn = document.getElementById("elementBuilderBtn");
  if(ebBtn) ebBtn.addEventListener("click", openElementBuilder);
  document.getElementById("ebClose").addEventListener("click", closeElementBuilder);
  document.getElementById("ebCancel").addEventListener("click", closeElementBuilder);

  // Save button dispatches based on the screen we're on.
  document.getElementById("ebSave").addEventListener("click", ()=>{
    if(state.editingType === "tool") saveCustomElement();
    else if(state.editingType === "structural") saveStructuralElement();
    else if(state.editingType === "amenity") saveAmenityElement();
  });

  // Element Builder → Export tab actions.
  const exDl = document.getElementById("ebExportDownload");
  if(exDl) exDl.addEventListener("click", _ebExportDownload);
  const exCp = document.getElementById("ebExportCopy");
  if(exCp) exCp.addEventListener("click", _ebExportCopy);
  // Live-refresh the preview when the user changes anything elsewhere in
  // the builder — easiest hook is the tab switch (already calls
  // refreshExportTab) plus an explicit refresh when the filename input
  // gets focus (covers the "tabs not switched but want fresh data" case).
  const exFn = document.getElementById("ebExportFilename");
  if(exFn) exFn.addEventListener("focus", refreshExportTab);

  // Back-to-chooser button (visible on non-chooser screens).
  document.getElementById("ebBack").addEventListener("click", ()=>{
    state.editingId = null;
    state.editingType = null;
    showBuilderScreen("chooser");
    renderChooserExisting();
  });

  // Chooser cards
  document.querySelectorAll("#screenChooser .chooser-card").forEach(card=>{
    card.addEventListener("click", ()=>{
      const choice = card.dataset.choice;
      if(choice === "new-tool") startNewTool();
      else if(choice === "new-structural"){
        // Walls / floor / doors are drawn in the embedded Floor Plan Builder;
        // fall back to the classic wall editor if the bridge isn't loaded.
        // Walls / floor / doors are drawn in the Layout Engine (the structure
        // source of truth); older editors remain as fallbacks.
        if(typeof openLayoutEngine === "function"){
          const eb = document.getElementById("elementBuilderBackdrop"); if(eb) eb.classList.remove("open");
          openLayoutEngine({ tool:"wall" });
        }
        else if(typeof openFpbModal === "function") openFpbModal();
        else if(typeof openWallDraw === "function") openWallDraw();
        else startNewStructural();
      }
      else if(choice === "new-amenity") startNewAmenity();
      else if(choice === "new-furniture") startFurniture();
      else if(choice === "import-elements") document.getElementById("importElementsInput").click();
    });
  });

  // PPE chips: "No PPE required" is mutually exclusive with the specific items.
  document.querySelectorAll(".eb-ppe-cb").forEach(cb=>{
    cb.addEventListener("change", ()=>{
      if(!cb.checked) return;
      if(cb.dataset.ppe === "none"){
        document.querySelectorAll(".eb-ppe-cb").forEach(o=>{ if(o !== cb) o.checked = false; });
      } else {
        const none = document.querySelector('.eb-ppe-cb[data-ppe="none"]');
        if(none) none.checked = false;
      }
    });
  });

  // Import elements file (hidden file input inside chooser screen)
  document.getElementById("importElementsInput").addEventListener("change", (e)=>{
    const f = e.target.files[0];
    if(f) importElementsFile(f);
    e.target.value = "";
  });

  // Tool-builder bits
  document.getElementById("ebExitEdit").addEventListener("click", ()=>{
    state.editingId = null;
    state.editingType = null;
    showBuilderScreen("chooser");
    renderChooserExisting();
  });
  document.getElementById("ebRisk").addEventListener("change", updateBuilderPreview);
  document.getElementById("ebAddShape").addEventListener("click", ()=>{
    ebDraft.shapes.push({ type:"rect", x:30, y:30, w:40, h:40, rotation:0 });
    renderShapeList();
    drawShapeCanvas();
  });
  // Tab switching (scope to tool screen only)
  document.querySelectorAll("#screenTool .modal-tab").forEach(t=>{
    t.addEventListener("click", ()=> switchBuilderTab(t.dataset.tab));
  });
  // Axis inputs
  ["ebAxisAngle","ebAxisLength"].forEach(id=>{
    document.getElementById(id).addEventListener("input", ()=>{
      ebDraft.principalAxis.angle = parseFloat(document.getElementById("ebAxisAngle").value)||0;
      ebDraft.principalAxis.length = parseFloat(document.getElementById("ebAxisLength").value)||0;
      drawShapeCanvas();
    });
  });
  // Risk-zone +Add buttons — append a fresh default entry of the
  // appropriate kind, then re-render the editor for that zone.
  document.querySelectorAll(".rz-add").forEach(btn=>{
    btn.addEventListener("click", e=>{
      const zone = e.currentTarget.dataset.zone;
      const arrKey = RISK_ZONE_ARRAY_KEYS[zone];
      if(!ebDraft[arrKey]) ebDraft[arrKey] = [];
      ebDraft[arrKey].push(_rzNewEntry(zone));
      renderRiskZoneEditor(zone);
      drawShapeCanvas();
    });
  });

  // Structural-builder wiring
  document.getElementById("sbType").addEventListener("change", e=>{
    ebStructDraft.subtype = e.target.value;
    document.getElementById("sbFloorWallToggleField").style.display =
      (e.target.value === "floor") ? "flex" : "none";
    document.getElementById("sbDoorSwingField").style.display =
      (e.target.value === "door") ? "flex" : "none";
    drawStructuralCanvas();
  });
  document.getElementById("sbLabel").addEventListener("input", e=>{
    ebStructDraft.label = e.target.value;
  });
  document.getElementById("sbCountWalls").addEventListener("change", e=>{
    ebStructDraft.countWalls = e.target.value === "true";
  });
  document.getElementById("sbDoorSwing").addEventListener("input", e=>{
    ebStructDraft.doorSwing = parseFloat(e.target.value) || 0;
    drawStructuralCanvas();
  });
  const sbStc = document.getElementById("sbStcOverride");
  if(sbStc) sbStc.addEventListener("input", e => {
    const raw = e.target.value.trim();
    ebStructDraft.stcOverride = raw === "" ? null : parseFloat(raw);
  });
  document.getElementById("sbAddShape").addEventListener("click", ()=>{
    ebStructDraft.shapes.push({ type:"rect", x:40, y:40, w:20, h:20 });
    renderStructuralShapeList();
    drawStructuralCanvas();
  });

  // Amenity-builder wiring
  document.getElementById("amLabel").addEventListener("input", e=>{
    ebAmenityDraft.label = e.target.value;
  });
  document.getElementById("amWidth").addEventListener("input", e=>{
    ebAmenityDraft.w = builderInputToPct(parseFloat(e.target.value) || 2, "x");
  });
  document.getElementById("amHeight").addEventListener("input", e=>{
    ebAmenityDraft.h = builderInputToPct(parseFloat(e.target.value) || 2, "y");
  });
  document.getElementById("amCoverage").addEventListener("input", e=>{
    ebAmenityDraft.coverage = builderInputToPct(parseFloat(e.target.value) || 0, "x");
  });
  const amHasBag = document.getElementById("amHasBag");
  if(amHasBag) amHasBag.addEventListener("change", e=>{
    if(ebAmenityDraft) ebAmenityDraft.hasBag = e.target.checked;
  });

  // Click outside the modal closes it.
  document.getElementById("elementBuilderBackdrop").addEventListener("click", (e)=>{
    if(e.target.id === "elementBuilderBackdrop") closeElementBuilder();
  });
}
