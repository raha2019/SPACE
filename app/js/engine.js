"use strict";
/* ==================================================================
   SPACE LAYOUT ENGINE  (v3 re-platform — Phase 1)
   A feet-native, node-graph SVG editor promoted from the standalone
   "SmartDraw" builder. Everything lives in ONE coordinate space (feet):
     • walls / rooms / openings   — shared node graph
     • element instances (tools / amenities) — FREE movable objects.
       These are NOT a separate copy: they are a feet view of the main
       app's element store (defs + state.zones), refreshed from it and
       written straight back through PlanSync, so the engine, the main
       Layout Builder, MOSA and the sims all edit one set of elements.
   Simulations run through the main app's sim pipeline (sim_*.js); the
   engine displays that exact grid through the plan frame.
   Namespaced module: all internals live in this IIFE; DOM ids are
   prefixed "eng-" and queried through the mount root, so nothing
   collides with the existing app. Shares the app's element library
   (allZoneDefs / state.*Elements) and persists to state.engineModel.

   Exposed API (window.Engine):
     mount(rootEl)      build chrome + wire events into rootEl
     render()           redraw
     setTool(name)      select|wall|curve|room|door|window|pan
     place(defId)       enter "drop this element" mode
     getModel()/setModel(m)   feet model in/out
     resetView()        recenter/zoom
   ================================================================== */
(function(){

const PPF = 24;                         // paper px per foot at zoom 1
let uid = 1;
const nid=()=>"en"+(uid++), wI=()=>"ew"+(uid++), oI=()=>"eo"+(uid++), rI=()=>"er"+(uid++), eI=()=>"el"+(uid++);

// ---- feet model ----
const M = {
  nodes:{}, walls:[], openings:[], rooms:[], elements:[],
  tool:"select", sel:null, selSet:[],
  zoom:1, panX:80, panY:80,
  grid:true, snap:true, wallSnap:true, lockAngles:true, gridFt:1, unit:"ft",
  wallThick:0.5, doorW:3, windowW:3, doorStyle:"single", wallType:"wall", windowGlazing:"standard",
  draft:null, curve:null, placingDefId:null,
  palTab:"project", libQ:"", libFam:"all", eqQ:"", eqOpen:{}, placingAsset:null,   // Add drawer: "project" (Equipment) | "library"; asset being placed
  drawerOpen:true,
  cursor:null, hoverSnap:null, drag:null, simOverlay:null,
  layers:{ zones:true, usable:true, seats:false, noise:false, fire:false, fumes:false, coverage:false, water:false },   // element layers drawn on the plan
  hist:[], future:[],
};

let root=null, svg=null, world=null, propsEl=null, drawerEl=null, hintEl=null, stCur=null, stLen=null, stHint=null;
let _mounted=false;

// ============================ geometry ============================
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
function screenToFt(cx,cy){ const r=svg.getBoundingClientRect();
  return { x:((cx-r.left)-M.panX)/(M.zoom*PPF), y:((cy-r.top)-M.panY)/(M.zoom*PPF) }; }
const pxOf=n=>({x:n.x*PPF,y:n.y*PPF});
const tolFt=()=>9/(M.zoom*PPF);
function pointSeg(p,a,b){ const dx=b.x-a.x,dy=b.y-a.y,L2=dx*dx+dy*dy||1e-9;
  let t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L2; t=Math.max(0,Math.min(1,t));
  return { t, d:Math.hypot(p.x-(a.x+dx*t),p.y-(a.y+dy*t)) }; }
// opts.walls: also snap onto the nearest wall (drawing tools), so a new wall can
// start or end on an existing one. That wall is split there when the new one is
// committed, which is how a room gets divided into two.
function snap(pt, opts){
  if(M.snap){
    let best=null,bd=tolFt()*1.6;
    for(const id in M.nodes){ const d=dist(pt,M.nodes[id]); if(d<bd){bd=d;best=id;} }
    if(best) return { x:M.nodes[best].x, y:M.nodes[best].y, node:best };
    if(opts && opts.walls){ const ws=nearWall(pt); if(ws) return ws; }
    const g=M.gridFt; return { x:Math.round(pt.x/g)*g, y:Math.round(pt.y/g)*g };
  }
  if(opts && opts.walls){ const ws=nearWall(pt); if(ws) return ws; }
  return { x:pt.x, y:pt.y };
}
// Nearest wall within reach of pt -> the point on its centre line (rounded to
// the grid along the wall when snapping, so dimensions stay tidy).
function nearWall(pt, reach){
  const base=(reach!=null?reach:tolFt()*1.4); let best=null, bd=Infinity;
  for(const w of M.walls){ const [a,b]=wallNodes(w); if(!a||!b) continue;
    const r=pointSeg(pt,a,b), lim=base+(reach!=null?0:(w.thick||0)/2);
    if(r.d<=lim && r.d<bd){ bd=r.d; best={w,a,b,t:r.t}; } }
  if(!best) return null;
  const {w,a,b}=best, L=dist(a,b)||1e-9; let t=best.t;
  if(M.snap && reach==null){ const g=M.gridFt/L; if(g>0 && g<0.5){ const tg=Math.round(t/g)*g; if(tg>0 && tg<1) t=tg; } }
  t=Math.max(0,Math.min(1,t));
  if(t*L<0.05) return { x:a.x, y:a.y, node:w.a };
  if((1-t)*L<0.05) return { x:b.x, y:b.y, node:w.b };
  const p=lerp(a,b,t);
  return { x:+p.x.toFixed(3), y:+p.y.toFixed(3), wall:w.id };
}
// SNAP ITEMS TO WALLS: put an element flush against the face of the nearest
// wall, turned to line up with it (to the nearest quarter turn), and into the
// corner when a second, crossing wall is also near. Construction lines don't
// count. Returns the walls it snapped to ([] when none). Alt while dragging skips it.
// from (optional): where the item came from (the start of a drag). When it is dropped right onto a
// wall, with its centre inside the wall, it goes back to that side of the wall.
function wallSnap(e, from){
  if(!M.wallSnap || !e) return [];
  const reach=Math.max(tolFt()*2, 1), hits=[];   // within a foot (or ~18 px) of a wall face
  let dir=null;
  // things with a front (a TV, a kiosk, a wall-mounted safety item) turn to face into the room
  const dE=defOf(e.defId), faceOut=!!(dE&&(dE.approachZone||dE.viewZone||dE.elementClass==="amenity"));
  const proj=(r,vx,vy)=>{ const c=Math.cos(r), s=Math.sin(r);   // half-length of the rotated rect along (vx,vy)
    return Math.abs(vx*c+vy*s)*e.w/2 + Math.abs(-vx*s+vy*c)*e.h/2; };
  for(let pass=0; pass<2; pass++){
    let best=null;
    for(const w of M.walls){
      if(PlanRender.wallKind(w)==="construction" || hits.includes(w.id)) continue;
      const [a,b]=wallNodes(w); if(!a||!b) continue;
      const L=dist(a,b); if(L<0.5) continue;
      const ux=(b.x-a.x)/L, uy=(b.y-a.y)/L, nx=-uy, ny=ux;
      if(dir && Math.abs(ux*dir.x+uy*dir.y)>0.5) continue;          // the corner wall must cross the first
      const wDeg=Math.atan2(uy,ux)*180/Math.PI, th=(w.thick||0)/2;
      const sN=(e.x-a.x)*nx+(e.y-a.y)*ny, tU=(e.x-a.x)*ux+(e.y-a.y)*uy;
      // which side of the wall it belongs on: where its centre is, or (centre inside the wall) where it came from
      const sF=from?(from.x-a.x)*nx+(from.y-a.y)*ny:0;
      const side=Math.abs(sN)>th||!from||Math.abs(sF)<1e-6 ? (sN>=0?1:-1) : (sF>=0?1:-1);
      let rot=e.rot||0;
      if(pass===0){ const rel=(((rot-wDeg)%90)+90)%90; rot+= rel>45 ? 90-rel : -rel;      // line up with the wall
        if(faceOut) rot=Math.atan2(side*ny,side*nx)*180/Math.PI-90; }   // front (+y) away from it
      const rr=rot*Math.PI/180, hn=proj(rr,nx,ny), hu=proj(rr,ux,uy);
      if(tU+hu<0.1 || tU-hu>L-0.1) continue;                          // beside the wall, not along it
      const gap=side*sN-th-hn;                                         // < 0: into (or through) the wall
      if(gap>reach || gap<-(2*th+2*hn)) continue;                      // pushed into it, even right through: still snaps back out
      if(!best || Math.abs(gap)<Math.abs(best.gap)) best={ w, gap, side, nx, ny, ux, uy, rot };
    }
    if(!best) break;
    e.rot=+(((best.rot%360)+360)%360).toFixed(2);
    e.x=+(e.x-best.side*best.gap*best.nx).toFixed(3); e.y=+(e.y-best.side*best.gap*best.ny).toFixed(3);
    hits.push(best.w.id); dir={x:best.ux,y:best.uy};
  }
  return hits;
}
// With Shift held the cursor is locked horizontal/vertical from `last`; if that
// line crosses a wall near the cursor, land exactly on the wall.
function orthoOnWall(cur, last){
  const horiz = cur.y===last.y, reach=tolFt()*4; let best=null, bd=reach;
  for(const w of M.walls){ const [a,b]=wallNodes(w); if(!a||!b) continue;
    let x,y,t;
    if(horiz){ if(Math.abs(b.y-a.y)<1e-9) continue; t=(cur.y-a.y)/(b.y-a.y); x=a.x+(b.x-a.x)*t; y=cur.y; }
    else { if(Math.abs(b.x-a.x)<1e-9) continue; t=(cur.x-a.x)/(b.x-a.x); y=a.y+(b.y-a.y)*t; x=cur.x; }
    if(t<=1e-6||t>=1-1e-6) continue;
    const d=Math.hypot(x-cur.x,y-cur.y); if(d<bd){ bd=d; best={x:+x.toFixed(3),y:+y.toFixed(3),wall:w.id}; } }
  return best;
}
function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}

// ============================ units ============================
function dim(feet){
  if(M.unit==="m") return (feet*0.3048).toFixed(2)+" m";
  const ti=Math.round(feet*12), ft=Math.floor(ti/12), inch=ti%12;
  return inch? `${ft}'-${inch}"` : `${ft}'`;
}
function areaTxt(sqft){ return M.unit==="m" ? (sqft*0.092903).toFixed(1)+" m²" : Math.round(sqft)+" sq ft"; }

// ============================ angle lock ============================
// With "Lock angles" on, dragging a wall moves it parallel to itself and
// dragging a corner moves its walls parallel: every neighbouring wall keeps
// its direction and just gets longer or shorter (its far end stays put), so a
// rectangle stays a rectangle. Walls that continue in a straight line (e.g. a
// wall split where a divider meets it) move together as one line.
// Hold Alt while dragging to move freely.
function wallDir(w){ const a=M.nodes[w.a], b=M.nodes[w.b], L=dist(a,b)||1e-9; return {x:(b.x-a.x)/L, y:(b.y-a.y)/L}; }
const _cross=(u,v)=>u.x*v.y-u.y*v.x;
function wallsAtNode(nid){ return M.walls.filter(w=>(w.a===nid||w.b===nid)&&M.nodes[w.a]&&M.nodes[w.b]); }
// The straight line a wall belongs to: the wall and every wall continuing it in line.
function lineChain(w0){
  const d=wallDir(w0), walls=new Set([w0.id]), nodes=new Set([w0.a,w0.b]), stack=[w0.a,w0.b];
  while(stack.length){ const n=stack.pop();
    for(const w of wallsAtNode(n)){ if(walls.has(w.id) || Math.abs(_cross(wallDir(w),d))>0.02) continue;
      walls.add(w.id); const o=w.a===n?w.b:w.a; if(!nodes.has(o)){ nodes.add(o); stack.push(o); } } }
  return { d, walls, nodes:[...nodes] };
}
// For each node of a line: the wall leaving it off the line that is most
// across it (that wall keeps its direction when the line moves).
function chainAnchors(ch){
  const out={};
  for(const id of ch.nodes){ let best=null, bs=0.05; const c=M.nodes[id];
    for(const w of wallsAtNode(id)){ if(ch.walls.has(w.id)) continue; const o=w.a===id?w.b:w.a; if(ch.nodes.includes(o)) continue;
      const L=dist(c,M.nodes[o]); if(L<1e-6) continue; const u={x:(M.nodes[o].x-c.x)/L, y:(M.nodes[o].y-c.y)/L};
      const sn=Math.abs(_cross(u,ch.d)); if(sn>bs){ bs=sn; best={o,u}; } }
    if(best) out[id]=best; }
  return out;
}
// Move a line sideways by s ft (along its normal), sliding each of its nodes
// along its anchor wall.
function moveLine(ch, s){
  const n={x:-ch.d.y, y:ch.d.x}, anch=chainAnchors(ch), p0=M.nodes[ch.nodes[0]];
  const P={x:p0.x+n.x*s, y:p0.y+n.y*s}, next={};
  for(const id of ch.nodes){ const c=M.nodes[id], a=anch[id];
    if(a){ const A=M.nodes[a.o], den=_cross(ch.d,a.u), t=_cross({x:A.x-P.x,y:A.y-P.y},a.u)/den;
      next[id]={x:P.x+ch.d.x*t, y:P.y+ch.d.y*t}; }
    else next[id]={x:c.x+n.x*s, y:c.y+n.y*s}; }
  for(const id in next){ M.nodes[id].x=+next[id].x.toFixed(4); M.nodes[id].y=+next[id].y.toFixed(4); }
}
// Direction of a wall as seen on the plan: 0° = pointing right, 90° = up.
const dirDeg=(from,to)=>{ let d=-Math.atan2(to.y-from.y,to.x-from.x)*180/Math.PI; if(d<0) d+=360; return d; };
// A wall turns / stretches around the end with more walls attached (its "pivot").
function wallPivot(w){ return wallsAtNode(w.b).length>wallsAtNode(w.a).length ? w.b : w.a; }
function setWallDirLen(w, deg, len){
  const pv=wallPivot(w), fr=pv===w.a?w.b:w.a, P=M.nodes[pv], F=M.nodes[fr];
  const L=len!=null?len:dist(P,F), a=-deg*Math.PI/180;
  F.x=+(P.x+Math.cos(a)*L).toFixed(4); F.y=+(P.y+Math.sin(a)*L).toFixed(4);
}
// Angle (0–180°) between two walls that meet at node n.
function angleAt(n,w1,w2){ const N=M.nodes[n], o1=M.nodes[w1.a===n?w1.b:w1.a], o2=M.nodes[w2.a===n?w2.b:w2.a];
  const u={x:o1.x-N.x,y:o1.y-N.y}, v={x:o2.x-N.x,y:o2.y-N.y};
  return Math.acos(Math.max(-1,Math.min(1,(u.x*v.x+u.y*v.y)/((Math.hypot(u.x,u.y)||1)*(Math.hypot(v.x,v.y)||1)))))*180/Math.PI; }
// Set the angle between `fixed` and `moving` at node n: `moving` swings around n
// (keeping its length and the side it's on).
function setAngleAt(n,fixed,moving,deg){
  const N=M.nodes[n], of=M.nodes[fixed.a===n?fixed.b:fixed.a], omId=moving.a===n?moving.b:moving.a, om=M.nodes[omId];
  const u={x:of.x-N.x,y:of.y-N.y}, v={x:om.x-N.x,y:om.y-N.y}, L=Math.hypot(v.x,v.y);
  const side=_cross(u,v)>=0?1:-1, base=Math.atan2(u.y,u.x), a=base+side*deg*Math.PI/180;
  om.x=+(N.x+Math.cos(a)*L).toFixed(4); om.y=+(N.y+Math.sin(a)*L).toFixed(4);
}
function wallShortLabel(w,n){ const o=M.nodes[w.a===n?w.b:w.a], N=M.nodes[n]; const d=dirDeg(N,o);
  const compass=["right","up-right","up","up-left","left","down-left","down","down-right"][Math.round(d/45)%8];
  return `${wallLabel(w)} going ${compass} · ${dim(wallLenFt(w))}`; }
function saveNodes(){ const o={}; for(const id in M.nodes) o[id]={x:M.nodes[id].x,y:M.nodes[id].y}; return o; }
function loadNodes(o){ for(const id in o) if(M.nodes[id]){ M.nodes[id].x=o[id].x; M.nodes[id].y=o[id].y; } }
// Distinct lines through a node (collinear walls count once).
function linesAtNode(nid){
  const out=[];
  for(const w of wallsAtNode(nid)){ if(out.some(ch=>ch.walls.has(w.id))) continue; out.push(lineChain(w)); }
  return out;
}
// Locked drag of a wall line: total offset D (ft) from where the drag started.
function lockedWallMove(drag, D){
  loadNodes(drag.orig);
  const ch=drag.chain, n={x:-ch.d.y, y:ch.d.x};
  if(!drag.anchored){ // a free-standing line just translates
    let dx=D.x, dy=D.y; if(M.snap){ dx=Math.round(dx/M.gridFt)*M.gridFt; dy=Math.round(dy/M.gridFt)*M.gridFt; }
    ch.nodes.forEach(id=>{ M.nodes[id].x=drag.orig[id].x+dx; M.nodes[id].y=drag.orig[id].y+dy; }); return; }
  let sN=D.x*n.x+D.y*n.y; if(M.snap) sN=Math.round(sN/M.gridFt)*M.gridFt;
  moveLine(ch, sN);
}
// Locked drag of a corner to target T.
function lockedNodeMove(drag, T){
  loadNodes(drag.orig);
  const id=drag.id, C0=drag.orig[id], lines=drag.lines;
  if(lines.length===1){ const d=lines[0].d, k=(T.x-C0.x)*d.x+(T.y-C0.y)*d.y;
    M.nodes[id].x=C0.x+d.x*k; M.nodes[id].y=C0.y+d.y*k; return; }     // slide along its only wall line
  for(const ch of lines.slice(0,2)){ const c=M.nodes[id], n={x:-ch.d.y, y:ch.d.x};
    moveLine(ch, (T.x-c.x)*n.x+(T.y-c.y)*n.y); }
}
function loadLockPref(){ try{ const v=localStorage.getItem("space.engLockAngles"); if(v!=null) M.lockAngles=v==="1"; }catch(e){} }
function saveLockPref(){ try{ localStorage.setItem("space.engLockAngles", M.lockAngles?"1":"0"); }catch(e){} }

// ============================ history ============================
function snapshot(){ return JSON.stringify({nodes:M.nodes,walls:M.walls,openings:M.openings,rooms:M.rooms,uid,
  store: STORE() ? PlanSync.storeSnapshot() : null, elements: STORE() ? null : M.elements}); }
function restore(s){ const o=JSON.parse(s); M.nodes=o.nodes;M.walls=o.walls;M.openings=o.openings;M.rooms=o.rooms;uid=o.uid; M.sel=null;M.selSet=[];
  if(o.store && STORE()) PlanSync.storeRestore(o.store); else if(o.elements) M.elements=o.elements;
  refreshEls(); }
let _commitTimer=false;
function commit(){ M.hist.push(snapshot()); if(M.hist.length>100)M.hist.shift(); M.future.length=0; syncUndo(); }
function commitOnce(){ if(!_commitTimer){commit();_commitTimer=true;setTimeout(()=>_commitTimer=false,400);} }
function undo(){ if(!M.hist.length)return; M.future.push(snapshot()); restore(M.hist.pop()); render(); persist(); syncUndo(); }
function redo(){ if(!M.future.length)return; M.hist.push(snapshot()); restore(M.future.pop()); render(); persist(); syncUndo(); }
function syncUndo(){ const u=q("undoBtn"),r=q("redoBtn"); if(u)u.disabled=!M.hist.length; if(r)r.disabled=!M.future.length; }

// ============================ model ops ============================
function addNodeAt(pt){ if(pt.node) return pt.node; const id=nid(); M.nodes[id]={x:+pt.x.toFixed(3),y:+pt.y.toFixed(3)}; return id; }
function addWall(aId,bId){ if(aId===bId)return null;
  if(M.walls.some(w=>(w.a===aId&&w.b===bId)||(w.a===bId&&w.b===aId)))return null;
  const w={id:wI(),a:aId,b:bId,thick:M.wallThick}; if(M.wallType&&M.wallType!=="wall") w.type=M.wallType;
  M.walls.push(w); return w; }
function wallNodes(w){ return [M.nodes[w.a],M.nodes[w.b]]; }
// Split a wall at pt (on or very near it) -> the node id there. The first half
// keeps the wall's id; doors/windows stay where they are; every room whose
// outline runs along the wall gets the new corner, so it still closes.
function splitWallAt(wallId, pt){
  const w=M.walls.find(x=>x.id===wallId); if(!w) return null;
  const [a,b]=wallNodes(w); if(!a||!b) return null;
  const L=dist(a,b)||1e-9, ts=pointSeg(pt,a,b).t;
  if(ts*L<0.05) return w.a; if((1-ts)*L<0.05) return w.b;
  const n=nid(), p=lerp(a,b,ts); M.nodes[n]={x:+p.x.toFixed(3),y:+p.y.toFixed(3)};
  const oldB=w.b, w2={...w, id:wI(), a:n, b:oldB}; w.b=n;
  if(w.lockLen){ w.lockLen=true; w2.lockLen=true; }   // each half keeps its own length
  M.walls.splice(M.walls.indexOf(w)+1,0,w2);
  for(const o of M.openings){ if(o.wall!==w.id) continue;
    if(o.t<ts) o.t=o.t/ts; else { o.wall=w2.id; o.t=(o.t-ts)/(1-ts); } }
  for(const r of M.rooms){ const k=r.nodes.length;
    for(let i=0;i<k;i++){ const u=r.nodes[i], v=r.nodes[(i+1)%k];
      if((u===w.a&&v===oldB)||(u===oldB&&v===w.a)){ r.nodes.splice(i+1,0,n); break; } } }
  return n;
}
function hitNodeAt(p,tol){ for(const id in M.nodes) if(dist(p,M.nodes[id])<=tol) return id; return null; }
// The node for a drafted point: an existing corner, a new corner on an existing
// wall (split there), or a free new corner.
function nodeForPt(p){
  if(p.node && M.nodes[p.node]) return p.node;
  const hit=hitNodeAt(p,0.02); if(hit) return hit;
  if(p.wall){ // look the wall up again: an earlier point of the same draft may have split it
    const ws=nearWall(p,0.06); if(ws){ if(ws.node) return ws.node; const id=splitWallAt(ws.wall,p); if(id) return id; } }
  return addNodeAt({x:p.x,y:p.y});
}
function onPolyEdge(p,pts){ for(let i=0;i<pts.length;i++) if(pointSeg(p,pts[i],pts[(i+1)%pts.length]).d<=0.05) return true; return false; }
function nextRoomName(){ const used=new Set(M.rooms.map(r=>r.name)); let k=M.rooms.length+1; while(used.has("Room "+k)) k++; return "Room "+k; }
// A wall chain (node ids) that runs from one corner of a room to another
// through the room's inside divides it into two rooms. Returns the new room or null.
function splitRoomsAlong(chain){
  if(!chain || chain.length<2) return null;
  const s=chain[0], e=chain[chain.length-1]; if(s===e) return null;
  for(const r of M.rooms){
    const i=r.nodes.indexOf(s), j=r.nodes.indexOf(e); if(i<0||j<0) continue;
    const poly=r.nodes.map(id=>M.nodes[id]);
    const inside=chain.slice(1).every((id,k)=>{ const m=lerp(M.nodes[chain[k]],M.nodes[id],0.5); return pointInPoly(m,poly) && !onPolyEdge(m,poly); })
      && chain.slice(1,-1).every(id=>!r.nodes.includes(id));
    if(!inside) continue;
    const n=r.nodes.length, walk=(from,to)=>{ const out=[]; for(let k=from;;k=(k+1)%n){ out.push(r.nodes[k]); if(k===to) break; } return out; };
    const mid=chain.slice(1,-1);
    const A=walk(i,j).concat(mid.slice().reverse()), B=walk(j,i).concat(mid);
    const aA=polyArea(A), aB=polyArea(B); if(aA<1||aB<1) continue;
    const big=aA>=aB?A:B, small=aA>=aB?B:A;
    r.nodes=big;
    const nr={id:rI(),nodes:small,name:nextRoomName()}; M.rooms.push(nr);
    return nr;
  }
  return null;
}
// Commit a drafted wall chain: join its points to existing corners / walls,
// then split any room it runs across. Returns {ids, room}.
function commitChain(pts){
  const ids=pts.map(p=>nodeForPt(p));
  for(let i=1;i<ids.length;i++) addWall(ids[i-1],ids[i]);
  return { ids, room:M.wallType==="construction" ? null : splitRoomsAlong(ids) };   // a construction line (a guide) doesn't split a room
}
function wallLenFt(w){ const [a,b]=wallNodes(w); return dist(a,b); }
// WALL LOCKS. A wall can have its length locked (w.lockLen), its direction locked
// (w.lockAng) and / or be fixed in place (w.fixed: both its corners stay put, so the
// walls around it adjust instead). The value that is kept is the wall as it stood
// when the drag (or edit) began — so a lock never freezes the plan, and unlocking
// takes effect at once. A corner being dragged slides along what its locks allow;
// any other change that would alter a locked wall is held back.
const wallAngRad=w=>{ const [a,b]=wallNodes(w); return Math.atan2(b.y-a.y,b.x-a.x); };
const isLocked=w=>!!(w&&(w.lockLen||w.lockAng!=null||w.fixed));
const hasLocks=()=>M.walls.some(isLocked)||Object.values(M.nodes).some(n=>n&&n.fixed);
// A corner that can't move: fixed itself, or a corner of a fixed wall.
const nodeFixed=id=>!!((M.nodes[id]&&M.nodes[id].fixed)||M.walls.some(w=>w.fixed&&(w.a===id||w.b===id)));
// The locked walls and fixed corners as they are now (the reference a change is checked against).
function lockBase(){
  const walls={}, fixedNodes={};
  for(const w of M.walls){ if(!isLocked(w)) continue; const [a,b]=wallNodes(w); if(!a||!b) continue;
    walls[w.id]={len:dist(a,b),ang:Math.atan2(b.y-a.y,b.x-a.x)};
    if(w.fixed) for(const n of [w.a,w.b]) fixedNodes[n]={x:M.nodes[n].x,y:M.nodes[n].y}; }
  for(const id in M.nodes) if(M.nodes[id]&&M.nodes[id].fixed) fixedNodes[id]={x:M.nodes[id].x,y:M.nodes[id].y};
  return { walls, fixedNodes };
}
// Do the locks still hold against a reference (skip: a wall whose own value is being set)?
function locksHoldFrom(base, skip){
  for(const n in base.fixedNodes){ const p=M.nodes[n], q=base.fixedNodes[n]; if(p&&Math.hypot(p.x-q.x,p.y-q.y)>0.005) return false; }
  for(const w of M.walls){ const r=base.walls[w.id]; if(!r||w.id===skip) continue; const [a,b]=wallNodes(w); if(!a||!b) continue;
    if(w.lockLen && Math.abs(dist(a,b)-r.len)>0.02) return false;
    if(w.lockAng!=null){ let d=Math.abs((((Math.atan2(b.y-a.y,b.x-a.x)-r.ang)%Math.PI)+Math.PI)%Math.PI); d=Math.min(d,Math.PI-d); if(d>0.004) return false; } }
  return true;
}
// Where corner n may go, nearest to T, given the locked walls that meet there.
function projectLocked(n,T){
  const base=(M.drag&&M.drag.base)||lockBase();
  if(base.fixedNodes[n]) return { x:base.fixedNodes[n].x, y:base.fixedNodes[n].y };   // a corner of a fixed wall stays
  const cons=[];
  for(const w of M.walls){ if((w.a!==n&&w.b!==n)||!base.walls[w.id]) continue; const o=M.nodes[w.a===n?w.b:w.a]; if(!o) continue; const r=base.walls[w.id];
    if(w.lockAng!=null) cons.push({kind:"line",o,u:{x:Math.cos(r.ang),y:Math.sin(r.ang)}});
    if(w.lockLen) cons.push({kind:"circle",o,r:r.len}); }
  if(!cons.length) return {x:T.x,y:T.y};
  let p={x:T.x,y:T.y};
  for(let it=0;it<40;it++) for(const c of cons){
    if(c.kind==="line"){ const t=(p.x-c.o.x)*c.u.x+(p.y-c.o.y)*c.u.y; p={x:c.o.x+c.u.x*t,y:c.o.y+c.u.y*t}; }
    else { const dx=p.x-c.o.x, dy=p.y-c.o.y, L=Math.hypot(dx,dy)||1e-9; p={x:c.o.x+dx/L*c.r,y:c.o.y+dy/L*c.r}; } }
  return {x:+p.x.toFixed(3),y:+p.y.toFixed(3)};
}
// Move corner n to T and carry the locked walls with it: a wall with both length and angle
// locked moves as one piece; angle locked: its far end slides so the wall stays parallel;
// length locked: its far end follows on a circle. Their far corners pass it on to their own
// locked walls. Unlocked walls just stretch. Returns false (and moves nothing) if a fixed
// corner would have to move.
function solveCornerMove(n,T){ return solveMoves({[n]:T}); }
// seeds: { cornerId: {x,y} } moved together; skipId: a wall not to propagate through (the one dragged).
function solveMoves(seeds, skipId){
  const pos={}, N=M.nodes, queue=[], seen=new Set();
  for(const id in seeds){ if(!N[id]) continue; const t=seeds[id];
    if(nodeFixed(id) && Math.hypot(t.x-N[id].x,t.y-N[id].y)>1e-6) return false;
    pos[id]={x:t.x,y:t.y}; queue.push(id); seen.add(id); }
  while(queue.length){
    const u=queue.shift(), pu=pos[u], u0=N[u];
    for(const w of M.walls){
      if(w.id===skipId||(w.a!==u&&w.b!==u)||(!w.lockLen&&w.lockAng==null&&!w.fixed)) continue;
      const o=w.a===u?w.b:w.a, o0=N[o]; if(!o0||seen.has(o)) continue;
      const dx=o0.x-u0.x, dy=o0.y-u0.y, L=Math.hypot(dx,dy)||1e-9;
      let po;
      if(w.lockLen&&w.lockAng!=null) po={x:pu.x+dx,y:pu.y+dy};                       // rigid
      else if(w.lockAng!=null){ const d={x:dx/L,y:dy/L}, t=(o0.x-pu.x)*d.x+(o0.y-pu.y)*d.y; po={x:pu.x+d.x*t,y:pu.y+d.y*t}; }   // stays parallel
      else if(w.lockLen){ const ex=o0.x-pu.x, ey=o0.y-pu.y, l=Math.hypot(ex,ey)||1e-9; po={x:pu.x+ex/l*L,y:pu.y+ey/l*L}; }      // same length
      else po={x:o0.x,y:o0.y};
      if(Math.hypot(po.x-o0.x,po.y-o0.y)<1e-6) continue;                                    // its far end needn't move
      if(nodeFixed(o)) return false;
      pos[o]=po; seen.add(o); queue.push(o);
    }
  }
  for(const id in pos){ N[id].x=+pos[id].x.toFixed(4); N[id].y=+pos[id].y.toFixed(4); }
  return true;
}
// Dragging a wall that has a fixed corner, or locks around it:
//  • both corners fixed → it stays;
//  • one corner fixed → it swings round that corner (and stretches, unless its length is locked;
//    with its angle locked it can only stretch along its line); the point you grabbed follows the pointer;
//  • no fixed corner → it moves with the pointer;
// and in every case the locked walls at its corners come along (solveMoves).
function wallLockedDrag(ft){
  const w=M.walls.find(x=>x.id===M.drag.id); if(!w) return;
  const N=M.nodes, a0=M.drag.orig[w.a], b0=M.drag.orig[w.b], fa=nodeFixed(w.a), fb=nodeFixed(w.b);
  let T={x:ft.x,y:ft.y}; if(M.snap){ T={x:Math.round(T.x/M.gridFt)*M.gridFt, y:Math.round(T.y/M.gridFt)*M.gridFt}; }
  const warn=msg=>{ if(!M.drag.lockWarned){ M.drag.lockWarned=true; flash(msg); } };
  if(fa&&fb){ warn("Both corners of this wall are fixed: unfix one to move it."); return; }
  let seeds;
  if(fa||fb){
    const P=fa?a0:b0, F=fa?w.b:w.a, F0=fa?b0:a0, L0=Math.hypot(F0.x-P.x,F0.y-P.y)||1e-9;
    const g=Math.max(0.15, fa?M.drag.grabT:1-M.drag.grabT);                 // where along the wall (from the fixed corner) you grabbed it
    let dx=T.x-P.x, dy=T.y-P.y, d=Math.hypot(dx,dy); if(d<1e-6) return;
    let ux=dx/d, uy=dy/d, L=w.lockLen?L0:d/g;
    if(w.lockAng!=null){ ux=(F0.x-P.x)/L0; uy=(F0.y-P.y)/L0; const along=(T.x-P.x)*ux+(T.y-P.y)*uy; L=w.lockLen?L0:Math.max(0.25,along/g); }
    seeds={[F]:{x:P.x+ux*L,y:P.y+uy*L}};
  } else {
    let dx=T.x-M.drag.start.x, dy=T.y-M.drag.start.y; if(M.snap){ dx=Math.round(dx/M.gridFt)*M.gridFt; dy=Math.round(dy/M.gridFt)*M.gridFt; }
    seeds={[w.a]:{x:a0.x+dx,y:a0.y+dy},[w.b]:{x:b0.x+dx,y:b0.y+dy}};
  }
  if(!solveMoves(seeds, w.id)){ loadNodes(M.drag.good||M.drag.orig); warn("A fixed corner or wall holds that move back: unfix it to move this wall."); }
}
// Does corner n touch anything locked (a locked / fixed wall, or it is fixed)?
const touchesLocks=n=>nodeFixed(n)||M.walls.some(w=>(w.a===n||w.b===n)&&isLocked(w));
// After a drag step: keep it if the locks still hold (against the walls at the drag's start),
// else go back to the last good step.
function holdLocks(){
  if(!M.drag||!hasLocks()) return;
  if(!M.drag.base){ M.drag.base=lockBase(); }
  if(locksHoldFrom(M.drag.base)){ M.drag.good=saveNodes(); return; }
  const g=M.drag.good||M.drag.orig; if(g) loadNodes(g);
  if(!M.drag.lockWarned){ M.drag.lockWarned=true; flash("A locked or fixed wall holds that move back. Unlock it (the lock icons in its panel), or drag along what the lock allows."); }
}
function polyArea(ids){ let a=0; for(let i=0;i<ids.length;i++){const p=M.nodes[ids[i]],q=M.nodes[ids[(i+1)%ids.length]]; a+=p.x*q.y-q.x*p.y;} return Math.abs(a)/2; }
function centroid(ids){ let x=0,y=0; ids.forEach(i=>{x+=M.nodes[i].x;y+=M.nodes[i].y;}); return {x:x/ids.length,y:y/ids.length}; }
function pruneNodes(){ const used=new Set(); M.walls.forEach(w=>{used.add(w.a);used.add(w.b);}); M.rooms.forEach(r=>r.nodes.forEach(id=>used.add(id)));
  for(const id in M.nodes) if(!used.has(id)) delete M.nodes[id]; }
// Two walls meeting in a straight line at node n, with the same type and
// thickness → merge them into one (doors/windows keep their place) and drop
// the junction from rooms. Returns true if merged.
function healJunction(n){
  if(!M.nodes[n]) return false;
  const ws=wallsAtNode(n); if(ws.length!==2) return false;
  const [w1,w2]=ws;
  if((w1.type||"wall")!==(w2.type||"wall") || Math.abs((w1.thick||0.5)-(w2.thick||0.5))>1e-6 || (w1.stc??null)!==(w2.stc??null)) return false;
  const o1=w1.a===n?w1.b:w1.a, o2=w2.a===n?w2.b:w2.a, N=M.nodes[n], P=M.nodes[o1], Q=M.nodes[o2];
  const u={x:P.x-N.x,y:P.y-N.y}, v={x:Q.x-N.x,y:Q.y-N.y}, lu=Math.hypot(u.x,u.y)||1, lv=Math.hypot(v.x,v.y)||1;
  if(Math.abs(_cross(u,v))/(lu*lv)>0.02 || (u.x*v.x+u.y*v.y)>0) return false;           // not a straight continuation
  const ops=M.openings.filter(o=>o.wall===w1.id||o.wall===w2.id).map(o=>({o,c:openingCenterFt(o)}));
  if(w1.a===n) w1.a=o2; else w1.b=o2;
  M.walls=M.walls.filter(w=>w!==w2);
  const [A,B]=wallNodes(w1);
  for(const {o,c} of ops){ o.wall=w1.id; o.t=pointSeg(c,A,B).t; }
  for(const r of M.rooms) r.nodes=r.nodes.filter(id=>id!==n);
  delete M.nodes[n];
  return true;
}
// A wall that was the only boundary between two rooms → those rooms become one
// again (the bigger keeps its name). Undoes "split a room with a wall".
function mergeRoomsAcross(w){
  const has=(r,a,b)=>{ const k=r.nodes.length; for(let i=0;i<k;i++){ const p=r.nodes[i], q=r.nodes[(i+1)%k]; if((p===a&&q===b)||(p===b&&q===a)) return true; } return false; };
  const rs=M.rooms.filter(r=>has(r,w.a,w.b)); if(rs.length!==2) return null;
  const walkFrom=(r,from,to,avoid)=>{ const k=r.nodes.length, i0=r.nodes.indexOf(from);
    const nxt=r.nodes[(i0+1)%k], dir=(nxt===avoid)?-1:1, out=[];
    for(let j=0;j<=k;j++){ const id=r.nodes[((i0+dir*j)%k+k)%k]; out.push(id); if(id===to) break; } return out; };
  const [R1,R2]=rs, p1=walkFrom(R1,w.b,w.a,w.a), p2=walkFrom(R2,w.a,w.b,w.b);   // b…a around R1, a…b around R2
  const ring=p1.concat(p2.slice(1,-1));
  if(new Set(ring).size!==ring.length || ring.length<3) return null;
  const keep=polyArea(R1.nodes)>=polyArea(R2.nodes)?R1:R2, drop=keep===R1?R2:R1;
  keep.nodes=ring; M.rooms=M.rooms.filter(r=>r!==drop);
  return keep;
}
function deleteSel(){
  let set = M.selSet.length ? M.selSet.slice() : (M.sel?[M.sel]:[]);
  if(M.layoutLocked){ const n=set.length; set=set.filter(s=>s.kind==="element"&&!(M.elements.find(e=>e.id===s.id)||{}).floor);
    if(set.length<n) flash("The room layout is locked: only equipment was removed. <b>Unlock</b> it (left rail) to change walls, rooms, doors or windows."); }
  if(!set.length) return; commit();
  const nodeIds=new Set(),wallIds=new Set(),openIds=new Set(),roomIds=new Set(),elIds=new Set();
  const bucket={node:nodeIds,wall:wallIds,opening:openIds,room:roomIds,element:elIds};
  set.forEach(s=>{ if(bucket[s.kind]) bucket[s.kind].add(s.id); });
  // a selected corner in the middle of a straight wall is dissolved, not deleted with its rooms
  for(const id of [...nodeIds]) if(healJunction(id)) nodeIds.delete(id);
  // walls removed → merge the rooms they divided, then heal the junctions they leave
  const ends=new Set(), merged=[];
  for(const w of M.walls.filter(w=>wallIds.has(w.id))){ ends.add(w.a); ends.add(w.b); const r=mergeRoomsAcross(w); if(r) merged.push(r); }
  M.walls    = M.walls.filter(w=>!wallIds.has(w.id) && !nodeIds.has(w.a) && !nodeIds.has(w.b));
  M.rooms    = M.rooms.filter(r=>!roomIds.has(r.id) && !r.nodes.some(id=>nodeIds.has(id)));
  M.openings = M.openings.filter(o=>!openIds.has(o.id) && M.walls.some(w=>w.id===o.wall));
  // a workstation item goes from every copy of the station (changes apply to all copies)
  let twinN=0;
  const wholeWs=new Set(window.Workstations?Object.values(state.workstations||{}).filter(ws=>{ const L=wsOnPlan(ws); return L.length&&L.every(d=>elIds.has(d.id)); }).map(ws=>ws.id):[]);
  if(window.Workstations) for(const id of [...elIds]){ const ws0=Workstations.of(id); if(ws0&&wholeWs.has(ws0.id)) continue;   // deleting a whole station leaves its copies alone
    for(const t of Workstations.twins(id)) if(!elIds.has(t.id)&&state.zones[t.id]&&state.zones[t.id].included!==false){ elIds.add(t.id); twinN++; } }
  if(window.Workstations) elIds.forEach(id=>{ const d=defOf(id); if(d&&d.ws) delete d.ws; });
  if(window.Workstations) Object.values(state.workstations||{}).forEach(ws=>Workstations.tidy(ws));
  if(twinN) setTimeout(()=>flash(`Also removed the same item from ${twinN===1?"the other copy":twinN+" other copies"} of the workstation. Ctrl+Z undoes it.`),0);
  // equipment-list items come off the plan but stay on the list ("to place")
  const offList=[];
  if(STORE()) elIds.forEach(id=>{ const d=defOf(id); if(window.Boe&&d&&Boe.isItemDef(d)){ Boe.takeOff(id); offList.push(d); } else PlanSync.removeElement(id); });
  else M.elements = M.elements.filter(e=>!elIds.has(e.id));
  refreshEls();
  if(offList.length) setTimeout(()=>flash(`Took ${offList.length>1?offList.length+" items":"<b>"+esc(offList[0].label)+"</b>"} off the plan; ${offList.length>1?"they stay":"it stays"} on the equipment list (Equipment tab → To place). To remove ${offList.length>1?"them":"it"} for good, use <b>Delete from the project</b> in the item's panel.`),0);
  nodeIds.forEach(id=>delete M.nodes[id]);
  ends.forEach(id=>{ if(!nodeIds.has(id)) healJunction(id); });
  pruneNodes(); M.sel=null; M.selSet=[];
  if(merged.length===1 && M.rooms.includes(merged[0])){ setSel({kind:"room",id:merged[0].id}); flash(`Removed the wall; <b>${esc(merged[0].name)}</b> is one room again.`); }
  render(); persist();
}

// ROOM LAYOUT LOCK: walls, corners, rooms, doors and windows are one layer. Locked, they
// can't be picked, dragged, deleted or drawn on, so arranging equipment never moves them.
// Saved with each floor plan (engineModel.layoutLocked).
function setLayoutLock(on){
  M.layoutLocked=!!on;
  if(on){ if(RAIL_BUILD.some(r=>r[0]===M.tool)){ M.tool="select"; M.draft=null; M.curve=null; }
    M.selSet=M.selSet.filter(s=>s.kind==="element"); if(M.sel&&M.sel.kind!=="element") M.sel=null; }
  syncLock(); syncTool(); render(); persist();
  flash(on?"Room layout <b>locked</b>: walls, rooms, doors and windows stay put while you arrange equipment.":"Room layout <b>unlocked</b>: walls, rooms, doors and windows can be edited again.");
}
function syncUnitUi(){ const sg=q("unitSeg"); if(!sg) return;
  sg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x.dataset.unit===M.unit)); const l=q("unitLbl"); if(l) l.textContent=M.unit;
  const g=q("gridSize"); if(g) g.value=M.unit==="m"?(M.gridFt*0.3048).toFixed(2):+M.gridFt.toFixed(2); }
function syncLock(){
  const on=!!M.layoutLocked, b=q("lockBtn");
  if(b){ b.classList.toggle("locked",on); b.setAttribute("aria-pressed",on); b.title=on?"The room layout is locked. With nothing selected, click to unlock it":"Lock: with something selected, lock or unlock it; with nothing selected, lock the room layout or all equipment";
    const l=b.querySelector(".lbl"); if(l) l.textContent=on?"Locked":"Lock"; }
  if(root) root.querySelectorAll("#eng-buildGrp .tool").forEach(t=>{ if(!t.dataset.title) t.dataset.title=t.title; t.disabled=on; t.title=on?"The room layout is locked (unlock it with Lock on the left)":t.dataset.title; });
  const c=q("layoutLockChk"); if(c) c.checked=on;
}

// Duplicate the selected machines / furniture / safety items: each copy goes just to the
// right of its original (snapped to a wall if it lands against one) and is selected.
function duplicateSel(){
  const els=selectedElements().filter(e=>!e.structural&&!e.floor);
  if(!els.length){ flash("Select an item on the plan (a machine, table or safety item), then <b>Duplicate</b>."); return; }
  if(!STORE()) return;
  commit();
  // a whole workstation selected → copy the station (an item picked inside a station copies just that item)
  const WSm=window.Workstations, ids0=new Set(els.map(e=>e.id)), one=stationSel();
  const stns=WSm?(one?[one]:[...new Set(els.map(e=>WSm.of(e.id)).filter(ws=>ws&&M.selSet.length>1&&wsOnPlan(ws).every(d=>ids0.has(d.id))))]):[];
  if(stns.length){ const made=[], copies=[]; for(const ws of stns){ const r=WSm.duplicate(ws); if(r){ made.push(...r.made.map(d=>d.id)); copies.push(r.ws); } }
    refreshEls(); M.selSet=made.map(id=>({kind:"element",id})); M.sel=M.selSet.length===1?M.selSet[0]:null; M.wsSel=null; M.wsIn=null;
    if(copies.length===1) selectStation(copies[0]); render(); persist();
    const t=WSm.typeOf(stns[0]); flash(`Duplicated the workstation <b>${esc(t?t.name:"")}</b> (${made.length} item${made.length>1?"s":""}): the copy is to the right; drag it into place. The copies stay in step.`); return; }
  const bw=e=>{ const r=(e.rot||0)*Math.PI/180; return Math.abs(Math.cos(r))*e.w+Math.abs(Math.sin(r))*e.h; };
  const x1=Math.min(...els.map(e=>e.x-bw(e)/2)), x2=Math.max(...els.map(e=>e.x+bw(e)/2)), dx=+(x2-x1+0.5).toFixed(3);
  const made=[];
  for(const e of els){
    const id=PlanSync.placeDef(e.defId,{x:e.x+dx,y:e.y},{w:e.w,h:e.h,rot:e.rot||0}); if(!id) continue;
    made.push(id);
  }
  refreshEls();
  M.selSet=made.map(id=>({kind:"element",id})); M.sel=M.selSet[0]||null;
  render(); persist();
  flash(`Duplicated ${made.length>1?made.length+" items":"<b>"+esc((defOf(made[0])||{}).label||"the item")+"</b>"}: the copy is to the right; drag it into place.`);
}

// selection helpers
function isSel(kind,id){ return (M.sel&&M.sel.kind===kind&&M.sel.id===id) || M.selSet.some(s=>s.kind===kind&&s.id===id); }
function setSel(sel){ M.sel=sel||null; M.selSet=sel?[sel]:[];
  // WORKSTATIONS select as a group (selectStation); picking one of its items on purpose
  // (double-click, the panel's list, Show on the plan) goes "into" the station: M.wsIn.
  M.wsSel=null; { const ws=sel&&sel.kind==="element"&&window.Workstations?Workstations.of(sel.id):null; M.wsIn=ws?ws.id:null; }
  if(sel&&sel.kind==="room") M.lastRoom=sel.id;   // "the room you're working on" (Element Builder's default filter)
  else if(sel&&sel.kind==="element"&&window.Boe){ const d=defOf(sel.id), st=d&&Boe.status(d); if(st&&st.planRoom) M.lastRoom=st.planRoom.id; } }
function selectedNodeIds(){ const set=new Set(); if(M.layoutLocked) return set; for(const s of M.selSet){
  if(s.kind==="node") set.add(s.id);
  else if(s.kind==="wall"){ const w=M.walls.find(x=>x.id===s.id); if(w){set.add(w.a);set.add(w.b);} }
  else if(s.kind==="room"){ const r=M.rooms.find(x=>x.id===s.id); if(r)r.nodes.forEach(id=>set.add(id)); } }
  return set; }
function selectedElements(){ return M.selSet.filter(s=>s.kind==="element").map(s=>M.elements.find(e=>e.id===s.id)).filter(Boolean); }
// A workstation's items on this floor plan.
function wsOnPlan(ws){ return window.Workstations&&ws?Workstations.members(ws).filter(d=>M.elements.some(e=>e.id===d.id)):[]; }
// Select a whole workstation (its panel is the station's, not one item's).
function selectStation(ws){ if(!ws) return; const L=wsOnPlan(ws); if(!L.length) return;
  M.selSet=L.map(d=>({kind:"element",id:d.id})); M.sel=M.selSet.length===1?M.selSet[0]:null; M.wsSel=ws.id; M.wsIn=null; }
// The workstation selected as a whole, or null.
function stationSel(){ if(!M.wsSel||!window.Workstations) return null; const ws=Workstations.get(M.wsSel); if(!ws){ M.wsSel=null; return null; }
  const ids=new Set(wsOnPlan(ws).map(d=>d.id)), sel=M.selSet.filter(s=>s.kind==="element");
  if(!ids.size||sel.length!==ids.size||sel.length!==M.selSet.length||!sel.every(s=>ids.has(s.id))){ M.wsSel=null; return null; }
  return ws; }
function marqueeSelect(x1,y1,x2,y2){ const inR=p=>p&&p.x>=x1&&p.x<=x2&&p.y>=y1&&p.y<=y2; const out=[];
  if(M.layoutLocked){ for(const e of M.elements) if(!e.floor && !e.structural && inR({x:e.x,y:e.y})) out.push({kind:"element",id:e.id}); return out; }
  for(const id in M.nodes) if(inR(M.nodes[id])) out.push({kind:"node",id});
  for(const w of M.walls){ const[a,b]=wallNodes(w); if(inR(a)&&inR(b)) out.push({kind:"wall",id:w.id}); }
  for(const o of M.openings){ const c=openingCenterFt(o); if(inR(c)) out.push({kind:"opening",id:o.id}); }
  for(const r of M.rooms){ if(r.nodes.every(id=>M.nodes[id]) && inR(centroid(r.nodes))) out.push({kind:"room",id:r.id}); }
  for(const e of M.elements){ if(inR({x:e.x,y:e.y})) out.push({kind:"element",id:e.id}); }
  return out; }

// ============================ element library / instances ============================
// Tools & amenities live in the main app's store (defs + zones). M.elements is
// a feet view of it, rebuilt from the store; every edit is written back.
function STORE(){ return !!(window.PlanSync && typeof state!=="undefined" && typeof allZoneDefs==="function"); }
function refreshEls(){ if(STORE()) M.elements = PlanSync.elements(); }
// An item edited in its panel: a station's anchor brings the station along; copies follow.
function wsEdited(id){ if(!window.Workstations||!Workstations.of(id)) return; const ws=Workstations.of(id);
  if(ws.anchor===id) Workstations.follow(id); refreshEls(); wsSync([id]); refreshEls(); }
function saveEl(e){ if(STORE() && e) PlanSync.writeElement(e); }
function libDefs(){
  // tools + amenities from the app's shared library (structural is the node graph)
  if(typeof allZoneDefs==="function"){
    return allZoneDefs().filter(d=>d && d.elementClass!=="structural");
  }
  const out=[];
  if(typeof state!=="undefined"){
    (state.customElements||[]).forEach(d=>out.push(d));
    (state.amenityElements||[]).forEach(d=>out.push(d));
  }
  return out;
}
function defOf(id){
  if(typeof allZoneDefs==="function"){ const d=allZoneDefs().find(x=>x.id===id); if(d)return d; }
  const pools=[state.customElements,state.amenityElements,state.structuralElements,(typeof ZONE_DEFS!=="undefined"?ZONE_DEFS:[])];
  for(const p of pools){ if(!p)continue; const d=p.find(x=>x.id===id); if(d)return d; }
  return null;
}
function _toFtVal(v,unit){ if(!Number.isFinite(v))return null; return unit==="m"? v/0.3048 : v; }
function defaultSizeFt(def){
  let w=_toFtVal(def&&def.wReal, (def&&def.realUnit)||"ft");
  let h=_toFtVal(def&&def.hReal, (def&&def.realUnit)||"ft");
  if(!(w>0)) w=4; if(!(h>0)) h=3;
  return { w:+w.toFixed(2), h:+h.toFixed(2) };
}
function placeElementAt(defId, ptFt){
  const def=defOf(defId); if(!def) return null;
  const sz=defaultSizeFt(def);
  const inst={ id:eI(), defId, cls:def.elementClass||"tool",
    x:+ptFt.x.toFixed(3), y:+ptFt.y.toFixed(3), w:sz.w, h:sz.h, rot:0, activeUse:false };
  commit();
  if(STORE()){ const id=PlanSync.placeDef(defId,{x:inst.x,y:inst.y},{w:inst.w,h:inst.h,rot:0}); refreshEls(); return M.elements.find(e=>e.id===id)||null; }
  M.elements.push(inst); return inst;
}
// Place a library asset: it becomes an element definition in the project
// (values prefilled from the library) and is placed at its real size.
function placeAssetAt(asset, ptFt){
  if(!STORE() || !window.AssetLibrary) return null;
  commit();
  const def=AssetLibrary.addToProject(asset);
  const id=PlanSync.placeDef(def.id,{x:+ptFt.x.toFixed(3),y:+ptFt.y.toFixed(3)},{w:asset.widthFt,h:asset.depthFt,rot:0});
  refreshEls(); return M.elements.find(e=>e.id===id)||null;
}
function stopPlacing(){ M.placingDefId=null; M.placingAsset=null; }
// point-in-rotated-rect test for an element instance (feet)
function _ptInInst(p,e){
  const ang=-(e.rot||0)*Math.PI/180, dx=p.x-e.x, dy=p.y-e.y;
  const lx=dx*Math.cos(ang)-dy*Math.sin(ang), ly=dx*Math.sin(ang)+dy*Math.cos(ang);
  return Math.abs(lx)<=e.w/2 && Math.abs(ly)<=e.h/2;
}
// Tables / shelves draw first, so the items on them are drawn (and picked) on top.
function drawOrder(){ const surf=e=>{ const d=defOf(e.defId); return d&&isSurfaceDef(d)?0:(d&&isChairDef(d)?1:2); }; return M.elements.slice().sort((a,b)=>surf(a)-surf(b)); }
function hitElement(pt){ const L=drawOrder(); for(let i=L.length-1;i>=0;i--){ const e=L[i]; if(!e.floor && _ptInInst(pt,e)) return e.id; } return null; }
// What moves with an item being dragged: what's on it, and (for a workstation's
// main table / shelf, its anchor) the rest of the station.
function dragRiders(e){ const out=ridersOf(e); const ws=window.Workstations&&Workstations.of(e.id);
  if(ws&&ws.anchor===e.id){ const ids=new Set(Workstations.members(ws).map(d=>d.id)); for(const o of M.elements) if(o!==e&&ids.has(o.id)&&!o.locked&&!out.includes(o)) out.push(o); }
  return out; }
// After items of a workstation changed: record its arrangement and lay out its copies.
function wsSync(ids){ if(!window.Workstations) return 0; let n=0; const seen=new Set();
  for(const id of ids){ const ws=Workstations.of(id); if(!ws||seen.has(ws.id)) continue; seen.add(ws.id); n+=Workstations.changed(id); }
  if(n){ refreshEls(); const ws=Workstations.get([...seen][0]), k=ws?Workstations.stations(ws.type).length-1:0;
    if(k>0) flash(`Matched ${k===1?"the other copy":"the "+k+" other copies"} of <b>${esc(ws?(Workstations.typeOf(ws)||{}).name:"the workstation")}</b>. To change only this one, pick <b>Only this one</b> in its panel.`); }
  return n; }
// Benchtop items whose centre sits on this table / shelf (they move with it).
function ridersOf(e){ const d=defOf(e.defId); if(!d||!isSurfaceDef(d)) return [];
  return M.elements.filter(o=>{ if(o===e||o.locked) return false; const od=defOf(o.defId); return od&&od.benchtop&&!od.surface&&_ptInInst({x:o.x,y:o.y},e); }); }
// A floor/area from outside the engine is grabbed by its centre label (a click
// elsewhere inside it still starts a marquee), the same rule as engine rooms.
function hitFloor(pt){ for(let i=M.elements.length-1;i>=0;i--){ const e=M.elements[i];
  if(e.floor && dist(pt,{x:e.x,y:e.y})<Math.max(2.2,tolFt()*9) && _ptInInst(pt,e)) return e.id; } return null; }

// ============================ hit testing (walls/rooms/openings) ============================
function hitNode(pt){ let best=null,bd=tolFt()*1.5; for(const id in M.nodes){const d=dist(pt,M.nodes[id]); if(d<bd){bd=d;best=id;}} return best; }
function hitOpening(pt){ let best=null,bd=tolFt()*2; for(const o of M.openings){const c=openingCenterFt(o); if(!c)continue; const d=dist(pt,c); if(d<bd){bd=d;best=o.id;}} return best; }
function hitWall(pt){ let best=null,bd=tolFt()+M.wallThick/2; for(const w of M.walls){const [a,b]=wallNodes(w); const r=pointSeg(pt,a,b); if(r.d<Math.max(bd,w.thick/2+tolFt())){bd=r.d;best=w.id;}} return best; }
function hitRoom(pt){ for(let i=M.rooms.length-1;i>=0;i--){ const r=M.rooms[i]; if(!r.nodes.every(id=>M.nodes[id]))continue;
  const c=centroid(r.nodes); if(dist(pt,c)<Math.max(1.8,tolFt()*8) && pointInPoly(pt,r.nodes.map(id=>M.nodes[id]))) return r.id; } return null; }
function pointInPoly(p,pts){ let inside=false; for(let i=0,j=pts.length-1;i<pts.length;j=i++){const xi=pts[i].x,yi=pts[i].y,xj=pts[j].x,yj=pts[j].y; if(((yi>p.y)!==(yj>p.y))&&(p.x<(xj-xi)*(p.y-yi)/((yj-yi)||1e-9)+xi)) inside=!inside;} return inside; }
function openingCenterFt(o){ const w=M.walls.find(x=>x.id===o.wall); if(!w)return null; const [a,b]=wallNodes(w); return lerp(a,b,o.t); }

// ============================ rendering ============================
// Pointer moves fire far more often than the screen refreshes; coalesce them
// into at most one render per animation frame.
let _rafPending=false;
function requestRender(){
  if(_rafPending) return;
  _rafPending=true;
  requestAnimationFrame(()=>{ if(_rafPending){ _rafPending=false; render(); } });
}
function render(){
  refreshEls();
  if(!svg) return;
  _rafPending=false;
  syncTheme();
  const W=svg.clientWidth, H=svg.clientHeight;
  M.walls=M.walls.filter(w=>M.nodes[w.a]&&M.nodes[w.b]);
  M.rooms=M.rooms.filter(r=>r.nodes.length>=3 && r.nodes.every(id=>M.nodes[id]));
  M.openings=M.openings.filter(o=>M.walls.some(w=>w.id===o.wall));
  const xf=`translate(${M.panX} ${M.panY}) scale(${M.zoom})`;
  world.setAttribute("transform",xf);
  renderUnder(xf);                    // paper + calibrated floor-plan image (persistent layer)
  let out="";
  if(M.grid){
    const g=M.gridFt*PPF;
    const x0=Math.floor((-M.panX/M.zoom)/g)-1, x1=Math.ceil((W-M.panX)/M.zoom/g)+1;
    const y0=Math.floor((-M.panY/M.zoom)/g)-1, y1=Math.ceil((H-M.panY)/M.zoom/g)+1;
    const sw=1/M.zoom, swM=1.4/M.zoom;
    for(let i=x0;i<=x1;i++){ const major=i%5===0; out+=`<line x1="${i*g}" y1="${y0*g}" x2="${i*g}" y2="${y1*g}" stroke="${major?'var(--grid-maj)':'var(--grid-min)'}" stroke-width="${major?swM:sw}"/>`; }
    for(let j=y0;j<=y1;j++){ const major=j%5===0; out+=`<line x1="${x0*g}" y1="${j*g}" x2="${x1*g}" y2="${j*g}" stroke="${major?'var(--grid-maj)':'var(--grid-min)'}" stroke-width="${major?swM:sw}"/>`; }
  }
  // rooms / walls / doors / windows via the shared PlanRender (identical in the
  // main Layout Builder). Elements sit between rooms and walls so walls read on top.
  const ro=planOpts();
  out+=PlanRender.roomsSvg(M,ro);
  out+=layersSvg();                    // element layers (work zones, reach rings) under the element bodies
  for(const e of drawOrder()) out+=elementSvg(e);
  out+=wsOverlaySvg();
  out+=PlanRender.wallsSvg(M,ro)+PlanRender.openingsSvg(M,ro)+PlanRender.dimsSvg(M,ro);
  if(M.draft&&M.draft.pts.length) out+=draftSvg();
  if(M.curve) out+=curvePreviewSvg();
  // room rect / marquee previews
  if(M.drag&&M.drag.kind==="roomrect"&&M.drag.cur){ const a=M.drag.start,b=M.drag.cur;
    out+=`<rect x="${Math.min(a.x,b.x)*PPF}" y="${Math.min(a.y,b.y)*PPF}" width="${Math.abs(a.x-b.x)*PPF}" height="${Math.abs(a.y-b.y)*PPF}" fill="rgba(47,123,255,.08)" stroke="var(--sel)" stroke-width="${1.5/M.zoom}" stroke-dasharray="${6/M.zoom} ${4/M.zoom}"/>`; }
  if(M.drag&&M.drag.kind==="marquee"&&M.drag.cur){ const a=M.drag.start,b=M.drag.cur;
    out+=`<rect x="${Math.min(a.x,b.x)*PPF}" y="${Math.min(a.y,b.y)*PPF}" width="${Math.abs(a.x-b.x)*PPF}" height="${Math.abs(a.y-b.y)*PPF}" fill="rgba(47,123,255,.06)" stroke="var(--sel)" stroke-width="${1/M.zoom}" stroke-dasharray="${4/M.zoom} ${3/M.zoom}"/>`; }
  // node handles
  const showHandles = M.tool==="select";
  for(const id in M.nodes){ const p=pxOf(M.nodes[id]); const on=isSel("node",id);
    if(M.nodes[id].fixed){ const r=(on?6:4.6)/M.zoom; out+=`<rect x="${p.x-r}" y="${p.y-r}" width="${2*r}" height="${2*r}" rx="${1.5/M.zoom}" fill="#e8a83b" stroke="${on?'var(--sel)':'#8a5a14'}" stroke-width="${1.4/M.zoom}"><title>Fixed corner</title></rect>`; continue; }
    if(showHandles||on) out+=`<circle cx="${p.x}" cy="${p.y}" r="${(on?5:3.2)/M.zoom}" fill="${on?'var(--sel)':'#fff'}" stroke="var(--sel)" stroke-width="${1.4/M.zoom}"/>`; }
  if(M.hoverSnap){ const p=pxOf(M.hoverSnap);
    out+= M.hoverSnap.onWall    // joins an existing wall / corner
      ? `<rect x="${p.x-5/M.zoom}" y="${p.y-5/M.zoom}" width="${10/M.zoom}" height="${10/M.zoom}" fill="rgba(46,158,102,.18)" stroke="var(--good)" stroke-width="${1.6/M.zoom}"/>`
      : `<circle cx="${p.x}" cy="${p.y}" r="${5/M.zoom}" fill="none" stroke="var(--accent)" stroke-width="${1.4/M.zoom}"/>`; }
  world.innerHTML=out;
  paintOverlay();
  // The properties panel doesn't change mid-drag; rebuilding its inputs on
  // every pointer move was wasted work (onUp re-renders to refresh it).
  if(!M.drag && !M._keepProps) renderProps();
  renderHint();
}
/* Sim heatmap overlay — a canvas aligned to the SVG viewport so it pans/zooms
   with the drawing. The grid is turned into an image ONCE per sim run
   (setOverlay); each render just draws that image scaled to the current view
   instead of one fillRect per cell. ov = {cols,rows,resX,resY,x0,y0,buf}
   in feet, buf = packed colors (simRGBA). */
function paintOverlay(){
  const cv=q("overlay"); if(!cv) return;
  const box=cv.parentElement.getBoundingClientRect();
  const cw=Math.max(1,Math.round(box.width)), ch=Math.max(1,Math.round(box.height));
  if(cv.width!==cw||cv.height!==ch){ cv.width=cw; cv.height=ch; }
  const ctx=cv.getContext("2d"); ctx.clearRect(0,0,cw,ch);
  const ov=M.simOverlay; if(!ov||!ov.canvas) return;
  const s=PPF*M.zoom, rx=(ov.resX||ov.res), ry=(ov.resY||ov.res);
  ctx.save(); ctx.imageSmoothingEnabled=false;
  ctx.drawImage(ov.canvas, M.panX+ov.x0*s, M.panY+ov.y0*s, ov.cols*rx*s, ov.rows*ry*s);
  ctx.restore();
}
function setOverlay(ov){
  if(ov && ov.buf && !ov.canvas && typeof simCellsToCanvas==="function") ov.canvas=simCellsToCanvas(ov.cols, ov.rows, ov.buf);
  M.simOverlay=ov; paintOverlay();
}
function clearOverlay(){ M.simOverlay=null; const cv=q("overlay"); if(cv){ const ctx=cv.getContext("2d"); ctx.clearRect(0,0,cv.width,cv.height); } }
function setSimOut(html){ const o=q("simOut"); if(o){ o.innerHTML=html||""; o.hidden=!html; } }

// ---- simulations: ONE pipeline ----
// The buttons run the main app's sims (sim_*.js) on the shared store, then
// show that exact grid here, mapped from stage units to engine feet through
// the plan frame. The main sims already scope their paint to the rooms, so
// the main stage and the engine show the same heatmap, cell for cell.
function simGridToOverlay(g, fr){
  return { cols:g.cols, rows:g.rows, resX:g.rx*fr.wFt/g.wU, resY:g.ry*fr.hFt/g.hU, x0:fr.ox, y0:fr.oy,
           buf:new Uint32Array(g.buf) };      // own copy: the overlay caches a canvas from it
}
const simRow=(k,v,cls)=>`<div class="r"><span>${k}</span><b class="${cls||""}">${v}</b></div>`;
function simSummary(k,r){
  const u=(state.scale&&state.scale.unit)||"ft", pct=(a,b)=>b>0?(a/b*100).toFixed(1)+"%":"0%";
  let h=`<div style="font-weight:600;margin-bottom:4px">${({ada:"ADA clearance",egress:"Egress",noise:"Noise (expected level)",fire:"Fire safety",fumes:"Fumes"})[k]||k}</div>`;
  if(k==="ada"){ const c=r.corr||{}, nd=(r.doors||[]).length;
    h+=simRow("Corridor fails", c.fail+" ("+pct(c.fail,c.free)+")", c.fail>0?"bad":"good");
    h+=simRow("Marginal", c.marginal, c.marginal>0?"warn":"good");
    h+=simRow("Narrow doors", nd, nd>0?"warn":"good"); }
  else if(k==="egress"){ const ec=r.exitCap||{}, lim=(typeof NFPA_MAX_TRAVEL_DISTANCE_FT!=="undefined")?NFPA_MAX_TRAVEL_DISTANCE_FT:200;
    const dl=(typeof NFPA_MAX_DEAD_END_FT!=="undefined")?NFPA_MAX_DEAD_END_FT:20;
    h+=simRow("Exits", ec.exitCount, ec.exitCount>0?"good":"bad");
    h+=simRow("Max travel", (r.maxTravel||0).toFixed(0)+" "+u, r.maxTravel>lim?"bad":"good");
    h+=simRow("Occupant load", r.occupants, "");
    h+=simRow("Exit capacity", ec.capacity, ec.capacity>=r.occupants?"good":"warn");
    h+=simRow("Dead-end", (r.deadEnd||0).toFixed(0)+" "+u, r.deadEnd>dl?"warn":"good"); }
  else if(k==="noise"){
    h+=simRow("Sources", r.sources!=null?r.sources:"—", "");
    h+=simRow("Max", (r.maxDb||0).toFixed(0)+" dBA", r.pelCells>0?"bad":(r.actionCells>0?"warn":"good"));
    h+=simRow("Mean", (r.meanDb||0).toFixed(0)+" dBA", "");
    h+=simRow("≥ action level", pct(r.actionCells,r.totalCells), r.actionCells>0?"warn":"good");
    h+=simRow("≥ PEL", pct(r.pelCells,r.totalCells), r.pelCells>0?"bad":"good"); }
  else if(k==="fire"){
    h+=simRow("Extinguishers", r.count, r.count>0?"good":"bad");
    h+=simRow("Flammable tools", r.tools, r.tools>0?"warn":"good");
    h+=simRow("Uncovered", r.beyond, r.beyond>0?"warn":"good");
    if(r.worst) h+=simRow("Highest exposure", esc(r.worst.label)+(r.worst.covered?" (covered)":" (none)"), r.worst.covered?"good":"bad"); }
  else if(k==="fumes"){
    h+=simRow("Fume sources", r.sources, r.sources>0?"warn":"good");
    h+=simRow("Hoods / exhaust", r.hoods, r.hoods>0?"good":(r.sources>0?"warn":"good"));
    h+=simRow("Uncaptured", r.uncovered, r.uncovered>0?"warn":"good");
    if(r.worst) h+=simRow("Strongest plume", esc(r.worst.label)+(r.worst.captured?" (captured)":" (uncaptured)"), r.worst.captured?"good":"bad"); }
  return h;
}
function runSim(k){
  if(typeof runSingleSim!=="function" || typeof SIM_CANVAS_IDS==="undefined" || typeof _simLastGrid==="undefined" || typeof _simResultCache==="undefined"){
    setSimOut("<span class='bad'>Simulation module not loaded.</span>"); return false; }
  if(window.PlanSync) PlanSync.sync({render:false});          // structure current before the run
  const fr=window.PlanSync && PlanSync.frame();
  if(!fr){ clearOverlay(); M.simKind=null; setSimOut("<span class='warn'>Nothing to simulate yet.</span> Draw walls or place elements first."); return false; }
  const cid=SIM_CANVAS_IDS[k]; delete _simLastGrid[cid]; _simResultCache[k]=null;
  let err=null; try{ runSingleSim(k); }catch(ex){ err=ex; }
  const res=_simResultCache[k], g=_simLastGrid[cid];
  M.simKind=k;
  if(err || !res){ clearOverlay();
    const msg = err ? (err.message||String(err)) : ((document.getElementById("simResults")||{}).innerText||"No result.");
    setSimOut("<span class='bad'>"+esc(String(msg).trim().slice(0,300))+"</span>"); return false; }
  if(g && !g.stretched && g.wU>0 && g.hU>0) setOverlay(simGridToOverlay(g,fr)); else clearOverlay();
  setSimOut(simSummary(k,res));
  return true;
}
// Keep the shown heatmap current while editing (sims are fast; debounced).
let _simRerun=null;
function scheduleSimRerun(){ if(!M.simKind) return; clearTimeout(_simRerun); _simRerun=setTimeout(()=>{ if(M.simKind && _mounted) runSim(M.simKind); },350); }
function elementSvg(inst){
  const def=defOf(inst.defId); const on=isSel("element",inst.id);
  const cxp=inst.x*PPF, cyp=inst.y*PPF, wp=inst.w*PPF, hp=inst.h*PPF, rot=inst.rot||0;
  // structure from outside the engine: floors faint + dashed, walls/blockers solid grey
  const furn=def&&isFurnitureDef(def)?def.subtype:null, burn=furn&&(def.variableAttrs&&def.variableAttrs.flammability||0)>=2;
  const FF={table:'rgba(196,160,110,.28)',shelf:'rgba(150,160,178,.30)',cart:'rgba(170,176,190,.26)',cabinet:'rgba(120,128,142,.38)',chair:'rgba(110,120,140,.30)'};
  const fill = on?'rgba(47,123,255,.20)':(inst.floor?'rgba(90,140,220,.06)':(inst.structural?'rgba(91,100,117,.55)':(furn?(FF[furn]||FF.table):'rgba(120,140,170,.16)')));
  const stroke = on?'var(--sel)':(inst.floor?'#8aa4cc':(inst.structural?'#5b6475':(burn?'#e0913a':(furn==='table'?'#a8845a':(def&&def.color?def.color:'#7c8aa8')))));
  let s=`<g transform="rotate(${rot} ${cxp} ${cyp})">`;
  const sh=def&&def.shapes&&def.shapes[0];
  if(sh&&sh.type==="polygon"&&Array.isArray(sh.points)){
    const pts=sh.points.map(p=>`${(inst.x-inst.w/2+p.x/100*inst.w)*PPF},${(inst.y-inst.h/2+p.y/100*inst.h)*PPF}`).join(" ");
    s+=`<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${1.6/M.zoom}"/>`;
  } else if((sh&&(sh.type==="ellipse"||sh.type==="circle"))||furn==="chair"){
    s+=`<ellipse cx="${cxp}" cy="${cyp}" rx="${wp/2}" ry="${hp/2}" fill="${fill}" stroke="${stroke}" stroke-width="${1.6/M.zoom}"/>`;
  } else {
    s+=`<rect x="${cxp-wp/2}" y="${cyp-hp/2}" width="${wp}" height="${hp}" rx="${2.5/M.zoom}" fill="${fill}" stroke="${stroke}" stroke-width="${1.6/M.zoom}"/>`;
  }
  if(furn==="shelf"){   // shelf boards along the long side
    const lw=wp>=hp, n=2; for(let k=1;k<=n;k++){ const f=k/(n+1);
      s+=lw?`<line x1="${cxp-wp/2}" y1="${cyp-hp/2+hp*f}" x2="${cxp+wp/2}" y2="${cyp-hp/2+hp*f}" stroke="${stroke}" stroke-width="${0.9/M.zoom}" opacity=".6"/>`
           :`<line x1="${cxp-wp/2+wp*f}" y1="${cyp-hp/2}" x2="${cxp-wp/2+wp*f}" y2="${cyp+hp/2}" stroke="${stroke}" stroke-width="${0.9/M.zoom}" opacity=".6"/>`; } }
  s+=`</g>`;
  if(inst.floor) s=s.replace(/stroke-width="([\d.]+)"/g,(m,w)=>`stroke-width="${w}" stroke-dasharray="${6/M.zoom} ${4/M.zoom}"`);
  const label=def?(def.short||def.label||inst.defId):inst.defId;
  const big=inst.floor, thin=inst.structural&&!inst.floor&&Math.min(inst.w,inst.h)<2.5;
  // a table carrying items: its name along the top edge, clear of the items' names
  const ty=(def&&isSurfaceDef(def)&&ridersOf(inst).length)?cyp-Math.min(wp,hp)/2+10/M.zoom:cyp+3/M.zoom;
  if(!thin) s+=`<text x="${cxp}" y="${ty}" text-anchor="middle" font-family="var(--sans)" font-size="${(big?12.5:10.5)/M.zoom}" fill="${inst.structural&&!big?'#eef2f8':'var(--el-label)'}" font-weight="600" pointer-events="none">${esc(label)}</text>`;
  if(inst.locked){ const lx=cxp+wp/2-7/M.zoom, ly=cyp-hp/2+8/M.zoom;
    s+=`<g transform="translate(${lx} ${ly}) scale(${1/M.zoom})" pointer-events="none"><circle r="7" fill="#fff" stroke="#c7cfdb"/><path d="M-3.5 -0.5h7v5h-7z M-2 -0.5v-2a2 2 0 0 1 4 0v2" fill="none" stroke="#5b6475" stroke-width="1.2"/></g>`; }
  if(on){ s+=`<circle cx="${cxp}" cy="${cyp}" r="${4/M.zoom}" fill="none" stroke="var(--sel)" stroke-width="${1.2/M.zoom}"/>`; }
  return s;
}

// The plan follows the page theme like the main stage (plan_sync.js › stageTheme):
// dark page → the stage's dark plan colours; light page → the paper palette.
function syncTheme(){ if(!svg||!window.PlanRender) return; const th=document.documentElement.dataset.theme==="dark"?"stage":"paper";
  if(svg.dataset.th!==th){ svg.setAttribute("style",PlanRender.THEME[th]); svg.dataset.th=th; } }

// ============================ element layers ============================
// What each element brings to the layout, drawn on the plan under the element
// bodies: the work zones defined in the Element Builder (operator, maintenance,
// material loading, kickback) and reach rings for noise, fire hazard, fumes and
// safety-item coverage. Geometry and radii match the scoring / simulations:
// zone offsets and sizes are % of the element's footprint, rotating with it;
// rings use the same constants as sim_noise / sim_fire / sim_fumes.
const LAYER_DEFS=[
  ["zones","Work zones","operator · maintenance · material · kickback · activity · kiosk approach · display view","#3aa776"],
  ["usable","Usable zones","where people stand or sit to use each table, shelf and cabinet","#28aaaa"],
  ["seats","Chair seats","the table each chair sits at; loose chairs ringed in amber","#7a5cc7"],
  ["noise","Noise ≥ 85 dBA","where hearing protection is needed (inverse-square from the tool's dBA at 1 m)","#8a5cf6"],
  ["fire","Fire hazard reach","6 ft + 6 ft per flammability point","#e0663a"],
  ["fumes","Fumes reach","7 ft + 8 ft per fume level; hoods show their capture radius","#b58a00"],
  ["coverage","Safety coverage","extinguisher / eyewash / first-aid reach","#2f7bff"],
  ["water","Water & leaks","leak reach of waterjets and other wet machines (3 ft + 3 ft per level); floor drains","#2f9bd1"],
];
function loadLayers(){ try{ const o=JSON.parse(localStorage.getItem("space.engLayers")||"null"); if(o&&typeof o==="object") for(const k in M.layers) if(typeof o[k]==="boolean") M.layers[k]=o[k]; }catch(e){} }
function saveLayers(){ try{ localStorage.setItem("space.engLayers",JSON.stringify(M.layers)); }catch(e){} }
const _unitFt=v=>((typeof state!=="undefined"&&state.scale&&state.scale.unit==="m")? v/0.3048 : v);   // sims work in the plan unit
function _num(...vs){ for(const v of vs) if(Number.isFinite(v)) return v; return null; }
function _zoneList(arr, legacy){ return Array.isArray(arr)&&arr.length ? arr : (legacy&&legacy.type&&legacy.type!=="none" ? [legacy] : []); }
// Distance (ft) from o along unit direction d to the first solid wall span, capped.
function rayToWallFt(o, d, cap){
  let best=cap;
  for(const w of M.walls){ if(!M.nodes[w.a]||!M.nodes[w.b]||PlanRender.wallKind(w)==="construction") continue;
    const sp=PlanRender.wallSpans(M,w);
    for(const [ta,tb] of sp.solids){ const p=lerp(sp.a,sp.b,ta), q=lerp(sp.a,sp.b,tb);
      const ex=q.x-p.x, ey=q.y-p.y, den=d.x*ey-d.y*ex; if(Math.abs(den)<1e-9) continue;
      const t=((p.x-o.x)*ey-(p.y-o.y)*ex)/den, u=((p.x-o.x)*d.y-(p.y-o.y)*d.x)/den;
      if(t>1e-3 && u>=0 && u<=1 && t<best) best=t; } }
  return best;
}
function ringSvg(c, rFt, col, label){
  if(!(rFt>0)) return "";
  const cx=c.x*PPF, cy=c.y*PPF, r=rFt*PPF;
  let s=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" fill-opacity=".07" stroke="${col}" stroke-opacity=".75" stroke-width="${1.3/M.zoom}" stroke-dasharray="${5/M.zoom} ${3/M.zoom}"/>`;
  if(label) s+=`<text x="${cx}" y="${cy-r-3/M.zoom}" text-anchor="middle" font-family="var(--mono)" font-size="${9.5/M.zoom}" fill="${col}" pointer-events="none">${esc(label)}</text>`;
  return s;
}
function elementLayersSvg(inst){
  const def=defOf(inst.defId); if(!def || inst.structural || inst.floor) return "";
  const L=M.layers, c={x:inst.x,y:inst.y}, W=inst.w, H=inst.h, rot=inst.rot||0, rr=rot*Math.PI/180;
  const cosR=Math.cos(rr), sinR=Math.sin(rr), va=def.variableAttrs||{};
  const toWorld=(lx,ly)=>({ x:c.x+lx*cosR-ly*sinR, y:c.y+lx*sinR+ly*cosR });
  let s="";
  const furn=isFurnitureDef(def);
  if(L.zones||(L.usable&&furn)){
    const axis=(def.principalAxis&&def.principalAxis.angle)||0, axR=axis*Math.PI/180;
    const off=z=>{ let ox=z.offsetX, oy=z.offsetY;
      if(ox===undefined && z.offset!==undefined){ ox=Math.cos(axR)*z.offset; oy=Math.sin(axR)*z.offset; }
      return { x:(ox||0)/100*W, y:(oy||0)/100*H }; };
    const sty={ op:["#3aa776",".16"], us:["#28aaaa",".14"], mt:["#5b8def",".12"], mat:["#e8a83b",".14"], kb:["#e5484d",".14"] };
    const area=(z,k)=>{ if(!z||z.type==="none"||z.type==="vector") return "";
      const [col,fo]=sty[k], o=off(z), p=toWorld(o.x,o.y), px=p.x*PPF, py=p.y*PPF;
      const a=`fill="${col}" fill-opacity="${fo}" stroke="${col}" stroke-opacity=".85" stroke-width="${1.2/M.zoom}" stroke-dasharray="${4/M.zoom} ${3/M.zoom}"`;
      if(z.type==="radius"){ const r=(z.radius||15)/100; return `<ellipse cx="${px}" cy="${py}" rx="${r*W*PPF}" ry="${r*H*PPF}" transform="rotate(${rot} ${px} ${py})" ${a}/>`; }
      if(z.type==="shape"){ const w=(z.w||20)/100*W*PPF, h=(z.h||15)/100*H*PPF;
        return `<rect x="${px-w/2}" y="${py-h/2}" width="${w}" height="${h}" transform="rotate(${rot+axis} ${px} ${py})" ${a}/>`; }
      return ""; };
    const cone=(v,k)=>{ if(!v||v.type!=="vector") return "";
      const [col]=sty[k], o=off(v), p0=toWorld(o.x,o.y), spread=(v.angleSpread!==undefined?v.angleSpread:12)*Math.PI/180;
      const ctr=(axis+(v.angle||0)+rot)*Math.PI/180, N=9, pts=[`${p0.x*PPF},${p0.y*PPF}`];
      for(let i=0;i<N;i++){ const an=ctr-spread+2*spread*i/(N-1), d={x:Math.cos(an),y:Math.sin(an)}, t=rayToWallFt(p0,d,30);
        pts.push(`${(p0.x+d.x*t)*PPF},${(p0.y+d.y*t)*PPF}`); }
      return `<polygon points="${pts.join(" ")}" fill="${col}" fill-opacity=".12" stroke="${col}" stroke-opacity=".8" stroke-width="${1.1/M.zoom}"/>`; };
    // a table / shelf / cabinet's operator zones are its usable zone: their own layer (teal)
    if(furn){ if(L.usable) for(const z of _zoneList(def.operatorFootprints,def.operatorFootprint)) s+=area(z,"us"); }
    if(L.zones){
    for(const z of _zoneList(def.maintenanceFootprints,def.maintenanceFootprint)) s+=area(z,"mt");
    for(const z of _zoneList(def.materialVectors,def.materialVector)) s+= z&&z.type==="vector"?cone(z,"mat"):area(z,"mat");
    if(!furn) for(const z of _zoneList(def.operatorFootprints,def.operatorFootprint)) s+=area(z,"op");
    for(const z of _zoneList(def.kickbackVectors,def.kickbackVector)) s+= z&&z.type==="vector"?cone(z,"kb"):area(z,"kb");
    // a kiosk's approach space (blue) and a display's viewing cone (yellow), in front (+y)
    if(def.approachZone&&def.approachZone.w>0&&def.approachZone.d>0){ const az=def.approachZone, p=toWorld(0,H/2+az.d/2), px=p.x*PPF, py=p.y*PPF, w=az.w*PPF, h=az.d*PPF;
      s+=`<rect x="${px-w/2}" y="${py-h/2}" width="${w}" height="${h}" transform="rotate(${rot} ${px} ${py})" fill="#2f7bff" fill-opacity=".12" stroke="#2f7bff" stroke-opacity=".9" stroke-width="${1.2/M.zoom}" stroke-dasharray="${5/M.zoom} ${3/M.zoom}"/>`; }
    if(def.viewZone&&def.viewZone.ft>0){ const vz=def.viewZone, p0=toWorld(0,H/2), sp=(vz.spread>0?vz.spread:35)*Math.PI/180, ctr=(rot+90)*Math.PI/180, N=11, pts=[`${p0.x*PPF},${p0.y*PPF}`];
      for(let i=0;i<N;i++){ const an=ctr-sp+2*sp*i/(N-1), d={x:Math.cos(an),y:Math.sin(an)}, t=rayToWallFt(p0,d,vz.ft); pts.push(`${(p0.x+d.x*t)*PPF},${(p0.y+d.y*t)*PPF}`); }
      s+=`<polygon points="${pts.join(" ")}" fill="#e0b820" fill-opacity=".08" stroke="#c89b10" stroke-opacity=".7" stroke-width="${1/M.zoom}" stroke-dasharray="${3/M.zoom} ${4/M.zoom}"/>`; }
    // activity zones (purple; solid while in use, a heavy line when fenced)
    const zz=state.zones[inst.id], inUse=typeof activityZoneOn==="function"&&activityZoneOn(def,zz);
    for(const z of activityZoneList(def)){
      const col="#8256dc", lw=(z.fenced?3.2:1.4)/M.zoom, dash=inUse?"":`stroke-dasharray="${6/M.zoom} ${4/M.zoom}"`;
      const a=`fill="${col}" fill-opacity="${inUse?".16":".07"}" stroke="${z.fenced?"#4b2fa0":col}" stroke-opacity=".9" stroke-width="${lw}" ${dash}`;
      if(z.type==="margin"){ const m=Math.max(0,+z.ft||0), w=(W+2*m)*PPF, h=(H+2*m)*PPF, px=c.x*PPF, py=c.y*PPF;
        s+=`<rect x="${px-w/2}" y="${py-h/2}" width="${w}" height="${h}" rx="${2/M.zoom}" transform="rotate(${rot} ${px} ${py})" ${a}/>`; }
      else { const o=off(z), p=toWorld(o.x,o.y), px=p.x*PPF, py=p.y*PPF;
        if(z.type==="radius"){ const r=(z.radius||15)/100; s+=`<ellipse cx="${px}" cy="${py}" rx="${r*W*PPF}" ry="${r*H*PPF}" transform="rotate(${rot} ${px} ${py})" ${a}/>`; }
        else if(z.type==="shape"){ const w=(z.w||20)/100*W*PPF, h=(z.h||15)/100*H*PPF; s+=`<rect x="${px-w/2}" y="${py-h/2}" width="${w}" height="${h}" transform="rotate(${rot+axis} ${px} ${py})" ${a}/>`; } }
    }
    }
  }
  if(L.water){
    if(def.water&&def.water.leak>0) s+=ringSvg(c,3+3*def.water.leak+Math.hypot(W,H)/2,"#2f9bd1",`leak reach · level ${def.water.leak}`);
    if(def.subtype==="floor_drain"||/floor drain|trench drain/i.test(def.label||"")) s+=ringSvg(c,15,"#2f9bd1","drain · 15 ft");
  }
  if(def.elementClass==="amenity"){
    if(L.coverage){
      const isExt=def.subtype==="fire_extinguisher"||/fire\s*extinguisher/i.test(def.label||"");
      const hood=def.subtype==="fume_hood"||/fume\s*hood|exhaust/i.test(def.label||"");
      const r=def.coverage>0?def.coverage:(isExt?25:(hood?14:null));
      if(r) s+=ringSvg(c,_unitFt(r),"#2f7bff",`${def.short||def.label||"coverage"} · ${r} ${(state.scale&&state.scale.unit)||"ft"}`);
    }
    return s;
  }
  if(L.noise){ const dba=_num(def.dba_active, va.noiseDb);
    if(dba!=null && dba>85) s+=ringSvg(c, 3.2808*Math.pow(10,(dba-85)/20), "#8a5cf6", `85 dBA · ${dba} at 1 m`); }
  if(L.fire){ const f=_num(va.flammability); if(f>0) s+=ringSvg(c,_unitFt(6+6*f),"#e0663a",`fire hazard · flam ${f}`); }
  if(L.fumes){ const f=_num(va.smellFumes); if(f>0) s+=ringSvg(c,_unitFt(7+8*f),"#b58a00",`fumes · level ${f}`); }
  return s;
}
function layersSvg(){
  if(!Object.values(M.layers).some(Boolean)) return "";
  let s=""; for(const e of M.elements) s+=elementLayersSvg(e);
  if(M.layers.seats&&STORE()) s+=seatLinksSvg();
  return s ? `<g class="eng-layers-g" pointer-events="none">${s}</g>` : "";
}
function layersPopHtml(){
  return `<label class="eng-layer eng-layer-lock"><input type="checkbox" id="eng-layoutLockChk" ${M.layoutLocked?"checked":""}><span class="eng-lsw" style="background:#8a93a6"></span><span><b>Room layout: locked</b><small>walls, rooms, doors and windows as one layer; locked, they can't be moved, deleted or drawn on</small></span></label>`+
    LAYER_DEFS.map(([k,lbl,sub,col])=>`<label class="eng-layer"><input type="checkbox" data-layer="${k}" ${M.layers[k]?"checked":""}><span class="eng-lsw" style="background:${col}"></span><span><b>${lbl}</b><small>${sub}</small></span></label>`).join("")+
    `<div class="eng-layer-note">Work zones come from each element's settings (<b>Edit element settings…</b> › Operator / Risk Zones); a table or shelf's usable zone from <b>Usable zone · Edit…</b> in its panel.</div>`;
}
function layerCount(){ return Object.values(M.layers).filter(Boolean).length; }
// rooms / walls / doors / windows are drawn by PlanRender (plan_render.js).
function planOpts(){
  // A selected room highlights its subelements (boundary + partition walls, doors/windows).
  let hl=null;
  if(M.sel && M.sel.kind==="room" && M.selSet.length<=1){
    const r=M.rooms.find(x=>x.id===M.sel.id);
    if(r){ const mem=PlanRender.roomMembers(M,r); hl={walls:new Set(mem.walls.concat(mem.interiorWalls)), openings:new Set(mem.openings)}; }
  }
  return { zoom:M.zoom, unit:M.unit, isSel, hl, labels:true, dims:true };
}
/* Persistent under-layer: paper + the calibrated floor-plan image. Kept out of
   world.innerHTML so a multi-MB image isn't re-serialized every frame; the
   image element is only rebuilt when the image or frame changes. In "image"
   frame mode engine feet == stage feet, so tracing lines up with the main stage. */
let _underKey=null;
function renderUnder(xf){
  const g=q("under"); if(!g) return;
  g.setAttribute("transform",xf);
  const fp=(typeof state!=="undefined" && state.imports) ? state.imports.floorPlan : null;
  const fr=(window.PlanSync && fp && fp.dataUrl) ? PlanSync.frame() : null;
  const img=fr && fr.mode==="image";
  const key=img ? (fp.dataUrl.length+"|"+fr.wFt+"|"+fr.hFt) : "none";
  if(key===_underKey) return;
  _underKey=key;
  const NS="http://www.w3.org/2000/svg";
  g.textContent="";
  const paper=document.createElementNS(NS,"rect");
  paper.setAttribute("x","-100000"); paper.setAttribute("y","-100000"); paper.setAttribute("width","200000"); paper.setAttribute("height","200000");
  paper.setAttribute("fill","var(--paper)"); g.appendChild(paper);
  if(img){
    const im=document.createElementNS(NS,"image");
    im.setAttribute("href",fp.dataUrl); im.setAttribute("x","0"); im.setAttribute("y","0");
    im.setAttribute("width",String(fr.wFt*PPF)); im.setAttribute("height",String(fr.hFt*PPF));
    im.setAttribute("preserveAspectRatio","none"); im.setAttribute("opacity","0.45");
    g.appendChild(im);
  }
}
// Rooms that own a wall (a boundary wall shared by two rooms lists both).
function parentRoomsOfWall(wallId){ return M.rooms.filter(r=>{ const m=PlanRender.roomMembers(M,r); return m.walls.includes(wallId)||m.interiorWalls.includes(wallId); }); }
// Delete a room AND its subelements. Boundary walls shared with another room are kept.
function deleteRoomWithMembers(roomId){
  const r=M.rooms.find(x=>x.id===roomId); if(!r) return;
  commit();
  const mem=PlanRender.roomMembers(M,r);
  const others=M.rooms.filter(x=>x.id!==roomId);
  const ownedByOthers=new Set(); for(const o of others){ const om=PlanRender.roomMembers(M,o); om.walls.concat(om.interiorWalls).forEach(id=>ownedByOthers.add(id)); }
  const kill=new Set(mem.walls.concat(mem.interiorWalls).filter(id=>!ownedByOthers.has(id)));
  M.walls=M.walls.filter(w=>!kill.has(w.id));
  M.openings=M.openings.filter(o=>M.walls.some(w=>w.id===o.wall));
  M.rooms=others;
  pruneNodes(); M.sel=null; M.selSet=[]; render(); persist();
}
function draftSvg(){ const pts=M.draft.pts.slice(); if(M.cursor) pts.push(M.cursor);
  let s=""; const t=M.wallThick*PPF;
  for(let i=1;i<pts.length;i++){ const pa=pxOf(pts[i-1]),pb=pxOf(pts[i]);
    s+=`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="var(--sel)" stroke-width="${t}" stroke-linecap="round" opacity=".5"/>`;
    const L=dist(pts[i-1],pts[i]); if(L>0.4){const mx=(pa.x+pb.x)/2,my=(pa.y+pb.y)/2; s+=`<text x="${mx}" y="${my-6/M.zoom}" text-anchor="middle" font-family="var(--mono)" font-size="${10.5/M.zoom}" fill="var(--sel)">${dim(L)}</text>`;} }
  for(const p of M.draft.pts){const q=pxOf(p); s+=`<circle cx="${q.x}" cy="${q.y}" r="${3.4/M.zoom}" fill="#fff" stroke="var(--sel)" stroke-width="${1.4/M.zoom}"/>`;}
  if(M.draft.pts.length){const q=pxOf(M.draft.pts[0]); s+=`<circle cx="${q.x}" cy="${q.y}" r="${5.5/M.zoom}" fill="none" stroke="var(--good)" stroke-width="${1.6/M.zoom}"/>`;}
  return s; }
function curvePreviewSvg(){ const a=M.curve.a, t=M.wallThick*PPF; let s="";
  const dot=(p,col,r)=>{const q=pxOf(p); return `<circle cx="${q.x}" cy="${q.y}" r="${(r||3.4)/M.zoom}" fill="#fff" stroke="${col}" stroke-width="${1.4/M.zoom}"/>`;};
  if(!M.curve.m){ if(M.cursor){ const pa=pxOf(a),pb=pxOf(M.cursor); s+=`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="var(--sel)" stroke-width="${1.5/M.zoom}" stroke-dasharray="${5/M.zoom} ${4/M.zoom}" opacity=".6"/>`; } s+=dot(a,"var(--good)",5.5); }
  else { const b=M.cursor||M.curve.m; const px=curveSamples(a,M.curve.m,b,16).map(p=>pxOf(p)); const d="M "+px.map(p=>`${p.x} ${p.y}`).join(" L ");
    s+=`<path d="${d}" fill="none" stroke="var(--sel)" stroke-width="${t}" stroke-linecap="round" opacity=".5"/>`; s+=dot(a,"var(--good)",5.5)+dot(M.curve.m,"var(--accent)",4.5); }
  return s; }

// ============================ properties + palette ============================
function renderProps(){ if(propsEl) _renderProps(); renderDrawer(); }
// Typing in a panel field redraws the plan but leaves the panel alone, so the
// field keeps focus and its caret (rebuilding it lost both after every key).
// The selected item's workstation (dashed outline) and the seat zones of chairs at the
// selected chair / table (dashed: tucked now; tinted: a seat zone that counts now).
function wsOverlaySvg(){
  const whole=stationSel();
  if(!whole&&(!M.sel||M.sel.kind!=="element")) return ""; let s=""; const sw=(whole?2:1.3)/M.zoom;
  const ws=whole||(window.Workstations&&Workstations.of(M.sel.id));
  if(ws){ const ids=new Set(Workstations.members(ws).map(d=>d.id)), L=M.elements.filter(e=>ids.has(e.id));
    if(L.length){ const ext=e=>{ const r=(e.rot||0)*Math.PI/180; return { x:(Math.abs(Math.cos(r))*e.w+Math.abs(Math.sin(r))*e.h)/2, y:(Math.abs(Math.sin(r))*e.w+Math.abs(Math.cos(r))*e.h)/2 }; };
      const x1=Math.min(...L.map(e=>e.x-ext(e).x))-0.4, x2=Math.max(...L.map(e=>e.x+ext(e).x))+0.4, y1=Math.min(...L.map(e=>e.y-ext(e).y))-0.4, y2=Math.max(...L.map(e=>e.y+ext(e).y))+0.4;
      s+=`<g class="eng-ws-ring${whole?" whole":""}" pointer-events="none"><rect x="${x1*PPF}" y="${y1*PPF}" width="${(x2-x1)*PPF}" height="${(y2-y1)*PPF}" rx="${6/M.zoom}" fill="${whole?"rgba(122,92,199,.07)":"none"}" stroke="#7a5cc7" stroke-width="${sw}"${whole?"":` stroke-dasharray="${6/M.zoom} ${4/M.zoom}"`}/>`+
         `<text x="${x1*PPF+4/M.zoom}" y="${y1*PPF-5/M.zoom}" font-size="${11/M.zoom}" fill="var(--ws-ink)" font-weight="${whole?700:400}">⬡ ${esc(Workstations.name(ws))}${whole?"":" › editing one item"}</text></g>`; } }
  if(!M.sel||M.sel.kind!=="element") return s;
  const fr=PlanSync.frame(), d0=defOf(M.sel.id); if(!fr||!d0) return s;
  const chairs=isChairDef(d0)?[d0]:isSurfaceDef(d0)?allZoneDefs().filter(isChairDef):[];
  for(const c of chairs){ const z=state.zones[c.id]; if(!z||z.included===false) continue;
    const st=chairSimState(c,z,fr.wFt,fr.hFt,1); if(st.kind==="loose"||(!isChairDef(d0)&&st.pairing.surface.id!==d0.id)) continue;
    const q=st.seat, cx=(q.cx+fr.ox)*PPF, cy=(q.cy+fr.oy)*PPF, w=q.hw*2*PPF, h=q.hh*2*PPF, on=st.kind==="seat";
    s+=`<rect class="eng-seat" pointer-events="none" x="${cx-w/2}" y="${cy-h/2}" width="${w}" height="${h}" transform="rotate(${q.ang*180/Math.PI} ${cx} ${cy})" fill="${on?"rgba(232,140,40,.18)":"none"}" stroke="#c46f12" stroke-width="${sw}" stroke-dasharray="${on?"none":(4/M.zoom)+" "+(3/M.zoom)}"/>`;
    if(c===d0) s+=chairLinkSvg(c,st.pairing,fr,true); }
  return s;
}
// A chair's link to its table: a line from the chair to the middle of the table edge it sits at.
function chairLinkSvg(c,p,fr,strong){
  const e=M.elements.find(x=>x.id===c.id); if(!e||!p) return "";
  const q=p.seat, n={front:[0,1],back:[0,-1],right:[1,0],left:[-1,0]}[p.side]||[0,1], co=Math.cos(q.ang), si=Math.sin(q.ang);
  const wx=n[0]*co-n[1]*si, wy=n[0]*si+n[1]*co, dh=n[1]?q.hh:q.hw;
  const ex=(q.cx+fr.ox-wx*dh)*PPF, ey=(q.cy+fr.oy-wy*dh)*PPF, cx=e.x*PPF, cy=e.y*PPF, sw=(strong?1.8:1.2)/M.zoom, r=(strong?3.2:2.4)/M.zoom;
  return `<g class="eng-clink" pointer-events="none"><line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="#7a5cc7" stroke-width="${sw}" stroke-linecap="round"/>`+
    `<circle cx="${ex}" cy="${ey}" r="${r}" fill="#7a5cc7"/><circle cx="${cx}" cy="${cy}" r="${r*0.8}" fill="#fff" stroke="#7a5cc7" stroke-width="${sw*0.7}"/></g>`;
}
// Layers › Chair seats: every chair's link; loose chairs ringed in amber.
function seatLinksSvg(){
  const fr=PlanSync.frame&&PlanSync.frame(); if(!fr) return ""; let s="";
  for(const l of chairLinks()){ if(l.p){ s+=chairLinkSvg(l.chair,l.p,fr,false); continue; }
    const e=M.elements.find(x=>x.id===l.chair.id); if(!e) continue; const rr=Math.max(e.w,e.h)*0.75*PPF;
    s+=`<g class="eng-closse" pointer-events="none"><circle cx="${e.x*PPF}" cy="${e.y*PPF}" r="${rr}" fill="rgba(240,170,40,.12)" stroke="#e0a23a" stroke-width="${1.4/M.zoom}" stroke-dasharray="${4/M.zoom} ${3/M.zoom}"/>`+
      `<text x="${e.x*PPF}" y="${e.y*PPF-rr-3/M.zoom}" text-anchor="middle" font-size="${10/M.zoom}" fill="#b07a12">loose</text></g>`; }
  return s;
}
function renderKeep(){ M._keepProps=true; try{ render(); } finally { M._keepProps=false; } }
// Wall / window type pickers (types and their sound ratings live in PlanRender).
const WK=()=>PlanRender.WALL_KINDS, GK=()=>PlanRender.WINDOW_KINDS;
function kindSeg(id,kinds,cur,mixed){
  return `<div class="eng-kinds" id="eng-${id}" role="group">`+Object.entries(kinds).map(([k,v])=>{ const on=!mixed&&k===cur;
    return `<button type="button" data-k="${k}" class="${on?"on":""}" aria-pressed="${on}" title="${esc(v.desc)}">${esc(v.label)}</button>`; }).join("")+`</div>`;
}
// wall / window types with their sound rating under the name
function kindSegStc(id,kinds,cur,mixed){
  return `<div class="eng-kinds" id="eng-${id}" role="group">`+Object.entries(kinds).map(([k,v])=>{ const on=!mixed&&k===cur;
    return `<button type="button" data-k="${k}" class="${on?"on":""}" aria-pressed="${on}" title="${esc(v.desc)}">${esc(v.label)}${v.stc?`<small>STC ${v.stc}</small>`:""}</button>`; }).join("")+`</div>`;
}
// "Part of" as links in a subtitle
function partOfLinks(rooms){ return rooms.length?"part of "+rooms.map(r=>`<button type="button" class="link-btn eng-plink" data-mk="room" data-mid="${esc(r.id)}">${esc(r.name)}</button>`).join(", "):"not part of a room"; }
function stcField(id,val,def){
  return `<div class="pf"><label>Sound rating (STC) <span class="eng-hint">${val!==def?`type default is ${def}`:"higher blocks more noise"}</span></label><input type="number" id="eng-${id}" min="0" max="80" step="1" value="${val}"></div>`;
}
function wallLabel(w){ return WK()[PlanRender.wallKind(w)].label; }
function openingLabel(o){ if(o.kind==="door") return o.exit?"Exit door":"Door";
  const g=PlanRender.windowKind(o); return g==="standard"?"Window":GK()[g].label+" window"; }
function selWindows(){ return M.selSet.filter(s=>s.kind==="opening").map(s=>M.openings.find(o=>o.id===s.id)).filter(o=>o&&o.kind==="window"); }
function setWallKind(ids,k){ if(!ids.length) return; commit();
  ids.forEach(id=>{ const w=M.walls.find(x=>x.id===id); if(!w) return; if(k==="wall") delete w.type; else w.type=k; delete w.stc; });
  render(); persist(); }
function setGlazing(ids,k){ if(!ids.length) return; commit();
  ids.forEach(id=>{ const o=M.openings.find(x=>x.id===id); if(!o||o.kind!=="window") return; if(k==="standard") delete o.glazing; else o.glazing=k; delete o.stc; });
  render(); persist(); }
function wsMultiHtml(){
  if(!window.Workstations) return "";
  const ids=selectedElements().filter(e=>!e.structural&&!e.floor).map(e=>e.id); if(ids.length<2) return "";
  const inWs=[...new Set(ids.map(id=>Workstations.of(id)).filter(Boolean))], loose=ids.filter(id=>!Workstations.of(id));
  if(!inWs.length) return `<div class="pf"><label for="eng-wsName">Workstation</label><input type="text" id="eng-wsName" placeholder="Name, e.g. Sticker production bench" autocomplete="off">`+
    `<div class="btn-row"><button class="fpb-btn primary" id="eng-wsMake">Make a workstation</button></div>`+
    `<div class="eng-kind-desc">Groups these items (and what's on their tables) into one station that moves and duplicates as one. Its biggest table or shelf is the anchor. Copies stay in step: change one and the others follow.</div></div>`;
  if(inWs.length===1&&loose.length) return `<div class="pf"><label>Workstation</label><div class="btn-row"><button class="fpb-btn primary" id="eng-wsAdd">Add ${loose.length} item${loose.length>1?"s":""} to ${esc(Workstations.name(inWs[0]))}</button></div>`+
    `<div class="eng-kind-desc">${Workstations.stations(inWs[0].type).length>1?"Every copy of the station gets them too, in the same place.":"They join the station and move with it."}</div></div>`;
  return "";
}
// THE STATION PANEL (a workstation selected as a whole): what the station is, its
// items (pick one to change just it), and what acts on the whole station.
function stationPanelHtml(ws){
  const t=Workstations.typeOf(ws); if(!t) return "";
  const st=Workstations.stations(ws.type), n=st.length, mem=wsOnPlan(ws), seats=Workstations.seats(ws), base=t.variantOf&&state.wsTypes[t.variantOf];
  const ico=d=>isChairDef(d)?"🪑":(window.Boe&&Boe.surfaceOf&&Boe.surfaceOf(d))?"▫":isSurfaceDef(d)?"▭":"■";
  const order=mem.slice().sort((a,b)=>(a.id===ws.anchor?-1:b.id===ws.anchor?1:0)||(isChairDef(a)-isChairDef(b)));
  let h=`<div class="eng-hd eng-ws-hd"><div class="eng-ws-kicker">⬡ Workstation</div><h3 class="eng-title">${esc(Workstations.name(ws))}</h3>`+
    `<div class="sub">${mem.length} item${mem.length>1?"s":""}${seats?` · ${seats} seat${seats>1?"s":""}`:""}${n>1?` · one of ${n} copies`:""}</div>`+
    `<div class="eng-tools"><button class="fpb-btn" id="eng-wsDup" title="A copy of the whole station (its items and chairs) to the right; the copies stay in step">⧉ Duplicate station</button>`+
    `<button class="fpb-btn" id="eng-wsRot" title="Turn the whole station 90° about its main table">⟳ Turn 90°</button>`+
    `<div class="eng-more-w"><button class="fpb-btn eng-dots" id="eng-wsMore" aria-haspopup="true" aria-expanded="false" title="More: save to a library, ungroup, delete">⋯</button><div class="eng-menu" id="eng-wsMenu" hidden>`+
      `<button type="button" id="eng-wsMine" title="Keep this workstation in My library, to place in any project in this browser">${t.kit&&t.kit.library===AssetLibrary.MY_NAME?"Update it in My library":"Save to My library"}</button>`+
      `<button type="button" id="eng-wsStd" title="Write it to standard-library/assets/workstations/ (dev server). Its items must already be in the standard library.">${t.kit&&t.kit.library===AssetLibrary.STD_NAME?"Save to standard library":"Add to standard library"}</button>`+
      `<button type="button" id="eng-wsUngroup" title="The items stay where they are, as separate items">Ungroup (keep the items)</button>`+
      `<button type="button" class="danger" id="eng-wsDel">Delete the station${n>1?" (this copy)":""}</button></div></div></div></div>`;
  h+=`<div class="eng-live eng-ws-note">You're editing the <b>whole station</b>: dragging moves all of it. To change one item, double-click it on the plan or pick it below.</div>`;
  h+=`<div class="eng-mem eng-ws-items"><div class="eng-mem-h">Items in this station</div>`+order.map(d=>`<button type="button" class="eng-wi-row" data-wsitem="${esc(d.id)}" title="Change just this item">`+
      `<span class="eng-wi-ico" aria-hidden="true">${ico(d)}</span>${esc(d.label||d.short||d.id)}${d.tag?` <small>${esc(d.tag)}</small>`:""}${d.id===ws.anchor?` <small class="eng-wi-role">main table · moves the station</small>`:""}<span class="eng-wi-go" aria-hidden="true">›</span></button>`).join("")+`</div>`;
  let b=`<div class="pf"><label for="eng-wsRename">Name</label><input type="text" id="eng-wsRename" value="${esc(t.name)}" autocomplete="off"></div>`;
  if(n>1) b+=`<div class="pf"><label>Copies</label><div class="eng-kinds" id="eng-wsApply" role="group" aria-label="Changes apply to"><button type="button" data-k="all" class="on" aria-pressed="true">All ${n} stay in step</button><button type="button" data-k="one" aria-pressed="false">Make this one different</button></div>`+
      `<div class="eng-kind-desc">Rearranging, resizing, adding or removing an item in one copy changes all ${n}. <i>Make this one different</i> gives this station its own arrangement.</div></div>`;
  else if(base) b+=`<div class="btn-row"><button class="fpb-btn" id="eng-wsJoin">Make it match ${esc(base.name)} again</button></div>`;
  { const same=Workstations.matching(ws); if(same.length){ const k=same.length;
    b+=`<div class="btn-row"><button class="fpb-btn" id="eng-wsGroup" title="Stations with the same items, made one at a time, are separate kinds">⬡ Group with ${k} matching station${k>1?"s":""}</button></div>`+
       `<div class="eng-kind-desc">${k} other station${k>1?"s hold":" holds"} the same items. Grouped, all ${k+n} stay in step and are one row (×${k+n}) on the Equipment list; they take this station's arrangement.</div>`; } }
  if(t.kit) b+=`<div class="eng-kind-desc">From the library workstation <b>${esc(t.kit.id)}</b> (${esc(t.kit.library)}).</div>`;
  h+=panelSec("ws","w","Station",n>1?`×${n}`:"",b,true);
  return h;
}
// AN ITEM PICKED INSIDE A STATION: a breadcrumb back to the station, and what an edit here does.
function wsCrumbHtml(def){
  const ws=Workstations.of(def); if(!ws) return "";
  return `<button type="button" class="eng-crumb" id="eng-wsSel" title="Back to the whole station (Esc)">⬡ ${esc(Workstations.name(ws))} <span aria-hidden="true">›</span> <i>one item</i></button>`;
}
function wsItemHtml(def){
  const ws=Workstations.of(def), t=Workstations.typeOf(ws); if(!ws||!t) return "";
  const n=Workstations.stations(ws.type).length, anchor=ws.anchor===def.id, base=t.variantOf&&state.wsTypes[t.variantOf];
  return `<div class="eng-live eng-ws-in"><div class="eng-ws-in-h">Inside <b>⬡ ${esc(Workstations.name(ws))}</b></div>`+
    `<div class="eng-kind-desc">${anchor?"This is the station's main table: moving or turning it moves the whole station.":"Moving, turning or resizing it changes where it sits in the station."}${n>1?` All ${n} copies of the station follow.`:""}</div>`+
    (n>1?`<div class="eng-kinds" id="eng-wsApply" role="group" aria-label="Changes apply to"><button type="button" data-k="all" class="on" aria-pressed="true">All ${n} copies</button><button type="button" data-k="one" aria-pressed="false">Only this station</button></div>`
      :base?`<div class="btn-row"><button class="fpb-btn" id="eng-wsJoin">Make it match ${esc(base.name)} again</button></div>`:"")+
    `<div class="btn-row"><button class="fpb-btn" id="eng-wsUp">⬡ Back to the station</button><button class="fpb-btn" id="eng-wsOut" title="It stays on the plan as a separate item${n>1?`; the same item leaves the other ${n-1} station${n>2?"s":""} and is removed there`:""}">Take it out${n>1?` of all ${n}`:" of the station"}</button></div>`+
    (n>1?`<div class="eng-kind-desc">Stations of one kind hold the same things: taking it out removes its copies from the other ${n-1}. <button type="button" class="link-btn" id="eng-wsOutKeep">Take it out but keep the copies as separate items</button></div>`:"")+`</div>`;
}
// A workstation kit placed with its anchor at pt.
function placeKitAt(kit, ptFt){
  if(!STORE()||!window.Workstations) return null;
  commit();
  const r=Workstations.placeKit(kit,{x:+ptFt.x.toFixed(3),y:+ptFt.y.toFixed(3)});
  refreshEls();
  if(r&&r.missing.length) setTimeout(()=>flash(`Placed <b>${esc(kit.label)}</b>, but ${r.missing.length} item${r.missing.length>1?"s":""} weren't found in the library: ${esc(r.missing.join(", "))}.`),0);
  return r; }
// A chair's seat: which table it's at, whether it tucks, what it counts as now.
function chairPanelHtml(def){
  const fr=PlanSync.frame(), z=state.zones[def.id]; if(!fr||!z) return "";
  const st=chairSimState(def,z,fr.wFt,fr.hFt,1), p=st.pairing, c=def.chair||{}, pr=c.pair||"auto";
  const surf=allZoneDefs().filter(d=>isSurfaceDef(d)&&!isChairDef(d)&&!isAboveDef(d)&&state.zones[d.id]&&state.zones[d.id].included!==false);
  const sideTxt={front:"front",back:"back",left:"left end",right:"right end"};
  const sz=p?`${dim(p.seat.hw*2)} × ${dim(p.seat.hh*2)}`:"";
  const desc=!p?(pr==="none"?"Not at a table: it blocks walking where it's drawn, in every mode.":"Not near a table or shelf, so it's loose: it blocks walking where it's drawn, in every mode. Put it within 1.5 ft of a table edge (or tuck it under) to pair it, or pick one above.")
    :`At <b>${esc(p.surface.label||p.surface.id)}</b> (${sideTxt[p.side]}). `+
     (p.tucks?"Not in use: tucked under, takes no floor. ":p.under?`It can't tuck: <b>${esc(p.under.label||p.under.id)}</b> is under that side, so it always takes its seat. `:"It doesn't tuck, so it always takes its seat. ")+
     `In use: a ${sz} seat at the table edge (dashed outline), where the person sits; others can still stand beside it. <b>Now:</b> ${st.kind==="seat"?(st.inUse?"in use, the seat counts":"the seat counts"):"tucked"}.`;
  return `<div class="pf"><label for="eng-cPair">Seat</label><select id="eng-cPair"><option value="auto" ${pr==="auto"?"selected":""}>At the nearest table (auto)</option><option value="none" ${pr==="none"?"selected":""}>Not at a table (loose)</option>`+
    surf.map(d=>`<option value="${esc(d.id)}" ${pr===d.id?"selected":""}>At ${esc(d.label||d.id)}</option>`).join("")+`</select>`+
    (p?`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-cTuck" ${c.tucks!==false?"checked":""} ${p.under?"disabled":""}> Tucks under the table when not in use</label>`:"")+
    `<div class="eng-kind-desc">${desc}</div>`+(p?`<button type="button" class="link-btn" id="eng-cTable" data-mid="${esc(p.surface.id)}">Select the table →</button>`:"")+`</div>`;
}
/* ITEM PANEL (docs/ARCHITECTURE.md › Edit plan side panel). One order for every item:
   header (name, kind, source, chips, quick actions) → Now (In active use) →
   Workstation → This copy (position, turn, size, seat, level) → Every <type> (settings
   shared by all copies of the type, with All n copies / Only this one) → Values
   (read-only, from the library or the Element Builder) → List & library → footer.
   Sections collapse to a one-line summary; their open state is remembered (M.secOpen). */
function secOpen(key,dflt){ const o=M.secOpen&&M.secOpen[key]; return o==null?!!dflt:o; }
function panelSec(key,cls,title,sum,body,dflt){
  if(!body) return "";
  return `<details class="eng-sec" data-sec="${key}" ${secOpen(key,dflt)?"open":""}><summary><span class="eng-sh ${cls}">${title}</span>${sum?`<span class="eng-sum">${sum}</span>`:""}</summary><div class="eng-sec-in">${body}</div></details>`;
}
// Switch the item panel's tab without a redraw (keeps scroll and focus); false when there are no tabs.
function showItemTab(k){ if(!propsEl) return false; const p=propsEl.querySelector(`.eng-tpane[data-tab="${k}"]`); if(!p) return false;
  M.itemTab=k;
  propsEl.querySelectorAll(".eng-tabs [data-tab]").forEach(b=>{ const on=b.dataset.tab===k; b.classList.toggle("on",on); b.setAttribute("aria-selected",on); });
  propsEl.querySelectorAll(".eng-tpane").forEach(x=>{ x.hidden=x!==p; });
  return true; }
function panelFoot(inner){ return `<div class="eng-foot">${inner}</div>`; }
const _chip=(cls,txt,title)=>`<span class="eng-chip ${cls}"${title?` title="${esc(title)}"`:""}>${txt}</span>`;
// machine · safety · amenity · building · furniture (safety_rules.js › family), or a plan structure / floor
function itemFamily(def,e){
  if(e.floor) return "floor"; if(e.structural) return "structure";
  return window.SafetyRules?SafetyRules.family(def):(isFurnitureDef(def)?"furniture":def.elementClass==="amenity"?"safety":"machine");
}
function itemKindText(def,e,fam){
  if(fam==="floor") return "Floor / area"; if(fam==="structure") return (def&&def.subtype)||"Structure";
  if(fam==="furniture") return (FURNITURE_TYPES[def.subtype]||{label:"Table"}).label;
  const F=(window.SafetyRules&&SafetyRules.FAMILIES[fam])||{label:"Item"};
  if(def.elementClass==="amenity"){ const s=(typeof AMENITY_SUBTYPES!=="undefined"?AMENITY_SUBTYPES:[]).find(x=>x.id===def.subtype); return `${F.label}${s?` · ${s.label}`:""}`; }
  if(fam==="building") return "Building service · fixed in place";
  return def.benchtop?"Benchtop machine":"Machine";
}
// Fire classes as toggles (A B C D K); `on` = the classes set, `id` = the control's id
function fireClassSeg(id,on,label){
  const SR=window.SafetyRules; if(!SR) return "";
  return `<div class="eng-kinds eng-fire" id="eng-${id}" role="group" aria-label="${esc(label)}">${SR.CLASS_KEYS.map(k=>`<button type="button" data-k="${k}" class="${on.includes(k)?"on":""}" aria-pressed="${on.includes(k)}" title="${esc(SR.FIRE_CLASSES[k].label+": "+SR.FIRE_CLASSES[k].short+" ("+SR.FIRE_CLASSES[k].what+")")}">${k}</button>`).join("")}</div>`;
}
// "Fire A, C · use ABC dry chemical, water mist" for an item's fire classes
function fireAdviceHtml(cl){
  const SR=window.SafetyRules; if(!SR||!cl.length) return "Can't start a fire: no extinguisher needed for it.";
  const a=SR.extinguisherAdvice(cl), names=cl.map(k=>`<b>${k}</b> ${esc(SR.FIRE_CLASSES[k].short)}`).join(", ");
  return `${names}. Use: ${a.all.length?esc(a.all.join(", ")):cl.map(k=>`${k}: ${esc(a.byClass[k].join(" or "))}`).join("; ")}. Needed within ${cl.map(k=>`${k} ${SR.travelFt(k,cl)} ft`).join(", ")} walk.`;
}
// Optional type settings: shown directly where they matter for this kind of item (or are
// already on), under "More options" elsewhere (docs/mockups/equipment-types.html, matrix).
function _optRows(def,fam){
  const az=def.approachZone, vz=def.viewZone, sub=def.subtype;
  const walk=`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-eWalk" ${def.walkable?"checked":""}> Walkable: not an obstacle (a mat, floor tape, a bare area)</label>`+
    (def.walkable?`<div class="eng-kind-desc">Machines can stand on it, and people walk over it.</div>`:"");
  const appr=`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-eAppr" ${az?"checked":""}> Needs an accessible approach (sign-in kiosk, controls, a counter)</label>`+
    (az?`<div class="row eng-actrow"><span class="eng-kind-desc">Clear in front (${ulbl()})</span><input type="number" id="eng-eApprW" step="0.25" min="0.5" value="${valLen(+az.w||2.5)}" title="Width"><span class="eng-kind-desc">×</span><input type="number" id="eng-eApprD" step="0.25" min="0.5" value="${valLen(+az.d||4)}" title="Depth"></div>`+
       `<div class="eng-kind-desc">The front (it faces into the room when snapped to a wall) needs this much clear floor (ADA: 30 × 48 in), reachable on a 36-in route from an exit; blocked or unreachable fails the layout.</div>`:"");
  const view=`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-eView" ${vz?"checked":""}> Should be visible (TV, display, sign)</label>`+
    (vz?`<div class="row eng-actrow"><span class="eng-kind-desc">Seen from (${ulbl()})</span><input type="number" id="eng-eViewFt" step="1" min="2" value="${valLen(+vz.ft||15)}"><span class="eng-kind-desc">±°</span><input type="number" id="eng-eViewSp" step="5" min="5" max="85" value="${+vz.spread||35}"></div>`+
       `<div class="eng-kind-desc">Tall items in front of it are noted (not scored).</div>`:"");
  const shown=[], more=[];
  // mats are walkable by type (Type › Mat); machines and building services never are (shown only to turn an old one off)
  if(def.walkable) shown.push(walk); else if(fam!=="machine"&&fam!=="building") more.push(walk);
  (az||sub==="kiosk"?shown:more).push(appr);
  (vz||sub==="display"?shown:more).push(view);
  return { shown:shown.join(""), more:more.join("") };
}
function _activityHtml(def,fam){
  const AZ=activityZoneList(def), mg=AZ.length===1&&AZ[0].type==="margin"?AZ[0]:null, machine=fam==="machine";
  if(AZ.length&&!mg) return `<div class="eng-kind-desc">${AZ.length} activity zone${AZ.length>1?"s":""}: edit them in the Element Builder › Operator / Risk Zones.</div>`;
  return `<label class="fpb-chk eng-place"><input type="checkbox" id="eng-eAct" ${mg?"checked":""}> Activity zone: a safety cell (VR / AR, robot cell, class area)</label>`+
    (mg?`<div class="row eng-actrow"><span class="eng-kind-desc">Beyond it (${ulbl()})</span><input type="number" id="eng-eActFt" step="0.5" min="0" value="${valLen(+mg.ft||0)}" title="How far the zone reaches past the item on every side (0 = the item itself)">`+
        `<span class="eng-kind-desc">People</span><input type="number" id="eng-eActPpl" step="1" min="0" value="${mg.people!=null?mg.people:1}" title="People inside while it is in use"></div>`+
        `<label class="fpb-chk eng-place"><input type="checkbox" id="eng-eActFence" ${mg.fenced?"checked":""}> Fenced: blocks walking, ADA routes and egress at all times</label>`+
        `<div class="eng-kind-desc">Nothing may stand in it. While in use${machine?" (In active use above)":""}, walking routes go around it and another operator inside it is a conflict; ${mg.fenced?"the fence blocks egress.":"egress may cross it."}</div>`:"");
}
function itemPanelHtml(e,def){
  if(!def){ return `<h3>Element</h3>`+panelFoot(delBtn()); }
  const fam=itemFamily(def,e), worst=state.workZoneMode==="worst", isItem=window.Boe&&Boe.isItemDef(def);
  const src=window.AssetLibrary&&!e.structural?AssetLibrary.sourceOf(def):null, L=def.library||{};
  const std=L.assetId&&window.AssetLibrary?AssetLibrary.findStandard(L.assetId):null, libRev=std?AssetLibrary.revOf(std):0;
  const older=std&&src&&src.kind==="standard"&&L.rev&&L.rev<libRev;
  const st=isItem?Boe.status(def):null, wrong=st&&st.state==="wrong";
  const ws=window.Workstations&&!e.structural?Workstations.of(def):null;
  const copies=e.structural||e.floor?[def]:itemsOfType(def), n=copies.length;
  const typeName=esc(itemBaseName(def)||def.short||"item");
  let h="";
  // ---- header ----
  const srcTxt=src?(src.kind==="standard"?`Standard library v${L.rev||1}`:src.kind==="mine"?"My library":src.kind==="custom"?"Custom":"Library"):"";
  h+=`<div class="eng-hd">${ws?wsCrumbHtml(def):""}<h3 class="eng-title">${esc(def.label||def.short||"Element")}</h3><div class="sub">${esc(itemKindText(def,e,fam))}${srcTxt?` · ${srcTxt}`:""}</div>`;
  const chips=[];
  if(def.tag) chips.push(_chip("tag",esc(def.tag)));
  if(e.locked) chips.push(_chip("lock","🔒 locked","Locked: it can't be dragged. Lock (left rail) unlocks it."));
  const chairP=fam==="furniture"&&def.subtype==="chair"?chairLinks().find(l=>l.chair.id===def.id):null;
  if(chairP) chips.push(chairP.p?_chip("ws",`🪑 at ${esc(chairP.p.surface.label||chairP.p.surface.id)} · ${SIDE_TXT[chairP.p.side]}`,"The table this chair sits at (Seat, below)"):_chip("warn","⚠ loose","Not at a table: it blocks walking where it's drawn"));
  if(wrong) chips.push(_chip("warn",`⚠ listed in ${esc(st.home.name)} · standing in ${esc(st.where)}`));
  else if(st&&st.home) chips.push(_chip("ok",`✓ ${esc(st.home.name)}`));
  { const fc=window.SafetyRules&&(fam==="machine"||fam==="building"||fam==="furniture")?SafetyRules.fireClassesOf(def):[];
    if(fc.length) chips.push(_chip("fire",`🔥 ${fc.join(" ")}`,`Fire classes ${fc.join(", ")}: ${SafetyRules.fireLabel(def)}`));
    const ec=window.SafetyRules?SafetyRules.extClassesOf(def):[]; if(ec.length) chips.push(_chip("ok",`🧯 ${ec.join(" ")}`,"Extinguisher rating")); }
  if(L.zonesPlaceholder&&fam==="machine") chips.push(_chip("warn","⚠ zones are a first guess","The work zones came from the library as placeholder values: check them in the Element Builder"));
  if(chips.length) h+=`<div class="eng-chips">${chips.join("")}</div>`;
  h+=libBarHtml(def,std,src,older,libRev);
  // quick actions; Lock, Duplicate and Delete are on the rail (left)
  const more=[];
  if(isItem){ more.push(`<button type="button" id="eng-eOff" title="Take it off the plan; it stays on the equipment list (To place). Same as Delete on the rail.">Take off the plan</button>`);
    more.push(`<button type="button" class="danger" id="eng-eDelProj" title="Remove it from the equipment list, the plan and the project">Delete from the project…</button>`); }
  else more.push(`<button type="button" class="danger" id="eng-delSel">Delete</button>`);
  if(n>1&&!e.structural&&!e.floor) more.push(`<button type="button" id="eng-mFork" title="Its settings stop following the other ${n-1} cop${n-1>1?"ies":"y"}">Make this copy its own type</button>`);
  if(src&&!e.structural) more.push(`<button type="button" id="eng-mLib">Save to library…</button>`);
  if(ws) more.push(`<button type="button" id="eng-mWsSel">Select the whole station</button>`);
  if(L.assetId&&window.LibraryManager) more.push(`<button type="button" id="eng-mInfo">Library info…</button>`);
  h+=`<div class="eng-tools">`+(e.structural||e.floor?"":`<button class="fpb-btn" id="eng-eTurn" title="Turn it 90°">⟳ Turn 90°</button>`)+
     (e.structural||fam==="furniture"?"":`<button class="fpb-btn" id="eng-eSettings" title="Footprint, work zones, noise, PPE… in the Element Builder">✎ Builder</button>`)+
     `<div class="eng-more-w"><button class="fpb-btn eng-dots" id="eng-eMore" aria-haspopup="true" aria-expanded="false" title="More: take it off the plan, delete it from the project…">⋯</button><div class="eng-menu" id="eng-eMenu" hidden>${more.join("")}</div></div></div></div>`;
  // Below the header the panel is three tabs (M.itemTab; a newly selected item opens on Here):
  // Here (this copy: the "now" switch, its station, position, seat), Every copy (the type's settings
  // and values: they change every copy) and Record (tag, list room, library).
  const head=h; h="";
  let ty="", rec="";
  // ---- now: the switch the simulations read ----
  if(fam==="machine"&&!e.floor){
    const zN=["operatorFootprints","maintenanceFootprints","kickbackVectors","materialVectors"].reduce((k,key)=>k+((def[key]||[]).filter(q=>q&&q.type&&q.type!=="none").length),0);
    h+=`<div class="eng-live"><label class="fpb-chk eng-place eng-switch"><input type="checkbox" id="eng-eActive" ${e.activeUse||worst?"checked":""} ${worst?"disabled":""}> In active use</label>`+
       `<div class="eng-kind-desc">${zN?`Its ${zN} work zone${zN>1?"s":""} (operator, kickback…) count while it runs.`:"No work zones yet: add them in the Element Builder › Operator / Risk Zones."}${worst?" Simulation settings count every machine (worst case).":""}</div></div>`;
  } else if(fam==="furniture"&&(FURNITURE_TYPES[def.subtype]||{}).surface){
    const fr=PlanSync.frame(), seats=fr?allZoneDefs().filter(c=>isChairDef(c)&&state.zones[c.id]&&state.zones[c.id].included!==false).map(c=>chairPairing(c,state.zones[c.id],fr.wFt,fr.hFt,1)).filter(p=>p&&p.surface===def).length:0;
    const ch=chairLinks().filter(l=>l.p&&l.p.surface===def);
    if(seats) h+=`<div class="eng-live"><label class="fpb-chk eng-place eng-switch"><input type="checkbox" id="eng-tUse" ${e.activeUse||worst?"checked":""} ${worst?"disabled":""}> In use now: ${seats} chair${seats>1?"s":""} pulled out</label>`+
      `<div class="eng-kind-desc">${worst?"Worst case: every seat counts.":"In use, each chair takes its seat at the edge (dashed); not in use, chairs that tuck take no floor."} ${tipHtml("An item on the table marked Active use counts too.")}</div>`+
      `<div class="eng-mem eng-chairs"><div class="eng-mem-h">Chairs (${ch.length})</div>${ch.map(l=>`<button type="button" class="eng-mem-row" data-mk="element" data-mid="${esc(l.chair.id)}">🪑 ${esc(l.chair.label||l.chair.id)} <small>${SIDE_TXT[l.p.side]}${l.p.byHand?" · picked":""}</small></button>`).join("")}</div></div>`;
  } else if(window.SafetyRules&&SafetyRules.isCapture(def)){
    const z=state.zones[e.id], run=SafetyRules.isRunning(def,z);
    h+=`<div class="eng-live"><label class="fpb-chk eng-place eng-switch"><input type="checkbox" id="eng-vRun" ${run?"checked":""}> Running</label>`+
       `<div class="eng-kind-desc">${run?`Captures fumes within ${dim(SafetyRules.captureReachFt(def))} of its inlet (Code checks, Rules, fume heatmap).`:"Off: it captures nothing, so the fume sources it serves fail the capture check."}</div></div>`;
  } else if(!e.structural&&!e.floor&&activityZoneList(def).length){
    h+=`<div class="eng-live"><label class="fpb-chk eng-place eng-switch"><input type="checkbox" id="eng-eActUse" ${e.activeUse||worst?"checked":""} ${worst?"disabled":""}> In use now</label><div class="eng-kind-desc">Its activity zone is closed to everyone else while in use.</div></div>`;
  }
  // ---- workstation ----
  if(ws) h+=wsItemHtml(def);
  else if(isItem&&window.Workstations&&Boe.surfaceOf){ const sf=Boe.surfaceOf(def), sws=sf&&Workstations.of(sf);
    if(sws){ const k=Workstations.stations(sws.type).length;
      h+=`<div class="eng-live eng-ws-in"><div class="eng-ws-in-h">On <b>⬡ ${esc(Workstations.name(sws))}</b>'s table, not part of the station</div>`+
         `<div class="eng-kind-desc">Stations of one kind hold the same things. Add it and ${k>1?`all ${k} stations get one`:"it moves with the station"}; leave it out and it's a separate item that happens to sit there.</div>`+
         `<div class="btn-row"><button class="fpb-btn" id="eng-wsJoinItem">⬡ Add to the station${k>1?` (all ${k})`:""}</button></div></div>`; } }
  // ---- this copy ----
  { let b=`<div class="eng-cgrid"><div class="pf"><label>Position (${ulbl()})</label><div class="row"><input type="number" id="eng-eX" step="0.25" value="${valLen(e.x)}" aria-label="Position across"><input type="number" id="eng-eY" step="0.25" value="${valLen(e.y)}" aria-label="Position down"></div></div>`;
    b+=`<div class="pf"><label>Turn (°)</label><div class="row"><input type="number" id="eng-eRot" step="15" value="${Math.round(e.rot||0)}"><button class="fpb-btn" id="eng-eRotL" title="15° (Shift: 90°)">⟲ 15°</button><button class="fpb-btn" id="eng-eRotR" title="15° (Shift: 90°)">⟳ 15°</button></div></div>`;
    b+=`<div class="pf"><label>Size (${ulbl()})</label><div class="row"><input type="number" id="eng-eW" step="0.25" min="0.5" value="${valLen(e.w)}"><input type="number" id="eng-eH" step="0.25" min="0.5" value="${valLen(e.h)}"></div>`+
       (n>1?`<div class="eng-kind-desc">Changing the size makes this copy its own type.</div>`:"")+`</div>`;
    let sits="";
    if(fam==="furniture"&&(def.subtype==="chair"||def.subtype==="shelf"||def.subtype==="cabinet")) b+=`</div><div>`;
    if(fam==="furniture"&&def.subtype==="chair") b+=chairPanelHtml(def);
    if(fam==="furniture"&&(def.subtype==="shelf"||def.subtype==="cabinet")){ const lv=itemLevel(def)==="on"?"floor":itemLevel(def);
      b+=`<div class="pf"><label>Level</label><div class="eng-kinds" id="eng-fLevel" role="group">${Object.entries(ITEM_LEVELS).map(([k,v])=>`<button type="button" data-k="${k}" class="${k===lv?"on":""}" aria-pressed="${k===lv}">${esc(v)}</button>`).join("")}</div>`+
         `<div class="eng-kind-desc">${lv==="above"?"Over a bench or on a wall: takes no floor and doesn't narrow aisles, and it can overlap what's under it. What's stored on it still counts for fire.":lv==="under"?"Under a table, inside its footprint: no chair tucks on that side.":"Stands on the floor."}</div></div>`;
      sits=lv==="floor"?"on the floor":lv; }
    b+=`</div>`;
    if(isItem&&!e.structural){ const sf=Boe.surfaceOf(def); if(sf){ b+=readRow("Sits on",esc(sf.label)+(sf.tag?` · ${esc(sf.tag)}`:"")); if(!sits) sits=`on ${esc(sf.label)}`; } }
    h+=`<div class="eng-tsec" data-sec="copy">${b}</div>`; }
  // ---- every copy of the type ----
  if(!e.structural&&!e.floor){
    let b="", moreExtra="";
    if(n>1){ const one=M.typeScope==="one";
      b+=`<div class="eng-kinds eng-scope" id="eng-tScope" role="group" aria-label="Changes here apply to"><button type="button" data-k="all" class="${one?"":"on"}" aria-pressed="${!one}">All ${n} copies</button><button type="button" data-k="one" class="${one?"on":""}" aria-pressed="${one}">Only this one</button></div>`+
         `<div class="eng-kind-desc">${one?"Your next change in this tab makes this copy its own type; the other copies keep theirs.":`Changes here apply to ${n===2?"both copies":`all ${n} copies`} of ${typeName} in the project.`}</div>`; }
    else b+=`<div class="eng-kind-desc eng-tnote">Settings for every ${typeName}. It's the only one so far; copies you add (Duplicate) share them.</div>`;
    if(fam==="machine"){
      const zs=[["operatorFootprints","operator"],["maintenanceFootprints","maintenance"],["kickbackVectors","kickback"],["materialVectors","material"]].filter(([k])=>(def[k]||[]).some(q=>q&&q.type&&q.type!=="none")).map(([,l])=>l);
      b+=`<div class="pf"><label>Work zones</label><div class="row eng-zrow"><span class="eng-kind-desc">${zs.length?esc(zs.join(" · ")):"none yet"}</span><button class="fpb-btn" id="eng-eZones" title="Draw or change them in the Element Builder › Operator / Risk Zones">Edit…</button></div></div>`;
    }
    if(fam==="furniture"){
      const ft=def.subtype||"table", lvl=Math.min(3,Math.round((def.variableAttrs&&def.variableAttrs.flammability)||0)), on=ridersOf(e).length, sp=def.zoneSpec, sides=sp&&sp.sides&&sp.sides.length?sp.sides.join(", "):"none";
      b+=`<div class="pf"><label>Type</label><div class="eng-kinds eng-kinds3" id="eng-fType" role="group">${Object.entries(FURNITURE_TYPES).map(([k,v])=>`<button type="button" data-k="${k}" class="${k===ft?"on":""}" aria-pressed="${k===ft}">${v.label}</button>`).join("")}</div>`+
         `<div class="eng-kind-desc">${ft==="chair"?"Its own asset; in the simulations it is where a person sits (see Seat).":ft==="mat"?"Walkable: people walk over it and machines can stand on it; it never blocks aisles, ADA routes or egress.":(FURNITURE_TYPES[ft]||{}).surface?`Holds benchtop machines (3D printers, desktop lasers, solder stations…): they can sit on it without counting as an overlap, and move with it. ${on?`<b>${on} item${on>1?"s":""}</b> on it now.`:""}`:"Closed storage: blocks the floor, holds no machines."}</div></div>`;
      if(ft!=="mat"&&ft!=="chair"){
        b+=`<div class="pf"><label>Usable zone</label><div class="row eng-zrow"><span class="eng-kind-desc">${esc(sides)}${sp&&sp.sides&&sp.sides.length?` · ${dim(sp.depth)} deep`:""}</span><button class="fpb-btn" id="eng-fZone" title="Which sides people use, how deep, its size and name">Edit…</button></div></div>`;
        b+=`<div class="pf"><label>Stored on it</label><div class="eng-kinds" id="eng-fStore" role="group">${STORAGE_LEVELS.map((t,i)=>`<button type="button" data-k="${i}" class="${i===lvl?"on":""}" aria-pressed="${i===lvl}">${t}</button>`).join("")}</div>`+
           `<div class="eng-kind-desc">${lvl===3?"Flammable liquids belong in an approved flammables cabinet (Library › Safety; OSHA 1910.106, NFPA 30). Fire classes A and B.":lvl===2?"Wood, paper, cardboard, plastics, filament: adds to the fire heatmap, and must stay 35 ft from hot work (welding, cutting, grinding).":lvl===1?"Metal parts and hand tools: little to burn.":"Empty, or non-combustible."}</div></div>`;
      }
    } else if(fam!=="building"){
      const under=def.benchtop?M.elements.find(o=>o!==e&&isSurfaceDef(defOf(o.defId))&&_ptInInst({x:e.x,y:e.y},o)):null;
      const plc=`<div class="pf"><label>Placement</label>`+
         `<div class="eng-pills"><label class="eng-pill"><input type="checkbox" id="eng-eBench" ${def.benchtop?"checked":""}> ▭ Sits on a table or shelf</label></div>`+
         `<div class="eng-kind-desc">${def.benchtop
              ? (under?`On <b>${esc((defOf(under.defId)||{}).label||"a table")}</b>: not an overlap. Its noise, fire and fume risks still count.`:"Not on a table or shelf yet: drag it onto one.")
              : "Stands on the floor."}</div></div>`;
      if(fam!=="machine"&&!def.benchtop) moreExtra=plc.replace('<div class="pf"><label>Placement</label>','<div>'); else b+=plc;
    }
    // fire & hazards (safety_rules.js): what can burn, and the flags the checks read
    if(window.SafetyRules&&(fam==="machine"||fam==="building")){ const SR=SafetyRules, cl=SR.fireClassesOf(def), guess=!SR.fireClassesExplicit(def);
      b+=`<div class="pf"><label>Fire classes it can start</label>${fireClassSeg("tFire",cl,"Fire classes")}<div class="eng-kind-desc">${fireAdviceHtml(cl)}${guess?" <i>Estimated from its fire rating and power: click to set.</i>":""}</div></div>`;
      if(fam==="machine") b+=`<div class="pf"><label>Hazards ${tipHtml(`Hot work keeps combustible storage ${SR.LIMITS.hotWork} ft away (OSHA 1910.252); arc light must be screened from anyone within ${SR.LIMITS.arcFlash} ft (ANSI Z49.1).`)}</label><div class="eng-pills">`+
        `<label class="eng-pill" title="Sparks, slag or flame (welding, cutting, grinding)"><input type="checkbox" id="eng-tHot" ${SR.isHotWork(def)?"checked":""}> 🔥 Hot work</label>`+
        `<label class="eng-pill" title="Welding arc or plasma light"><input type="checkbox" id="eng-tArc" ${SR.isArcFlash(def)?"checked":""}> ⚡ Arc flash</label></div>`+
        (!SR.hazardExplicit(def,"hotWork")||!SR.hazardExplicit(def,"arcFlash")?`<div class="eng-kind-desc"><i>Guessed from its name: click to set.</i></div>`:"")+`</div>`;
    }
    if(window.SafetyRules&&SafetyRules.isExtinguisher(def)){ const SR=SafetyRules, ec=SR.extClassesOf(def), t=SR.extTypeOf(def);
      b+=`<div class="pf"><label>Rated for</label>${fireClassSeg("tExt",ec,"Extinguisher rating")}<div class="eng-kind-desc">${t?`<b>${esc(t.label)}</b>${t.note?`: ${esc(t.note)}`:""}. `:""}Covers ${ec.length?ec.map(k=>`${k} within ${SR.travelFt(k,ec)} ft`).join(", "):"nothing"} (NFPA 10). Match it to the label on the extinguisher (e.g. 4-A:80-B:C).</div></div>`;
    } else if(def.subtype==="sand") b+=`<div class="eng-kind-desc">Dry sand: a stopgap for small Class D (metal) fires, counted as Class D within ${SafetyRules.TRAVEL_FT.D} ft.</div>`;
    else if(def.subtype==="flammables_cabinet") b+=`<div class="eng-kind-desc">Approved storage for flammable liquids (IPA, solvents, finishes; OSHA 1910.106, NFPA 30). Code checks look for one when a machine uses Class B liquids. Its contents are a Class B hazard: keep a B-rated extinguisher within ${SafetyRules.TRAVEL_FT.B} ft.</div>`;
    const opt=_optRows(def,fam); opt.more=moreExtra+opt.more;
    b+=`<div class="pf"><label>Floor &amp; access</label>${opt.shown}${_activityHtml(def,fam)}`+
       (opt.more?`<details class="eng-more"><summary>More options</summary>${opt.more}</details>`:"")+`</div>`;
    ty+=`<div class="eng-tsec" data-sec="type">${b}</div>`;
  }
  // ---- values (read-only) ----
  if(fam==="machine"||fam==="safety"||fam==="amenity"||fam==="building"){
    const va=def.variableAttrs||{}, cells=[];
    const nz=Number.isFinite(def.dba_active)?def.dba_active:va.noiseDb, risk=Number.isFinite(def.risk)?def.risk:def.operationRisk;
    if(Number.isFinite(nz)) cells.push([nz,"dBA working",nz>=85]);
    if(Number.isFinite(risk)&&fam==="machine") cells.push([risk,"risk",risk>=4]);
    if(Number.isFinite(va.flammability)) cells.push([va.flammability,"fire",va.flammability>=3]);
    if(Number.isFinite(va.smellFumes)) cells.push([va.smellFumes,"fumes",va.smellFumes>=3]);
    if(Number.isFinite(va.chemical)) cells.push([va.chemical,"chemical",va.chemical>=3]);
    if(Number.isFinite(def.schedule_prob)&&fam==="machine") cells.push([Math.round(def.schedule_prob*100)+"%","in use",false]);
    if(def.coverage>0&&!(window.SafetyRules&&SafetyRules.isExtinguisher(def))) cells.push([dim(def.coverage),"reach",false]);
    let b=cells.length?`<div class="eng-vgrid">${cells.map(([v,l,hi])=>`<div class="eng-v${hi?" hi":""}"><b>${esc(String(v))}</b><span>${l}</span></div>`).join("")}</div>`:"";
    const ppe=Array.isArray(va.ppe)?va.ppe:[];
    if(ppe.length) b+=`<div class="eng-ppe">${ppe.map(p=>`<span>${esc(p)}</span>`).join("")}</div>`;
    if(def.water&&(def.water.drain||def.water.leak>0)) b+=readRow("Water",`${def.water.drain?"needs a floor drain":"no drain needed"}${def.water.leak>0?` · leak level ${def.water.leak} (reach ${3+3*def.water.leak} ft)`:""}`);
    if(L.make||L.generic) b+=readRow("From library",esc(L.make?`${L.make} ${L.model||""}`.trim():"typical values"));
    const links=(Array.isArray(def.docs)?def.docs.map(x=>`<a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.url)}">${esc(x.label)} ↗</a>`):[])
      .concat((Array.isArray(def.sources)?def.sources:[]).map((u,i)=>`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">source ${i+1}</a>`));
    if(links.length) b+=`<div class="eng-docs">${links.join("")}</div>`;
    if(b) b+=`<div class="eng-kind-desc">Change these in the Element Builder.</div>`;
    const sum=[Number.isFinite(nz)?`${nz} dBA`:"",Number.isFinite(risk)&&fam==="machine"?`risk ${risk}`:"",def.coverage>0?`reach ${dim(def.coverage)}`:""].filter(Boolean).join(" · ");
    if(b) ty+=`<div class="eng-tsec" data-sec="vals"><div class="eng-sh t eng-tsh">Values<span class="eng-sum">${sum}</span></div>${b}</div>`;
  }
  // ---- equipment list & library ----
  if(!e.structural){
    let b="";
    if(isItem){
      const rs=Boe.rooms();
      b+=`<div class="pf"><label>Tag</label><input type="text" id="eng-eTag" value="${esc(def.tag||"")}" style="font-family:var(--mono)" aria-label="Asset tag"></div>`+
         `<div class="pf"><label>List room</label><select id="eng-eRoom" aria-label="List room"><option value="">Not in a room</option>${rs.map(r=>`<option value="${esc(r.id)}" ${r.id===def.boeRoom?"selected":""}>${esc(r.name)}</option>`).join("")}</select>`+
         (wrong?`<div class="eng-kind-desc eng-warn">Listed in <b>${esc(st.home.name)}</b> but standing in <b>${esc(st.where)}</b>.</div>`:"")+`</div>`;
    }
    if(src){ const dF=L.derivedFrom;
      b+=`<div class="pf"><label>Source</label><div class="eng-src"><span class="eng-srcbadge ${src.kind}">${esc(src.kind==="custom"?"Custom":src.kind==="standard"?"Standard":src.kind==="mine"?"My library":"Library")}</span> <span class="eng-kind-desc">${esc(src.label)}</span></div>`+
        `<div class="eng-kind-desc">Type ID <code>${esc(itemTypeKey(def))}</code>${n>1?` · ${n} of this type`:""}${dF?` · changed from ${esc(dF)}`:""}${L.assetId?` · version ${L.rev||"not recorded"} <button type="button" class="link-btn" id="eng-eInfo">Info…</button>`:""}</div>`+
        (older?`<div class="eng-kind-desc eng-warn">The library has version ${libRev}: review it in Library › Updates.</div>`:"")+`</div>`;
      const btns=[];
      if(src.kind!=="standard") btns.push(`<button class="fpb-btn" id="eng-eMine" title="Keep this item (size, footprint, work zones, values) in My library, to place in any project in this browser. It doesn't change the standard library.">${src.kind==="mine"?"Update it in My library":"Save to My library"}</button>`);
      if(std&&src.kind==="standard") btns.push(`<button class="fpb-btn" id="eng-eStd" title="Write this element's size, footprint, work zones and values to standard-library/assets/${esc(std.category)}/${esc(std.id)}.json">Save to standard library</button>`);
      if(btns.length) b+=`<div class="btn-row">${btns.join("")}</div>`;
      if(!std||src.kind!=="standard"){ const lib=AssetLibrary.libraries().find(l=>l.builtIn), cats=lib?lib.categories:[];
        if(cats.length) b+=`<details class="eng-std"><summary>Add to the standard library</summary><div class="pf"><label>Category</label><select id="eng-eStdCat">${cats.map(c=>`<option value="${esc(c.id)}" ${c.id===(def.elementClass==="amenity"?"safety":"bench")?"selected":""}>${esc(c.label)}</option>`).join("")}</select></div><button class="fpb-btn" id="eng-eStdAdd">Add as a new library item</button></details>`; }
    }
    const sum=[def.tag?esc(def.tag):"",st&&st.home?esc(st.home.name):"",src?(src.kind==="standard"?`v${L.rev||1}`:src.kind==="mine"?"My library":src.kind==="custom"?"custom":""):""].filter(Boolean).join(" · ");
    if(b) rec+=`<div class="eng-tsec" data-sec="list">${b}</div>`;
  }
  const tabs=[["here","Here",h],["type",`Every copy <small>${n}</small>`,ty],["rec","Record",rec]].filter(t=>t[2]);
  if(tabs.length<2) return head+h+ty+rec;
  if(M._tabFor!==e.id){ M._tabFor=e.id; M.itemTab="here"; }   // each newly selected item opens on Here; redraws keep the tab
  const cur=tabs.some(t=>t[0]===M.itemTab)?M.itemTab:"here";
  return head+`<div class="eng-tabs" role="tablist" aria-label="Item information">${tabs.map(([k,l])=>`<button type="button" role="tab" data-tab="${k}" class="${k===cur?"on":""}" aria-selected="${k===cur}" title="${k==="here"?"This copy: where it is and what it's doing":k==="type"?`What every ${typeName} is: changes apply to all ${n}`:"Tag, list room and library"}">${l}</button>`).join("")}</div>`+
    tabs.map(([k,,body])=>`<div class="eng-tpane" data-tab="${k}" role="tabpanel"${k===cur?"":" hidden"}>${body}</div>`).join("");
}
/* The standard-library bar under a library item's title (every tab): a newer version to take
   (Update all copies · Review), changes made here to save as the next version (Save · Publish),
   or "same as the library". */
function libBarHtml(def,std,src,older,libRev){
  if(!std||!src||src.kind!=="standard"||!window.AssetLibrary) return "";
  const L=def.library||{};
  if(older){
    const u=AssetLibrary.updates().find(x=>x.asset&&x.asset.id===std.id&&x.defs.includes(def)), k=u?u.defs.length:1, what=u?u.fields.map(f=>f.label):[];
    return `<div class="eng-libbar warn" role="status"><div class="eng-libbar-t"><b>Library version ${libRev} is out</b> · this project has v${L.rev}${what.length?`<small>Changed: ${esc(what.join(", "))}</small>`:""}</div>`+
      `<div class="btn-row"><button type="button" class="fpb-btn primary" id="eng-libUpd" title="Take the new version's values. Values you changed in this project are kept (Review to choose).">Update ${k>1?`all ${k} copies`:"it"} to v${libRev}</button>`+
      `<button type="button" class="link-btn" id="eng-libReview">Review…</button></div></div>`;
  }
  const ch=AssetLibrary.changedFromLibrary(def,std).filter(f=>std.make||f!=="Make and model");
  if(ch.length) return `<div class="eng-libbar edit"><div class="eng-libbar-t"><b>Changed here</b> from library v${libRev}<small>${esc(ch.join(", "))}</small></div>`+
    `<div class="btn-row"><button type="button" class="fpb-btn primary" id="eng-libSave" title="Write these values to standard-library/assets/${esc(std.category)}/${esc(std.id)}.json as version ${libRev+1}; every copy in this project takes it">Save as v${libRev+1}</button>`+
    `<button type="button" class="fpb-btn" id="eng-libPub" title="Send it to the shared library on GitHub: opens Contribute with this item ticked">Publish…</button></div></div>`;
  return `<div class="eng-libbar ok"><small>Standard library v${libRev} · same as the library</small></div>`;
}
// Nothing selected: the plan at a glance. Checks (the shared safety rules, EngineRules), rooms, what's locked.
let _chkKey="", _chkRes=null;
function planChecks(){
  if(!window.EngineRules) return [];
  const k=M.elements.map(e=>e.id+":"+e.x+","+e.y+","+e.w+","+e.h+","+(e.rot||0)+(e.activeUse?"u":"")).join("|")+"#"+M.walls.length+"#"+M.openings.map(o=>o.exit?1:0).join("")+"#"+_persistGen+"#"+JSON.stringify((typeof state!=="undefined"&&state.engineRules)||{});
  if(k!==_chkKey||!_chkRes){ _chkKey=k; _chkRes=EngineRules.evaluate(); }
  return _chkRes;
}
function overviewHtml(){
  const pname=window.Plans&&Plans.multi()?Plans.nameOf(Plans.activeId()):"This floor plan";
  const its=M.elements.filter(e=>!e.structural&&!e.floor), off=window.Boe?Boe.items().filter(d=>!Boe.placed(d)).length:0;
  const rooms=M.rooms.filter(r=>PlanRender.validRoom(M,r));
  let h=`<div class="eng-hd"><h3 class="eng-title">${esc(pname)}</h3><div class="sub">${rooms.length} room${rooms.length===1?"":"s"} · ${its.length} item${its.length===1?"":"s"} placed${off?` · ${off} to place`:""}. Click something on the plan to change it.</div></div>`;
  // checks
  const res=planChecks(), cnt={fail:0,warn:0,pass:0,info:0,na:0}; res.forEach(r=>cnt[r.status]++);
  const DOT={pass:"#39b57a",warn:"#e0913a",fail:"#e5545c",info:"#4f9dff",na:"#6c7890"};
  const order={fail:0,warn:1,info:2,pass:3,na:4};
  let cb=res.length?"":`<div class="eng-kind-desc">The rules module isn't loaded.</div>`;
  for(const r of res.slice().sort((a,b)=>order[a.status]-order[b.status])){
    const f=(r.findings||[]).filter(x=>x&&x.msg), bad=r.status==="fail"||r.status==="warn";
    cb+=`<details class="eng-chk" ${bad?"open":""}><summary><i style="background:${DOT[r.status]}"></i><span>${esc(r.label)}</span><b class="st-${r.status}">${r.status==="na"?"n/a":r.status}</b></summary>`+
      (f.length?`<div class="eng-chk-f">`+f.slice(0,6).map(x=>x.elId?`<button type="button" class="eng-mem-row eng-chk-row" data-mk="element" data-mid="${esc(x.elId)}" title="Select it on the plan">${esc(x.msg)}</button>`:`<div>${esc(x.msg)}</div>`).join("")+(f.length>6?`<div>…and ${f.length-6} more</div>`:"")+`</div>`:"")+
      (r.param?`<div class="eng-rule-thr"><label>${esc(r.param.label)}</label><input type="number" data-rule="${esc(r.id)}" step="1" min="0" value="${r.pval}"><span>${esc(r.param.unit)}</span></div>`:"")+`</details>`;
  }
  if(window.CodeChecks||window.Report) cb+=`<div class="btn-row">${window.CodeChecks?`<button class="fpb-btn" id="eng-ccOpen" title="The full Code checks report: egress, ADA, fire, ventilation, with the code sections">Full code checks…</button>`:""}${window.Report?`<button class="fpb-btn" id="eng-report" title="A PDF with the score, every issue, each heatmap over the plan with its code checks, and the equipment list">Report (PDF)</button>`:""}</div>`;
  const csum=cnt.fail||cnt.warn?[cnt.fail?`${cnt.fail} fail`:"",cnt.warn?`${cnt.warn} warn`:""].filter(Boolean).join(" · "):res.length?`all ${cnt.pass} pass`:"";
  h+=`<div class="eng-chk-sum" id="eng-chkSum"><span class="st-fail">${cnt.fail} fail</span> · <span class="st-warn">${cnt.warn} warn</span> · ${cnt.pass} pass ${tipHtml("Recommendations from the safety rules (NFPA, OSHA, ANSI): spacing, extinguisher reach, fume capture, hot work. Click a finding to select the item. Each rule's limit can be changed.")}</div>`;
  h+=panelSec("chk","t","Checks",csum,cb,true);
  // rooms
  if(rooms.length){ let rb="";
    for(const r of rooms){ const A=polyArea(r.nodes), lr=window.Boe?Boe.roomByPlan(r.id):null, li=lr?Boe.items().filter(d=>d.boeRoom===lr.id):[], on=li.filter(d=>Boe.placed(d)).length;
      rb+=`<button type="button" class="eng-mem-row eng-room-row" data-mk="room" data-mid="${esc(r.id)}"><b>${esc(r.name||"Room")}</b><small>${areaTxt(A)} · max ${maxOccupancy(A,r)}${lr?` · ${on}/${li.length} placed`:""}</small></button>`; }
    h+=panelSec("orooms","i","Rooms",`${rooms.length}`,rb,true); }
  // locked
  { const nL=M.elements.filter(e=>e.locked).length, nF=M.walls.filter(w=>w.fixed).length+Object.values(M.nodes).filter(n=>n.fixed).length;
    if(nL||nF||M.layoutLocked){ let lb="";
      if(M.layoutLocked) lb+=`<div class="eng-locked"><span>🔒 Room layout locked</span><button class="fpb-btn" id="eng-unlockLayout">Unlock</button></div>`;
      if(nL) lb+=`<div class="eng-locked"><span>${nL} item${nL>1?"s are":" is"} locked in place</span><button class="fpb-btn" id="eng-unlockAll">Unlock all</button></div>`;
      if(nF) lb+=`<div class="eng-kind-desc">${nF} wall${nF>1?"s or corners are":" or corner is"} fixed in place (select one to unfix it).</div>`;
      h+=panelSec("olock","l","Locked",[M.layoutLocked?"layout":"",nL?`${nL} item${nL>1?"s":""}`:"",nF?`${nF} fixed`:""].filter(Boolean).join(" · "),lb,true); } }
  return h;
}
// Align / space evenly the selected items (their turned outlines), or turn them together.
function _extOf(e){ const r=(e.rot||0)*Math.PI/180; return { x:(Math.abs(Math.cos(r))*e.w+Math.abs(Math.sin(r))*e.h)/2, y:(Math.abs(Math.sin(r))*e.w+Math.abs(Math.cos(r))*e.h)/2 }; }
function selItems(){ return M.selSet.filter(s=>s.kind==="element").map(s=>M.elements.find(e=>e.id===s.id)).filter(e=>e&&!e.structural); }
function arrangeSel(how){
  const all=selItems(), els=all.filter(e=>!e.locked);
  if(els.length<2&&!(how==="turn"&&els.length)){ flash(all.length>els.length?"Locked items stay where they are: unlock them first.":"Select two or more items."); return; }
  if((how==="h"||how==="v")&&all.length<3){ flash("Space evenly needs three or more items."); return; }
  const X=e=>_extOf(e).x, Y=e=>_extOf(e).y, L=e=>e.x-X(e), R=e=>e.x+X(e), T=e=>e.y-Y(e), B=e=>e.y+Y(e);
  commit();
  const ref=all;   // locked items still set the edges
  if(how==="left"){ const v=Math.min(...ref.map(L)); els.forEach(e=>e.x=v+X(e)); }
  else if(how==="right"){ const v=Math.max(...ref.map(R)); els.forEach(e=>e.x=v-X(e)); }
  else if(how==="centre"){ const v=(Math.min(...ref.map(L))+Math.max(...ref.map(R)))/2; els.forEach(e=>e.x=v); }
  else if(how==="top"){ const v=Math.min(...ref.map(T)); els.forEach(e=>e.y=v+Y(e)); }
  else if(how==="bottom"){ const v=Math.max(...ref.map(B)); els.forEach(e=>e.y=v-Y(e)); }
  else if(how==="middle"){ const v=(Math.min(...ref.map(T))+Math.max(...ref.map(B)))/2; els.forEach(e=>e.y=v); }
  else if(how==="h"||how==="v"){ const h=how==="h", lo=h?L:T, ex=h?X:Y, srt=all.slice().sort((a,b)=>(h?a.x-b.x:a.y-b.y));
    const span=Math.max(...srt.map(h?R:B))-Math.min(...srt.map(lo)), tot=srt.reduce((s,e)=>s+2*ex(e),0), gap=(span-tot)/(srt.length-1);
    let cur=Math.min(...srt.map(lo)); for(const e of srt){ if(!e.locked){ if(h) e.x=cur+ex(e); else e.y=cur+ex(e); } cur+=2*ex(e)+gap; } }
  else if(how==="turn"){ const cx=(Math.min(...els.map(L))+Math.max(...els.map(R)))/2, cy=(Math.min(...els.map(T))+Math.max(...els.map(B)))/2;
    els.forEach(e=>{ const dx=e.x-cx, dy=e.y-cy; e.x=cx-dy; e.y=cy+dx; e.rot=((e.rot||0)+90)%360; }); }
  els.forEach(e=>{ e.x=+e.x.toFixed(3); e.y=+e.y.toFixed(3); saveEl(e); wsEdited(e.id); });
  render(); persist();
}
function _renderProps(){
  let h="";
  { const k=M.sel?M.sel.kind+":"+M.sel.id:""; if(M._scopeSel!==k){ M._scopeSel=k; M.typeScope="all"; } }
  { const stn=stationSel(); if(stn){ propsEl.innerHTML=stationPanelHtml(stn); wireProps(); return; } }
  if(M.selSet.length>1){
    const cnt={}; M.selSet.forEach(s=>cnt[s.kind]=(cnt[s.kind]||0)+1);
    const names={element:"item",wall:"wall",opening:"door or window",node:"corner",room:"room"};
    h+=`<div class="eng-hd"><h3 class="eng-title">${M.selSet.length} selected</h3><div class="sub">${Object.entries(cnt).map(([k,n])=>`${n} ${names[k]||k}${n>1?"s":""}`).join(" · ")} — drag any to move the group.</div>`+
       (cnt.element?`<div class="eng-tools"><button class="fpb-btn" id="eng-mTurn" title="Turn them 90° together, around the middle of the group">⟳ Turn 90° together</button></div>`:"")+`</div>`;
    if(cnt.element>=2){ const A=(k,ico,t)=>`<button type="button" class="eng-arr" data-arr="${k}" title="${t}" aria-label="${t}">${ico}</button>`;
      const b=`<div class="eng-arrrow" role="group" aria-label="Align">${A("left","⇤","Align left edges")}${A("centre","↔","Align centres (across)")}${A("right","⇥","Align right edges")}${A("top","⤒","Align top edges")}${A("middle","↕","Align middles (down)")}${A("bottom","⤓","Align bottom edges")}</div>`+
        `<div class="eng-arrrow" role="group" aria-label="Space evenly">${A("h","⟷ Space across","Space evenly: equal gaps, left to right (3 or more)")}${A("v","⇅ Space down","Space evenly: equal gaps, top to bottom (3 or more)")}</div>`+
        `<div class="eng-kind-desc">Locked items stay where they are. Ctrl+Z undoes it.</div>`;
      h+=panelSec("marr","t","Arrange",`${cnt.element} items`,b,true); }
    const wsH=wsMultiHtml(); if(wsH) h+=panelSec("mws","w","Workstation","",wsH,true);
    const ws=M.selSet.filter(s=>s.kind==="wall").map(s=>M.walls.find(w=>w.id===s.id)).filter(Boolean), gs=selWindows();
    let tb="";
    if(ws.length){ const ks=new Set(ws.map(PlanRender.wallKind)); tb+=`<div class="pf"><label>Type of the ${ws.length} selected wall${ws.length>1?"s":""}</label>${kindSeg("mwKind",WK(),[...ks][0],ks.size>1)}</div>`; }
    if(gs.length){ const ks=new Set(gs.map(PlanRender.windowKind)); tb+=`<div class="pf"><label>Type of the ${gs.length} selected window${gs.length>1?"s":""}</label>${kindSeg("mgKind",GK(),[...ks][0],ks.size>1)}</div>`; }
    if(tb) h+=panelSec("mtype","i","Walls &amp; windows","",tb,true);
    propsEl.innerHTML=h; wireProps(); return;
  }
  if(!M.sel){ propsEl.innerHTML=overviewHtml(); wireProps(); return; }
  const {kind,id}=M.sel;
  if(kind==="element"){ const e=M.elements.find(x=>x.id===id); const def=defOf(e.defId);
    h+=itemPanelHtml(e,def);
  } else if(kind==="wall"){ const w=M.walls.find(x=>x.id===id); const wk=PlanRender.wallKind(w), K=WK()[wk];
    h+=`<div class="eng-hd"><h3 class="eng-title">${esc(K.label)}</h3><div class="sub">${dim(wallLenFt(w))} long · ${partOfLinks(parentRoomsOfWall(id))}${w.fixed?" · 📌 fixed":""}</div></div>`;
    { const sv=PlanRender.wallStc(w);
      let tb=`<div class="pf"><label>Type ${tipHtml(esc(K.desc)+(K.blocks?"":" People can walk through it."))}</label>${kindSegStc("wKind",WK(),wk)}</div>`;
      if(wk!=="construction") tb+=`<div class="pf"><label>STC · thickness (${ulbl()}) <span class="eng-hint">${sv!==K.stc?`type default is ${K.stc}`:"higher STC blocks more noise"}</span></label><div class="row">`+
        `<input type="number" id="eng-wStc" min="0" max="80" step="1" value="${sv}" aria-label="Sound rating (STC)"><input type="number" step="0.25" id="eng-pf_wThick" value="${valLen(w.thick)}" aria-label="Thickness"></div></div>`;
      h+=panelSec("wtype","i","Type",`${esc(K.label)}${wk!=="construction"?` · STC ${PlanRender.wallStc(w)}`:""}`,tb,true); }
    let sh="";
    { const pv=wallPivot(w), P=M.nodes[pv], F=M.nodes[pv===w.a?w.b:w.a];
      const lk=(id,on,what)=>`<button type="button" class="eng-lockico${on?" on":""}" id="eng-${id}" aria-pressed="${on}" title="${on?`${what} locked: click to unlock`:`Lock the ${what.toLowerCase()}`}" aria-label="${on?"Unlock":"Lock"} the wall's ${what.toLowerCase()}">${on?"🔒":"🔓"}</button>`;
      sh+=`<div class="pf"><label>Length (${ulbl()}) · direction (°)</label><div class="row eng-wrow"><input type="number" id="eng-wLen" step="0.25" min="0.25" value="${valLen(wallLenFt(w))}" aria-label="Wall length" ${w.fixed?"disabled":""}>${lk("wLockLen",!!w.lockLen,"Length")}`+
         `<input type="number" id="eng-wDir" step="1" value="${+dirDeg(P,F).toFixed(1)}" aria-label="Wall direction in degrees" ${w.fixed?"disabled":""}>${lk("wLockAng",w.lockAng!=null,"Angle")}</div>`+
         `<div class="eng-kind-desc">Around its corner at ${dim(P.x)}, ${dim(P.y)} ${tipHtml("It turns and stretches around the end with more walls. 0° points right, 90° up. A locked length or angle stays as it is while you drag; typing a new value here still changes it.")}</div>`+
         `<label class="fpb-chk eng-place"><input type="checkbox" id="eng-wFix" ${w.fixed?"checked":""}> 📌 Fix in place ${tipHtml("Holds this wall still (both corners) while you adjust the walls around it. Lock on the rail does the same.")}</label></div>`+
         `<details class="eng-std" id="eng-rescale"${M.rescaleOpen?" open":""}><summary>Scale off? Rescale the building from this wall</summary>`+
         `<div class="pf"><label>This wall is really (${ulbl()})</label><div class="row"><input type="number" id="eng-rsLen" step="0.25" min="0.25" placeholder="${valLen(wallLenFt(w))}" aria-label="The wall's true length"><button type="button" class="fpb-btn primary" id="eng-rsGo" disabled>Rescale</button></div>`+
         `<div class="eng-kind-desc" id="eng-rsTxt">Every wall and room grows or shrinks by the same factor. Doors and windows keep their widths; equipment keeps its size and moves with the floor (a station, what's on a table and a chair at its table move together). Ctrl+Z undoes it.</div></div></details>`;
      h+=panelSec("wshape","i","Shape",`${dim(wallLenFt(w))} · ${Math.round(dirDeg(P,F))}°${w.fixed?" · fixed":""}`,sh,true); }
  } else if(kind==="node"){ const n=M.nodes[id];
    const ws=wallsAtNode(id);
    h+=`<div class="eng-hd"><h3 class="eng-title">Corner</h3><div class="sub">Junction of ${ws.length} wall${ws.length===1?"":"s"}.</div></div>`;
    h+=`<button type="button" class="fpb-btn eng-fixbtn${n.fixed?" on":""}" id="eng-nFix" aria-pressed="${!!n.fixed}">${n.fixed?"📌 Fixed in place · Unfix":"📌 Fix this corner"}</button>`+
       `<div class="eng-kind-desc">${n.fixed?"It stays put while you move the walls and corners around it.":"Holds this junction still while you adjust the walls around it; unfix it later."}${ws.some(isLocked)?" Locked walls here move with the corner when you drag it.":""}</div>`;
    h+=`<div class="pf"><label>Position (${ulbl()})</label><div class="row"><input type="number" id="eng-nX" step="0.25" value="${valLen(n.x)}"><input type="number" id="eng-nY" step="0.25" value="${valLen(n.y)}"></div></div>`;
    if(ws.length>=2){
      if(!M.angleMove || !ws.some(w=>w.id===M.angleMove)){ // default: the wall whose far end is freer (fewer walls), then the shorter
        const far=w=>wallsAtNode(w.a===id?w.b:w.a).length; M.angleMove=ws.slice().sort((p,q)=>far(p)-far(q)||wallLenFt(p)-wallLenFt(q))[0].id; }
      const mv=ws.find(w=>w.id===M.angleMove), others=ws.filter(w=>w!==mv);
      if(!M.angleRef || !others.some(w=>w.id===M.angleRef)) M.angleRef=others[0].id;
      const ref=others.find(w=>w.id===M.angleRef), ang=angleAt(id,ref,mv);
      h+=`<div class="pf"><label>Angle between walls (°)</label><div class="row"><input type="number" id="eng-cAng" min="1" max="180" step="1" value="${+ang.toFixed(1)}" aria-label="Angle between the two walls in degrees"></div>`+
         `<div class="eng-quick" role="group" aria-label="Common angles">${[45,90,135,180].map(a=>`<button type="button" class="fpb-btn" data-ang="${a}">${a===180?"Straight":a+"°"}</button>`).join("")}</div></div>`;
      h+=`<div class="pf"><label>Wall that turns</label><select id="eng-cMove" aria-label="Wall that turns">${ws.map(w=>`<option value="${esc(w.id)}" ${w===mv?"selected":""}>${esc(wallShortLabel(w,id))}</option>`).join("")}</select></div>`;
      if(others.length>1) h+=`<div class="pf"><label>Measured from</label><select id="eng-cRef" aria-label="Wall the angle is measured from">${others.map(w=>`<option value="${esc(w.id)}" ${w===ref?"selected":""}>${esc(wallShortLabel(w,id))}</option>`).join("")}</select></div>`;
      h+=`<div class="eng-kind-desc">The turning wall swings around this corner and keeps its length; its far end moves.</div>`;
    }
    
  } else if(kind==="opening"){ const o=M.openings.find(x=>x.id===id);
    h+=`<div class="eng-hd"><h3 class="eng-title">${esc(openingLabel(o))}</h3><div class="sub">${dim(o.w)} wide · ${partOfLinks(parentRoomsOfWall(o.wall))} · drag it along its wall</div></div>`;
    const wRow=extra=>`<div class="pf"><label>Width (${ulbl()})</label><div class="row eng-wrow"><input type="number" id="eng-oW" step="0.25" min="0.5" value="${valLen(o.w)}">${extra||""}</div></div>`;
    if(o.kind==="window"){ const gk=PlanRender.windowKind(o), G=GK()[gk];
      let b=`<div class="pf"><label>Type ${tipHtml(esc(G.desc))}</label>${kindSegStc("oGlaze",GK(),gk)}</div>`+wRow()+stcField("oStc",PlanRender.openingStc(o),G.stc);
      h+=panelSec("win","i","Window",`${esc(G.label)} · ${dim(o.w)}`,b,true); }
    if(o.kind==="door"){ const st=o.style||"single";
      let b=`<div class="pf"><label>Style</label><div class="fpb-seg" id="eng-doorStyleSeg" style="width:100%"><button data-style="single" class="${st==="single"?"on":""}" style="flex:1">Single</button><button data-style="double" class="${st==="double"?"on":""}" style="flex:1">Double</button><button data-style="sliding" class="${st==="sliding"?"on":""}" style="flex:1">Sliding</button></div></div>`;
      b+=wRow(st!=="sliding"?`<button class="eng-lockico eng-flip" id="eng-flipHinge" title="Flip the hinge side" aria-label="Flip the hinge side">⇄</button><button class="eng-lockico eng-flip" id="eng-flipSwing" title="Flip the swing (in / out)" aria-label="Flip the swing">⤢</button>`:"");
      h+=panelSec("door","i","Door",`${st} · ${dim(o.w)}`,b,true);
      h+=`<details class="eng-sec" data-sec="lead" ${secOpen("lead",true)?"open":""}><summary><span class="eng-sh l">Leads to</span><span class="eng-sum">${o.exit?"outside / exit":"another room"}</span></summary><div class="eng-sec-in">`;
      h+=`<div class="pf"><div class="eng-kinds" id="eng-oLeads" role="group" aria-label="Where this door leads">`+
         `<button type="button" data-exit="0" class="${o.exit?"":"on"}" aria-pressed="${!o.exit}">Another room</button>`+
         `<button type="button" data-exit="1" class="${o.exit?"on":""}" aria-pressed="${!!o.exit}">Outside / exit route</button></div>`+
         `<div class="eng-kind-desc">${o.exit
           ? "An <b>egress exit</b>: a way out of the building, or into an exit stair or exit corridor. The egress checks measure everyone's walk to these doors, and their width counts toward exit capacity."
           : "An <b>interior door</b> between rooms. People walk through it on their way out, but it isn't an exit: walking distance carries on through it to an exit door. Choose <i>Outside / exit route</i> only for doors that lead outside or into a protected exit stair or corridor."}</div></div></div></details>`;
    }
  } else if(kind==="room"){ const r=M.rooms.find(x=>x.id===id); const mem=PlanRender.roomMembers(M,r);
    const A=polyArea(r.nodes), occ=maxOccupancy(A,r), lr0=window.Boe?Boe.roomByPlan(r.id):null;
    h+=`<div class="eng-hd"><h3 class="eng-title">${esc(r.name||"Room")}</h3><div class="sub">Room · ${areaTxt(A)} · ${r.nodes.length} corners · drag its label to move it with its walls &amp; doors</div>`+
       `<div class="eng-chips">${_chip("",`max ${occ} people`)}${lr0?(()=>{ const its=Boe.items().filter(d=>d.boeRoom===lr0.id), on=its.filter(d=>Boe.placed(d)).length; return _chip(on<its.length?"warn":"ok",`${its.length} listed · ${on} placed`); })():""}</div>`+
       `<div class="eng-tools"><button class="fpb-btn" id="eng-rSplit" title="Draw a wall from one side of this room to the other to divide it into two rooms">✂ Split with a wall</button></div></div>`;
    { const u=roomOccUse(r), pu=projectOccUse();
      let b=`<div class="pf"><label>Name</label><input type="text" id="eng-rName" value="${esc(r.name)}" style="font-family:var(--sans)"></div>`;
      b+=`<div class="pf"><label>Used as</label><select id="eng-rUse" aria-label="What the room is used for (sets its occupant load factor)"><option value="" ${!r.occUse?"selected":""}>Project default: ${esc(pu.label)} (${pu.ft2} ft²)</option>`+
         OCC_USES.map(x=>`<option value="${x.id}" ${r.occUse===x.id?"selected":""}>${esc(x.label)} (${x.ft2} ${x.basis} ft²)</option>`).join("")+`</select></div>`+
         `<div class="pf"><label>Max occupancy</label><div class="eng-occ"><b>${occ}</b> people</div></div>`+
         `<div class="eng-kind-desc eng-math">${Math.round(A)} sq ft ÷ ${u.ft2} = ${(A/u.ft2).toFixed(1)}, rounded down <details class="eng-more eng-inline"><summary>why?</summary>${Math.round(A)} sq ft ÷ ${u.ft2} ${u.basis} ft² per person (${esc(u.label.toLowerCase())}), rounded down. `+
         `Source: <a href="${OCC_SRC}" target="_blank" rel="noopener">IBC 2021 §1004.5, Table 1004.5</a>. The area is measured to the wall centrelines, so it is a little more than the clear floor. A classroom or XR / training room is 20 ft² per person, a shop 50. Your fire marshal sets the posted number; the egress checks size exits for this load.</details></div>`;
      const allW=mem.walls.concat(mem.interiorWalls).map(wid=>M.walls.find(x=>x.id===wid)).filter(Boolean);
      if(allW.length){ const ks=new Set(allW.map(PlanRender.wallKind));
        b+=`<div class="pf" title="Walls shared with a neighbouring room change for that room too"><label>Make all ${allW.length} walls</label>${kindSeg("rwKind",WK(),[...ks][0],ks.size>1)}</div>`; }
      h+=panelSec("room","i","Room",`${esc(u.label)} · ${u.ft2} ft²`,b,true); }
    if(window.Boe){ const lr=lr0, ne=Boe.isNonEquip(r.id), rs=Boe.rooms();
      const opts=[`<option value="" ${!lr&&!ne?"selected":""}>— not linked —</option>`]
        .concat(rs.filter(x=>!x.planRoom||x.planRoom===r.id).map(x=>`<option value="lr:${esc(x.id)}" ${lr===x?"selected":""}>${esc(x.name)}</option>`))
        .concat([`<option value="new">New list room “${esc(r.name)}”</option>`,`<option value="ne" ${ne?"selected":""}>Not an equipment room</option>`]);
      let b=`<div class="pf"><label>List room</label><select id="eng-rList" aria-label="Equipment list room for this room">${opts.join("")}</select></div>`, sum=ne?"not an equipment room":"not linked";
      if(lr){ const its=Boe.items().filter(d=>d.boeRoom===lr.id), off=its.filter(d=>!Boe.placed(d)).length; sum=off?`${off} to place`:`all ${its.length} placed`;
        b+=readRow("On its list",`${its.length} item${its.length===1?"":"s"} · ${its.length-off} on the plan`);
        if(off) b+=`<div class="btn-row"><button class="fpb-btn primary" id="eng-rAuto" title="Pack the ${off} item${off>1?"s":""} not on the plan yet into this room (tables against the walls, aisles between); Ctrl+Z undoes it">Place ${off} automatically</button></div>`;
        b+=`<div class="eng-kind-desc">The room carries the list room's name: renaming either renames both.</div>`; }
      else if(ne) b+=`<div class="eng-kind-desc">A corridor, office or storage: no equipment list.</div>`;
      else b+=`<div class="eng-kind-desc">What goes in it? Pick a list room, start a new one, or mark it as not an equipment room. You can also do this later on the Equipment page.</div>`;
      b+=`<div class="btn-row"><button class="fpb-btn" id="eng-rOpenList">Open the equipment list</button></div>`;
      h+=panelSec("rlist","l","Equipment list",sum,b,true); }
    { let b=memberList("Walls", mem.walls.map(wid=>{ const w=M.walls.find(x=>x.id===wid); return {kind:"wall",id:wid,label:wallLabel(w)+" · "+dim(wallLenFt(w))}; }));
      if(mem.interiorWalls.length) b+=memberList("Partitions", mem.interiorWalls.map(wid=>{ const w=M.walls.find(x=>x.id===wid); return {kind:"wall",id:wid,label:wallLabel(w)+" (inside) · "+dim(wallLenFt(w))}; }));
      b+=memberList("Doors & windows", mem.openings.map(oid=>{ const o=M.openings.find(x=>x.id===oid); return {kind:"opening",id:oid,label:openingLabel(o)+" · "+dim(o.w)}; }));
      const nD=mem.openings.length, nW=mem.walls.length+mem.interiorWalls.length;
      h+=panelSec("rmem","g","Walls &amp; openings",`${nW} wall${nW===1?"":"s"} · ${nD} door${nD===1?"":"s"} &amp; window${nD===1?"":"s"}`,b||"<div class='eng-kind-desc'>None yet.</div>",false); }
    h+=`<div class="btn-row"><button class="fpb-btn" id="eng-rSelAll" title="Select the room with its own walls, doors and windows (walls shared with another room stay out), to move or delete them together">Select its walls &amp; doors</button></div>`+
       `<div class="eng-kind-desc">Delete on the rail removes the room area only; its walls and doors stay.</div>`;
  }
  propsEl.innerHTML=h; wireProps();
}
// ============================ Add drawer (left) ============================
// docs/ARCHITECTURE.md › Edit plan layout. Two tabs: Equipment (the project's list by room,
// workstations folded into one row, chairs and the table they sit at) and Library. While a
// Build tool is on, the drawer shows what that tool draws next instead.
const DRAW_TOOLS=["wall","curve","room","door","window"];
let _drawerHtml="";
function renderDrawer(){
  if(!drawerEl) return;
  const html=M.drawerOpen?drawerHtml():"";
  if(html===_drawerHtml) return;
  _drawerHtml=html;
  const st=drawerEl.scrollTop, fo=document.activeElement&&drawerEl.contains(document.activeElement)?document.activeElement.id:null;
  drawerEl.innerHTML=html; wireDrawer(); drawerEl.scrollTop=st;
  if(fo){ const f=document.getElementById(fo); if(f){ f.focus(); if(f.type==="search"){ try{ const n=f.value.length; f.setSelectionRange(n,n); }catch(_){} } } }
}
function drawerHtml(){
  if(DRAW_TOOLS.includes(M.tool)) return toolSettingsHtml();
  const t=M.palTab==="library"?"library":"project";
  const off=window.Boe?Boe.items().filter(d=>!Boe.placed(d)).length:0;
  const b=(k,l)=>`<button role="tab" data-pal="${k}" class="${t===k?"on":""}" aria-selected="${t===k}">${l}</button>`;
  return `<div class="eng-dr-hd"><div class="eng-tabs" role="tablist">${b("project",`Equipment${off?` <span class="eng-badge" title="${off} not on the plan yet">${off}</span>`:""}`)}${b("library","Library")}</div></div>`+
    `<div class="eng-dr-body">${t==="library"?libraryHtml():(window.Boe?equipmentTabHtml():projectPaletteHtml())}</div>`;
}
// What the Build tool that's on draws next (change one already drawn in its own panel).
function toolSettingsHtml(){
  const T={wall:"Wall",curve:"Curved wall",room:"Room",door:"Door",window:"Window"}[M.tool];
  let h=`<div class="eng-dr-hd"><div class="eng-dr-title">${T} tool <button type="button" class="link-btn" id="eng-toolDone" title="Back to Select (Esc)">Done</button></div>`+
    `<div class="eng-kind-desc">What it draws next. Change one you've drawn in its own panel.</div></div><div class="eng-dr-body">`;
  if(["wall","curve","room"].includes(M.tool)){
    h+=`<div class="pf"><label>${M.tool==="room"?"Its walls are":"New walls are"} ${tipHtml("Sound rating (STC): higher blocks more noise. A construction line is a drawing guide only: it doesn't make, close or split rooms.")}</label>`+
       `<div class="eng-kinds" id="eng-newWKind" role="group">`+Object.entries(WK()).map(([k,v])=>{ const on=k===(M.wallType||"wall");
         return `<button type="button" data-k="${k}" class="${on?"on":""}" aria-pressed="${on}" title="${esc(v.desc)}">${esc(v.label)}${v.stc?`<small>STC ${v.stc}</small>`:""}</button>`; }).join("")+`</div></div>`;
    h+=`<div class="pf"><label>Thickness (${ulbl()})</label><input type="number" step="0.25" id="eng-pf_wallThick" value="${valLen(M.wallThick)}"></div>`;
    h+=`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-tLockAng" ${M.lockAngles?"checked":""}> Keep angles when dragging walls</label>`;
    h+=`<label class="fpb-chk eng-place"><input type="checkbox" id="eng-tSnap" ${M.snap?"checked":""}> Snap to grid and walls</label>`;
  }
  if(M.tool==="door"){ const st=M.doorStyle||"single";
    h+=`<div class="pf"><label>Style</label><div class="fpb-seg" id="eng-newDoorSeg" style="width:100%">${["single","double","sliding"].map(s=>`<button data-style="${s}" class="${st===s?"on":""}" style="flex:1">${s[0].toUpperCase()+s.slice(1)}</button>`).join("")}</div></div>`;
    h+=`<div class="pf"><label>Width (${ulbl()})</label><input type="number" id="eng-pDoorW" step="0.25" min="0.5" value="${valLen(M.doorW)}"></div>`;
    h+=`<div class="eng-kind-desc">Click on a wall to drop a door. Make it an exit in its panel (Leads to).</div>`;
  }
  if(M.tool==="window"){
    h+=`<div class="pf"><label>Glazing</label>${kindSeg("newGKind",GK(),M.windowGlazing||"standard")}</div>`;
    h+=`<div class="pf"><label>Width (${ulbl()})</label><input type="number" id="eng-pWinW" step="0.25" min="0.5" value="${valLen(M.windowW)}"></div>`;
  }
  return h+`</div>`;
}
// The chair → table links on the plan shown: [{ chair, p }] (p null: loose).
/* Rescale the building by k (a wrong scale, fixed from one known length): every corner moves
   toward the building's top-left corner, so walls and rooms shrink or grow; doors and windows keep
   their widths, walls their thickness. Equipment keeps its size: each item moves with the floor,
   and a workstation, what stands on a table and a chair at its table move as one piece. */
function rescaleBuilding(k){
  const ns=Object.values(M.nodes); if(!(k>0)||Math.abs(k-1)<1e-4||!ns.length) return null;
  const ox=Math.min(...ns.map(n=>n.x)), oy=Math.min(...ns.map(n=>n.y)), sc=p=>({x:ox+(p.x-ox)*k,y:oy+(p.y-oy)*k});
  refreshEls();
  const items=M.elements.filter(e=>!e.structural), byDef=new Map(items.map(e=>[e.defId||e.id,e]));
  const WSm=window.Workstations, links=chairLinks();
  const lead=e=>{ let d=defOf(e.defId||e.id), seen=0;
    while(d&&seen++<4){ const ws=WSm&&WSm.of(d); if(ws&&ws.anchor!==d.id&&byDef.has(ws.anchor)){ d=defOf(ws.anchor); continue; }
      const sf=window.Boe&&Boe.surfaceOf?Boe.surfaceOf(d):null; if(sf&&sf.id!==d.id&&byDef.has(sf.id)){ d=sf; continue; }
      const cl=links.find(l=>l.chair.id===d.id&&l.p); if(cl&&byDef.has(cl.p.surface.id)){ d=cl.p.surface; continue; }
      break; }
    return (d&&byDef.get(d.id))||e; };
  const moved=items.map(e=>{ const a=lead(e), na=sc(a); return { e, x:+(na.x+(e.x-a.x)).toFixed(3), y:+(na.y+(e.y-a.y)).toFixed(3) }; });
  for(const n of ns){ const p=sc(n); n.x=+p.x.toFixed(3); n.y=+p.y.toFixed(3); }
  persist(); if(STORE()) PlanSync.sync({render:false});
  for(const m of moved){ m.e.x=m.x; m.e.y=m.y; saveEl(m.e); }
  refreshEls(); return { k, items:moved.length, walls:M.walls.length };
}
function chairLinks(){
  if(typeof chairPairing!=="function"||!STORE()) return [];
  const fr=PlanSync.frame(); if(!fr) return [];
  const on=new Set(M.elements.map(e=>e.id));
  return allZoneDefs().filter(d=>isChairDef(d)&&on.has(d.id)).map(d=>({ chair:d, p:chairPairing(d,state.zones[d.id],fr.wFt,fr.hFt,1) }));
}
const SIDE_TXT={front:"front",back:"back",left:"left end",right:"right end"};
// Equipment tab: the project's equipment list by room. "To place" = on the list,
// not on the plan yet: click one, then click on the plan.
function equipmentTabHtml(){
  const all=Boe.items(), off=all.filter(d=>!Boe.placed(d)), mode=M.eqMode||(off.length?"off":"all");
  const qq=(M.eqQ||"").trim().toLowerCase(), hit=d=>!qq||[d.label,d.short,d.tag,d.subtype].join(" ").toLowerCase().includes(qq);
  const list=(mode==="off"?off:all).filter(hit), ids=new Set(list.map(d=>d.id));
  const links=chairLinks(), linkOf=new Map(links.map(l=>[l.chair.id,l.p])), chairsAt=new Map();
  links.forEach(l=>{ if(l.p){ const k=l.p.surface.id; chairsAt.set(k,(chairsAt.get(k)||0)+1); } });
  const WSm=window.Workstations;
  let h=`<div class="eng-lib-tools"><input type="search" id="eng-eqQ" placeholder="Search the equipment list…" aria-label="Search the equipment list" value="${esc(M.eqQ||"")}"></div>`;
  h+=`<div class="eng-eq-seg" role="group" aria-label="Show"><button type="button" data-eqmode="off" class="${mode==="off"?"on":""}" aria-pressed="${mode==="off"}">To place · ${off.length}</button><button type="button" data-eqmode="all" class="${mode==="all"?"on":""}" aria-pressed="${mode==="all"}">Everything · ${all.length}</button></div>`;
  if(M.placingDefId||M.placingAsset){ const L=M.placingDefId?(defOf(M.placingDefId)||{}).label:M.placingAsset.label;
    h+=`<div class="eng-placing">Placing <b>${esc(L||"")}</b> · click on the plan <button type="button" class="link-btn" id="eng-stopPlace">Esc to stop</button></div>`; }
  else h+=`<div class="sub">${mode==="off"?(off.length?"Click an item, then click on the plan inside its room. A table brings the items listed on it.":"Everything on the equipment list is on the plan."):"Click an item to find it on the plan, or one that isn't placed to place it."}</div>`;
  const key=d=>(d.boeOn||"")+"|"+itemTypeKey(d)+"|"+(Boe.placed(d)?1:0);
  const grp=defs=>{ const out=[]; for(const d of defs){ const k=key(d), g=out.find(x=>x.k===k); if(g) g.defs.push(d); else out.push({k,defs:[d]}); } return out; };
  const row=(g,lvl)=>{ const d=g.defs[0], n=g.defs.length, pl=g.defs.filter(Boe.placed).length, nxt=g.defs.find(x=>!Boe.placed(x)), st=Boe.status(d);
    const on=!!(M.placingDefId&&g.defs.some(x=>x.id===M.placingDefId)), sel=!!(M.sel&&M.sel.kind==="element"&&g.defs.some(x=>x.id===M.sel.id));
    const chair=typeof isChairDef==="function"&&isChairDef(d), surf=!chair&&typeof isSurfaceDef==="function"&&isSurfaceDef(d);
    const fam=SafetyRules.family(d), kind=chair?"chair":surf?"surf":fam==="machine"||fam==="building"?"tool":"safety";
    let note=nxt?(lvl?`goes on ${esc((Boe.defById(d.boeOn)||{}).label||"a table")}`:(n>1&&pl?`${pl} of ${n} placed`:"")):(st.state==="wrong"?`in ${esc(st.where)}`:"on the plan");
    let warn=st.state==="wrong"&&!nxt;
    if(!nxt&&n===1&&chair&&linkOf.has(d.id)){ const p=linkOf.get(d.id); note=p?`🪑 at ${esc(p.surface.label||p.surface.id)} · ${SIDE_TXT[p.side]}`:"⚠ loose: not at a table"; warn=!p; }
    if(!nxt&&n===1&&surf&&chairsAt.get(d.id)){ const c=chairsAt.get(d.id); note=`🪑 ${c} chair${c>1?"s":""}`; }
    return `<button type="button" class="eng-eq-row${on?" on":""}${sel?" sel":""}${nxt?"":" placed"}" style="padding-left:${8+lvl*16}px" data-eq="${esc((nxt||d).id)}" data-eqplace="${nxt?1:0}" title="${nxt?"Click, then click on the plan to place it":"Find it on the plan"}">`+
      `<i class="eng-eq-g k-${kind}"></i><span class="eng-eq-l">${esc(n>1?labelBase(d.label):d.label)}${note?`<small${warn?' class="eng-warn"':""}>${note}</small>`:""}</span>${n>1?`<b>×${n}</b>`:""}</button>`; };
  const sections=Boe.rooms().map(r=>({r,defs:list.filter(d=>d.boeRoom===r.id)})).concat([{r:null,defs:list.filter(d=>!Boe.room(d.boeRoom))}]).filter(s=>s.defs.length);
  // To place: a room with nothing left to place is one line
  const done=mode==="off"&&!qq?Boe.rooms().filter(r=>!sections.some(s=>s.r===r)).map(r=>({r,n:all.filter(d=>d.boeRoom===r.id).length})).filter(x=>x.n):[];
  for(const s of sections){
    const pr=s.r&&s.r.planRoom&&Boe.planRoomById(s.r.planRoom);
    const other=pr&&window.Plans&&Plans.multi()&&pr.fp!==Plans.activeId();
    const rk=s.r?s.r.id:"_none", toPlace=s.defs.filter(d=>!Boe.placed(d)).length;
    const open=qq?true:(M.eqOpen[rk]!=null?M.eqOpen[rk]:true);
    h+=`<button type="button" class="eng-eq-h${open?" open":""}" data-eqroom="${esc(rk)}" aria-expanded="${open}"><i style="background:${esc(s.r?s.r.color:"#8b95a8")}"></i><b>${esc(s.r?s.r.name:"Not in a room")}</b><span>${s.r&&!pr?"not on the plan yet":other?`on ${esc(pr.fpName)}`:""}${open?"":` ${toPlace?`${toPlace} to place`:`${s.defs.length} · all placed`}`}</span></button>`;
    if(!open) continue;
    // a workstation is one row; open it for its items
    const wsOf=d=>WSm&&Boe.placed(d)?WSm.of(d.id):null, seen=new Set();
    const top=s.defs.filter(d=>!(d.boeOn&&ids.has(d.boeOn))), kids=s.defs.filter(d=>d.boeOn&&ids.has(d.boeOn));
    const loose=top.filter(d=>!wsOf(d));
    top.forEach(d=>{ const ws=wsOf(d); if(!ws||seen.has(ws)) return; seen.add(ws);
      const mem=s.defs.filter(x=>wsOf(x)===ws), wk="ws:"+(ws.id||WSm.name(ws)), wo=!!M.eqOpen[wk], selIn=!!(M.sel&&mem.some(x=>x.id===M.sel.id));
      h+=`<button type="button" class="eng-eq-row eng-eq-ws${wo?" open":""}${selIn?" sel":""}" data-eqws="${esc(wk)}" data-wsanchor="${esc(ws.anchor||mem[0].id)}" aria-expanded="${wo}" title="A workstation: click to show its items; double-click to select the whole station">`+
        `<i class="eng-eq-g k-ws">⬡</i><span class="eng-eq-l">${esc(WSm.name(ws))}<small>workstation · ${mem.length} item${mem.length>1?"s":""}</small></span></button>`;
      if(wo) for(const g of grp(mem)) h+=row(g,1); });
    for(const g of grp(loose)){ h+=row(g,0); if(g.defs.length===1){ const under=kids.filter(k=>k.boeOn===g.defs[0].id); for(const gk of grp(under)) h+=row(gk,1); } }
  }
  for(const x of done) h+=`<div class="eng-eq-h eng-eq-done"><i style="background:${esc(x.r.color)}"></i><b>${esc(x.r.name)}</b><span>✓ all ${x.n} placed</span></div>`;
  if(!all.length) h+=`<div class="sub" style="color:var(--mute)">No equipment yet. Add items from the <b>Library</b> tab, or build the list on the Equipment page.</div>`;
  else if(!sections.length&&qq) h+=`<div class="sub">Nothing on the list matches “${esc(M.eqQ)}”.</div>`;
  h+=`<div class="eng-dr-foot"><button class="fpb-btn" id="eng-newElement" title="Create a tool, safety item or zone with the Element Builder">＋ New element…</button><button class="fpb-btn" id="eng-newFurniture" title="A table, shelf, cart, cabinet or chair at the size you need">＋ Table or shelf…</button></div>`;
  return h;
}
// Library tab: ready-made assets (built-in starter library + imported ones), filtered by family.
const LIB_FAMS=[["all","All"],["machine","Machines"],["safety","Safety"],["amenity","Amenities"],["building","Building"],["furniture","Furniture"]];
const libFamOf=a=>a.category==="building"||a.building?"building":SafetyRules.family(a);
function libraryHtml(){
  if(!window.AssetLibrary) return `<div class="sub">Asset library module not loaded.</div>`;
  const f=M.libFam||"all";
  let h=`<div class="eng-lib-tools"><input type="search" id="eng-libQ" placeholder="Search tools & safety items…" aria-label="Search the library" value="${esc(M.libQ)}"></div>`;
  h+=`<div class="eng-famchips" role="group" aria-label="Show">${LIB_FAMS.map(([k,l])=>`<button type="button" data-libfam="${k}" class="${f===k?"on":""}" aria-pressed="${f===k}">${l}</button>`).join("")}</div>`;
  h+=`<div id="eng-libList">${libraryListHtml()}</div>`;
  h+=`<div class="eng-lib-foot"><div class="btn-row"><button class="fpb-btn" id="eng-libImport" title="Add a library file (.json) of tools / safety items">Import…</button>`+
     `<button class="fpb-btn" id="eng-libExport" title="Download this project's tools and safety items as a library file to reuse in another space">Save project as library</button></div>`+
     `<a href="docs/ASSET_LIBRARY.md" target="_blank" rel="noopener">Library format guide</a></div>`;
  return h;
}
function libraryListHtml(){
  const libs=AssetLibrary.libraries();
  if(!libs.length){
    const err=AssetLibrary.starterError();
    return err ? `<div class="sub">The built-in library couldn't load (${esc(err)}). Import a library file below.</div>` : `<div class="sub">Loading the built-in library…</div>`;
  }
  const q=(M.libQ||"").trim().toLowerCase(), fam=M.libFam||"all";
  const fmt=v=>+(+v).toFixed(2);
  let h="", any=false;
  libs.forEach((lib,li)=>{
    const catLabel=Object.fromEntries((lib.categories||[]).map(c=>[c.id,c.label]));
    const groups={};
    lib.assets.forEach((a,ai)=>{
      if(fam!=="all"&&libFamOf(a)!==fam) return;
      const hay=[a.label,a.short,a.make,a.category,catLabel[a.category],a.subtype].join(" ").toLowerCase();
      if(q && !hay.includes(q)) return;
      (groups[a.category||"other"]=groups[a.category||"other"]||[]).push([a,ai]);
    });
    const kits=fam!=="all"&&fam!=="furniture"?[]:AssetLibrary.kitsOf(lib).map((k,ki)=>[k,ki]).filter(([k])=>!q||[k.label,k.description,"workstation kit"].join(" ").toLowerCase().includes(q));
    const keys=Object.keys(groups); if(!keys.length&&!kits.length) return; any=true;
    h+=`<div class="eng-lib-name"><span>${esc(lib.name)}</span>${lib.builtIn?"":lib.mine?`<button class="eng-lib-rm" data-mineexport="1" title="Download My library as a file, to back it up or use it on another computer (import it there with Import a library file)">Export</button>`:`<button class="eng-lib-rm" data-rmlib="${esc(lib.name)}" title="Remove this library (elements already placed stay)">Remove</button>`}</div>`;
    if(lib.mine) h+=`<div class="eng-kind-desc" style="margin:0 6px 4px">Your own items, kept in this browser for every project. Not part of the standard library.</div>`;
    if(kits.length){ h+=`<div class="eng-pal-h">Workstations</div>`;
      for(const [k,ki] of kits){ const on=M.placingAsset===k, n=(k.members||[]).length;
        h+=`<div class="eng-asset-row"><button class="eng-asset${on?" on":""}" data-kit="${li}:${ki}" title="${esc(k.label)}: ${esc(k.description||"")} Click, then click on the plan to place the whole station."><b><i class="eng-ws-ico">⬡</i>${esc(k.label)}</b><span>${n} item${n===1?"":"s"} · ${+(+k.widthFt).toFixed(1)}×${+(+k.depthFt).toFixed(1)} ft${k.rev>1?` · v${k.rev}`:""}</span></button>`+
           (lib.mine?`<button type="button" class="eng-asset-edit" data-kit-rm="${esc(k.id)}" title="Remove ${esc(k.label)} from My library (stations already placed stay)" aria-label="Remove ${esc(k.label)} from My library">×</button>`:"")+`</div>`; } }
    for(const k of keys){
      h+=`<div class="eng-pal-h">${esc(catLabel[k]||k)}</div>`;
      for(const [a,ai] of groups[k]){
        const on=M.placingAsset&&M.placingAsset===a;
        const meta=[`${fmt(a.widthFt)}×${fmt(a.depthFt)} ft`];
        if(a.elementClass==="amenity"){ if(a.coverageFt>0) meta.push(`reach ${a.coverageFt} ft`); }
        else { if(Number.isFinite(a.noiseDba)) meta.push(`${a.noiseDba} dBA`); }
        const src=a.generic?"Typical values for this kind of machine.":(a.make?`Values from ${a.make}'s published specs${Array.isArray(a.sources)&&a.sources.length?` (${a.sources.length} source${a.sources.length>1?"s":""})`:""}.`:"");
        const infoB=`<button type="button" class="eng-asset-i" data-asset-info="${li}:${ai}" title="Info: datasheets, specs, versions${lib.builtIn?"; edit it in the standard library":""}" aria-label="Info about ${esc(a.label)}">ⓘ</button>`;
        h+=`<div class="eng-asset-row"><button class="eng-asset${on?" on":""}" data-asset="${li}:${ai}" title="${esc(a.label)} — click, then click on the plan to place.${src?" "+esc(src):""}"><b>${esc(a.label)}${a.generic?` <i class="eng-tag">typical</i>`:""}</b><span>${esc(meta.join(" · "))}</span></button>`+
           infoB+(lib.mine?`<button type="button" class="eng-asset-edit" data-mine-rm="${esc(a.id)}" title="Remove ${esc(a.label)} from My library (items already placed stay)" aria-label="Remove ${esc(a.label)} from My library">×</button>`:"")+`</div>`;
      }
    }
  });
  if(!any) h+=`<div class="sub">${q?`Nothing in the library matches “${esc(M.libQ)}”.`:"Nothing in the library in this group."}</div>`;
  return h;
}
function projectPaletteHtml(){
  const defs=libDefs();
  const newBtn=`<div class="eng-dr-foot"><button class="fpb-btn" id="eng-newElement" title="Create a tool, safety item or zone with the Element Builder">＋ New element…</button><button class="fpb-btn" id="eng-newFurniture" title="A table, shelf, cart, cabinet or chair at the size you need">＋ Table or shelf…</button></div>`;
  if(!defs.length) return `<div class="sub" style="color:var(--mute)">No tools or safety items in this project yet. Pick some from the <b>Library</b> tab, or make one.</div>`+newBtn;
  const order=["machine","safety","amenity","building","furniture","other"], groups={}; order.forEach(k=>groups[k]=[]);
  defs.forEach(d=>{ const f=d.elementClass&&!["tool","amenity","furniture"].includes(d.elementClass)?"other":itemFamily(d,{}); (groups[f]||groups.other).push(d); });
  let h=`<div class="eng-pal">`;
  const chip=d=>`<button class="eng-chip${M.placingDefId===d.id?" on":""}" data-place="${esc(d.id)}" title="${esc(d.label||d.id)}"><span class="eng-sw" style="background:${d.color||'#8b95a8'}"></span>${esc(d.short||d.label||d.id)}</button>`;
  for(const k of order) if(groups[k].length) h+=`<div class="eng-pal-h">${k==="other"?"Other":esc(SafetyRules.FAMILIES[k].plural)}</div>`+groups[k].map(chip).join("");
  h+=`</div>`;
  return h+newBtn;
}
// A short help note behind ⓘ (hover or focus shows it; click pins it).
function tipHtml(text){ return `<span class="eng-tip" tabindex="0" role="note" aria-label="${esc(text.replace(/<[^>]+>/g,""))}">ⓘ<span class="eng-tip-b">${text}</span></span>`; }
function wireDrawer(){
  const D=drawerEl; if(!D) return;
  const on=(id,ev,fn)=>{const e=q(id); if(e&&D.contains(e))e.addEventListener(ev,fn);};
  D.querySelectorAll("[data-pal]").forEach(b=>b.addEventListener("click",()=>{ M.palTab=b.dataset.pal; renderDrawer();
    if(M.palTab==="library" && window.AssetLibrary) AssetLibrary.loadStarter().then(()=>{ if(M.palTab==="library") renderDrawer(); }); }));
  // tool settings
  on("toolDone","click",()=>{ M.tool="select"; M.draft=null; M.curve=null; syncTool(); render(); });
  const kindClick=(id,fn)=>{ const el=q(id); if(el&&D.contains(el)) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(b) fn(b.dataset.k); }); };
  kindClick("newWKind", k=>{ M.wallType=k; renderDrawer(); });
  kindClick("newGKind", k=>{ M.windowGlazing=k; renderDrawer(); });
  on("pf_wallThick","input",e=>{const v=toUnitFt(e.target.value); if(v)M.wallThick=v;});
  on("pDoorW","input",e=>{const v=toUnitFt(e.target.value); if(v)M.doorW=v;});
  on("pWinW","input",e=>{const v=toUnitFt(e.target.value); if(v)M.windowW=v;});
  on("tLockAng","change",e=>API.setLockAngles(e.target.checked));
  on("tSnap","change",e=>{ M.snap=e.target.checked; const c=q("snapChk"); if(c) c.checked=M.snap; });
  { const seg=q("newDoorSeg"); if(seg&&D.contains(seg)) seg.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-style]"); if(!b) return; M.doorStyle=b.dataset.style; renderDrawer(); }); }
  // library
  const wireAssets=()=>D.querySelectorAll(".eng-asset").forEach(b=>b.addEventListener("click",()=>{
    if(b.dataset.kit){ const [li,ki]=b.dataset.kit.split(":").map(Number), k=AssetLibrary.kitsOf(AssetLibrary.libraries()[li])[ki]; if(!k) return;
      M.placingDefId=null; M.placingAsset=(M.placingAsset===k)?null:k; M.tool="select"; syncTool(); renderDrawer();
      flash(M.placingAsset?`Placing the workstation <b>${esc(k.label)}</b> (${(k.members||[]).length} items) — click on the plan for its main table; click again for another copy. Esc to stop.`:undefined); return; }
    const [li,ai]=b.dataset.asset.split(":").map(Number); const lib=AssetLibrary.libraries()[li]; const a=lib&&lib.assets[ai]; if(!a) return;
    M.placingDefId=null; M.placingAsset=(M.placingAsset===a)?null:a; M.tool="select"; syncTool(); renderDrawer();
    flash(M.placingAsset?`Placing <b>${esc(a.label)}</b> (${a.widthFt}×${a.depthFt} ft) — click on the plan; click again for another. Esc to stop.`:undefined); }));
  const wireInfo=()=>D.querySelectorAll("[data-asset-info]").forEach(b=>b.addEventListener("click",()=>{ const [li,ai]=b.dataset.assetInfo.split(":").map(Number);
    const a=AssetLibrary.libraries()[li].assets[ai]; if(window.LibraryManager) LibraryManager.info(a); }));
  const wireRm=()=>{ D.querySelectorAll("[data-rmlib]").forEach(b=>b.addEventListener("click",()=>{
      if(!confirm(`Remove the library “${b.dataset.rmlib}”? Elements already placed from it stay in the project.`)) return;
      AssetLibrary.removeLibrary(b.dataset.rmlib); renderDrawer(); }));
    D.querySelectorAll("[data-mineexport]").forEach(b=>b.addEventListener("click",()=>{ const lib=AssetLibrary.exportMyLibrary(); flash(`Downloaded My library (${lib.assets.length} item${lib.assets.length===1?"":"s"}). Import it on another computer with <b>Import a library file</b>.`); }));
    D.querySelectorAll("[data-kit-rm]").forEach(b=>b.addEventListener("click",ev=>{ ev.stopPropagation();
      if(!confirm("Remove this workstation from My library? Stations already placed in projects stay.")) return;
      AssetLibrary.removeKitFromMyLibrary(b.dataset.kitRm); M.placingAsset=null; renderDrawer(); }));
    D.querySelectorAll("[data-mine-rm]").forEach(b=>b.addEventListener("click",ev=>{ ev.stopPropagation();
      if(!confirm("Remove this item from My library? Items already placed in projects stay.")) return;
      AssetLibrary.removeFromMyLibrary(b.dataset.mineRm); M.placingAsset=null; renderDrawer(); })); };
  const wireList=()=>{ wireAssets(); wireInfo(); wireRm(); };
  wireList();
  const lq=q("libQ"); if(lq&&D.contains(lq)) lq.addEventListener("input",()=>{ M.libQ=lq.value; const list=q("libList"); if(list){ list.innerHTML=libraryListHtml(); wireList(); _drawerHtml=""; } });
  D.querySelectorAll("[data-libfam]").forEach(b=>b.addEventListener("click",()=>{ M.libFam=b.dataset.libfam; renderDrawer(); }));
  on("libImport","click",()=>{ const f=q("libFile"); if(f) f.click(); });
  on("libExport","click",()=>{ const lib=AssetLibrary.exportProjectAsLibrary(); flash(`Saved ${lib.assets.length} tools / safety items as a library file.`); });
  // equipment
  on("newElement","click",()=>{ if(typeof openElementBuilder==="function"){ stopPlacing(); openElementBuilder(); } });
  on("newFurniture","click",()=>{ if(typeof startFurniture==="function"){ stopPlacing(); startFurniture(); } });
  on("stopPlace","click",()=>{ stopPlacing(); render(); flash(); });
  const eq=q("eqQ"); if(eq&&D.contains(eq)) eq.addEventListener("input",()=>{ M.eqQ=eq.value; renderDrawer(); });
  D.querySelectorAll(".eng-chip[data-place]").forEach(btn=>btn.addEventListener("click",()=>{
    const idv=btn.dataset.place; M.placingAsset=null; M.placingDefId = (M.placingDefId===idv)?null:idv; M.tool="select"; syncTool(); render();
    flash(M.placingDefId?`Placing <b>${esc((defOf(idv)||{}).label||idv)}</b> — click on the plan. Esc to stop.`:undefined); }));
  D.querySelectorAll("[data-eqmode]").forEach(b=>b.addEventListener("click",()=>{ M.eqMode=b.dataset.eqmode; renderDrawer(); }));
  D.querySelectorAll("[data-eqroom]").forEach(b=>b.addEventListener("click",()=>{ const k=b.dataset.eqroom; M.eqOpen[k]=b.getAttribute("aria-expanded")!=="true"; renderDrawer(); }));
  D.querySelectorAll("[data-eqws]").forEach(b=>{ b.addEventListener("click",()=>{ const k=b.dataset.eqws; M.eqOpen[k]=!M.eqOpen[k]; renderDrawer(); });
    b.addEventListener("dblclick",()=>{ const ws=window.Workstations&&Workstations.of(b.dataset.wsanchor); if(!ws) return;
      selectStation(ws); render(); }); });
  D.querySelectorAll(".eng-eq-row[data-eq]").forEach(b=>b.addEventListener("click",()=>{
    const id=b.dataset.eq, d=defOf(id); if(!d) return;
    // another floor plan: show it first (its room to place into, or where the item stands)
    if(window.Plans&&Plans.multi()){
      const lr=window.Boe&&Boe.room(d.boeRoom), pr=lr&&lr.planRoom&&Boe.planRoomById(lr.planRoom);
      const fp=b.dataset.eqplace==="1" ? (pr&&pr.fp) : Plans.planOf(id);
      if(fp&&fp!==Plans.activeId()){ Plans.switchTo(fp); flash(`Showing the floor plan <b>${esc(Plans.nameOf(fp))}</b>.`); }
    }
    if(b.dataset.eqplace==="1"){ M.placingAsset=null; M.placingDefId=(M.placingDefId===id)?null:id; M.tool="select"; syncTool(); render();
      if(M.placingDefId){ const lr=window.Boe&&Boe.room(d.boeRoom), pr=lr&&lr.planRoom&&Boe.planRoomById(lr.planRoom), sz=window.Boe?Boe.sizeFt(d):{w:"",h:""};
        flash(`Placing <b>${esc(d.label)}</b> (${sz.w}×${sz.h} ft)${pr?` — click inside <b>${esc(lr.name)}</b>`:" — click on the plan"}. Esc to stop.`); }
      else flash(); return; }
    API.focus("element",id); }));
}
const ulbl=()=>M.unit==="m"?"m":"ft";
const valLen=ft=>M.unit==="m"?(ft*0.3048).toFixed(2):(+ft.toFixed(2));
const toUnitFt=v=>{v=parseFloat(v); if(!isFinite(v))return null; return M.unit==="m"?v/0.3048:v;};
function field(label,key,val){ return `<div class="pf"><label>${label}</label><input type="number" step="0.25" id="eng-pf_${key}" value="${val}"></div>`; }
function readRow(k,v){ return `<div class="pf-read"><span>${k}</span><b>${v}</b></div>`; }
function memberList(title, items){
  let h=`<div class="eng-mem"><div class="eng-mem-h">${title} (${items.length})</div>`;
  h+= items.length ? items.map(it=>`<button type="button" class="eng-mem-row" data-mk="${it.kind}" data-mid="${esc(it.id)}">${esc(it.label)}</button>`).join("")
                   : `<div class="eng-mem-none">none</div>`;
  return h+`</div>`;
}
function partOf(rooms){
  if(!rooms.length) return readRow("Part of","no room");
  return `<div class="eng-mem"><div class="eng-mem-h">Part of</div>`+rooms.map(r=>`<button type="button" class="eng-mem-row" data-mk="room" data-mid="${esc(r.id)}">${esc(r.name)}</button>`).join("")+`</div>`;
}
function delBtn(){ return `<div class="btn-row"><button class="fpb-btn danger" id="eng-delSel">Delete</button></div>`; }
function wireProps(){
  const on=(id,ev,fn)=>{const e=q(id); if(e)e.addEventListener(ev,fn);};
  on("delSel","click",deleteSel);
  on("delRoomAll","click",()=>{ if(M.sel&&M.sel.kind==="room") deleteRoomWithMembers(M.sel.id); });
  if(propsEl) propsEl.querySelectorAll(".eng-mem-row").forEach(b=>b.addEventListener("click",()=>{ setSel({kind:b.dataset.mk,id:b.dataset.mid}); render(); }));
  const kindClick=(id,fn)=>{ const el=q(id); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(b) fn(b.dataset.k); }); };
  kindClick("wKind",  k=>setWallKind([M.sel.id],k));
  kindClick("mwKind", k=>setWallKind(M.selSet.filter(s=>s.kind==="wall").map(s=>s.id),k));
  kindClick("rwKind", k=>{ const r=M.rooms.find(x=>x.id===M.sel.id); if(!r) return; const mem=PlanRender.roomMembers(M,r); setWallKind(mem.walls.concat(mem.interiorWalls),k); });
  kindClick("oGlaze", k=>setGlazing([M.sel.id],k));
  kindClick("mgKind", k=>setGlazing(selWindows().map(o=>o.id),k));
  on("wStc","input",e=>{ const v=parseFloat(e.target.value); const w=M.walls.find(x=>x.id===M.sel.id); if(!w||!isFinite(v)||v<0) return;
    commitOnce(); if(v===WK()[PlanRender.wallKind(w)].stc) delete w.stc; else w.stc=v; renderKeep(); persist(); });
  on("wStc","change",()=>renderProps());
  on("oStc","input",e=>{ const v=parseFloat(e.target.value); const o=M.openings.find(x=>x.id===M.sel.id); if(!o||!isFinite(v)||v<0) return;
    commitOnce(); if(v===GK()[PlanRender.windowKind(o)].stc) delete o.stc; else o.stc=v; renderKeep(); persist(); });
  on("oStc","change",()=>renderProps());
  on("pf_wThick","input",e=>{const v=toUnitFt(e.target.value); if(v){commitOnce();M.walls.find(w=>w.id===M.sel.id).thick=v;renderKeep();persist();}});
  on("oW","input",e=>{const v=toUnitFt(e.target.value); if(v){commitOnce();M.openings.find(o=>o.id===M.sel.id).w=v;renderKeep();persist();}});
  on("nX","input",e=>{const v=toUnitFt(e.target.value); if(v!=null){ if(M.nodes[M.sel.id].fixed){ flash("This corner is fixed in place: unfix it first."); return; } commitOnce();M.nodes[M.sel.id].x=v;renderKeep();persist();}});
  // typing a length / direction: this wall takes the new value (its own lock then keeps the new one);
  // other locked or fixed walls must not change
  const wEdit=(w,fn)=>{ if(w.fixed){ flash("This wall is fixed in place: unfix it to change it."); renderProps(); return; }
    const before=saveNodes(), base=lockBase(); commit(); fn();
    if(!locksHoldFrom(base, w.id)){ loadNodes(before); flash("A locked or fixed wall next to it holds that change back: unlock it first."); }
    render(); persist(); };
  { const d=q("rescale"); if(d) d.addEventListener("toggle",()=>{ M.rescaleOpen=d.open; }); }
  const rsK=()=>{ const w=M.walls.find(x=>x.id===(M.sel&&M.sel.id)), v=toUnitFt((q("rsLen")||{}).value); return w&&v>0?v/wallLenFt(w):0; };
  on("rsLen","input",()=>{ const k=rsK(), b=q("rsGo"), t=q("rsTxt"); if(b) b.disabled=!(k>0)||Math.abs(k-1)<1e-4;
    if(t&&k>0) t.textContent=`Scales the building to ${(k*100).toFixed(1)}% (${k<1?"smaller":"larger"}). Doors, windows and equipment keep their sizes. Ctrl+Z undoes it.`; });
  on("rsLen","keydown",e=>{ if(e.key==="Enter"){ const b=q("rsGo"); if(b&&!b.disabled) b.click(); } });
  on("rsGo","click",()=>{ const k=rsK(); if(!(k>0)) return; commit(); const r=rescaleBuilding(k); if(!r) return; M.rescaleOpen=false;
    render(); fitView(); flash(`Rescaled the building to <b>${(k*100).toFixed(1)}%</b>: ${r.walls} walls; ${r.items} item${r.items===1?"":"s"} moved with the floor, same sizes.${state.imports&&state.imports.floorPlan?" The floor-plan image didn't change: recalibrate it (Image ▾) if it's off now.":""} Ctrl+Z undoes it.`); });
  on("wLen","change",e=>{ const v=toUnitFt(e.target.value), w=M.walls.find(x=>x.id===M.sel.id); if(!w||!(v>0)) return;
    wEdit(w,()=>{ const pv=wallPivot(w), F=M.nodes[pv===w.a?w.b:w.a]; setWallDirLen(w, dirDeg(M.nodes[pv],F), v); }); });
  on("wDir","change",e=>{ const v=parseFloat(e.target.value), w=M.walls.find(x=>x.id===M.sel.id); if(!w||!isFinite(v)) return;
    wEdit(w,()=>setWallDirLen(w, ((v%360)+360)%360, null)); });
  const wToggle=fn=>{ const w=M.walls.find(x=>x.id===M.sel.id); if(!w) return; commit(); fn(w); renderProps(); render(); persist(); };
  on("wLockLen","click",()=>wToggle(w=>{ if(w.lockLen) delete w.lockLen; else w.lockLen=true; }));
  on("wLockAng","click",()=>wToggle(w=>{ if(w.lockAng!=null) delete w.lockAng; else w.lockAng=true; }));
  on("wFix","click",()=>wToggle(w=>{ if(w.fixed) delete w.fixed; else w.fixed=true; }));
  on("nFix","click",()=>{ const n=M.sel&&M.sel.kind==="node"&&M.nodes[M.sel.id]; if(!n) return; commit(); if(n.fixed) delete n.fixed; else n.fixed=true; renderProps(); render(); persist(); });
  const setAng=deg=>{ const n=M.sel&&M.sel.id, ws=wallsAtNode(n), mv=ws.find(w=>w.id===M.angleMove), ref=ws.find(w=>w.id===M.angleRef);
    if(!mv||!ref||!(deg>0&&deg<=180)) return; commit(); setAngleAt(n,ref,mv,deg); render(); persist(); };
  on("cAng","change",e=>setAng(parseFloat(e.target.value)));
  if(propsEl) propsEl.querySelectorAll("[data-ang]").forEach(b=>b.addEventListener("click",()=>setAng(+b.dataset.ang)));
  on("cMove","change",e=>{ M.angleMove=e.target.value; M.angleRef=null; renderProps(); });
  on("cRef","change",e=>{ M.angleRef=e.target.value; renderProps(); });
  on("nY","input",e=>{const v=toUnitFt(e.target.value); if(v!=null){ if(M.nodes[M.sel.id].fixed){ flash("This corner is fixed in place: unfix it first."); return; } commitOnce();M.nodes[M.sel.id].y=v;renderKeep();persist();}});
  on("rName","input",e=>{M.rooms.find(r=>r.id===M.sel.id).name=e.target.value; if(window.Boe) Boe.onPlanRoomRenamed(M.sel.id,e.target.value); persist();});
  // equipment list: room link, place automatically; item tag / list room / off the plan
  const syncRoomNames=()=>{ if(!window.Boe) return; for(const r of M.rooms){ const lr=Boe.roomByPlan(r.id); if(lr) r.name=lr.name; } };
  on("rList","change",e=>{ const pid=M.sel&&M.sel.id, v=e.target.value; if(!pid||!window.Boe) return; commit();
    if(v==="ne") Boe.setNonEquip(pid,true);
    else if(v==="new"){ Boe.setNonEquip(pid,false); Boe.roomFromPlan(pid); }
    else if(v.startsWith("lr:")){ Boe.setNonEquip(pid,false); Boe.linkRoom(v.slice(3),pid); }
    else { const lr=Boe.roomByPlan(pid); if(lr) Boe.linkRoom(lr.id,null); Boe.setNonEquip(pid,false); }
    syncRoomNames(); render(); persist(); });
  on("rAuto","click",()=>{ const lr=window.Boe&&M.sel&&Boe.roomByPlan(M.sel.id); if(!lr) return; commit();
    const res=Boe.autoPlace(lr.id); refreshEls(); render(); persist();
    flash(res.error?esc(res.error):`Placed ${res.placed.length} item${res.placed.length===1?"":"s"} in <b>${esc(lr.name)}</b>${res.skipped.length?`; ${res.skipped.length} didn't fit (place ${res.skipped.length>1?"them":"it"} by hand from the Equipment tab)`:""}. Ctrl+Z undoes it.`); });
  on("rOpenList","click",()=>{ if(typeof closeLayoutEngine==="function") closeLayoutEngine(); location.hash="#/equipment"; });
  const selDef=()=>{ const e=M.sel&&M.elements.find(x=>x.id===M.sel.id); return e?defOf(e.defId):null; };
  on("eTag","change",e=>{ const d=selDef(); if(d&&e.target.value.trim()){ d.tag=e.target.value.trim(); persist(); } });
  on("eRoom","change",e=>{ const d=selDef(); if(!d||!window.Boe) return; commit(); Boe.moveToRoom([d.id],e.target.value||null); refreshEls();
    const to=Boe.room(d.boeRoom);
    if(!Boe.placed(d)){ setSel(null); flash(`Moved <b>${esc(d.label)}</b> to ${to?`<b>${esc(to.name)}</b>'s`:"the"} list and took it off the plan: place it in its new room from the Equipment tab.`); }
    render(); persist(); });
  on("eOff","click",()=>{ const d=selDef(); if(!d||!window.Boe) return; commit(); Boe.takeOff(d.id); refreshEls(); setSel(null); render(); persist();
    flash(`Took <b>${esc(d.label)}</b> off the plan; it stays on the equipment list (Equipment tab → To place).`); });
  on("eDelProj","click",()=>{ const d=selDef(); if(!d||!window.Boe) return;
    if(!confirm(`Delete “${d.label}” from the project? It leaves the plan, the equipment list and the asset list. Ctrl+Z in Edit plan brings it back.`)) return;
    commit(); Boe.deleteItem(d.id); refreshEls(); setSel(null); render(); persist(); });
  on("rSplit","click",()=>{ M.tool="wall"; M.draft=null; stopPlacing(); setSel(null); syncTool(); render();
    flash("Click on one wall of the room, then on the opposite wall (corners between are fine). The room splits in two."); });
  { const el=q("oLeads"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-exit]"); const o=M.openings.find(o=>o.id===M.sel.id); if(!b||!o) return;
      const ex=b.dataset.exit==="1"; if(!!o.exit===ex) return; commit(); if(ex) o.exit=true; else delete o.exit; render(); persist(); }); }
  on("flipHinge","click",()=>{commit();const o=M.openings.find(o=>o.id===M.sel.id);o.hinge=o.hinge===1?0:1;render();persist();});
  on("flipSwing","click",()=>{commit();const o=M.openings.find(o=>o.id===M.sel.id);o.side=(o.side||1)*-1;render();persist();});
  const seg=q("doorStyleSeg"); if(seg) seg.addEventListener("click",ev=>{const b=ev.target.closest("button"); if(!b)return; commit(); const o=M.openings.find(o=>o.id===M.sel.id); o.style=b.dataset.style; M.doorStyle=o.style; render();persist();});
  // element edits
  const eEdit=(prop,ev)=>{const el=q(prop); if(el)el.addEventListener(ev||"input",()=>{ const e=M.elements.find(x=>x.id===M.sel.id); if(!e)return;
    if(prop==="eW"){const v=toUnitFt(q("eW").value); if(v>0){commitOnce();e.w=v;}}
    if(prop==="eH"){const v=toUnitFt(q("eH").value); if(v>0){commitOnce();e.h=v;}}
    if(prop==="eRot"){const v=parseFloat(q("eRot").value)||0;commitOnce();e.rot=v;}
    if(prop==="eX"||prop==="eY"){const v=toUnitFt(q(prop).value); if(v==null||!Number.isFinite(v)) return; if(e.locked){ flash("This element is locked in place: unlock it first."); return; } commitOnce(); if(prop==="eX") e.x=v; else e.y=v;}
    saveEl(e); wsEdited(e.id); renderKeep();persist(); }); };
  eEdit("eW"); eEdit("eH"); eEdit("eRot"); eEdit("eX","change"); eEdit("eY","change");
  on("eTurn","click",()=>{const e=M.elements.find(x=>x.id===M.sel.id); if(e){commit();e.rot=((e.rot||0)+90)%360;saveEl(e);wsEdited(e.id);render();persist();}});
  if(propsEl) propsEl.querySelectorAll("[data-arr]").forEach(b=>b.addEventListener("click",()=>arrangeSel(b.dataset.arr)));
  on("mTurn","click",()=>arrangeSel("turn"));
  on("report","click",()=>{ if(window.Report) Report.openExport(); });
  on("ccOpen","click",()=>{ if(window.CodeChecks) CodeChecks.open(); });
  on("unlockLayout","click",()=>setLayoutLock(false));
  on("rSelAll","click",()=>{ const r=M.sel&&M.rooms.find(x=>x.id===M.sel.id); if(!r) return; const mem=PlanRender.roomMembers(M,r);
    const own=mem.walls.concat(mem.interiorWalls).filter(wid=>parentRoomsOfWall(wid).length<=1);
    M.selSet=[{kind:"room",id:r.id},...own.map(id=>({kind:"wall",id})),...mem.openings.filter(oid=>{ const o=M.openings.find(x=>x.id===oid); return o&&own.includes(o.wall); }).map(id=>({kind:"opening",id}))];
    M.sel=null; render(); flash(`Selected <b>${esc(r.name||"the room")}</b> with ${own.length} of its walls and their doors and windows (shared walls stay out). Delete on the rail removes them all.`); });
  if(propsEl) propsEl.querySelectorAll("input[data-rule]").forEach(inp=>inp.addEventListener("change",()=>{ const v=parseFloat(inp.value);
    if(Number.isFinite(v)&&window.EngineRules&&EngineRules.setParam){ EngineRules.setParam(inp.dataset.rule,v); renderProps(); } }));
  if(propsEl) propsEl.querySelectorAll(".eng-plink").forEach(b=>b.addEventListener("click",()=>{ setSel({kind:b.dataset.mk,id:b.dataset.mid}); render(); }));
  on("cTable","click",ev=>{ setSel({kind:"element",id:ev.currentTarget.dataset.mid}); render(); });
  on("mFork","click",()=>{ const d=selDef(); if(!d) return; const n=itemsOfType(d).length; commit(); if(forkItemType(d)){ render(); persist(); flash(`<b>${esc(d.label)}</b> is now its own type: the other ${n-1} cop${n-1>1?"ies":"y"} keep${n-1>1?"":"s"} theirs.`); } });
  if(propsEl) propsEl.querySelectorAll(".eng-tabs [data-tab]").forEach(b=>b.addEventListener("click",()=>showItemTab(b.dataset.tab)));
  on("mLib","click",()=>{ if(showItemTab("rec")) return; const d=propsEl&&propsEl.querySelector('details.eng-sec[data-sec="list"]'); if(!d) return; d.open=true; M.secOpen=M.secOpen||{}; M.secOpen.list=true; d.scrollIntoView({block:"start",behavior:"smooth"}); });
  on("mInfo","click",()=>{ const d=selDef(); if(d&&window.LibraryManager) LibraryManager.info(d); });
  for(const [bi,mi] of [["eMore","eMenu"],["wsMore","wsMenu"]]){ const mb=q(bi), mn=q(mi); if(mb&&mn){ mb.addEventListener("click",ev=>{ ev.stopPropagation(); mn.hidden=!mn.hidden; mb.setAttribute("aria-expanded",String(!mn.hidden)); });
      mn.addEventListener("click",()=>{ mn.hidden=true; }); } }
  on("eZones","click",()=>{ if(M.sel && typeof openElementBuilderForEdit==="function") openElementBuilderForEdit(M.sel.id); });
  // sections remember whether they're open
  if(propsEl) propsEl.querySelectorAll("details.eng-sec").forEach(d=>d.addEventListener("toggle",()=>{ M.secOpen=M.secOpen||{}; M.secOpen[d.dataset.sec]=d.open; }));
  // "Every <type>" applies to all copies of the type, or (Only this one) makes this copy its own type first
  { const el=q("tScope"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(!b) return; M.typeScope=b.dataset.k==="one"?"one":"all"; renderProps(); }); }
  const libDone=(err,r,asset)=>{ if(err){ flash(`Couldn't save ${esc(asset.label)}: ${esc(err.message||err)}`); return; }
    flash(r.unchanged ? `Nothing to save: <b>${esc(asset.label)}</b> already matches the library.` : r.saved ? `Saved <b>${esc(asset.label)}</b> (version ${r.rev}) to <code>${esc(r.path)}</code>${r.index&&!r.index.ok?` — but the index wasn't rebuilt: run <code>npm run assets:index</code>`:""}.`
                  : `Downloaded <b>${esc(asset.id)}.json</b>. This page isn't served by the SPACE dev server, so put the file in <code>standard-library/assets/${esc(asset.category)}/</code> and run <code>npm run assets:index</code>.`);
    _drawerHtml=""; renderDrawer(); };
  const stdOf=()=>{ const e=M.elements.find(x=>x.id===M.sel.id), def=e&&defOf(e.defId); return def&&def.library&&def.library.assetId?{def,std:AssetLibrary.findStandard(def.library.assetId)}:null; };
  const libRow=(def,std)=>AssetLibrary.updates().find(x=>x.asset&&x.asset.id===std.id&&x.defs.includes(def));
  on("libUpd","click",()=>{ const o=stdOf(); if(!o||!o.std) return; const u=libRow(o.def,o.std); if(!u) return;
    const kept=u.fields.filter(f=>f.mine&&f.mine.length).map(f=>f.label); commit(); const n=AssetLibrary.applyUpdate(u,{});
    if(window.PlanSync) PlanSync.sync({render:false}); refreshEls(); render(); persist();
    flash(`Updated ${n>1?`${n} copies`:`<b>${esc(o.def.label)}</b>`} to version ${AssetLibrary.revOf(o.std)}.${kept.length?` Kept your own ${esc(kept.join(", "))} (Library info › Review to replace).`:""} Ctrl+Z undoes it.`); });
  on("libReview","click",()=>{ if(window.LibraryManager) LibraryManager.reviewUpdates(); });
  on("libSave","click",()=>{ const b=q("eStd"); if(b) b.click(); });
  on("libPub","click",()=>{ const o=stdOf(); if(!o||!o.std) return;
    if(window.Contribute&&Contribute._S) Contribute._S.sel["edit:"+o.std.id]=true;
    if(typeof closeLayoutEngine==="function") closeLayoutEngine(); location.hash="#/contribute"; });
  on("eStd","click",()=>{ const e=M.elements.find(x=>x.id===M.sel.id), def=e&&defOf(e.defId); if(!def) return;
    const std=AssetLibrary.findStandard(def.library.assetId);
    // saving values based on an older version would undo what changed since
    if(def.library.rev && def.library.rev<AssetLibrary.revOf(std)){ flash(`The library has a newer version of <b>${esc(std.label)}</b> (${AssetLibrary.revOf(std)}; yours is ${def.library.rev}). Update this item first, then save.`); if(window.LibraryManager) LibraryManager.reviewUpdates(); return; }
    const a=AssetLibrary.assetFromDef(def,std);
    AssetLibrary.saveStandardAsset(a).then(r=>{ if(r.saved&&!r.unchanged){ def.library.rev=r.rev; AssetLibrary.pinAsset(r.asset);
        // the other copies in this project take the new version too (values changed only in one of them stay)
        const u=AssetLibrary.updates().find(x=>x.asset&&x.asset.id===std.id&&x.state==="newer"); if(u) AssetLibrary.applyUpdate(u,{});
        if(window.PlanSync) PlanSync.sync({render:false}); refreshEls(); render(); persist(); }
      libDone(null,r,a); },err=>libDone(err,null,a)); });
  on("eInfo","click",()=>{ const e=M.elements.find(x=>x.id===M.sel.id), def=e&&defOf(e.defId); if(def&&window.LibraryManager) LibraryManager.info(def); });
  on("eStdAdd","click",()=>{ const e=M.elements.find(x=>x.id===M.sel.id), def=e&&defOf(e.defId); if(!def) return;
    AssetLibrary.addToStandard(itemsOfType(def), q("eStdCat").value).then(r=>{ libDone(null,r,r.asset); renderProps(); },err=>libDone(err,null,def)); });
  on("fZone","click",()=>{ const d=M.sel&&defOf(M.sel.id); if(d&&typeof startFurniture==="function"){ stopPlacing(); startFurniture(d); } });
  on("eSettings","click",()=>{ if(M.sel && typeof openElementBuilderForEdit==="function") openElementBuilderForEdit(M.sel.id); });
  // The defs a type-level change goes to (call after commit()): every copy, or this one made its own type.
  const typeDefs=d=>{ const all=itemsOfType(d); if(all.length<2) return [d];
    if(M.typeScope==="one"){ forkItemType(d); M.typeScope="all"; setTimeout(()=>flash(`<b>${esc(d.label)}</b> is now its own type: the other ${all.length-1} cop${all.length-1>1?"ies":"y"} keep${all.length-1>1?"":"s"} theirs.`),0); return [d]; }
    return all; };
  // perCopy: settings of this copy only (chair seat, level); otherwise the whole type
  const furnSet=(fn,perCopy)=>{ const e=M.elements.find(x=>x.id===M.sel.id), d=e&&defOf(e.defId); if(!d) return; commit(); const ds=perCopy?[d]:typeDefs(d); ds.forEach(fn); wsSync(ds.map(x=>x.id)); persist(); if(typeof evaluate==="function") evaluate(); render(); };
  { const el=q("fType"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(b) furnSet(d=>{ const was=d.subtype; d.subtype=b.dataset.k; if(d.subtype==="mat") d.walkable=true; else if(was==="mat") delete d.walkable; }); }); }
  { const el=q("fStore"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(b) furnSet(d=>{ d.variableAttrs=Object.assign({},d.variableAttrs,{flammability:+b.dataset.k}); }); }); }
  // fire classes / extinguisher rating: toggle one class on every copy (or only this one)
  const classSeg=(id,key,cur)=>{ const el=q(id); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(!b) return; const k=b.dataset.k;
    furnSet(d=>{ const now=cur(d), set=new Set(now); if(set.has(k)) set.delete(k); else set.add(k); d[key]=SafetyRules.CLASS_KEYS.filter(x=>set.has(x)); }); }); };
  if(window.SafetyRules){ classSeg("tFire","fireClasses",d=>SafetyRules.fireClassesOf(d)); classSeg("tExt","extClasses",d=>SafetyRules.extClassesOf(d)); }
  on("tHot","change",ev=>furnSet(d=>{ d.hotWork=!!ev.target.checked; }));
  on("tArc","change",ev=>furnSet(d=>{ d.arcFlash=!!ev.target.checked; }));
  // ventilation on / off: this copy only
  on("vRun","change",ev=>{ const e=M.elements.find(x=>x.id===M.sel.id), z=e&&state.zones[e.id]; if(!z) return; commit(); if(ev.target.checked) delete z.ventOff; else z.ventOff=true; persist(); if(typeof evaluate==="function") evaluate(); render(); });
  on("eBench","change",ev=>furnSet(d=>{ if(ev.target.checked) d.benchtop=true; else delete d.benchtop; }));
  on("eActive","change",()=>{ const e=M.elements.find(x=>x.id===M.sel.id); const z=e&&state.zones[e.id]; if(!z) return; commit(); z.activeUse=!!q("eActive").checked; e.activeUse=z.activeUse; persist(); if(typeof evaluate==="function") evaluate(); render(); });
  // walkable / activity zone
  const actSel=()=>{ const e=M.elements.find(x=>x.id===M.sel.id); return e?{e,d:defOf(e.defId),z:state.zones[e.id]}:{}; };
  const actDone=()=>{ persist(); if(typeof evaluate==="function") evaluate(); render(); };
  const typeSet=fn=>{ const {d}=actSel(); if(!d) return; commit(); const ds=typeDefs(d); ds.forEach(fn); wsSync(ds.map(x=>x.id)); actDone(); };
  on("eWalk","change",ev=>typeSet(d=>{ if(ev.target.checked) d.walkable=true; else delete d.walkable; }));
  on("eAct","change",ev=>typeSet(d=>{ if(ev.target.checked) d.activityZones=[{ type:"margin", ft:isFurnitureDef(d)&&d.walkable?3:2, fenced:false, people:1 }]; else delete d.activityZones; }));
  const actField=(id,fn)=>on(id,"change",ev=>{ const {d}=actSel(); if(!d||!activityZoneList(d)[0]) return; typeSet(x=>{ const a=activityZoneList(x)[0]; if(a) fn(a,ev.target); }); });
  actField("eActFt",(a,t)=>{ const v=toUnitFt(t.value); a.ft=Number.isFinite(v)&&v>=0?+v.toFixed(3):0; });
  actField("eActPpl",(a,t)=>{ const v=parseInt(t.value,10); a.people=Number.isFinite(v)&&v>=0?v:1; });
  actField("eActFence",(a,t)=>{ a.fenced=!!t.checked; });
  on("eAppr","change",ev=>typeSet(d=>{ if(ev.target.checked) d.approachZone={ w:2.5, d:4 }; else delete d.approachZone; }));
  on("eView","change",ev=>typeSet(d=>{ if(ev.target.checked) d.viewZone={ ft:15, spread:35 }; else delete d.viewZone; }));
  const zField=(id,key,fn)=>on(id,"change",ev=>{ const {d}=actSel(); if(!d||!d[key]) return; typeSet(x=>{ if(!x[key]) x[key]=Object.assign({},d[key]); fn(x[key],ev.target); }); });
  zField("eApprW","approachZone",(z,t)=>{ const v=toUnitFt(t.value); if(v>0) z.w=+v.toFixed(3); });
  zField("eApprD","approachZone",(z,t)=>{ const v=toUnitFt(t.value); if(v>0) z.d=+v.toFixed(3); });
  zField("eViewFt","viewZone",(z,t)=>{ const v=toUnitFt(t.value); if(v>0) z.ft=+v.toFixed(2); });
  zField("eViewSp","viewZone",(z,t)=>{ const v=parseFloat(t.value); if(v>=5&&v<=85) z.spread=v; });
  on("eMine","click",()=>{ const e=M.elements.find(x=>x.id===M.sel.id), d=e&&defOf(e.defId); if(!d) return;
    const a=AssetLibrary.saveToMyLibrary(d);
    const n=a&&a._count||1;
    flash(a?`Saved <b>${esc(a.label)}</b> to My library${n>1?` (all ${n} of this type in the project now come from it)`:""}: it's in the Library tab for every project in this browser.`:"Couldn't save to My library (the browser's storage is full or blocked).");
    renderProps(); if(typeof render==="function") render(); });
  on("rUse","change",ev=>{ const r=M.sel&&M.sel.kind==="room"&&M.rooms.find(x=>x.id===M.sel.id); if(!r) return; commit();
    if(ev.target.value) r.occUse=ev.target.value; else delete r.occUse; persist(); if(typeof evaluate==="function") evaluate(); render(); });
  on("eActUse","change",ev=>{ const {e,z}=actSel(); if(!z) return; commit(); z.activeUse=!!ev.target.checked; e.activeUse=z.activeUse; actDone(); });
  on("unlockAll","click",()=>{ if(!STORE())return; const ls=M.elements.filter(x=>x.locked); if(!ls.length)return; commit(); ls.forEach(x=>PlanSync.setLocked(x.id,false)); render(); persist(); flash(`Unlocked ${ls.length} element${ls.length>1?"s":""}.`); });
  { const el=q("fLevel"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); if(b) furnSet(d=>{ if(b.dataset.k==="floor") delete d.level; else d.level=b.dataset.k; },true); }); }
  on("cPair","change",ev=>furnSet(d=>{ const v=ev.target.value; d.chair=Object.assign({},d.chair); if(v==="auto") delete d.chair.pair; else d.chair.pair=v; if(!Object.keys(d.chair).length) delete d.chair; },true));
  on("cTuck","change",ev=>furnSet(d=>{ d.chair=Object.assign({},d.chair); if(ev.target.checked) delete d.chair.tucks; else d.chair.tucks=false; if(!Object.keys(d.chair).length) delete d.chair; },true));
  on("tUse","change",ev=>{ const e=M.elements.find(x=>x.id===M.sel.id), z=e&&state.zones[e.id]; if(!z) return; commit(); z.activeUse=!!ev.target.checked; e.activeUse=z.activeUse; persist(); if(typeof evaluate==="function") evaluate(); render(); });
  { const WSm=window.Workstations, selDef=()=>{ const e=M.sel&&M.elements.find(x=>x.id===M.sel.id); return e&&defOf(e.defId); };
    const cur=()=>stationSel()||(()=>{ const d=selDef(); return d&&WSm&&WSm.of(d); })();   // the station selected, or the one the picked item is in
    on("wsMake","click",()=>{ const ids=selectedElements().filter(e=>!e.structural&&!e.floor).map(e=>e.id); commit(); const ws=WSm.create(ids,(q("wsName")||{}).value);
      if(!ws){ flash("Those items are already in a workstation."); return; } refreshEls(); selectStation(ws); render(); persist();
      flash(`Made the workstation <b>${esc(WSm.typeOf(ws).name)}</b> (${WSm.members(ws).length} items, chairs at its tables included). Click it to move, turn or duplicate the whole station; double-click an item to change just that item.`); });
    on("wsAdd","click",()=>{ const ids=selectedElements().filter(e=>!e.structural&&!e.floor).map(e=>e.id), ws=ids.map(id=>WSm.of(id)).find(Boolean); if(!ws) return;
      commit(); const n=WSm.addTo(ws,ids.filter(id=>!WSm.of(id))); refreshEls(); selectStation(ws); render(); persist(); flash(`Added ${n} item${n>1?"s":""} to <b>${esc(WSm.name(ws))}</b>.`); });
    on("wsRename","change",ev=>{ const ws=cur(); if(!ws) return; commit(); WSm.rename(ws,ev.target.value); render(); persist(); });
    { const el=q("wsApply"); if(el) el.addEventListener("click",ev=>{ const b=ev.target.closest("button[data-k]"); const w0=cur(); if(!b||!w0||b.dataset.k!=="one") return;
        const whole=!!stationSel(); commit(); const ws=WSm.makeVariant(w0); if(whole) selectStation(ws); render(); persist(); flash(`<b>${esc(WSm.name(ws))}</b> is now its own variant: changes to it stay with it. <i>Make it match… again</i> in its panel undoes that.`); }); }
    on("wsGroup","click",()=>{ const ws=cur(); if(!ws) return; const whole=!!stationSel(); commit(); WSm.groupSame(ws); refreshEls(); if(whole) selectStation(ws); render(); persist();
      flash(`Grouped <b>${WSm.stations(ws.type).length}</b> stations as <b>${esc(WSm.typeOf(ws).name)}</b>: they stay in step now. Ctrl+Z undoes it.`); });
    on("wsJoin","click",()=>{ const ws=cur(), t=ws&&WSm.typeOf(ws); if(!t||!t.variantOf) return; const whole=!!stationSel(); commit(); WSm.joinType(ws,t.variantOf); refreshEls(); if(whole) selectStation(ws); render(); persist(); flash(`Matched <b>${esc(WSm.name(ws))}</b> to the others again.`); });
    const up=()=>{ const ws=cur(); if(!ws) return; selectStation(ws); render(); };
    on("wsSel","click",up); on("wsUp","click",up); on("mWsSel","click",up);
    if(propsEl) propsEl.querySelectorAll("[data-wsitem]").forEach(b=>b.addEventListener("click",()=>{ setSel({kind:"element",id:b.dataset.wsitem}); render(); }));
    on("wsDup","click",()=>{ const ws=cur(); if(!ws) return; selectStation(ws); duplicateSel(); });
    on("wsRot","click",()=>{ const ws=cur(); if(!ws) return; const whole=!!stationSel(); commit(); WSm.rotate(ws,90); refreshEls(); if(whole) selectStation(ws); render(); persist(); });
    const takeOut=keep=>{ const d=selDef(); if(!d) return; commit(); const n=WSm.removeFrom(d,keep?null:{dropTwins:true}); refreshEls(); setSel({kind:"element",id:d.id}); render(); persist();
      flash(`Took <b>${esc(d.label)}</b> out of the workstation; it stays on the plan.${n>1?(keep?` Its copies in the other ${n-1} station${n>2?"s":""} stay as separate items.`:` Its copies in the other ${n-1} station${n>2?"s were":" was"} removed.`):""} Ctrl+Z undoes it.`); };
    on("wsOut","click",()=>takeOut(false));
    on("wsJoinItem","click",()=>{ const d=selDef(), sf=d&&Boe.surfaceOf(d), ws=sf&&WSm.of(sf); if(!ws) return; commit(); WSm.addTo(ws,[d.id]); refreshEls(); setSel({kind:"element",id:d.id}); render(); persist();
      const k=WSm.stations(ws.type).length; flash(`<b>${esc(d.label)}</b> is part of <b>⬡ ${esc(WSm.typeOf(ws).name)}</b> now${k>1?`: all ${k} stations have it`:""}. Ctrl+Z undoes it.`); });
    on("wsOutKeep","click",()=>takeOut(true));
    on("wsDel","click",()=>{ const ws=cur(); if(!ws) return; selectStation(ws); deleteSel(); });
    on("wsMine","click",()=>{ const ws=cur(); if(!ws) return; const kit=WSm.toKit(ws,{standard:false}); if(!kit) return;
      const t=WSm.typeOf(ws); if(t.kit&&t.kit.library===AssetLibrary.MY_NAME) kit.id=t.kit.id;
      const r=AssetLibrary.saveKitToMyLibrary(kit); if(!r){ flash("Couldn't save to My library (browser storage is full?)."); return; }
      commit(); WSm.linkKit(ws,AssetLibrary.MY_NAME,r.id); persist(); renderProps();
      flash(r.unchanged?`<b>${esc(r.label)}</b> already matches My library.`:`Saved <b>${esc(r.label)}</b> to My library (version ${r.rev}): Library tab → My library → Workstations places the whole station in any project.`); });
    on("wsStd","click",()=>{ const ws=cur(); if(!ws) return; const kit=WSm.toKit(ws,{standard:true}); if(!kit) return;
      const ws0=ws; AssetLibrary.saveKitToStandard(kit).then(r=>{ WSm.linkKit(ws0,AssetLibrary.STD_NAME,r.kit.id); persist(); renderProps();
        flash(r.unchanged?`Nothing to save: <b>${esc(kit.label)}</b> already matches the standard library.`:r.saved?`Saved <b>${esc(kit.label)}</b> (version ${r.rev}) to <code>${esc(r.path)}</code>.`
          :`Downloaded <b>${esc(r.kit.id)}.json</b>: put it in <code>standard-library/assets/workstations/</code> and run <code>npm run assets:index</code>.`); },
        err=>flash(`Couldn't save <b>${esc(kit.label)}</b> to the standard library: ${esc(err.message||err)}.`)); });
    on("wsUngroup","click",()=>{ const ws=cur(); if(!ws) return; commit(); const ids=wsOnPlan(ws).map(d=>d.id); WSm.ungroup(ws); M.selSet=ids.map(id=>({kind:"element",id})); M.sel=M.selSet.length===1?M.selSet[0]:null; M.wsSel=null; render(); persist(); flash("Ungrouped: the items stay where they are, as separate items."); }); }
  on("eRotL","click",ev=>{const e=M.elements.find(x=>x.id===M.sel.id); if(e){commit();e.rot=((e.rot||0)-(ev.shiftKey?90:15))%360;saveEl(e);wsEdited(e.id);render();persist();}});
  on("eRotR","click",ev=>{const e=M.elements.find(x=>x.id===M.sel.id); if(e){commit();e.rot=((e.rot||0)+(ev.shiftKey?90:15))%360;saveEl(e);wsEdited(e.id);render();persist();}});
}

// ============================ hint / status ============================
function renderHint(){ if(!hintEl)return;
  const H={select:(M.placingDefId||M.placingAsset)?"Click on the plan to place · Esc to stop placing":!M.moveOn?"Select: click to pick (Shift / Ctrl-click: several) · nothing moves · D to drag things · Delete to remove · Ctrl-drag to pan":(M.lockAngles?"Drag: click to select (Shift / Ctrl-click: several) · drag to move (walls keep their angles; Alt-drag to bend) · S to only select · Delete to remove · Ctrl-drag to pan":"Drag: click to select (Shift / Ctrl-click: several) · drag to move · S to only select · Delete to remove · Ctrl-drag to pan"),
    wall:"Click to drop wall corners · a green square joins an existing wall: draw from one side of a room to the other to split it · Esc to finish",
    curve:"Click start · a point to bend through · then the end · Esc to cancel",
    room:"Drag to draw a rectangular room · or click inside walls you already drew to make that closed outline a room", door:"Click on a wall to drop a door", window:"Click on a wall to drop a window", pan:"Drag to pan · scroll to zoom"};
  const empty=!M.walls.length&&!M.elements.length&&!M.draft;
  if(empty && M.tool==="select" && !M.placingDefId && !M.placingAsset){ hintEl.style.display="block"; hintEl.innerHTML=`Draw rooms with <b>Build</b> on the left, or pick equipment in <b>Add</b>, and start building.`; }
  else { hintEl.style.display = "none"; }
  if(stHint) stHint.textContent=H[M.tool]||"";
}
function setStatus(ft){ if(stCur) stCur.textContent = ft? `${dim(ft.x)}, ${dim(ft.y)}` : "—"; }
function flash(msg){ if(!hintEl)return; if(!msg){renderHint();return;} hintEl.style.display="block"; hintEl.innerHTML=msg; }

// ============================ pointer interaction ============================
let space=false;
// What's under the pointer, in pick order (items first, then corners, doors, walls, rooms, floors).
function hitAny(ft){ const el=hitElement(ft); if(el)return{kind:"element",id:el}; if(M.layoutLocked) return null;   // a locked room layout can't be picked
  const n=hitNode(ft); if(n)return{kind:"node",id:n};
  const o=hitOpening(ft); if(o)return{kind:"opening",id:o}; const w=hitWall(ft); if(w)return{kind:"wall",id:w}; const r=hitRoom(ft); if(r)return{kind:"room",id:r};
  const fl=hitFloor(ft); if(fl)return{kind:"element",id:fl}; return null; }
// Ctrl / Shift-click adds a thing to the selection, or takes it out if it's already in it.
function toggleSel(g){
  if(!M.selSet.length && M.sel) M.selSet=[M.sel];
  const i=M.selSet.findIndex(s=>s.kind===g.kind&&s.id===g.id);
  if(i>=0) M.selSet.splice(i,1); else M.selSet.push({kind:g.kind,id:g.id});
  M.sel=M.selSet.length===1?M.selSet[0]:null;
  if(M.selSet.length===1) setSel(M.selSet[0]);
}
function onDown(e){
  refreshEls(); M._down={x:e.clientX,y:e.clientY};
  svg.setPointerCapture&&svg.setPointerCapture(e.pointerId);
  const ft=screenToFt(e.clientX,e.clientY);
  // Ctrl / Shift-click (Select tool): add to / take out of the selection. Ctrl-drag still pans;
  // Shift-drag on empty floor draws a box that adds to the selection.
  if(e.button===0 && (e.ctrlKey||e.metaKey||e.shiftKey) && M.tool==="select" && !space && !M.placingDefId && !M.placingAsset){
    const g=hitAny(ft);
    if(g || e.ctrlKey || e.metaKey){ M.drag={kind:"toggle",grab:g,sx:e.clientX,sy:e.clientY,px:M.panX,py:M.panY,ctrl:e.ctrlKey||e.metaKey}; return; }
    M.drag={kind:"marquee",start:{x:ft.x,y:ft.y},cur:{x:ft.x,y:ft.y},add:true}; render(); return;
  }
  const panning = e.button===1 || space || (e.ctrlKey&&e.button===0) || M.tool==="pan";
  if(panning){ M.drag={kind:"pan",sx:e.clientX,sy:e.clientY,px:M.panX,py:M.panY}; return; }
  // placing an element from the palette
  if(M.placingAsset && M.placingAsset.kind==="space-kit" && e.button===0){ const sp=snap(ft); const r=placeKitAt(M.placingAsset,{x:sp.x,y:sp.y});
    if(r&&r.ws){ selectStation(r.ws); render(); persist(); r.made.forEach(d=>afterPlaced(d.id,true)); } return; }
  if(M.placingAsset && e.button===0){ const sp=snap(ft); const inst=placeAssetAt(M.placingAsset,{x:sp.x,y:sp.y});
    if(inst){ if(!e.altKey && wallSnap(inst).length) saveEl(inst); setSel({kind:"element",id:inst.id}); render(); persist(); afterPlaced(inst.id,true); } return; }
  if(M.placingDefId && e.button===0){ const was=defOf(M.placingDefId), fromList=!!(was&&window.Boe&&Boe.isItemDef(was)&&!Boe.placed(was));
    const sp=snap(ft); const inst=placeElementAt(M.placingDefId,{x:sp.x,y:sp.y});
    if(inst && !e.altKey && wallSnap(inst).length) saveEl(inst);
    if(inst){ if(fromList) nextFromList(was); setSel({kind:"element",id:inst.id}); render(); persist(); afterPlaced(inst.id,!fromList); } return; }
  if(M.tool==="wall"){ wallClick(ft); return; }
  if(M.tool==="curve"){ curveClick(ft); return; }
  if(M.tool==="room"){ const sp=snap(ft); M.drag={kind:"roomrect",start:sp,cur:sp,raw:{x:ft.x,y:ft.y}}; return; }
  if(M.tool==="door"||M.tool==="window"){ placeOpening(ft,M.tool); return; }
  // select tool
  const grab=hitAny(ft);
  // an item in a workstation: the first click picks the whole station; a second click on it
  // within a moment (double-click) goes into the station and picks that one item
  { const gws=grab&&grab.kind==="element"&&window.Workstations?Workstations.of(grab.id):null, now=Date.now(), last=M._wsDown;
    M._wsDown=gws?{t:now,ws:gws.id,id:grab.id}:null;
    if(gws&&M.wsIn!==gws.id&&stationSel()===gws&&last&&last.ws===gws.id&&last.id===grab.id&&now-last.t<450){ M._wsDown=null; setSel(grab); render(); return; } }
  if(M.selSet.length>1 && grab && isSel(grab.kind,grab.id)){ M.drag={kind:"multimove",last:ft,good:saveNodes(),base:hasLocks()?lockBase():null}; return; }
  { const gws=grab&&grab.kind==="element"&&window.Workstations?Workstations.of(grab.id):null;
    if(gws&&M.wsIn!==gws.id){ const was=stationSel(); selectStation(gws);
      if(wsOnPlan(gws).some(d=>(M.elements.find(x=>x.id===d.id)||{}).locked)){ flash("Part of this station is locked — unlock it (Lock, left rail) to move the station."); render(); return; }
      M.drag={kind:"multimove",last:ft,good:saveNodes(),base:hasLocks()?lockBase():null,station:gws.id,again:was===gws}; render(); return; } }
  if(grab && grab.kind==="element"){ setSel(grab); const ge=M.elements.find(x=>x.id===grab.id);
    if(ge && ge.locked){ flash("Locked in place — use <b>Unlock</b> in the panel on the right to move it."); render(); return; }
    M.drag={kind:"element",id:grab.id,last:ft,off:ge?{x:ge.x-ft.x,y:ge.y-ft.y}:{x:0,y:0},from:ge?{x:ge.x,y:ge.y}:null,rot0:ge?(ge.rot||0):0,riders:ge?dragRiders(ge).map(o=>({id:o.id,dx:o.x-ge.x,dy:o.y-ge.y,rot0:o.rot||0})):[]}; render(); return; }
  if(grab && grab.kind==="node"){ setSel(grab); M.drag={kind:"node",id:grab.id,orig:saveNodes(),lines:linesAtNode(grab.id),base:hasLocks()?lockBase():null,locks:touchesLocks(grab.id)}; render(); return; }
  if(grab && grab.kind==="opening"){ setSel(grab); M.drag={kind:"opening",id:grab.id}; render(); return; }
  if(grab && grab.kind==="wall"){ setSel(grab); const w=M.walls.find(x=>x.id===grab.id), ch=lineChain(w);
    const [wa,wb]=wallNodes(w);
    M.drag={kind:"wall",id:grab.id,last:ft,start:ft,orig:saveNodes(),chain:ch,anchored:Object.keys(chainAnchors(ch)).length>0,base:hasLocks()?lockBase():null,
            locks:isLocked(w)||touchesLocks(w.a)||touchesLocks(w.b), grabT:pointSeg(ft,wa,wb).t}; render(); return; }
  if(grab && grab.kind==="room"){ setSel(grab);
    const r=M.rooms.find(x=>x.id===grab.id), mem=PlanRender.roomMembers(M,r), orig={};
    mem.nodes.forEach(nid=>{ if(M.nodes[nid]) orig[nid]={x:M.nodes[nid].x,y:M.nodes[nid].y}; });
    M.drag={kind:"room",id:grab.id,start:ft,orig,good:saveNodes(),base:hasLocks()?lockBase():null}; render(); return; }
  setSel(null); M.drag={kind:"marquee",start:{x:ft.x,y:ft.y},cur:{x:ft.x,y:ft.y}}; render();
}
// pointer drags that move something on the plan (Select mode never starts them; Drag mode needs 4 px)
const MOVE_DRAGS=new Set(["multimove","element","node","opening","wall","room"]);
function onMove(e){
  const ft=screenToFt(e.clientX,e.clientY); M.cursor=null; setStatus(ft);
  // All pointer-move redraws go through requestRender (≤ 1 per frame).
  if(M.drag){
    if(MOVE_DRAGS.has(M.drag.kind)&&!M.drag.moved){
      if(!M.moveOn){ if(!M._dragHint&&M._down&&Math.hypot(e.clientX-M._down.x,e.clientY-M._down.y)>6){ M._dragHint=true; M._upFlash=("<b>Select</b> mode: clicks pick things without moving them. Press <b>D</b> (or <b>Drag</b> on the left rail) to move them."); } return; }
      if(M._down&&Math.hypot(e.clientX-M._down.x,e.clientY-M._down.y)<4) return;   // a click, not a drag yet
    }
    if(M.drag.kind==="pan"){ M.panX=M.drag.px+(e.clientX-M.drag.sx); M.panY=M.drag.py+(e.clientY-M.drag.sy); requestRender(); return; }
    if(M.drag.kind==="toggle"){ if(M.drag.ctrl && Math.hypot(e.clientX-M.drag.sx,e.clientY-M.drag.sy)>4){ M.drag={kind:"pan",sx:M.drag.sx,sy:M.drag.sy,px:M.drag.px,py:M.drag.py};
        M.panX=M.drag.px+(e.clientX-M.drag.sx); M.panY=M.drag.py+(e.clientY-M.drag.sy); requestRender(); } return; }
    if(M.drag.kind==="marquee"){ M.drag.cur={x:ft.x,y:ft.y}; requestRender(); return; }
    if(M.drag.kind==="multimove"){ if(!M.drag.moved){commit();M.drag.moved=true;} const dx=ft.x-M.drag.last.x,dy=ft.y-M.drag.last.y;
      selectedNodeIds().forEach(id=>{M.nodes[id].x+=dx;M.nodes[id].y+=dy;}); holdLocks(); selectedElements().forEach(el=>{ if(el.locked)return; el.x+=dx;el.y+=dy; saveEl(el); }); M.drag.last=ft; requestRender(); return; }
    if(M.drag.kind==="element"){ if(!M.drag.moved){commit();M.drag.moved=true;} const e2=M.elements.find(x=>x.id===M.drag.id);
      if(!e2){ M.drag=null; return; }
      const at={x:ft.x+M.drag.off.x,y:ft.y+M.drag.off.y};          // keeps the point you grabbed under the cursor
      const sp=M.snap?snap(at):at; e2.x=sp.x; e2.y=sp.y; e2.rot=M.drag.rot0;
      M.drag.walls=e.altKey?[]:wallSnap(e2,M.drag.from);              // flush against a wall (Alt: free)
      saveEl(e2);
      const dr=((e2.rot||0)-M.drag.rot0)*Math.PI/180, c=Math.cos(dr), s=Math.sin(dr);
      for(const r of (M.drag.riders||[])){ const o=M.elements.find(x=>x.id===r.id); if(o){   // items on a table move (and turn) with it
        o.x=+(e2.x+r.dx*c-r.dy*s).toFixed(3); o.y=+(e2.y+r.dx*s+r.dy*c).toFixed(3); o.rot=+(((r.rot0+(e2.rot||0)-M.drag.rot0)%360+360)%360).toFixed(2); saveEl(o); } }
      M.drag.last=ft; requestRender(); return; }
    if(M.drag.kind==="roomrect"){ M.drag.cur=snap(ft); requestRender(); return; }
    if(M.drag.kind==="room"){ if(!M.drag.moved){commit();M.drag.moved=true;}
      let dx=ft.x-M.drag.start.x, dy=ft.y-M.drag.start.y;
      if(M.snap){ dx=Math.round(dx/M.gridFt)*M.gridFt; dy=Math.round(dy/M.gridFt)*M.gridFt; }
      for(const nid in M.drag.orig){ if(M.nodes[nid]){ M.nodes[nid].x=+(M.drag.orig[nid].x+dx).toFixed(3); M.nodes[nid].y=+(M.drag.orig[nid].y+dy).toFixed(3); } }
      holdLocks(); requestRender(); return; }
    if(M.drag.kind==="node"){ if(!M.drag.moved){commit();M.drag.moved=true;}
      if(M.drag.locks){                 // a corner with locked / fixed walls: they come along with it
        loadNodes(M.drag.orig);
        const T=M.snap?{x:Math.round(ft.x/M.gridFt)*M.gridFt, y:Math.round(ft.y/M.gridFt)*M.gridFt}:{x:ft.x,y:ft.y};
        if(!solveCornerMove(M.drag.id,T)){ loadNodes(M.drag.good||M.drag.orig);
          if(!M.drag.lockWarned){ M.drag.lockWarned=true; flash(nodeFixed(M.drag.id)?"This corner is fixed in place: unfix it in its panel to move it.":"A fixed corner or wall holds that move back: unfix it to move this corner."); } }
        holdLocks(); requestRender(); return; }
      if(M.lockAngles && !e.altKey && M.drag.lines.length && M.drag.lines.length<=2){
        const T=M.snap?{x:Math.round(ft.x/M.gridFt)*M.gridFt, y:Math.round(ft.y/M.gridFt)*M.gridFt}:ft; lockedNodeMove(M.drag,T); }
      else { if(M.drag.lines.length) loadNodes(M.drag.orig); const sp=projectLocked(M.drag.id, snap(ft)); M.nodes[M.drag.id].x=sp.x;M.nodes[M.drag.id].y=sp.y; }
      holdLocks(); requestRender(); return; }
    if(M.drag.kind==="opening"){ if(!M.drag.moved){commit();M.drag.moved=true;} const o=M.openings.find(o=>o.id===M.drag.id); const w=M.walls.find(x=>x.id===o.wall); const [a,b]=wallNodes(w); o.t=Math.max(0.05,Math.min(0.95,pointSeg(ft,a,b).t)); requestRender(); return; }
    if(M.drag.kind==="wall" && M.drag.locks){ if(!M.drag.moved){commit();M.drag.moved=true;}
      loadNodes(M.drag.orig); wallLockedDrag(ft); holdLocks(); M.drag.last=ft; requestRender(); return; }
    if(M.drag.kind==="wall" && M.lockAngles && !e.altKey){ if(!M.drag.moved){commit();M.drag.moved=true;}
      lockedWallMove(M.drag,{x:ft.x-M.drag.start.x, y:ft.y-M.drag.start.y}); holdLocks(); M.drag.last=ft; requestRender(); return; }
    if(M.drag.kind==="wall"){ if(!M.drag.moved){commit();M.drag.moved=true;} const dx=ft.x-M.drag.last.x,dy=ft.y-M.drag.last.y; const w=M.walls.find(x=>x.id===M.drag.id); [w.a,w.b].forEach(id=>{M.nodes[id].x+=dx;M.nodes[id].y+=dy;}); holdLocks(); M.drag.last=ft; requestRender(); return; }
  }
  if(M.tool==="wall"||M.tool==="room"||M.tool==="curve"){ const sp=snap(ft,{walls:M.tool!=="room"}); M.hoverSnap={x:sp.x,y:sp.y,onWall:!!(sp.wall||sp.node)};
    if(M.tool==="wall"&&M.draft){M.cursor={x:sp.x,y:sp.y,node:sp.node,wall:sp.wall};
      if(e.shiftKey&&M.draft.pts.length){const last=M.draft.pts[M.draft.pts.length-1];
        M.cursor = Math.abs(sp.x-last.x)>Math.abs(sp.y-last.y) ? {x:sp.x,y:last.y} : {x:last.x,y:sp.y};
        const ow=orthoOnWall(M.cursor,last); if(ow) M.cursor=ow;
        M.hoverSnap={x:M.cursor.x,y:M.cursor.y,onWall:!!M.cursor.wall}; }}
    else if(M.tool==="curve"){M.cursor={x:sp.x,y:sp.y};}
    requestRender(); if(M.draft&&M.draft.pts.length&&stLen) stLen.textContent=dim(dist(M.draft.pts[M.draft.pts.length-1],M.cursor||sp));
  } else { if(M.hoverSnap){M.hoverSnap=null;requestRender();} if(stLen)stLen.textContent="—"; }
}
function onUp(e){
  if(M.drag&&M.drag.kind==="roomrect"&&M.drag.cur){ const a=M.drag.start,b=M.drag.cur;
    // a click (no drag) inside walls already drawn: the closed outline there becomes a room
    if(Math.abs(a.x-b.x)<0.5&&Math.abs(a.y-b.y)<0.5){ const raw=M.drag.raw||a; M.drag=null; roomFromPoint(raw); return; }
    finishRoomRect(a,b); }
  else if(M.drag&&M.drag.kind==="marquee"){ const a=M.drag.start,b=M.drag.cur||a;
    const x1=Math.min(a.x,b.x),y1=Math.min(a.y,b.y),x2=Math.max(a.x,b.x),y2=Math.max(a.y,b.y);
    if(M.drag.add){ if(!(x2-x1<0.3&&y2-y1<0.3)){ if(!M.selSet.length&&M.sel) M.selSet=[M.sel];
        for(const s of marqueeSelect(x1,y1,x2,y2)) if(!M.selSet.some(q=>q.kind===s.kind&&q.id===s.id)) M.selSet.push(s);
        M.sel=M.selSet.length===1?M.selSet[0]:null; } }
    else if(x2-x1<0.3&&y2-y1<0.3){ setSel(null); } else { M.selSet=marqueeSelect(x1,y1,x2,y2); M.sel=M.selSet.length===1?M.selSet[0]:null; }
    M.drag=null; render(); return; }
  if(M.drag&&M.drag.kind==="toggle"){ const g=M.drag.grab; M.drag=null; if(g) toggleSel(g); render(); return; }
  const hadDrag=!!M.drag;
  if(M.drag && M.drag.moved) persist();
  const dropped = M.drag && M.drag.kind==="element" && M.drag.moved ? M.drag.id : null;
  const wsMoved = M.drag && M.drag.moved ? (M.drag.kind==="element" ? [M.drag.id] : M.drag.kind==="multimove" ? selectedElements().map(e=>e.id) : []) : [];
  M.drag=null;
  if(wsMoved.length && wsSync(wsMoved)) persist();
  if(hadDrag) render();     // refresh the properties panel skipped during the drag
  if(M._upFlash){ flash(M._upFlash); M._upFlash=null; }   // shown after the redraw, which would clear it
  if(dropped) afterPlaced(dropped,false);
}
// ============================ equipment list hooks ============================
// After an item lands on the plan (placed or dragged): it joins the list room of
// the room it is in, a table brings the items listed on it, and an item dropped
// in a room linked to ANOTHER list room asks which list it belongs on.
function afterPlaced(id,isNew){
  if(!window.Boe) return;
  const ask=Boe.afterPlace(id,{isNew}); refreshEls(); render(); persist();
  if(ask) showAsk(ask); else hideAsk();
}
function nextFromList(was){
  const key=d=>(d.boeRoom||"")+"|"+itemTypeKey(d);
  const nx=Boe.items().find(d=>d!==was&&!Boe.placed(d)&&key(d)===key(was)&&!d.boeOn);
  if(nx){ M.placingDefId=nx.id; flash(`Placing the next <b>${esc(nx.label)}</b> — click on the plan. Esc to stop.`); }
  else stopPlacing();
}
function hideAsk(){ const a=q("ask"); if(a){ a.hidden=true; a.innerHTML=""; } }
function showAsk(ask){
  const a=q("ask"); if(!a) return;
  a.innerHTML=`<div><b>${esc(ask.def.label)}</b> is on <b>${esc(ask.from.name)}</b>'s list. You dropped it in <b>${esc(ask.to.name)}</b>. Which list should it be on?</div>
    <div class="eng-ask-btns"><button type="button" class="fpb-btn primary" id="eng-askMove">Move it to ${esc(ask.to.name)}'s list</button><button type="button" class="fpb-btn" id="eng-askKeep">Keep it on ${esc(ask.from.name)}'s list</button></div>
    <label class="fpb-chk"><input type="checkbox" id="eng-askAlways"> Always move items to the room I drop them in</label>
    <div class="eng-ask-note">Keeping it flags it "in another room" on the Equipment list and under Issues. Ctrl+Z undoes the move.</div>`;
  a.hidden=false;
  const done=move=>{ if(q("askAlways")&&q("askAlways").checked) Boe.autoMove(true); if(move) Boe.resolveMove(ask.def.id,"move"); hideAsk(); render(); persist(); };
  q("askMove").addEventListener("click",()=>done(true)); q("askKeep").addEventListener("click",()=>done(false));
}
function wallClick(ft){ const sp=snap(ft,{walls:true}); if(!M.draft) M.draft={pts:[],nodes:[]};
  if(M.draft.pts.length>=3 && dist(sp,M.draft.pts[0])<tolFt()*1.8){ finishWall(true); return; }
  let pt={x:sp.x,y:sp.y,node:sp.node,wall:sp.wall};
  if(M.cursor&&M.draft.pts.length){ pt={x:M.cursor.x,y:M.cursor.y,node:M.cursor.node,wall:M.cursor.wall}; const nn=hitNode(pt); if(nn){ pt.node=nn; pt.wall=undefined; } }
  M.draft.pts.push(pt); M.draft.nodes.push(pt.node||null);
  // A wall that lands on an existing wall or corner is complete (e.g. a
  // partition across a room): finish it straight away.
  if(M.draft.pts.length>=2 && (pt.node||pt.wall)){ finishWall(); return; }
  render(); }
function finishWall(close){ if(!M.draft||M.draft.pts.length<2){ M.draft=null; render(); return; }
  commit(); let msg=null;
  if(close){ const ids=M.draft.pts.map(p=>nodeForPt(p)); for(let i=1;i<ids.length;i++) addWall(ids[i-1],ids[i]);
    addWall(ids[ids.length-1],ids[0]);
    // a closed loop of walls is a room; of construction lines (guides) it isn't
    if(polyArea(ids)>1 && M.wallType!=="construction"){ const nr={id:rI(),nodes:ids.slice(),name:nextRoomName()}; M.rooms.push(nr); newRoomDrawn(nr); } }
  else { const r=commitChain(M.draft.pts);
    if(r.room){ setSel({kind:"room",id:r.room.id}); msg=`Split the room in two. The new one is <b>${esc(r.room.name)}</b>; rename it in the panel on the right.`; } }
  M.draft=null; M.tool="select"; syncTool(); render(); persist(); if(msg) flash(msg); }
function finishRoomRect(a,b){ if(Math.abs(a.x-b.x)<0.5||Math.abs(a.y-b.y)<0.5){ M.drag=null; render(); return; }
  commit(); const x1=Math.min(a.x,b.x),y1=Math.min(a.y,b.y),x2=Math.max(a.x,b.x),y2=Math.max(a.y,b.y);
  const c=[{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}].map(p=>addNodeAt(snap(p)));
  for(let i=0;i<4;i++) addWall(c[i],c[(i+1)%4]); const nr={id:rI(),nodes:c,name:nextRoomName()}; M.rooms.push(nr);
  M.tool="select"; syncTool(); newRoomDrawn(nr); render(); persist(); }
// ROOM FROM WALLS: with the Room tool, a click (no drag) inside walls already drawn makes
// the closed outline around that spot a room. The walls form a planar graph (a wall
// end that lands on another wall's middle counts as joining it; dangling stubs are
// ignored); the room is the smallest closed face around the click.
function roomFromPoint(pt){
  const N=M.nodes, adj={};
  const link=(a,b)=>{ if(a===b) return; (adj[a]=adj[a]||new Set()).add(b); (adj[b]=adj[b]||new Set()).add(a); };
  const unlink=(a,b)=>{ if(adj[a]) adj[a].delete(b); if(adj[b]) adj[b].delete(a); };
  const live=M.walls.filter(w=>N[w.a]&&N[w.b]&&w.a!==w.b&&PlanRender.wallKind(w)!=="construction");   // construction lines are guides, not outlines
  for(const w of live) link(w.a,w.b);
  // a wall end resting on another wall's middle (not split there): join it in the graph
  const ends=Object.keys(adj);
  for(const w of live){ const a=N[w.a], b=N[w.b], L=dist(a,b); if(L<0.2) continue;
    const tol=Math.max(0.15,(w.thick||0)/2+0.05), on=[];
    for(const id of ends){ if(id===w.a||id===w.b) continue; const r=pointSeg(N[id],a,b); if(r.d<=tol && r.t*L>0.1 && (1-r.t)*L>0.1) on.push([r.t,id]); }
    if(!on.length) continue;
    on.sort((p,q)=>p[0]-q[0]); unlink(w.a,w.b);
    let prev=w.a; for(const [,id] of on){ link(prev,id); prev=id; } link(prev,w.b); }
  // drop dangling stubs (a short partition, an open end): they bound nothing
  let pruned=true; while(pruned){ pruned=false; for(const n in adj) if(adj[n].size<2){ for(const m of adj[n]) adj[m].delete(n); delete adj[n]; pruned=true; } }
  const ang=(a,b)=>Math.atan2(N[b].y-N[a].y,N[b].x-N[a].x);
  const order={}; for(const n in adj) order[n]=[...adj[n]].sort((p,q)=>ang(n,p)-ang(n,q));
  // trace every face: from each directed wall, keep turning the same way at each corner
  const used=new Set(), faces=[];
  for(const a in adj) for(const b of adj[a]){
    if(used.has(a+">"+b)) continue;
    const cyc=[]; let u=a, v=b, guard=0;
    while(!used.has(u+">"+v) && guard++<5000){ used.add(u+">"+v); cyc.push(u);
      const list=order[v], i=list.indexOf(u), nx=list[(i-1+list.length)%list.length]; u=v; v=nx; }
    if(cyc.length>=3) faces.push(cyc);
  }
  const area=ids=>{ let s=0; for(let i=0;i<ids.length;i++){ const p=N[ids[i]], q=N[ids[(i+1)%ids.length]]; s+=p.x*q.y-q.x*p.y; } return Math.abs(s)/2; };
  const inside=ids=>PlanRender.pointInPoly(pt, ids.map(id=>N[id]));
  const cand=faces.filter(f=>area(f)>1 && inside(f)).sort((f,g)=>area(f)-area(g));
  if(!cand.length){ flash("No closed outline around that spot: the walls there don't meet. Snap a wall's end onto the other wall to close the gap, then click inside again."); render(); return null; }
  const face=cand[0], key=[...face].sort().join(",");
  const same=M.rooms.find(r=>r.nodes.length===face.length && [...r.nodes].sort().join(",")===key);
  if(same){ setSel({kind:"room",id:same.id}); flash(`That outline is already the room <b>${esc(same.name)}</b>.`); render(); return same; }
  commit();
  // a corner that was only joined in the graph (a wall end resting on another wall's middle):
  // split that wall there for real, at the existing corner, so the outline is made of walls
  for(const t of face){
    const host=M.walls.find(w=>{ if(w.a===t||w.b===t||!N[w.a]||!N[w.b]) return false; const L=dist(N[w.a],N[w.b]), r=pointSeg(N[t],N[w.a],N[w.b]);
      return r.d<=Math.max(0.15,(w.thick||0)/2+0.05) && r.t*L>0.1 && (1-r.t)*L>0.1; });
    if(!host) continue;
    const n2=splitWallAt(host.id, N[t]); if(!n2 || n2===t) continue;
    for(const w of M.walls){ if(w.a===n2) w.a=t; if(w.b===n2) w.b=t; }
    for(const r of M.rooms) r.nodes=r.nodes.map(id=>id===n2?t:id);
    delete N[n2];
  }
  const nr={id:rI(),nodes:face.slice(),name:nextRoomName()}; M.rooms.push(nr);
  M.tool="select"; syncTool(); newRoomDrawn(nr); render(); persist();
  return nr;
}
// A new room: select it so its panel asks which equipment list room it holds.
function newRoomDrawn(r){ if(!r||!window.Boe) return; setSel({kind:"room",id:r.id});
  setTimeout(()=>flash(`New room <b>${esc(r.name)}</b>: choose its equipment list room in the panel on the right, or skip and link it later on the Equipment page.`),0); }
function placeOpening(ft,kind){ const wId=hitWall(ft); if(!wId){ flash("Click directly on a wall to place a "+kind+"."); return; }
  commit(); const w=M.walls.find(x=>x.id===wId); const [a,b]=wallNodes(w); const t=Math.max(0.1,Math.min(0.9,pointSeg(ft,a,b).t));
  const o={id:oI(),wall:wId,t,w:kind==="door"?M.doorW:M.windowW,kind,side:1,hinge:0,style:kind==="door"?(M.doorStyle||"single"):undefined};
  if(kind==="window" && M.windowGlazing && M.windowGlazing!=="standard") o.glazing=M.windowGlazing;
  M.openings.push(o); setSel({kind:"opening",id:o.id}); M.tool="select"; syncTool(); render(); persist(); }
function curveClick(ft){ const sp=snap(ft,{walls:true});
  if(!M.curve){ M.curve={a:{x:sp.x,y:sp.y,node:sp.node,wall:sp.wall}}; render(); return; }
  if(!M.curve.m){ M.curve.m={x:sp.x,y:sp.y}; render(); return; }
  finishCurve(M.curve.a,M.curve.m,{x:sp.x,y:sp.y,node:sp.node,wall:sp.wall}); M.curve=null; }
function curveSamples(a,m,b,N){ const cx=2*m.x-0.5*(a.x+b.x),cy=2*m.y-0.5*(a.y+b.y); const out=[];
  for(let i=0;i<=N;i++){ const t=i/N,u=1-t; out.push({x:u*u*a.x+2*u*t*cx+t*t*b.x,y:u*u*a.y+2*u*t*cy+t*t*b.y}); } return out; }
function finishCurve(a,m,b){ const N=14, pts=curveSamples(a,m,b,N); commit();
  const r=commitChain(pts.map((p,i)=>i===0?a:(i===N?b:{x:p.x,y:p.y})));
  if(r.room) setSel({kind:"room",id:r.room.id});
  M.tool="select"; syncTool(); render(); persist();
  if(r.room) flash(`Split the room in two. The new one is <b>${esc(r.room.name)}</b>.`); }

// ============================ chrome / mount ============================
function q(id){ return root? root.querySelector("#eng-"+id) : null; }
// Select and Drag are both the select tool (M.tool "select"); M.moveOn says whether a press on an
// item can move it. Select: clicks only pick things. Drag: press and drag moves them.
const RAIL=[["select","Select","M5 3l6 15 2-6 6-2z",true],
  ["move","Drag","M12 3v18M3 12h18M12 3l-3 3m3-3 3 3M12 21l-3-3m3 3 3-3M3 12l3-3m-3 3 3 3M21 12l-3-3m3 3-3 3",false],
  ["pan","Pan","M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V5.5a1.5 1.5 0 0 1 3 0V13M17 10a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-1a6 6 0 0 1-4.6-2.2L4.2 15.6a1.5 1.5 0 0 1 2.3-1.9L8 15.5",false]];
// structural drawing tools: a group that folds away while you arrange equipment
const RAIL_BUILD=[["wall","Wall","M4 18h16M4 18V8m16 10V6M4 8l8-3 8 1",false],
  ["curve","Curve","M4 19C4 9 20 9 20 19",false],["room","Room","",false],["door","Door","M6 20V4h8v16M14 8a8 8 0 0 1 6 6",false],
  ["window","Window","",false]];
const railBtn=([t,lbl,path,on])=>`<button class="tool${on?" on":""}" data-tool="${t}" title="${{select:"Select (S): click to pick items, walls and rooms; they don't move",move:"Drag (D): press and drag to move what you pick",pan:"Pan (P, or hold Space)",wall:"Wall (W)",curve:"Curve (C)",room:"Room (R)",door:"Door (O)",window:"Window (N)"}[t]||lbl}"><svg viewBox="0 0 24 24">${t==="room"?'<rect x="4" y="5" width="16" height="14" rx="1"/>':t==="window"?'<rect x="4" y="8" width="16" height="8"/><path d="M12 8v8M4 12h16"/>':`<path d="${path}" fill="none"/>`}</svg>${lbl}</button>`;
// The rail (top-left): Select, Pan · Lock, Duplicate, Delete · Add (the left drawer), Build (a flyout
// with the five drawing tools; while one is on the Build button shows it).
const ICO={
  lock:`<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path class="shackle" d="M8 11V8a4 4 0 0 1 8 0v3" fill="none"/></svg>`,
  dup:`<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10" fill="none"/></svg>`,
  del:`<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none"/></svg>`,
  add:`<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>`,
  build:`<svg viewBox="0 0 24 24"><path d="M4 20V9l8-5 8 5v11M4 20h16M9 20v-6h6v6"/></svg>`};
function buildBtnInner(){ const t=RAIL_BUILD.find(r=>r[0]===M.tool);
  if(t){ const tmp=railBtn([t[0],t[1],t[2],false]); return tmp.replace(/^<button[^>]*>/,"").replace(/<\/button>$/,""); }
  return `${ICO.build}Build`; }
function railHtml(){
  return RAIL.map(railBtn).join("")+`<div class="eng-railsep"></div>`+
    `<div class="eng-rwrap"><button class="tool eng-lockbtn" data-act="lock" id="eng-lockBtn" aria-haspopup="true" aria-pressed="false">${ICO.lock}<span class="lbl">Lock</span></button>`+
      `<div class="eng-lpop eng-railpop eng-lockpop" id="eng-lockPop" hidden></div></div>`+
    `<button class="tool" data-act="dup" id="eng-dupBtn" title="Duplicate the selection (Ctrl+D)">${ICO.dup}Duplicate</button>`+
    `<button class="tool" data-act="del" id="eng-delBtn" title="Delete the selection (Delete key). Equipment-list items come off the plan and stay on the list.">${ICO.del}Delete</button>`+
    `<div class="eng-railsep"></div>`+
    `<button class="tool eng-addbtn" data-act="add" id="eng-addBtn" aria-controls="eng-drawer" title="Show or hide the Add panel: the equipment list and the library">${ICO.add}Add</button>`+
    `<div class="eng-rwrap"><button class="tool eng-buildbtn" data-act="build" id="eng-buildTgl" aria-haspopup="true" aria-expanded="false" aria-controls="eng-buildGrp" title="Draw walls, rooms, doors and windows (W, C, R, O, N)">${buildBtnInner()}</button>`+
      `<div class="eng-railpop eng-buildfly" id="eng-buildGrp" role="group" aria-label="Drawing tools" hidden><div class="eng-fly-h">Build</div>${RAIL_BUILD.map(railBtn).join("")}</div></div>`;
}
// rail flyouts open to the right of their button (fixed, so the rail's scroll doesn't clip them)
function placePop(pop,btn){ const r=btn.getBoundingClientRect(); pop.style.left=(r.right+8)+"px"; pop.style.top=Math.max(8,Math.min(r.top,window.innerHeight-pop.offsetHeight-8))+"px"; }
// Lock with nothing selected: the room layout and all equipment (with a selection, Lock locks just that).
function lockPopHtml(){
  const its=M.elements.filter(e=>!e.structural&&!e.floor), nl=its.filter(e=>e.locked).length, all=its.length&&nl===its.length;
  return `<div class="eng-fly-h">Lock</div>`+
    `<label class="eng-sw2"><span><b>Room layout</b><small>walls, rooms, doors and windows</small></span><input type="checkbox" id="eng-lockLayout" ${M.layoutLocked?"checked":""}></label>`+
    `<label class="eng-sw2"><span><b>All equipment</b><small>machines, safety items, furniture (${its.length})</small></span><input type="checkbox" id="eng-lockEquip" ${all?"checked":""} ${its.length?"":"disabled"}></label>`+
    (nl&&!all?`<div class="eng-kind-desc">${nl} item${nl>1?"s are":" is"} locked one by one · <button type="button" class="link-btn" id="eng-unlockSome">Unlock ${nl>1?"them":"it"}</button></div>`:"")+
    `<div class="eng-kind-desc">With something selected, <b>Lock</b> locks or unlocks just that.</div>`;
}
// Lock / unlock the selection: items (locked), walls and corners (fixed in place); a room locks its walls.
function lockSel(){
  const set=M.selSet.length?M.selSet:(M.sel?[M.sel]:[]);
  const els=set.filter(s=>s.kind==="element").map(s=>M.elements.find(e=>e.id===s.id)).filter(e=>e&&!e.structural);
  const walls=set.filter(s=>s.kind==="wall").map(s=>M.walls.find(w=>w.id===s.id)).filter(Boolean);
  const nodes=set.filter(s=>s.kind==="node").map(s=>M.nodes[s.id]).filter(Boolean);
  set.filter(s=>s.kind==="room").forEach(s=>{ const r=M.rooms.find(x=>x.id===s.id); if(!r) return; const mem=PlanRender.roomMembers(M,r);
    mem.walls.concat(mem.interiorWalls).forEach(id=>{ const w=M.walls.find(x=>x.id===id); if(w&&!walls.includes(w)) walls.push(w); }); });
  const st=[...els.map(e=>!!e.locked),...walls.map(w=>!!w.fixed),...nodes.map(n=>!!n.fixed)];
  if(!st.length){ flash("Doors and windows move with their wall: lock the wall, or the whole room layout (<b>Lock</b> with nothing selected)."); return; }
  const to=!st.every(Boolean); commit();
  els.forEach(e=>{ if(STORE()) PlanSync.setLocked(e.id,to); else e.locked=to; });
  walls.forEach(w=>{ if(to) w.fixed=true; else delete w.fixed; });
  nodes.forEach(n=>{ if(to) n.fixed=true; else delete n.fixed; });
  render(); persist();
  const n=st.length; flash(`${to?"Locked":"Unlocked"} ${n===1?"it":n+" things"}${to?": "+(els.length?"items can't be dragged":"")+(els.length&&(walls.length||nodes.length)?"; ":"")+(walls.length||nodes.length?"walls and corners stay put":""):""}. Lock again to ${to?"unlock":"lock"}.`);
}
function setAllEquipLocked(on){ if(!STORE()) return; const its=M.elements.filter(e=>!e.structural&&!e.floor&&!!e.locked!==on); if(!its.length) return;
  commit(); its.forEach(e=>PlanSync.setLocked(e.id,on)); render(); persist(); flash(on?`Locked all equipment (${its.length} item${its.length>1?"s":""}): nothing can be dragged until you unlock it.`:`Unlocked ${its.length} item${its.length>1?"s":""}.`); }
function buildChrome(){
  injectCss();
  root.classList.add("eng-root");
  root.innerHTML=`
    <div class="eng-top">
      <div class="fpb-brand"><span class="logo">${Brand.mark({ on:"page", height:18, hidden:true })}</span>Edit plan</div>
      <div class="fpb-ctl eng-plans" id="eng-planWrap" title="The floor plan you're editing. Each floor plan has its own image, walls and rooms; the equipment list and layout alternatives are shared."><span class="eng-tlbl">Floor plan</span> <select id="eng-planSel" aria-label="Floor plan"></select></div>
      <div class="eng-lwrap"><button class="fpb-btn" id="eng-imgBtn" aria-haspopup="true" aria-expanded="false" title="The floor-plan image under the drawing: import it, set its scale, replace or remove it">Image <span class="eng-imgdot" id="eng-imgDot"></span> ▾</button>
        <div class="eng-lpop" id="eng-imgPop" hidden></div></div>
      <div class="spacer"></div>
      <div class="eng-lwrap"><button class="fpb-btn" id="eng-layersBtn" aria-haspopup="true" aria-expanded="false" title="Show what each element brings to the layout: work zones, noise, fire, fumes, safety coverage">Layers <span class="eng-lcount" id="eng-layerCount"></span> ▾</button>
        <div class="eng-lpop eng-pop-r" id="eng-layersPop" hidden></div></div>
      <div class="eng-lwrap"><button class="fpb-btn" id="eng-drawBtn" aria-haspopup="true" aria-expanded="false" title="Grid, units, snapping and angle lock">Drawing ▾</button>
        <div class="eng-lpop eng-pop-r eng-drawpop" id="eng-drawPop" hidden>
          <div class="eng-pop-row"><span>Grid square</span><span class="fpb-ctl"><input id="eng-gridSize" type="number" min="0.25" step="0.25" value="1"> <span class="k" id="eng-unitLbl">ft</span></span></div>
          <div class="eng-pop-row"><span>Units</span><div class="fpb-seg" id="eng-unitSeg"><button data-unit="ft" class="on">ft-in</button><button data-unit="m">m</button></div></div>
          <label class="fpb-chk eng-pop-row" title="Keep the angles between walls: dragging a wall moves it parallel and dragging a corner keeps its walls' directions; the neighbouring walls stretch. Hold Alt while dragging to move freely."><input type="checkbox" id="eng-lockChk" checked> Lock angles <small>Alt-drag bends freely</small></label>
          <label class="fpb-chk eng-pop-row"><input type="checkbox" id="eng-snapChk" checked> Snap to grid and walls</label>
          <label class="fpb-chk eng-pop-row" title="Dragged or placed near a wall, an item lines up with it and sits flush against its face (and in the corner when two walls meet). Hold Alt while dragging to place it freely."><input type="checkbox" id="eng-wallSnapChk" checked> Snap items to walls <small>Alt-drag: free</small></label>
          <label class="fpb-chk eng-pop-row"><input type="checkbox" id="eng-gridChk" checked> Show the grid</label>
          <button type="button" class="eng-pop-row eng-pop-act" id="eng-rescaleHow" title="Fix a wrong scale from one length you know">Rescale the building…</button>
        </div></div>
      <div class="fpb-seg"><button id="eng-zoomOut">–</button><button id="eng-zoomReset" style="min-width:52px">100%</button><button id="eng-zoomIn">+</button><button id="eng-zoomFit" title="Fit the whole plan in view">Fit</button></div>
      <button class="fpb-btn icon" id="eng-undoBtn" title="Undo">↶</button>
      <button class="fpb-btn icon" id="eng-redoBtn" title="Redo">↷</button>
    </div>
    <div class="eng-rail" id="eng-rail">${railHtml()}</div>
    <div class="eng-drawer" id="eng-drawer" aria-label="Add: equipment and library"></div>
    <div class="eng-canvas"><svg id="eng-paper"><g id="eng-under"></g><g id="eng-world"></g></svg>
      <canvas id="eng-overlay"></canvas>
      <div class="fpb-hint" id="eng-hint"></div>
      <div class="eng-ask" id="eng-ask" role="dialog" aria-label="Which list is this item on?" hidden></div>
      <div class="eng-sim" id="eng-sim">
        <div class="eng-sim-btns" role="group" aria-label="Heatmap">
          <span class="eng-sim-lbl">Heatmap</span>
          <button data-sim="clear" class="on" title="No heatmap">Off</button>
          <button data-sim="ada" title="ADA clearance / corridor widths">ADA</button>
          <button data-sim="egress" title="Egress travel distance to exits">Egress</button>
          <button data-sim="noise" title="Noise (dBA) with wall STC">Noise</button>
          <button data-sim="fire" title="Fire hazard vs. extinguisher coverage">Fire</button>
          <button data-sim="fumes" title="Fumes / odor dispersion">Fumes</button>
        </div>
        <div class="eng-sim-out" id="eng-simOut" hidden></div>
      </div>
    </div>
    <div class="fpb-props" id="eng-props"></div>
    <input type="file" id="eng-libFile" accept=".json,application/json" hidden>
    <div class="fpb-status"><span><span class="k">Cursor</span> <b id="eng-stCur">—</b></span><span><span class="k">Length</span> <b id="eng-stLen">—</b></span><span class="spacer" style="flex:1"></span><span id="eng-stHint" class="k"></span></div>`;
  svg=q("paper"); world=q("world");
  syncTheme();   // shared plan colors, following the page theme
  propsEl=q("props"); drawerEl=q("drawer"); hintEl=q("hint");
  try{ M.drawerOpen=localStorage.getItem("space.engDrawer")!=="0"; }catch(_){}
  try{ M.moveOn=localStorage.getItem("space.engDrag")!=="0"; }catch(_){ M.moveOn=true; }
  root.classList.toggle("eng-nodrawer",!M.drawerOpen); stCur=q("stCur"); stLen=q("stLen"); stHint=q("stHint");
  const libFile=q("libFile");
  if(libFile) libFile.addEventListener("change",()=>{ const f=libFile.files[0]; libFile.value=""; if(!f||!window.AssetLibrary) return;
    f.text().then(t=>{ let obj; try{ obj=JSON.parse(t); }catch(err){ flash(`Couldn't read ${esc(f.name)}: not valid JSON.`); return; }
      const r=AssetLibrary.importLibrary(obj,f.name); M.palTab="library"; stopPlacing(); setSel(null); render(); flash(esc(r.message)); }); });
  // events
  svg.addEventListener("pointerdown",onDown);
  svg.addEventListener("pointermove",onMove);
  svg.addEventListener("pointerup",onUp);
  svg.addEventListener("dblclick",ev=>{ if(M.tool==="wall"){ finishWall(); return; }
    if(M.tool!=="select"||M.placingDefId||M.placingAsset) return;
    const g=hitAny(screenToFt(ev.clientX,ev.clientY)); const ws=g&&g.kind==="element"&&window.Workstations?Workstations.of(g.id):null;
    if(ws){ setSel({kind:"element",id:g.id}); render(); } });
  svg.addEventListener("wheel",e=>{ e.preventDefault(); const r=svg.getBoundingClientRect(); const mx=e.clientX-r.left,my=e.clientY-r.top;
    const f=e.deltaY<0?1.12:1/1.12; const nz=Math.max(0.2,Math.min(6,M.zoom*f)); M.panX=mx-(mx-M.panX)*(nz/M.zoom); M.panY=my-(my-M.panY)*(nz/M.zoom); M.zoom=nz; zoomLbl(); requestRender(); },{passive:false});
  const fly=q("buildGrp"), lockPop=q("lockPop");
  const closeRailPops=keep=>{ if(fly&&keep!==fly){ fly.hidden=true; q("buildTgl").setAttribute("aria-expanded","false"); } if(lockPop&&keep!==lockPop) lockPop.hidden=true; };
  q("rail").addEventListener("click",e=>{
    if(e.target.closest("#eng-lockPop")) return;
    const t=e.target.closest(".tool"); if(!t) return;
    const act=t.dataset.act;
    if(act==="build"){ if(RAIL_BUILD.some(r=>r[0]===M.tool)){ M.tool="select"; M.draft=null; M.curve=null; closeRailPops(null); syncTool(); render(); return; }
      const open=fly.hidden; closeRailPops(fly); fly.hidden=!open; t.setAttribute("aria-expanded",open?"true":"false"); if(open) placePop(fly,t); return; }
    if(act==="lock"){ if(M.selSet.length||M.sel){ closeRailPops(null); lockSel(); return; }
      const open=lockPop.hidden; closeRailPops(lockPop); if(open) lockPop.innerHTML=lockPopHtml(); lockPop.hidden=!open; if(open) placePop(lockPop,t); return; }
    closeRailPops(null);
    if(act==="add"){ setDrawer(!M.drawerOpen); return; }
    if(act==="dup"){ duplicateSel(); return; }
    if(t.disabled) return;
    if(act==="del"){ if(!(M.selSet.length||M.sel)){ flash("Select something on the plan (an item, a wall, a door or a room), then <b>Delete</b>."); return; } deleteSel(); return; }
    if(!t.dataset.tool) return;
    if(M.layoutLocked&&RAIL_BUILD.some(r=>r[0]===t.dataset.tool)) return;
    if(t.dataset.tool==="move"||t.dataset.tool==="select"){ setMoveOn(t.dataset.tool==="move"); M.tool="select"; } else M.tool=t.dataset.tool;
    stopPlacing(); if(M.tool!=="wall")M.draft=null; if(M.tool!=="curve")M.curve=null; syncTool(); render(); });
  if(lockPop) lockPop.addEventListener("change",ev=>{ if(ev.target.id==="eng-lockLayout") setLayoutLock(ev.target.checked); else if(ev.target.id==="eng-lockEquip") setAllEquipLocked(ev.target.checked); lockPop.innerHTML=lockPopHtml(); });
  if(lockPop) lockPop.addEventListener("click",ev=>{ if(ev.target.id==="eng-unlockSome"){ setAllEquipLocked(false); lockPop.innerHTML=lockPopHtml(); } });
  root.addEventListener("pointerdown",ev=>{ if(!ev.target.closest(".eng-rwrap")) closeRailPops(null); });
  q("zoomIn").onclick=()=>{M.zoom=Math.min(6,M.zoom*1.15);zoomLbl();render();};
  q("zoomOut").onclick=()=>{M.zoom=Math.max(.2,M.zoom/1.15);zoomLbl();render();};
  q("zoomReset").onclick=()=>{M.zoom=1;M.panX=80;M.panY=80;zoomLbl();render();};
  q("zoomFit").onclick=fitView;
  q("snapChk").onchange=e=>M.snap=e.target.checked;
  try{ const v=localStorage.getItem("space.engWallSnap"); if(v!==null) M.wallSnap=v==="1"; }catch(_){}
  q("wallSnapChk").checked=M.wallSnap; q("wallSnapChk").onchange=e=>{ M.wallSnap=e.target.checked; try{ localStorage.setItem("space.engWallSnap", M.wallSnap?"1":"0"); }catch(_){} };
  loadLockPref(); q("lockChk").checked=M.lockAngles;
  q("lockChk").onchange=e=>{ M.lockAngles=e.target.checked; saveLockPref(); renderHint(); };
  q("gridChk").onchange=e=>{M.grid=e.target.checked;render();};
  q("rescaleHow").onclick=()=>{ const pop=q("drawPop"); if(pop) pop.hidden=true; const b=q("drawBtn"); if(b) b.setAttribute("aria-expanded","false");
    const w=M.sel&&M.sel.kind==="wall"?M.walls.find(x=>x.id===M.sel.id):null;
    if(w){ M.rescaleOpen=true; renderProps(); const i=q("rsLen"); if(i) i.focus(); return; }
    flash("To rescale: click a wall whose real length you know, then in its panel open <b>Scale off? Rescale the building from this wall</b> and type the real length."); };
  q("gridSize").onchange=e=>{const v=parseFloat(e.target.value); if(v>0){M.gridFt=M.unit==="m"?v/0.3048:v;render();}};
  q("unitSeg").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;M.unit=b.dataset.unit;
    q("unitSeg").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); q("unitLbl").textContent=M.unit;
    q("gridSize").value=M.unit==="m"?(M.gridFt*0.3048).toFixed(2):+M.gridFt.toFixed(2); render(); persist();   // the plan on Layout & analysis shows the same unit
    if(typeof window.render==="function") try{ window.render(); }catch(_){} });
  q("undoBtn").onclick=undo; q("redoBtn").onclick=redo;
  // element layers
  loadLayers();
  const lb=q("layersBtn"), lp=q("layersPop");
  const syncLayerBtn=()=>{ const n=layerCount(), c=q("layerCount"); if(c) c.textContent=n?String(n):""; };
  syncLayerBtn();
  lp.addEventListener("change",ev=>{ if(ev.target&&ev.target.id==="eng-layoutLockChk"){ setLayoutLock(ev.target.checked); return; }
    const k=ev.target&&ev.target.dataset.layer; if(!k) return; M.layers[k]=ev.target.checked; saveLayers(); syncLayerBtn(); render(); });
  // top-bar popovers (Image, Layers, Drawing): one open at a time
  const POPS=[["imgBtn","imgPop",imagePopHtml],["layersBtn","layersPop",layersPopHtml],["drawBtn","drawPop",null]];
  const closePops=keep=>POPS.forEach(([b,p])=>{ if(p!==keep&&q(p)){ q(p).hidden=true; q(b).setAttribute("aria-expanded","false"); } });
  POPS.forEach(([b,p,html])=>{ const B=q(b), P=q(p); if(!B||!P) return;
    B.addEventListener("click",ev=>{ ev.stopPropagation(); const open=P.hidden; closePops(p); if(open&&html) P.innerHTML=html(); P.hidden=!open; B.setAttribute("aria-expanded",open?"true":"false"); });
    P.addEventListener("click",ev=>ev.stopPropagation()); });
  root.addEventListener("pointerdown",ev=>{ if(!ev.target.closest(".eng-lwrap")) closePops(null); });
  // the floor plan's image
  q("imgPop").addEventListener("click",ev=>{ const b=ev.target.closest("[data-imgact]"); if(!b) return; closePops(null);
    const act=b.dataset.imgact, fp=state.imports&&state.imports.floorPlan;
    if(act==="import"){ const f=document.getElementById("importImageInput"); if(f) f.click(); }
    else if(act==="recal"&&fp&&typeof openCalibrationModal==="function") openCalibrationModal(fp,true);
    else if(act==="remove"&&fp&&confirm("Remove the image from this floor plan?\n\nWalls, rooms and equipment stay where they are.")){ if(window.Plans) Plans.removeImage(); } });
  // simulation bar
  const simBtns=q("sim") && q("sim").querySelector(".eng-sim-btns");
  if(simBtns) simBtns.addEventListener("click",e=>{ const b=e.target.closest("button[data-sim]"); if(!b)return; const k=b.dataset.sim;
    simBtns.querySelectorAll("button[data-sim]").forEach(x=>x.classList.toggle("on",x===b));
    if(k==="clear"){ clearOverlay(); M.simKind=null; if(typeof clearSimOverlays==="function") clearSimOverlays(); setSimOut(""); return; }
    runSim(k); });
  new ResizeObserver(()=>requestRender()).observe(svg);
}
function setDrawer(on){ M.drawerOpen=!!on; try{ localStorage.setItem("space.engDrawer",on?"1":"0"); }catch(_){} if(root) root.classList.toggle("eng-nodrawer",!on); syncTool(); _drawerHtml=""; renderDrawer(); requestRender(); }
function syncTool(){ if(!root)return; const cur=M.tool==="select"?(M.moveOn?"move":"select"):M.tool;
  root.querySelectorAll(".tool[data-tool]").forEach(t=>{ const on=t.dataset.tool===cur; t.classList.toggle("on",on); t.setAttribute("aria-pressed",on?"true":"false"); });
  const bt=q("buildTgl"); if(bt){ const on=RAIL_BUILD.some(r=>r[0]===M.tool); bt.innerHTML=buildBtnInner(); bt.classList.toggle("on",on); bt.title=on?`Drawing: ${M.tool} · click (or Esc) to go back to Select`:"Draw walls, rooms, doors and windows (W, C, R, O, N)"; }
  renderDrawer();
  const ab=q("addBtn"); if(ab){ ab.classList.toggle("on2",!!M.drawerOpen); ab.setAttribute("aria-pressed",M.drawerOpen?"true":"false"); }
  svg.style.cursor = (M.placingDefId||M.placingAsset)?"copy":(M.tool==="pan"?"grab":(M.tool==="select"?(M.moveOn?"move":"default"):"crosshair")); }
// Select (S) or Drag (D): both are the select tool; Drag lets a press move what it picks. Remembered.
function setMoveOn(on){ M.moveOn=!!on; try{ localStorage.setItem("space.engDrag",on?"1":"0"); }catch(_){} }
function zoomLbl(){ const z=q("zoomReset"); if(z)z.textContent=Math.round(M.zoom*100)+"%"; }
// Zoom/pan so every corner and element is in view (with a margin).
function fitView(){
  if(!svg) return false;
  let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
  const grow=(x,y)=>{ x1=Math.min(x1,x); y1=Math.min(y1,y); x2=Math.max(x2,x); y2=Math.max(y2,y); };
  refreshEls();
  for(const id in M.nodes) grow(M.nodes[id].x, M.nodes[id].y);
  for(const e of M.elements){ const r=Math.hypot(e.w/2,e.h/2); grow(e.x-r,e.y-r); grow(e.x+r,e.y+r); }
  // nothing drawn yet on a floor plan with an image: fit the image
  if(!isFinite(x1)&&window.PlanSync&&typeof state!=="undefined"&&state.imports&&state.imports.floorPlan){ const fr=PlanSync.frame(); if(fr&&fr.mode==="image"){ grow(fr.ox,fr.oy); grow(fr.ox+fr.wFt,fr.oy+fr.hFt); } }
  if(!isFinite(x1)) return false;
  const W=svg.clientWidth, H=svg.clientHeight, pad=48;
  const wpx=Math.max(1,(x2-x1)*PPF), hpx=Math.max(1,(y2-y1)*PPF);
  M.zoom=Math.max(0.2, Math.min(6, Math.min((W-2*pad)/wpx, (H-2*pad)/hpx)));
  M.panX=(W-wpx*M.zoom)/2 - x1*PPF*M.zoom; M.panY=(H-hpx*M.zoom)/2 - y1*PPF*M.zoom;
  zoomLbl(); render(); return true;
}

function onKey(e){
  if(!_mounted) return;
  if(e.target && e.target.matches && e.target.matches("input,select,textarea")) return;
  if(!root || !root.isConnected || root.offsetParent===null) return;   // only when visible
  if(e.type==="keyup"){ if(e.key===" "){space=false;syncTool();} else if((e.key==="Control"||e.key==="Meta")&&!space){syncTool();} return; }
  if(e.key===" "){space=true;svg.style.cursor="grab";}
  else if(e.key==="Control"||e.key==="Meta"){ if(!M.drag) svg.style.cursor="grab"; }
  else if(e.key==="Escape"){ const fl=q("buildGrp"), lp=q("lockPop"); if(fl) fl.hidden=true; if(lp) lp.hidden=true;
    if(M.placingDefId||M.placingAsset){stopPlacing(); renderProps();} else if(M.curve){M.curve=null;} else if(M.draft){finishWall();} else if(RAIL_BUILD.some(r=>r[0]===M.tool)){ M.tool="select"; syncTool(); }
    else if(M.wsIn&&M.sel&&M.sel.kind==="element"&&window.Workstations&&Workstations.get(M.wsIn)){ selectStation(Workstations.get(M.wsIn)); render(); return; }   // up from one item to its station
    M.sel=null;M.selSet=[];M.wsSel=null;M.wsIn=null;render(); }
  else if(e.key==="Delete"||e.key==="Backspace"){ deleteSel(); }
  else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){ e.preventDefault(); e.shiftKey?redo():undo(); }
  else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="y"){ e.preventDefault(); redo(); }
  else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="d"){ e.preventDefault(); duplicateSel(); }
  else if(!e.ctrlKey&&!e.metaKey){ const k=e.key.toLowerCase(), m={v:"select",s:"select",d:"select",w:"wall",c:"curve",r:"room",o:"door",n:"window",h:"pan",p:"pan"}[k];
    if(k==="s"||k==="d") setMoveOn(k==="d");
    if(m && M.layoutLocked && RAIL_BUILD.some(r=>r[0]===m)){ flash("The room layout is locked. <b>Lock</b> (left rail) › Room layout unlocks it, to draw walls, rooms, doors or windows."); return; }
    if(m){ M.tool=m;stopPlacing();if(m!=="wall")M.draft=null;if(m!=="curve")M.curve=null;syncTool();render();} }
}

// ============================ persistence ============================
let _persistGen=0;
function persist(){
  _persistGen++;
  if(typeof state==="undefined") return;
  state.engineModel = { nodes:M.nodes, walls:M.walls, openings:M.openings, rooms:M.rooms,
    gridFt:M.gridFt, unit:M.unit, uid };     // tools/amenities live in the element store
  if(M.layoutLocked) state.engineModel.layoutLocked = true;
  if(!STORE()) state.engineModel.elements = M.elements;
  if(typeof saveAppState==="function") saveAppState();
  if(window.PlanSync) PlanSync.schedule();     // mirror rooms/walls/doors into the main Layout Builder
  scheduleSimRerun();
}
function loadFromState(){
  if(typeof state==="undefined" || !state.engineModel){ M.layoutLocked=false; syncLock(); return false; }
  const m=state.engineModel;
  if(STORE()) PlanSync.migrateLegacyElements();   // pre-consolidation engine-only tools -> store
  M.nodes=m.nodes||{}; M.walls=m.walls||[]; M.openings=m.openings||[]; M.rooms=m.rooms||[];
  if(STORE()) refreshEls(); else M.elements=m.elements||[];
  if(m.gridFt)M.gridFt=m.gridFt; if(m.uid)uid=m.uid;
  // the plan's display unit: its own setting, else the unit the floor-plan image was calibrated in
  M.unit = m.unit || (state.scale && state.scale.unit === "m" ? "m" : "ft"); syncUnitUi();
  M.layoutLocked=!!m.layoutLocked; syncLock();
  return true;
}

function injectCss(){ _injectLayerCss();
  if(document.getElementById("eng-css")) return;
  const css=`
  .eng-root{position:absolute;inset:0;display:grid;grid-template-columns:56px 272px minmax(0,1fr) 300px;grid-template-rows:44px minmax(0,1fr) 28px;
    grid-template-areas:"top top top top" "rail drawer canvas props" "rail status status status";
    --chrome:#12161f;--panel:#1a2030;--panel-2:#222a3b;--line:#2f3a4f;--text:#e7ecf5;--dim:#9aa6bd;--mute:#6c7890;
    --accent:#5aa9ff;--accent-2:#7cc4ff;--paper:#ffffff;--ink:#33404f;--grid-min:#e9edf3;--grid-maj:#d3dbe8;
    --door:#e0913a;--window:#2fa9bd;--sel:#2f7bff;--good:#39b57a;--bad:#e5545c;
    --mono:ui-monospace,Consolas,monospace;--sans:-apple-system,BlinkMacSystemFont,"Inter","Segoe UI",Roboto,Helvetica,Arial,sans-serif;   /* the app's font (theme.css) */
    --el-label:#3a4658;--ws-ink:#c7a6ff;--eng-hover:#2a3550;--warn-ink:#f0c060;--fire-ink:#ff9a6a;--danger-line:#5a2a2f;--danger-bg:#2a1a1d;
    --float-bg:rgba(20,26,38,.95);--on-accent:#08111f;--danger-text:#ff9aa6;--topbar:#12161f;--stage-wrap:#0c0f16;
    background:var(--chrome);color:var(--text);font-family:var(--sans);font-size:13px;user-select:none;z-index:1}
  /* THE PAGE THEME: the editor takes the app's palette (theme.css / light.css), so the two always match */
  :root[data-theme] .eng-root{--panel:inherit;--panel-2:inherit;--line:inherit;--text:inherit;--accent:inherit;--accent-2:inherit;--good:inherit;--bad:inherit;
    --on-accent:inherit;--danger-text:inherit;--topbar:inherit;--stage-wrap:inherit;--chrome:var(--bg);--dim:var(--text-dim);--mute:var(--text-mute)}
  /* dark page: the plan goes dark like the main stage */
  :root[data-theme="dark"] .eng-root{--paper:var(--stage-bg);--grid-min:rgba(255,255,255,.035);--grid-maj:rgba(255,255,255,.085);--el-label:#e6ecf7}
  /* light page: white paper, and the colours drawn for a dark panel made readable on a light one */
  :root[data-theme="light"] .eng-root{--paper:#ffffff;--eng-hover:var(--panel-3);--ws-ink:#5b3fae;--warn-ink:#9a5b00;--fire-ink:#c2410c;--danger-line:#f1c2c7;--danger-bg:#fdf1f2;--float-bg:rgba(255,255,255,.97)}
  :root[data-theme="light"] .eng-root .eng-railpop,:root[data-theme="light"] .eng-root .eng-menu,:root[data-theme="light"] .eng-root .eng-ask{box-shadow:0 10px 28px rgba(20,32,56,.16)}
  .eng-root *,.eng-root *::before,.eng-root *::after{box-sizing:border-box}
  .eng-top{grid-area:top;display:flex;align-items:center;gap:12px;padding:0 96px 0 12px;/* right: room for the host's Close button */background:var(--topbar);border-bottom:1px solid var(--line)}
  .eng-root .fpb-brand{display:flex;align-items:center;gap:9px;font-weight:650}
  .eng-root .fpb-brand .logo svg{display:block}
  .eng-root .fpb-brand small{color:var(--mute);font-weight:500;font-size:11px}
  .eng-root .spacer{flex:1}
  .eng-root .fpb-ctl{display:flex;align-items:center;gap:6px;color:var(--dim);font-size:12px}
  .eng-root .fpb-ctl input{width:52px;background:var(--panel-2);color:var(--text);border:1px solid var(--line);border-radius:5px;padding:4px 6px;font:12px var(--mono)}
  .eng-root .fpb-btn{background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:6px 10px;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
  .eng-root .fpb-btn:hover{background:var(--eng-hover)}.eng-root .fpb-btn:disabled{opacity:.4;cursor:default}.eng-root .fpb-btn.icon{padding:6px 8px}
  .eng-root .fpb-btn.danger{color:var(--danger-text);border-color:var(--danger-line);background:var(--danger-bg)}
  .eng-root .fpb-seg{display:flex;background:var(--panel-2);border:1px solid var(--line);border-radius:6px;overflow:hidden}
  .eng-root .fpb-seg button{background:transparent;border:0;color:var(--dim);padding:6px 9px;cursor:pointer;font-size:12px}
  .eng-root .fpb-seg button.on{background:var(--accent);color:var(--on-accent);font-weight:600}
  .eng-root .fpb-chk{display:flex;align-items:center;gap:6px;color:var(--dim);font-size:12px;cursor:pointer}
  .eng-rail{grid-area:rail;background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0}
  .eng-root .tool{width:42px;height:42px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--dim);cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:8.5px}
  .eng-root .tool svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.7}
  .eng-root .tool:hover{color:var(--text);background:var(--panel-2)}
  .eng-root .tool.on{color:var(--on-accent);background:var(--accent);border-color:var(--accent)}.eng-root .tool.on svg{stroke:var(--on-accent)}
  .eng-root .eng-railsep{width:30px;border-top:1px solid var(--line);margin:2px 0}
  .eng-rail{overflow-y:auto}
  .eng-root .eng-wrow{gap:4px;align-items:center}.eng-root .eng-wrow input{min-width:0;flex:1}
  .eng-root .eng-lockico{flex:none;width:30px;height:30px;border-radius:7px;border:1px solid var(--line);background:var(--panel-2);cursor:pointer;font-size:13px;line-height:1;padding:0;opacity:.65}
  .eng-root .eng-lockico.on{opacity:1;border-color:#e8a83b;background:rgba(232,168,59,.18)}
  .eng-root .eng-fixbtn{margin-top:8px;width:100%}.eng-root .eng-fixbtn.on{border-color:#e8a83b;background:rgba(232,168,59,.18)}
  .eng-root .eng-docs{display:flex;flex-wrap:wrap;gap:6px 10px}.eng-root .eng-docs a{color:var(--accent-2,#7fb3ff);font-size:12px;text-decoration:none}.eng-root .eng-docs a:hover{text-decoration:underline}
  .eng-root .eng-asset-doc{align-self:center;font-size:11px;color:var(--accent-2,#7fb3ff);text-decoration:none;padding:0 6px;white-space:nowrap}.eng-root .eng-asset-doc:hover{text-decoration:underline}
  .eng-root .eng-src{display:flex;align-items:center;gap:6px;margin-bottom:6px}
  .eng-root .eng-srcbadge{font-size:10.5px;font-weight:700;letter-spacing:.3px;padding:2px 7px;border-radius:10px;border:1px solid var(--line);color:var(--dim)}
  .eng-root .eng-srcbadge.custom{color:#e8a83b;border-color:#e8a83b}
  .eng-root .eng-srcbadge.mine{color:#8a5cf6;border-color:#8a5cf6}
  .eng-root .eng-srcbadge.standard{color:#3aa776;border-color:#3aa776}
  .eng-root .eng-occ{display:flex;align-items:baseline;gap:6px;margin-bottom:6px;color:var(--text)}.eng-root .eng-occ b{font-size:18px}
  .eng-root #eng-rUse{width:100%}
  .eng-root .eng-lockbtn.locked{color:#08111f;background:#e8a83b;border-color:#e8a83b}.eng-root .eng-lockbtn.locked svg{stroke:#08111f}
  .eng-root .eng-lockbtn:not(.locked) .shackle{transform:translate(4px,-1px) rotate(18deg);transform-origin:16px 11px}
  .eng-root .tool:disabled{opacity:.35;cursor:not-allowed}
  .eng-root .eng-layer-lock{border-bottom:1px solid var(--line);margin-bottom:4px;padding-bottom:8px}
  .eng-canvas{grid-area:canvas;position:relative;overflow:hidden;background:var(--stage-wrap)}
  #eng-paper{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:crosshair;touch-action:none}
  .eng-root .fpb-hint{position:absolute;left:50%;top:14px;transform:translateX(-50%);background:var(--float-bg);border:1px solid var(--line);color:var(--dim);padding:6px 12px;border-radius:20px;font-size:12px;pointer-events:none;max-width:80%;text-align:center}
  .eng-root .fpb-hint b{color:var(--accent-2)}
  .eng-root .eng-ask{position:absolute;left:50%;top:56px;transform:translateX(-50%);z-index:6;width:min(440px,90%);background:var(--panel);border:1px solid var(--accent);border-radius:12px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,.35);font-size:12.5px;color:var(--text);display:flex;flex-direction:column;gap:8px}
  .eng-root .eng-ask[hidden]{display:none}
  .eng-root .eng-ask-btns{display:flex;flex-wrap:wrap;gap:6px}
  .eng-root .eng-ask-note{font-size:11px;color:var(--mute)}
  .eng-root .fpb-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
  .eng-root .eng-eqbox{margin:10px 0 6px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel-2,rgba(127,127,127,.06))}
  .eng-root .eng-warn{color:var(--warn-ink)}
  .eng-root .eng-eq-seg{display:flex;gap:2px;padding:2px;border:1px solid var(--line);border-radius:7px;margin:2px 0 6px}
  .eng-root .eng-eq-seg button{flex:1;border:0;border-radius:5px;padding:4px 6px;background:transparent;color:var(--dim);font:inherit;font-size:11.5px;cursor:pointer}
  .eng-root .eng-eq-seg button.on{background:var(--accent);color:var(--on-accent);font-weight:600}
  .eng-root .eng-eq-h{display:flex;align-items:center;gap:6px;margin:10px 0 3px;font-size:12px}
  .eng-root .eng-eq-h i{width:9px;height:9px;border-radius:2px;flex:none}
  .eng-root .eng-eq-h span{margin-left:auto;font-size:10.5px;color:var(--mute)}
  .eng-root .eng-eq-row{display:flex;align-items:center;gap:7px;width:100%;text-align:left;border:1px solid transparent;border-radius:6px;padding:5px 8px;background:transparent;color:var(--text);font:inherit;font-size:12px;cursor:pointer}
  .eng-root .eng-eq-row:hover{background:rgba(127,127,127,.12)}
  .eng-root .eng-eq-row.on{border-color:var(--accent);background:rgba(90,169,255,.14)}
  .eng-root .eng-eq-row.placed{color:var(--dim)}
  .eng-root .eng-eq-row b{margin-left:auto;font-size:11px;color:var(--dim)}
  .eng-root .eng-eq-l{display:flex;flex-direction:column;min-width:0}
  .eng-root .eng-eq-l small{font-size:10.5px;color:var(--mute)}
  .eng-root .eng-eq-g{width:14px;height:10px;border-radius:2px;flex:none;background:#9aa6bd;border:1px solid rgba(0,0,0,.25)}
  .eng-root .eng-eq-g.k-surf{background:#d8c3a0}.eng-root .eng-eq-g.k-chair{border-radius:50%;width:10px}.eng-root .eng-eq-g.k-safety{background:#e9a3aa}
  .eng-root .fpb-props{grid-area:props;background:var(--panel);border-left:1px solid var(--line);overflow:auto;padding:12px}
  .eng-root .fpb-props h3{margin:0 0 4px;font-size:11px;letter-spacing:.7px;text-transform:uppercase;color:var(--mute);font-weight:600}
  .eng-root .fpb-props .sub{color:var(--dim);font-size:12px;margin-bottom:12px}
  /* Edit plan side panel (docs/ARCHITECTURE.md › Edit plan side panel) */
  .eng-root .eng-hd{margin-bottom:10px}.eng-root .eng-hd .sub{margin-bottom:6px}
  .eng-root .fpb-props h3.eng-title{margin:0 0 2px;font-size:15px;line-height:1.25;word-break:break-word;text-transform:none;letter-spacing:0;color:var(--text);font-weight:650}
  .eng-root .eng-chips{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
.eng-pop-act{background:none;border:0;color:var(--accent);font:inherit;cursor:pointer;text-align:left;padding:6px 0}
.eng-libbar{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:0 0 10px;background:var(--panel-2);font-size:12.5px}
.eng-libbar.warn{border-color:var(--warn-ink)}.eng-libbar.edit{border-color:var(--accent)}
.eng-libbar.ok{padding:4px 10px;color:var(--dim);background:transparent}
.eng-libbar-t small{display:block;color:var(--dim);margin-top:2px}
.eng-libbar .btn-row{margin-top:6px;align-items:center}
  .eng-root .eng-chip{font-size:11px;line-height:1.3;padding:2px 7px;border-radius:10px;border:1px solid var(--line);background:var(--panel-2);color:var(--dim)}
  .eng-root .eng-chip.tag{font-family:var(--mono);color:var(--text)}
  .eng-root .eng-chip.ok{color:var(--good);border-color:rgba(127,214,160,.4)}
  .eng-root .eng-chip.warn{color:var(--warn-ink);border-color:rgba(240,192,96,.45)}
  .eng-root .eng-chip.ws{color:var(--ws-ink);border-color:rgba(199,166,255,.45)}
  .eng-root .eng-ws-hd{border-left:3px solid #a98bff;padding-left:10px}
  .eng-root .eng-ws-kicker{font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ws-ink);margin-bottom:2px}
  .eng-root .eng-crumb{display:inline-flex;align-items:center;gap:5px;max-width:100%;margin:0 0 6px;padding:2px 9px;border-radius:10px;border:1px solid rgba(199,166,255,.45);background:rgba(169,139,255,.10);color:var(--ws-ink);font:600 11px var(--sans);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .eng-root .eng-crumb:hover{background:rgba(169,139,255,.2)}.eng-root .eng-crumb i{font-style:normal;font-weight:500;color:var(--dim)}
  .eng-root .eng-ws-note{font-size:11.5px;color:var(--dim);line-height:1.4}.eng-root .eng-ws-note b{color:var(--text)}
  .eng-root .eng-ws-items{margin:0 0 10px}
  .eng-root .eng-wi-row{display:flex;align-items:center;gap:7px;width:100%;text-align:left;background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:5px 8px;margin:3px 0;font:12px var(--sans);cursor:pointer}
  .eng-root .eng-wi-row:hover{background:var(--eng-hover);border-color:var(--accent)}
  .eng-root .eng-wi-row small{color:var(--dim);font-family:var(--mono);font-size:10.5px}.eng-root .eng-wi-row small.eng-wi-role{font-family:var(--sans);color:var(--ws-ink)}
  .eng-root .eng-wi-ico{width:16px;text-align:center;flex:none;color:var(--dim)}.eng-root .eng-wi-go{margin-left:auto;color:var(--dim)}
  .eng-root .eng-ws-in{border-color:rgba(169,139,255,.45)}.eng-root .eng-ws-in-h{font-size:12px;margin-bottom:3px}.eng-root .eng-ws-in .btn-row{margin-top:6px}
  .eng-root .eng-chip.fire{color:var(--fire-ink);border-color:rgba(255,154,106,.45)}
  .eng-root .eng-kinds.eng-fire{grid-template-columns:repeat(5,1fr)}.eng-root .eng-kinds.eng-fire button{font-weight:700}
  .eng-root .eng-tools{display:flex;gap:4px}.eng-root .eng-tools .fpb-btn{flex:1;padding:4px 2px;font-size:11.5px;white-space:nowrap;min-width:0}
  .eng-root .eng-cgrid .pf{display:grid;grid-template-columns:58px minmax(0,1fr);align-items:center;gap:4px 8px;margin-bottom:8px}
  .eng-root .eng-cgrid .pf>label{font-size:10.5px;line-height:1.2}.eng-root .eng-cgrid .pf .row{min-width:0;gap:6px}
  .eng-root .eng-math{margin-bottom:12px}
  .eng-root .eng-cgrid .pf>.eng-kind-desc{grid-column:1/-1;margin:0}
  .eng-root .eng-cgrid .pf input{padding:5px 7px}
  .eng-root .eng-scope+.eng-kind-desc{margin-bottom:10px}
  .eng-root .eng-live{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:0 0 10px;background:var(--panel-2)}
  .eng-root .eng-live .eng-switch{font-weight:600;margin:0 0 2px}
  .eng-root details.eng-sec{border-top:1px solid var(--line);padding:2px 0}
  .eng-root .eng-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin:10px 0 10px;position:sticky;top:0;z-index:2;background:var(--panel)}
  .eng-root .eng-tabs button{flex:1;background:none;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:8px 4px 7px;color:var(--dim);font:500 12.5px var(--sans);cursor:pointer;white-space:nowrap}
  .eng-root .eng-tabs button small{color:var(--mute);font-size:10.5px;margin-left:2px}
  .eng-root .eng-tabs button:hover{color:var(--text)}
  .eng-root .eng-tabs button.on{color:var(--text);border-bottom-color:var(--accent);font-weight:650}
  .eng-root .eng-tsec+.eng-tsec{border-top:1px solid var(--line);margin-top:10px;padding-top:4px}
  .eng-root .eng-tsh{display:flex;align-items:baseline;gap:8px;margin:6px 0 8px}
  .eng-root .eng-tsh .eng-sum{margin-left:auto;text-transform:none;letter-spacing:0;font-weight:500}
  .eng-root .eng-tnote{margin:0 0 8px}
  .eng-root details.eng-sec>summary{list-style:none;cursor:pointer;display:flex;align-items:baseline;gap:8px;padding:8px 0;user-select:none}
  .eng-root details.eng-sec>summary::-webkit-details-marker{display:none}
  .eng-root details.eng-sec>summary::before{content:"▸";color:var(--dim);font-size:10px;width:8px;transition:transform .12s}
  .eng-root details.eng-sec[open]>summary::before{transform:rotate(90deg)}
  .eng-root .eng-sh{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding-left:7px;border-left:3px solid var(--line);white-space:nowrap}
  .eng-root .eng-sh.i{border-color:#5cc08a}.eng-root .eng-sh.t{border-color:var(--accent)}.eng-root .eng-sh.w{border-color:#a98bff}.eng-root .eng-sh.l{border-color:#d9a441}.eng-root .eng-sh.g{border-color:var(--dim)}
  .eng-root .eng-sum{color:var(--dim);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1;text-align:right}
  .eng-root details.eng-sec[open]>summary .eng-sum{visibility:hidden}
  .eng-root .eng-sec-in{padding:0 0 8px 2px}
  .eng-root .eng-scope{margin:0 0 4px}
  .eng-root details.eng-more>summary{cursor:pointer;color:var(--dim);font-size:12px;padding:4px 0}
  .eng-root details.eng-more.eng-inline{display:inline}.eng-root details.eng-more.eng-inline>summary{display:inline;color:var(--accent-2,#7fb3ff)}
  .eng-root .eng-zrow{align-items:center;justify-content:space-between}.eng-root .eng-zrow .eng-kind-desc{margin:0}
  .eng-root .eng-vgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(70px,1fr));gap:4px;margin:0 0 8px}
  .eng-root .eng-v{border:1px solid var(--line);border-radius:6px;padding:5px 6px;background:var(--panel-2);display:flex;flex-direction:column;gap:1px}
  .eng-root .eng-v b{font-size:14px}.eng-root .eng-v span{font-size:10.5px;color:var(--dim);white-space:nowrap}
  .eng-root .eng-v.hi{border-color:rgba(240,150,96,.55)}.eng-root .eng-v.hi b{color:var(--fire-ink)}
  .eng-root .eng-ppe{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}.eng-root .eng-ppe span{font-size:11px;padding:1px 6px;border-radius:4px;background:var(--panel-2);border:1px solid var(--line)}
  .eng-root .eng-foot{position:sticky;bottom:-12px;margin:10px -12px -12px;padding:10px 12px;background:var(--panel);border-top:1px solid var(--line);z-index:1}
  .eng-root .eng-foot .btn-row{margin:0}
  .eng-root .eng-tabs.eng-tabs3 button{padding:6px 2px}
  .eng-root .eng-palhint{margin:8px 0 6px}
  .eng-root .pf{display:flex;flex-direction:column;gap:5px;margin-bottom:12px}
  .eng-root .pf label{font-size:11px;text-transform:uppercase;color:var(--mute);font-weight:600}
  .eng-root .pf input,.eng-root .pf select{background:var(--panel-2);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:7px 8px;font:13px var(--mono)}
  .eng-root .pf .row{display:flex;gap:8px}.eng-root .pf .row>*{flex:1;min-width:0}
  .eng-root .eng-kinds.eng-kinds3{grid-template-columns:1fr 1fr 1fr}
  .eng-root .eng-place, .eng-root .pf label.eng-place{display:flex;gap:6px;align-items:center;margin:4px 0;font-size:12.5px;text-transform:none;letter-spacing:0;color:var(--text);font-weight:400}
  .eng-root .eng-quick{display:flex;gap:4px;margin-top:6px}.eng-root .eng-quick .fpb-btn{flex:1;padding:5px 4px;font-size:12px}
  .eng-root .pf select{width:100%;background:var(--panel-2);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:6px 6px;font:12px var(--sans)}
  .eng-root .eng-kinds{display:grid;grid-template-columns:1fr 1fr;gap:4px}
  .eng-root .eng-kinds button{background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:6px 4px;font-size:12px;cursor:pointer;line-height:1.2}
  .eng-root .eng-kinds button:hover{border-color:var(--accent)}
  .eng-root .eng-kinds button.on{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
  .eng-root .eng-kind-desc{font-size:11.5px;color:var(--dim);margin-top:5px;line-height:1.4}
  .eng-root .eng-hint{font-weight:400;color:var(--dim);font-size:11px;text-transform:none;letter-spacing:0}
  .eng-root .eng-asset-row{display:flex;gap:4px;align-items:stretch}.eng-root .eng-asset-row .eng-asset{flex:1;min-width:0}
  .eng-root .eng-asset-edit{flex:none;margin:3px 0;background:var(--panel-2);border:1px solid var(--line);color:var(--dim);border-radius:6px;padding:0 9px;font-size:11.5px;cursor:pointer}
  .eng-root .eng-asset-edit:hover{color:var(--text);border-color:var(--accent)}
  .eng-root .eng-tag.fp{color:var(--good);border-color:var(--good)}
  .eng-root .eng-tag.ws{color:#7a5cc7;border-color:#7a5cc7}
  .eng-root .eng-std{margin:8px 0;font-size:12.5px}.eng-root .eng-std summary{cursor:pointer;color:var(--accent);padding:4px 0}
  .eng-root .eng-tag{font-style:normal;font-weight:500;font-size:10px;color:var(--dim);border:1px solid var(--line);border-radius:4px;padding:0 4px;margin-left:4px;vertical-align:1px}
  .eng-root .eng-srcs{font-size:11.5px;padding:4px 0 2px;color:var(--dim)}.eng-root .eng-srcs a{color:var(--accent)}
  .eng-root .pf-read{display:flex;justify-content:space-between;font-size:12.5px;padding:5px 0;border-bottom:1px dashed var(--line)}
  .eng-root .pf-read span{color:var(--dim)}.eng-root .pf-read b{font-family:var(--mono);color:var(--text)}
  .eng-root .btn-row{display:flex;gap:8px;margin-top:6px}.eng-root .btn-row .fpb-btn{flex:1;justify-content:center}
  .eng-pal{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
  .eng-tabs{display:flex;gap:4px;margin:2px 0 10px}
  .eng-tabs button{flex:1;background:transparent;border:1px solid var(--line);color:var(--dim);border-radius:6px;padding:6px;font-size:12px;cursor:pointer}
  .eng-tabs button.on{background:var(--panel-2);color:var(--text);border-color:var(--line);font-weight:600}
  .eng-lib-tools input{width:100%;background:var(--panel-2);border:1px solid var(--line);border-radius:6px;color:var(--text);padding:6px 8px;font:12px var(--sans);margin-bottom:6px}
  .eng-lib-name{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;font-weight:600;color:var(--text);margin:8px 0 0}
  .eng-lib-rm{background:none;border:0;color:var(--bad);font-size:11px;cursor:pointer;padding:0}
  .eng-asset{display:block;width:100%;text-align:left;background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:6px 8px;margin:3px 0;cursor:pointer}
  .eng-asset b{display:block;font-size:12px;font-weight:600}
  .eng-asset span{display:block;font-size:11px;color:var(--dim);margin-top:1px}
  .eng-asset:hover{background:var(--eng-hover)}.eng-asset.on{background:rgba(79,157,255,.18);border-color:var(--accent)}
  .eng-lib-foot{display:flex;flex-direction:column;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
  .eng-lib-foot a{color:var(--accent-2);font-size:11.5px}
  .eng-locked{display:flex;justify-content:space-between;align-items:center;gap:8px;background:rgba(224,145,58,.12);border:1px solid rgba(224,145,58,.4);border-radius:6px;padding:6px 8px;margin:0 0 10px;font-size:11.5px;color:var(--text)}
  .eng-pal-h{width:100%;font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:var(--mute);margin:6px 0 2px;font-weight:600}
  .eng-chip{display:inline-flex;align-items:center;gap:6px;background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:14px;padding:4px 9px;font-size:11.5px;cursor:pointer}
  .eng-chip:hover{background:var(--eng-hover)}.eng-chip.on{background:var(--accent);color:var(--on-accent);border-color:var(--accent);font-weight:600}
  .eng-sw{width:9px;height:9px;border-radius:2px;display:inline-block}
  .eng-mem{margin:4px 0 12px}
  .eng-mem-h{font-size:10.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--mute);font-weight:600;margin-bottom:4px}
  .eng-mem-row{display:block;width:100%;text-align:left;background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:5px;padding:4px 8px;margin:3px 0;font:12px var(--mono);cursor:pointer}
  .eng-mem-row:hover{background:var(--eng-hover);border-color:var(--accent)}
  .eng-mem-none{color:var(--mute);font-size:11.5px}
  .eng-root .fpb-status{grid-area:status;display:flex;align-items:center;gap:16px;padding:0 12px;background:var(--panel);border-top:1px solid var(--line);color:var(--dim);font:11.5px var(--mono)}
  .eng-root .fpb-status b{color:var(--text)}.eng-root .fpb-status .k{color:var(--mute)}
  #eng-overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1}
  /* heatmap pill (bottom of the canvas); its explanation only while one is on */
  .eng-sim{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:3;display:flex;flex-direction:column-reverse;align-items:center;gap:6px;color:var(--dim);font-size:11.5px;max-width:calc(100% - 24px)}
  .eng-sim-btns{display:flex;align-items:center;gap:2px;background:var(--float-bg);border:1px solid var(--line);border-radius:20px;padding:3px;box-shadow:0 6px 18px rgba(0,0,0,.3)}
  .eng-sim-lbl{font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--mute);padding:0 8px 0 10px}
  .eng-sim-btns button{background:transparent;border:0;color:var(--dim);border-radius:16px;padding:5px 11px;font-size:11.5px;cursor:pointer}
  .eng-sim-btns button:hover{color:var(--text);background:var(--panel-2)}
  .eng-sim-btns button.on{background:var(--accent);color:var(--on-accent);font-weight:600}
  .eng-sim-out{background:var(--float-bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:300px;max-width:100%;line-height:1.55}
  .eng-sim-out[hidden]{display:none}.eng-sim-out b{color:var(--text)}
  .eng-sim-out .r{display:flex;justify-content:space-between;gap:8px}
  .eng-sim-out .good{color:var(--good)}.eng-sim-out .warn{color:var(--door)}.eng-sim-out .bad{color:var(--bad)}
  /* left Add drawer */
  .eng-drawer{grid-area:drawer;background:var(--panel);border-right:1px solid var(--line);overflow:auto;display:flex;flex-direction:column;min-width:0}
  .eng-root.eng-nodrawer{grid-template-columns:56px 0 minmax(0,1fr) 300px}.eng-root.eng-nodrawer .eng-drawer{display:none}
  .eng-dr-hd{position:sticky;top:0;z-index:2;background:var(--panel);padding:10px 12px 0;border-bottom:1px solid var(--line)}
  .eng-dr-hd .eng-tabs{margin:0 0 8px}.eng-dr-hd .eng-kind-desc{margin:0 0 8px}
  .eng-dr-title{display:flex;justify-content:space-between;align-items:center;font-weight:650;font-size:13px;color:var(--text);margin-bottom:2px}
  .eng-dr-body{padding:10px 12px 12px;flex:1}
  .eng-dr-foot{display:flex;gap:6px;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}.eng-dr-foot .fpb-btn{flex:1;justify-content:center;padding:6px 4px;font-size:11.5px}
  .eng-badge{display:inline-block;min-width:16px;padding:0 5px;margin-left:4px;border-radius:8px;background:var(--accent);color:var(--on-accent);font-size:10.5px;font-weight:700;line-height:16px}
  .eng-root .eng-eq-h{width:100%;border:0;background:transparent;color:var(--text);font:inherit;font-size:12px;cursor:pointer;text-align:left;padding:4px 2px;border-radius:5px}
  .eng-root .eng-eq-h:hover{background:rgba(127,127,127,.1)}
  .eng-root .eng-eq-h.eng-eq-done{cursor:default;color:var(--dim)}.eng-root .eng-eq-h.eng-eq-done:hover{background:none}.eng-root .eng-eq-h.eng-eq-done::before{visibility:hidden}.eng-root .eng-eq-done span{color:var(--good)}
  .eng-root .eng-eq-h::before{content:"▸";color:var(--dim);font-size:9px;width:8px;transition:transform .12s}.eng-root .eng-eq-h.open::before{transform:rotate(90deg)}
  .eng-root .eng-eq-row.sel{background:rgba(90,169,255,.1)}
  .eng-root .eng-eq-ws{color:var(--ws-ink)}.eng-root .eng-eq-ws .eng-eq-l small{color:var(--ws-ink)}
  .eng-root .eng-eq-g.k-ws{background:none;border:0;color:#a98bff;font-style:normal;font-size:12px;line-height:10px;width:14px;text-align:center}
  .eng-placing{border:1px solid var(--accent);background:rgba(90,169,255,.12);border-radius:7px;padding:6px 8px;margin:0 0 8px;font-size:11.5px;color:var(--text)}
  .eng-famchips{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 6px}
  .eng-famchips button{border:1px solid var(--line);background:transparent;color:var(--dim);border-radius:12px;padding:2px 9px;font-size:11px;cursor:pointer}
  .eng-famchips button.on{background:var(--panel-2);color:var(--text);border-color:var(--accent)}
  .eng-drawer .eng-asset{padding:4px 8px;margin:2px 0}.eng-drawer .eng-asset b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.eng-drawer .eng-asset span{font-size:10.5px}
  .eng-asset-i{flex:none;width:24px;margin:2px 0;border:0;background:transparent;color:var(--mute);cursor:pointer;font-size:13px;border-radius:5px;opacity:0;transition:opacity .1s}
  .eng-asset-row:hover .eng-asset-i,.eng-asset-i:focus{opacity:1}.eng-asset-i:hover{color:var(--accent);background:var(--panel-2)}
  .eng-ws-ico{font-style:normal;color:#a98bff;margin-right:5px}
  .eng-root .eng-kinds button small{display:block;font-size:10px;color:var(--mute);font-weight:500;margin-top:1px}.eng-root .eng-kinds button.on small{color:var(--on-accent);opacity:.75}
  /* rail flyouts (Build, Lock) */
  .eng-rwrap{position:relative}
  .eng-railpop{position:fixed;z-index:40;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);padding:8px}
  .eng-railpop[hidden]{display:none}
  .eng-buildfly{display:flex;gap:4px;align-items:flex-end}.eng-buildfly .eng-fly-h{display:none}
  .eng-lockpop{width:270px}
  .eng-fly-h{font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:0 0 6px}
  .eng-sw2{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 4px;border-bottom:1px dashed var(--line);cursor:pointer;color:var(--text);font-size:12px}
  .eng-sw2 span{display:flex;flex-direction:column}.eng-sw2 small{color:var(--mute);font-size:10.5px}
  .eng-root .eng-addbtn.on2{color:var(--text);background:var(--panel-2);border-color:var(--line)}
  .eng-root .eng-buildbtn{position:relative}.eng-root .eng-buildbtn::after{content:"";position:absolute;right:3px;bottom:3px;border:3px solid transparent;border-right-color:currentColor;border-bottom-color:currentColor;opacity:.6}
  .eng-root .tool .lbl{font-size:8.5px}
  /* ⓘ tips */
  .eng-tip{position:relative;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:50%;font-size:11px;font-style:normal;color:var(--mute);cursor:help;vertical-align:-2px;text-transform:none;letter-spacing:0;font-weight:500}
  .eng-tip:hover,.eng-tip:focus{color:var(--accent);outline:none}
  .eng-tip-b{display:none;position:absolute;z-index:50;right:-6px;top:calc(100% + 4px);width:230px;background:var(--float-bg);border:1px solid var(--line);border-radius:7px;padding:7px 9px;font-size:11.5px;line-height:1.45;color:var(--text);text-align:left;box-shadow:0 8px 22px rgba(0,0,0,.45);white-space:normal}
  .eng-tip:hover .eng-tip-b,.eng-tip:focus .eng-tip-b{display:block}
  /* pills, menus, arrange, checks */
  .eng-pills{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 4px}
  .eng-root .pf label.eng-pill,.eng-root .eng-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:14px;padding:3px 10px 3px 7px;font-size:12px;color:var(--dim);cursor:pointer;text-transform:none;letter-spacing:0;font-weight:500;background:var(--panel-2)}
  .eng-root .eng-pill input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}.eng-root .eng-pill{position:relative}
  .eng-root .eng-pill:focus-within{outline:2px solid var(--accent);outline-offset:1px}
  .eng-root .eng-pill:has(input:checked){color:var(--text);border-color:#f0a060;background:rgba(240,160,96,.14)}
  .eng-root .eng-chip.lock{color:#e8a83b;border-color:rgba(232,168,59,.5)}
  .eng-more-w{position:relative;flex:none}.eng-root .eng-tools .eng-dots{flex:none;width:34px;font-size:14px;letter-spacing:1px}
  .eng-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:20;min-width:200px;background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:0 10px 26px rgba(0,0,0,.45);padding:4px;display:flex;flex-direction:column}
  .eng-menu[hidden]{display:none}
  .eng-menu button{background:transparent;border:0;color:var(--text);text-align:left;padding:7px 9px;border-radius:5px;font-size:12px;cursor:pointer}
  .eng-menu button:hover{background:var(--panel-2)}.eng-menu button.danger{color:var(--danger-text)}
  .eng-arrrow{display:flex;gap:4px;margin:0 0 6px}.eng-arr{flex:1;min-width:0;background:var(--panel-2);border:1px solid var(--line);color:var(--text);border-radius:6px;padding:5px 4px;font-size:13px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .eng-arrrow:last-of-type .eng-arr{font-size:11.5px}.eng-arr:hover{border-color:var(--accent)}
  .eng-root .eng-flip{width:34px;font-size:14px;opacity:1}.eng-root .pf .row>.eng-lockico{flex:none}
  .eng-plink{font-size:inherit!important}
  .eng-chk-sum{font-size:12px;color:var(--dim);margin:0 0 6px;display:flex;gap:4px;align-items:center}
  .st-fail{color:var(--danger-text)}.st-warn{color:var(--warn-ink)}.st-pass{color:var(--good)}.st-info{color:var(--accent-2)}.st-na{color:var(--mute)}
  details.eng-chk{border-bottom:1px dashed var(--line);padding:2px 0}
  details.eng-chk>summary{list-style:none;display:flex;align-items:center;gap:7px;cursor:pointer;padding:5px 0;font-size:12px;color:var(--text)}
  details.eng-chk>summary::-webkit-details-marker{display:none}
  details.eng-chk>summary i{width:8px;height:8px;border-radius:50%;flex:none}details.eng-chk>summary span{flex:1;min-width:0}
  details.eng-chk>summary b{font-size:10px;text-transform:uppercase;letter-spacing:.04em;font-weight:700}
  .eng-chk-f{font-size:11px;line-height:1.45;color:var(--dim);padding:0 0 6px 15px}.eng-chk-f>div{padding:2px 0}
  .eng-root .eng-chk-row{font:11px var(--sans);white-space:normal;line-height:1.4;padding:4px 7px}
  .eng-rule-thr{display:flex;align-items:center;gap:5px;margin:0 0 6px 15px;color:var(--mute);font-size:11px}
  .eng-rule-thr input{width:58px;background:var(--panel-2);color:var(--text);border:1px solid var(--line);border-radius:5px;padding:3px 5px;font:11px var(--mono)}
  .eng-root .eng-room-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-family:var(--sans)}.eng-root .eng-room-row small{color:var(--dim);font-size:10.5px}
  .eng-root .eng-chairs{margin:8px 0 0}.eng-root .eng-chairs .eng-mem-row{font-family:var(--sans)}.eng-root .eng-chairs small{color:var(--dim)}
  .link-btn{background:none;border:0;padding:0;color:var(--accent-2,#7fb3ff);cursor:pointer;font:inherit;font-size:11.5px}.link-btn:hover{text-decoration:underline}`;
  const st=document.createElement("style"); st.id="eng-css"; st.textContent=css; document.head.appendChild(st);
}

// ============================ public API ============================
function _injectLayerCss(){
  if(document.getElementById("eng-layer-css")) return;
  const st=document.createElement("style"); st.id="eng-layer-css";
  st.textContent=`.eng-lwrap{position:relative}
.eng-root .eng-top{flex-wrap:nowrap;white-space:nowrap;min-width:0;gap:8px}
.eng-root .eng-top>*{flex-shrink:0}
.eng-root .eng-top .spacer{flex:1 1 0;min-width:0}
.eng-pop-r{left:auto!important;right:0}
.eng-drawpop{width:270px}
.eng-pop-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px;font-size:12px;color:var(--text)}
label.eng-pop-row{justify-content:flex-start}
.eng-pop-row small{color:var(--mute);margin-left:auto;font-size:11px}
.eng-pop-h{font-weight:650;font-size:12.5px;padding:4px 6px;white-space:normal;color:var(--text)}
.eng-pop-sub{color:var(--mute);font-size:11.5px;line-height:1.4;padding:2px 6px 8px;white-space:normal}
#eng-imgPop button{display:block;width:100%;text-align:left;background:transparent;border:0;color:var(--text);padding:7px 8px;border-radius:6px;font-size:12px;cursor:pointer}
#eng-imgPop button:hover{background:var(--panel-2)}
#eng-imgPop button.danger{color:#ff8a92}
.eng-imgdot{width:7px;height:7px;border-radius:50%;background:var(--mute);display:inline-block}
.eng-imgdot.on{background:#3fca8a}
@media (max-width:1400px){.eng-root .eng-tlbl{display:none}}
.eng-lcount{display:inline-block;min-width:14px;padding:0 4px;border-radius:8px;background:var(--sel,#2f7bff);color:#fff;font-size:10px;line-height:14px;text-align:center}
.eng-lcount:empty{display:none}
.eng-lpop{position:absolute;top:calc(100% + 6px);left:0;z-index:30;width:340px;max-width:calc(100vw - 24px);white-space:normal;box-sizing:border-box;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);padding:8px;color:var(--text)}
.eng-lpop[hidden]{display:none}
.eng-layer{display:flex;gap:8px;align-items:flex-start;padding:6px;border-radius:7px;cursor:pointer;font-size:12px}
.eng-layer>span:last-child{min-width:0;overflow-wrap:anywhere}
.eng-layer:hover{background:var(--panel-2)}
.eng-layer input{margin-top:2px;accent-color:var(--sel,#2f7bff)}
.eng-layer b{display:block;font-weight:600}
.eng-layer small{display:block;color:var(--dim);font-size:11px;line-height:1.35}
.eng-lsw{flex:none;width:12px;height:12px;border-radius:3px;margin-top:2px;opacity:.85}
.eng-layer-note{border-top:1px solid var(--line);margin-top:4px;padding:6px 6px 2px;font-size:11px;color:var(--dim);line-height:1.4}
.eng-layer-note b{color:var(--text);font-weight:600}`;
  document.head.appendChild(st);
}
// The Image popover: this floor plan's background image.
function imagePopHtml(){
  const fp=state.imports&&state.imports.floorPlan, sc=state.scale&&state.scale.pxPerUnit;
  const nm=window.Plans?Plans.nameOf(Plans.activeId()):"this floor plan";
  if(!fp) return `<div class="eng-pop-h">No image for ${esc(nm)}</div>`+
    `<div class="eng-pop-sub">Import a floor-plan image (PNG, JPG, SVG) to trace over. You then set its scale by clicking two points a known distance apart.</div>`+
    `<button type="button" data-imgact="import">Import an image…</button>`;
  return `<div class="eng-pop-h">${esc(fp.filename||"Floor-plan image")}</div>`+
    `<div class="eng-pop-sub">${esc(nm)} · ${fp.width} × ${fp.height} px · ${sc?`${(+state.scale.pxPerUnit).toFixed(1)} px per ${esc(state.scale.unit)}`:"no scale set"}</div>`+
    `<button type="button" data-imgact="import">Replace the image…</button>`+
    `<button type="button" data-imgact="recal">${sc?"Recalibrate the scale…":"Set the scale…"}</button>`+
    `<button type="button" data-imgact="remove" class="danger">Remove the image</button>`;
}
// The floor-plan picker in the top bar (see js/plans.js).
function syncPlans(){
  const dot=q("imgDot"); if(dot) dot.classList.toggle("on",!!(typeof state!=="undefined"&&state.imports&&state.imports.floorPlan));
  const sel=q("planSel"); if(!sel) return;
  if(!window.Plans){ const w=q("planWrap"); if(w) w.hidden=true; return; }
  const a=Plans.activeId();
  sel.innerHTML=Plans.list().map(e=>`<option value="${esc(e.id)}"${e.id===a?" selected":""}>${esc(e.name)}</option>`).join("")+`<option value="__new">＋ New floor plan…</option>`;
  sel.value=a;
}
function mount(rootEl){
  root = (typeof rootEl==="string") ? document.getElementById(rootEl) : rootEl;
  if(!root){ console.warn("[engine] mount root not found"); return; }
  buildChrome();
  loadFromState();
  _mounted=true;
  const ps=q("planSel");
  if(ps) ps.addEventListener("change",()=>{ const v=ps.value;
    if(v==="__new"){ if(!(window.Plans&&Plans.askAdd())) syncPlans(); return; }
    if(window.Plans&&v!==Plans.activeId()){ stopPlacing(); Plans.switchTo(v); } });
  syncPlans();
  window.addEventListener("keydown",onKey);
  window.addEventListener("keyup",onKey);
  zoomLbl(); syncTool();
  requestAnimationFrame(()=>{ if(!fitView()) render(); });   // open framed on an existing plan
  return API;
}
const API = {
  layers(){ return Object.assign({}, M.layers); },
  setLayer(k,on){ if(k in M.layers){ M.layers[k]=!!on; saveLayers(); const c=q("layerCount"); if(c){ const n=layerCount(); c.textContent=n?String(n):""; } render(); } },
  mount, render, fitView, resetView:()=>{M.zoom=1;M.panX=80;M.panY=80;zoomLbl();render();},
  setTool:(t)=>{ if(t==="move"){ setMoveOn(true); t="select"; } M.tool=t;stopPlacing();syncTool();render();},   // "select" keeps Select / Drag as it is
  setAngle:(nodeId,refWallId,movingWallId,deg)=>{ const ws=wallsAtNode(nodeId), r=ws.find(w=>w.id===refWallId), m=ws.find(w=>w.id===movingWallId);
    if(!r||!m) return false; commit(); setAngleAt(nodeId,r,m,deg); render(); persist(); return true; },
  angleAt:(nodeId,w1,w2)=>{ const ws=wallsAtNode(nodeId), a=ws.find(w=>w.id===w1), b=ws.find(w=>w.id===w2); return a&&b ? angleAt(nodeId,a,b) : null; },
  setLockAngles:(on)=>{ M.lockAngles=!!on; saveLockPref(); const c=q("lockChk"); if(c) c.checked=M.lockAngles; renderHint(); },
  // Library tab: open it, place an asset by library + asset id (used by tests / other modules).
  showLibrary:()=>{ M.palTab="library"; if(!M.drawerOpen) setDrawer(true); setSel(null); render(); return window.AssetLibrary ? AssetLibrary.loadStarter().then(()=>{ renderProps(); return true; }) : Promise.resolve(false); },
  placeAsset:(assetId, ptFt, libName)=>{ const libs=window.AssetLibrary?AssetLibrary.libraries():[];
    for(const lib of libs){ if(libName && lib.name!==libName) continue; const a=lib.assets.find(x=>x.id===assetId);
      if(a){ const inst=placeAssetAt(a,ptFt); render(); persist(); return inst ? inst.id : null; } } return null; },
  place:(defId)=>{M.placingDefId=defId;M.tool="select";syncTool();render();flash(`Placing — click on the plan.`);},
  // Equipment tab (optionally start placing one item that isn't on the plan yet).
  showEquipment:(defId)=>{ M.palTab="project"; if(!M.drawerOpen) setDrawer(true); setSel(null); const d=defId&&defOf(defId);
    if(d&&window.Boe&&!Boe.placed(d)){ M.eqMode="off"; M.placingAsset=null; M.placingDefId=d.id; M.tool="select"; syncTool(); render(); flash(`Placing <b>${esc(d.label)}</b> — click on the plan. Esc to stop.`); }
    else render(); },
  afterPlaced:(id,isNew)=>afterPlaced(id,isNew),
  refreshPalette:()=>{ _drawerHtml=""; renderProps(); },
  setDrawer:(on)=>setDrawer(on), notify:(html)=>flash(html), rerunSim:()=>{ if(_mounted&&M.simKind) runSim(M.simKind); else clearOverlay(); }, isOpen:()=>!!(_mounted&&root&&root.offsetParent!==null), arrange:(how)=>arrangeSel(how), lockSelection:()=>lockSel(), setAllEquipmentLocked:(on)=>setAllEquipLocked(on),
  rescaleBuilding:(k)=>{ commit(); const r=rescaleBuilding(k); render(); return r; },
  getModel:()=>{ refreshEls(); return {nodes:M.nodes,walls:M.walls,openings:M.openings,rooms:M.rooms,elements:M.elements.filter(e=>!e.structural),gridFt:M.gridFt,unit:M.unit}; },
  // Replace the structure. m.elements (feet instances {defId,x,y,w,h,rot}) are
  // PLACED into the element store (added; a def already on the plan gets a copy).
  setModel:(m)=>{ if(!m)return; M.nodes=m.nodes||{};M.walls=m.walls||[];M.openings=m.openings||[];M.rooms=m.rooms||[];
    if(m.gridFt)M.gridFt=m.gridFt; if(m.unit)M.unit=m.unit;
    if(STORE()){ state.engineModel={nodes:M.nodes,walls:M.walls,openings:M.openings,rooms:M.rooms,gridFt:M.gridFt,unit:M.unit,uid};
      (m.elements||[]).forEach(e=>PlanSync.placeDef(e.defId,{x:e.x,y:e.y},{w:e.w,h:e.h,rot:e.rot||0})); refreshEls(); }
    else M.elements=m.elements||[];
    M.hist=[];M.future=[]; render(); persist(); },
  runSim:(k)=>runSim(k),
  // After the Element Builder closes: refresh, and place a newly created element on the next click.
  afterBuilder:(newId)=>{ if(newId && defOf(newId)){ M.palTab="project"; M.placingAsset=null; M.placingDefId=newId; M.tool="select"; setSel(null); syncTool();
      flash(`Click on the plan to place <b>${esc(defOf(newId).label)}</b>. Esc to stop.`); }
    render(); },
  // Re-read state.engineModel (e.g. after a project import); clears undo.
  reload:()=>{ if(!loadFromState()) return false; if(window.Workstations&&STORE()&&Workstations.applyAll()) refreshEls(); M.sel=null; M.selSet=[]; M.draft=null; M.curve=null; M.hist=[]; M.future=[];
    syncUndo(); syncPlans(); if(_mounted && svg){ if(!fitView()) render(); } return true; },
  syncPlans,
  setOverlay, clearOverlay, setSimOut,
  focus:(kind,id)=>{
    let c=null;
    if(kind==="room"){ const r=M.rooms.find(x=>x.id===id); if(r&&PlanRender.validRoom(M,r)) c=PlanRender.centroid(M,r.nodes); }
    else if(kind==="wall"){ const w=M.walls.find(x=>x.id===id); if(w&&M.nodes[w.a]&&M.nodes[w.b]) c=lerp(M.nodes[w.a],M.nodes[w.b],0.5); }
    else if(kind==="opening"){ const o=M.openings.find(x=>x.id===id); if(o) c=openingCenterFt(o); }
    else if(kind==="node"){ const n=M.nodes[id]; if(n) c={x:n.x,y:n.y}; }
    else if(kind==="element"){ refreshEls(); const e=M.elements.find(x=>x.id===id); if(e) c={x:e.x,y:e.y}; }
    else if(kind==="station"){ refreshEls(); const ws=window.Workstations&&Workstations.get(id), e=ws&&M.elements.find(x=>x.id===ws.anchor); if(e) c={x:e.x,y:e.y}; }
    if(!c) return false;
    M.tool="select"; stopPlacing(); syncTool(); if(kind==="station") selectStation(Workstations.get(id)); else setSel({kind,id});
    if(svg){ M.panX=svg.clientWidth/2-c.x*PPF*M.zoom; M.panY=svg.clientHeight/2-c.y*PPF*M.zoom; zoomLbl(); }
    render(); return true;
  },
  viewport:()=>({panX:M.panX,panY:M.panY,zoom:M.zoom,PPF}),
  selectStation:id=>{ const ws=window.Workstations&&Workstations.get(id); if(!ws) return false; refreshEls(); selectStation(ws); render(); return !!stationSel(); },
  stationSel:()=>{ const ws=stationSel(); return ws?ws.id:null; },
  defOf,
  _M:M,
};
window.Engine = API;

})();
