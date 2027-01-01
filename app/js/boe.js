"use strict";
/* ==================================================================
   BILL OF EQUIPMENT (BOE) — the project's equipment list, room by room.

   It is a view over the ONE element store the whole app already uses
   (element defs + state.zones). Nothing is copied:
     • an ITEM is a tool / amenity / furniture def;
     • "on the plan" is its zone's `included` flag; an item on the list but
       not on the plan is "to place" (included === false);
     • def.boeRoom  — the list room it belongs to (null = not in a room);
     • def.tag      — a permanent asset tag (e.g. "WS-03"), kept when it moves;
     • def.boeOn    — for an item NOT on the plan: the table / shelf it is
                      listed on (on the plan, that is read from where it sits);
     • def.alts     — the layout alternatives (PRESETS keys) whose list it is
                      on; missing = every alternative (older projects).
   state.boe = { v, rooms:[{ id, name, color, prefix, planRoom }], nonEquip:[planRoomId] }
     • planRoom links a list room to a room drawn in Edit plan (engine room id).
       Linked rooms share one name: renaming either renames both.
     • nonEquip: plan rooms marked "not an equipment room" (corridors, offices).
   ================================================================== */
(function(){

const COLORS = ["#c9a77a","#6f8fc9","#7fb38f","#b98bc9","#d98a5b","#5fb3b3","#c97f8f","#9aa65a","#8a8fd0","#c2a24d"];
const NOT_ITEM_CATS = new Set(["corridor","open","exit"]);
const PREF_AUTOMOVE = "space.boeAutoMove";

const esc = s => String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const rid = p => p + Math.random().toString(36).slice(2, 9);

function B(){
  if(!state.boe || typeof state.boe !== "object") state.boe = { v:0, rooms:[], nonEquip:[] };
  if(!Array.isArray(state.boe.rooms)) state.boe.rooms = [];
  if(!Array.isArray(state.boe.nonEquip)) state.boe.nonEquip = [];
  return state.boe;
}

/* ---------------- items ---------------- */
const isItemDef = d => !!(d && d.elementClass !== "structural" && !NOT_ITEM_CATS.has(d.cat) && !(d.rawDraw && d.rawDraw.source === "engine"));
function presetKeys(){ return (typeof PRESETS !== "undefined") ? Object.keys(PRESETS) : ["current"]; }
function listedIn(d, key){ key = key || state.preset; return !Array.isArray(d.alts) || d.alts.includes(key); }
// The list covers every floor plan of the project (allZoneDefs is only the one shown).
const _defs = () => typeof allZoneDefsAll === "function" ? allZoneDefsAll() : (typeof allZoneDefs === "function" ? allZoneDefs() : []);
function allItems(){ return _defs().filter(isItemDef); }
function items(key){ return allItems().filter(d => listedIn(d, key)); }
function defById(id){ return _defs().find(d => d.id === id) || null; }
function placed(d){ const z = d && state.zones[d.id]; return !!(z && z.included !== false); }

// A def created now belongs to the alternative being edited (each layout
// alternative keeps its own equipment list).
function stampNew(def){
  if(!def || !isItemDef(def)) return def;
  if(!Array.isArray(def.alts)) def.alts = [state.preset || "current"];
  return def;
}

/* ---------------- plan geometry (feet) ---------------- */
function pip(p, pts){ let inside = false;
  for(let i = 0, j = pts.length - 1; i < pts.length; j = i++){ const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if(((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside; }
  return inside; }
function areaOf(pts){ let a = 0; for(let i = 0; i < pts.length; i++){ const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; } return Math.abs(a) / 2; }
// Rooms drawn on every floor plan; each knows its floor plan (fp, fpName).
// Room ids are unique across a project's floor plans (see plans.js).
function _plans(){
  if(window.Plans && Plans.multi()) return Plans.list().map(e => ({ id:e.id, name:e.name, m:Plans.modelOf(e.id) }));
  const id = window.Plans ? Plans.activeId() : null;
  return [{ id, name:window.Plans ? Plans.nameOf(id) : "", m:state.engineModel }];
}
function planRooms(fpId){
  const out = [];
  for(const p of _plans()){
    if(fpId && p.id !== fpId) continue;
    const m = p.m; if(!m || !Array.isArray(m.rooms) || !m.nodes) continue;
    for(const r of m.rooms){
      if(!r || !Array.isArray(r.nodes) || r.nodes.length < 3 || !r.nodes.every(id => m.nodes[id])) continue;
      if(window.PlanRender && PlanRender.validRoom && !PlanRender.validRoom(m, r)) continue;
      const poly = r.nodes.map(id => ({ x:m.nodes[id].x, y:m.nodes[id].y }));
      out.push({ id:r.id, name:r.name || "Room", poly, area:areaOf(poly), fp:p.id, fpName:p.name, occUse:r.occUse || null });
    }
  }
  return out;
}
function planRoomById(id){ return planRooms().find(r => r.id === id) || null; }
// The innermost drawn room at pt (feet) on floor plan fpId (default: the one shown).
function planRoomAt(pt, fpId){
  let best = null;
  const fp = fpId || (pt && pt.fp) || (window.Plans ? Plans.activeId() : null);
  for(const r of planRooms()) if((!fp || !r.fp || r.fp === fp) && pip(pt, r.poly) && (!best || r.area < best.area)) best = r;
  return best;
}
// Where an item stands, in feet on its own floor plan ({x,y,w,h,rot,fp}).
function ftOf(d){
  const z = state.zones[d.id]; if(!z) return null;
  const multi = window.Plans && Plans.multi();
  const fp = multi ? Plans.planOfZone(z) : (window.Plans ? Plans.activeId() : null);
  const fr = multi ? Plans.frameOf(fp) : (window.PlanSync && PlanSync.frame());
  if(!fr) return null;
  return Object.assign(PlanSync.zoneToFt(fr, z), { fp });
}

/* ---------------- list rooms ---------------- */
function rooms(){ return B().rooms; }
function room(id){ return id ? rooms().find(r => r.id === id) || null : null; }
function roomByPlan(planId){ return planId ? rooms().find(r => r.planRoom === planId) || null : null; }
function _prefixFor(name){
  const words = String(name || "").replace(/[^A-Za-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  let p = words.length >= 2 ? (words[0][0] + words[1][0]) : (words[0] || "SP").slice(0, 2);
  p = p.toUpperCase(); if(p.length < 2) p = (p + "X").slice(0, 2);
  const used = new Set(rooms().map(r => r.prefix));
  if(!used.has(p) && p !== "SP") return p;
  for(let n = 2; n < 100; n++){ if(!used.has(p + n)) return p + n; }
  return p + rid("").slice(0, 2).toUpperCase();
}
function addRoom(name, opts){
  opts = opts || {};
  const r = { id:rid("lr_"), name:String(name || "New room").trim() || "New room",
              color:opts.color || COLORS[rooms().length % COLORS.length], prefix:null, planRoom:null };
  r.prefix = _prefixFor(r.name);
  rooms().push(r);
  if(opts.planRoom) linkRoom(r.id, opts.planRoom);
  return r;
}
function _planRoomObj(planId){
  for(const p of _plans()){ const m = p.m; const r = m && Array.isArray(m.rooms) ? m.rooms.find(x => x.id === planId) : null; if(r) return r; }
  return null;
}
function renameRoom(id, name){
  const r = room(id); name = String(name || "").trim(); if(!r || !name) return false;
  r.name = name;
  const pr = r.planRoom && _planRoomObj(r.planRoom); if(pr) pr.name = name;     // one name for both
  _planChanged();
  return true;
}
// Edit plan renamed a room: the linked list room follows.
function onPlanRoomRenamed(planId, name){ const r = roomByPlan(planId); if(r && String(name).trim()) r.name = String(name).trim(); }
function deleteRoom(id){
  const r = room(id); if(!r) return false;
  for(const d of allItems()) if(d.boeRoom === id) d.boeRoom = null;
  B().rooms = rooms().filter(x => x !== r);
  return true;
}
function linkRoom(listId, planId){
  const r = room(listId); if(!r) return false;
  for(const o of rooms()) if(o !== r && planId && o.planRoom === planId) o.planRoom = null;
  r.planRoom = planId || null;
  if(planId){
    B().nonEquip = B().nonEquip.filter(x => x !== planId);
    const pr = _planRoomObj(planId); if(pr) pr.name = r.name;
    _planChanged();
  }
  return true;
}
function setNonEquip(planId, on){
  const ne = B().nonEquip.filter(x => x !== planId);
  if(on){ ne.push(planId); const r = roomByPlan(planId); if(r) r.planRoom = null; }
  B().nonEquip = ne;
}
function isNonEquip(planId){ return B().nonEquip.includes(planId); }
// Link every unlinked plan room to an unlinked list room of the same name.
function linkByNames(){
  let n = 0;
  const norm = s => String(s || "").trim().toLowerCase();
  for(const pr of planRooms()){
    if(roomByPlan(pr.id) || isNonEquip(pr.id)) continue;
    const r = rooms().find(x => !x.planRoom && norm(x.name) === norm(pr.name));
    if(r){ linkRoom(r.id, pr.id); n++; }
  }
  return n;
}
function roomFromPlan(planId){
  const pr = planRoomById(planId); if(!pr) return null;
  return roomByPlan(planId) || addRoom(pr.name, { planRoom:planId });
}
function _planChanged(){
  if(window.PlanSync) PlanSync.sync({ render:false });
  if(window.Engine && typeof isLayoutEngineOpen === "function" && isLayoutEngineOpen()) Engine.render();
}

/* ---------------- tags ---------------- */
function _nextTag(prefix){
  let max = 0; const re = new RegExp("^" + prefix + "-(\\d+)$");
  for(const d of allItems()){ const m = re.exec(d.tag || ""); if(m) max = Math.max(max, +m[1]); }
  return `${prefix}-${String(max + 1).padStart(2, "0")}`;
}
function ensureTag(d){
  if(!d || d.tag) return d && d.tag;
  const r = room(d.boeRoom);
  d.tag = _nextTag(r ? r.prefix : "SP");
  return d.tag;
}

/* ---------------- where an item is ---------------- */
function surfaceOf(d){
  if(placed(d)) return typeof simSurfaceUnder === "function" ? simSurfaceUnder(d) : null;   // benchtop items only
  return d.boeOn ? defById(d.boeOn) : null;
}
/* status(d) → { placed, home (list room), planRoom (where it stands), here (list
   room linked to where it stands), state:"placed"|"wrong"|"elsewhere"|"toplace"|"noroom"|"loose" } */
function status(d){
  const home = room(d.boeRoom);
  if(placed(d)){
    const f = ftOf(d), pr = f ? planRoomAt(f) : null, here = pr ? roomByPlan(pr.id) : null;
    let st = "placed";
    if(home && home.planRoom && (!pr || pr.id !== home.planRoom)) st = "wrong";
    else if(home && !home.planRoom && pr) st = "elsewhere";
    return { placed:true, home, planRoom:pr, here, state:st, where: here ? here.name : pr ? pr.name : "outside every room" };
  }
  return { placed:false, home, planRoom:null, here:null, state: !home ? "loose" : home.planRoom ? "toplace" : "noroom" };
}

/* ---------------- keep the list in step with the plan ----------------
   Called at the start of every evaluate(): an item on the plan that has no list
   room joins the list room linked to the room it stands in; every item gets a tag. */
function reconcile(){
  if(typeof state === "undefined") return;
  const b = B();
  if(b.pendingImport) return;               // a project is being imported: wait for its plan
  if(!b.v) migrate();
  for(const d of allItems()){
    if(typeof migrateItemDef === "function") migrateItemDef(d);
    if(!d.boeRoom && placed(d)){
      const f = ftOf(d), pr = f && planRoomAt(f), lr = pr && roomByPlan(pr.id);
      if(lr) d.boeRoom = lr.id;
    }
    if(d.boeRoom && !room(d.boeRoom)) d.boeRoom = null;
    if(d.boeOn && (!defById(d.boeOn) || placed(d))) delete d.boeOn;
    ensureTag(d);
  }
  // a plan room that was deleted unlinks its list room
  const ids = new Set(planRooms().map(r => r.id));
  for(const r of b.rooms) if(r.planRoom && !ids.has(r.planRoom)) r.planRoom = null;
  b.nonEquip = b.nonEquip.filter(id => ids.has(id));
}
// First run on a project: one list room per drawn room, linked, same name.
function migrate(){
  const b = B(); b.v = 1;
  if(!b.rooms.length) for(const pr of planRooms()) addRoom(pr.name, { planRoom:pr.id });
}

/* ---------------- editing the list ---------------- */
function _zoneOff(d){
  const z = state.zones[d.id] || (state.zones[d.id] = { x:0, y:0, w:d.w || 5, h:d.h || 5, rotation:0, activeUse:false });
  z.included = false; z.locked = false;
  return z;
}
function addAsset(asset, roomId, opts){
  opts = opts || {};
  if(!window.AssetLibrary) return null;
  const def = AssetLibrary.addToProject(asset);
  def.boeRoom = room(roomId) ? roomId : null;
  if(!Array.isArray(def.alts)) def.alts = [state.preset || "current"];
  _zoneOff(def);
  ensureTag(def);
  if(opts.on) putOn(def.id, opts.on);
  return def;
}
function _slug(s){ return String(s || "item").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "item"; }
function addCustom(name, roomId, size){
  const ids = new Set(_defs().map(d => d.id));
  let id = "it_" + _slug(name), n = 2; while(ids.has(id)) id = "it_" + _slug(name) + "_" + (n++);
  const w = (size && size.w) || 3, h = (size && size.h) || 2;
  const def = { id, label:String(name).trim(), short:String(name).trim().slice(0, 14), elementClass:"tool", custom:true, risk:1,
                wReal:w, hReal:h, realUnit:"ft", w:5, h:5, boeRoom:room(roomId) ? roomId : null, alts:[state.preset || "current"],
                library:{ generic:true, notInLibrary:true } };
  // what it is: "tool" (default), "bench" (a machine that sits on a table), or a furniture subtype
  const kind = size && size.kind, F = typeof FURNITURE_TYPES === "object" && FURNITURE_TYPES[kind];
  if(kind === "bench") def.benchtop = true;
  else if(F){ def.elementClass = "furniture"; def.subtype = kind; def.risk = 0; if(F.walkable) def.walkable = true; }
  if(size && Array.isArray(size.docs) && size.docs.length) def.docs = size.docs.map(x => ({ label:x.label, url:x.url }));
  state.customElements.push(def);
  _zoneOff(def); ensureTag(def);
  return def;
}
// Items that sit on this table / shelf (on the plan, or listed on it).
function ridersOf(surface){
  if(!surface) return [];
  return items().filter(d => d !== surface && (d.boeOn === surface.id || (placed(d) && placed(surface) && surfaceOf(d) === surface)));
}
function takeOff(id, keepOn){
  const d = defById(id); if(!d) return false;
  const s = placed(d) ? surfaceOf(d) : null;
  for(const r of (typeof isSurfaceDef === "function" && isSurfaceDef(d)) ? ridersOf(d) : []){ if(placed(r)){ _zoneOff(r); r.boeOn = d.id; } }
  _zoneOff(d);
  if(s && keepOn !== false) d.boeOn = s.id;
  return true;
}
function moveToRoom(ids, roomId){
  const target = room(roomId);
  for(const id of [].concat(ids)){
    const d = defById(id); if(!d) continue;
    const st = status(d);
    d.boeRoom = target ? target.id : null;
    if(d.boeOn){ const s = defById(d.boeOn); if(s && s.boeRoom !== d.boeRoom) delete d.boeOn; }
    // standing in another room on the plan: take it off the floor, into the new room's To place
    if(st.placed && (!target || !target.planRoom || !st.planRoom || st.planRoom.id !== target.planRoom)) takeOff(d.id, false);
    if(typeof isSurfaceDef === "function" && isSurfaceDef(d))
      for(const r of ridersOf(d)){ r.boeRoom = d.boeRoom; }
  }
}
// Slot `k` on a surface: items in a row along its length.
function _slotOn(sf, sz, k){
  const along = Math.max(0.2, sf.w - 0.3), x0 = sf.x - along / 2 + sz.w / 2 + 0.15;
  let x = x0 + k * (sz.w + 0.25); if(x + sz.w / 2 > sf.x + along / 2) x = sf.x + ((k % 3) - 1) * 0.3;
  const a = (sf.rot || 0) * Math.PI / 180, dx = x - sf.x;
  return { x:sf.x + dx * Math.cos(a), y:sf.y + dx * Math.sin(a), rot:sf.rot || 0 };
}
function sizeFt(d){
  const k = d && d.realUnit === "m" ? 1 / 0.3048 : 1;
  let w = Number.isFinite(d && d.wReal) ? d.wReal * k : 4, h = Number.isFinite(d && d.hReal) ? d.hReal * k : 3;
  return { w:+Math.max(0.3, w).toFixed(2), h:+Math.max(0.3, h).toFixed(2) };
}
function _placeAt(d, pt, rot){
  if(!window.PlanSync) return false;
  const z = state.zones[d.id], sz = sizeFt(d);
  if(z && z.included !== false){ PlanSync.writeElement({ id:d.id, x:pt.x, y:pt.y, w:sz.w, h:sz.h, rot:rot || 0 }); return true; }
  return !!PlanSync.placeDef(d.id, pt, { w:sz.w, h:sz.h, rot:rot || 0 });
}
function putOn(id, surfaceId){
  const d = defById(id), s = defById(surfaceId); if(!d || !s || d === s) return false;
  d.boeRoom = s.boeRoom || d.boeRoom;
  if(placed(s)){
    const sf = ftOf(s), k = ridersOf(s).filter(r => r !== d && placed(r)).length;
    _show(sf && sf.fp);
    const p = _slotOn(sf, sizeFt(d), k);
    _placeAt(d, p, p.rot); delete d.boeOn;
  } else { if(placed(d)) _zoneOff(d); d.boeOn = s.id; }
  if(!d.benchtop && !(typeof isSurfaceDef === "function" && isSurfaceDef(d)) && !(typeof isChairDef === "function" && isChairDef(d))) d.benchtop = true;
  return true;
}
// Off its table or shelf: an item on the plan goes on the floor just past the table's end; one
// that isn't placed simply stops waiting for that table.
function offSurface(id){
  const d = defById(id); if(!d) return false;
  if(d.boeOn && !placed(d)){ delete d.boeOn; return true; }
  const s = placed(d) ? surfaceOf(d) : null; if(!s) return false;
  const sf = ftOf(s), sz = sizeFt(d); if(!sf) return false;
  _show(sf.fp);
  // past either end, then behind or in front: the first spot that isn't on another table
  const a = (sf.rot || 0) * Math.PI / 180, ex = sf.w / 2 + sz.w / 2 + 0.5, ey = sf.h / 2 + sz.h / 2 + 0.5;
  const at = (u, v) => ({ x:+(sf.x + u * Math.cos(a) - v * Math.sin(a)).toFixed(3), y:+(sf.y + u * Math.sin(a) + v * Math.cos(a)).toFixed(3) });
  const spots = [at(ex, 0), at(-ex, 0), at(0, -ey), at(0, ey), at(ex + sz.w + 0.5, 0)];
  for(const pt of spots){ _placeAt(d, pt, sf.rot || 0); if(!surfaceOf(d)) return true; }
  _placeAt(d, spots[0], sf.rot || 0);
  return true;
}
function deleteItem(id){
  const d = defById(id); if(!d) return false;
  for(const o of allItems()) if(o.boeOn === id) delete o.boeOn;
  const drop = arr => { const i = arr.indexOf(d); if(i >= 0){ arr.splice(i, 1); return true; } return false; };
  if(drop(state.customElements) || drop(state.amenityElements)){ delete state.zones[d.id]; for(const k in PRESETS) if(PRESETS[k].zones) delete PRESETS[k].zones[d.id]; }
  else { d.alts = []; _zoneOff(d); }      // a bundle element can't be removed: unlist it everywhere
  if(state.selectedId === id) state.selectedId = null;
  return true;
}
function removeFromAlt(id, key){
  const d = defById(id); if(!d) return false; key = key || state.preset;
  d.alts = (Array.isArray(d.alts) ? d.alts : presetKeys()).filter(k => k !== key);
  if(key === state.preset) _zoneOff(d);
  else if(PRESETS[key] && PRESETS[key].zones && PRESETS[key].zones[d.id]) PRESETS[key].zones[d.id].included = false;
  if(!d.alts.length) return deleteItem(id);
  return true;
}
function copyToAlt(id, key){
  const d = defById(id); if(!d || !PRESETS[key]) return false;
  if(!Array.isArray(d.alts)) return true;
  if(!d.alts.includes(key)) d.alts.push(key);
  const pz = PRESETS[key].zones || (PRESETS[key].zones = {});
  if(!pz[d.id]) pz[d.id] = { x:0, y:0, w:d.w || 5, h:d.h || 5, rotation:0, included:false };
  return true;
}
// Items in alternative a but not b (and the reverse).
function diff(a, b){
  const all = allItems();
  return { onlyA: all.filter(d => listedIn(d, a) && !listedIn(d, b)), onlyB: all.filter(d => listedIn(d, b) && !listedIn(d, a)) };
}

/* ---------------- after Edit plan places or drops an item ----------------
   Returns null, or { def, from, to } when it now stands in a room linked to a
   different list room than its own (the engine asks what to do). */
function afterPlace(id, opts){
  opts = opts || {};
  const d = defById(id); if(!d || !isItemDef(d)) return null;
  if(!Array.isArray(d.alts) && opts.isNew) d.alts = [state.preset || "current"];
  const st = status(d);
  if(!d.boeRoom){ if(st.here) d.boeRoom = st.here.id; ensureTag(d); }
  else if(st.state === "wrong" && st.here){
    if(autoMove()){ d.boeRoom = st.here.id; }
    else return { def:d, from:st.home, to:st.here };
  }
  // a table / shelf that lands on the plan brings the items listed on it
  if(typeof isSurfaceDef === "function" && isSurfaceDef(d))
    for(const r of items().filter(x => x.boeOn === d.id && !placed(x))) putOn(r.id, d.id);
  return null;
}
function resolveMove(id, choice){
  const d = defById(id); if(!d) return;
  const st = status(d);
  if(choice === "move" && st.here) d.boeRoom = st.here.id;
}
function autoMove(on){
  if(on === undefined){ try{ return localStorage.getItem(PREF_AUTOMOVE) === "1"; }catch(e){ return false; } }
  try{ localStorage.setItem(PREF_AUTOMOVE, on ? "1" : "0"); }catch(e){}
  return !!on;
}

/* ---------------- place a room's items automatically ----------------
   Greedy packing inside the plan room: big items and tables first (against the
   walls where they fit), a 3 ft aisle between items where possible (else 1 ft),
   1 ft from the walls; items listed on a table go on it; chairs pull up to the
   tables. Returns { placed:[ids], skipped:[ids] }. */
function _rectOf(c, w, h){ return { x1:c.x - w/2, y1:c.y - h/2, x2:c.x + w/2, y2:c.y + h/2 }; }
function _aabb(e){ const a = (e.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const W = e.w * c + e.h * s, H = e.w * s + e.h * c; return _rectOf(e, W, H); }
const _hit = (a, b, g) => a.x1 < b.x2 + g && a.x2 + g > b.x1 && a.y1 < b.y2 + g && a.y2 + g > b.y1;
function _segDist(p, a, b){ const dx = b.x - a.x, dy = b.y - a.y, L2 = dx*dx + dy*dy || 1e-9; let t = ((p.x - a.x)*dx + (p.y - a.y)*dy) / L2; t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + t*dx - p.x, a.y + t*dy - p.y); }
function _fitsIn(r, poly, margin){
  const pts = [{x:r.x1,y:r.y1},{x:r.x2,y:r.y1},{x:r.x2,y:r.y2},{x:r.x1,y:r.y2},{x:(r.x1+r.x2)/2,y:(r.y1+r.y2)/2}];
  if(!pts.every(p => pip(p, poly))) return false;
  for(let i = 0; i < poly.length; i++){ const a = poly[i], b = poly[(i + 1) % poly.length];
    for(const p of pts.slice(0, 4)) if(_segDist(p, a, b) < margin - 1e-6) return false;
    // a wall corner poking into the rectangle
    if(a.x > r.x1 + 1e-6 && a.x < r.x2 - 1e-6 && a.y > r.y1 + 1e-6 && a.y < r.y2 - 1e-6) return false; }
  return true;
}
// Show the floor plan a drawn room / an item is on (placing works on the plan shown).
function _show(fp){ if(fp && window.Plans && Plans.multi() && Plans.activeId() !== fp) Plans.switchTo(fp); }
function planPlacement(listId){
  const lr = room(listId), pr = lr && lr.planRoom && planRoomById(lr.planRoom);
  if(!pr) return { error:"This list room isn't linked to a room on the plan yet.", placed:[], skipped:[] };
  _show(pr.fp);
  const todo = items().filter(d => d.boeRoom === lr.id && !placed(d) && !(d.boeOn && defById(d.boeOn)));
  const isSurf = d => typeof isSurfaceDef === "function" && isSurfaceDef(d), isChair = d => typeof isChairDef === "function" && isChairDef(d);
  const xs = pr.poly.map(p => p.x), ys = pr.poly.map(p => p.y);
  const bb = { x1:Math.min(...xs), y1:Math.min(...ys), x2:Math.max(...xs), y2:Math.max(...ys) };
  const fr = window.PlanSync && PlanSync.frame();
  const obst = [];
  if(fr) for(const e of PlanSync.elements()){ if(e.floor) continue; const c = { x:e.x, y:e.y };
    if(pip(c, pr.poly) || _hit(_aabb(e), bb, 0)) obst.push({ r:_aabb(e), surf:isSurf(defById(e.defId)) }); }
  // big things first; tables / shelves before machines; chairs last
  const rank = d => isChair(d) ? 2 : 0;
  todo.sort((a, b) => rank(a) - rank(b) || (sizeFt(b).w * sizeFt(b).h) - (sizeFt(a).w * sizeFt(a).h));
  const out = [], skipped = [], tables = obst.filter(o => o.surf).map(o => o.r);
  const tryFit = (d, gap) => {
    const sz = sizeFt(d);
    for(const rot of [0, 90]){
      const w = rot ? sz.h : sz.w, h = rot ? sz.w : sz.h;
      for(let y = bb.y1 + h/2; y <= bb.y2 - h/2 + 1e-6; y += 0.5){
        for(let x = bb.x1 + w/2; x <= bb.x2 - w/2 + 1e-6; x += 0.5){
          const r = _rectOf({ x, y }, w, h);
          if(!_fitsIn(r, pr.poly, 1)) continue;
          if(obst.some(o => _hit(r, o.r, gap))) continue;
          return { x:+x.toFixed(2), y:+y.toFixed(2), rot, r };
        }
      }
    }
    return null;
  };
  for(const d of todo){
    let spot = null;
    if(isChair(d) && tables.length){      // pull up to a table edge
      const sz = sizeFt(d);
      for(const t of tables){ const n = Math.max(1, Math.floor((t.x2 - t.x1) / (sz.w + 0.4)));
        for(let k = 0; k < n && !spot; k++){ const c = { x:t.x1 + (k + 0.5) * (t.x2 - t.x1) / n, y:t.y2 + sz.h * 0.25 };
          const r = _rectOf(c, sz.w, sz.h);
          if(_fitsIn(r, pr.poly, 0.3) && !obst.some(o => !o.surf && _hit(r, o.r, 0.1)) && !out.some(o => o.chair && _hit(r, o.r, 0.1))) spot = { x:c.x, y:c.y, rot:0, r }; }
        if(spot) break; }
    }
    if(!spot) spot = tryFit(d, isChair(d) ? 0.3 : 3) || tryFit(d, isChair(d) ? 0.1 : 1);
    if(!spot){ skipped.push(d.id); continue; }
    obst.push({ r:spot.r, surf:isSurf(d) }); if(isSurf(d)) tables.push(spot.r);
    out.push({ id:d.id, x:spot.x, y:spot.y, rot:spot.rot, r:spot.r, chair:isChair(d) });
  }
  return { placed:out, skipped, room:lr };
}
function autoPlace(listId){
  const plan = planPlacement(listId);
  if(plan.error) return plan;
  for(const p of plan.placed){ const d = defById(p.id); if(d) _placeAt(d, { x:p.x, y:p.y }, p.rot); }
  // then whatever is listed on the tables that just went down
  const riders = items().filter(d => d.boeRoom === listId && !placed(d) && d.boeOn && placed(defById(d.boeOn)));
  for(const d of riders) putOn(d.id, d.boeOn);
  return { placed:plan.placed.map(p => p.id).concat(riders.map(d => d.id)), skipped:plan.skipped, room:plan.room };
}

/* ---------------- notices for the Issues list ---------------- */
function inUse(){ return rooms().length > 0 || allItems().some(d => d.boeRoom); }
function notices(){
  if(!inUse()) return [];
  const out = [];
  const list = items();
  for(const d of list){
    if(window.Plans && Plans.multi() && !Plans.onActive(d)) continue;   // the Issues list is for the floor plan shown
    const st = status(d);
    if(st.state === "wrong") out.push({ severity:"notice", source:"boe", key:`boe-wrong-${d.id}`,
      title:`${d.label} is listed in ${st.home.name} but stands in ${st.where}`,
      why:"The equipment list and the plan disagree about which room this item is in.",
      fix:`Move it into ${st.home.name} on the plan, or move it to ${st.here ? st.here.name : "another room"} in the Equipment list.`, zones:[d.id] });
  }
  const off = list.filter(d => !placed(d));
  if(off.length){
    const names = off.slice(0, 5).map(d => d.label).join(", ") + (off.length > 5 ? "…" : "");
    out.push({ severity:"notice", source:"boe", key:"boe-unplaced",
      title:`${off.length} listed item${off.length > 1 ? "s aren't" : " isn't"} on the plan, so no check includes ${off.length > 1 ? "them" : "it"}`,
      why:`Not on the plan yet: ${names}.`, fix:"Place them from the Equipment tab in Edit plan, or use Place automatically on their room.", zones:[] });
  }
  return out;
}

/* ---------------- CSV: equipment list in ---------------- */
function _csvSplit(line, sep){ const out = []; let cur = "", q = false;
  for(let i = 0; i < line.length; i++){ const c = line[i];
    if(q){ if(c === '"'){ if(line[i + 1] === '"'){ cur += '"'; i++; } else q = false; } else cur += c; }
    else if(c === '"') q = true; else if(c === sep){ out.push(cur); cur = ""; } else cur += c; }
  out.push(cur); return out.map(s => s.trim()); }
function parseCsv(text){
  const lines = String(text || "").replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim());
  if(!lines.length) return { rows:[], errors:["The file is empty."] };
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ";" : lines[0].includes("\t") ? "\t" : ",";
  const head = _csvSplit(lines[0], sep).map(h => h.toLowerCase());
  const col = names => head.findIndex(h => names.includes(h));
  const ci = { room:col(["room","location","area","space"]), item:col(["item","equipment","name","tool","asset","description"]),
               qty:col(["qty","quantity","count","#"]), make:col(["make","manufacturer","brand"]), model:col(["model","model number"]),
               id:col(["library id","asset id","library item","id"]), note:col(["note","notes","comment","comments"]) };
  const errors = [];
  if(ci.item < 0) return { rows:[], errors:["No Item column: the first row needs a header like Room, Item, Qty."] };
  const rows = [];
  lines.slice(1).forEach((l, i) => {
    const c = _csvSplit(l, sep), item = c[ci.item];
    if(!item){ errors.push(`Row ${i + 2}: no item name.`); return; }
    const qty = ci.qty >= 0 ? parseInt(c[ci.qty], 10) : 1;
    rows.push({ room:ci.room >= 0 ? c[ci.room] : "", item, qty:Number.isFinite(qty) && qty > 0 ? Math.min(qty, 200) : 1,
                make:ci.make >= 0 ? c[ci.make] : "", model:ci.model >= 0 ? c[ci.model] : "",
                id:ci.id >= 0 ? (c[ci.id] || "").trim() : "", note:ci.note >= 0 ? (c[ci.note] || "").trim() : "" });
  });
  return { rows, errors };
}
/* A pasted equipment list: a CSV with a header row, spreadsheet cells, or plain
   lines ("2x drill press", "Prusa MK4 x3", "- Band saw (2)"). A line ending in
   ":" (or starting with #) names the room for the lines under it.
   Returns { rows:[{ room, item, qty, make, model }], errors }. */
const _NOT_QTY = /^(x|axis|in|inch|inches|ft|foot|feet|mm|cm|m|hp|kw|w|watt|v|volt|gal|gallon|gallons|ton|phase|jaw|needle|thread|way|ply|drawer|door|person|seat|tier|shelf|d)\b/i;
const _WORDS = { one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10 };
function _qtyOf(t){
  let m;
  const q = n => Math.max(1, Math.min(200, parseInt(n, 10) || 1));
  if((m = t.match(/^(\d{1,3})\s*[x×]\s+(\D.*)$/i))) return [m[2], q(m[1])];
  if((m = t.match(/^(.*\S)\s*\(\s*(?:qty:?\s*)?[x×]?\s*(\d{1,3})\s*[x×]?\s*\)$/i))) return [m[1], q(m[2])];
  if((m = t.match(/^(.*\S)\s+[x×](\d{1,3})$/i))) return [m[1], q(m[2])];
  if((m = t.match(/^(.*\S)\s+(\d{1,3})\s*[x×]$/i))) return [m[1], q(m[2])];                // "Sink 1x", "Brother sewing machine 3x"
  if((m = t.match(/^(.*\S)\s+[x×]\s+(\d{1,3})$/i)) && !/(^|\s)\d+(\.\d+)?$/.test(m[1])) return [m[1], q(m[2])];
  if((m = t.match(/^(.*\S)(?:\s*:\s*|\s+[-–—]\s+|\s*[,;]\s*(?:qty:?\s*)?)(\d{1,3})$/i))) return [m[1], q(m[2])];
  if((m = t.match(/^(\d{1,2})\s+([a-z].*)$/i)) && !_NOT_QTY.test(m[2])) return [m[2], q(m[1])];
  if((m = t.match(/^([a-z]+)\s+(\S.*)$/i)) && _WORDS[m[1].toLowerCase()]) return [m[2], _WORDS[m[1].toLowerCase()]];
  return [t, 1];
}
function parseList(text){
  const raw = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const lines = [], blockStart = [];         // a line that opens a paragraph (first, or after a blank line)
  raw.forEach((l, i) => { if(l.trim()){ blockStart.push(!lines.length || !raw[i - 1].trim()); lines.push(l); } });
  if(!lines.length) return { rows:[], errors:[] };
  if(/[,;\t]/.test(lines[0])){ const c = parseCsv(text); if(c.rows.length){
    const noQty = !/(^|[,;\t])\s*"?(qty|quantity|count|#)"?\s*([,;\t]|$)/i.test(lines[0]);
    if(noQty) for(const r of c.rows) [r.item, r.qty] = _qtyOf(r.item);
    return c; } }
  const known = new Map(rooms().map(r => [r.name.trim().toLowerCase(), r.name]));
  const rows = []; let room = "";
  lines.forEach((l, i) => {
    let t = l.trim();
    if(!i && /^(equipment|tools?|items?|machines?|assets?)( list)?:?$/i.test(t)) return;       // a title, not an item
    let m = t.match(/^#+\s*(.+?):?$/) || t.match(/^(.+?)\s*:$/);
    // a paragraph's first line naming a room ("Wood Room", "The Hub", a room already in the project), no quantity
    if(!m && blockStart[i] && !/\d\s*x\b|\bx\s*\d|\(\d+\)/i.test(t) && t.length <= 40 &&
       (known.has(t.toLowerCase()) || /\b(room|hub|shop|lab|studio|bay|wing|floor|annex|garage)\b/i.test(t))) m = [t, t];
    if(m){ room = /^(equipment|tools?|items?|machines?)$/i.test(m[1]) ? "" : m[1].trim(); return; }
    t = t.replace(/^(?:[-*•–▪◦‣]|\d{1,3}[.)])\s+/, "").replace(/^\[[ xX]?\]\s+/, "").trim();
    let qty = null, rm = "";
    if(t.includes("\t")){
      const cells = t.split("\t").map(s => s.trim()).filter(Boolean);
      if(cells.length > 1 && known.has(cells[0].toLowerCase())) rm = known.get(cells.shift().toLowerCase());
      const ni = cells.findIndex(c => /^\d{1,3}$/.test(c)); if(ni >= 0 && cells.length > 1) qty = Math.max(1, Math.min(200, +cells.splice(ni, 1)[0]));
      t = cells.join(" ");
    }
    if(qty == null) [t, qty] = _qtyOf(t);
    t = t.replace(/[\s,;.]+$/, "");
    if(t && /[a-z0-9]/i.test(t)) rows.push({ room:rm || room, item:t, qty, make:"", model:"" });
  });
  return { rows, errors:[] };
}

/* Best library items for a line, most likely first: [{ asset, score, level }].
   level: "exact" (the same name, or the same make and model), "good" (every word
   found), "check" (partly). Words are weighted by how rare they are in the
   library, so "Speedy" counts for more than "laser"; plurals, joined words
   ("band saw" = "bandsaw") and one-letter typos still match. */
const _norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const _SAME_AS = [[/\bmitre\b/g, "miter"], [/\bchop saw\b/g, "miter saw"], [/\bpillar drill\b/g, "drill press"], [/\bsoldering iron\b/g, "soldering station"], [/\bmilling machine\b/g, "mill"],
  [/\btelevision\b/g, "tv"], [/\bmonitor\b/g, "tv display"], [/\bfilament printer\b/g, "3d printer fdm"], [/\bsla printer\b/g, "3d printer resin"], [/\bextractor fan\b/g, "extractor"], [/\bshel(f|ves)\b/g, "shelving"], [/\bdefibrillator\b/g, "aed"]];
function _stem(t){ return t.length < 4 || /(ss|us|is)$/.test(t) ? t : /(ch|sh|ss|x)es$/.test(t) ? t.slice(0, -2) : /[^aeiou]ies$/.test(t) ? t.slice(0, -3) + "y" : t.replace(/s$/, ""); }
const _toks = s => { let n = _norm(s); for(const [a, b] of _SAME_AS) n = n.replace(a, b); return n.split(" ").filter(t => t && !/^(a|an|the|of|for|and|with|on)$/.test(t)).map(_stem); };
function _near(a, b){           // one letter added, dropped, changed or swapped
  if(Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while(i < a.length && a[i] === b[i]) i++;
  const ra = a.slice(i), rb = b.slice(i);
  return ra.slice(1) === rb.slice(1) || ra === rb.slice(1) || ra.slice(1) === rb || (ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}
function matchIndex(assets){
  const list = assets.map(a => ({ a, name:[...new Set(_toks(String(a.label).replace(/\([^)]*\)/g, " ")))], all:new Set(_toks([a.label, a.short, a.make, a.model, a.subtype].join(" "))) }));
  const df = new Map(); for(const x of list) for(const t of x.all) df.set(t, (df.get(t) || 0) + 1);
  return { list, df, w:t => (/^\d$/.test(t) ? 0.3 : 1) * Math.log(1 + (list.length + 1) / (df.get(t) || 0.5)) };
}
function _queryToks(text, ix){
  const t = _toks(text), out = [];
  for(let i = 0; i < t.length; i++){
    if(i + 1 < t.length && ix.df.has(t[i] + t[i + 1])){ out.push(t[i] + t[i + 1]); i++; continue; }
    if(!ix.df.has(t[i]) && t[i].length > 5){ let k = 3; for(; k <= t[i].length - 3; k++) if(ix.df.has(t[i].slice(0, k)) && ix.df.has(t[i].slice(k))) break;
      if(k <= t[i].length - 3){ out.push(t[i].slice(0, k), t[i].slice(k)); continue; } }
    out.push(t[i]);
  }
  return [...new Set(out)];
}
function matchCandidates(row, assets, n, index){
  const ix = index || matchIndex(assets), q = _norm(row.item), mm = _norm([row.make, row.model].join(" "));
  const toks = _queryToks([row.item, row.make, row.model].join(" "), ix), W = toks.reduce((s, t) => s + ix.w(t), 0) || 1;
  const out = [];
  for(const { a, name, all } of ix.list){
    const L = _norm(a.label), S = _norm(a.short), I = _norm(a.id), MM = _norm([a.make, a.model].join(" "));
    let exact = 0;
    if(row.id && row.id === a.id) exact = 130;                          // a Library ID column names the item
    else if(mm && MM && mm === MM) exact = 120;
    else if(row.model && a.model && _norm(a.model).includes(_norm(row.model)) && (!row.make || _norm(a.make).includes(_norm(row.make)) || _norm(row.make).includes(_norm(a.make)))) exact = 105;
    else if(q && (q === L || q === I || (MM && q === MM) || (q === S && (!MM || MM.includes(S))))) exact = 100;
    const hit = new Map();
    for(const t of toks){ let best = 0, by = null;
      for(const u of all){ const v = t === u ? 1 : (t.length > 3 && u.length > 3 && (u.startsWith(t) || t.startsWith(u))) ? 0.8 : (t.length > 4 && u.length > 4 && !/\d/.test(t + u) && _near(t, u)) ? 0.8 : 0; if(v > best){ best = v; by = u; } }
      if(best) hit.set(by, best * ix.w(t) + (hit.get(by) || 0)); }
    const cover = [...hit.values()].reduce((x, y) => x + y, 0) / W;
    const nameW = name.reduce((s, t) => s + ix.w(t), 0) || 1, nameHit = name.reduce((s, t) => s + (hit.has(t) ? ix.w(t) : 0), 0) / nameW;
    let score = exact || Math.min(95, 100 * cover * (0.7 + 0.3 * nameHit));
    if(!exact && a.generic) score = Math.min(96, score + 1);            // the plain kind before a brand, when nothing names the brand
    if(score < 20) continue;
    // another maker's machine than the one named is only a stand-in
    const other = (row.make || row.model) && exact < 105 && exact !== 130;
    const level = other ? "check" : exact || (cover > 0.99 && nameHit > 0.99) ? "exact" : cover > 0.85 && score >= 65 ? "good" : "check";
    out.push({ asset:a, score, level });
  }
  return out.sort((x, y) => y.score - x.score || x.asset.label.length - y.asset.label.length).slice(0, n || 6);
}
const MATCH_MIN = 50;          // under this a line is taken as a new custom item
function matchAsset(row, assets){ const c = matchCandidates(row, assets, 1)[0]; return c && c.score >= MATCH_MIN ? c.asset : null; }
/* Add reviewed list lines. Each row: { room (name) or roomId, item, qty, make, model,
   asset (a library item) or custom:{ w, h, kind, docs } }. Without `asset` / `custom`
   the best match is used. Returns { added, matched, custom:[names], newRooms, items:[{ row, defs }] }. */
function importRows(rows){
  const libs = window.AssetLibrary ? AssetLibrary.libraries() : [];
  const assets = [].concat(...libs.map(l => l.assets)), out = { added:0, matched:0, custom:[], newRooms:0, items:[] };
  for(const r of rows){
    let lr = r.roomId ? room(r.roomId) : null;
    if(!lr && r.room){ lr = rooms().find(x => x.name.toLowerCase() === r.room.trim().toLowerCase()); if(!lr){ lr = addRoom(r.room); out.newRooms++; } }
    const a = r.custom ? null : r.asset || matchAsset(r, assets), defs = [];
    for(let k = 0; k < (r.qty || 1); k++){
      const d = a ? addAsset(a, lr && lr.id) : addCustom(r.item, lr && lr.id, r.custom);
      // the maker the list names, on an item with typical values
      if(d && (r.make || r.model) && !(a && a.make)){ d.library = d.library || {}; if(r.make) d.library.make = r.make; if(r.model) d.library.model = r.model; }
      defs.push(d); out.added++;
    }
    if(!a && defs.length){ const t = "t_" + defs[0].id; for(const d of defs) d.typeId = t; }      // the copies are one kind of item
    if(a) out.matched++; else out.custom.push(r.item);
    out.items.push({ row:r, asset:a, defs });
  }
  return out;
}

/* ---------------- asset list (table + CSV out) ---------------- */
function assetRows(){
  const rows = [];
  const inch = (d, k) => { const s = sizeFt(d); return +(s[k] * 12).toFixed(1); };
  for(const d of items()){
    const st = status(d), L = d.library || {}, sp = d.specs || {}, sf = surfaceOf(d);
    rows.push({ id:d.id, tag:d.tag || "", room:st.home ? st.home.name : "Not in a room", roomId:st.home ? st.home.id : "",
      item:d.label, make:L.make || (L.generic ? "Generic" : ""), model:L.model || "", qty:1,
      source:(() => { const s = window.AssetLibrary && AssetLibrary.sourceOf ? AssetLibrary.sourceOf(d) : null; return s ? (s.kind === "standard" ? "Standard" : s.kind === "custom" ? "Custom" : s.label) : ""; })(),
      wIn:inch(d, "w"), dIn:inch(d, "h"), weight:Number.isFinite(sp.weightLb) ? sp.weightLb : null, power:sp.power || "",
      noise:Number.isFinite(d.dba_active) ? d.dba_active : (d.variableAttrs && Number.isFinite(d.variableAttrs.noiseDb) ? d.variableAttrs.noiseDb : null),
      on:sf ? `${sf.tag ? sf.tag + " " : ""}${sf.label}` : "Floor",
      category:(L.category || d.elementClass || "tool"), cls:d.elementClass || "tool", furniture:d.elementClass === "furniture", safety:d.elementClass === "amenity",
      plan:{ placed:"Placed", wrong:"Other room", elsewhere:"Placed", toplace:"To place", noroom:"No room on plan", loose:"Not placed" }[st.state],
      planState:st.state, assetId:itemTypeKey(d) });
  }
  return rows;
}
// Merge identical rows (same room, asset, surface and plan status) into one with a quantity.
function mergeRows(rows){
  const out = [];
  for(const r of rows){
    const last = out[out.length - 1];
    if(last && last.roomId === r.roomId && last.assetId === r.assetId && last.on === r.on && last.planState === r.planState){
      last.qty++; last.tags.push(r.tag); continue; }
    out.push(Object.assign({}, r, { tags:[r.tag], item:labelBase(r.item) }));
  }
  for(const r of out) r.tag = r.tags.length > 1 ? `${r.tags[0]}…${r.tags[r.tags.length - 1].replace(/^.*-/, "")}` : r.tags[0];
  return out;
}
function assetCsv(rows){
  const q = v => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const head = ["Tag","Room","Item","Type ID","Make","Model","Source","Qty","Width (in)","Depth (in)","Weight (lb)","Power","Noise (dBA)","Sits on","On the plan"];
  return head.join(",") + "\n" + rows.map(r => [r.tags ? r.tags.join(" ") : r.tag, r.room, r.item, r.assetId, r.make, r.model, r.source, r.qty, r.wIn, r.dIn, r.weight, r.power, r.noise, r.on, r.plan].map(q).join(",")).join("\n") + "\n";
}

/* ---------------- summary for the Projects page ---------------- */
function summary(){
  const list = items();
  const off = list.filter(d => !placed(d)).length;
  return { rooms:rooms().length || planRooms().length, items:list.length, toPlace:off, wrong:list.filter(d => status(d).state === "wrong").length };
}

window.Boe = { COLORS, isItemDef, items, allItems, listedIn, placed, defById, stampNew, presetKeys,
  planRooms, planRoomById, planRoomAt, ftOf, sizeFt,
  rooms, room, roomByPlan, addRoom, renameRoom, onPlanRoomRenamed, deleteRoom, linkRoom, setNonEquip, isNonEquip, linkByNames, roomFromPlan,
  ensureTag, surfaceOf, status, reconcile, migrate,
  addAsset, addCustom, ridersOf, takeOff, moveToRoom, putOn, offSurface, deleteItem, removeFromAlt, copyToAlt, diff,
  afterPlace, resolveMove, autoMove, planPlacement, autoPlace,
  notices, parseCsv, parseList, matchAsset, matchCandidates, matchIndex, MATCH_MIN, importRows, assetRows, mergeRows, assetCsv, summary, esc };
})();
