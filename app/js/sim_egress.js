"use strict";
/* ------------------------------------------------------------------
   SIMULATION: Egress / Fire Analyzer
   Preliminary model estimate. Not for regulatory use.

   Multi-source BFS from all exit zones to compute travel distance,
   occupant load estimate, and exit capacity per NFPA 101.
   Dead-end detection uses the maximum BFS distance of any cell with
   only one traversable neighbor (a conservative heuristic).

   Does not model smoke conditions, door swing, stairwells, or
   occupancy sub-classification nuances.

   Standard referenced (informational, not enforced):
     NFPA 101 Life Safety Code, 2021 edition
   ------------------------------------------------------------------ */

// NFPA 101 (2021), Table 7.3.1.2: occupant load factor for industrial
// occupancy (gross sq ft per person). Makerspaces are treated as
// industrial/educational; 50 sq ft is conservative for active use.
const NFPA_OCCUPANT_LOAD_FACTOR_MAKERSPACE = 50;

// NFPA 101 (2021), 7.3.3.1: exit width required per occupant (inches).
const NFPA_EXIT_WIDTH_PER_OCCUPANT_IN = 0.2;

// NFPA 101 (2021), 7.6.1: maximum travel distance to an exit (feet)
// for sprinklered industrial occupancy. Unsprinklered limit is 100 ft.
const NFPA_MAX_TRAVEL_DISTANCE_FT = 200;

// NFPA 101 (2021), 7.5.1.5: maximum common path of travel before
// occupants have access to two separate exit paths (feet).
const NFPA_MAX_COMMON_PATH_FT = 75;

// NFPA 101 (2021), 7.5.1.8: maximum dead-end corridor length (feet).
const NFPA_MAX_DEAD_END_FT = 20;

// BFS grid resolution (feet). Adjusted at runtime by setSimResolution().
let EGRESS_GRID_RES_FT = 1.0;

// Zone IDs that are always traversable for egress purposes.
const EGRESS_PASSABLE_IDS = new Set([
  "corridor", "connector", "rightOpen", "entrance",
]);

function _egressIsBlocking(def) {
  if (!def) return false;
  if (EGRESS_PASSABLE_IDS.has(def.id)) return false;
  // A walkable item (mat, floor tape, a bare activity area) is floor.
  if (def.walkable) return false;
  // Explicit per-element flag from the wall-draw editor wins: walls block,
  // construction-line dividers / doors / floors do not.
  if (typeof def.blocksMovement === "boolean") return def.blocksMovement;
  // Structural FLOOR elements are non-physical area labels, not solid
  // objects — they mark a named region but never obstruct egress. Treat
  // them as walkable space.
  if (def.elementClass === "structural" && def.subtype === "floor") return false;
  const cat = def.cat || "";
  if (cat === "exit" || cat === "structural-floor" || cat === "structural-door") return false;
  if (cat === "structural-wall" || cat === "wall") return true;
  return true; // equipment and work zones are physical obstacles
}

function _egressBuildGrid(stageW, stageH) {
  const cols = Math.ceil(stageW / EGRESS_GRID_RES_FT);
  const rows = Math.ceil(stageH / EGRESS_GRID_RES_FT);
  // 0 = free walkable, 1 = obstacle wall, 2 = exit seed cell
  const grid = new Uint8Array(cols * rows);
  for (const def of allZoneDefs()) {
    const z = state.zones[def.id];
    if (!z || !z.included) continue;
    const isExit     = (def.cat === "exit");
    const isBlocking = _egressIsBlocking(def);
    const val = isExit ? 2 : (isBlocking ? 1 : 0);
    if (val === 0) continue;
    // Rotation-aware footprint; add operator footprint under Active Use mode.
    const inclOp = !isExit && (typeof workZoneOn === "function" ? workZoneOn(def, z) : !!(state.activeUse && z.activeUse));
    const { test, aabb } = simBlockerFootprint(def, z, stageW, stageH, inclOp, EGRESS_GRID_RES_FT * 0.71);
    const c1 = Math.max(0, Math.floor(aabb.x1 / EGRESS_GRID_RES_FT));
    const r1 = Math.max(0, Math.floor(aabb.y1 / EGRESS_GRID_RES_FT));
    const c2 = Math.min(cols, Math.ceil(aabb.x2 / EGRESS_GRID_RES_FT));
    const r2 = Math.min(rows, Math.ceil(aabb.y2 / EGRESS_GRID_RES_FT));
    for (let r = r1; r < r2; r++) {
      for (let c = c1; c < c2; c++) {
        if (!test((c + 0.5) * EGRESS_GRID_RES_FT, (r + 0.5) * EGRESS_GRID_RES_FT)) continue;
        // Exit value (2) overrides obstacle value (1) so exits stay passable.
        if (val === 2 || grid[r * cols + c] !== 2) grid[r * cols + c] = val;
      }
    }
  }
  if (typeof simCarveEngineDoors === "function") simCarveEngineDoors(grid, cols, rows, EGRESS_GRID_RES_FT, stageW, stageH);
  // fenced activity zones block egress (unfenced ones may be crossed in an emergency)
  if (typeof simStampFenced === "function") simStampFenced(grid, cols, rows, EGRESS_GRID_RES_FT, stageW, stageH, 1);
  return { grid, cols, rows };
}

// Walking distance over a grid: Dijkstra with 8 neighbours (diagonal steps
// cost √2 and may not cut a blocked corner). pass[i] = 1 where a person can
// stand; seeds = start cells (distance 0, or seedDist[k]). Returns distances
// in the units of res (Infinity where unreachable). A 4-neighbour BFS
// measures diagonal walks as if along city blocks (up to 41% too long); this
// stays within ~8% of the true shortest path.
function simWalkDistance(pass, cols, rows, res, seeds, seedDist){
  const n = cols * rows, dist = new Float32Array(n).fill(Infinity);
  let cap = 1024, hk = new Float64Array(cap), hv = new Int32Array(cap), hn = 0;
  const push = (key, v) => {
    if(hn >= cap){ cap *= 2; const k2 = new Float64Array(cap), v2 = new Int32Array(cap); k2.set(hk); v2.set(hv); hk = k2; hv = v2; }
    let k = hn++;
    while(k > 0){ const p = (k - 1) >> 1; if(hk[p] <= key) break; hk[k] = hk[p]; hv[k] = hv[p]; k = p; }
    hk[k] = key; hv[k] = v;
  };
  const D = res * Math.SQRT2;
  seeds.forEach((i, k) => { if(i < 0 || i >= n || !pass[i]) return; const d0 = seedDist ? seedDist[k] : 0;
    if(d0 < dist[i]){ dist[i] = d0; push(dist[i], i); } });
  while(hn > 0){
    const key = hk[0], i = hv[0];
    const lk = hk[--hn], lv = hv[hn];     // pop: sift the last entry down from the root
    let k = 0;
    while(true){ let c = 2 * k + 1; if(c >= hn) break; if(c + 1 < hn && hk[c + 1] < hk[c]) c++; if(hk[c] >= lk) break; hk[k] = hk[c]; hv[k] = hv[c]; k = c; }
    if(hn > 0){ hk[k] = lk; hv[k] = lv; }
    if(key > dist[i]) continue;           // stale entry (keys are the stored float32 values)
    const r = (i / cols) | 0, c = i - r * cols;
    const up = r > 0 && pass[i - cols], dn = r < rows - 1 && pass[i + cols], lf = c > 0 && pass[i - 1], rt = c < cols - 1 && pass[i + 1];
    const relax = (j, w) => { const nd = key + w; if(nd < dist[j]){ dist[j] = nd; push(dist[j], j); } };
    if(up) relax(i - cols, res); if(dn) relax(i + cols, res); if(lf) relax(i - 1, res); if(rt) relax(i + 1, res);
    if(up && lf && pass[i - cols - 1]) relax(i - cols - 1, D);
    if(up && rt && pass[i - cols + 1]) relax(i - cols + 1, D);
    if(dn && lf && pass[i + cols - 1]) relax(i + cols - 1, D);
    if(dn && rt && pass[i + cols + 1]) relax(i + cols + 1, D);
  }
  return dist;
}

// True walking distance from the nearest exit: 8-neighbour shortest path
// (simWalkDistance), so a diagonal walk isn't counted as two sides of a city
// block (a 4-neighbour BFS overstated travel by up to 41%). Free cells that
// cannot reach any exit receive -1 (blocked or isolated).
function _egressBFS(grid, cols, rows) {
  const pass = new Uint8Array(grid.length), seeds = [];
  for (let i = 0; i < grid.length; i++) { if (grid[i] !== 1) pass[i] = 1; if (grid[i] === 2) seeds.push(i); }
  const d = simWalkDistance(pass, cols, rows, EGRESS_GRID_RES_FT, seeds);
  const dist = new Float32Array(grid.length);
  for (let i = 0; i < d.length; i++) dist[i] = Number.isFinite(d[i]) ? d[i] : -1;
  return dist;
}

function _egressOccupantLoad(stageW, stageH) {
  // The same occupant load as the code checks (state.js › totalOccupantLoad):
  // each drawn room by its use (IBC Table 1004.5), else the floor at the
  // project's use. Without drawn rooms the floor is the analysis-scope area
  // (or the whole stage), so empty floor outside the rooms doesn't inflate it.
  let area = stageW * stageH;
  if (typeof analysisScopeAreaUnits === "function") {
    const a = analysisScopeAreaUnits();
    if (Number.isFinite(a) && a > 0) area = a;
  }
  const k = (state.scale && state.scale.unit === "m") ? 1 / 0.3048 : 1;   // stage units → ft
  if (typeof totalOccupantLoad === "function") return totalOccupantLoad(area * k * k);
  return Math.ceil(area * k * k / NFPA_OCCUPANT_LOAD_FACTOR_MAKERSPACE);
}

function _egressExitCapacity(stageW) {
  let totalWidthIn = 0, exitCount = 0;
  for (const def of allZoneDefs()) {
    if (def.cat !== "exit") continue;
    const z = state.zones[def.id];
    if (!z || !z.included) continue;
    // Layout-Engine exits carry their real clear width (footprint is wall-thick).
    totalWidthIn += Number.isFinite(def.clearWidthFt) ? def.clearWidthFt * 12
                                                      : (Math.min(z.w, z.h) / 100) * stageW * 12;
    exitCount++;
  }
  return {
    capacity: Math.floor(totalWidthIn / NFPA_EXIT_WIDTH_PER_OCCUPANT_IN),
    exitCount,
    totalWidthIn,
  };
}

// Dead-end terminus: a free cell with exactly one traversable neighbor.
// The BFS distance of that terminus approximates how far someone must
// backtrack before reaching a choice of two paths. This overestimates
// true dead-end length but is a conservative safety check.
function _egressMaxDeadEnd(dist, grid, cols, rows) {
  let maxLen = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === 1 || dist[i] < 0) continue;
    const r = (i / cols) | 0;
    const c = i % cols;
    let traversable = 0;
    if (r > 0        && grid[i - cols] !== 1) traversable++;
    if (r < rows - 1 && grid[i + cols] !== 1) traversable++;
    if (c > 0        && grid[i - 1]    !== 1) traversable++;
    if (c < cols - 1 && grid[i + 1]    !== 1) traversable++;
    if (traversable === 1 && dist[i] > maxLen) maxLen = dist[i];
  }
  return maxLen;
}

/* Fire-extinguisher coverage moved to its own simulation (sim_fire.js). */

// One packed color per cell, drawn in a single call (see _adaPaintCanvas).
function _egressPaintCanvas(ctx, dist, grid, cols, rows, canvasW, canvasH, geo) {
  const mid = NFPA_MAX_TRAVEL_DISTANCE_FT * 0.5;
  const mask = simScopeMask(cols, rows, geo);
  const EXIT = simRGBA(50, 140, 240, 0.65), UNREACH = simRGBA(150, 0, 150, 0.55), FAR = simRGBA(220, 50, 50, 0.65);
  const buf = new Uint32Array(cols * rows);
  for (let i = 0; i < buf.length; i++) {
    if (mask && !mask[i]) continue;
    if (grid[i] === 1) continue;                     // wall: leave transparent
    const d = dist[i];
    if (grid[i] === 2)      buf[i] = EXIT;           // exit zone: blue
    else if (d < 0)         buf[i] = UNREACH;        // unreachable: purple
    else if (d <= mid) {                             // green → yellow-green
      const t = d / mid;
      buf[i] = simRGBA(Math.round(55 + 175 * t), Math.round(185 - 110 * t), 55, 0.4);
    } else if (d <= NFPA_MAX_TRAVEL_DISTANCE_FT) {   // yellow → orange
      const t = (d - mid) / mid;
      buf[i] = simRGBA(230, Math.round(165 - 90 * t), 45, 0.5);
    } else buf[i] = FAR;                             // exceeds NFPA limit: red
  }
  simBlitCells(ctx, cols, rows, buf, geo);
}

function runEgressCheck() {
  const du = stageDimsUnits();
  if (!du) {
    simShowError("Egress analysis requires a calibrated scale. Import a floor plan and set scale first.");
    return;
  }
  // Grid capped to SIM_CELL_BUDGET (resolution restored afterwards).
  if (typeof simWithCappedRes === "function") return simWithCappedRes(du.w, du.h, null, () => _runEgressCheck(du));
  return _runEgressCheck(du);
}

function _runEgressCheck(du) {
  const { grid, cols, rows } = _egressBuildGrid(du.w, du.h);
  const dist      = _egressBFS(grid, cols, rows);
  const occupants = _egressOccupantLoad(du.w, du.h);
  const exitCap   = _egressExitCapacity(du.w);
  const maxTravel = dist.reduce((mx, d) => d > mx ? d : mx, 0);
  const deadEnd   = _egressMaxDeadEnd(dist, grid, cols, rows);

  const canvas = simGetCanvas("egress");
  const stage  = document.getElementById("stage");
  const cw = stage.offsetWidth, ch = stage.offsetHeight;
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cw, ch);
  _egressPaintCanvas(ctx, dist, grid, cols, rows, cw, ch, { rx:EGRESS_GRID_RES_FT, ry:EGRESS_GRID_RES_FT, wU:du.w, hU:du.h });

  const result = { occupants, exitCap, maxTravel, deadEnd };
  simShowEgressResults(result);
  if (typeof _simResultCache !== "undefined") _simResultCache.egress = result;
}
