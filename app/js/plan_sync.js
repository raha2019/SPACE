"use strict";
/* ==================================================================
   PLAN SYNC — the Layout Engine is the source of truth for rooms,
   walls, doors and windows. This module mirrors that structure into
   the main app so the main Layout Builder, its sims, scoring and flags
   all see the same plan:

   1. FRAME — maps engine feet onto the stage.
        • A calibrated floor-plan image exists → "image" mode: engine feet
          == stage feet (origin 0,0). The engine shows that image under
          the drawing, so tracing lines up with the stage.
        • Otherwise → "fit" mode: the stage is sized to the plan's extent
          (+ margin) and the scale is set from real feet. The frame only
          ever grows; when it does, existing %-positioned elements are
          re-mapped so they keep their real-world position.
   2. STRUCTURE — engine walls / openings / rooms → structural element
      defs + zones (in stage %) with rawDraw.source="engine", ids derived
      from the engine ids (stable across syncs). Walls are split at
      openings: doors are passable gaps (cat "exit" when marked as an
      egress exit), windows are blocking low-STC infill. Each piece carries
      rawDraw.parentRooms — the rooms it is a subelement of.
   3. STAGE — draws the engine plan on the main stage with the SAME
      renderer the engine uses (PlanRender): rooms below the tools,
      walls/openings above the structural layer. The converted structural
      defs are not drawn as zones (the plan layer replaces them).
   4. SIDEBAR — orders structural defs as a tree: each room followed by
      its walls / doors / windows.
   ================================================================== */
(function(){

const PPF    = 24;     // px per ft stored in state.scale in fit mode
const MARGIN = 3;      // ft of breathing room around the plan in fit mode

const isEngineDef = d => !!(d && d.rawDraw && d.rawDraw.source === "engine");
const hasStructure = m => !!(m && ((m.walls && m.walls.length) || (m.rooms && m.rooms.length)));
const toFt = (v, unit) => unit === "m" ? v / 0.3048 : v;

function hasImage(){
  const fp = state.imports && state.imports.floorPlan;
  return !!(fp && (fp.dataUrl || fp.dataUrlInIdb) && typeof hasScale === "function" && hasScale());
}
// Current mapping from engine feet to the stage, or null without a scale.
function frame(){
  const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
  if(!du) return null;
  const unit = (state.scale && state.scale.unit) || "ft";
  const img = hasImage(), pf = state.planFrame || {};
  return { ox: img ? 0 : (pf.ox || 0), oy: img ? 0 : (pf.oy || 0),
           wFt: toFt(du.w, unit), hFt: toFt(du.h, unit), mode: img ? "image" : "fit" };
}
function modelBBox(m){
  let x1=Infinity, y1=Infinity, x2=-Infinity, y2=-Infinity;
  for(const id in m.nodes){ const n = m.nodes[id]; x1=Math.min(x1,n.x); y1=Math.min(y1,n.y); x2=Math.max(x2,n.x); y2=Math.max(y2,n.y); }
  return isFinite(x1) ? { x1, y1, x2, y2 } : null;
}
function applyStageAspect(){
  const st = document.getElementById("stage");
  // A stage without a floor-plan image is sized by its scale (fit-mode plan
  // frame, or a calibrated stage imported from a project file).
  if(!st || hasImage() || !state.scale || !state.scale.stageWidthPx) return;
  const fp = state.imports && state.imports.floorPlan;
  if(fp && (fp.dataUrl || fp.dataUrlInIdb)) return;    // an uncalibrated image sets its own aspect
  st.style.setProperty("--stage-aspect", `${state.scale.stageWidthPx} / ${state.scale.stageHeightPx}`);
}

// Make sure the stage frame contains the plan (and `extra`, a feet box such
// as an element being placed). Returns true when the frame changed.
const MIN_FIT = { w:40, h:30 };   // a brand-new fit frame is at least this big (ft)
function ensureFrame(m, extra){
  const structure = hasStructure(m);
  if(!structure && !extra) return false;
  if(hasImage()){ state.planFrame = { ox:0, oy:0 }; return false; }
  let bb = structure ? modelBBox(m) : null;
  if(extra) bb = bb ? { x1:Math.min(bb.x1,extra.x1), y1:Math.min(bb.y1,extra.y1), x2:Math.max(bb.x2,extra.x2), y2:Math.max(bb.y2,extra.y2) } : { ...extra };
  if(!bb) return false;
  const need = { x1:bb.x1-MARGIN, y1:bb.y1-MARGIN, x2:bb.x2+MARGIN, y2:bb.y2+MARGIN };
  // An existing stage (a scale without a plan frame yet) counts as the current
  // frame at origin 0,0, so its elements keep their real-world positions.
  const cur = frame();
  const EPS = 1e-6;
  if(cur && need.x1 >= cur.ox-EPS && need.y1 >= cur.oy-EPS &&
     need.x2 <= cur.ox+cur.wFt+EPS && need.y2 <= cur.oy+cur.hFt+EPS) return false;
  // grow only (union with the current frame) so the stage never shrinks under content
  let x1=need.x1, y1=need.y1, x2=need.x2, y2=need.y2;
  if(cur){ x1=Math.min(x1,cur.ox); y1=Math.min(y1,cur.oy); x2=Math.max(x2,cur.ox+cur.wFt); y2=Math.max(y2,cur.oy+cur.hFt); }
  else {   // first frame: give a lone element room around it
    if(x2-x1 < MIN_FIT.w){ const c=(x1+x2)/2; x1=c-MIN_FIT.w/2; x2=c+MIN_FIT.w/2; }
    if(y2-y1 < MIN_FIT.h){ const c=(y1+y2)/2; y1=c-MIN_FIT.h/2; y2=c+MIN_FIT.h/2; }
  }
  const W = x2-x1, H = y2-y1;
  if(cur){   // keep every other element at the same real-world position
    for(const def of allZoneDefs()){
      if(isEngineDef(def)) continue;
      const z = state.zones[def.id]; if(!z) continue;
      const fx = cur.ox + z.x/100*cur.wFt, fy = cur.oy + z.y/100*cur.hFt;
      const fw = z.w/100*cur.wFt,          fh = z.h/100*cur.hFt;
      z.x = (fx-x1)/W*100; z.y = (fy-y1)/H*100; z.w = fw/W*100; z.h = fh/H*100;
    }
  }
  state.scale = { pxPerUnit:PPF, unit:"ft", stageWidthPx:W*PPF, stageHeightPx:H*PPF };
  state.units = "ft";
  state.planFrame = { ox:x1, oy:y1 };
  applyStageAspect();
  if(typeof refitElementsToScale === "function") refitElementsToScale();
  return true;
}

// ---- engine structure → main-app structural elements ----
function thickQuad(a, b, t){
  const dx=b.x-a.x, dy=b.y-a.y, L=Math.hypot(dx,dy)||1, nx=-dy/L*t/2, ny=dx/L*t/2;
  return [{x:a.x+nx,y:a.y+ny},{x:b.x+nx,y:b.y+ny},{x:b.x-nx,y:b.y-ny},{x:a.x-nx,y:a.y-ny}];
}
function bboxOf(pts){
  let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
  for(const p of pts){ x1=Math.min(x1,p.x); y1=Math.min(y1,p.y); x2=Math.max(x2,p.x); y2=Math.max(y2,p.y); }
  return { x1, y1, w:x2-x1, h:y2-y1 };
}
function toStructural(m, fr){
  const pct = p => ({ x:(p.x-fr.ox)/fr.wFt*100, y:(p.y-fr.oy)/fr.hFt*100 });
  const defs = [], zones = {};
  const wallCol = (typeof WALL_TYPES !== "undefined" && WALL_TYPES.wall) ? WALL_TYPES.wall.color : "#dde1eb";
  const doorCol = (typeof WALL_TYPES !== "undefined" && WALL_TYPES.door) ? WALL_TYPES.door.color : "#d8aa5a";
  const parents = PlanRender.wallParents(m);
  const roomName = Object.fromEntries((m.rooms||[]).map(r=>[r.id, r.name]));
  const push = (id, label, ptsFt, attrs, raw) => {
    const p = ptsFt.map(pct), bb = bboxOf(p);
    if(!(bb.w > 0) && !(bb.h > 0)) return;
    const w = bb.w || 0.01, h = bb.h || 0.01;
    defs.push(Object.assign({
      id, label, short:String(label).slice(0,10), risk:0,
      elementClass:"structural", custom:true, fixed:true, w, h,
      shapes:[{ type:"polygon", points:p.map(q=>({ x:(q.x-bb.x1)/w*100, y:(q.y-bb.y1)/h*100 })) }],
      rawDraw:Object.assign({ source:"engine" }, raw),
    }, attrs));
    zones[id] = { x:bb.x1, y:bb.y1, w, h, rotation:0, included:true, activeUse:false, locked:true };
  };

  for(const r of (m.rooms||[])){
    if(!PlanRender.validRoom(m, r)) continue;
    const mem = PlanRender.roomMembers(m, r);
    push("eng_"+r.id, r.name || "Room", r.nodes.map(id=>m.nodes[id]),
      { subtype:"floor", blocksMovement:false, zoneTag:"" },
      { engineKind:"room", engineId:r.id, members:{ walls:mem.walls, interiorWalls:mem.interiorWalls, openings:mem.openings } });
  }
  for(const w of (m.walls||[])){
    if(!m.nodes[w.a] || !m.nodes[w.b]) continue;
    const sp = PlanRender.wallSpans(m, w), t = w.thick || 0.5;
    const pr = parents[w.id] || [];
    const inRooms = pr.length ? " · " + pr.map(id=>roomName[id]).join(" / ") : "";
    // Wall type → what the sims see: sound walls block more noise, false walls
    // less; construction lines divide rooms but block neither people nor sound.
    const kind = PlanRender.wallKind(w), K = PlanRender.WALL_KINDS[kind];
    const kCol = (typeof WALL_TYPES !== "undefined" && WALL_TYPES[kind]) ? WALL_TYPES[kind].color : wallCol;
    const attrs = kind === "construction"
      ? { subtype:"construction", blocksMovement:false, stc:0, color:kCol, wallKind:kind }
      : { subtype:"wall", wallType:kind === "wall" ? "normal" : kind, blocksMovement:true, stc:PlanRender.wallStc(w), color:kCol, wallKind:kind };
    sp.solids.forEach(([ta, tb], k) => {
      if((tb-ta)*sp.L < 0.3) return;
      const a = { x:sp.a.x+(sp.b.x-sp.a.x)*ta, y:sp.a.y+(sp.b.y-sp.a.y)*ta };
      const b = { x:sp.a.x+(sp.b.x-sp.a.x)*tb, y:sp.a.y+(sp.b.y-sp.a.y)*tb };
      push(`eng_${w.id}_${k}`, K.label+inRooms, thickQuad(a, b, kind === "construction" ? Math.min(t, 0.25) : t),
        Object.assign({}, attrs), { engineKind:"wall", engineId:w.id, parentRooms:pr });
    });
    for(const g of sp.gaps){
      const o = g.o;
      const a = { x:sp.a.x+(sp.b.x-sp.a.x)*g.t0, y:sp.a.y+(sp.b.y-sp.a.y)*g.t0 };
      const b = { x:sp.a.x+(sp.b.x-sp.a.x)*g.t1, y:sp.a.y+(sp.b.y-sp.a.y)*g.t1 };
      if(o.kind === "window"){
        const gk = PlanRender.windowKind(o);
        push("eng_"+o.id, (gk === "standard" ? "Window" : PlanRender.WINDOW_KINDS[gk].label+" window")+inRooms, thickQuad(a, b, t),
          { subtype:"wall", wallType:"window", glazing:gk, blocksMovement:true, stc:PlanRender.openingStc(o), color:"#8fd0ff" },
          { engineKind:"opening", engineId:o.id, parentRooms:pr });
      } else {
        // clearWidthFt: the sims use it for door-width / exit-capacity checks
        // (the bounding box of a door piece is wall-thick, not door-wide).
        push("eng_"+o.id, (o.exit ? "Exit door" : "Door")+inRooms, thickQuad(a, b, t),
          Object.assign({ subtype:"door", blocksMovement:false, stc:PlanRender.openingStc(o), color:doorCol, clearWidthFt:o.w },
                        o.exit ? { cat:"exit" } : {}),
          { engineKind:"opening", engineId:o.id, parentRooms:pr });
      }
    }
  }
  return { defs, zones };
}

// Mirror the engine plan into state. opts.render=false skips evaluate/render.
function sync(opts){
  opts = opts || {};
  if(typeof state === "undefined" || !window.PlanRender) return;
  const m = state.engineModel;
  migrateLegacyElements();
  const prev = (state.structuralElements || []).filter(isEngineDef);
  const keep = {};                         // carry user flags (inc / act) across syncs
  for(const d of prev){ const z = state.zones[d.id]; if(z) keep[d.id] = { included:z.included, activeUse:z.activeUse }; delete state.zones[d.id]; }
  state.structuralElements = (state.structuralElements || []).filter(d => !isEngineDef(d));
  if(hasStructure(m)){
    ensureFrame(m);
    const fr = frame();
    if(fr){
      const { defs, zones } = toStructural(m, fr);
      for(const id in zones){ if(keep[id]) Object.assign(zones[id], keep[id]); }
      state.structuralElements = state.structuralElements.concat(defs);
      Object.assign(state.zones, zones);
    }
  }
  if(opts.render !== false){
    if(typeof evaluate === "function") evaluate();
    if(typeof render === "function") render();
  }
}
let _timer = null;
function schedule(){ clearTimeout(_timer); _timer = setTimeout(() => sync(), 150); }

// ---- main stage: draw the plan with the shared renderer ----
// Plan colours follow the page theme: light page → the plan editor's paper palette.
function stageTheme(){
  const light = document.documentElement.dataset.theme !== "dark";
  return light ? PlanRender.THEME.paper + "--sans:ui-sans-serif,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;--mono:ui-monospace,Consolas,monospace;"
               : PlanRender.THEME.stage;
}
function mkLayer(id, z){
  const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
  s.id = id;
  s.setAttribute("preserveAspectRatio", "none");
  s.dataset.z = z;
  return s;
}
function styleLayer(s){
  s.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:${s.dataset.z};` + stageTheme();
}
function stageSelection(){
  const id = state.selectedId; if(!id) return null;
  const def = allZoneDefs().find(d => d.id === id);
  return (def && isEngineDef(def)) ? { kind:def.rawDraw.engineKind, id:def.rawDraw.engineId } : null;
}
function renderStage(){
  const stage = document.getElementById("stage"); if(!stage || !window.PlanRender) return;
  let low = stage.querySelector("#planRooms"), high = stage.querySelector("#planWalls");
  const m = state.engineModel, fr = frame();
  if(!hasStructure(m) || !fr){ if(low) low.remove(); if(high) high.remove(); return; }
  if(!low){ low = mkLayer("planRooms", 1); stage.appendChild(low); }      // with the structural layer
  if(!high){ high = mkLayer("planWalls", 3); stage.appendChild(high); }   // above it, below the tools
  styleLayer(low); styleLayer(high);
  const vb = `${fr.ox*PPF} ${fr.oy*PPF} ${fr.wFt*PPF} ${fr.hFt*PPF}`;
  low.setAttribute("viewBox", vb); high.setAttribute("viewBox", vb);
  const sel = stageSelection();
  let hl = null;
  if(sel && sel.kind === "room"){
    const r = (m.rooms||[]).find(x => x.id === sel.id);
    if(r){ const mem = PlanRender.roomMembers(m, r); hl = { walls:new Set(mem.walls.concat(mem.interiorWalls)), openings:new Set(mem.openings) }; }
  }
  const labels = state.showLabels !== false;
  // the same display unit as Edit plan (Drawing › Units); else the calibration's unit
  const o = { zoom:(stage.clientWidth || 1)/(fr.wFt*PPF), unit:(m && m.unit) || (state.scale && state.scale.unit) || "ft",
              isSel:(k, id) => !!(sel && sel.kind === k && sel.id === id), hl, labels, dims:labels };
  low.innerHTML  = PlanRender.roomsSvg(m, o);
  high.innerHTML = PlanRender.wallsSvg(m, o) + PlanRender.openingsSvg(m, o) + (labels ? PlanRender.dimsSvg(m, o) : "");
}

// ---- sidebar: room → its walls / doors / windows ----
function treeOrder(items){
  const eng = items.filter(isEngineDef), legacy = items.filter(d => !isEngineDef(d));
  const rooms = eng.filter(d => d.rawDraw.engineKind === "room").sort((a,b)=>String(a.label).localeCompare(String(b.label)));
  const out = [], placed = new Set();
  for(const r of rooms){
    out.push({ def:r, depth:0 }); placed.add(r.id);
    for(const d of eng){
      if(d.rawDraw.engineKind === "room") continue;
      if((d.rawDraw.parentRooms || []).includes(r.rawDraw.engineId)){ out.push({ def:d, depth:1 }); placed.add(d.id); }
    }
  }
  for(const d of eng) if(!placed.has(d.id)) out.push({ def:d, depth:0 });   // walls not in any room
  for(const d of legacy) out.push({ def:d, depth:0 });
  return out;
}

// ---- tools & amenities: ONE store (defs + state.zones), seen in feet ----
// The main app keeps every element as a def + a %-of-stage zone; MOSA, the
// optimizer, presets, the transform panel, drag, import/export all read and
// write those. The Layout Engine shows the same elements in feet through the
// frame and writes edits straight back, so both views edit one store.
const isElementDef = d => !!d && d.elementClass !== "structural";
function zoneToFt(fr, z){
  return { x: fr.ox + (z.x + z.w/2)/100*fr.wFt, y: fr.oy + (z.y + z.h/2)/100*fr.hFt,
           w: z.w/100*fr.wFt, h: z.h/100*fr.hFt, rot: z.rotation || 0 };
}
function ftToZone(fr, e, z){
  z.w = e.w/fr.wFt*100; z.h = e.h/fr.hFt*100;
  z.x = (e.x - fr.ox)/fr.wFt*100 - z.w/2; z.y = (e.y - fr.oy)/fr.hFt*100 - z.h/2;
  z.rotation = e.rot || 0;
}
// Engine view: one instance per included element zone, in feet. Besides tools
// and amenities this includes structure drawn OUTSIDE the engine (the older
// wall editor's walls, floors and blockers, imported structural pieces) so it
// can be moved there too. Engine-drawn structure is the node graph itself.
// Draw order: floors, other structure, then tools on top.
function elements(){
  const fr = frame(); if(!fr) return [];
  const out = [];
  for(const d of allZoneDefs()){
    if(!d || isEngineDef(d)) continue;
    const z = state.zones[d.id]; if(!z || z.included === false) continue;
    const f = zoneToFt(fr, z);
    const structural = d.elementClass === "structural";
    out.push({ id:d.id, defId:d.id, cls: structural ? "structural" : (d.elementClass || "tool"),
               structural, floor: structural && d.subtype === "floor",
               x:f.x, y:f.y, w:f.w, h:f.h, rot:f.rot, activeUse:!!z.activeUse, locked:!!z.locked });
  }
  const rank = e => e.floor ? 0 : (e.structural ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}
// Lock / unlock an element (the same flag the Layout Builder's lock uses).
function setLocked(id, on){
  const z = state.zones[id]; if(!z) return false;
  z.locked = !!on; return true;
}
// Write an engine instance {id,x,y,w,h,rot} (feet) back to its zone. Grows a
// fit-mode frame to contain it; in image mode it is kept on the image.
function writeElement(e){
  const z = state.zones[e.id]; if(!z) return false;
  if(window.Plans && Plans.multi()) z.plan = Plans.activeId();   // it stands on the floor plan shown
  const r = Math.hypot(e.w/2, e.h/2);
  ensureFrame(state.engineModel, { x1:e.x-r, y1:e.y-r, x2:e.x+r, y2:e.y+r });
  const fr = frame(); if(!fr) return false;
  if(fr.mode === "image"){
    // keep it on the image by its turned extent: a 10-ft TV turned 90° is 0.3 ft wide
    // across, not 10 (clamping by the unturned size pushed long items off walls near the edge)
    const a = (e.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const hx = c * e.w / 2 + s * e.h / 2, hy = s * e.w / 2 + c * e.h / 2;
    if(2 * hx < fr.wFt) e.x = Math.max(fr.ox + hx, Math.min(fr.ox + fr.wFt - hx, e.x));
    if(2 * hy < fr.hFt) e.y = Math.max(fr.oy + hy, Math.min(fr.oy + fr.hFt - hy, e.y));
  }
  ftToZone(fr, e, z);
  // keep the real size on the def so a later rescale preserves it
  const def = allZoneDefs().find(d => d.id === e.id);
  if(def){ const u = (state.scale && state.scale.unit) || "ft", k = u === "m" ? 0.3048 : 1;
    // a copy made a different size is a different item (its own type / id)
    if(typeof noteItemResized === "function" && Number.isFinite(def.wReal) && Number.isFinite(def.hReal)){
      const kf = def.realUnit === "m" ? 1 / 0.3048 : 1;
      noteItemResized(def, def.wReal * kf, def.hReal * kf, e.w, e.h);
    }
    def.wReal = +(e.w*k).toFixed(3); def.hReal = +(e.h*k).toFixed(3); def.realUnit = u;
    // a table / shelf's usable zone keeps its depth in feet when it is resized
    if(def.zoneSpec && typeof furnitureZonesFromSpec === "function") def.operatorFootprints = furnitureZonesFromSpec(def.zoneSpec, e.w, e.h); }
  return true;
}
function _duplicateDef(def){
  const ids = new Set((typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).map(d => d.id));
  let n = 2, id = def.id + "_" + n; while(ids.has(id)){ n++; id = def.id + "_" + n; }
  const copy = JSON.parse(JSON.stringify(def));
  copy.id = id; copy.custom = true;
  // the copy is the same type as the original (grouped with it), named from the base name
  if(!def.typeId) def.typeId = typeof itemTypeKey === "function" ? itemTypeKey(def) : def.id;
  copy.typeId = def.typeId;
  const base = typeof labelBase === "function" ? labelBase(def.label || def.id) : (def.label || def.id);
  const taken = new Set((typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).map(d => d.label));
  let k = 2; while(taken.has(base + " " + k)) k++;
  copy.label = base + " " + k; if(def.short) copy.short = (typeof labelBase === "function" ? labelBase(def.short) : def.short) + " " + k;
  // a copy is a new item: its own tag, on this alternative's list, not "listed on" a table
  delete copy.tag; delete copy.boeOn;
  delete copy.ws;   // not in a workstation (js/workstations.js › duplicate puts copies of a whole station in one)
  if(Array.isArray(def.alts) || window.Boe) copy.alts = [state.preset || "current"];
  (def.elementClass === "amenity" ? state.amenityElements
    : def.elementClass === "structural" ? state.structuralElements : state.customElements).push(copy);
  return copy;
}
// Put an element on the plan at pt (feet). If that element is already placed,
// another instance is a copy of its definition (the store holds one zone per def).
function placeDef(defId, pt, size){
  const def = allZoneDefs().find(d => d.id === defId); if(!def) return null;
  const z0 = state.zones[def.id];
  const target = (z0 && z0.included !== false) ? _duplicateDef(def) : def;
  const z = state.zones[target.id] || (state.zones[target.id] = { x:0, y:0, w:5, h:5, rotation:0, activeUse:false });
  z.included = true; z.locked = false;
  writeElement({ id:target.id, x:pt.x, y:pt.y, w:size.w, h:size.h, rot:size.rot || 0 });
  return target.id;
}
// Remove: copies / custom elements are deleted; library elements are excluded.
function removeElement(id){
  const drop = arr => { const i = arr.findIndex(d => d.id === id); if(i < 0) return false; arr.splice(i, 1); return true; };
  const sd = (state.structuralElements || []).find(d => d.id === id);
  const dropStruct = () => !!(sd && !isEngineDef(sd) && sd.custom && drop(state.structuralElements));
  if(drop(state.customElements) || drop(state.amenityElements) || dropStruct()){ delete state.zones[id]; if(state.selectedId === id) state.selectedId = null; }
  else if(state.zones[id]) state.zones[id].included = false;
}
// Before consolidation the engine kept its own tool instances in
// engineModel.elements, invisible to the main app. Move them into the store
// once (an element whose def is already placed becomes a copy, so nothing is lost).
function migrateLegacyElements(){
  const m = state.engineModel;
  if(!m || !Array.isArray(m.elements)) return 0;
  const list = m.elements; delete m.elements;
  let n = 0;
  for(const e of list){
    if(!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
    if(placeDef(e.defId, { x:e.x, y:e.y }, { w:e.w || 4, h:e.h || 3, rot:e.rot || 0 })) n++;
  }
  if(n && typeof saveAppState === "function") saveAppState();
  return n;
}

// Undo support for engine edits: the element store plus the frame it is
// expressed in (placing or moving a tool can grow a fit-mode frame, which
// re-maps every zone). The caller serialises it, so this is a deep copy.
function storeSnapshot(){
  return { zones:state.zones, custom:state.customElements, amenity:state.amenityElements,
           structural:(state.structuralElements || []).filter(d => !isEngineDef(d)),
           planFrame:state.planFrame || null, scale:state.scale || null, units:state.units,
           workstations:state.workstations || {}, wsTypes:state.wsTypes || {} };
}
function storeRestore(o){
  if(!o) return;
  state.customElements = o.custom || []; state.amenityElements = o.amenity || [];
  if(Array.isArray(o.structural))      // engine pieces are rebuilt by the next sync
    state.structuralElements = (state.structuralElements || []).filter(isEngineDef).concat(o.structural);
  state.zones = o.zones || {};
  if(o.workstations) state.workstations = o.workstations;
  if(o.wsTypes) state.wsTypes = o.wsTypes;
  state.planFrame = o.planFrame || null;
  if(o.scale) state.scale = o.scale;
  if(o.units) state.units = o.units;
  applyStageAspect();
}

window.PlanSync = { frame, ensureFrame, toStructural, sync, schedule, renderStage, treeOrder,
                    isEngineDef, applyStageAspect, hasStructure,
                    elements, writeElement, placeDef, duplicateDef:_duplicateDef, removeElement, storeSnapshot, storeRestore, migrateLegacyElements, setLocked,
                    zoneToFt, ftToZone, isElementDef };

})();
