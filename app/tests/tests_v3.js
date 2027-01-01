/* ==================================================================
   v3 unit tests — run by tests/run_v3_unit_tests.mjs (concatenated after
   the v3 sources, so they share one global scope like the browser).
   Names are prefixed (T_*, _fx_*) to avoid clashing with app globals.
   ================================================================== */
const __T = [];
function T_test(name, fn){ __T.push({ name, fn }); }
function T_assert(cond, msg){ if(!cond) throw new Error(msg || "assertion failed"); }
async function __runAll(){
  const out = [];
  for(const t of __T){
    try { const d = await t.fn(); out.push({ name:t.name, pass:true, detail:d || "" }); }
    catch(e){ out.push({ name:t.name, pass:false, detail:(e && e.message) || String(e) }); }
  }
  return out;
}

/* ---------------- fixtures ---------------- */
function _fx_reset(wFt, hFt){
  ZONE_DEFS.length = 0;
  state.customElements = []; state.structuralElements = []; state.amenityElements = [];
  state.zones = {}; state.analysisRooms = null; state.activeUse = false;
  state.imports = { floorPlan:null, config:null };
  state.planFrame = null; state.engineModel = null; state.engineRules = null;
  state.scale = wFt ? { pxPerUnit:10, unit:"ft", stageWidthPx:wFt*10, stageHeightPx:hFt*10 } : null;
  ADA_GRID_RES_FT = 0.5; EGRESS_GRID_RES_FT = 1.0; NOISE_GRID_RES_FT = 2;
}
function _fx_tool(id, x, y, dba){
  const d = { id, label:id, short:id, elementClass:"tool", custom:true, risk:2, w:5, h:5, dba_active:dba, schedule_prob:0.7 };
  state.customElements.push(d);
  state.zones[id] = { x, y, w:5, h:5, rotation:0, included:true, activeUse:false, locked:false };
  return d;
}
function _fx_wall(id, x, y, w, h){
  state.structuralElements.push({ id, label:id, elementClass:"structural", subtype:"wall", blocksMovement:true, stc:35, w, h, custom:true, fixed:true });
  state.zones[id] = { x, y, w, h, rotation:0, included:true, locked:true };
}
function _fx_exit(id, x, y, w, h){
  state.structuralElements.push({ id, label:"Exit", cat:"exit", elementClass:"structural", subtype:"door", blocksMovement:false, w, h, custom:true });
  state.zones[id] = { x, y, w, h, rotation:0, included:true };
}
// 120 × 80 ft shop: 6 loud tools, two walls, one exit.
function _fx_shop(){
  _fx_reset(120, 80);
  const ids = [];
  for(let i = 0; i < 6; i++) ids.push(_fx_tool("t"+i, 8 + (i%3)*30, 15 + Math.floor(i/3)*45, 85 + i*3).id);
  _fx_wall("w1", 50, 0, 0.6, 55); _fx_wall("w2", 20, 70, 40, 0.6);
  _fx_exit("x1", 0, 45, 1, 6);
  return ids;
}
// Two rooms sharing a wall: exit door, shared door, window, and a partition in room 1.
function _fx_twoRooms(){
  const W = (id,a,b) => ({ id, a, b, thick:0.5 });
  return {
    nodes:{ A:{x:0,y:0}, B:{x:20,y:0}, C:{x:40,y:0}, D:{x:40,y:15}, E:{x:20,y:15}, F:{x:0,y:15}, P1:{x:10,y:0}, P2:{x:10,y:8} },
    walls:[W("wAB","A","B"), W("wBE","B","E"), W("wEF","E","F"), W("wFA","F","A"), W("wBC","B","C"), W("wCD","C","D"), W("wDE","D","E"), W("wP","P1","P2")],
    openings:[ { id:"dExit", wall:"wFA", t:0.5, w:3, kind:"door", style:"single", side:1, hinge:0, exit:true },
               { id:"dShared", wall:"wBE", t:0.5, w:3, kind:"door", style:"double", side:1, hinge:0 },
               { id:"win1", wall:"wCD", t:0.5, w:4, kind:"window" } ],
    rooms:[ { id:"r1", nodes:["A","B","E","F"], name:"Wood Shop" }, { id:"r2", nodes:["B","C","D","E"], name:"CNC Bay" } ],
    elements:[], gridFt:1, unit:"ft",
  };
}
const _fx_snapPos = () => JSON.stringify(Object.fromEntries(Object.entries(state.zones).map(([k,z]) => [k, [z.x, z.y, z.rotation||0]])));

/* ---------------- performance guards ---------------- */
T_test("simCapRes keeps every grid within its cell budget", () => {
  for(const [w, h] of [[10,10],[120,80],[500,300],[5000,4000]]){
    const r = simCapRes(0.05, w, h, 250000);
    T_assert(r >= 0.05, "resolution got finer than requested");
    T_assert(Math.ceil(w/r)*Math.ceil(h/r) <= 250000, `${w}x${h}: ${Math.ceil(w/r)*Math.ceil(h/r)} cells`);
  }
  T_assert(simCapRes(0.5, 120, 80, 250000) === 0.5, "within budget → unchanged");
  return "4 plan sizes";
});

T_test("simWithCappedRes caps inside and restores the user's resolution after", () => {
  ADA_GRID_RES_FT = 0.05;
  let inside = null;
  simWithCappedRes(120, 80, null, () => { inside = ADA_GRID_RES_FT; });
  const cells = Math.ceil(120/inside) * Math.ceil(80/inside);
  T_assert(cells <= SIM_CELL_BUDGET.ada, "not capped: " + cells);
  T_assert(ADA_GRID_RES_FT === 0.05, "not restored");
  ADA_GRID_RES_FT = 0.5;
  return `0.05 ft → ${inside.toFixed(3)} ft inside (${cells} cells)`;
});

T_test("Noise ray-cast attenuation matches the exact per-cell walk", () => {
  const cols = 60, rows = 40, stc = new Float32Array(cols*rows);
  for(let r = 0; r <= 30; r++) stc[r*cols + 30] = 35;     // vertical wall with a gap at the bottom
  for(let c = 0; c <= 20; c++) stc[20*cols + c] = 35;     // horizontal wall
  const att = _noiseAttenuationField(stc, cols, rows, 10, 10);
  let same = 0, sumDb = 0;
  for(let i = 0; i < att.length; i++){
    const ref = _noiseWallCrossings(stc, cols, rows, 10, 10, i % cols, (i/cols)|0);
    if(att[i] === ref) same++;
    sumDb += Math.abs(att[i] - ref) * 0.5;
  }
  const pct = same / att.length * 100, mean = sumDb / att.length;
  T_assert(pct >= 90, "only " + pct.toFixed(1) + "% identical");
  T_assert(mean <= 2, "mean difference " + mean.toFixed(2) + " dB");
  return `${pct.toFixed(1)}% identical, mean diff ${mean.toFixed(2)} dB`;
});

T_test("evaluateLayout: cached context gives identical objectives to uncached", () => {
  const ids = _fx_shop(), du = stageDimsUnits(), ctx = evalCreateContext();
  for(let k = 0; k < ids.length; k++){
    state.zones[ids[k]].x += 7;                           // move one tool, like an SA step
    const a = evaluateLayout({}, du.w, du.h), b = evaluateLayout({}, du.w, du.h, ctx);
    for(const key of ["ada","egress","noise"]) T_assert(Math.abs(a[key]-b[key]) < 1e-12, `${key} differs after move ${k}: ${a[key]} vs ${b[key]}`);
  }
  return `6 moves, ${ctx.src.size} cached source fields`;
});

T_test("MOSA: a time-sliced run reproduces the synchronous run exactly (same seed)", () => {
  const ids = _fx_shop();
  const sync = mosaOptimize({ seed:7, iters:120, movableIds:ids });
  const run = mosaCreateRun({ seed:7, iters:120, movableIds:ids });
  let slices = 0; while(!run.done){ run.step(0.0001); slices++; }
  const sliced = run.result();
  T_assert(JSON.stringify(sync.front) === JSON.stringify(sliced.front), "fronts differ");
  T_assert(sync.stats.accepted === sliced.stats.accepted, "accept counts differ");
  return `${slices} slices, front ${sliced.front.length}`;
});

T_test("MOSA: layout and Math.random are restored after a run", () => {
  const ids = _fx_shop(), before = _fx_snapPos(), rnd = Math.random;
  mosaOptimize({ seed:11, iters:150, movableIds:ids });
  T_assert(_fx_snapPos() === before, "layout changed");
  T_assert(Math.random === rnd, "Math.random not restored");
});

T_test("MOSA async: Cancel stops early and returns the partial result", async () => {
  const ids = _fx_shop();
  const h = mosaOptimizeAsync({ seed:3, iters:5000, movableIds:ids }, { sliceMs:5 });
  setTimeout(() => h.cancel(), 40);
  const r = await h.promise;
  T_assert(r.cancelled === true, "not marked cancelled");
  T_assert(r.stats.completed > 0 && r.stats.completed < 5000, "completed " + r.stats.completed);
  return `stopped after ${r.stats.completed}/5000 iterations`;
});

/* ---------------- rooms own their walls & doors ---------------- */
T_test("Room subelements: boundary walls, shared wall, partition, doors/windows", () => {
  const m = _fx_twoRooms();
  const r1 = PlanRender.roomMembers(m, m.rooms[0]), r2 = PlanRender.roomMembers(m, m.rooms[1]);
  T_assert(JSON.stringify(r1.walls.slice().sort()) === JSON.stringify(["wAB","wBE","wEF","wFA"]), "room1 walls " + r1.walls);
  T_assert(JSON.stringify(r1.interiorWalls) === JSON.stringify(["wP"]), "room1 partition " + r1.interiorWalls);
  T_assert(JSON.stringify(r1.openings.slice().sort()) === JSON.stringify(["dExit","dShared"]), "room1 openings " + r1.openings);
  T_assert(r2.walls.includes("wBE") && r2.openings.includes("dShared") && r2.openings.includes("win1"), "room2 must own the shared wall/door + window");
  T_assert(!r2.interiorWalls.length, "room2 has no partition");
  const parents = PlanRender.wallParents(m);
  T_assert(JSON.stringify(parents.wBE.slice().sort()) === JSON.stringify(["r1","r2"]), "shared wall parents " + parents.wBE);
});

T_test("Walls are split at their openings (solid spans + gaps)", () => {
  const m = _fx_twoRooms(), sp = PlanRender.wallSpans(m, m.walls.find(w => w.id === "wFA"));
  T_assert(sp.solids.length === 2 && sp.gaps.length === 1, "spans " + JSON.stringify(sp.solids));
  T_assert(Math.abs(sp.gaps[0].t0 - 0.4) < 1e-9 && Math.abs(sp.gaps[0].t1 - 0.6) < 1e-9, "3 ft door on a 15 ft wall → gap 0.4–0.6");
});

T_test("Shared renderer: one wall stroke per solid span, EXIT tag on exits", () => {
  const m = _fx_twoRooms(), svg = PlanRender.svg(m, { zoom:1 });
  const fills = (svg.match(/stroke="var\(--plan-wall-fill\)"/g) || []).length;
  T_assert(fills === 11, "expected 11 solid wall spans, got " + fills);
  T_assert(/>EXIT</.test(svg), "no EXIT tag");
  T_assert(!/var\(--paper\)/.test(svg), "door gaps must be real gaps, not paper patches");
  return "11 spans";
});

/* ---------------- engine → main app ---------------- */
T_test("Structure sync: pieces, exit tagging, real clear width, parent rooms, stable ids", () => {
  const m = _fx_twoRooms(), fr = { ox:-3, oy:-3, wFt:46, hFt:21, mode:"fit" };
  const a = PlanSync.toStructural(m, fr), b = PlanSync.toStructural(m, fr);
  const by = id => a.defs.find(d => d.id === id);
  T_assert(a.defs.length === 16, "expected 16 structural pieces, got " + a.defs.length);
  T_assert(by("eng_dExit").cat === "exit" && by("eng_dExit").clearWidthFt === 3, "exit door");
  T_assert(by("eng_dShared").blocksMovement === false && !by("eng_dShared").cat, "interior door is passable, not an exit");
  T_assert(JSON.stringify(by("eng_dShared").rawDraw.parentRooms.slice().sort()) === JSON.stringify(["r1","r2"]), "shared door parents");
  T_assert(by("eng_win1").blocksMovement === true && by("eng_win1").stc === 28, "window");
  T_assert(by("eng_r1").subtype === "floor" && by("eng_r1").rawDraw.members.interiorWalls[0] === "wP", "room def carries its members");
  T_assert(JSON.stringify(a.defs.map(d => d.id)) === JSON.stringify(b.defs.map(d => d.id)), "ids not stable");
  return "16 pieces";
});

T_test("Fit frame contains the plan; growing it keeps other elements in place", () => {
  _fx_reset();                                             // no scale yet
  const m = _fx_twoRooms();
  PlanSync.ensureFrame(m);
  let f = PlanSync.frame();
  T_assert(f && f.ox <= -3 && f.oy <= -3 && f.ox + f.wFt >= 43 && f.oy + f.hFt >= 18, "frame misses the plan");
  _fx_tool("tA", 50, 50, 90); state.zones.tA.w = 10;
  const ft0 = { x: f.ox + 0.5*f.wFt, y: f.oy + 0.5*f.hFt, w: 0.1*f.wFt };
  m.nodes.Z = { x:80, y:40 }; m.walls.push({ id:"wZ", a:"D", b:"Z", thick:0.5 });
  T_assert(PlanSync.ensureFrame(m) === true, "frame should grow");
  f = PlanSync.frame();
  const z = state.zones.tA, ft1 = { x: f.ox + z.x/100*f.wFt, y: f.oy + z.y/100*f.hFt, w: z.w/100*f.wFt };
  T_assert(Math.abs(ft1.x-ft0.x) < 1e-9 && Math.abs(ft1.y-ft0.y) < 1e-9 && Math.abs(ft1.w-ft0.w) < 1e-9, "tool moved in real space");
  return `frame ${f.wFt}×${f.hFt} ft`;
});

T_test("Egress / ADA use an engine door's real clear width", () => {
  _fx_reset();
  state.engineModel = _fx_twoRooms();
  PlanSync.sync({ render:false });
  const du = stageDimsUnits();
  const cap = _egressExitCapacity(du.w);
  T_assert(cap.exitCount === 1 && cap.totalWidthIn === 36 && cap.capacity === 180, JSON.stringify(cap));
  T_assert(_adaCheckDoorWidths(du.w).length === 0, "3 ft doors are ADA-wide");
  state.engineModel.openings[0].w = 2;                     // 24" exit
  PlanSync.sync({ render:false });
  T_assert(_adaCheckDoorWidths(du.w).length === 1, "a 24\" exit should fail ADA");
  return "36 in → capacity 180";
});

/* ---------------- true wall geometry in the grids ---------------- */
T_test("A diagonal wall blocks its outline, not its whole bounding box", () => {
  _fx_reset(40, 40);
  const m = { nodes:{ a:{x:5,y:5}, b:{x:35,y:35} }, walls:[{ id:"d", a:"a", b:"b", thick:0.5 }], openings:[], rooms:[] };
  const { defs, zones } = PlanSync.toStructural(m, { ox:0, oy:0, wFt:40, hFt:40, mode:"fit" });
  const fp = simBlockerFootprint(defs[0], zones[defs[0].id], 40, 40, false, 0);
  T_assert(fp.test(20, 20), "point on the wall should block");
  T_assert(!fp.test(34, 6), "far corner of the bounding box must NOT block");
});

T_test("A thin diagonal wall ring is a sealed barrier for egress (no leaks)", () => {
  for(const res of [1.0, 0.5]){
    _fx_reset(40, 40); EGRESS_GRID_RES_FT = res;
    // Skewed angles + thin (0.25 ft) walls so cell centres can fall between the
    // wall's sides — the case the edge tolerance exists for.
    const W = (id,a,b) => ({ id, a, b, thick:0.25 });
    const m = { nodes:{ N:{x:20.3,y:7.1}, E:{x:33.2,y:19.4}, S:{x:19.6,y:32.7}, Wn:{x:7.4,y:20.6} },
                walls:[W("ne","N","E"), W("es","E","S"), W("sw","S","Wn"), W("wn","Wn","N")], openings:[], rooms:[] };
    const { defs, zones } = PlanSync.toStructural(m, { ox:0, oy:0, wFt:40, hFt:40, mode:"fit" });
    state.structuralElements.push(...defs); Object.assign(state.zones, zones);
    _fx_exit("x", 1, 1, 5, 5);
    const g = _egressBuildGrid(40, 40), d = _egressBFS(g.grid, g.cols, g.rows);
    const at = (x, y) => d[Math.floor(y/res)*g.cols + Math.floor(x/res)];
    T_assert(at(20, 20) < 0, `res ${res}: the inside of the ring is reachable (leak)`);
    T_assert(at(4, 30) >= 0, `res ${res}: the outside should be reachable`);
  }
  EGRESS_GRID_RES_FT = 1.0;
  return "sealed at 1.0 and 0.5 ft";
});

T_test("Room-scope mask uses the true cell geometry and is symmetric at room edges", () => {
  _fx_reset();
  const W = (id,a,b) => ({ id, a, b, thick:0.5 });
  state.engineModel = { nodes:{ A:{x:0,y:0}, B:{x:52,y:0}, C:{x:52,y:24}, D:{x:0,y:24} },
    walls:[W("1","A","B"), W("2","B","C"), W("3","C","D"), W("4","D","A")], openings:[],
    rooms:[{ id:"r", nodes:["A","B","C","D"], name:"R" }] };
  PlanSync.sync({ render:false });
  const fr = PlanSync.frame();
  const extent = (m, cols, rows, res) => { let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
    for(let r=0;r<rows;r++) for(let c=0;c<cols;c++) if(m[r*cols+c]){ x0=Math.min(x0,fr.ox+c*res); x1=Math.max(x1,fr.ox+(c+1)*res); y0=Math.min(y0,fr.oy+r*res); y1=Math.max(y1,fr.oy+(r+1)*res); }
    return [x0,x1,y0,y1].map(v => +v.toFixed(6)); };
  // aligned 2 ft grid: edge cells are centred ON the walls -> included on all four sides
  const c1 = Math.ceil(fr.wFt/2), r1 = Math.ceil(fr.hFt/2);
  const e1 = extent(simScopeMask(c1, r1, { rx:2, ry:2, wU:fr.wFt, hU:fr.hFt }), c1, r1, 2);
  T_assert(JSON.stringify(e1) === JSON.stringify([-1,53,-1,25]), "aligned extent " + JSON.stringify(e1));
  // 1.7 ft cells (cell count rounded up past the stage): mask == direct test at the true centres
  const res = 1.7, cols = Math.ceil(fr.wFt/res), rows = Math.ceil(fr.hFt/res);
  const m = simScopeMask(cols, rows, { rx:res, ry:res, wU:fr.wFt, hU:fr.hFt });
  let bad = 0;
  for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
    const x = fr.ox+(c+0.5)*res, y = fr.oy+(r+0.5)*res, inside = x>=-1e-9 && x<=52+1e-9 && y>=-1e-9 && y<=24+1e-9;
    if(!!m[r*cols+c] !== inside) bad++;
  }
  T_assert(bad === 0, bad + " cells misplaced");
  return `frame ${fr.wFt}×${fr.hFt} ft`;
});

/* ---------------- one element store (engine <-> main app) ---------------- */
const _fx_near = (a, b, eps) => Math.abs(a - b) < (eps || 1e-9);
function _fx_lib(id){ const d = { id, label:id, short:id, elementClass:"tool", risk:2, w:5, h:5, dba_active:80 }; ZONE_DEFS.push(d); return d; }

T_test("Element store: zone <-> feet round trip and write-through", () => {
  _fx_reset(60, 40);                                      // existing stage, no plan frame yet
  _fx_tool("tA", 10, 20, 90);
  const e = PlanSync.elements().find(x => x.id === "tA");
  T_assert(e && _fx_near(e.x, 7.5) && _fx_near(e.y, 9) && _fx_near(e.w, 3) && _fx_near(e.h, 2), "feet view: " + JSON.stringify(e));
  PlanSync.writeElement({ id:"tA", x:30, y:20, w:6, h:4, rot:45 });
  const z = state.zones.tA;
  T_assert(_fx_near(z.x, 45) && _fx_near(z.y, 45) && _fx_near(z.w, 10) && _fx_near(z.h, 10) && z.rotation === 45, "zone: " + JSON.stringify(z));
  const d = state.customElements.find(x => x.id === "tA");
  T_assert(d.wReal === 6 && d.hReal === 4, "real size kept on the def");
  const back = PlanSync.elements().find(x => x.id === "tA");
  T_assert(_fx_near(back.x, 30) && _fx_near(back.y, 20) && back.rot === 45, "round trip");
  return "exact";
});

T_test("Element store: placing a placed def makes a copy; remove deletes copies, excludes library", () => {
  _fx_reset(60, 40); _fx_lib("lib");
  const a = PlanSync.placeDef("lib", { x:10, y:10 }, { w:4, h:3 });
  const b = PlanSync.placeDef("lib", { x:30, y:20 }, { w:4, h:3 });
  T_assert(a === "lib" && b === "lib_2", `ids ${a}, ${b}`);
  T_assert(state.customElements.some(d => d.id === "lib_2") && state.zones.lib_2.included, "copy is a custom def with a zone");
  T_assert(PlanSync.elements().length === 2, "both on the plan");
  PlanSync.removeElement("lib_2");
  T_assert(!state.customElements.some(d => d.id === "lib_2") && !state.zones.lib_2, "copy deleted");
  PlanSync.removeElement("lib");
  T_assert(state.zones.lib && state.zones.lib.included === false && ZONE_DEFS.some(d => d.id === "lib"), "library def excluded, not deleted");
  T_assert(PlanSync.elements().length === 0, "nothing left on the plan");
  return "ok";
});

T_test("Element store: a tool placed outside the frame grows it; others keep their real position", () => {
  _fx_reset();                                            // no scale at all
  _fx_lib("lib");
  PlanSync.placeDef("lib", { x:5, y:5 }, { w:2, h:2 });     // first element creates a fit frame
  let f = PlanSync.frame();
  T_assert(f && f.wFt >= 40 && f.hFt >= 30, "first frame: " + JSON.stringify(f));
  state.engineModel = _fx_twoRooms(); PlanSync.sync({ render:false });
  _fx_tool("tA", 50, 50, 90);
  const before = PlanSync.elements().find(x => x.id === "tA"), lib0 = PlanSync.elements().find(x => x.id === "lib");
  PlanSync.placeDef("lib", { x:120, y:60 }, { w:4, h:3 });  // far outside: frame grows
  f = PlanSync.frame();
  T_assert(f.ox + f.wFt >= 122 && f.oy + f.hFt >= 61.5, "frame did not grow: " + JSON.stringify(f));
  const after = PlanSync.elements().find(x => x.id === "tA"), lib1 = PlanSync.elements().find(x => x.id === "lib");
  T_assert(_fx_near(after.x, before.x, 1e-6) && _fx_near(after.y, before.y, 1e-6) && _fx_near(after.w, before.w, 1e-6), "tool moved");
  T_assert(_fx_near(lib1.x, lib0.x, 1e-6) && _fx_near(lib1.y, lib0.y, 1e-6), "first element moved");
  const copy = PlanSync.elements().find(x => x.id === "lib_2");
  T_assert(copy && _fx_near(copy.x, 120, 1e-6) && _fx_near(copy.y, 60, 1e-6), "new element where it was dropped");
  return `frame ${f.wFt.toFixed(0)}×${f.hFt.toFixed(0)} ft`;
});

T_test("Element store: snapshot / restore undoes engine edits (incl. frame growth)", () => {
  _fx_reset(60, 40); _fx_lib("lib"); _fx_tool("tA", 10, 20, 90);
  const snap = JSON.parse(JSON.stringify(PlanSync.storeSnapshot()));
  const z0 = JSON.stringify(state.zones.tA), sc0 = JSON.stringify(state.scale);
  PlanSync.writeElement({ id:"tA", x:200, y:150, w:3, h:2 });   // grows the frame, re-maps zones
  PlanSync.placeDef("lib", { x:5, y:5 }, { w:2, h:2 });
  PlanSync.placeDef("lib", { x:9, y:9 }, { w:2, h:2 });
  T_assert(state.customElements.length === 2 && JSON.stringify(state.scale) !== sc0, "edits applied");
  PlanSync.storeRestore(snap);
  T_assert(JSON.stringify(state.zones.tA) === z0, "zone restored");
  T_assert(JSON.stringify(state.scale) === sc0 && !state.planFrame, "frame restored");
  T_assert(state.customElements.length === 1 && !state.zones.lib_2 && !(state.zones.lib && state.zones.lib.included), "placements undone");
  return "ok";
});

T_test("Legacy engine-only tools migrate into the store once", () => {
  _fx_reset(); _fx_lib("lib");
  const m = _fx_twoRooms();
  m.elements = [ { id:"el1", defId:"lib", x:5, y:4, w:2, h:2, rot:0 }, { id:"el2", defId:"lib", x:20, y:10, w:2, h:2, rot:90 },
                 { id:"el3", defId:"gone", x:1, y:1, w:1, h:1 } ];
  state.engineModel = m;
  PlanSync.sync({ render:false });
  const els = PlanSync.elements();
  T_assert(!("elements" in state.engineModel), "legacy array not removed");
  T_assert(els.length === 2, "expected 2 migrated (unknown def dropped), got " + els.length);
  const e2 = els.find(x => x.id === "lib_2");
  T_assert(e2 && _fx_near(e2.x, 20, 1e-6) && _fx_near(e2.y, 10, 1e-6) && e2.rot === 90, "position kept: " + JSON.stringify(e2));
  PlanSync.sync({ render:false });
  T_assert(PlanSync.elements().length === 2, "migrated twice");
  return "2 tools";
});

/* ---------------- usage log (time-lapse) ---------------- */
const _fx_hm = t => new Date(t).toISOString().slice(11, 16);

T_test("Usage log: date/time formats", () => {
  const ref = Date.UTC(2026, 8, 14, 19, 30);
  const ok = ["2026-09-14 19:30", "2026-09-14T19:30", "2026-09-14T19:30:00", "2026-09-14T19:30:00Z", "2026-09-14 19:30-04:00",
              "9/14/2026 7:30 PM", "09/14/26 19:30", "2026-09-14 7:30 pm"];
  for(const s of ok) T_assert(trafficParseTime(s) === ref, `“${s}” → ${trafficParseTime(s)}`);
  T_assert(trafficParseTime("7:30 PM", "2026-09-14") === ref, "bare time + date");
  T_assert(trafficParseTime("12:05 AM", "2026-09-14") === Date.UTC(2026, 8, 14, 0, 5), "12 AM is midnight");
  T_assert(trafficParseTime("12:05 PM", "2026-09-14") === Date.UTC(2026, 8, 14, 12, 5), "12 PM is noon");
  for(const s of ["2026-02-30 10:00", "2026-09-14 25:00", "7:30 PM", "13:00 PM", "yesterday", ""]) T_assert(trafficParseTime(s) === null, `“${s}” should be rejected`);
  return `${ok.length + 3} formats`;
});

T_test("Usage log: CSV columns, quoting, aliases, bad rows reported by line", () => {
  const csv = [
    'Member;Machine;Check In;Check Out;Notes',
    'Bob;Miter Saw;2026-09-14 07:00;2026-09-14 08:00;"first; cut"',
    '"Smith, Jo";"Table Saw";2026-09-14 08:00;2026-09-14 07:00;',   // out before in
    'Ann;;2026-09-14 09:00;2026-09-14 10:00;',                          // no tool
    'Cy;Bandsaw;2026-09-14 09:00;;',                                    // still signed in
    'Di;Bandsaw;tomorrow;2026-09-14 10:00;',                            // bad time
  ].join("\n");
  const r = trafficParseText(csv, "week.csv");
  T_assert(r.name === "week" && r.rows.length === 2, JSON.stringify(r.rows));
  T_assert(r.rows[0].person === "Bob" && r.rows[0].signIn === "2026-09-14T07:00" && r.rows[1].signOut === "", "rows");
  const lines = r.errors.map(e => e.line).join(",");
  T_assert(lines === "3,4,6", "error lines " + lines + " " + JSON.stringify(r.errors));
  const d = trafficParseText("date,person,tool,sign_in,sign_out\n2026-09-14,Bob,Miter Saw,7:00 AM,8:00 AM", "x.csv");
  T_assert(d.rows.length === 1 && d.rows[0].signOut === "2026-09-14T08:00", "date column");
  const miss = trafficParseText("person,tool,start\nBob,Saw,2026-09-14 07:00", "m.csv");
  T_assert(!miss.rows.length && /sign_out/.test(miss.errors[0].reason), "missing column named");
  return "ok";
});

T_test("Usage log: JSON format", () => {
  const r = trafficParseText(JSON.stringify({ kind:"space-usage-log", version:1, name:"Week 3", sessions:[
    { person:"Bob", tool:"Miter Saw", signIn:"2026-09-14T07:00", signOut:"2026-09-14T08:00" },
    { person:"Jimmy", tool:"Wood CNC", in:"2026-09-14T07:30", out:"2026-09-14T12:00" } ] }), "w.json");
  T_assert(r.name === "Week 3" && r.rows.length === 2 && !r.errors.length, JSON.stringify(r));
  return "2 sessions";
});

T_test("Usage log: tool matching, off-plan and open sessions", () => {
  const defs = [ { id:"miter-saw", label:"Miter Saw (sliding compound)", short:"Miter Saw" },
                 { id:"cnc", label:"Wood CNC Router", short:"Wood CNC" },
                 { id:"lathe", label:"Lathe", short:"Lathe" },
                 { id:"wall1", label:"Wall", elementClass:"structural" } ];
  const rows = [
    { person:"A", tool:"miter-saw",  signIn:"2026-09-14T07:00", signOut:"2026-09-14T08:00" },   // id
    { person:"B", tool:"  wood   cnc ", signIn:"2026-09-14T07:30", signOut:"2026-09-14T12:00" }, // short, spacing/case
    { person:"C", tool:"WOOD CNC ROUTER", signIn:"2026-09-14T13:00", signOut:"" },               // label, open
    { person:"D", tool:"Planer", signIn:"2026-09-14T09:00", signOut:"2026-09-14T10:00" },        // unknown
    { person:"E", tool:"Lathe",  signIn:"2026-09-14T09:00", signOut:"2026-09-14T10:00" },        // excluded from plan
    { person:"F", tool:"Wall",   signIn:"2026-09-14T09:00", signOut:"2026-09-14T10:00" },        // structure never matches
  ];
  const b = trafficBuild(rows, defs, new Set(["miter-saw", "cnc", "wall1"]));
  T_assert(b.sessions.length === 3, "matched " + b.sessions.length);
  T_assert(b.unmatched.Planer === 1 && b.unmatched.Wall === 1 && b.offPlan.Lathe === 1, JSON.stringify([b.unmatched, b.offPlan]));
  const open = b.sessions.find(s => s.person === "C");
  T_assert(open.open && _fx_hm(open.t1) === "14:00", "open session runs ≥ 1 h past its start when it is the last: " + _fx_hm(open.t1));
  return "3 matched";
});

T_test("Usage log: time steps and partial overlap", () => {
  const S = (p, a, b) => ({ person:p, toolId:"t", toolLabel:"T", t0:Date.UTC(2026, 8, 14, ...a), t1:Date.UTC(2026, 8, 14, ...b), open:false });
  const built = { sessions:[ S("Bob", [7, 0], [8, 0]), S("Jimmy", [7, 30], [12, 0]), S("Cy", [7, 5], [7, 10]) ] };
  built.start = Math.min(...built.sessions.map(s => s.t0)); built.end = Math.max(...built.sessions.map(s => s.t1));
  const f = trafficFrames(built, 15);
  T_assert(f.frames.length === 20 && _fx_hm(f.frames[0].t0) === "07:00", `${f.frames.length} frames from ${_fx_hm(f.frames[0].t0)}`);
  const at = hm => f.frames.find(x => _fx_hm(x.t0) === hm);
  T_assert(at("07:00").people === 2 && at("07:15").people === 1 && at("07:30").people === 2 && at("08:00").people === 1, "people per step");
  const cy = at("07:00").active.find(a => built.sessions[a.i].person === "Cy");
  T_assert(Math.abs(cy.frac - 1/3) < 1e-9, "5 of 15 min = 1/3 person, got " + cy.frac);
  const st = trafficStats(built, f);
  T_assert(st.peak === 2 && Math.abs(st.personHours - (1 + 4.5 + 5/60)) < 1e-9, JSON.stringify(st));
  const long = { sessions:[ S("A", [0, 0], [0, 30]) ] }; long.sessions[0].t1 += 60 * 86400000;   // 60 days
  long.start = long.sessions[0].t0; long.end = long.sessions[0].t1;
  const lf = trafficFrames(long, 5);
  T_assert(lf.frames.length <= TRAFFIC_MAX_FRAMES && lf.stepMin > 5, `long log: ${lf.frames.length} frames at ${lf.stepMin} min`);
  return `peak ${st.peak}`;
});

T_test("Usage log: the demo log plays on the demo project", () => {
  const r = trafficParseText(__fixtures.demoCsv, "signins-demo.csv");
  T_assert(r.rows.length === 29 && r.errors.length === 0, `${r.rows.length} rows, ${r.errors.length} errors`);
  const P = __fixtures.demoProject;
  T_assert(P.trafficDatasets && P.trafficDatasets.length === 3 && P.trafficDatasets[0].rows.length === 29, "project carries the three datasets");
  const b = trafficBuild(r.rows, P.elementDefs, new Set(P.elementDefs.map(d => d.id)));
  T_assert(Object.keys(b.unmatched).length === 0 && b.sessions.length === 29, "all tools matched: " + JSON.stringify(b.unmatched));
  T_assert(b.sessions.filter(s => s.open).length === 1, "Diego's open session");
  const f = trafficFrames(b, 15), fr = f.frames.find(x => _fx_hm(x.t0) === "07:45");
  const who = fr.active.map(a => b.sessions[a.i].person + "@" + b.sessions[a.i].toolLabel).sort().join(", ");
  T_assert(who === "Bob@Miter Saw, Jimmy@Wood CNC", who);
  return `${f.frames.length} steps`;
});

/* ---------------- traffic datasets ---------------- */
function _fx_demoProject(){
  _fx_reset(60, 31);
  const P = __fixtures.demoProject;
  for(const d of P.elementDefs){
    const def = JSON.parse(JSON.stringify(d));
    (def.elementClass === "amenity" ? state.amenityElements : def.elementClass === "structural" ? state.structuralElements : state.customElements).push(def);
    const z = P.zones[def.id] || { x:1, y:1, w:2, h:2 };
    state.zones[def.id] = { x:z.x, y:z.y, w:z.w, h:z.h, rotation:0, included:true, activeUse:false, locked:false };
  }
  state.trafficDatasets = []; state.trafficActiveId = null;
  return P;
}

T_test("Traffic level: busiest moment vs. workstations", () => {
  const L = (p, s) => trafficLevelFor(p, s).level;
  T_assert(L(2, 12) === "light" && L(4, 12) === "normal" && L(8, 12) === "normal" && L(9, 12) === "heavy" && L(3, 0) === "heavy", "thresholds 30 % / 70 %");
  return "ok";
});

T_test("Traffic datasets: add / replace by name / active / rename / delete / CSV round trip", () => {
  _fx_reset(60, 40);
  state.trafficDatasets = []; state.trafficActiveId = null;
  const r1 = trafficImportText("person,tool,sign_in,sign_out\nBob,Saw,2026-09-14 07:00,2026-09-14 08:00\n\"Smith, Jo\",Saw,2026-09-14 08:00,", "mon.csv");
  const r2 = trafficImportText("person,tool,sign_in,sign_out\nAnn,Saw,2026-09-15 09:00,2026-09-15 10:00", "tue.csv");
  T_assert(trafficDatasets().length === 2 && state.trafficActiveId === r1.datasetId, "first import becomes active");
  const r3 = trafficImportText("person,tool,sign_in,sign_out\nCy,Saw,2026-09-14 07:00,2026-09-14 09:00", "mon.csv");
  T_assert(trafficDatasets().length === 2 && r3.replaced && r3.datasetId === r1.datasetId, "same name replaces");
  trafficSetActive(r2.datasetId); T_assert(trafficActiveName() === "tue", "switch");
  trafficRename(r2.datasetId, "  Tuesday  "); T_assert(trafficActiveName() === "Tuesday", "rename trims");
  trafficSetActive("nope"); T_assert(state.trafficActiveId === null, "unknown id → none");
  const ds = trafficDatasets()[0];
  const back = trafficParseText(trafficDatasetCsv({ rows:[...ds.rows, { person:"Smith, Jo", tool:"Saw", signIn:"2026-09-14T08:00", signOut:"" }] }), "x.csv");
  T_assert(back.rows.length === 2 && back.rows[1].person === "Smith, Jo" && back.rows[1].signOut === "", "CSV export re-imports (quotes, open session)");
  trafficSetActive(r1.datasetId); trafficDelete(r1.datasetId);
  T_assert(trafficDatasets().length === 1 && state.trafficActiveId === r2.datasetId, "deleting the active one falls back to the next");
  state.trafficProfile = { name:"Old log", rows:[{ person:"Z", tool:"Saw", signIn:"2026-09-14T07:00", signOut:"2026-09-14T08:00" }] };
  trafficMigrate();
  T_assert(!state.trafficProfile && trafficDatasets().some(d => d.name === "Old log"), "an older single log becomes a dataset");
  return "ok";
});

T_test("Expected traffic: the chosen dataset sets the score's congestion level", () => {
  const P = _fx_demoProject();
  for(const d of P.trafficDatasets) trafficAddDataset(d.name, d.rows, [], "test");
  T_assert(trafficScoreMode() !== undefined, "defined");
  const byName = n => trafficDatasets().find(d => d.name.startsWith(n)).id;
  const level = n => { trafficSetActive(byName(n)); return [trafficActiveLevel(), trafficScoreMode()]; };
  const wk = level("Weekday"), sat = level("Saturday"), bn = level("Build night");
  T_assert(wk.join() === "normal,normal" && sat.join() === "light,summer" && bn.join() === "heavy,peak", JSON.stringify({ wk, sat, bn }));
  trafficSetActive(null);
  T_assert(trafficActiveLevel() === null && trafficScoreMode() === "normal", "no dataset → normal");
  // the score moves with it
  trafficSetActive(byName("Saturday")); evaluate(); const sLight = state.metrics.congestion;
  trafficSetActive(byName("Build night")); evaluate(); const sHeavy = state.metrics.congestion;
  T_assert(sLight > sHeavy, `congestion metric light ${sLight} > heavy ${sHeavy}`);
  return `light ${sLight.toFixed(2)} → heavy ${sHeavy.toFixed(2)}`;
});

/* ---------------- asset library ---------------- */
T_test("Asset library: the starter library is valid and maps onto element fields", () => {
  const v = AssetLibrary.validate(__fixtures.starterLib);
  T_assert(!v.errs.length && !v.skipped.length && v.assets.length >= 40, `${v.assets.length} assets; ${v.errs} ${v.skipped}`);
  const cats = new Set(__fixtures.starterLib.categories.map(c => c.id));
  T_assert(v.assets.every(a => cats.has(a.category)), "every asset has a known category");
  const saw = AssetLibrary.assetToDef(v.assets.find(a => a.id === "miter-saw"));
  T_assert(saw.elementClass === "tool" && saw.wReal === 4 && saw.hReal === 2.5 && saw.realUnit === "ft" && saw.dba_active === 98 &&
           saw.variableAttrs.noiseDb === 98 && saw.variableAttrs.flammability === 2 && saw.variableAttrs.ppe.includes("hearing") &&
           saw.schedule_prob === 0.3 && saw.risk === 4, JSON.stringify(saw));
  const ext = AssetLibrary.assetToDef(v.assets.find(a => a.id === "extinguisher-abc"));
  T_assert(ext.elementClass === "amenity" && ext.subtype === "fire_extinguisher" && ext.coverage === 75 && ext.extClasses.join() === "A,B,C" && !ext.variableAttrs, JSON.stringify(ext));
  const back = AssetLibrary.defToAsset(saw);
  T_assert(back.noiseDba === 98 && back.widthFt === 4 && back.ppe.join() === saw.variableAttrs.ppe.join() && back.usageShare === 0.3, "round trip");
  return `${v.assets.length} assets`;
});

T_test("Asset library: bad assets are skipped, good ones kept; copies get unique ids", () => {
  const v = AssetLibrary.validate({ kind:"space-asset-library", assets:[
    { id:"ok", label:"OK", elementClass:"tool", widthFt:2, depthFt:2 },
    { id:"ok", label:"Dup", elementClass:"tool", widthFt:2, depthFt:2 },
    { id:"bad id!", label:"X", elementClass:"tool", widthFt:2, depthFt:2 },
    { id:"nosize", label:"No size", elementClass:"amenity" },
    { id:"cls", label:"Class", elementClass:"vehicle", widthFt:1, depthFt:1 } ] });
  T_assert(v.assets.length === 1 && v.skipped.length === 4, JSON.stringify(v.skipped));
  T_assert(AssetLibrary.validate({ assets:[] }).errs.length === 1, "kind is required");
  _fx_reset(60, 40);
  const a = { id:"miter-saw", label:"Miter Saw", short:"Miter Saw", elementClass:"tool", widthFt:4, depthFt:2.5 };
  const d1 = AssetLibrary.addToProject(a), d2 = AssetLibrary.addToProject(a);
  T_assert(d1.id === "miter-saw" && d2.id === "miter-saw_2" && d2.short === "Miter Saw 2", `${d1.id}, ${d2.id}, ${d2.short}`);
  const r = AssetLibrary.importLibrary({ kind:"space-asset-library", name:"Mine", assets:[a] }, "mine.json");
  const r2 = AssetLibrary.importLibrary({ kind:"space-asset-library", name:"Mine", assets:[a, { ...a, id:"b" }] }, "mine.json");
  T_assert(r.ok && r2.ok && state.assetLibraries.length === 1 && state.assetLibraries[0].assets.length === 2, "re-import replaces by name");
  return "ok";
});

/* ---------------- editor: structure from outside the engine is movable ---------------- */
T_test("Plan editor sees older walls / floors and can move them; lock flag", () => {
  _fx_reset(60, 40);
  state.structuralElements.push({ id:"legacy_wall", label:"Wall 10", elementClass:"structural", subtype:"wall", blocksMovement:true, custom:true, fixed:true });
  state.zones.legacy_wall = { x:10, y:10, w:20, h:2, rotation:0, included:true, locked:true };
  state.structuralElements.push({ id:"legacy_floor", label:"Room 1", elementClass:"structural", subtype:"floor", custom:true });
  state.zones.legacy_floor = { x:0, y:0, w:100, h:100, rotation:0, included:true };
  _fx_tool("tA", 50, 50, 80);
  const els = PlanSync.elements();
  T_assert(els.map(e => e.id).join() === "legacy_floor,legacy_wall,tA", "draw order floor → structure → tools: " + els.map(e => e.id));
  const w = els.find(e => e.id === "legacy_wall");
  T_assert(w.structural && w.locked && !w.floor, "flags");
  PlanSync.setLocked("legacy_wall", false);
  PlanSync.writeElement({ ...w, x:w.x + 6 });
  T_assert(!state.zones.legacy_wall.locked && Math.abs(state.zones.legacy_wall.x - 20) < 1e-9, "moved 6 ft = 10% of 60 ft: " + state.zones.legacy_wall.x);
  PlanSync.removeElement("legacy_wall");
  T_assert(!state.structuralElements.some(d => d.id === "legacy_wall") && !state.zones.legacy_wall, "custom structure can be deleted");
  return "ok";
});

/* ---------------- shared safety rules (safety_rules.js) ---------------- */
T_test("Safety rules: families, fire classes, extinguisher ratings, NFPA 10 distances, explicit flags", () => {
  const SR = SafetyRules;
  const tool = (x) => Object.assign({ id:"t", label:"Thing", elementClass:"tool" }, x);
  // families: safety vs amenity vs building, by subtype; building services flagged
  T_assert(SR.family({ elementClass:"amenity", subtype:"eyewash" }) === "safety", "eyewash is safety");
  T_assert(SR.family({ elementClass:"amenity", subtype:"kiosk" }) === "amenity" && SR.family({ elementClass:"amenity", subtype:"display" }) === "amenity", "kiosk / TV are amenities");
  T_assert(SR.family({ elementClass:"amenity", subtype:"flammables_cabinet" }) === "safety", "flammables cabinet is safety");
  T_assert(SR.family({ elementClass:"amenity", subtype:"floor_drain" }) === "building" && SR.family(tool({ building:true })) === "building", "drain and compressor are building services");
  T_assert(SR.family(tool()) === "machine" && SR.family({ elementClass:"furniture", subtype:"table" }) === "furniture", "machine / furniture");
  // fire classes: explicit wins; otherwise estimated (A from the fire rating, C when powered)
  T_assert(SR.fireClassesOf(tool({ fireClasses:["D","A"] })).join() === "A,D", "explicit, in A–K order");
  T_assert(SR.fireClassesOf(tool({ variableAttrs:{ flammability:2 } })).join() === "A,C", "estimated A, C");
  T_assert(SR.fireClassesOf(tool({ label:"Arbor press", specs:{ power:"None (manual)" } })).join() === "", "a manual tool can't start a fire");
  T_assert(SR.fireClassesOf({ elementClass:"furniture", subtype:"shelf", variableAttrs:{ flammability:3 } }).join() === "A,B", "flammable liquids on a shelf: A and B");
  // extinguisher ratings: explicit, else from the name; sand is Class D
  const ex = (label, x) => Object.assign({ elementClass:"amenity", subtype:"fire_extinguisher", label }, x);
  T_assert(SR.extClassesOf(ex("Fire Extinguisher")).join() === "A,B,C", "unnamed = ABC");
  T_assert(SR.extClassesOf(ex("CO2 extinguisher")).join() === "B,C" && SR.extClassesOf(ex("Class D extinguisher")).join() === "D", "CO2 / Class D by name");
  T_assert(SR.extClassesOf(ex("Whatever", { extClasses:["A","K"] })).join() === "A,K", "explicit rating");
  T_assert(SR.extClassesOf({ elementClass:"amenity", subtype:"sand", label:"Sand" }).join() === "D", "sand bucket = D");
  // NFPA 10 travel: A 75, B 50, D 75, K 30; C follows the item's A or B pattern
  T_assert(SR.travelFt("A") === 75 && SR.travelFt("B") === 50 && SR.travelFt("D") === 75 && SR.travelFt("K") === 30, "class distances");
  T_assert(SR.travelFt("C", ["A","C"]) === 75 && SR.travelFt("C", ["B","C"]) === 50 && SR.travelFt("C", ["C"]) === 75, "Class C on the A / B pattern");
  T_assert(SR.extReachFt(ex("CO2 extinguisher")) === 50 && SR.extReachFt(ex("ABC")) === 75, "extinguisher reach for the heatmap");
  const adv = SR.extinguisherAdvice(["A","C"]);
  T_assert(adv.all.includes("ABC dry chemical") && adv.all.includes("Water mist") && !adv.all.includes("Water"), "advice for A, C: " + adv.all.join());
  T_assert(SR.extinguisherAdvice(["A","D"]).all.length === 0 && SR.extinguisherAdvice(["A","D"]).byClass.D.length === 1, "no one type puts out A and D");
  // hazards: the flag wins over the name; old items fall back to the name
  T_assert(SR.isHotWork(tool({ label:"MIG welder" })) && !SR.isHotWork(tool({ label:"MIG welder", hotWork:false })) && SR.isHotWork(tool({ label:"Box", hotWork:true })), "hot work flag");
  T_assert(SR.isArcFlash(tool({ label:"Plasma cutter" })) && !SR.isArcFlash(tool({ label:"Bench grinder" })) && SR.isArcFlash(tool({ label:"X", arcFlash:true })), "arc flash flag");
  // ventilation: hood / extractor subtypes (not a sink); off per copy
  T_assert(SR.isCapture({ elementClass:"amenity", subtype:"fume_extractor", label:"Arm" }) && !SR.isCapture({ elementClass:"amenity", subtype:"sink", label:"Sink" }), "capture devices");
  T_assert(SR.isRunning({}, {}) && !SR.isRunning({}, { ventOff:true }), "running unless switched off");
  // flammable liquids → a flammables cabinet is expected
  T_assert(SR.usesFlammableLiquids(tool({ fireClasses:["A","B","C"] })) && !SR.usesFlammableLiquids({ elementClass:"amenity", subtype:"flammables_cabinet" }), "Class B users");
  // the old "holds items" flag becomes a table
  const old = tool({ surface:true, benchtop:true });
  T_assert(migrateItemDef(old) && old.elementClass === "furniture" && old.subtype === "table" && !old.surface && !old.benchtop && isSurfaceDef(old), "surface → table");
  T_assert(!isSurfaceDef(tool({ surface:true })) || false, "a machine no longer holds items by flag");
  return "ok";
});

/* ---------------- rules ---------------- */
T_test("Rules engine: preset rules on a fixture", () => {
  const defs = {
    saw: { id:"saw", label:"Saw", elementClass:"tool", dba_active:95, variableAttrs:{ flammability:3 }, ppe:["Safety glasses"], fireClasses:["A","C","D"] },
    extD:{ id:"extD", label:"Class D extinguisher", elementClass:"amenity", subtype:"fire_extinguisher", extClasses:["D"] },
    ext: { id:"ext", label:"Fire Extinguisher", elementClass:"amenity", subtype:"fire_extinguisher" },
    sol: { id:"sol", label:"Solder", elementClass:"tool", variableAttrs:{ smellFumes:3, chemical:2 } },
    hood:{ id:"hood", label:"Fume Hood", elementClass:"amenity", subtype:"fume_hood" },
  };
  const W = (id,a,b) => ({ id, a, b, thick:0.5 });
  const model = { nodes:{ a:{x:0,y:0}, b:{x:60,y:0}, c:{x:60,y:30}, d:{x:0,y:30} },
    walls:[W("1","a","b"), W("2","b","c"), W("3","c","d"), W("4","d","a")],
    openings:[{ id:"o", wall:"1", t:0.5, w:3, kind:"door", exit:true }], rooms:[],
    elements:[ { id:"e1", defId:"saw", x:5, y:5, w:5, h:3 }, { id:"e2", defId:"ext", x:55, y:26, w:1, h:1 },
               { id:"e3", defId:"sol", x:30, y:15, w:3, h:2 }, { id:"e4", defId:"hood", x:32, y:15, w:2, h:2 },
               { id:"e5", defId:"saw", x:7, y:6, w:5, h:3 } ] };
  window.Engine = { getModel:() => model, defOf:id => defs[id] };
  state.engineRules = null;
  const r = Object.fromEntries(EngineRules.evaluate().map(x => [x.id, x.status]));
  const want = { fire:"fail", eyewash:"fail", fume:"pass", egress:"pass", clearance:"warn", noise:"info", ppe:"info" };
  for(const k in want) T_assert(r[k] === want[k], `${k}: ${r[k]} (want ${want[k]})`);
  // the saw can start a Class D (metal) fire and the only extinguisher is ABC: a Class D unit fixes it
  const f0 = EngineRules.evaluate().find(x => x.id === "fire");
  T_assert(f0.findings.length === 2 && f0.findings.every(f => /Class D/.test(f.msg)), "only the missing Class D is reported: " + JSON.stringify(f0.findings));
  model.elements.push({ id:"e6", defId:"extD", x:10, y:10, w:1, h:1 });
  T_assert(EngineRules.evaluate().find(x => x.id === "fire").status === "pass", "a Class D extinguisher covers it");
  // the hood stops capturing when it is switched off (per copy)
  const z0 = state.zones; state.zones = { hood:{ ventOff:true } };
  T_assert(EngineRules.evaluate().find(x => x.id === "fume").status === "fail", "a hood that is off captures nothing");
  state.zones = z0;
  delete window.Engine;
  return "7 rules";
});

/* ---------------- walking distance / clearance (Code checks) ---------------- */
T_test("simWalkDistance: 8-direction shortest walk, no corner cutting, walls force detours", () => {
  const open = new Uint8Array(100).fill(1);
  const d = simWalkDistance(open, 10, 10, 1, [0]);
  T_assert(Math.abs(d[99] - 9 * Math.SQRT2) < 1e-4, `diagonal ${d[99]}`);           // a 4-neighbour BFS gives 18
  const wall = new Uint8Array(100).fill(1); for(let r = 0; r < 9; r++) wall[r * 10 + 5] = 0;
  const d2 = simWalkDistance(wall, 10, 10, 1, [0]);
  T_assert(d2[9] > 20 && Number.isFinite(d2[9]), `detour around the wall ${d2[9]}`);
  const shut = new Uint8Array(100).fill(1); for(let r = 0; r < 10; r++) shut[r * 10 + 5] = 0;
  T_assert(!Number.isFinite(simWalkDistance(shut, 10, 10, 1, [0])[9]), "a closed wall leaves the far side unreachable");
  const pinch = new Uint8Array(9).fill(1); pinch[1] = 0; pinch[3] = 0;             // diagonal squeeze between two blocks
  T_assert(!Number.isFinite(simWalkDistance(pinch, 3, 3, 1, [0])[4]), "no squeezing diagonally between two blocked cells");
  return `diag ${d[99].toFixed(3)}, detour ${d2[9].toFixed(2)}`;
});
T_test("simDistanceTransform: exact Euclidean clearance", () => {
  const ob = new Uint8Array(100); ob[55] = 1;
  const e = simDistanceTransform(ob, 10, 10);
  T_assert(e[55] === 0 && e[57] === 2 && Math.abs(e[77] - Math.SQRT2 * 2) < 1e-5 && Math.abs(e[0] - Math.hypot(5, 5)) < 1e-5, `${e[57]} ${e[77]} ${e[0]}`);
  return "ok";
});

/* ---------------- architecture document ---------------- */
T_test("docs/ARCHITECTURE.md: the module map lists every js file, and index.html loads only files that exist", () => {
  const doc = __fixtures.archDoc, files = __fixtures.jsFiles;
  const missing = files.filter(f => !doc.includes("`" + f + "`"));
  T_assert(!missing.length, "not in docs/ARCHITECTURE.md (add a Module map row and its diagrams): " + missing.join(", "));
  const loaded = [...__fixtures.indexHtml.matchAll(/src="js\/([^"?]+)/g)].map(m => m[1]);
  const gone = loaded.filter(f => !files.includes(f));
  T_assert(!gone.length, "index.html loads missing files: " + gone.join(", "));
  return files.length + " files";
});

/* ---------------- chairs and levels (state.js › chairSimState, simOnSurfacePair) ---------------- */
T_test("chairs: tucked when idle, a 1–2 ft seat zone in use or worst case, loose blocks; a cabinet under stops tucking", () => {
  _fx_reset(40, 30); state.workZoneMode = "active";
  const pct = (x, y, w, h) => ({ x:(x - w / 2) / 40 * 100, y:(y - h / 2) / 30 * 100, w:w / 40 * 100, h:h / 30 * 100, rotation:0, included:true, activeUse:false });
  const F = (id, subtype, extra) => Object.assign({ id, label:id, elementClass:"furniture", subtype, custom:true }, extra || {});
  state.customElements.push(F("tb", "table"), F("ch", "chair"), F("lo", "chair"), F("big", "chair"));
  state.zones.tb = pct(20, 15, 6, 2.5); state.zones.ch = pct(20, 17.2, 1.5, 1.5); state.zones.lo = pct(5, 5, 1.5, 1.5); state.zones.big = pct(18, 12.2, 2, 3);
  const def = id => allZoneDefs().find(d => d.id === id), st = id => chairSimState(def(id), state.zones[id], 40, 30);
  const a = st("ch");
  T_assert(a.kind === "tucked" && a.pairing.side === "front" && a.pairing.surface.id === "tb", "idle: " + a.kind);
  T_assert(!simBlockerFootprint(def("ch"), state.zones.ch, 40, 30, false, 0).test(20, 17.2), "a tucked chair blocks");
  state.zones.tb.activeUse = true;
  const b = st("ch");
  T_assert(b.kind === "seat" && Math.abs(b.seat.hh * 2 - 1.5) < 1e-6 && Math.abs(b.seat.hw * 2 - 1.5) < 1e-6 && Math.abs(b.seat.cy - 17) < 1e-6, "seat " + JSON.stringify(b.seat));
  T_assert(simBlockerFootprint(def("ch"), state.zones.ch, 40, 30, false, 0).test(20, 17), "the seat zone doesn't block");
  const big = st("big");
  T_assert(big.kind === "seat" && big.pairing.side === "back" && Math.abs(big.seat.hh * 2 - 2) < 1e-6, "a 3-ft chair gets a 2-ft seat: " + JSON.stringify(big.seat));
  state.zones.tb.activeUse = false; state.workZoneMode = "worst";
  T_assert(st("ch").kind === "seat", "worst case");
  state.workZoneMode = "active";
  T_assert(st("lo").kind === "loose" && simBlockerFootprint(def("lo"), state.zones.lo, 40, 30, false, 0).test(5, 5), "loose stool");
  def("ch").chair = { pair:"none" }; T_assert(st("ch").kind === "loose", "pair: none"); delete def("ch").chair;
  state.customElements.push(F("cab", "cabinet", { level:"under" })); state.zones.cab = pct(20, 15.6, 2, 1);
  const c = st("ch");
  T_assert(c.kind === "seat" && c.pairing.under && c.pairing.under.id === "cab" && !c.pairing.tucks, "cabinet under: " + c.kind);
  T_assert(st("big").kind === "tucked", "the cabinet is on the front side only");
  state.workZoneMode = undefined;
  return "seat " + b.seat.hw * 2 + " × " + b.seat.hh * 2 + " ft";
});
T_test("levels: a shelf above and a cabinet under don't overlap the table or take floor; same-level items still overlap", () => {
  _fx_reset(40, 30);
  const tb = { id:"tb", elementClass:"furniture", subtype:"table" }, sh = { id:"sh", elementClass:"furniture", subtype:"shelf", level:"above" };
  const cab = { id:"cab", elementClass:"furniture", subtype:"cabinet", level:"under" }, m1 = { id:"m1", elementClass:"tool" }, m2 = { id:"m2", elementClass:"tool" };
  T_assert(itemLevel(sh) === "above" && itemLevel(cab) === "under" && itemLevel(tb) === "floor", "levels");
  T_assert(simOnSurfacePair(sh, tb) && simOnSurfacePair(sh, m1) && simOnSurfacePair(cab, tb), "allowed pairs");
  T_assert(!simOnSurfacePair(m1, m2) && !simOnSurfacePair(cab, m1) && !simOnSurfacePair(sh, Object.assign({}, sh, { id:"sh2" })), "same level overlaps");
  state.customElements.push(sh); state.zones.sh = { x:10, y:10, w:10, h:10, rotation:0, included:true };
  const fp = simBlockerFootprint(sh, state.zones.sh, 40, 30, false, 0);
  T_assert(!fp.test(6, 4.5) && fp.aabb.x2 < fp.aabb.x1, "a shelf above takes no floor");
});

/* ---------------- occupant load (state.js › totalOccupantLoad; sim_egress.js › _egressOccupantLoad) ---------------- */
T_test("egress occupant load = the code checks' load: each drawn room by its use", () => {
  _fx_reset(40, 30);
  // two engine rooms: 20 × 30 classroom (20 net ft²/person) and 20 × 30 shop (50)
  state.engineModel = { nodes:{ a:{x:0,y:0}, b:{x:20,y:0}, c:{x:40,y:0}, d:{x:40,y:30}, e:{x:20,y:30}, f:{x:0,y:30} }, walls:[], openings:[],
    rooms:[{ id:"r1", name:"Class", nodes:["a","b","e","f"], occUse:"class" }, { id:"r2", name:"Shop", nodes:["b","c","d","e"] }] };
  const rooms = occupancyRooms();
  T_assert(rooms.length === 2, "rooms " + rooms.length);
  const expect = Math.ceil(600 / 20) + Math.ceil(600 / 50);
  T_assert(totalOccupantLoad(1200) === expect, "total " + totalOccupantLoad(1200));
  T_assert(_egressOccupantLoad(40, 30) === expect, "egress " + _egressOccupantLoad(40, 30) + " vs " + expect);
  state.engineModel = null;
  T_assert(_egressOccupantLoad(40, 30) === Math.ceil(1200 / 50), "no rooms: floor at the project's use");
  return "load " + expect;
});

/* ---------------- workstation kits (asset_library.js kits; build_asset_index.mjs › checkKit) ---------------- */
T_test("workstation kits: the format's rules, and members resolve to the library's current item", () => {
  const cats = new Set(["workstations", "furniture"]);
  const m = { slot:"a", anchor:true, ref:{ id:"workbench" }, dx:0, dy:0, drot:0, w:6, h:2.5 };
  const ok = { kind:"space-kit", version:1, id:"bench-kit", category:"workstations", label:"Bench", rev:1, members:[m, { slot:"s1", ref:{ id:"task-chair" }, dx:0, dy:2, drot:0, w:2, h:2, chair:{ pairSlot:"a" } }] };
  const P = __fixtures.checkKit;
  T_assert(P(ok, "workstations/bench-kit.json", cats).length === 0, "valid kit: " + P(ok, "workstations/bench-kit.json", cats).join("; "));
  T_assert(P({ ...ok, members:[{ ...m, asset:{ label:"x" }, ref:undefined }] }, "workstations/bench-kit.json", cats).some(x => /standard items/.test(x)), "inline member refused in a standard kit");
  T_assert(P(ok, "furniture/bench-kit.json", cats).some(x => /workstations folder/.test(x)), "wrong folder");
  T_assert(P({ ...ok, members:[m, { ...m, slot:"b" }] }, "workstations/bench-kit.json", cats).some(x => /anchor/.test(x)), "two anchors");
  // a member referenced by id gets the library's current version; an inline member its own copy
  const wb = __fixtures.starterLib.assets.find(a => a.id === "workbench");
  T_assert(!!wb, "workbench in the standard library");
  const inline = AssetLibrary.kitMemberAsset({ slot:"x", asset:{ id:"my-jig", label:"My jig", widthFt:1, depthFt:1, elementClass:"tool" } }, { _libraryName:"My library" });
  T_assert(inline && inline.label === "My jig", "inline member");
  T_assert(AssetLibrary.kitMemberAsset({ slot:"x", ref:{ id:"no-such-item" } }, {}) === null, "missing member → null");
  return "rules ok";
});
