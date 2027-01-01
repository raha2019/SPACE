"use strict";
/* ------------------------------------------------------------------
   MOSA — Multi-Objective Simulated Annealing for layout optimization.
   Produces a Pareto front over {ada, egress, noise} from sim_eval.js.

   Load order (browser):
     sim_ada.js → sim_egress.js → sim_noise.js → sim_eval.js → sim_mosa.js

   Algorithm:
     Randomized-weight SA. Each iteration samples a random weight vector
     w uniformly on the 3-simplex. The scalar w·vec is used as the SA
     acceptance criterion (lower is better). Varying w each step spreads
     search pressure across the front instead of converging to a single
     objective weighting. The archive collects all non-dominated feasible
     candidates encountered; it is pruned to ARCHIVE_CAP using a crowding
     distance criterion when it overflows.

   Constraints (reused from optimize.js):
     • rotation-aware AABB footprint stays inside analysis scope (footInside)
     • no overlap > 0.3 %² with obstacles or other movables (collides)

   Performance (v3):
     • The search is a resumable RUN object (mosaCreateRun) that advances in
       time-boxed slices. mosaOptimizeAsync() yields to the browser between
       slices (progress + cancel) instead of freezing the page for the whole
       run — the old single synchronous loop blocked the main thread for
       ~17 s at default resolution and over a minute at "fine".
     • Grids are floored at the default resolution and capped to
       SIM_OPT_CELL_BUDGET for the duration of each slice, so a fine display
       setting can't multiply the optimizer's cost.
     • evaluateLayout reuses one eval context (wall grid + per-source noise
       fields) for the whole run.

   State contract:
     Mutates state.zones[id].{x,y,rotation} only INSIDE a slice. Between
     slices the original layout is restored (the SA's current positions are
     kept privately), so the UI, autosave and live sims never see a
     half-optimized layout. Math.random is likewise patched (seeded runs)
     only inside a slice.
   ------------------------------------------------------------------ */

/* ---- Mulberry32 PRNG (verbatim from sim_optimizer.js _makeLCG) ---- */
function _makeLCG(seed) {
  let s = seed >>> 0;
  return function () {
    s += 0x6D2B79F5;
    let z = s;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- weight vector sampling: uniform distribution on the 3-simplex ---- */
function _mosaSampleWeights() {
  // Exponential normalisation: if E_i ~ Exp(1), then (E_0,E_1,E_2)/sum is
  // uniform on the simplex. -log(U) gives an Exp(1) sample from U~Uniform(0,1).
  const e0 = -Math.log(Math.random() || 1e-10);
  const e1 = -Math.log(Math.random() || 1e-10);
  const e2 = -Math.log(Math.random() || 1e-10);
  const s = e0 + e1 + e2;
  return [e0 / s, e1 / s, e2 / s];
}

/* ---- archive management ---- */
const ARCHIVE_CAP = 40;

function _mosaArchiveInsert(archive, pos, vec) {
  // Reject if any existing member Pareto-dominates this candidate.
  for (const m of archive) {
    if (evalDominates(m.vec, vec)) return false;
  }
  // Remove members the new candidate dominates.
  for (let i = archive.length - 1; i >= 0; i--) {
    if (evalDominates(vec, archive[i].vec)) archive.splice(i, 1);
  }
  archive.push({ pos, vec: { ada: vec.ada, egress: vec.egress, noise: vec.noise } });

  // Prune if over cap: drop the most crowded member (smallest min-distance
  // to any other member in objective space). This preserves spread.
  if (archive.length > ARCHIVE_CAP) {
    let dropIdx = 0, dropMinDist = Infinity;
    for (let i = 0; i < archive.length; i++) {
      let minD = Infinity;
      const vi = archive[i].vec;
      for (let j = 0; j < archive.length; j++) {
        if (i === j) continue;
        const vj = archive[j].vec;
        const d = Math.hypot(vi.ada - vj.ada, vi.egress - vj.egress, vi.noise - vj.noise);
        if (d < minD) minD = d;
      }
      if (minD < dropMinDist) { dropMinDist = minD; dropIdx = i; }
    }
    archive.splice(dropIdx, 1);
  }
  return true;
}

/* ======================================================================
   mosaCreateRun(opts) — build a resumable MOSA search.

   opts (all optional):
     movableIds  — element ids to move (default: _scTools(), unlocked).
     iters       — SA iteration count (default 80·n clamped to [800, 2000]).
     startT      — initial SA temperature (default 0.15).
     cool        — geometric per-step multiplier (default reaches ~0.005).
     seed        — Mulberry32 seed for a reproducible run.

   Returns a run: { done, progress(), step(budgetMs), result() }.
     step(budgetMs) advances the search for ~budgetMs (0 = to completion).
     result() → { front, seedVec, stats } (valid at any time; partial
     results are returned after a cancel).
   ====================================================================== */
const MOSA_RES_FLOOR = { ada: 0.5, egress: 1.0, noise: 2.0 };   // = the default ("medium") grids

function mosaCreateRun(opts) {
  opts = opts || {};
  const failed = (stats) => ({
    done: true, progress: () => 1, step: () => {},
    result: () => ({ front: [], seedVec: null, stats }),
  });

  /* --- stage dimensions (required) --- */
  const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
  if (!du) return failed({ error: "no_scale" });
  const stageW = du.w, stageH = du.h;

  /* --- identify movable tools --- */
  let movable;
  if (opts.movableIds) {
    movable = opts.movableIds
      .map(id => allZoneDefs().find(d => d.id === id) || { id })
      .filter(d => state.zones[d.id] && !state.zones[d.id].locked);
  } else if (typeof _scTools === "function") {
    const _onSurf = (typeof simSurfaceLocked === "function") ? simSurfaceLocked() : new Set();
    movable = _scTools().filter(t => { const z = state.zones[t.id]; return z && !z.locked && !_onSurf.has(t.id); });
  } else {
    return failed({ error: "no_tools_fn" });
  }
  if (movable.length < 2) return failed({ error: "too_few_movable", count: movable.length });

  /* --- scope bounding box --- */
  const rooms = (typeof getAnalysisRooms === "function") ? getAnalysisRooms() : [];
  let bb = { x1: 2, y1: 2, x2: 98, y2: 98 };
  if (rooms.length) {
    bb = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    for (const f of rooms) {
      const poly = (typeof roomPolygonPct === "function") ? roomPolygonPct(f) : null;
      if (!poly) continue;
      for (const p of poly) {
        bb.x1 = Math.min(bb.x1, p.x); bb.y1 = Math.min(bb.y1, p.y);
        bb.x2 = Math.max(bb.x2, p.x); bb.y2 = Math.max(bb.y2, p.y);
      }
    }
  }
  const inScope = (x, y) =>
    (typeof pointInAnalysisScope === "function") ? pointInAnalysisScope(x, y) : true;

  /* --- obstacles and constraint helpers (mirrors optimize.js exactly) --- */
  const movableIds = new Set(movable.map(t => t.id));
  const obstacles = allZoneDefs().filter(d => {
    const z = state.zones[d.id];
    if (!z || z.included === false) return false;
    if (d.elementClass === "structural" && (d.subtype === "floor" || d.subtype === "construction")) return false;
    return !movableIds.has(d.id);
  });

  const rotAABB = z => {
    const a = (z.rotation || 0) * Math.PI / 180;
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const ew = z.w * c + z.h * s, eh = z.w * s + z.h * c;
    const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
    return { x1: cx - ew / 2, y1: cy - eh / 2, x2: cx + ew / 2, y2: cy + eh / 2 };
  };
  const footInside = z => {
    const a = rotAABB(z), p = 0.3;
    return inScope(a.x1 + p, a.y1 + p) && inScope(a.x2 - p, a.y1 + p) &&
           inScope(a.x1 + p, a.y2 - p) && inScope(a.x2 - p, a.y2 - p) &&
           inScope((a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2);
  };
  const collides = (id, z) => {
    const ra = rotAABB(z);
    for (const o of obstacles) {
      const oz = state.zones[o.id];
      if (oz && overlapArea(ra, rotAABB(oz)) > 0.3) return true;
    }
    for (const m of movable) {
      if (m.id === id) continue;
      const mz = state.zones[m.id];
      if (mz && overlapArea(ra, rotAABB(mz)) > 0.3) return true;
    }
    return false;
  };

  const ROTS = [0, 90, 180, 270];
  const snapshot = () => {
    const s = {};
    for (const t of movable) {
      const z = state.zones[t.id];
      s[t.id] = { x: z.x, y: z.y, rotation: z.rotation || 0 };
    }
    return s;
  };
  const restore = s => {
    for (const id in s) {
      const z = state.zones[id];
      if (z) { z.x = s[id].x; z.y = s[id].y; z.rotation = s[id].rotation; }
    }
  };

  const rng = (opts.seed !== undefined) ? _makeLCG(opts.seed) : null;
  const evalCtx = (typeof evalCreateContext === "function") ? evalCreateContext() : undefined;
  const original = snapshot();
  let curPos = null;                   // SA "current" positions, kept between slices

  /* Enter / leave the search state for one slice. */
  const capRes = (v, floor, max) => {
    const r = Math.max(v, floor);
    return (typeof simCapRes === "function" && max) ? simCapRes(r, stageW, stageH, max) : r;
  };
  const enter = () => {
    const savedRandom = Math.random;
    if (rng) Math.random = rng;
    const res = { a: ADA_GRID_RES_FT, e: EGRESS_GRID_RES_FT, n: NOISE_GRID_RES_FT };
    const B = (typeof SIM_OPT_CELL_BUDGET !== "undefined") ? SIM_OPT_CELL_BUDGET : {};
    ADA_GRID_RES_FT    = capRes(res.a, MOSA_RES_FLOOR.ada,    B.ada);
    EGRESS_GRID_RES_FT = capRes(res.e, MOSA_RES_FLOOR.egress, B.egress);
    NOISE_GRID_RES_FT  = capRes(res.n, MOSA_RES_FLOOR.noise,  B.noise);
    if (curPos) restore(curPos);
    return () => {
      curPos = snapshot();
      restore(original);
      ADA_GRID_RES_FT = res.a; EGRESS_GRID_RES_FT = res.e; NOISE_GRID_RES_FT = res.n;
      Math.random = savedRandom;
    };
  };

  /* --- seed and baseline --- */
  const archive = [];
  let seedVec;
  {
    const leave = enter();
    try {
      seedVec = evaluateLayout({}, stageW, stageH, evalCtx);
      let baseFeasible = true;
      for (const t of movable) {
        const z = state.zones[t.id];
        if (!footInside(z) || collides(t.id, z)) { baseFeasible = false; break; }
      }
      if (baseFeasible) _mosaArchiveInsert(archive, snapshot(), seedVec);
    } finally { leave(); }
  }

  /* --- SA parameters --- */
  const n = movable.length;
  const ITERS = opts.iters !== undefined ? opts.iters : Math.min(2000, Math.max(800, 80 * n));
  const startT = opts.startT !== undefined ? opts.startT : 0.15;
  const endT = 0.005;
  const COOL = opts.cool !== undefined ? opts.cool : Math.pow(endT / startT, 1 / Math.max(1, ITERS - 1));
  let T = startT;
  let curVec = { ada: seedVec.ada, egress: seedVec.egress, noise: seedVec.noise };
  let it = 0, accepted = 0, rejected = 0, infeasible = 0, archived = 0;

  /* One SA iteration (must run inside a slice). */
  const iterate = () => {
    T *= COOL;
    const [wa, we, wn] = _mosaSampleWeights();
    const curScalar = wa * curVec.ada + we * curVec.egress + wn * curVec.noise;

    const t = movable[Math.floor(Math.random() * movable.length)];
    const z = state.zones[t.id];
    const prev = { x: z.x, y: z.y, rotation: z.rotation || 0 };

    const move = Math.random();
    if (move < 0.25) {
      z.rotation = ROTS[Math.floor(Math.random() * ROTS.length)];
    } else if (move < 0.55) {
      z.x = clamp(prev.x + (Math.random() - 0.5) * 12, 0, 100 - z.w);
      z.y = clamp(prev.y + (Math.random() - 0.5) * 12, 0, 100 - z.h);
    } else {
      z.x = clamp(bb.x1 + Math.random() * Math.max(0.1, bb.x2 - bb.x1 - z.w), 0, 100 - z.w);
      z.y = clamp(bb.y1 + Math.random() * Math.max(0.1, bb.y2 - bb.y1 - z.h), 0, 100 - z.h);
      if (Math.random() < 0.5) z.rotation = ROTS[Math.floor(Math.random() * ROTS.length)];
    }

    if (!footInside(z) || collides(t.id, z)) {
      z.x = prev.x; z.y = prev.y; z.rotation = prev.rotation;
      infeasible++;
      return;
    }

    const newVec = evaluateLayout({}, stageW, stageH, evalCtx);
    const newScalar = wa * newVec.ada + we * newVec.egress + wn * newVec.noise;
    const delta = newScalar - curScalar;
    if (delta <= 0 || Math.random() < Math.exp(-delta / Math.max(1e-9, T))) {
      curVec = newVec;
      if (_mosaArchiveInsert(archive, snapshot(), newVec)) archived++;
      accepted++;
    } else {
      z.x = prev.x; z.y = prev.y; z.rotation = prev.rotation;
      rejected++;
    }
  };

  return {
    get done() { return it >= ITERS; },
    progress() { return ITERS > 0 ? it / ITERS : 1; },
    step(budgetMs) {
      if (it >= ITERS) return;
      const leave = enter();
      const t0 = (typeof performance !== "undefined") ? performance.now() : Date.now();
      const now = () => ((typeof performance !== "undefined") ? performance.now() : Date.now());
      try {
        do { iterate(); it++; }
        while (it < ITERS && (!(budgetMs > 0) || now() - t0 < budgetMs));
      } finally { leave(); }
    },
    result() {
      return {
        front: archive.slice(),
        seedVec: { ada: seedVec.ada, egress: seedVec.egress, noise: seedVec.noise },
        stats: { iters: ITERS, completed: it, accepted, rejected, infeasible, archived,
                 archiveSize: archive.length, finalT: T },
      };
    },
  };
}

/* Synchronous wrapper (headless / harness callers). Same return shape as
   before: { front, seedVec, stats }. Blocks until done — browser UI code
   should use mosaOptimizeAsync instead. */
function mosaOptimize(opts) {
  const run = mosaCreateRun(opts);
  while (!run.done) run.step(0);
  return run.result();
}

/* Non-blocking runner: advances the search in ~sliceMs slices and yields
   to the browser between them. Returns { promise, cancel }. The promise
   resolves with the result (result.cancelled = true after cancel(); the
   front found so far is still returned). */
function mosaOptimizeAsync(opts, hooks) {
  hooks = hooks || {};
  const sliceMs = hooks.sliceMs || 30;
  let cancelled = false;
  const promise = new Promise((resolve, reject) => {
    let run;
    try { run = mosaCreateRun(opts); } catch (err) { reject(err); return; }
    const tick = () => {
      try {
        if (cancelled) { const r = run.result(); r.cancelled = true; resolve(r); return; }
        run.step(sliceMs);
        if (hooks.onProgress) hooks.onProgress(run.progress());
        if (run.done) { resolve(run.result()); return; }
        setTimeout(tick, 0);
      } catch (err) { reject(err); }
    };
    setTimeout(tick, 0);
  });
  return { promise, cancel: () => { cancelled = true; } };
}

/* ---- thin browser wrapper: apply the knee point and ask for confirmation ---- */
function mosaOptimizeUI() {
  /* This function may touch the DOM. Do NOT call it from the validation harness. */
  const result = mosaOptimize();
  if (!result.front.length) {
    if (typeof alert === "function") {
      alert("MOSA: no feasible Pareto solutions found. Layout unchanged.");
    }
    return;
  }

  /* Knee: front point closest to the ideal point (all zeros) in objective space. */
  let knee = result.front[0], kneeDist = Infinity;
  for (const pt of result.front) {
    const d = Math.hypot(pt.vec.ada, pt.vec.egress, pt.vec.noise);
    if (d < kneeDist) { kneeDist = d; knee = pt; }
  }

  /* Save original positions so we can revert. */
  const original = {};
  for (const id in knee.pos) {
    const z = state.zones[id];
    if (z) original[id] = { x: z.x, y: z.y, rotation: z.rotation || 0 };
  }

  /* Apply the knee point. */
  for (const id in knee.pos) {
    const z = state.zones[id];
    if (!z) continue;
    z.x = knee.pos[id].x; z.y = knee.pos[id].y; z.rotation = knee.pos[id].rotation;
  }
  if (typeof evaluate === "function") evaluate();
  if (typeof render   === "function") render();

  const s = result.seedVec, b = knee.vec;
  const fmt = v => (v * 100).toFixed(1);
  const keep = typeof confirm === "function" && confirm(
    "MOSA Optimizer: " + result.front.length + " Pareto front solutions found.\n" +
    "Knee point shown (closest to ideal):\n" +
    "  ADA:    " + fmt(s.ada)    + "% -> " + fmt(b.ada)    + "%\n" +
    "  Egress: " + fmt(s.egress) + "% -> " + fmt(b.egress) + "%\n" +
    "  Noise:  " + fmt(s.noise)  + "% -> " + fmt(b.noise)  + "%\n\n" +
    "Keep this arrangement? (Cancel to revert)"
  );
  if (!keep) {
    for (const id in original) {
      const z = state.zones[id]; if (!z) continue;
      z.x = original[id].x; z.y = original[id].y; z.rotation = original[id].rotation;
    }
    if (typeof evaluate === "function") evaluate();
    if (typeof render   === "function") render();
  }
  if (typeof saveAppState === "function") saveAppState();
}
