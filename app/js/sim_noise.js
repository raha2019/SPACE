"use strict";
/* ------------------------------------------------------------------
   SIMULATION: Noise / Acoustic Monte Carlo Simulator
   Preliminary model estimate. Not for regulatory use.

   Estimates steady-state sound pressure levels across the floor using
   inverse-square-law propagation with wall attenuation. Monte Carlo
   sampling draws each machine on/off according to its schedule_prob,
   giving a mean dB map over NOISE_MC_ITERATIONS trials.

   Does not model room reflections, reverberation time, HVAC noise,
   directivity, or hearing protector attenuation factors.

   Standard referenced (informational, not enforced):
     OSHA 29 CFR 1910.95 Occupational Noise Exposure
   ------------------------------------------------------------------ */

// OSHA 29 CFR 1910.95(a): action level. Above this SPL, the employer
// must implement a hearing conservation program.
const OSHA_ACTION_LEVEL_DBA = 85;

// OSHA 29 CFR 1910.95(a): permissible exposure limit (PEL) for
// continuous 8-hour exposure without engineering controls.
const OSHA_PEL_DBA = 90;

// Background ambient noise floor (no machinery). Typical for a
// large indoor space with HVAC and no power tools running.
const NOISE_AMBIENT_DBA = 40;

// Grid resolution (feet). Adjusted at runtime by setSimResolution().
let NOISE_GRID_RES_FT = 2;

// Number of Monte Carlo trials. At 500 iterations the mean dB
// stabilizes to within ~0.5 dB standard error for schedule_prob >= 0.2.
const NOISE_MC_ITERATIONS = 500;

// Reference distance d1 for the inverse-square law. dba_active is measured
// at 1 m (per the Element Builder field), so L2 = L1 - 20*log10(d2/d1) with
// d1 = 1 m expressed in the active calibration unit. Distances below d1 are
// clamped to d1 so the model never reports a level above the source.
function _noiseRefDist(){
  return (typeof convertUnits === "function")
    ? convertUnits(1, "m", (typeof currentUnit === "function" ? currentUnit() : "ft"))
    : 3.280839895; // 1 m in feet
}

// Sound transmission class of typical interior makerspace partitions
// (metal stud + drywall, no special acoustic treatment). The insertion
// loss per wall crossing is STC * 0.5 -- a conservative approximation
// valid for broadband noise at the A-weighted measurement frequencies.
const NOISE_WALL_STC = 35;

// Default dBA when a zone has no dba_active property. Set to ambient
// so untagged zones do not contribute to the noise map.
const NOISE_DEFAULT_SOURCE_DBA = NOISE_AMBIENT_DBA;

// Default probability that a machine is running during any given
// observation window when schedule_prob is not specified.
const NOISE_DEFAULT_SCHEDULE_PROB = 0.5;

function _noiseGetSources(stageW, stageH) {
  const sources = [];
  for (const def of allZoneDefs()) {
    const z = state.zones[def.id];
    if (!z || !z.included) continue;
    // Operating dBA: prefer the explicit dba_active, then the "Operating
    // Noise" variable attribute (noiseDb). Imported tools carry noiseDb but
    // often no top-level dba_active, so without this fallback only
    // builder-made tools were treated as sources.
    const dba = Number.isFinite(def.dba_active) ? def.dba_active
              : (def.variableAttrs && Number.isFinite(def.variableAttrs.noiseDb)) ? def.variableAttrs.noiseDb
              : NOISE_DEFAULT_SOURCE_DBA;
    const prob = Number.isFinite(def.schedule_prob) ? def.schedule_prob : NOISE_DEFAULT_SCHEDULE_PROB;
    if (dba <= NOISE_AMBIENT_DBA) continue; // not a meaningful emitter
    // Center of zone in feet from the stage origin.
    const cx = ((z.x + z.w / 2) / 100) * stageW;
    const cy = ((z.y + z.h / 2) / 100) * stageH;
    sources.push({ id: def.id, dba, prob, cx, cy });
  }
  return sources;
}

/* Per-cell STC grid. A cell's value is the STC of the wall/door element
   covering it (0 if no obstacle). Walls and doors both attenuate sound;
   doors with a stcOverride field use that value instead of the global
   default. This lets the user mark a "noise barrier" by upping STC. */
function _noiseBuildStcGrid(stageW, stageH, cols, rows) {
  const stcGrid = new Float32Array(cols * rows);
  for (const el of state.structuralElements) {
    const cat = el.cat || "";
    // Recognize both legacy cat-tagged walls/doors AND the new draw-editor
    // elements (elementClass:"structural" + subtype). Construction-line
    // dividers and floor areas do not attenuate sound.
    const isWall = (cat === "structural-wall" || cat === "wall") ||
                   (el.elementClass === "structural" && el.subtype === "wall");
    const isDoor = (cat === "structural-door" || cat === "door") ||
                   (el.elementClass === "structural" && el.subtype === "door");
    if (!isWall && !isDoor) continue;
    const z = state.zones[el.id];
    if (!z || !z.included) continue;
    // Drawn elements carry their STC in el.stc (e.g. sound wall = 52);
    // legacy elements use stcOverride; otherwise fall back to the default.
    const stc = Number.isFinite(el.stc) ? el.stc
              : Number.isFinite(el.stcOverride) ? el.stcOverride
              : NOISE_WALL_STC;
    if (stc <= 0) continue;
    const c1 = Math.floor((z.x / 100) * stageW / NOISE_GRID_RES_FT);
    const r1 = Math.floor((z.y / 100) * stageH / NOISE_GRID_RES_FT);
    const c2 = Math.ceil(((z.x + z.w) / 100) * stageW / NOISE_GRID_RES_FT);
    const r2 = Math.ceil(((z.y + z.h) / 100) * stageH / NOISE_GRID_RES_FT);
    for (let r = Math.max(0, r1); r < Math.min(rows, r2); r++) {
      for (let c = Math.max(0, c1); c < Math.min(cols, c2); c++) {
        // Use the strongest STC if cells overlap (e.g. a wall passing
        // through a door frame — pick whichever blocks more sound).
        const i = r * cols + c;
        if (stc > stcGrid[i]) stcGrid[i] = stc;
      }
    }
  }
  return stcGrid;
}

// Walk the Bresenham line from (c1,r1) to (c2,r2) and SUM the STC value
// of every wall/door cell along the way. Cells with stcGrid[i] === 0 are
// free space. The returned value is fed into the inverse-square calc as
// totalStc * 0.5 dB of insertion loss.
function _noiseWallCrossings(stcGrid, cols, rows, c1, r1, c2, r2) {
  let x = c1, y = r1;
  const dx = Math.abs(c2 - c1), dy = Math.abs(r2 - r1);
  const sx = c1 < c2 ? 1 : -1, sy = r1 < r2 ? 1 : -1;
  let err = dx - dy;
  let totalStc = 0;
  while (true) {
    if ((x !== c1 || y !== r1) && (x !== c2 || y !== r2)) {
      const i = y * cols + x;
      if (i >= 0 && i < stcGrid.length) totalStc += stcGrid[i];
    }
    if (x === c2 && y === r2) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 <  dx) { err += dx; y += sy; }
  }
  return totalStc;
}

// Wall attenuation from one source to EVERY cell: cast a Bresenham ray from
// the source to each border cell and record, at each cell the ray passes, the
// STC summed over the cells strictly between the source and that cell (the
// same quantity _noiseWallCrossings returns). Cost is ~sources × cells,
// instead of sources × cells × line-length for one walk per cell — that
// extra factor is what made noise blow up at fine resolutions. Where two rays
// reach a cell, the smaller sum is kept; any cell no ray reached (rare
// discretisation gaps) falls back to the exact per-cell walk.
function _noiseAttenuationField(stcGrid, cols, rows, sc, sr) {
  const att = new Float32Array(cols * rows).fill(-1);
  att[sr * cols + sc] = 0;
  const cast = (tc, tr) => {
    let x = sc, y = sr, acc = 0;
    const dx = Math.abs(tc - sc), dy = Math.abs(tr - sr);
    const sx = sc < tc ? 1 : -1, sy = sr < tr ? 1 : -1;
    let err = dx - dy;
    while (x !== tc || y !== tr) {
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 <  dx) { err += dx; y += sy; }
      const i = y * cols + x;
      if (att[i] < 0 || acc < att[i]) att[i] = acc;
      acc += stcGrid[i];
    }
  };
  for (let c = 0; c < cols; c++) { cast(c, 0); if (rows > 1) cast(c, rows - 1); }
  for (let r = 1; r < rows - 1; r++) { cast(0, r); if (cols > 1) cast(cols - 1, r); }
  for (let i = 0; i < att.length; i++) {
    if (att[i] < 0) att[i] = _noiseWallCrossings(stcGrid, cols, rows, sc, sr, i % cols, (i / cols) | 0);
  }
  return att;
}

// Precompute received dB at each grid cell for each source (walls fixed).
function _noisePrecompute(sources, stcGrid, cols, rows, stageW, stageH) {
  const refDist = _noiseRefDist();   // d1 = 1 m in the active unit
  return sources.map(src => {
    // Clamp to the grid: a source on the far edge used to round to column
    // `cols`, which indexed into the NEXT row of the grid.
    const srcC = Math.max(0, Math.min(cols - 1, Math.round(src.cx / NOISE_GRID_RES_FT)));
    const srcR = Math.max(0, Math.min(rows - 1, Math.round(src.cy / NOISE_GRID_RES_FT)));
    const att  = _noiseAttenuationField(stcGrid, cols, rows, srcC, srcR);
    const cell = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dist = Math.max(
          refDist,
          Math.hypot(c - srcC, r - srcR) * NOISE_GRID_RES_FT
        );
        // Inverse-square law: L2 = L1 - 20*log10(d2/d1). 6 dB per doubling
        // of distance (NOT 6 dB per fixed step). Each wall/door crossed adds
        // STC × 0.5 dB of insertion loss.
        const i = r * cols + c;
        cell[i] = src.dba - 20 * Math.log10(dist / refDist) - att[i] * 0.5;
      }
    }
    return cell;
  });
}

// One packed color per cell, drawn in a single call (see _adaPaintCanvas).
function _noisePaintCanvas(ctx, meanDb, cols, rows, canvasW, canvasH, geo) {
  const mask = simScopeMask(cols, rows, geo);
  const PEL = simRGBA(220, 45, 45, 0.65), ACT = simRGBA(230, 140, 40, 0.55),
        MOD = simRGBA(230, 210, 50, 0.40), LOW = simRGBA(55, 185, 95, 0.25);
  const buf = new Uint32Array(cols * rows);
  for (let i = 0; i < buf.length; i++) {
    if (mask && !mask[i]) continue;
    const d = meanDb[i];
    buf[i] = d >= OSHA_PEL_DBA ? PEL : d >= OSHA_ACTION_LEVEL_DBA ? ACT : d >= 70 ? MOD : LOW;
  }
  simBlitCells(ctx, cols, rows, buf, geo);
}

function runNoiseCheck() {
  const du = stageDimsUnits();
  if (!du) {
    simShowError("Noise simulation requires a calibrated scale. Import a floor plan and set scale first.");
    return;
  }
  // Grid capped to SIM_CELL_BUDGET (resolution restored afterwards).
  if (typeof simWithCappedRes === "function") return simWithCappedRes(du.w, du.h, null, () => _runNoiseCheck(du));
  return _runNoiseCheck(du);
}

function _runNoiseCheck(du) {
  const stageW = du.w, stageH = du.h;
  const cols = Math.ceil(stageW / NOISE_GRID_RES_FT);
  const rows = Math.ceil(stageH / NOISE_GRID_RES_FT);

  const sources = _noiseGetSources(stageW, stageH);
  if (sources.length === 0) {
    simShowError("No noise sources found. Add zones with a dba_active property via the Element Builder.");
    return;
  }

  const stcGrid     = _noiseBuildStcGrid(stageW, stageH, cols, rows);
  const precomputed = _noisePrecompute(sources, stcGrid, cols, rows, stageW, stageH);

  // Deterministic expected sound energy. A machine is simply on or off, so
  // rather than Monte-Carlo sampling on/off, we sum each source's energy
  // weighted by its schedule probability (= the closed-form mean the MC was
  // approximating). prob defaults to 1 (treated as "on").
  const accumulator = new Float64Array(cols * rows);
  for (let si = 0; si < sources.length; si++) {
    const w = Number.isFinite(sources[si].prob) ? sources[si].prob : 1;
    if (w <= 0) continue;
    const cell = precomputed[si];
    for (let i = 0; i < accumulator.length; i++) {
      accumulator[i] += w * Math.pow(10, cell[i] / 10);
    }
  }

  // Convert to dB (ambient floor prevents log of zero).
  const ambientLinear = Math.pow(10, NOISE_AMBIENT_DBA / 10);
  const meanDb = new Float32Array(cols * rows);
  for (let i = 0; i < accumulator.length; i++) {
    meanDb[i] = 10 * Math.log10(accumulator[i] + ambientLinear);
  }

  const canvas = simGetCanvas("noise");
  const stage  = document.getElementById("stage");
  const cw = stage.offsetWidth, ch = stage.offsetHeight;
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cw, ch);
  _noisePaintCanvas(ctx, meanDb, cols, rows, cw, ch, { rx:NOISE_GRID_RES_FT, ry:NOISE_GRID_RES_FT, wU:stageW, hU:stageH });

  let maxDb = -Infinity, sumDb = 0, n = 0, actionCells = 0, pelCells = 0;
  for (let i = 0; i < meanDb.length; i++) {
    const d = meanDb[i];
    if (d > maxDb) maxDb = d;
    sumDb += d; n++;
    if (d >= OSHA_ACTION_LEVEL_DBA) actionCells++;
    if (d >= OSHA_PEL_DBA) pelCells++;
  }
  const noiseResult = { maxDb, meanDb: n > 0 ? sumDb / n : 0, actionCells, pelCells, totalCells: n, sources: sources.length };
  simShowNoiseResults(noiseResult);
  if (typeof _simResultCache !== "undefined") _simResultCache.noise = noiseResult;
}
