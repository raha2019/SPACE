"use strict";
/* ==================================================================
   WORK ZONES — where people stand and what must stay clear, checked
   against everything else on the floor plan shown.

   Each element's zones come from the Element Builder (or the library),
   in % of its footprint box, and turn with it:
     • operator zones   — where the operator stands / works
     • maintenance zones — must stay clear so the machine can be serviced
     • kickback paths   — where a part could be thrown (a cone, 30 ft,
                          stopped by walls); material zones work like them
     • usable zones of tables / shelves / cabinets (furniture operator zones)

   Which operator zones count (state.workZoneMode):
     "active" (default) — machines marked Active use in the Elements list
     "worst"            — every machine at once
   Maintenance and furniture zones always count.

   Checks (rows, scored like the code checks; FAIL fails the layout):
     1. Operators have room to stand  — an operator zone overlapped by
        another machine / table / shelf, or by a wall            → FAIL
     2. No shared operator space       — two machines' operator zones
        overlap (two people in one spot): FAIL when either machine is
        risk 3+, else CHECK; a machine and a table's usable zone → CHECK
     3. Kickback paths clear of people — operator / usable zones inside
        a kickback or material path: each is a person exposed   → CHECK
     4. Maintenance zones clear        — something (or a wall) in it → CHECK
     5. Tables and shelves accessible  — share of each usable zone that is
        free (chairs don't count against it; walls and other items do);
        a goal, CHECK below 80%; a machine standing in it        → CHECK
     6. Activity zones clear           — a machine, table or shelf inside an
        activity zone (VR area, robot cell…), always             → FAIL;
        a wall through one                                       → CHECK
        (in use, an activity zone also counts as people in checks 2 and 3:
        another operator in it is shared space, a kickback path into it
        exposes everyone inside)
     7. No through traffic             — while in use, walking routes go
        around activity zones; a machine or table that can only be reached
        from the exits through one, or only by a long detour     → CHECK
     8. Nothing through a wall        — an item drawn inside a wall  → FAIL
     9. Kiosks accessible             — def.approachZone {w, d} ft in front
        (ADA 305 clear floor space, 30 × 48 in): nothing in it, not even a
        chair, and reachable from an exit on a 36-in route (ADA 402) → FAIL
    10. Displays in view              — def.viewZone {ft, spread}: a cone in
        front of a TV / sign; tall items in it (machines, shelves, cabinets)
        are noted. Low priority: an info row, not scored
   Walkable items (def.walkable: mats, floor tape) are never in the way.
   Overlaps are measured on a 3-in grid; under 1 ft² is ignored.
   ================================================================== */
(function(){

const STEP_FT = 0.25, MIN_FT2 = 1, KB_LEN_FT = 30, TABLE_GOAL = 0.8, HIGH_RISK = 3;

const mode = () => state.workZoneMode === "worst" ? "worst" : "active";
const zl = (list, legacy) => (Array.isArray(list) && list.length ? list : (legacy ? [legacy] : [])).filter(q => q && q.type && q.type !== "none");
const isFurn = d => d && d.elementClass === "furniture";
const isChair = d => typeof isChairDef === "function" ? isChairDef(d) : (isFurn(d) && d.subtype === "chair");
const nameOf = d => d.label || d.short || d.id;
const fmtFt = v => { const i = Math.round(v * 12); return i % 12 ? `${i} in` : `${i / 12} ft`; };
// "VR Play Mat" (a walkable mat / bare area: the zone is the item) or "Robot Arm's activity zone"
const actName = it => nameOf(it.d) + (it.walk ? "" : "'s activity zone");

function pip(x, y, pts){ let inside = false;
  for(let i = 0, j = pts.length - 1; i < pts.length; j = i++){ const a = pts[i], b = pts[j];
    if(((a.y > y) !== (b.y > y)) && (x < (b.x - a.x) * (y - a.y) / ((b.y - a.y) || 1e-12) + a.x)) inside = !inside; }
  return inside; }
function bbox(pts){ let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for(const p of pts){ if(p.x < x1) x1 = p.x; if(p.y < y1) y1 = p.y; if(p.x > x2) x2 = p.x; if(p.y > y2) y2 = p.y; }
  return { x1, y1, x2, y2 }; }
function rectPoly(cx, cy, w, h, a){ const c = Math.cos(a), s = Math.sin(a), hw = w / 2, hh = h / 2;
  return [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].map(([x, y]) => ({ x:cx + x*c - y*s, y:cy + x*s + y*c })); }
function ellPoly(cx, cy, rx, ry, a, n){ const c = Math.cos(a), s = Math.sin(a), out = [];
  for(let i = 0; i < n; i++){ const t = 2 * Math.PI * i / n, x = rx * Math.cos(t), y = ry * Math.sin(t); out.push({ x:cx + x*c - y*s, y:cy + x*s + y*c }); }
  return out; }
const shape = pts => ({ pts, bb:bbox(pts) });

/* ---------- geometry of the floor plan shown (stage units: ft or m) ---------- */
function build(){
  const du = (typeof stageDimsUnits === "function") ? stageDimsUnits() : null;
  if(!du) return null;
  const W = du.w, H = du.h, uf = (state.scale && state.scale.unit === "m") ? 0.3048 : 1;   // units per foot
  const step = STEP_FT * uf;
  // walls and other blocking structure
  const walls = [];
  for(const d of allZoneDefs()){
    if(d.elementClass !== "structural") continue;
    const z = state.zones[d.id]; if(!z || z.included === false) continue;
    const blocks = typeof _adaIsBlocking === "function" ? _adaIsBlocking(d) : d.blocksMovement !== false && d.subtype !== "floor";
    if(!blocks || d.subtype === "floor" || d.subtype === "construction") continue;
    const fp = simBlockerFootprint(d, z, W, H, false, 0);
    walls.push(fp);
  }
  const wallAt = (x, y) => walls.some(w => x >= w.aabb.x1 && x <= w.aabb.x2 && y >= w.aabb.y1 && y <= w.aabb.y2 && w.test(x, y));
  const items = [];
  for(const d of allZoneDefs()){
    if(!d || d.elementClass === "structural" || ["corridor","open","exit"].includes(d.cat)) continue;
    const z = state.zones[d.id]; if(!z || z.included === false) continue;
    const cx = (z.x + z.w/2) / 100 * W, cy = (z.y + z.h/2) / 100 * H, w = z.w / 100 * W, h = z.h / 100 * H;
    const rot = (z.rotation || 0) * Math.PI / 180, cr = Math.cos(rot), sr = Math.sin(rot);
    const axis = ((d.principalAxis && d.principalAxis.angle) || 0) * Math.PI / 180;
    const at = q => { let ox = q.offsetX, oy = q.offsetY;
      if(ox === undefined && q.offset !== undefined){ ox = Math.cos(axis) * q.offset; oy = Math.sin(axis) * q.offset; }
      const lx = (ox || 0) / 100 * w, ly = (oy || 0) / 100 * h; return { x:cx + lx*cr - ly*sr, y:cy + lx*sr + ly*cr }; };
    const area = q => { const p = at(q);
      if(q.type === "radius"){ const r = (q.radius || 15) / 100; return shape(ellPoly(p.x, p.y, r * w, r * h, rot, 24)); }
      if(q.type === "shape") return shape(rectPoly(p.x, p.y, (q.w || 20) / 100 * w, (q.h || 15) / 100 * h, rot + axis));
      return null; };
    const cone = q => { const p = at(q), dir = rot + axis + (q.angle || 0) * Math.PI / 180, sp = (q.angleSpread !== undefined ? q.angleSpread : 12) * Math.PI / 180;
      const L = KB_LEN_FT * uf, pts = [p];
      for(let i = 0; i < 13; i++){ const a = dir - sp + 2 * sp * i / 12, dx = Math.cos(a), dy = Math.sin(a);
        let t = step; while(t < L && !wallAt(p.x + dx * t, p.y + dy * t)) t += step;   // stopped by a wall
        pts.push({ x:p.x + dx * t, y:p.y + dy * t }); }
      return shape(pts); };
    const it = { d, z, id:d.id, cx, cy, body:shape(rectPoly(cx, cy, w, h, rot)), furn:isFurn(d), chair:isChair(d), risk:+d.risk || 0,
                 op:[], mt:[], kb:[] };
    for(const q of zl(d.operatorFootprints, d.operatorFootprint)){ const s = area(q); if(s) it.op.push(s); }
    for(const q of zl(d.maintenanceFootprints, d.maintenanceFootprint)){ const s = area(q); if(s) it.mt.push(s); }
    for(const q of zl(d.kickbackVectors, d.kickbackVector)){ const s = q.type === "vector" ? cone(q) : area(q); if(s) it.kb.push(s); }
    for(const q of zl(d.materialVectors, d.materialVector)){ const s = q.type === "vector" ? cone(q) : area(q); if(s){ s.material = true; it.kb.push(s); } }
    it.on = it.furn || mode() === "worst" || !!z.activeUse;          // its operator / kickback zones count
    it.walk = typeof isWalkableDef === "function" ? isWalkableDef(d) : !!d.walkable;   // a mat: never in the way
    it.act = typeof simActivityShapes === "function" ? simActivityShapes(d, z, W, H).map(a => Object.assign(shape(a.pts), { fenced:a.fenced, people:a.people })) : [];
    it.actOn = it.act.length > 0 && (mode() === "worst" || !!z.activeUse);
    // the front (+y) of the item: a kiosk's approach space, a display's viewing cone
    const loc = (lx, ly) => ({ x:cx + lx*cr - ly*sr, y:cy + lx*sr + ly*cr });
    const az = d.approachZone;
    if(az && az.w > 0 && az.d > 0){ const aw = az.w * uf, ad = az.d * uf, c = loc(0, h/2 + ad/2); it.appr = shape(rectPoly(c.x, c.y, aw, ad, rot)); }
    const vz = d.viewZone;
    if(vz && vz.ft > 0){ const o = loc(0, h/2), dir = rot + Math.PI/2, sp = (vz.spread > 0 ? vz.spread : 35) * Math.PI / 180, L = vz.ft * uf, pts = [o];
      for(let i = 0; i < 13; i++){ const a = dir - sp + 2 * sp * i / 12, dx = Math.cos(a), dy = Math.sin(a);
        let t = step; while(t < L && !wallAt(o.x + dx * t, o.y + dy * t)) t += step; pts.push({ x:o.x + dx * t, y:o.y + dy * t }); }
      it.view = shape(pts); }
    it.low = isFurn(d) && ["table","cart","chair","mat"].includes(d.subtype) || !!d.benchtop || it.walk;   // doesn't block a view
    items.push(it);
  }
  // tables / shelves and what sits on them (a benchtop machine on its own table isn't in the way)
  const surfOf = {};
  for(const it of items){ const s = typeof simSurfaceUnder === "function" ? simSurfaceUnder(it.d) : null; if(s) surfOf[it.id] = s.id; }
  return { W, H, uf, step, items, walls, wallAt, surfOf };
}

/* area (units²) where shape a and the test overlap, and the sample points */
function overlap(G, a, inB, bbB){
  const x1 = Math.max(a.bb.x1, bbB.x1), y1 = Math.max(a.bb.y1, bbB.y1), x2 = Math.min(a.bb.x2, bbB.x2), y2 = Math.min(a.bb.y2, bbB.y2);
  if(x1 >= x2 || y1 >= y2) return { n:0, pts:[] };
  const s = G.step, pts = []; let n = 0;
  for(let y = Math.floor(y1 / s) * s + s/2; y < y2; y += s) for(let x = Math.floor(x1 / s) * s + s/2; x < x2; x += s){
    if(x < x1 || pip(x, y, a.pts) === false) continue;
    if(inB(x, y)){ n++; if(pts.length < 4000) pts.push(x, y); }
  }
  return { n, pts };
}
const ft2 = (G, n) => n * G.step * G.step / (G.uf * G.uf);

/* ---------- the checks ---------- */
function run(){
  const G = build();
  if(!G) return { error:"needs a scaled plan", rows:[], flags:[], draw:null };
  const { items } = G, related = (a, b) => G.surfOf[a.id] === b.id || G.surfOf[b.id] === a.id || (G.surfOf[a.id] && G.surfOf[a.id] === G.surfOf[b.id]);
  const machines = items.filter(it => !it.furn && it.on && it.op.length);
  const usable = items.filter(it => it.furn && !it.chair && it.op.length);
  const red = [], amber = [], flags = [];
  const flag = (severity, key, title, why, fix, zones) => flags.push({ severity, source:"workzones", key:"wz-" + key, title, why, fix, zones });
  const sq = n => `${Math.max(1, Math.round(ft2(G, n)))} ft²`;
  const inBody = b => (x, y) => pip(x, y, b.body.pts);
  const inAny = shapes => (x, y) => shapes.some(s => pip(x, y, s.pts));
  const bbAll = shapes => shapes.reduce((a, s) => ({ x1:Math.min(a.x1, s.bb.x1), y1:Math.min(a.y1, s.bb.y1), x2:Math.max(a.x2, s.bb.x2), y2:Math.max(a.y2, s.bb.y2) }), { x1:Infinity, y1:Infinity, x2:-Infinity, y2:-Infinity });
  const minN = MIN_FT2 * G.uf * G.uf / (G.step * G.step);

  // 1. room to stand: an operator zone with another item's body, or a wall, in it
  let standBad = 0; const standItems = [];
  for(const m of machines){
    let bad = false;
    for(const o of items){
      if(o === m || o.chair || o.walk || related(m, o)) continue;
      for(const s of m.op){ const r = overlap(G, s, inBody(o), o.body.bb); if(r.n > minN){ bad = true; red.push(r.pts);
        standItems.push(`${nameOf(m.d)}: ${nameOf(o.d)} stands in its operator zone (${sq(r.n)})`);
        flag("crit", `stand-${m.id}-${o.id}`, `No room to operate ${nameOf(m.d)}: ${nameOf(o.d)} is in its operator zone`,
          `${sq(r.n)} of the space where the operator of ${nameOf(m.d)} stands is taken by ${nameOf(o.d)}.`,
          `Move ${nameOf(o.d)} out of ${nameOf(m.d)}'s operator zone, or turn ${nameOf(m.d)} so its operator side faces open floor.`, [m.id, o.id]); break; } }
    }
    for(const s of m.op){ const r = overlap(G, s, G.wallAt, s.bb); if(r.n > minN){ bad = true; red.push(r.pts);
      standItems.push(`${nameOf(m.d)}: a wall cuts through its operator zone (${sq(r.n)})`);
      flag("crit", `wall-${m.id}`, `No room to operate ${nameOf(m.d)}: its operator zone runs into a wall`,
        `${sq(r.n)} of the operator zone is inside a wall.`, `Move ${nameOf(m.d)} away from the wall, or turn it so the operator side faces the room.`, [m.id]); break; } }
    if(bad) standBad++;
  }
  // 2. shared operator space
  let sharedHigh = 0, sharedLow = 0; const sharedItems = [], involved = new Set();
  for(let i = 0; i < machines.length; i++) for(let j = i + 1; j < machines.length; j++){
    const a = machines[i], b = machines[j]; if(related(a, b)) continue;
    let best = { n:0, pts:[] };
    for(const s of a.op){ const r = overlap(G, s, inAny(b.op), bbAll(b.op)); if(r.n > best.n) best = r; }
    if(best.n <= minN) continue;
    const high = Math.max(a.risk, b.risk) >= HIGH_RISK;
    (high ? red : amber).push(best.pts); involved.add(a.id); involved.add(b.id);
    if(high) sharedHigh++; else sharedLow++;
    sharedItems.push(`${nameOf(a.d)} and ${nameOf(b.d)}: ${sq(best.n)} shared${high ? " (risk " + Math.max(a.risk, b.risk) + ")" : ""}`);
    flag(high ? "crit" : "warn", `shared-${a.id}-${b.id}`, `${nameOf(a.d)} and ${nameOf(b.d)} share operator space`,
      `Their operators would stand in the same ${sq(best.n)}${high ? `, next to a risk-${Math.max(a.risk, b.risk)} machine: one operator can be struck by the other's work or step into it` : ": two people working in one spot"}.`,
      `Move them apart or turn them so each operator has their own space${high ? " (back-to-back lathes need the operators on the outside)" : ""}.`, [a.id, b.id]);
  }
  // a machine's operator zone inside a table's usable zone
  for(const m of machines) for(const t of usable){
    if(related(m, t)) continue;
    let best = { n:0, pts:[] };
    for(const s of m.op){ const r = overlap(G, s, inAny(t.op), bbAll(t.op)); if(r.n > best.n) best = r; }
    if(best.n <= minN) continue;
    amber.push(best.pts); sharedLow++; involved.add(m.id);
    sharedItems.push(`${nameOf(m.d)} and the people at ${nameOf(t.d)}: ${sq(best.n)} shared`);
    flag("warn", `shared-${m.id}-${t.id}`, `${nameOf(m.d)}'s operator stands where people use ${nameOf(t.d)}`,
      `${sq(best.n)} of ${nameOf(m.d)}'s operator zone is the working side of ${nameOf(t.d)}.`,
      `Give ${nameOf(m.d)}'s operator their own space: move it or the ${(FURNITURE_TYPES[t.d.subtype] || {}).label || "table"}.`, [m.id, t.id]);
  }
  // a machine's operator, or another activity area, inside an activity zone in use
  const actIn = items.filter(it => it.actOn);
  for(const a of actIn){
    for(const m of machines){
      if(m === a || related(a, m)) continue;
      let best = { n:0, pts:[] };
      for(const s of m.op){ const r = overlap(G, s, inAny(a.act), bbAll(a.act)); if(r.n > best.n) best = r; }
      if(best.n <= minN) continue;
      const high = m.risk >= HIGH_RISK;
      (high ? red : amber).push(best.pts); involved.add(m.id); if(high) sharedHigh++; else sharedLow++;
      sharedItems.push(`${nameOf(m.d)} and ${actName(a)}: ${sq(best.n)} shared${high ? " (risk " + m.risk + ")" : ""}`);
      flag(high ? "crit" : "warn", `shact-${m.id}-${a.id}`, `${nameOf(m.d)}'s operator stands inside ${actName(a)}`,
        `${sq(best.n)} of where ${nameOf(m.d)}'s operator works is inside ${actName(a)}, which is closed to everyone else while it is in use${high ? `; ${nameOf(m.d)} is risk ${m.risk}` : ""}.`,
        `Move ${nameOf(m.d)} or ${nameOf(a.d)} so the operator stands outside the activity zone.`, [m.id, a.id]);
    }
  }
  for(let i = 0; i < actIn.length; i++) for(let j = i + 1; j < actIn.length; j++){
    const a = actIn[i], b = actIn[j]; if(related(a, b)) continue;
    let best = { n:0, pts:[] };
    for(const s of a.act){ const r = overlap(G, s, inAny(b.act), bbAll(b.act)); if(r.n > best.n) best = r; }
    if(best.n <= minN) continue;
    amber.push(best.pts); sharedLow++;
    sharedItems.push(`${actName(a)} and ${actName(b)}: ${sq(best.n)} overlap`);
    flag("warn", `actact-${a.id}-${b.id}`, `${actName(a)} and ${actName(b)} overlap`,
      `${sq(best.n)} belongs to both activity zones: people in one can walk into the other while both are in use.`,
      `Move them apart so each activity zone has its own floor.`, [a.id, b.id]);
  }
  // 3. kickback / material paths over the people at other machines and tables
  let exposed = 0; const kbItems = [], kbDraw = [];
  const people = machines.concat(usable);
  for(const a of items){
    if(!a.kb.length || (!a.furn && !a.on)) continue;
    for(const s of a.kb){
      kbDraw.push(s);
      for(const p of people){
        if(p === a || related(a, p)) continue;
        const r = overlap(G, s, inAny(p.op), bbAll(p.op));
        if(r.n <= minN) continue;
        exposed++; amber.push(r.pts);
        kbItems.push(`${nameOf(a.d)} → ${p.furn ? "people at " : "the operator of "}${nameOf(p.d)}`);
        flag("warn", `kb-${a.id}-${p.id}${s.material ? "-m" : ""}`, `${p.furn ? "People at " : "The operator of "}${nameOf(p.d)} ${p.furn ? "are" : "is"} in ${nameOf(a.d)}'s ${s.material ? "material" : "kickback"} path`,
          `If ${nameOf(a.d)} ${s.material ? "throws or feeds material" : "kicks a part back"}, it travels through where ${p.furn ? "people work at" : "the operator of"} ${nameOf(p.d)} ${p.furn ? "" : "stands"}. It may never happen; the aim is that as few people as possible are in the way.`,
          `Turn ${nameOf(a.d)} so its ${s.material ? "material" : "kickback"} path points at a wall or open floor, or move ${nameOf(p.d)} out of it.`, [a.id, p.id]);
      }
      // the people inside an activity zone in use (they may not see it coming: VR, a class facing a screen)
      for(const p of actIn){
        if(p === a || related(a, p)) continue;
        const r = overlap(G, s, inAny(p.act), bbAll(p.act));
        if(r.n <= minN) continue;
        const n = Math.max(1, p.act.reduce((t, q) => t + q.people, 0));
        exposed += n; amber.push(r.pts);
        kbItems.push(`${nameOf(a.d)} → ${n} ${n > 1 ? "people" : "person"} in ${actName(p)}`);
        flag("warn", `kba-${a.id}-${p.id}${s.material ? "-m" : ""}`, `${actName(p)} is in ${nameOf(a.d)}'s ${s.material ? "material" : "kickback"} path`,
          `${n} ${n > 1 ? "people" : "person"} inside ${actName(p)} would be in the way, and people in an activity area (VR, a robot cell, a class) may not see it coming.`,
          `Turn ${nameOf(a.d)} so its ${s.material ? "material" : "kickback"} path points away from ${nameOf(p.d)}, or move the activity zone.`, [a.id, p.id]);
      }
    }
  }
  // 4. maintenance zones clear
  const withMt = items.filter(it => it.mt.length);
  let mtBad = 0; const mtItems = [];
  for(const m of withMt){
    let bad = false;
    for(const o of items){
      if(o === m || o.chair || o.walk || related(m, o)) continue;
      for(const s of m.mt){ const r = overlap(G, s, inBody(o), o.body.bb); if(r.n > minN){ bad = true; amber.push(r.pts);
        mtItems.push(`${nameOf(m.d)}: ${nameOf(o.d)} is in its maintenance zone`);
        flag("warn", `mt-${m.id}-${o.id}`, `${nameOf(o.d)} blocks maintenance of ${nameOf(m.d)}`,
          `${sq(r.n)} of the space needed to service ${nameOf(m.d)} is taken by ${nameOf(o.d)}, so it can't be serviced without moving it.`,
          `Keep ${nameOf(m.d)}'s maintenance zone clear: move ${nameOf(o.d)}.`, [m.id, o.id]); break; } }
    }
    if(!bad) for(const s of m.mt){ const r = overlap(G, s, G.wallAt, s.bb); if(r.n > minN){ bad = true; amber.push(r.pts);
      mtItems.push(`${nameOf(m.d)}: a wall is in its maintenance zone`);
      flag("warn", `mtwall-${m.id}`, `${nameOf(m.d)} is too close to a wall to service`, `${sq(r.n)} of its maintenance zone is inside a wall.`,
        `Pull ${nameOf(m.d)} away from the wall so its maintenance zone is clear.`, [m.id]); break; } }
    if(bad) mtBad++;
  }
  // 5. tables and shelves: how much of their usable zone is free (chairs are fine)
  const access = [];
  for(const t of usable){
    let tot = 0, free = 0, blocker = null;
    const others = items.filter(o => o !== t && !o.chair && !o.walk && !related(t, o));
    for(const s of t.op){
      const st = G.step;
      for(let y = Math.floor(s.bb.y1 / st) * st + st/2; y < s.bb.y2; y += st) for(let x = Math.floor(s.bb.x1 / st) * st + st/2; x < s.bb.x2; x += st){
        if(!pip(x, y, s.pts)) continue;
        tot++;
        if(x < 0 || y < 0 || x > G.W || y > G.H || G.wallAt(x, y)) continue;
        const o = others.find(o => pip(x, y, o.body.pts));
        if(o){ if(!o.furn) blocker = blocker || o; continue; }
        free++;
      }
    }
    const fr = tot ? free / tot : 1;
    access.push({ it:t, free:fr, blocker });
    if(blocker) flag("warn", `tbl-${t.id}-${blocker.id}`, `${nameOf(blocker.d)} stands where people use ${nameOf(t.d)}`,
      `${nameOf(t.d)} is only ${Math.round(fr * 100)}% usable: ${nameOf(blocker.d)} is in its working side.`,
      `Move ${nameOf(blocker.d)} off the working side of ${nameOf(t.d)}.`, [t.id, blocker.id]);
  }
  const accAvg = access.length ? access.reduce((a, r) => a + r.free, 0) / access.length : null;

  // 6. activity zones clear: no object (ever), and no wall through it (to check)
  const withAct = items.filter(it => it.act.length);
  let actBad = 0, actWall = 0; const actItems = [];
  for(const a of withAct){
    let bad = false, wall = false;
    for(const o of items){
      if(o === a || o.chair || o.walk || related(a, o)) continue;
      for(const s of a.act){ const r = overlap(G, s, inBody(o), o.body.bb); if(r.n > minN){ bad = true; red.push(r.pts);
        actItems.push(`${actName(a)}: ${nameOf(o.d)} is inside it (${sq(r.n)})`);
        flag("crit", `act-${a.id}-${o.id}`, `${nameOf(o.d)} is inside ${actName(a)}`,
          `${sq(r.n)} of ${nameOf(o.d)} stands in ${actName(a)}. People there may not see it (a VR headset, a robot's reach, a class watching a screen), so the area must stay empty.`,
          `Move ${nameOf(o.d)} out of ${actName(a)}, or move the activity zone to open floor.`, [a.id, o.id]); break; } }
    }
    for(const s of a.act){ const r = overlap(G, s, G.wallAt, s.bb); if(r.n > minN){ wall = true; amber.push(r.pts);
      actItems.push(`${actName(a)}: a wall runs through it (${sq(r.n)})`);
      flag("warn", `actwall-${a.id}`, `A wall runs through ${actName(a)}`, `${sq(r.n)} of the activity zone is inside a wall: someone in it can walk into the wall.`,
        `Pull ${nameOf(a.d)} away from the wall${s.fenced ? "" : ", or pad the wall"}.`, [a.id]); break; } }
    if(bad) actBad++; else if(wall) actWall++;
  }
  // 7. no through traffic: with the activity zones in use closed, can every machine and table
  //    still be reached from the exits, without a long detour?
  const through = throughTraffic(G, items, actIn);
  // 8. nothing through a wall: a machine, table or mat placed partly inside a wall can't be
  //    there as drawn (wall-mounted safety items — extinguishers, eyewash — are left out)
  let wallBad = 0; const wallItems = [];
  const placed = items.filter(it => it.d.elementClass !== "amenity");
  for(const it of placed){
    const r = overlap(G, it.body, G.wallAt, it.body.bb);
    if(r.n <= minN) continue;
    wallBad++; red.push(r.pts);
    wallItems.push(`${nameOf(it.d)}: ${sq(r.n)} inside a wall`);
    flag("crit", `inwall-${it.id}`, `${nameOf(it.d)} goes through a wall`,
      `${sq(r.n)} of ${nameOf(it.d)} is drawn inside a wall, so it can't stand where it is shown and the checks around it are off.`,
      `In Edit plan, drag ${nameOf(it.d)} against the wall: with Drawing › Snap items to walls on, it lines up and sits flush with the wall's face.`, [it.id]);
  }

  // 9. kiosks: clear floor space in front, on an accessible route from an exit
  const kiosks = items.filter(it => it.appr);
  let kioskBad = 0; const kioskItems = [];
  let route = null;
  if(kiosks.length && window.CodeChecks && CodeChecks._grid){
    const C = CodeChecks._grid(0.25);
    if(C){ const pass = CodeChecks._pass(C, ((CodeChecks.LIMITS && CodeChecks.LIMITS.routeHalfIn) || 18) / 12);
      const seeds = []; for(let i = 0; i < C.n; i++) if(C.exit[i]) seeds.push(i);
      if(seeds.length) route = { C, pass, d:simWalkDistance(pass, C.cols, C.rows, C.res, seeds) }; }
  }
  for(const k of kiosks){
    let bad = false;
    for(const o of items){
      if(o === k || o.walk || related(k, o)) continue;
      const r = overlap(G, k.appr, inBody(o), o.body.bb);
      if(r.n > minN){ bad = true; red.push(r.pts); kioskItems.push(`${nameOf(k.d)}: ${nameOf(o.d)} is in its approach space`);
        flag("crit", `kiosk-${k.id}-${o.id}`, `${nameOf(o.d)} blocks the approach to ${nameOf(k.d)}`,
          `The ${fmtFt(k.d.approachZone.w)} × ${fmtFt(k.d.approachZone.d)} of clear floor in front of ${nameOf(k.d)} is where a person (or a wheelchair) stands to use it; ${nameOf(o.d)} takes ${sq(r.n)} of it.`,
          `Keep the space in front of ${nameOf(k.d)} empty (chairs too): move ${nameOf(o.d)}.`, [k.id, o.id]); break; }
    }
    { const r = overlap(G, k.appr, G.wallAt, k.appr.bb); if(r.n > minN){ bad = true; red.push(r.pts); kioskItems.push(`${nameOf(k.d)}: a wall is in its approach space`);
      flag("crit", `kioskwall-${k.id}`, `${nameOf(k.d)} faces a wall`, `${sq(r.n)} of the clear floor in front of it is inside a wall, so nobody can stand at it.`,
        `Turn ${nameOf(k.d)} so its front faces the room.`, [k.id]); } }
    if(route){ const { C, pass, d } = route; let best = Infinity;
      const k2 = 1 / C.k;   // ft → stage units
      const bb = k.appr.bb, c1 = Math.max(0, Math.floor(bb.x1 * C.k / C.res)), c2 = Math.min(C.cols, Math.ceil(bb.x2 * C.k / C.res));
      const r1 = Math.max(0, Math.floor(bb.y1 * C.k / C.res)), r2 = Math.min(C.rows, Math.ceil(bb.y2 * C.k / C.res));
      for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++){ const i = r * C.cols + c; if(!pass[i] || !(d[i] < best)) continue;
        if(pip((c + 0.5) * C.res * k2, (r + 0.5) * C.res * k2, k.appr.pts)) best = d[i]; }
      k.walkFt = best;
      if(!Number.isFinite(best)){ bad = true; kioskItems.push(`${nameOf(k.d)}: no 36-in route to it from an exit`);
        flag("crit", `kioskroute-${k.id}`, `${nameOf(k.d)} isn't on an accessible route`,
          `There is no path at least 36 in wide from an exit door to the space in front of ${nameOf(k.d)}, so a wheelchair user can't get to it to sign in.`,
          `Open a 36-in aisle to ${nameOf(k.d)}, or move it closer to the entrance.`, [k.id]); }
      else kioskItems.push(`${nameOf(k.d)}: ${Math.round(best)} ft from the nearest exit on a 36-in route`);
    }
    if(bad) kioskBad++;
  }
  // 10. displays: is anything tall standing in front of the screen? (low priority)
  const displays = items.filter(it => it.view);
  let viewBad = 0; const viewItems = [];
  for(const v of displays){
    const all = overlap(G, v.view, () => true, v.view.bb).n || 1;
    let worst = null, blockedN = 0;
    for(const o of items){
      if(o === v || o.low || related(v, o)) continue;
      const r = overlap(G, v.view, inBody(o), o.body.bb);
      if(r.n > minN){ blockedN += r.n; if(!worst || r.n > worst.n) worst = { o, n:r.n }; }
    }
    if(worst && blockedN / all > 0.08){ viewBad++;
      viewItems.push(`${nameOf(v.d)}: ${nameOf(worst.o.d)} stands in front of it`);
      flag("notice", `view-${v.id}-${worst.o.id}`, `${nameOf(worst.o.d)} partly blocks the view of ${nameOf(v.d)}`,
        `${Math.round(blockedN / all * 100)}% of the area in front of ${nameOf(v.d)} is taken by tall items, so it can't be seen from part of the room.`,
        `If people need to see ${nameOf(v.d)}, move ${nameOf(worst.o.d)} or mount the screen higher / elsewhere.`, [v.id, worst.o.id]); }
  }

  // 11. arc light (ANSI Z49.1 §4.3): people within 20 ft of an arc welder or plasma cutter in use,
  //     with nothing (a wall or a welding curtain) between them and the arc
  //     (the item's "arc flash" flag: safety_rules.js; older items by name)
  const ARC_FT = SafetyRules.LIMITS.arcFlash, isArc = SafetyRules.isArcFlash;
  const welders = items.filter(it => isArc(it.d) && it.on);
  const ctrOf = shapes => { const b = bbAll(shapes); return { x:(b.x1 + b.x2) / 2, y:(b.y1 + b.y2) / 2 }; };
  const clearLine = (p, q, skip) => { const L = Math.hypot(q.x - p.x, q.y - p.y), n = Math.max(2, Math.ceil(L / G.step));
    for(let i = 1; i < n; i++){ const x = p.x + (q.x - p.x) * i / n, y = p.y + (q.y - p.y) * i / n; if(skip.some(it => pip(x, y, it.body.pts))) continue; if(G.wallAt(x, y)) return false; } return true; };
  let arcN = 0; const arcItems = [];
  for(const wd of welders){
    const targets = machines.filter(m => m !== wd).map(m => ({ it:m, at:ctrOf(m.op), who:`the operator of ${nameOf(m.d)}` }))
      .concat(usable.map(t => ({ it:t, at:ctrOf(t.op), who:`people at ${nameOf(t.d)}` })))
      .concat(actIn.filter(a => a !== wd).map(a => ({ it:a, at:ctrOf(a.act), who:`people in ${actName(a)}` })));
    for(const t of targets){
      if(related(wd, t.it)) continue;
      const dFt = Math.hypot(t.at.x - wd.cx, t.at.y - wd.cy) / G.uf;
      if(dFt > ARC_FT || !clearLine({ x:wd.cx, y:wd.cy }, t.at, [wd, t.it])) continue;
      arcN++; arcItems.push(`${nameOf(wd.d)} → ${t.who} (${Math.round(dFt)} ft)`);
      flag("warn", `arc-${wd.id}-${t.it.id}`, `Arc light from ${nameOf(wd.d)} reaches ${t.who}`,
        `${t.who[0].toUpperCase() + t.who.slice(1)} ${Math.round(dFt)} ft away can see the arc: arc light burns eyes and skin (ANSI Z49.1 §4.3 asks for screens to protect people nearby).`,
        `Close off the welding area with welding curtains (Edit plan › wall type Welding curtain), or move ${nameOf(t.it.d)}.`, [wd.id, t.it.id]);
    }
  }
  // 12. water: machines that need a floor drain have one within 15 ft; their leak reach
  //     (3 ft + 3 ft per leak level 1–4) stays clear of electronics and screens
  const DRAIN_FT = 15, ftDist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy) / G.uf;
  const halfDiagFt = it => Math.hypot(it.body.bb.x2 - it.body.bb.x1, it.body.bb.y2 - it.body.bb.y1) / 2 / G.uf;
  const drains = items.filter(it => it.d.subtype === "floor_drain" || /floor drain|trench drain/i.test(it.d.label || ""));
  const wet = items.filter(it => it.d.water && (it.d.water.drain || it.d.water.leak > 0));
  const sensitive = d => { const c = (d.library && d.library.category) || ""; return ["electronics","3d-printing","laser","digital"].includes(c) || ["display","kiosk"].includes(d.subtype) ||
    /electrical panel|breaker|computer|server|printer|laser|solder|oscilloscope|kiosk|display|tv/i.test(`${d.label || ""} ${d.short || ""}`); };
  let wetBad = 0; const wetItems = [];
  for(const w of wet){
    const W = w.d.water;
    if(W.drain){ const near = drains.map(dr => Math.max(0, ftDist(w, dr) - halfDiagFt(w))).sort((a, b) => a - b)[0];
      if(!(near <= DRAIN_FT)){ wetBad++; wetItems.push(`${nameOf(w.d)}: no floor drain within ${DRAIN_FT} ft`);
        flag("warn", `drain-${w.id}`, `${nameOf(w.d)} has no floor drain nearby`, `${nameOf(w.d)} needs a floor drain (tank changes, overflow, leaks), and none is within ${DRAIN_FT} ft${Number.isFinite(near) ? ` (nearest ${Math.round(near)} ft)` : ""}.`,
          `Place it near a floor or trench drain (add one from the library: Front desk, displays & signage › Floor drain), or plan a drain line.`, [w.id]); } }
    const lv = Math.max(0, Math.min(4, +W.leak || 0));
    if(lv > 0){ const reach = 3 + 3 * lv;
      for(const o of items){ if(o === w || related(w, o) || !sensitive(o.d)) continue;
        const gapFt = ftDist(w, o) - halfDiagFt(w) - halfDiagFt(o);
        if(gapFt > reach) continue;
        wetBad++; wetItems.push(`${nameOf(o.d)}: within ${nameOf(w.d)}'s leak reach (${reach} ft)`);
        flag("warn", `leak-${w.id}-${o.id}`, `${nameOf(o.d)} is within ${nameOf(w.d)}'s leak reach`,
          `${nameOf(w.d)} can leak or splash (leak level ${lv} of 4: about ${reach} ft); ${nameOf(o.d)} is electrical or electronic and ${Math.max(0, Math.round(gapFt))} ft away.`,
          `Move ${nameOf(o.d)} out of the leak reach, raise it off the floor, or add a drip pan / curb around ${nameOf(w.d)}.`, [w.id, o.id]); } }
  }

  const rows = [];
  if(welders.length) rows.push({ id:"arc", label:"Arc light screened", limit:`no one within ${ARC_FT} ft in sight of an arc`, value: arcN ? `${arcN} exposed` : "screened",
    status: arcN ? "warn" : "pass", frac:1 - Math.min(1, arcN / Math.max(1, machines.length + usable.length)), items:arcItems });
  if(wet.length) rows.push({ id:"water", label:"Water: drains and leaks", limit:`a floor drain within ${DRAIN_FT} ft; electronics out of the leak reach`, value: wetBad ? `${wetBad} to check` : "clear",
    status: wetBad ? "warn" : "pass", frac:1 - Math.min(1, wetBad / Math.max(1, wet.length * 2)), items:wetItems });
  if(kiosks.length) rows.push({ id:"kiosk", label:"Kiosks accessible", limit:"clear 30 × 48 in in front, on a 36-in route", value:`${kiosks.length - kioskBad} of ${kiosks.length}`,
    status: kioskBad ? "fail" : "pass", frac:(kiosks.length - kioskBad) / kiosks.length, items:kioskItems });
  if(displays.length) rows.push({ id:"view", label:"Displays in view", limit:"nothing tall in front (not scored)", value: viewBad ? `${viewBad} of ${displays.length} partly blocked` : `${displays.length} clear`,
    status:"info", frac:(displays.length - viewBad) / displays.length, items:viewItems });
  if(placed.length) rows.push({ id:"walls", label:"Nothing through a wall", limit:"every item clear of the walls", value:`${placed.length - wallBad} of ${placed.length}`,
    status: wallBad ? "fail" : "pass", frac:(placed.length - wallBad) / placed.length, items:wallItems });
  const pct = v => Math.round(v * 100) + "%";
  if(machines.length) rows.push({ id:"stand", label:"Operators have room to stand", limit:"nothing in an operator zone", value:`${machines.length - standBad} of ${machines.length}`,
    status: standBad ? "fail" : "pass", frac:(machines.length - standBad) / machines.length, items:standItems });
  if(machines.length > 1 || (machines.length && (usable.length || actIn.length)) || sharedHigh + sharedLow) rows.push({ id:"shared", label:"No shared operator space", limit:"one operator per spot",
    value: sharedHigh + sharedLow ? `${sharedHigh + sharedLow} conflict${sharedHigh + sharedLow > 1 ? "s" : ""}` : "none",
    status: sharedHigh ? "fail" : sharedLow ? "warn" : "pass", frac:1 - involved.size / Math.max(1, machines.length), items:sharedItems });
  if(items.some(it => it.kb.length && (it.furn || it.on))) rows.push({ id:"kickback", label:"Kickback paths clear of people", limit:"as few people as possible",
    value: exposed ? `${exposed} ${exposed > 1 ? "people" : "person"} in a path` : "nobody in a path", status: exposed ? "warn" : "pass",
    frac:1 - Math.min(1, exposed / Math.max(1, people.length + actIn.reduce((t, a) => t + a.act.reduce((u, q) => u + q.people, 0), 0))), items:kbItems });
  if(withMt.length) rows.push({ id:"maint", label:"Maintenance zones clear", limit:"clear for servicing", value:`${withMt.length - mtBad} of ${withMt.length}`,
    status: mtBad ? "warn" : "pass", frac:(withMt.length - mtBad) / withMt.length, items:mtItems });
  if(access.length) rows.push({ id:"tables", label:"Tables and shelves accessible", limit:`goal ≥ ${pct(TABLE_GOAL)} of each usable zone`,
    value:`${pct(accAvg)} on average`, status: accAvg >= TABLE_GOAL && !access.some(a => a.blocker) ? "pass" : "warn", frac:accAvg,
    items:access.filter(a => a.free < TABLE_GOAL || a.blocker).sort((a, b) => a.free - b.free).map(a => `${nameOf(a.it.d)}: ${pct(a.free)} usable${a.blocker ? ` (${nameOf(a.blocker.d)} in the way)` : ""}`) });

  if(withAct.length) rows.push({ id:"activity", label:"Activity zones clear", limit:"nothing inside (VR, robot cells…)", value:`${withAct.length - actBad - actWall} of ${withAct.length}`,
    status: actBad ? "fail" : actWall ? "warn" : "pass", frac:(withAct.length - actBad - 0.5 * actWall) / withAct.length, items:actItems });
  if(through) rows.push({ id:"through", label:"No through traffic in activity zones", limit:"routes go around them while in use",
    value: through.forced.length + through.detour.length ? `${through.forced.length + through.detour.length} of ${through.n} reached through one` : "none",
    status: through.forced.length + through.detour.length ? "warn" : "pass", frac:1 - (through.forced.length + 0.5 * through.detour.length) / Math.max(1, through.n),
    items: through.forced.map(x => `${x.name}: only reachable through ${x.via}`).concat(through.detour.map(x => `${x.name}: ${x.extra} ft further around ${x.via}`)) });
  if(through) for(const x of through.forced) flag("warn", `thru-${x.id}`, `${x.name} can only be reached through ${x.via}`,
    `With ${x.via} in use, there is no way from the exits to ${x.name} that goes around it, so people would walk through the activity zone.`,
    `Leave an aisle around ${x.via}, or move ${x.name}.`, [x.id, x.viaId]);
  if(through) for(const x of through.detour) flag("warn", `detour-${x.id}`, `Going around ${x.via} adds ${x.extra} ft to reach ${x.name}`,
    `People will be tempted to cut through ${x.via} while it is in use.`, `Move ${x.via} out of the main walking route.`, [x.id, x.viaId]);

  const hasZones = items.some(it => it.op.length || it.mt.length || it.kb.length || it.act.length || it.appr || it.view) || wallBad > 0 || wet.length > 0 || welders.length > 0;
  return { mode:mode(), rows, flags, hasZones, counts:{ machines:machines.length, usable:usable.length, exposed, sharedHigh, sharedLow, standBad, mtBad, accAvg },
    draw:{ G, op:machines.flatMap(m => m.op), off:items.filter(it => !it.furn && !it.on).flatMap(it => it.op), usable:usable.flatMap(t => t.op), mt:withMt.flatMap(m => m.mt), kb:kbDraw,
           act:withAct.flatMap(a => a.act.map(s => Object.assign({ on:a.actOn }, s))), appr:kiosks.map(k => k.appr), view:displays.map(v => v.view), red, amber } };
}

/* Check 7: walking routes from the exits to every machine / table, first with
   the floor as it is, then with the activity zones in use closed (fenced ones
   are always closed: the code-check grid already treats them as walls). */
const DETOUR_FT = 15, DETOUR_RATIO = 1.5;
function throughTraffic(G, items, actIn){
  const open = actIn.filter(a => a.act.some(s => !s.fenced));
  if(!open.length || !window.CodeChecks || !CodeChecks._grid) return null;
  const C = CodeChecks._grid(0.25); if(!C) return null;   // the code checks' grid: coarser cells miss thin exit doors
  const walk = CodeChecks._pass(C, ((CodeChecks.LIMITS && CodeChecks.LIMITS.walkHalfIn) || 14) / 12);
  const seeds = []; for(let i = 0; i < C.n; i++) if(C.exit[i]) seeds.push(i);
  if(!seeds.length) return null;
  const closed = walk.slice(), owner = new Int32Array(C.n).fill(-1);
  for(let r = 0; r < C.rows; r++) for(let c = 0; c < C.cols; c++){
    const i = r * C.cols + c; if(!walk[i]) continue;
    const x = (c + 0.5) * C.res / C.k, y = (r + 0.5) * C.res / C.k;   // stage units
    for(let k = 0; k < open.length; k++) if(open[k].act.some(s => !s.fenced && x >= s.bb.x1 && x <= s.bb.x2 && y >= s.bb.y1 && y <= s.bb.y2 && pip(x, y, s.pts))){ closed[i] = 0; owner[i] = k; break; }
  }
  const dA = simWalkDistance(walk, C.cols, C.rows, C.res, seeds), dB = simWalkDistance(closed, C.cols, C.rows, C.res, seeds);
  const forced = [], detour = [];
  let n = 0;
  const inAct = it => open.some(a => a === it || a.act.some(s => pip(it.cx, it.cy, s.pts)));
  for(const it of items){
    if(it.walk || it.chair || inAct(it)) continue;
    const ci = C.items.find(q => q.def.id === it.id); if(!ci) continue;
    n++;
    // free cells within 2 ft of the item: where you'd stand to use it
    const m = 2, c1 = Math.max(0, Math.floor((ci.bb.x1 - m) / C.res)), c2 = Math.min(C.cols, Math.ceil((ci.bb.x2 + m) / C.res));
    const r1 = Math.max(0, Math.floor((ci.bb.y1 - m) / C.res)), r2 = Math.min(C.rows, Math.ceil((ci.bb.y2 + m) / C.res));
    let a = Infinity, b = Infinity, best = -1;
    for(let r = r1; r < r2; r++) for(let c = c1; c < c2; c++){ const i = r * C.cols + c;
      if(!walk[i]) continue; if(dA[i] < a){ a = dA[i]; best = i; } if(closed[i] && dB[i] < b) b = dB[i]; }
    if(!Number.isFinite(a)) continue;                      // unreachable anyway: the code checks report it
    if(Number.isFinite(b) && !(b - a > DETOUR_FT && b > a * DETOUR_RATIO)) continue;
    // which activity zone is in the way: walk back down the open-floor route to an exit
    let via = null, cur = best, guard = C.n;
    while(cur >= 0 && guard-- > 0 && dA[cur] > 0){
      if(owner[cur] >= 0){ via = open[owner[cur]]; break; }
      const cr = Math.floor(cur / C.cols), cc = cur % C.cols; let nx = -1, nd = dA[cur];
      for(let dr = -1; dr <= 1; dr++) for(let dc = -1; dc <= 1; dc++){ const rr = cr + dr, cq = cc + dc;
        if((dr || dc) && rr >= 0 && rr < C.rows && cq >= 0 && cq < C.cols){ const j = rr * C.cols + cq; if(dA[j] < nd){ nd = dA[j]; nx = j; } } }
      cur = nx;
    }
    if(!via) continue;                                      // the detour isn't caused by an activity zone
    const rec = { id:it.id, name:nameOf(it.d), via:actName(via), viaId:via.id };
    if(!Number.isFinite(b)) forced.push(rec); else detour.push(Object.assign(rec, { extra:Math.round(b - a) }));
  }
  return { n, forced, detour };
}

// cached per layout + mode (the score asks on every evaluate)
let _cache = { key:null, res:null };
function forScore(){
  let key = null;
  try {
    const defs = allZoneDefs().filter(d => d.elementClass !== "structural").map(d => [d.id, d.risk, d.elementClass, d.subtype, d.principalAxis, d.operatorFootprints, d.operatorFootprint,
      d.maintenanceFootprints, d.maintenanceFootprint, d.kickbackVectors, d.kickbackVector, d.materialVectors, d.materialVector, d.benchtop, d.surface, d.walkable, d.activityZones, d.cat, d.clearWidthFt,
      d.approachZone, d.viewZone, d.water, d.label, d.library && d.library.category]);
    key = JSON.stringify([state.zones, defs, state.scale, mode(), window.Plans ? Plans.activeId() : "", (state.structuralElements || []).length]);
  } catch(e){}
  if(key && _cache.key === key) return _cache.res;
  const res = run();
  _cache = { key, res };
  return res;
}

/* ---------- the "Work zones" heatmap on the plan ---------- */
function draw(){
  const R = run();
  _cache = { key:null, res:null };
  const canvas = typeof simGetCanvas === "function" ? simGetCanvas("zones") : null;
  const stage = document.getElementById("stage");
  if(!canvas || !stage){ return R; }
  const cw = stage.offsetWidth, ch = stage.offsetHeight;
  canvas.width = cw; canvas.height = ch;
  if(typeof _simActive !== "undefined" && _simActive === "zones") canvas.style.display = "";   // a new canvas starts hidden
  const ctx = canvas.getContext("2d"); ctx.clearRect(0, 0, cw, ch);
  if(!R.draw) return R;
  const { G } = R.draw, sx = cw / G.W, sy = ch / G.H;
  const poly = (s, fill, stroke, dash) => { ctx.beginPath(); s.pts.forEach((p, i) => i ? ctx.lineTo(p.x * sx, p.y * sy) : ctx.moveTo(p.x * sx, p.y * sy)); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill(); ctx.setLineDash(dash || []); ctx.strokeStyle = stroke; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); };
  for(const s of R.draw.off) poly(s, "rgba(120,130,150,0.08)", "rgba(120,130,150,0.5)", [3, 3]);
  for(const s of R.draw.usable) poly(s, "rgba(40,170,170,0.14)", "rgba(40,170,170,0.8)", [5, 3]);
  for(const s of R.draw.mt) poly(s, "rgba(91,141,239,0.14)", "rgba(91,141,239,0.85)", [5, 3]);
  for(const s of R.draw.op) poly(s, "rgba(58,167,118,0.18)", "rgba(58,167,118,0.9)");
  for(const s of R.draw.kb) poly(s, "rgba(229,120,40,0.12)", "rgba(229,120,40,0.85)");
  for(const s of R.draw.view || []) poly(s, "rgba(240,200,60,0.10)", "rgba(200,160,30,0.7)", [3, 4]);
  for(const s of R.draw.appr || []) poly(s, "rgba(47,123,255,0.14)", "rgba(47,123,255,0.9)", [5, 3]);
  for(const s of R.draw.act || []){
    poly(s, s.on ? "rgba(130,90,220,0.16)" : "rgba(130,90,220,0.06)", s.on ? "rgba(130,90,220,0.9)" : "rgba(130,90,220,0.55)", s.on ? null : [6, 4]);
    if(s.fenced){ ctx.beginPath(); s.pts.forEach((p, i) => i ? ctx.lineTo(p.x * sx, p.y * sy) : ctx.moveTo(p.x * sx, p.y * sy)); ctx.closePath();
      ctx.lineWidth = 3.5; ctx.strokeStyle = "rgba(80,50,160,0.95)"; ctx.stroke(); }
  }
  const dot = (arr, col) => { ctx.fillStyle = col; const w = Math.max(1, G.step * sx), h = Math.max(1, G.step * sy);
    for(const pts of arr) for(let i = 0; i < pts.length; i += 2) ctx.fillRect(pts[i] * sx - w/2, pts[i+1] * sy - h/2, w, h); };
  dot(R.draw.amber, "rgba(240,170,40,0.75)");
  dot(R.draw.red, "rgba(225,45,60,0.8)");
  showCard(R);
  if(typeof _simResultCache !== "undefined") _simResultCache.zones = R.counts;
  return R;
}
function showCard(R){
  if(typeof _simShowCard !== "function") return;
  const esc = s => String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  if(R.error){ _simShowCard(_simHeader("Work zones", "warn") + `<div class="sim-section"><div class="sim-row"><span>Needs a scaled floor plan.</span></div></div>`); return; }
  const rows = R.rows;
  const st = rows.some(r => r.status === "fail") ? "fail" : rows.some(r => r.status === "warn") ? "warn" : "pass";
  const col = { pass:"good", warn:"warn", fail:"bad", info:"text-dim" };
  let h = _simHeader("Work zones", st);
  h += `<div class="sim-section"><div class="sim-row"><span>Operator zones counted</span><b>${R.mode === "worst" ? "every machine (worst case)" : "machines in active use"}</b></div>` +
    (R.mode === "active" && !R.counts.machines ? `<div class="sim-items">No machine is marked Active use. Mark the machines in use in the Elements list, or switch Simulation settings › Operator zones count to worst case.</div>` : "");
  if(!R.hasZones) h += `<div class="sim-items">No element here has work zones yet. Add them in the Element Builder (Operator / Risk Zones), or in a table or shelf's form.</div>`;
  h += rows.map(r => `<div class="sim-row"><span>${esc(r.label)}<small class="sim-lim"> ${esc(r.limit)}</small></span><b style="color:var(--${col[r.status]})">${esc(r.value)}</b></div>` +
    ((r.status !== "pass") && r.items && r.items.length ? `<div class="sim-items">${r.items.slice(0, 5).map(esc).join("<br>")}${r.items.length > 5 ? "<br>…" : ""}</div>` : "")).join("") + `</div>`;
  h += `<div class="sim-legend"><span class="sim-swatch" style="background:rgba(58,167,118,0.6)"></span>Operator <span class="sim-swatch" style="background:rgba(91,141,239,0.6);margin-left:8px"></span>Maintenance ` +
       `<span class="sim-swatch" style="background:rgba(229,120,40,0.6);margin-left:8px"></span>Kickback <span class="sim-swatch" style="background:rgba(40,170,170,0.6);margin-left:8px"></span>Table / shelf ` +
       `<span class="sim-swatch" style="background:rgba(130,90,220,0.6);margin-left:8px"></span>Activity ` +
       `<span class="sim-swatch" style="background:rgba(47,123,255,0.6);margin-left:8px"></span>Kiosk approach <span class="sim-swatch" style="background:rgba(240,200,60,0.6);margin-left:8px"></span>Display view ` +
       `<span class="sim-swatch" style="background:rgba(225,45,60,0.8);margin-left:8px"></span>Conflict <span class="sim-swatch" style="background:rgba(240,170,40,0.8);margin-left:8px"></span>To check</div>`;
  _simShowCard(h);
}

window.WorkZones = { run, forScore, draw, mode };
})();

function runWorkZonesCheck(){ if(window.WorkZones) WorkZones.draw(); }
