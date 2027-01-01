"use strict";
/* ------------------------------------------------------------------
   7. RENDERING — stage, regions, zones, clearance, flow lines
   ------------------------------------------------------------------ */
const stageEl = document.getElementById("stage");

function renderRegions(){
  stageEl.querySelectorAll(".region-shade").forEach(n=>n.remove());
  REGIONS.forEach(r=>{
    const d = document.createElement("div");
    d.className = "region-shade";
    d.style.left = r.x+"%"; d.style.top = r.y+"%";
    d.style.width = r.w+"%"; d.style.height = r.h+"%";
    d.style.background = r.color;
    d.innerHTML = `<span class="lbl">${r.label}</span>`;
    stageEl.appendChild(d);
  });
}

/* X/Y coordinate reference grid on the stage. Lines are drawn in a
   preserveAspectRatio="none" SVG (so they map to stage %), while the
   coordinate labels are HTML divs positioned by % so text isn't stretched.
   Labels show real units when a scale is calibrated, otherwise percent. */
function renderGrid(){
  stageEl.querySelectorAll(".coord-grid,.cg-label").forEach(n=>n.remove());
  if(!state.showGrid) return;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "coord-grid");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  const step = 10;
  let lines = "";
  for(let p = 0; p <= 100; p += step){
    const major = (p % 50 === 0);
    const cls = major ? "cg-line cg-major" : "cg-line";
    lines += `<line x1="${p}" y1="0" x2="${p}" y2="100" class="${cls}"/>`;
    lines += `<line x1="0" y1="${p}" x2="100" y2="${p}" class="${cls}"/>`;
  }
  svg.innerHTML = lines;
  stageEl.appendChild(svg);
  // Coordinate labels are only meaningful in real units. Without a calibrated
  // scale, show the gridlines alone (no percent labels) so the layout builder
  // never displays meaningless percentages.
  const scaled = (typeof hasScale === "function") && hasScale();
  if(!scaled) return;
  const frag = document.createDocumentFragment();
  for(let p = step; p < 100; p += step){
    const xl = document.createElement("div");
    xl.className = "cg-label cg-x";
    xl.style.left = p + "%";
    xl.textContent = pctToUnits(p, "x").toFixed(0);
    frag.appendChild(xl);
    const yl = document.createElement("div");
    yl.className = "cg-label cg-y";
    yl.style.top = p + "%";
    yl.textContent = pctToUnits(p, "y").toFixed(0);
    frag.appendChild(yl);
  }
  // Unit marker in the corner.
  const corner = document.createElement("div");
  corner.className = "cg-label cg-origin";
  corner.textContent = state.scale.unit;
  frag.appendChild(corner);
  stageEl.appendChild(frag);
}

function renderFlowLines(){
  stageEl.querySelectorAll(".flow-line,.flow-label").forEach(n=>n.remove());
  if(!state.showFlow) return;

  // Connector corridor centerline (vertical)
  const conn = state.zones.connector;
  if(conn){
    const c = rect(conn);
    const line = document.createElement("div");
    line.className="flow-line";
    line.style.left=(c.cx)+"%";
    line.style.top=c.y1+"%";
    line.style.width="0";
    line.style.height=(c.y2-c.y1)+"%";
    line.style.borderTop="0";
    line.style.borderLeft="2px dashed rgba(122,160,255,.55)";
    stageEl.appendChild(line);
    const lbl = document.createElement("div");
    lbl.className="flow-label";
    lbl.style.left=(c.cx-7)+"%"; lbl.style.top=(c.y1-3)+"%";
    lbl.textContent="Connector";
    stageEl.appendChild(lbl);
  }
  // Egress lines: entrance -> exitN, entrance -> exitS
  drawEgress("entrance","exitN");
  drawEgress("entrance","exitS");
}
function drawEgress(aId,bId){
  if(!state.zones[aId] || !state.zones[bId]) return;
  const a = rect(state.zones[aId]);
  const b = rect(state.zones[bId]);
  const ln = document.createElement("div");
  ln.className="flow-line";
  // SVG-style approximation using a rotated div
  const x1=a.cx, y1=a.cy, x2=b.cx, y2=b.cy;
  const len = Math.hypot(x2-x1, y2-y1);
  const angle = Math.atan2(y2-y1, x2-x1) * 180/Math.PI;
  ln.style.left = x1+"%";
  ln.style.top  = y1+"%";
  ln.style.width = len+"%";
  ln.style.height = "0";
  ln.style.transformOrigin = "0 0";
  ln.style.transform = `rotate(${angle}deg)`;
  ln.style.borderTop = "1.5px dashed rgba(255,90,110,.45)";
  stageEl.appendChild(ln);
}

function renderZones(){
  // Remove old
  stageEl.querySelectorAll(".zone,.clearance").forEach(n=>n.remove());

  for(const def of allZoneDefs()){
    const z = state.zones[def.id];
    if(!z) continue;
    // Excluded ("inc" toggle off) → hide entirely from the stage.
    if(z.included === false) continue;
    // Engine-sourced rooms/walls/doors are drawn by the plan layer (PlanSync.renderStage).
    if(def.rawDraw && def.rawDraw.source === "engine") continue;


    const el = document.createElement("div");
    el.className = `zone r${def.risk} ${def.fixed?"fixed":""}`;
    if(def.elementClass === "structural"){
      el.classList.add("struct-" + (def.subtype || "wall"));
      if(def.wallType) el.classList.add("wall-" + def.wallType);
    }
    if(def.elementClass === "amenity"){
      el.classList.add("amenity");
    }
    // Custom elements with a real footprint drop the boxy fill/border so
    // the composite SVG inside is the only thing the user sees as the
    // element's "shape" (the bounding rect is still clickable/draggable).
    if(def.custom && def.shapes && def.shapes.length){
      el.classList.add("shape-only");
    }
    if(state.selectedId === def.id) el.classList.add("selected");
    if(z.included === false) el.classList.add("excluded");
    if(z.activeUse) el.classList.add("active-use-on");
    el.dataset.id = def.id;
    el.style.left = z.x+"%";
    el.style.top  = z.y+"%";
    el.style.width  = z.w+"%";
    el.style.height = z.h+"%";
    // Category order drives stage layering: earlier categories sit
    // behind, later ones in front. Zones without a category fall back
    // to a baseline so they don't collide with intentional layering.
    // Layering: structural (walls/floors/doors) is always the bottom layer
    // so tools and amenities draw on top of it. Categorized tools layer by
    // category order above that; everything else sits in between.
    if(def.elementClass === "structural"){
      el.style.zIndex = "1";
    } else if(isSurfaceDef(def)){
      el.style.zIndex = "6";            // tables / shelves: under the items on them
      el.classList.add("surface");
      if(isFurnitureDef(def)) el.classList.add("furniture", "furn-" + (def.subtype || "table"));
    } else if(isFurnitureDef(def)){
      el.style.zIndex = "7";            // chairs, cabinets
      el.classList.add("furniture", "furn-" + (def.subtype || "chair"));
    } else if(def.cat && Array.isArray(state.categories)){
      const idx = state.categories.findIndex(c => c.id === def.cat);
      el.style.zIndex = String(idx >= 0 ? 10 + idx : 8);
    } else {
      el.style.zIndex = "8";
    }
    if(z.rotation){
      el.style.transform = `rotate(${z.rotation}deg)`;
      el.style.transformOrigin = "center center";
    }

    // Amenities keep their marker icon/label visible even when labels are
    // off — the icon is the element's identity, not a name annotation.
    const isAmenity = def.elementClass === "amenity";
    const labelHidden = state.showLabels === false && !isAmenity;
    el.innerHTML = `
      <div class="row1" style="${labelHidden ? "display:none" : ""}">
        <span class="lbl" title="${def.label}${def.description ? "\n" + def.description : ""}">${def.label}</span>
        <span class="warn-ico" data-ico></span>
      </div>
      <div class="badge" style="${labelHidden ? "display:none" : ""}">R${def.risk} · ${RISK_TAGS[def.risk]}</div>
    `;

    // For custom elements with composite footprints, overlay an SVG
    // showing the actual shape + axis + risk vectors (in local 0-100
    // coords). The bounding rect is still the zone div itself.
    if(def.custom && def.shapes && def.shapes.length){
      const svg = buildCompositeSVG(def);
      if(svg) el.appendChild(svg);
    }

    stageEl.appendChild(el);
    attachZoneInteractions(el, def);
  }
}

/* Build an SVG node visualizing a custom element's composite footprint,
   principal axis, and risk vectors in its local 0-100 coordinate
   space. Stored as an overlay inside the .zone div. */
function buildCompositeSVG(def){
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class","composite-svg");
  svg.setAttribute("viewBox","0 0 100 100");
  svg.setAttribute("preserveAspectRatio","none");

  // Inline marker defs so arrowheads work outside the builder's
  // preview canvas. Each marker gets a per-zone-unique id since
  // multiple .composite-svg elements share the page.
  const uid = def.id;
  const defsNode = document.createElementNS(ns,"defs");
  defsNode.innerHTML = `
    <marker id="kb-${uid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" fill="#ff5e6e"/>
    </marker>
    <marker id="mat-${uid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" fill="#e8a83b"/>
    </marker>
    <marker id="axis-${uid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" fill="#f5d76e"/>
    </marker>
  `;
  svg.appendChild(defsNode);

  // 1) footprint shapes
  (def.shapes || []).forEach(sh=>{
    if(sh.type === "rect"){
      const r = document.createElementNS(ns,"rect");
      r.setAttribute("class","fp");
      r.setAttribute("x", sh.x); r.setAttribute("y", sh.y);
      r.setAttribute("width", sh.w); r.setAttribute("height", sh.h);
      if(sh.rotation){
        r.setAttribute("transform", `rotate(${sh.rotation} ${sh.x + sh.w/2} ${sh.y + sh.h/2})`);
      }
      svg.appendChild(r);
    } else if(sh.type === "circle"){
      const c = document.createElementNS(ns,"circle");
      c.setAttribute("class","fp");
      c.setAttribute("cx", sh.x); c.setAttribute("cy", sh.y);
      c.setAttribute("r", sh.radius);
      svg.appendChild(c);
    } else if(sh.type === "polygon"){
      // Free-form footprint (walls, doors, rooms) drawn in the wall editor.
      const poly = document.createElementNS(ns,"polygon");
      poly.setAttribute("class","fp");
      poly.setAttribute("points", (sh.points||[]).map(p=>`${p.x},${p.y}`).join(" "));
      // Per-instance color (from the editable wall-type key) overrides CSS.
      if(def.color){
        poly.style.stroke = def.color;
        poly.style.fill   = def.color;
        poly.style.fillOpacity = (def.subtype === "construction") ? 0.14
                               : (def.subtype === "floor") ? 0 : 0.55;
      }
      svg.appendChild(poly);
    }
  });

  // 2) risk vectors (drawn before axis so axis sits on top). Each kind
  // now stores an array of entries; we also fall back to the legacy
  // singular fields so old saves keep rendering.
  const axisAngle = (def.principalAxis && def.principalAxis.angle) || 0;
  const _eachZone = (arr, legacy, cls) => {
    const list = Array.isArray(arr) && arr.length ? arr
              : (legacy && legacy.type && legacy.type !== "none" ? [legacy] : []);
    for(const e of list) drawRiskZone(svg, e, cls, axisAngle, uid);
  };
  _eachZone(def.operatorFootprints,    def.operatorFootprint,    "op");
  _eachZone(def.maintenanceFootprints, def.maintenanceFootprint, "mt");
  _eachZone(def.kickbackVectors,       def.kickbackVector,       "kb");
  _eachZone(def.materialVectors,       def.materialVector,       "mat");
  // activity zones: a margin of N ft around the item (→ % of its box), or a shape / radius in %
  if(typeof activityZoneList === "function"){
    const z = state.zones[def.id], du = typeof stageDimsUnits === "function" ? stageDimsUnits() : null;
    const uf = (state.scale && state.scale.unit === "m") ? 0.3048 : 1;
    for(const e of activityZoneList(def)){
      const cls = "act" + (e.fenced ? " fenced" : "");
      if(e.type !== "margin"){ drawRiskZone(svg, e, cls, axisAngle, uid); continue; }
      const wU = z && du ? z.w / 100 * du.w : 0, hU = z && du ? z.h / 100 * du.h : 0;
      const m = Math.max(0, +e.ft || 0) * uf, px = wU > 0 ? m / wU * 100 : 0, py = hU > 0 ? m / hU * 100 : 0;
      const r = document.createElementNS(ns, "rect");
      r.setAttribute("class", cls);
      r.setAttribute("x", -px); r.setAttribute("y", -py); r.setAttribute("width", 100 + 2 * px); r.setAttribute("height", 100 + 2 * py);
      svg.appendChild(r);
    }
  }

  // 3) principal axis
  if(def.principalAxis && def.principalAxis.length > 0){
    const ang = axisAngle * Math.PI / 180;
    const len = def.principalAxis.length;
    const x2 = 50 + Math.cos(ang) * len/2;
    const y2 = 50 + Math.sin(ang) * len/2;
    const line = document.createElementNS(ns,"line");
    line.setAttribute("class","axis");
    line.setAttribute("x1","50"); line.setAttribute("y1","50");
    line.setAttribute("x2", x2); line.setAttribute("y2", y2);
    line.setAttribute("marker-end", `url(#axis-${uid})`);
    svg.appendChild(line);
  }
  return svg;
}

function drawRiskZone(svg, zone, cls, axisAngle, uid){
  if(!zone || zone.type === "none") return;
  const ns = "http://www.w3.org/2000/svg";
  const ang = axisAngle || 0;
  // Resolve the offset exactly like the Element Builder live preview: prefer
  // offsetX/offsetY, fall back to the legacy single `offset` along the axis.
  // (Previously the stage ignored offsetX/offsetY, so footprints rendered
  // centered on the tool and didn't match the preview.)
  let ox = zone.offsetX, oy = zone.offsetY;
  if(ox === undefined && zone.offset !== undefined){
    const a = ang * Math.PI / 180;
    ox = Math.cos(a) * zone.offset; oy = Math.sin(a) * zone.offset;
  }
  ox = ox || 0; oy = oy || 0;
  if(zone.type === "radius"){
    const c = document.createElementNS(ns,"circle");
    c.setAttribute("class", cls);
    c.setAttribute("cx", 50 + ox); c.setAttribute("cy", 50 + oy);
    c.setAttribute("r", zone.radius || 30);
    svg.appendChild(c);
  } else if(zone.type === "shape"){
    const r = document.createElementNS(ns,"rect");
    r.setAttribute("class", cls);
    const w = zone.w || 40, h = zone.h || 20;
    r.setAttribute("x", 50 - w/2 + ox);
    r.setAttribute("y", 50 - h/2 + oy);
    r.setAttribute("width", w);
    r.setAttribute("height", h);
    r.setAttribute("transform", `rotate(${ang} ${50 + ox} ${50 + oy})`);
    svg.appendChild(r);
  } else if(zone.type === "vector"){
    // Vector cones are drawn at the stage level (see renderVectorOverlay)
    // so they extend until they hit a wall/door. Skip per-element render.
  }
}

function applyZoneFlagDecorations(){
  // Map zone id -> worst severity. Only the FIRST zone in a flag's
  // zone list is treated as "primary" (the cause). Subsequent zones
  // are contextual (e.g. "obstructed exit") and should not receive a
  // warning icon — they are referenced for explanatory text only.
  // Also skip fixed zones from icon decoration so labels stay readable.
  const fixedIds = new Set(ZONE_DEFS.filter(d=>d.fixed).map(d=>d.id));
  const idToWorst = {};
  for(const f of state.flags){
    const primary = (f.zones||[])[0];
    if(!primary || fixedIds.has(primary)) continue;
    const cur = idToWorst[primary];
    const order = {crit:3, warn:2, notice:1};
    if(!cur || order[f.severity] > order[cur]) idToWorst[primary] = f.severity;
  }
  stageEl.querySelectorAll(".zone").forEach(el=>{
    const id = el.dataset.id;
    const ico = el.querySelector("[data-ico]");
    const sev = idToWorst[id];
    el.classList.remove("flagged","crit","warn","notice");
    ico.className = "warn-ico";
    ico.textContent = "";
    if(sev){
      el.classList.add("flagged", sev);
      ico.classList.add(sev);
      ico.textContent = sev === "crit" ? "⚠" : (sev === "warn" ? "▲" : "•");
    }
  });
}

/* ------------------------------------------------------------------
   8. POINTER INTERACTIONS — drag + click-to-select
   ------------------------------------------------------------------ */
// The main page is a viewer: a click selects an element (its details card
// opens), a double-click opens it in the plan editor. Moving and editing
// happen in Edit plan.
function attachZoneInteractions(el, def){
  el.addEventListener("pointerdown", (e)=>{ e.stopPropagation(); });
  el.addEventListener("click", (e)=>{ e.stopPropagation(); selectZone(def.id); });
  el.addEventListener("dblclick", (e)=>{ e.stopPropagation(); if(typeof editInPlan === "function") editInPlan(def.id); });
}

// Legacy alias retained in case any code still calls attachDrag.
function attachDrag(el, def){ attachZoneInteractions(el, def); }
/* ------------------------------------------------------------------
   10. RENDER LEFT + RIGHT PANELS
   ------------------------------------------------------------------ */
// The weights being edited: "global" or a room use id (Weights › "Weights for").
let _wScope = "global";
const _wEsc = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function renderMetrics(){
  const body = document.getElementById("metricsBody");
  body.innerHTML = "";
  const blend = typeof useWeightBlend === "function" ? useWeightBlend() : [];
  if(_wScope !== "global" && !OCC_USES.some(u => u.id === _wScope)) _wScope = "global";
  const scope = _wScope, own = scope !== "global" && hasUseWeights(scope);
  const wOf = id => scope === "global" ? globalMetricWeight(id) : useMetricWeight(scope, id);
  body.appendChild(weightScopeEl(blend));
  let total = 0; for(const md of METRIC_DEFS) total += wOf(md.id);
  const blended = blend.some(x => x.own);
  let lastKind = null;
  for(const md of METRIC_DEFS){
    if(md.kind !== lastKind){   // section headings: from the code checks / design preferences
      lastKind = md.kind;
      const h = document.createElement("div"); h.className = "metric-sec";
      h.textContent = md.kind === "code" ? "From the code checks" : md.kind === "zones" ? "Work zones (operators, maintenance, kickback)" : "Layout preferences (measured in feet)";
      body.appendChild(h);
    }
    const raw = state.metrics[md.id], na = raw == null, v = na ? 0 : raw;
    const pct = na ? 0 : ((v-1)/4)*100;
    const wPct = Math.round(wOf(md.id) * 100), here = Math.round(metricWeight(md.id, blend) * 100);
    const why = (state.metricInfo && state.metricInfo[md.id]) || "";
    const div = document.createElement("div");
    div.className = "metric" + (md.sim ? " clickable" : "") + (na ? " na" : "");
    div.title = md.sim ? `${why}. Click to show the ${md.label.toLowerCase()} heatmap and its checks.` : why;
    div.innerHTML = `
      <div class="lbl">
        <span>${md.label}</span>
        <b>${na ? "n/a" : v.toFixed(1) + "/5"}
          <span class="metric-w-wrap" title="Weight: your priority for this bar${scope === "global" ? "" : " in rooms used as " + occUse(scope).label.toLowerCase()} (edit to re-weight the score)">
            <input class="metric-w" type="number" min="0" max="100" step="1" value="${wPct}" aria-label="${md.label} weight" />%${blended && here !== wPct ? `<small class="metric-w-here" title="The weight this floor plan uses: its rooms' weights blended by floor area">→ ${here}% here</small>` : ""}
          </span>
        </b>
      </div>
      <div class="bar rev"><i style="width:${pct}%"></i></div>
      <div class="metric-why">${why}</div>
    `;
    div.addEventListener("click", (e)=>{
      if(e.target.closest(".metric-w-wrap") || !md.sim) return;  // editing weight / no heatmap for this bar
      if(typeof runSingleSim === "function") runSingleSim(md.sim);
    });
    const wInput = div.querySelector(".metric-w");
    wInput.addEventListener("click", e=>e.stopPropagation());
    wInput.addEventListener("change", ()=>{
      const val = parseFloat(wInput.value);
      if(!Number.isFinite(val) || val < 0) return;
      if(scope === "global"){ state.metricWeights = state.metricWeights || defaultMetricWeights(); state.metricWeights[md.id] = val / 100; }
      else { state.useWeights = state.useWeights || {};
        if(!state.useWeights[scope]){ const o = {}; for(const m of METRIC_DEFS) o[m.id] = globalMetricWeight(m.id); state.useWeights[scope] = o; }   // first edit: start from the global weights
        state.useWeights[scope][md.id] = val / 100; }
      weightsChanged();
    });
    body.appendChild(div);
  }
  // Total-weight readout + reset.
  const tot = document.createElement("div");
  tot.className = "metric-total";
  const custom = scope === "global" ? !!state.metricWeights : own;
  tot.innerHTML = `<span>Total weight${scope === "global" ? "" : ` (${_wEsc(occUse(scope).label.toLowerCase())})`}</span><b class="${Math.round(total*100)!==100?'off':''}">${Math.round(total*100)}%</b>` +
    (custom ? `<button class="metric-w-reset" title="${scope === "global" ? "Reset to the default weights" : "Rooms of this use follow the global weights again"}">${scope === "global" ? "reset" : "use global"}</button>` : ``);
  const rb = tot.querySelector(".metric-w-reset");
  if(rb) rb.addEventListener("click", ()=>{
    if(scope === "global") state.metricWeights = null; else if(state.useWeights){ delete state.useWeights[scope]; if(!Object.keys(state.useWeights).length) state.useWeights = null; }
    weightsChanged();
  });
  body.appendChild(tot);
}
function weightsChanged(){
  evaluate(); render();
  if(typeof saveAppState === "function") saveAppState();
  if(window.Plans && Plans.rescoreOthers) try { Plans.rescoreOthers(); } catch(e){ console.warn("[weights] rescoring the other floor plans failed.", e); }   // their weights changed too
}
// "Weights for": the global set or one room use's; the blend this floor plan uses.
function weightScopeEl(blend){
  const el = document.createElement("div"); el.className = "metric-scope";
  const scope = _wScope, inPlan = new Map(blend.map(x => [x.use, x]));
  const opt = u => { const b = inPlan.get(u.id); return `<option value="${u.id}" ${scope === u.id ? "selected" : ""}>${_wEsc(u.label)}${b ? ` · ${Math.round(b.frac * 100)}% of this plan` : ""}${hasUseWeights(u.id) ? " · own weights" : ""}</option>`; };
  const here = OCC_USES.filter(u => inPlan.has(u.id)), rest = OCC_USES.filter(u => !inPlan.has(u.id));
  let h = `<label class="ms-row"><span>Weights for</span><select id="wScope" aria-label="Which weights to edit">` +
    `<option value="global" ${scope === "global" ? "selected" : ""}>Every room (global)</option>` +
    (here.length ? `<optgroup label="Room uses on this floor plan">${here.map(opt).join("")}</optgroup>` : "") +
    `<optgroup label="${here.length ? "Other room uses" : "Room uses"}">${rest.map(opt).join("")}</optgroup></select></label>`;
  if(scope === "global") h += `<p class="ms-note">Rooms whose use has no weights of its own follow these. Pick a use to give it its own (a shop can weigh fire and fumes more than a classroom).</p>`;
  else if(!hasUseWeights(scope)) h += `<p class="ms-note">Rooms used as <b>${_wEsc(occUse(scope).label.toLowerCase())}</b> follow the global weights. Edit a weight below to give them their own, or <button type="button" class="link-btn" id="wSuggest">start from the suggested weights</button>.</p>`;
  else h += `<p class="ms-note">Rooms used as <b>${_wEsc(occUse(scope).label.toLowerCase())}</b> have their own weights. <button type="button" class="link-btn" id="wSuggest">Suggested weights</button></p>`;
  if(blend.length) h += `<p class="ms-blend" title="Each room's use is set in Edit plan (select the room › Used as). The floor plan's weights are its rooms' weights blended by floor area.">This floor plan: ${blend.map(x => `${_wEsc(x.label)} ${Math.round(x.frac * 100)}%${x.own ? " (own weights)" : ""}`).join(" · ")}${blend.some(x => x.own) ? "" : ", all on the global weights"}.</p>`;
  else h += `<p class="ms-blend">No rooms drawn on this floor plan: it uses the global weights.</p>`;
  el.innerHTML = h;
  el.querySelector("#wScope").addEventListener("change", e => { _wScope = e.target.value; renderMetrics(); });
  const sg = el.querySelector("#wSuggest");
  if(sg) sg.addEventListener("click", () => { state.useWeights = state.useWeights || {}; state.useWeights[scope] = suggestedUseWeights(scope); weightsChanged(); });
  return el;
}

/* ------------------------------------------------------------------
   10.7 HEATMAP — visualize how a metric varies across the stage.
   Each metric defines a scalar field in [0, 1] (0 = cool/good,
   1 = hot/risky). Click a metric in the sidebar to toggle.
   ------------------------------------------------------------------ */
function _heatmapField(key, x, y, defsIn){
  const Z = state.zones;
  const defs = defsIn || allZoneDefs();   // renderHeatmap passes one list for all 784 cells
  const dist01 = (d, max) => Math.min(1, d / max);
  function nearestDist(filter){
    let best = Infinity;
    for(const d of defs){
      if(!filter(d)) continue;
      const z = Z[d.id]; if(!z) continue;
      const cx = z.x + z.w/2, cy = z.y + z.h/2;
      const dd = Math.hypot(x - cx, y - cy);
      if(dd < best) best = dd;
    }
    return best === Infinity ? 100 : best;
  }
  function densityWithin(radius, filter){
    let n = 0;
    for(const d of defs){
      if(filter && !filter(d)) continue;
      const z = Z[d.id]; if(!z) continue;
      const cx = z.x + z.w/2, cy = z.y + z.h/2;
      if(Math.hypot(x - cx, y - cy) < radius) n++;
    }
    return n;
  }
  switch(key){
    case "safety":     return 1 - dist01(nearestDist(d=>d.risk >= 4), 35);
    case "congestion": return Math.min(1, densityWithin(12, d=>!d.fixed) / 6);
    case "toolRisk":   return dist01(nearestDist(d=>d.id === "mainDesk"), 70);
    case "access":     return dist01(nearestDist(d=>d.cat === "exit"), 70);
    case "workflow":   return dist01(nearestDist(d=>d.id === "asm1" || d.id === "asm2"), 55);
    case "flex":       return Math.min(1, densityWithin(15) / 8);
    case "beginner":   return dist01(nearestDist(d=>d.id === "craftland" || d.id === "entrance"), 60);
  }
  return 0;
}

function renderHeatmap(){
  stageEl.querySelectorAll(".heatmap-overlay").forEach(n=>n.remove());
  const key = state.heatmapMetric;
  if(!key || !allZoneDefs().length) return;

  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "heatmap-overlay");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.style.position = "absolute";
  svg.style.inset = "0";
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.pointerEvents = "none";
  svg.style.zIndex = "4";

  const N = 28;
  const cell = 100 / N;
  const defs = allZoneDefs();
  for(let i = 0; i < N; i++){
    for(let j = 0; j < N; j++){
      const cx = (i + 0.5) * cell;
      const cy = (j + 0.5) * cell;
      const v = Math.max(0, Math.min(1, _heatmapField(key, cx, cy, defs)));
      if(v < 0.04) continue;
      const r = document.createElementNS(ns, "rect");
      r.setAttribute("x", (i * cell).toFixed(2));
      r.setAttribute("y", (j * cell).toFixed(2));
      r.setAttribute("width", cell.toFixed(2));
      r.setAttribute("height", cell.toFixed(2));
      // 120° (green / cool) → 0° (red / hot)
      const hue = (1 - v) * 120;
      r.setAttribute("fill", `hsl(${hue}, 80%, 50%)`);
      r.setAttribute("fill-opacity", (v * 0.5).toFixed(2));
      svg.appendChild(r);
    }
  }
  stageEl.appendChild(svg);
}

function renderFlags(){
  const list = document.getElementById("warnList");
  list.innerHTML = "";
  if(state.flags.length === 0){
    list.innerHTML = `<div class="empty">No issues detected. ✓</div>`;
  } else {
    for(const f of state.flags){
      const card = document.createElement("div");
      card.className = `wcard ${f.severity}`;
      const sevLabel = f.severity==="crit" ? "Critical" : (f.severity==="warn" ? "Warning" : "Notice");
      card.innerHTML = `
        <div class="head">
          <span class="sev">${sevLabel}</span>
          <span class="ttl">${f.title}</span>
          <span class="chev">Fix</span>
        </div>
        <div class="body">
          <p><b>Why it matters:</b> ${f.why}</p>
          <p><b>Suggested fix:</b> ${f.fix}</p>
        </div>
      `;
      card.querySelector(".head").addEventListener("click",()=>card.classList.toggle("open"));
      list.appendChild(card);
    }
  }
  document.getElementById("flagCountPill").textContent = `${state.flags.length}`;
}

function renderSummary(){
  const cnt = countFlags();
  document.getElementById("cnt-crit").textContent   = cnt.crit;
  document.getElementById("cnt-warn").textContent   = cnt.warn;
  document.getElementById("cnt-notice").textContent = cnt.notice;
  document.getElementById("overallScore").textContent = state.score;
  const gateEl = document.getElementById("gateBadge");
  const gateLabels = { pass:"Pass", warn:"Warning", fail:"Fail" };
  gateEl.className = `gate ${state.gate}`;
  gateEl.textContent = gateLabels[state.gate];
}

// "Show the math": every step from the bars to the final score (scoring.js
// records them in state.scoreMath / metricRows / metricTerms).
function renderScoreMath(){
  const host = document.getElementById("scoreMathBody"); if(!host) return;
  const S = state.scoreMath;
  if(!S || state.score == null){ host.innerHTML = `<p class="sm-note">Import or draw a layout to see the score.</p>`; return; }
  const f1 = v => (+v).toFixed(1), f2 = v => (+v).toFixed(2), sgn = v => (v < 0 ? "−" : "+") + f2(Math.abs(v));
  const word = { pass:"pass", warn:"check", fail:"fail" };
  const detail = b => {
    const rows = (state.metricRows || {})[b.id], terms = (state.metricTerms || {})[b.id];
    if(rows && rows.length){
      const sc = rows.map(r => r.score), mean = sc.reduce((a, c) => a + c, 0) / sc.length, min = Math.min(...sc);
      return `<ul class="sm-rows">${rows.map(r => `<li><span>${r.label} <i>${r.value}</i></span><b class="${r.status}">${word[r.status]}: ${r.status === "fail" ? `1 + 2 × ${f2(r.frac || 0)} = ` : ""}${f2(r.score)}</b></li>`).join("")}</ul>` +
        `<p class="sm-eq">½ × average ${f2(mean)} + ½ × worst ${f2(min)} = <b>${f2(b.v)}</b></p>`;
    }
    if(terms){
      const sum = terms.reduce((a, t) => a + t[1], 0);
      return `<ul class="sm-rows">${terms.map(([t, v], i) => `<li><span>${t}</span><b>${i ? sgn(v) : f2(v)}</b></li>`).join("")}</ul>` +
        `<p class="sm-eq">${f2(sum)}, kept within 1–5 = <b>${f2(b.v)}</b></p>`;
    }
    return `<p class="sm-eq">${(state.metricInfo || {})[b.id] || "nothing to measure"}: left out of the score.</p>`;
  };
  const openIds = new Set([...host.querySelectorAll(".sm-bar[aria-expanded='true']")].map(x => x.dataset.bar));
  let h = `<p class="sm-note">Each check scores <b>pass 5</b>, <b>check 3.5</b>, <b>fail 1–3</b> (by the share of items that pass). A bar is ½ its average check + ½ its worst. Click a bar to see its parts.</p>`;
  h += `<table class="sm-table"><thead><tr><th>Bar</th><th title="points = 20 + 80 × (bar − 1) / 4">Bar → points</th><th>Weight</th><th title="points × weight">Adds</th></tr></thead><tbody>`;
  for(const b of S.bars){
    const open = openIds.has(b.id);
    h += `<tr class="${b.v == null ? "na" : ""}"><td><button type="button" class="sm-bar" data-bar="${b.id}" aria-expanded="${open}">${b.label}</button></td>` +
         (b.v == null ? `<td>n/a</td><td>${Math.round(b.w * 100)}%</td><td>—</td>`
                      : `<td>${f2(b.v)} → ${f1(b.pts)}</td><td>${Math.round(b.w * 100)}%</td><td>${f2(b.pts * b.w)}</td>`) + `</tr>` +
         `<tr class="sm-detail"${open ? "" : " hidden"}><td colspan="4">${detail(b)}</td></tr>`;
  }
  h += `</tbody></table>`;
  h += `<ol class="sm-steps">`;
  h += `<li><b>points</b> = 20 + 80 × (bar − 1) / 4, so a bar of 1 → 20 and 5 → 100.</li>`;
  h += `<li><b>Weighted average</b> = Σ adds ÷ Σ weights = ${f2(S.sum)} ÷ ${f2(S.wsum)} = <b>${f2(S.avg)}</b> → rounded: <b>${S.rounded}</b></li>`;
  const why = [S.reasons.checksFail.length ? `${S.reasons.checksFail.length} code check${S.reasons.checksFail.length > 1 ? "s" : ""} fail${S.reasons.checksFail.length > 1 ? "" : "s"} (${S.reasons.checksFail.join("; ")})` : "",
               (S.reasons.zonesFail || []).length ? `work zones: ${S.reasons.zonesFail.join("; ")}` : "",
               S.reasons.layoutCrit ? `${S.reasons.layoutCrit} critical layout issue${S.reasons.layoutCrit > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
  h += `<li><b>Gate: ${{ pass:"PASS", warn:"CHECK", fail:"FAIL" }[S.gate] || "—"}</b>` +
       (S.gate === "fail" ? ` because ${why}. A failing layout is capped at 59: min(${S.rounded}, 59) = <b>${S.final}</b>` : ` — no cap`) + `</li>`;
  h += `</ol><p class="sm-final">Score = <b>${S.final}</b> / 100</p>`;
  if(S.weightsFrom) h += `<p class="sm-note">Weights by room use: this floor plan's weights are its rooms' weights blended by floor area (${S.weightsFrom.map(x => `${x.label} ${Math.round(x.frac * 100)}%${x.own ? "" : " on the global weights"}`).join(" · ")}).</p>`;
  h += `<p class="sm-note">Weights are yours to change (Weights); they're divided by their total, so they needn't add to 100%. <a href="docs/CODE_CHECKS.md" target="_blank" rel="noopener">How the score is built</a></p>`;
  host.innerHTML = h;
  host.querySelectorAll(".sm-bar").forEach(btn => btn.addEventListener("click", () => {
    const on = btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", String(on));
    btn.closest("tr").nextElementSibling.hidden = !on;
  }));
}

// One-line verdict under the score: issues by severity + the weakest metric.
// (The full list of issues, each with why + fix, is the Issues card.)
function renderConclusion(){
  const el = document.getElementById("statusSummary");
  if(!el) return;
  if(!Object.keys(state.metrics).length){
    el.textContent = "Import a project (or an elements bundle) to see the score.";
    return;
  }
  const cnt = countFlags();
  const lowMetric = METRIC_DEFS
    .map(md => ({ ...md, v:state.metrics[md.id] }))
    .filter(md => md.v != null)
    .sort((a, b) => a.v - b.v)[0] || { label:"—", v:0 };
  const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const ccFail = state.flags.filter(f => f.source === "checks" && f.severity === "crit").length;
  const issues = cnt.crit ? `${pl(cnt.crit, "critical issue")}${ccFail ? ` (${ccFail} from the code checks)` : ""} — fails the gate${state.scoreCapped ? ", so the score is capped at 59" : ""}.`
    : cnt.warn ? `No critical issues; ${pl(cnt.warn, "warning")}.`
    : "No critical issues or warnings.";
  const notes = [];
  if(state.activeUse) notes.push("active-use footprints on");
  const lvl = (typeof trafficActiveLevel === "function") ? trafficActiveLevel() : null;
  if(lvl) notes.push(`${lvl} traffic from “${trafficActiveName()}”`);
  el.textContent = `${issues} Weakest area: ${lowMetric.label.toLowerCase()} (${lowMetric.v.toFixed(1)} / 5).` +
    (notes.length ? ` (${notes.join(", ")})` : "");
}

/* ------------------------------------------------------------------
   10.5 VECTOR OVERLAY — kickback / material vectors as cones that
   extend from the element's center until they hit a structural
   wall/door (treated as opaque obstacles). Rendered at stage level
   so the cone can sweep past the element's bounding box.
   ------------------------------------------------------------------ */
function _walls(){
  // Collect structural walls and doors as obstacles in stage % coords.
  return allZoneDefs()
    .filter(d => d.elementClass === "structural" && (d.subtype === "wall" || d.subtype === "door"))
    .map(d => {
      const z = state.zones[d.id];
      if(!z || z.included === false) return null;
      return { x1:z.x, y1:z.y, x2:z.x+z.w, y2:z.y+z.h };
    })
    .filter(Boolean);
}

function _raycast(ox, oy, dx, dy, walls){
  // Returns t (in % units along ray) of nearest wall hit, or stage edge.
  let best = Infinity;
  // Stage bounds at 0..100
  const tBoundsX = dx > 0 ? (100 - ox) / dx : dx < 0 ? (0 - ox) / dx : Infinity;
  const tBoundsY = dy > 0 ? (100 - oy) / dy : dy < 0 ? (0 - oy) / dy : Infinity;
  best = Math.min(best, tBoundsX, tBoundsY);
  // Walls: classic slab method on each rect.
  for(const w of walls){
    let t0 = 0, t1 = best;
    const px = [-dx, dx, -dy, dy];
    const qx = [ox - w.x1, w.x2 - ox, oy - w.y1, w.y2 - oy];
    let hit = true;
    for(let i = 0; i < 4; i++){
      if(px[i] === 0){
        if(qx[i] < 0){ hit = false; break; }
      } else {
        const t = qx[i] / px[i];
        if(px[i] < 0){ if(t > t1) { hit = false; break; } if(t > t0) t0 = t; }
        else         { if(t < t0) { hit = false; break; } if(t < t1) t1 = t; }
      }
    }
    if(hit && t0 > 0 && t0 < best) best = t0;
  }
  return best;
}

function renderVectorOverlay(){
  // Remove old overlay.
  stageEl.querySelectorAll(".vector-overlay").forEach(n => n.remove());

  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "vector-overlay");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.style.position = "absolute";
  svg.style.inset = "0";
  svg.style.width  = "100%";
  svg.style.height = "100%";
  svg.style.pointerEvents = "none";
  svg.style.zIndex = "5";

  const walls = _walls();
  const SAMPLES = 9; // rays across the cone

  // Flatten each element's vector arrays into the (entry, class) list.
  // Legacy singular fields are honored as a single-entry fallback.
  function _collectVectors(def){
    const out = [];
    const push = (arr, legacy, cls) => {
      const list = Array.isArray(arr) && arr.length ? arr
                : (legacy ? [legacy] : []);
      for(const v of list) if(v && v.type === "vector") out.push({ v, cls });
    };
    push(def.kickbackVectors, def.kickbackVector, "vec-kb");
    push(def.materialVectors, def.materialVector, "vec-mat");
    return out;
  }

  for(const def of allZoneDefs()){
    const z = state.zones[def.id];
    if(!z || z.included === false) continue;
    const vectors = _collectVectors(def);
    if(!vectors.length) continue;
    const eCx = z.x + z.w / 2;
    const eCy = z.y + z.h / 2;
    const baseAngle = (def.principalAxis && def.principalAxis.angle) || 0;
    const rot = z.rotation || 0;
    for(const {v, cls} of vectors){
      if(!v || v.type !== "vector") continue;
      const spread = v.angleSpread !== undefined ? v.angleSpread : 12;
      // Per-vector origin offset (in element-local %; rotate with the element).
      const ox = (v.offsetX || 0) * (z.w / 100);
      const oy = (v.offsetY || 0) * (z.h / 100);
      const rotRad = rot * Math.PI / 180;
      const cosR = Math.cos(rotRad), sinR = Math.sin(rotRad);
      const cx = eCx + (ox * cosR - oy * sinR);
      const cy = eCy + (ox * sinR + oy * cosR);
      const center = (baseAngle + (v.angle || 0) + rot) * Math.PI / 180;
      const sRad = spread * Math.PI / 180;
      const pts = [`${cx.toFixed(2)},${cy.toFixed(2)}`];
      for(let i = 0; i < SAMPLES; i++){
        const a = center - sRad + (2 * sRad) * (i / (SAMPLES - 1));
        const dx = Math.cos(a), dy = Math.sin(a);
        const t = _raycast(cx, cy, dx, dy, walls);
        const px = cx + dx * t, py = cy + dy * t;
        pts.push(`${px.toFixed(2)},${py.toFixed(2)}`);
      }
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("class", cls);
      poly.setAttribute("points", pts.join(" "));
      svg.appendChild(poly);
    }
  }
  stageEl.appendChild(svg);
}

/* ------------------------------------------------------------------
   11. MASTER RENDER
   ------------------------------------------------------------------ */
function render(partial){
  if(!partial){
    renderRegions();
    renderZones();
  }
  renderGrid();
  if(window.PlanSync) PlanSync.renderStage();   // engine rooms/walls/doors, same renderer as the engine
  renderVectorOverlay();
  renderHeatmap();
  applyZoneFlagDecorations();
  renderMetrics();
  renderScoreMath();
  if(typeof renderAnalysisRooms === "function") renderAnalysisRooms();
  renderFlags();
  renderSummary();
  renderConclusion();
  renderElementsList();
  refreshTransformPanel();
  const all = allZoneDefs();
  // top bar "<W> × <H> ft · scale" — the plan editor or an import can change it
  if(typeof refreshStatusBars === "function") refreshStatusBars();
  const zc = document.getElementById("zoneCountPill");
  if(zc) zc.textContent = `${all.length} zones · ${all.filter(d=>!d.fixed).length} movable`;
  // Autosave a snapshot to localStorage (debounced inside).
  if(typeof saveAppState === "function") saveAppState();
  // Live analysis re-run on layout change (debounced inside). Only on FULL
  // renders: drag frames use render(true), so pausing mid-drag no longer runs
  // every sim synchronously; the drag's pointerup does a full render().
  if(!partial && typeof triggerLiveSim === "function") triggerLiveSim();
}
