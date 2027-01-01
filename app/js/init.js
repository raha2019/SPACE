"use strict";
function init(){
  if(window.Projects) Projects.boot();          // the open workspace is a project (first run: it becomes one)
  const restored = loadAppState();
  if(!restored){
    loadPreset("current");
  }
  wireControls();
  wireConfigImport();
  wireImageImport();
  wireCalibrationModal();
  wireTransformPanel();
  wireElementBuilder();
  wireProjectImportWizard();
  if(typeof wireSimulations === "function") wireSimulations();
  if(typeof wireAnalysisPanel === "function") wireAnalysisPanel();
  if(typeof wireTraffic === "function") wireTraffic();
  if(typeof wireWallDraw === "function") wireWallDraw();
  if(typeof wireFpbBridge === "function") wireFpbBridge();
  if(typeof wireMeasureTool === "function") wireMeasureTool();
  wireLayoutEngine();
  if(typeof wireLeftColResizer === "function") wireLeftColResizer();
  if(typeof wireShell === "function") wireShell();
  applySidebarVisibility();
  if(typeof applyLabelsVisibility === "function") applyLabelsVisibility();
  if(typeof applyToolsOnly === "function") applyToolsOnly();
  // Rebuild preset tabs after restore so user-added alternatives appear.
  if(typeof rebuildTabs === "function") rebuildTabs();
  // Repaint the editable header metadata from restored state.
  if(typeof applyProjectHeader === "function") applyProjectHeader();
  // After a restore, push the cached floor plan back onto the stage
  // and adopt the imported aspect ratio (these live in the DOM, not state).
  if(restored && state.imports && state.imports.floorPlan){
    const fp = state.imports.floorPlan;
    const stage = document.getElementById("stage");
    if(stage) stage.style.setProperty("--stage-aspect", `${fp.width} / ${fp.height}`);
    const applyBg = () => {
      const cur = state.imports && state.imports.floorPlan;
      if(stage && cur && cur.dataUrl) stage.style.backgroundImage = `url('${cur.dataUrl}')`;
    };
    if(fp.dataUrl) applyBg();
    else if(typeof restoreFloorPlanFromIdb === "function"){
      // The image is stored in IndexedDB (see saveAppState); load it async.
      restoreFloorPlanFromIdb().then(ok => { if(ok){ applyBg(); refreshStatusBars(); render(); } });
    }
  }
  if(window.PlanSync){ PlanSync.applyStageAspect(); PlanSync.sync({ render:false }); }
  refreshStatusBars();
  evaluate();
  render();
  if(window.Plans) Plans.renderPicker();        // floor plans of this project
  // plan-layer stroke/text sizes depend on the stage's on-screen size
  const stageEl0 = document.getElementById("stage");
  if(stageEl0 && window.ResizeObserver && window.PlanSync) new ResizeObserver(() => PlanSync.renderStage()).observe(stageEl0);
  if(window.Projects) Projects.start();         // a pending new project, then the page route
  // items added from the library before it had work zones get the library's (placeholder) zones
  if(window.AssetLibrary && AssetLibrary.fillMissingZones) AssetLibrary.loadStarter().then(() => AssetLibrary.fillMissingZones()).catch(() => {});
}
/* v3 re-platform: open/close the feet-native Layout Engine.
   openLayoutEngine({tool, focus:{kind,id}}) — also used by the element list
   ("edit in Layout Engine") and the "Draw Walls / Floor / Doors" card. */
function openLayoutEngine(opts){
  opts = opts || {};
  const host = document.getElementById("engineHost");
  if(!host || !window.Engine) return;
  host.style.display = "block";
  if(!host._engMounted){ Engine.mount("engineRoot"); host._engMounted = true; }
  else { Engine.refreshPalette && Engine.refreshPalette(); Engine.render(); }
  // mount renders on the next frame; apply focus/tool after it
  requestAnimationFrame(() => {
    if(opts.tool) Engine.setTool(opts.tool);
    if(opts.focus) Engine.focus(opts.focus.kind, opts.focus.id);
  });
}
function isLayoutEngineOpen(){
  const host = document.getElementById("engineHost");
  return !!(host && host.style.display !== "none" && host.style.display !== "");
}
function closeLayoutEngine(){
  const host = document.getElementById("engineHost");
  if(host) host.style.display = "none";
  if(window.PlanSync) PlanSync.sync();          // main stage reflects the latest plan immediately
  if(window.ProjectViews) ProjectViews.refresh();
}
function wireLayoutEngine(){
  const openBtn = document.getElementById("engineOpenBtn");
  const closeBtn = document.getElementById("engineCloseBtn");
  if(openBtn) openBtn.addEventListener("click", () => openLayoutEngine());
  // Done: close Edit plan and show the score on Layout & analysis
  if(closeBtn) closeBtn.addEventListener("click", () => { closeLayoutEngine(); if(window.Projects && Projects.current() !== "layout") location.hash = "#/layout"; });
}

window.addEventListener("DOMContentLoaded", init);
