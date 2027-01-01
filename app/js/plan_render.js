"use strict";
/* ==================================================================
   PLAN RENDERER — one drawing routine for rooms / walls / doors /
   windows, shared by the Layout Engine and the main Layout Builder
   stage so both show the plan identically.

   Model (feet):  { nodes:{id:{x,y}}, walls:[{id,a,b,thick}],
                    openings:[{id,wall,t,w,kind,style,side,hinge,exit}],
                    rooms:[{id,nodes:[ids],name}] }
   Output is SVG markup in "world px" = feet × PPF. Callers place it in an
   SVG whose transform/viewBox maps world px to the screen and pass the
   resulting screen-px-per-world-px as `zoom`, so line widths and text stay
   a constant on-screen size.

   ROOM SUBELEMENTS: a room owns
     • its boundary walls   (walls joining consecutive corners of the room),
     • interior partitions  (walls lying inside the room polygon),
     • the doors/windows on those walls.
   A wall on the boundary between two rooms belongs to both.

   Walls are drawn as their SOLID spans only — split at each opening —
   so a door/window is a real gap (no paper-colored patch painted over the
   wall, which only worked on a white background).

   Colors come from CSS variables so each host can theme them:
     --ink --plan-wall-fill --plan-wall-hl --sel --door --window --good
     --plan-room-fill --plan-room-fill-sel --plan-label --plan-sublabel
     --plan-dim --sans --mono
   ================================================================== */
(function(){

const PPF = 24;                                   // world px per foot (matches engine.js)
const dist = (a,b)=>Math.hypot(a.x-b.x, a.y-b.y);
const lerp = (a,b,t)=>({ x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t });
const esc  = s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");

// ---------- units ----------
function dimText(feet, unit){
  if(unit === "m") return (feet*0.3048).toFixed(2)+" m";
  const ti = Math.round(feet*12), ft = Math.floor(ti/12), inch = ti%12;
  return inch ? `${ft}'-${inch}"` : `${ft}'`;
}
function areaTxt(sqft, unit){
  return unit === "m" ? (sqft*0.092903).toFixed(1)+" m²" : Math.round(sqft)+" sq ft";
}

// ---------- geometry ----------
function wallNodes(m, w){ return [m.nodes[w.a], m.nodes[w.b]]; }
function openingCenter(m, o){
  const w = m.walls.find(x=>x.id===o.wall); if(!w) return null;
  const [a,b] = wallNodes(m, w); if(!a || !b) return null;
  return lerp(a, b, o.t);
}
function roomPoints(m, r){ return r.nodes.map(id=>m.nodes[id]); }
function polyArea(m, ids){
  let s = 0;
  for(let i=0;i<ids.length;i++){ const p=m.nodes[ids[i]], q=m.nodes[ids[(i+1)%ids.length]]; if(!p||!q) return 0; s += p.x*q.y - q.x*p.y; }
  return Math.abs(s)/2;
}
function centroid(m, ids){
  let x=0, y=0; for(const id of ids){ x+=m.nodes[id].x; y+=m.nodes[id].y; }
  return { x:x/ids.length, y:y/ids.length };
}
function pointInPoly(p, pts){
  let inside = false;
  for(let i=0, j=pts.length-1; i<pts.length; j=i++){
    const xi=pts[i].x, yi=pts[i].y, xj=pts[j].x, yj=pts[j].y;
    if(((yi>p.y)!==(yj>p.y)) && (p.x < (xj-xi)*(p.y-yi)/((yj-yi)||1e-9)+xi)) inside = !inside;
  }
  return inside;
}
function segDist(p, a, b){
  const dx=b.x-a.x, dy=b.y-a.y, L2=dx*dx+dy*dy||1e-9;
  let t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L2; t=Math.max(0,Math.min(1,t));
  return Math.hypot(p.x-(a.x+dx*t), p.y-(a.y+dy*t));
}
function onBoundary(p, pts, tol){
  for(let i=0;i<pts.length;i++) if(segDist(p, pts[i], pts[(i+1)%pts.length]) <= tol) return true;
  return false;
}
function validRoom(m, r){ return r && r.nodes && r.nodes.length>=3 && r.nodes.every(id=>m.nodes[id]); }

// ---------- room subelements ----------
// { walls: boundary wall ids, interiorWalls: partition ids, openings: door/window ids, nodes: corner+partition node ids }
function roomMembers(m, room){
  const out = { walls:[], interiorWalls:[], openings:[], nodes:[] };
  if(!validRoom(m, room)) return out;
  const ids = room.nodes, n = ids.length, edge = new Set();
  for(let i=0;i<n;i++){ const a=ids[i], b=ids[(i+1)%n]; edge.add(a+"|"+b); edge.add(b+"|"+a); }
  const poly = roomPoints(m, room), TOL = 0.05;
  const nodeSet = new Set(ids);
  for(const w of m.walls){
    if(edge.has(w.a+"|"+w.b)){ out.walls.push(w.id); continue; }
    const a=m.nodes[w.a], b=m.nodes[w.b]; if(!a||!b) continue;
    const mid = lerp(a, b, 0.5);
    const inA = pointInPoly(a, poly) || onBoundary(a, poly, TOL);
    const inB = pointInPoly(b, poly) || onBoundary(b, poly, TOL);
    if(inA && inB && pointInPoly(mid, poly) && !onBoundary(mid, poly, TOL)){
      out.interiorWalls.push(w.id); nodeSet.add(w.a); nodeSet.add(w.b);
    }
  }
  const wallSet = new Set(out.walls.concat(out.interiorWalls));
  out.openings = m.openings.filter(o=>wallSet.has(o.wall)).map(o=>o.id);
  out.nodes = Array.from(nodeSet);
  return out;
}
// wallId → [roomIds] (a shared wall lists both rooms). Rooms without the wall are omitted.
function wallParents(m){
  const map = {};
  for(const r of (m.rooms||[])){
    const mem = roomMembers(m, r);
    for(const id of mem.walls.concat(mem.interiorWalls)) (map[id] = map[id] || []).push(r.id);
  }
  return map;
}

// Solid spans of a wall between its openings (t intervals along a→b) and its gaps.
function wallSpans(m, w){
  const [a, b] = wallNodes(m, w);
  const L = dist(a, b) || 1e-9;
  const gaps = m.openings.filter(o=>o.wall===w.id).map(o=>{
    const h = (o.w/2)/L; return { t0:Math.max(0,o.t-h), t1:Math.min(1,o.t+h), o };
  }).sort((p,q)=>p.t0-q.t0);
  const solids = []; let cur = 0;
  for(const g of gaps){ if(g.t0 > cur) solids.push([cur, g.t0]); cur = Math.max(cur, g.t1); }
  if(cur < 1) solids.push([cur, 1]);
  return { a, b, L, solids, gaps };
}

// ---------- wall / window types ----------
// stc feeds the noise sim (sound transmission class); blocks feeds egress,
// ADA and the layout optimizers. A wall with no type is a plain wall.
const WALL_KINDS = {
  wall:         { label:"Wall",              stc:35, blocks:true,  desc:"Standard partition (studs and drywall)." },
  sound:        { label:"Sound wall",        stc:52, blocks:true,  desc:"Insulated or double-stud wall, for rooms with loud machines." },
  false:        { label:"False wall",        stc:30, blocks:true,  desc:"Non-structural partition that could be taken out later." },
  construction: { label:"Construction line", stc:0,  blocks:false, desc:"A guide line for drawing: it doesn't make, close or split rooms, and people and sound pass through it." },
  curtain:      { label:"Welding curtain",   stc:8,  blocks:true,  shield:true, desc:"A flame-retardant welding screen or curtain (ANSI Z49.1): it closes off a hot-work area, stops arc light and sparks, and shields combustibles behind it — but not sound. People go round it, or through its door." },
};
const WINDOW_KINDS = {
  standard: { label:"Standard",          stc:28, desc:"Single glazing." },
  double:   { label:"Double-pane",       stc:34, desc:"Insulated double glazing." },
  acoustic: { label:"Acoustic",          stc:42, desc:"Laminated acoustic glazing, e.g. a viewing window into a loud room." },
  open:     { label:"Open pass-through", stc:0,  desc:"An unglazed hatch: people can't walk through it, but sound passes." },
};
const wallKind   = w => (w && WALL_KINDS[w.type]) ? w.type : "wall";
const wallStc    = w => Number.isFinite(w && w.stc) ? w.stc : WALL_KINDS[wallKind(w)].stc;
const windowKind = o => (o && WINDOW_KINDS[o.glazing]) ? o.glazing : "standard";
const openingStc = o => Number.isFinite(o && o.stc) ? o.stc : (o && o.kind === "door" ? 20 : WINDOW_KINDS[windowKind(o)].stc);

// ---------- drawing ----------
// opts: { zoom, unit, isSel(kind,id), hl:{walls:Set, openings:Set}, labels:true, dims:true }
const Z = o => (o && o.zoom > 0) ? o.zoom : 1;
const selFn = o => (o && typeof o.isSel === "function") ? o.isSel : (()=>false);
const hlHas = (o, kind, id) => !!(o && o.hl && o.hl[kind] && o.hl[kind].has(id));

function roomsSvg(m, o){
  const z = Z(o), isSel = selFn(o); let s = "";
  for(const r of (m.rooms||[])){
    if(!validRoom(m, r)) continue;
    const on = isSel("room", r.id);
    const pts = r.nodes.map(id=>`${m.nodes[id].x*PPF},${m.nodes[id].y*PPF}`).join(" ");
    s += `<polygon points="${pts}" fill="${on?'var(--plan-room-fill-sel)':'var(--plan-room-fill)'}" stroke="${on?'var(--sel)':'none'}" stroke-width="${1.4/z}" stroke-dasharray="${on?`${6/z} ${4/z}`:''}"/>`;
    if(!o || o.labels !== false){
      const c = centroid(m, r.nodes), cx = c.x*PPF, cy = c.y*PPF;
      s += `<text x="${cx}" y="${cy}" text-anchor="middle" font-family="var(--sans)" font-weight="600" fill="var(--plan-label)" font-size="${12/z}">${esc(r.name)}</text>`;
      const A = polyArea(m, r.nodes), occ = typeof occText === "function" ? " · " + occText(A, r) : "";
      s += `<text x="${cx}" y="${cy+14/z}" text-anchor="middle" font-family="var(--mono)" fill="var(--plan-sublabel)" font-size="${10/z}">${areaTxt(A, o && o.unit)}${occ}</text>`;
    }
  }
  return s;
}

function wallsSvg(m, o){
  const z = Z(o), isSel = selFn(o);
  const pieces = [], lines = [];
  for(const w of (m.walls||[])){
    if(!m.nodes[w.a] || !m.nodes[w.b]) continue;
    const kind = wallKind(w);
    if(kind === "construction"){ lines.push(w); continue; }
    const sp = wallSpans(m, w), t = (w.thick||0.5)*PPF;
    const ux = (sp.b.x-sp.a.x)/sp.L, uy = (sp.b.y-sp.a.y)/sp.L, ext = (w.thick||0.5)/2;
    for(const [ta, tb] of sp.solids){
      if((tb-ta)*sp.L < 0.01) continue;
      // extend at corners (not at opening jambs) so walls meet cleanly
      let p = lerp(sp.a, sp.b, ta), q = lerp(sp.a, sp.b, tb);
      if(ta === 0) p = { x:p.x-ux*ext, y:p.y-uy*ext };
      if(tb === 1) q = { x:q.x+ux*ext, y:q.y+uy*ext };
      pieces.push({ w, t, p, q, kind });
    }
  }
  let s = "";
  // construction lines: a thin dash-dot line, no wall body
  for(const w of lines){
    const a = m.nodes[w.a], b = m.nodes[w.b], on = isSel("wall", w.id), hl = hlHas(o, "walls", w.id);
    s += `<line x1="${a.x*PPF}" y1="${a.y*PPF}" x2="${b.x*PPF}" y2="${b.y*PPF}" stroke="${on||hl ? "var(--sel)" : "var(--plan-dim)"}" stroke-width="${(on?2.6:1.6)/z}" stroke-dasharray="${10/z} ${4/z} ${2/z} ${4/z}"/>`;
  }
  for(const k of pieces)        // outline pass (dark edge → double-line look; dashed for false walls)
    s += `<line x1="${k.p.x*PPF}" y1="${k.p.y*PPF}" x2="${k.q.x*PPF}" y2="${k.q.y*PPF}" stroke="var(--ink)" stroke-width="${k.t+2/z}"${k.kind==="false"?` stroke-dasharray="${6/z} ${3.5/z}"`:""}/>`;
  for(const k of pieces){       // fill pass
    const on = isSel("wall", k.w.id), hl = hlHas(o, "walls", k.w.id);
    const fill = k.kind === "sound" ? "var(--plan-wall-sound,#9cc0ec)" : k.kind === "false" ? "var(--plan-wall-false,#efdfbb)" : k.kind === "curtain" ? "var(--plan-wall-curtain,#f0a04b)" : "var(--plan-wall-fill)";
    const col = on ? "var(--sel)" : (hl ? "var(--plan-wall-hl)" : fill);
    s += `<line x1="${k.p.x*PPF}" y1="${k.p.y*PPF}" x2="${k.q.x*PPF}" y2="${k.q.y*PPF}" stroke="${col}" stroke-width="${k.t}"/>`;
    if(k.kind === "curtain")    // a curtain: pleats
      s += `<line x1="${k.p.x*PPF}" y1="${k.p.y*PPF}" x2="${k.q.x*PPF}" y2="${k.q.y*PPF}" stroke="var(--ink)" stroke-width="${k.t*0.9}" stroke-dasharray="${1.2/z} ${2.4/z}" opacity=".35"/>`;
    if(k.kind === "sound")      // insulation: a dashed core line
      s += `<line x1="${k.p.x*PPF}" y1="${k.p.y*PPF}" x2="${k.q.x*PPF}" y2="${k.q.y*PPF}" stroke="var(--ink)" stroke-width="${Math.max(0.8/z, k.t*0.14)}" stroke-dasharray="${3/z} ${2.5/z}" opacity=".5"/>`;
  }
  return s;
}

function openingsSvg(m, o){
  const z = Z(o), isSel = selFn(o); let s = "";
  for(const op of (m.openings||[])){
    const w = m.walls.find(x=>x.id===op.wall); if(!w) continue;
    const [a, b] = wallNodes(m, w); if(!a || !b) continue;
    const L = Math.hypot(b.x-a.x, b.y-a.y) || 1;
    const dir = { x:(b.x-a.x)/L, y:(b.y-a.y)/L }, perp = { x:-dir.y, y:dir.x };
    const cp = { x:lerp(a,b,op.t).x*PPF, y:lerp(a,b,op.t).y*PPF };
    const half = (op.w/2)*PPF, th = (w.thick||0.5)*PPF;
    const on = isSel("opening", op.id) || hlHas(o, "openings", op.id);
    const g1 = { x:cp.x-dir.x*half, y:cp.y-dir.y*half }, g2 = { x:cp.x+dir.x*half, y:cp.y+dir.y*half };
    const jamb = p=>`<line x1="${p.x-perp.x*th/2}" y1="${p.y-perp.y*th/2}" x2="${p.x+perp.x*th/2}" y2="${p.y+perp.y*th/2}" stroke="var(--ink)" stroke-width="${1.2/z}"/>`;
    if(op.kind === "door"){
      const style = op.style || "single", side = op.side || 1, col = on ? "var(--sel)" : "var(--door)";
      const arc = (hx,hy,tx,ty,cx,cy,sweep)=>`<path d="M ${tx} ${ty} A ${Math.hypot(tx-hx,ty-hy)} ${Math.hypot(tx-hx,ty-hy)} 0 0 ${sweep} ${cx} ${cy}" fill="none" stroke="${col}" stroke-width="${1.3/z}" opacity=".85"/>`;
      const leaf = (hx,hy,tx,ty)=>`<line x1="${hx}" y1="${hy}" x2="${tx}" y2="${ty}" stroke="${col}" stroke-width="${2.2/z}"/>`;
      if(style === "sliding"){
        const off = Math.max(2/z, th*0.55)*side, pw = Math.max(2.6/z, th*0.5);
        const P = (p,k)=>({ x:p.x+perp.x*off*k, y:p.y+perp.y*off*k });
        const midA = { x:cp.x+dir.x*half*0.1, y:cp.y+dir.y*half*0.1 }, midB = { x:cp.x-dir.x*half*0.1, y:cp.y-dir.y*half*0.1 };
        const a1=P(g1,1), a2=P(midA,1), b1=P(midB,1.9), b2=P(g2,1.9);
        s += `<line x1="${a1.x}" y1="${a1.y}" x2="${a2.x}" y2="${a2.y}" stroke="${col}" stroke-width="${pw}"/>`;
        s += `<line x1="${b1.x}" y1="${b1.y}" x2="${b2.x}" y2="${b2.y}" stroke="${col}" stroke-width="${pw}"/>`;
      } else if(style === "double"){
        const t1 = { x:g1.x+perp.x*side*half, y:g1.y+perp.y*side*half }, t2 = { x:g2.x+perp.x*side*half, y:g2.y+perp.y*side*half };
        s += arc(g1.x,g1.y,t1.x,t1.y,cp.x,cp.y,side>0?1:0) + leaf(g1.x,g1.y,t1.x,t1.y);
        s += arc(g2.x,g2.y,t2.x,t2.y,cp.x,cp.y,side>0?0:1) + leaf(g2.x,g2.y,t2.x,t2.y);
      } else {
        const hingeAtA = op.hinge !== 1, hinge = hingeAtA ? g1 : g2, closed = hingeAtA ? g2 : g1, wpx = op.w*PPF;
        const tip = { x:hinge.x+perp.x*side*wpx, y:hinge.y+perp.y*side*wpx };
        s += arc(hinge.x,hinge.y,tip.x,tip.y,closed.x,closed.y, hingeAtA?(side>0?1:0):(side>0?0:1)) + leaf(hinge.x,hinge.y,tip.x,tip.y);
      }
      s += jamb(g1) + jamb(g2);
      if(op.exit){   // egress exit tag, on the side opposite the swing
        const ex = cp.x - perp.x*side*(th/2+9/z), ey = cp.y - perp.y*side*(th/2+9/z);
        s += `<text x="${ex}" y="${ey+3/z}" text-anchor="middle" font-family="var(--sans)" font-weight="700" fill="var(--good)" font-size="${8.5/z}">EXIT</text>`;
      }
    } else {
      const col = on ? "var(--sel)" : "var(--window)", gk = windowKind(op);
      const pane = (k, wpx) => { const dx = perp.x*th*k, dy = perp.y*th*k;
        return `<line x1="${g1.x+dx}" y1="${g1.y+dy}" x2="${g2.x+dx}" y2="${g2.y+dy}" stroke="var(--ink)" stroke-width="${wpx}" opacity=".55"/>`; };
      if(gk === "open"){         // unglazed hatch: just the opening and a dashed sill
        s += `<line x1="${g1.x}" y1="${g1.y}" x2="${g2.x}" y2="${g2.y}" stroke="${col}" stroke-width="${Math.max(1.4/z, th*0.18)}" stroke-dasharray="${4/z} ${3/z}"/>`;
      } else {
        s += `<line x1="${g1.x}" y1="${g1.y}" x2="${g2.x}" y2="${g2.y}" stroke="var(--ink)" stroke-width="${th+2/z}"/>`;
        s += `<line x1="${g1.x}" y1="${g1.y}" x2="${g2.x}" y2="${g2.y}" stroke="${col}" stroke-width="${th}"/>`;
        const pw = Math.max(0.8/z, th*(gk === "acoustic" ? 0.16 : 0.1));
        s += gk === "standard" ? pane(0, pw) : pane(-0.2, pw) + pane(0.2, pw);
      }
      s += jamb(g1) + jamb(g2);
    }
    if(on) s += `<circle cx="${cp.x}" cy="${cp.y}" r="${5/z}" fill="none" stroke="var(--sel)" stroke-width="${1.4/z}"/>`;
  }
  return s;
}

function dimsSvg(m, o){
  const z = Z(o); let s = "";
  for(const w of (m.walls||[])){
    const a = m.nodes[w.a], b = m.nodes[w.b]; if(!a || !b) continue;
    const L = dist(a, b); if(L < 0.4) continue;
    const pa = { x:a.x*PPF, y:a.y*PPF }, pb = { x:b.x*PPF, y:b.y*PPF };
    const mx = (pa.x+pb.x)/2, my = (pa.y+pb.y)/2;
    let nx = -(pb.y-pa.y), ny = (pb.x-pa.x); const nl = Math.hypot(nx,ny)||1; nx/=nl; ny/=nl;
    const off = ((w.thick||0.5)*PPF/2) + 11/z, tx = mx+nx*off, ty = my+ny*off;
    let ang = Math.atan2(pb.y-pa.y, pb.x-pa.x)*180/Math.PI; if(ang>90||ang<-90) ang += 180;
    s += `<text x="${tx}" y="${ty}" text-anchor="middle" transform="rotate(${ang} ${tx} ${ty})" font-family="var(--mono)" font-size="${10.5/z}" fill="var(--plan-dim)">${dimText(L, o && o.unit)}${w.fixed ? " 📌" : ""}${w.lockLen ? " 🔒" : ""}${w.lockAng != null ? " ∠🔒" : ""}</text>`;
  }
  return s;
}

function svg(m, o){
  return roomsSvg(m,o) + wallsSvg(m,o) + openingsSvg(m,o) + ((o && o.dims === false) ? "" : dimsSvg(m,o));
}

// Theme variable sets (inline style strings) for the two hosts.
const THEME = {
  paper: "--ink:#33404f;--plan-wall-fill:#c9d2e0;--plan-wall-hl:#a9c3f0;--sel:#2f7bff;--door:#e0913a;--window:#2fa9bd;--good:#2e9e66;--plan-wall-sound:#9cc0ec;--plan-wall-false:#efdfbb;"+
         "--plan-room-fill:rgba(47,123,255,.05);--plan-room-fill-sel:rgba(47,123,255,.12);--plan-label:#5a6478;--plan-sublabel:#8b95a8;--plan-dim:#7a8496;",
  stage: "--ink:#0b0e14;--plan-wall-fill:#c9d2e0;--plan-wall-hl:#a9c3f0;--sel:#5aa9ff;--door:#f0a04a;--window:#4fc3d6;--good:#3ccf86;--plan-wall-sound:#8fb8ea;--plan-wall-false:#e8d3a6;"+
         "--plan-room-fill:rgba(90,169,255,.07);--plan-room-fill-sel:rgba(90,169,255,.16);--plan-label:#e6ecf7;--plan-sublabel:#a9b4c8;--plan-dim:#b7c2d6;"+
         "--sans:ui-sans-serif,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;--mono:ui-monospace,Consolas,monospace;",
};

window.PlanRender = {
  PPF, THEME, svg, roomsSvg, wallsSvg, openingsSvg, dimsSvg,
  roomMembers, wallParents, wallSpans, wallNodes, openingCenter,
  WALL_KINDS, WINDOW_KINDS, wallKind, wallStc, windowKind, openingStc,
  polyArea, centroid, pointInPoly, dimText, areaTxt, validRoom,
};

})();
