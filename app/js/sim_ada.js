"use strict";
/* ------------------------------------------------------------------
   SIMULATION: ADA Compliance Validator
   Preliminary model estimate. Not for regulatory use.

   Approximates accessible route widths via a BFS distance transform
   on a discretized occupancy grid. Checks door widths and corridor
   clearance. Does not model slopes, reach ranges, protruding objects,
   restroom requirements, or parking.

   Standards referenced (informational, not enforced):
     ADA Standards for Accessible Design (2010 ADAS)
     ANSI A117.1-2017
   ------------------------------------------------------------------ */

// ADA Standards for Accessible Design (2010), Section 404.2.3:
// minimum clear opening width for doors and doorways.
const ADA_MIN_DOOR_WIDTH_IN = 32;

// Section 404.2.3: preferred exit/entry clear opening width
// (applies to primary exit doors per ANSI A117.1).
const ADA_MIN_EXIT_DOOR_WIDTH_IN = 36;

// Section 305.3: clear floor space minimum width (parallel approach).
const ADA_CLEAR_FLOOR_SPACE_W_IN = 30;

// Section 305.3: clear floor space depth (forward approach).
const ADA_CLEAR_FLOOR_SPACE_D_IN = 48;

// Section 304.3.1: diameter of the turning circle for a wheelchair.
const ADA_TURNING_CIRCLE_DIA_IN = 60;

// Section 402.2: minimum clear width of an accessible route.
const ADA_MIN_CORRIDOR_WIDTH_IN = 36;

// Section 402.2 (recommended): preferred clear width for primary
// circulation paths in facilities with equipment carts and mobility aids.
const ADA_MIN_PRIMARY_CORRIDOR_IN = 44;

// Grid resolution for the occupancy grid (feet). Adjusted at runtime by
// setSimResolution() — coarser values run faster but lose precision.
let ADA_GRID_RES_FT = 0.5;

// Zone IDs that are always traversable even if their category would
// otherwise mark them as obstacles (dedicated circulation areas).
const ADA_PASSABLE_IDS = new Set([
  "corridor", "connector", "rightOpen", "entrance",
]);

function _adaIsBlocking(def) {
  if (!def) return false;
  if (ADA_PASSABLE_IDS.has(def.id)) return false;
  // A walkable item (mat, floor tape, a bare activity area) is floor.
  if (def.walkable) return false;
  // Explicit per-element flag set by the wall-draw editor wins: walls block,
  // construction-line dividers / doors / floors do not.
  if (typeof def.blocksMovement === "boolean") return def.blocksMovement;
  // Structural FLOOR elements are non-physical area labels (a bordered
  // region with a name), not solid objects. They never block circulation,
  // so the distance transform must treat them as open space.
  if (def.elementClass === "structural" && def.subtype === "floor") return false;
  const cat = def.cat || "";
  // Structural doors, floor areas, and exit zones are openings.
  if (cat === "exit" || cat === "structural-floor" || cat === "structural-door") return false;
  // Structural walls are solid obstacles.
  if (cat === "structural-wall" || cat === "wall") return true;
  // All equipment and work zones occupy physical space.
  return true;
}

function _adaBuildGrid(stageW, stageH) {
  const cols = Math.ceil(stageW / ADA_GRID_RES_FT);
  const rows = Math.ceil(stageH / ADA_GRID_RES_FT);
  const grid = new Uint8Array(cols * rows); // 1 = blocked, 0 = free
  for (const def of allZoneDefs()) {
    const z = state.zones[def.id];
    if (!z || !z.included) continue;
    if (!_adaIsBlocking(def)) continue;
    // Rotation-aware footprint; add the operator footprint when Active Use
    // mode is on and this tool's active-use toggle is on.
    const inclOp = typeof workZoneOn === "function" ? workZoneOn(def, z) : !!(state.activeUse && z.activeUse);
    const { test, aabb } = simBlockerFootprint(def, z, stageW, stageH, inclOp, ADA_GRID_RES_FT * 0.71);
    const c1 = Math.max(0, Math.floor(aabb.x1 / ADA_GRID_RES_FT));
    const r1 = Math.max(0, Math.floor(aabb.y1 / ADA_GRID_RES_FT));
    const c2 = Math.min(cols, Math.ceil(aabb.x2 / ADA_GRID_RES_FT));
    const r2 = Math.min(rows, Math.ceil(aabb.y2 / ADA_GRID_RES_FT));
    for (let r = r1; r < r2; r++) {
      for (let c = c1; c < c2; c++) {
        if (test((c + 0.5) * ADA_GRID_RES_FT, (r + 0.5) * ADA_GRID_RES_FT)) grid[r * cols + c] = 1;
      }
    }
  }
  if (typeof simCarveEngineDoors === "function") simCarveEngineDoors(grid, cols, rows, ADA_GRID_RES_FT, stageW, stageH);
  // fenced activity zones (a robot cell, a caged area) block the route
  if (typeof simStampFenced === "function") simStampFenced(grid, cols, rows, ADA_GRID_RES_FT, stageW, stageH, 1);
  return { grid, cols, rows };
}

// BFS outward from every obstacle and stage boundary. Each free cell
// receives its distance (in cells) to the nearest obstacle. This
// distance is the inscribed circle radius, from which we infer whether
// a person using a wheelchair can fit through the local corridor.
function _adaDistanceTransform(grid, cols, rows) {
  const dist = new Int32Array(cols * rows).fill(-1);
  const queue = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (grid[i] || r === 0 || r === rows - 1 || c === 0 || c === cols - 1) {
        dist[i] = 0;
        queue.push(i);
      }
    }
  }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const r = (i / cols) | 0;
    const c = i % cols;
    const nd = dist[i] + 1;
    if (r > 0)        { const ni = i - cols; if (dist[ni] < 0) { dist[ni] = nd; queue.push(ni); } }
    if (r < rows - 1) { const ni = i + cols; if (dist[ni] < 0) { dist[ni] = nd; queue.push(ni); } }
    if (c > 0)        { const ni = i - 1;    if (dist[ni] < 0) { dist[ni] = nd; queue.push(ni); } }
    if (c < cols - 1) { const ni = i + 1;    if (dist[ni] < 0) { dist[ni] = nd; queue.push(ni); } }
  }
  return dist;
}

function _adaCheckDoorWidths(stageW) {
  const issues = [];
  for (const el of state.structuralElements) {
    const cat = el.cat || "";
    // Layout-Engine doors carry their real clear width (their footprint is
    // only wall-thick, so the bounding-box rule below would misread them).
    const hasClear = Number.isFinite(el.clearWidthFt);
    if (cat !== "structural-door" && cat !== "door" && !(hasClear && el.subtype === "door")) continue;
    const z = state.zones[el.id];
    if (!z || !z.included) continue;
    // Otherwise the narrower dimension is the clear opening width.
    const wIn = hasClear ? el.clearWidthFt * 12 : (Math.min(z.w, z.h) / 100) * stageW * 12;
    const isExit = cat === "exit" || (el.label || "").toLowerCase().includes("exit");
    const minIn = isExit ? ADA_MIN_EXIT_DOOR_WIDTH_IN : ADA_MIN_DOOR_WIDTH_IN;
    if (wIn < minIn) {
      issues.push({ label: el.label || el.id, actualIn: wIn.toFixed(0), requiredIn: minIn });
    }
  }
  return issues;
}

function _adaCorridorStats(dist, cols, rows) {
  // Grid cells required for half the minimum corridor width on each side.
  // A free cell with dist >= minCells provides at least ADA_MIN_CORRIDOR_WIDTH_IN
  // of clear width (obstacle on both sides of the path).
  const minCells  = Math.ceil((ADA_MIN_CORRIDOR_WIDTH_IN  / 12) / ADA_GRID_RES_FT / 2);
  const prefCells = Math.ceil((ADA_MIN_PRIMARY_CORRIDOR_IN / 12) / ADA_GRID_RES_FT / 2);
  let free = 0, fail = 0, marginal = 0;
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] <= 0) continue;
    free++;
    if (dist[i] < minCells)       fail++;
    else if (dist[i] < prefCells) marginal++;
  }
  return { free, fail, marginal, minCells, prefCells };
}

// Writes one packed color per cell and draws the grid in a single call (the
// old per-cell fillRect + per-cell room test was ~90% of a large ADA run).
function _adaPaintCanvas(ctx, dist, cols, rows, canvasW, canvasH, geo) {
  const minCells  = Math.ceil((ADA_MIN_CORRIDOR_WIDTH_IN  / 12) / ADA_GRID_RES_FT / 2);
  const prefCells = Math.ceil((ADA_MIN_PRIMARY_CORRIDOR_IN / 12) / ADA_GRID_RES_FT / 2);
  const mask = simScopeMask(cols, rows, geo);           // null → no room scope
  const FAIL = simRGBA(220, 55, 55, 0.55), MARG = simRGBA(230, 165, 45, 0.45), OK = simRGBA(55, 185, 95, 0.30);
  const buf = new Uint32Array(cols * rows);
  for (let i = 0; i < buf.length; i++) {
    if (mask && !mask[i]) continue;
    const d = dist[i];
    if (d <= 0) continue;
    buf[i] = d < minCells ? FAIL : (d < prefCells ? MARG : OK);
  }
  simBlitCells(ctx, cols, rows, buf, geo);
}

function runAdaCheck() {
  const du = stageDimsUnits();
  if (!du) {
    simShowError("ADA check requires a calibrated scale. Import a floor plan and set scale first.");
    return;
  }
  // Cap the grid to SIM_CELL_BUDGET so a fine resolution on a big plan can't
  // allocate millions of cells (the resolution is restored afterwards).
  if (typeof simWithCappedRes === "function") return simWithCappedRes(du.w, du.h, null, () => _runAdaCheck(du));
  return _runAdaCheck(du);
}

function _runAdaCheck(du) {
  const { grid, cols, rows } = _adaBuildGrid(du.w, du.h);
  const dist  = _adaDistanceTransform(grid, cols, rows);
  const corr  = _adaCorridorStats(dist, cols, rows);
  const doors = _adaCheckDoorWidths(du.w);

  const canvas = simGetCanvas("ada");
  const stage  = document.getElementById("stage");
  const cw = stage.offsetWidth, ch = stage.offsetHeight;
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cw, ch);
  _adaPaintCanvas(ctx, dist, cols, rows, cw, ch, { rx:ADA_GRID_RES_FT, ry:ADA_GRID_RES_FT, wU:du.w, hU:du.h });

  simShowAdaResults({ doors, corr });
  if (typeof _simResultCache !== "undefined") _simResultCache.ada = { doors, corr };
}
