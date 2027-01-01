/* ==================================================================
   WORKSTATIONS — a saved arrangement of ordinary items that is used,
   moved and duplicated as one: e.g. a sticker production bench = a table,
   a shelf above it, a cutter and a heat press on it, and a chair.
   Docs: docs/ARCHITECTURE.md › Workstations.

   Members stay real items (own tag, asset-list row, library version and
   simulation values). The workstation records only who belongs and where
   each sits relative to its ANCHOR (the main table or shelf).

     state.workstations[wsId] = { id, type, n, anchor }      one station
     state.wsTypes[type]      = { name, slots }              the shared pattern
       slots[slot] = { dx, dy, drot, w, h, src }             feet / degrees in the
                                                             anchor's frame; src = the
                                                             member last edited
     def.ws = { id:wsId, slot }                              on each member

   Copies of a station share its type. By default an edit to one station
   (moving a member, resizing, adding, removing, deleting) is captured into
   the type and applied to every other station of that type ("all copies").
   "Only this one" gives the station its own type (a variant).
   Stations on another floor plan pick up the pattern when that plan is shown.
   Positions are in feet on the floor plan shown (PlanSync.elements()).
   ================================================================== */
(function(){

const WS = () => state.workstations || (state.workstations = {});
const TY = () => state.wsTypes || (state.wsTypes = {});
const allDefs = () => typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs();
const defById = id => allDefs().find(d => d.id === id) || null;
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const els = () => (window.PlanSync ? PlanSync.elements() : []);
const elOf = id => els().find(e => e.id === id) || null;
const r3 = v => +(+v).toFixed(3);
const normDeg = a => +(((a % 360) + 360) % 360).toFixed(2);

function get(id){ return WS()[id] || null; }
function of(def){ def = typeof def === "string" ? defById(def) : def; return def && def.ws && WS()[def.ws.id] ? WS()[def.ws.id] : null; }
function typeOf(ws){ return ws ? TY()[ws.type] || null : null; }
function members(ws){ ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return []; return allDefs().filter(d => d.ws && d.ws.id === ws.id); }
function stations(type){ return Object.values(WS()).filter(w => w.type === type).sort((a, b) => a.n - b.n); }
function name(ws){ const t = typeOf(ws); return t ? `${t.name}${stations(ws.type).length > 1 ? " " + ws.n : ""}` : ""; }
function memberBySlot(ws, slot){ return members(ws).find(d => d.ws.slot === slot) || null; }

// The anchor: the biggest table / shelf / cart that isn't above anything, else the biggest item.
function pickAnchor(defs){
  const area = d => { const z = state.zones[d.id]; return z ? z.w * z.h : 0; };
  const surf = defs.filter(d => isSurfaceDef(d) && !isAboveDef(d) && !isChairDef(d));
  const pool = surf.length ? surf : defs.filter(d => !isChairDef(d));
  return (pool.length ? pool : defs).slice().sort((a, b) => area(b) - area(a))[0] || null;
}
// Local position of e in the frame of anchor a (feet, degrees).
function rel(a, e){
  const t = -(a.rot || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), dx = e.x - a.x, dy = e.y - a.y;
  return { dx:r3(dx * c - dy * s), dy:r3(dx * s + dy * c), drot:normDeg((e.rot || 0) - (a.rot || 0)), w:r3(e.w), h:r3(e.h) };
}
function abs(a, q){
  const t = (a.rot || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  return { x:r3(a.x + q.dx * c - q.dy * s), y:r3(a.y + q.dx * s + q.dy * c), rot:normDeg((a.rot || 0) + q.drot), w:q.w, h:q.h };
}

// Items on a table / shelf (benchtop items whose centre is on it) come with it.
function ridersOfDef(d){ return allDefs().filter(o => o !== d && typeof simSurfaceUnder === "function" && simSurfaceUnder(o) === d); }

// Chairs that sit at a station's tables (paired by side, js/state.js › simSeats).
function seatChairs(surfIds){
  if(typeof simSeats !== "function") return [];
  const ids = surfIds instanceof Set ? surfIds : new Set(surfIds);
  return simSeats().filter(s => ids.has(s.surface.id)).flatMap(s => s.chairs);
}
const pairedChairs = ws => seatChairs(members(ws).map(d => d.id));

/* Make a workstation from items, whatever sits on their tables and the chairs
   at them (a station is the table, what's on it and its seats). Returns the station. */
function create(defIds, nm){
  let defs = defIds.map(defById).filter(d => d && d.elementClass !== "structural" && state.zones[d.id] && state.zones[d.id].included !== false);
  for(const d of defs.slice()) for(const o of ridersOfDef(d)) if(!defs.includes(o)) defs.push(o);
  for(const c of seatChairs(defs.map(d => d.id))) if(!defs.includes(c)) defs.push(c);
  defs = defs.filter(d => !of(d));                                   // already in another station
  if(!defs.length) return null;
  const anchor = pickAnchor(defs);
  const type = uid("wst_"), id = uid("ws_");
  TY()[type] = { name:(nm || "").trim() || `${labelBase(anchor.label || "Workstation")} station`, slots:{}, chairsV:1 };
  WS()[id] = { id, type, n:1, anchor:anchor.id };
  let k = 1;
  for(const d of defs) d.ws = { id, slot: d === anchor ? "a" : "s" + (k++) };
  capture(WS()[id]);
  return WS()[id];
}

/* Record a station's arrangement as its type's pattern. */
function capture(ws){
  const a = elOf(ws.anchor), t = typeOf(ws); if(!a || !t) return false;
  const slots = {};
  for(const d of members(ws)){ const e = elOf(d.id); if(!e) continue; slots[d.ws.slot] = Object.assign(rel(a, e), { src:d.id }); }
  t.slots = slots; return true;
}

// Fields an edit to one station carries to its copies (besides position and size).
const COPY_FIELDS = ["typeId", "library", "subtype", "level", "benchtop", "surface", "variableAttrs", "zoneSpec", "operatorFootprints", "activityZones", "chair"];
function copyFields(src, dst, ws){
  for(const k of COPY_FIELDS){
    if(src[k] === undefined){ delete dst[k]; continue; }
    dst[k] = JSON.parse(JSON.stringify(src[k]));
  }
  // a chair paired by hand to a member of the source station → the same slot here
  if(dst.chair && dst.chair.pair && !["auto", "none"].includes(dst.chair.pair)){
    const p = defById(src.chair.pair), m = p && p.ws ? memberBySlot(ws, p.ws.slot) : null;
    if(m) dst.chair.pair = m.id;
  }
}

/* Lay a station out from its type's pattern: move / resize members, add the
   missing ones (copies of the source member), drop members whose slot is gone
   from the pattern (they stay on the plan, just not in the station). */
function apply(ws){
  const t = typeOf(ws); if(!t) return 0;
  const a = elOf(ws.anchor); if(!a) return 0;                    // on another floor plan
  matchChairs(ws, t, a);
  let n = 0;
  for(const d of members(ws)) if(!t.slots[d.ws.slot]){ delete d.ws; n++; }
  for(const [slot, q] of Object.entries(t.slots)){
    let d = memberBySlot(ws, slot);
    const src = defById(q.src), p = abs(a, q);
    if(!d){
      if(!src) continue;
      const id = PlanSync.placeDef(src.id, { x:p.x, y:p.y }, { w:p.w, h:p.h, rot:p.rot });
      d = id && defById(id); if(!d) continue;
      d.ws = { id:ws.id, slot }; n++;
    }
    if(src && src !== d) copyFields(src, d, ws);
    if(slot === "a"){ const e = elOf(d.id); if(e && (Math.abs(e.w - q.w) > 1e-3 || Math.abs(e.h - q.h) > 1e-3)){ PlanSync.writeElement({ id:d.id, x:e.x, y:e.y, w:q.w, h:q.h, rot:e.rot }); n++; } continue; }
    const e = elOf(d.id);
    if(!e || Math.abs(e.x - p.x) > 1e-3 || Math.abs(e.y - p.y) > 1e-3 || Math.abs((e.rot || 0) - p.rot) > 1e-2 || Math.abs(e.w - p.w) > 1e-3 || Math.abs(e.h - p.h) > 1e-3){
      PlanSync.writeElement({ id:d.id, x:p.x, y:p.y, w:p.w, h:p.h, rot:p.rot }); n++; }
    if(src && src !== d) copyFields(src, d, ws);                 // writeElement may fork a resized copy's type: match the source
  }
  return n;
}

/* A pattern's chair this station lacks: if a loose chair already sits at this
   station's table near that spot, it takes the slot (so laying the station out
   doesn't add a second chair beside the one already there). */
function matchChairs(ws, t, a){
  const want = Object.entries(t.slots).filter(([slot, q]) => !memberBySlot(ws, slot) && isChairDef(defById(q.src) || {}));
  if(!want.length) return 0;
  const loose = pairedChairs(ws).filter(c => !of(c)); let n = 0;
  for(const [slot, q] of want){
    const p = abs(a, q); let best = null, bd = 3;
    for(const c of loose){ const e = elOf(c.id); if(!e) continue; const dd = Math.hypot(e.x - p.x, e.y - p.y); if(dd < bd){ bd = dd; best = c; } }
    if(best){ best.ws = { id:ws.id, slot }; loose.splice(loose.indexOf(best), 1); n++; }
  }
  return n;
}
/* Stations made before chairs were members: the chairs at each station's tables
   join it (once per kind; copies match theirs by position, see matchChairs). */
function adoptChairs(ws){
  const t = typeOf(ws); if(!t || !elOf(ws.anchor)) return 0;
  const loose = pairedChairs(ws).filter(c => !of(c) && state.zones[c.id] && state.zones[c.id].included !== false);
  const used = new Set(Object.keys(t.slots || {}).concat(members(ws).map(d => d.ws.slot)));
  let k = 1; const next = () => { while(used.has("s" + k)) k++; used.add("s" + k); return "s" + k; };
  for(const c of loose) c.ws = { id:ws.id, slot:next() };
  t.chairsV = 1;
  if(!loose.length) return 0;
  capture(ws);
  for(const o of stations(ws.type)) if(o !== ws) apply(o);
  return loose.length;
}

/* After an edit to an item: if it is in a station, record that station's
   arrangement and lay out every other station of the same type. Returns the
   number of items changed elsewhere. */
function changed(defOrId){
  const ws = of(defOrId); if(!ws) return 0;
  tidy(ws); if(!get(ws.id)) return 0;
  if(!capture(ws)) return 0;
  let n = 0; for(const o of stations(ws.type)) if(o !== ws) n += apply(o);
  return n;
}
// The station follows its anchor (after the anchor was moved / turned in a panel).
function follow(defOrId){ const ws = of(defOrId); return ws ? apply(ws) : 0; }
// Every station on the floor plan shown takes its type's pattern (on load / plan switch).
function adoptAll(){ let n = 0; for(const ws of Object.values(WS())){ tidy(ws); const t = get(ws.id) && typeOf(ws); if(t && !t.chairsV && elOf(ws.anchor)) n += adoptChairs(ws); } return n; }
function applyAll(){ let n = adoptAll();
  for(const ws of Object.values(WS())){ tidy(ws); if(get(ws.id)) n += apply(ws); } return n; }

// A station whose anchor is gone gets a new one; an empty one is removed.
function tidy(ws){
  const m = members(ws);
  if(!m.length){ delete WS()[ws.id]; if(!stations(ws.type).length) delete TY()[ws.type]; return; }
  if(!m.some(d => d.id === ws.anchor)){
    // the new anchor takes slot "a"; the pattern is recorded again from this station
    const a = pickAnchor(m); ws.anchor = a.id; a.ws.slot = "a";
  }
}

/* Duplicate a station: copies of every member, offset by dx feet (default:
   just to the right of it). The copy is a station of the same type. */
function duplicate(ws, off){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return null;
  const list = members(ws).map(d => ({ d, e:elOf(d.id) })).filter(x => x.e);
  if(!list.length) return null;
  const bw = e => { const r = (e.rot || 0) * Math.PI / 180; return Math.abs(Math.cos(r)) * e.w + Math.abs(Math.sin(r)) * e.h; };
  const dx = off && Number.isFinite(off.dx) ? off.dx : r3(Math.max(...list.map(x => x.e.x + bw(x.e) / 2)) - Math.min(...list.map(x => x.e.x - bw(x.e) / 2)) + 0.5);
  const dy = off && Number.isFinite(off.dy) ? off.dy : 0;
  const id = uid("ws_"), n = Math.max(0, ...stations(ws.type).map(w => w.n)) + 1;
  const copy = { id, type:ws.type, n, anchor:null };
  WS()[id] = copy;
  const made = [];
  for(const { d, e } of list){
    const nid = PlanSync.placeDef(d.id, { x:e.x + dx, y:e.y + dy }, { w:e.w, h:e.h, rot:e.rot || 0 });
    const c = nid && defById(nid); if(!c) continue;
    c.ws = { id, slot:d.ws.slot }; made.push(c);
    if(d.id === ws.anchor) copy.anchor = c.id;
  }
  if(!copy.anchor){ const a = pickAnchor(made); if(!a){ delete WS()[id]; return null; } copy.anchor = a.id; }
  for(const c of made) if(c.chair && c.chair.pair && !["auto", "none"].includes(c.chair.pair)){
    const p = defById(c.chair.pair), m = p && p.ws ? memberBySlot(copy, p.ws.slot) : null; if(m) c.chair.pair = m.id; }
  return { ws:copy, made };
}

/* Add items to a station (all copies get them too, unless it is a variant of one). */
function addTo(ws, defIds){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return 0;
  let defs = defIds.map(defById).filter(d => d && !of(d) && d.elementClass !== "structural");
  for(const d of defs.slice()) for(const o of ridersOfDef(d)) if(!defs.includes(o) && !of(o)) defs.push(o);
  const used = new Set(Object.keys((typeOf(ws) || {}).slots || {}).concat(members(ws).map(d => d.ws.slot)));
  let k = 1; const next = () => { while(used.has("s" + k)) k++; used.add("s" + k); return "s" + k; };
  for(const d of defs) d.ws = { id:ws.id, slot:next() };
  if(defs.length) changed(ws.anchor);
  return defs.length;
}
/* Take one item out of its station, and the same item out of every copy (stations of one kind
   hold the same things). opts.dropTwins: the copies of it in the other stations are deleted
   (only this one stays, as a loose item); otherwise they stay on the plan as loose items. */
function removeFrom(def, opts){
  def = typeof def === "string" ? defById(def) : def; const ws = of(def); if(!ws) return 0;
  const slot = def.ws.slot; delete def.ws;
  if(slot === "a"){ tidy(ws); if(!get(ws.id)) return 1; }
  const t = typeOf(ws); if(t) delete t.slots[slot];
  let n = 1; for(const o of stations(ws.type)) if(o !== ws){ const m = memberBySlot(o, slot);
    if(m){ delete m.ws; n++; if(opts && opts.dropTwins && window.Boe) Boe.deleteItem(m.id); } tidy(o); }
  tidy(ws); if(get(ws.id)) changed(ws.anchor);
  return n;
}
/* The same member in every other station of the type (to delete them together). */
function twins(def){
  def = typeof def === "string" ? defById(def) : def; const ws = of(def); if(!ws) return [];
  return stations(ws.type).filter(o => o !== ws).map(o => memberBySlot(o, def.ws.slot)).filter(Boolean);
}
/* Make one station its own kind ("only this one"): later edits stay with it. */
function makeVariant(ws){
  ws = typeof ws === "string" ? get(ws) : ws; const t = typeOf(ws); if(!t) return null;
  if(stations(ws.type).length < 2) return ws;
  const type = uid("wst_");
  TY()[type] = { name:`${t.name} (variant)`, slots:JSON.parse(JSON.stringify(t.slots)), variantOf:ws.type };
  ws.type = type; ws.n = 1;
  capture(ws); return ws;
}
/* Join a variant back to another kind: it takes that kind's arrangement. */
function joinType(ws, type){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws || !TY()[type] || ws.type === type) return 0;
  const old = ws.type; ws.type = type; ws.n = Math.max(0, ...stations(type).filter(w => w !== ws).map(w => w.n)) + 1;
  if(!stations(old).length) delete TY()[old];
  return apply(ws);
}
/* Stations made one at a time are separate kinds even when they hold the same
   things. signature: the anchor's item type and the other members' item types;
   matching: stations of OTHER kinds with the same signature; groupSame: they
   join this station's kind (one row on the list, edits stay in step) and take
   its arrangement. */
const _key = d => typeof itemTypeKey === "function" ? itemTypeKey(d) : (d.typeId || d.label || d.id);
function signature(ws){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return "";
  const m = members(ws), a = m.find(d => d.ws.slot === "a"); if(!a) return "";
  return _key(a) + "|" + m.filter(d => d !== a).map(_key).sort().join(",");
}
function matching(ws){
  ws = typeof ws === "string" ? get(ws) : ws; const sig = signature(ws); if(!sig) return [];
  return Object.values(WS()).filter(o => o.type !== ws.type && signature(o) === sig);
}
function groupSame(ws){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return [];
  const base = members(ws).filter(d => d.ws.slot !== "a"), joined = [];
  for(const o of matching(ws)){
    // give o's members the slots of the same items here, so laying it out moves them (adds nothing)
    const free = members(o).filter(d => d.ws.slot !== "a");
    free.forEach(d => { d.ws.slot = "_" + d.ws.slot; });
    for(const b of base){ const i = free.findIndex(d => _key(d) === _key(b)); if(i >= 0){ free[i].ws.slot = b.ws.slot; free.splice(i, 1); } }
    joinType(o, ws.type); joined.push(o);
  }
  return joined;
}
function rename(ws, nm){ const t = typeOf(typeof ws === "string" ? get(ws) : ws); if(t && String(nm || "").trim()) t.name = String(nm).trim(); }
function ungroup(ws){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return 0;
  const m = members(ws); for(const d of m) delete d.ws;
  delete WS()[ws.id]; if(!stations(ws.type).length) delete TY()[ws.type];
  return m.length;
}
/* Turn a whole station about its anchor's centre. */
function rotate(ws, deg){
  ws = typeof ws === "string" ? get(ws) : ws; if(!ws) return false;
  const a = elOf(ws.anchor); if(!a) return false;
  PlanSync.writeElement({ id:a.id, x:a.x, y:a.y, w:a.w, h:a.h, rot:normDeg((a.rot || 0) + deg) });
  apply(ws); return true;
}
// Seats at a station: chairs paired with one of its surfaces.
function seats(ws){
  const m = new Set(members(ws).map(d => d.id));
  return typeof simSeats === "function" ? simSeats().filter(s => m.has(s.surface.id)).reduce((n, s) => n + s.chairs.length, 0) : 0;
}

/* KITS: a station saved to a library (AssetLibrary › saveKitToMyLibrary /
   saveKitToStandard) and placed from it. Members from a library are referenced
   by id; the others are kept inline (a standard kit may reference only
   standard items). The station's type remembers the kit (type.kit = {library, id}),
   so placing the same kit again makes another copy of the same kind. */
function toKit(ws, opts){
  ws = typeof ws === "string" ? get(ws) : ws; const t = typeOf(ws); if(!t || !window.AssetLibrary) return null;
  capture(ws);
  const std = !!(opts && opts.standard), out = [], mem = members(ws);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for(const [slot, q] of Object.entries(t.slots)){
    const d = mem.find(m => m.ws.slot === slot); if(!d) continue;
    const L = d.library || {}, m = { slot };
    if(slot === "a") m.anchor = true;
    const inStd = L.assetId && AssetLibrary.findStandard(L.assetId) && (!L.library || L.library === AssetLibrary.STD_NAME);
    if(inStd) m.ref = { id:L.assetId };
    else if(!std && L.assetId && L.library) m.ref = { id:L.assetId, library:L.library };
    if(!m.ref || !std){ const a = AssetLibrary.defToAsset(d); delete a._libraryName; a.kind = "space-asset"; a.version = 1; a.label = itemBaseName(d); if(!m.ref) m.asset = a; }
    if(m.ref && m.asset) delete m.asset;
    Object.assign(m, { dx:q.dx, dy:q.dy, drot:q.drot, w:q.w, h:q.h });
    if(d.level) m.level = d.level;
    if(d.chair){ m.chair = JSON.parse(JSON.stringify(d.chair)); if(m.chair.pair && !["auto", "none"].includes(m.chair.pair)){ const p = mem.find(o => o.id === m.chair.pair); delete m.chair.pair; if(p) m.chair.pairSlot = p.ws.slot; } }
    const r = q.drot * Math.PI / 180, ex = (Math.abs(Math.cos(r)) * q.w + Math.abs(Math.sin(r)) * q.h) / 2, ey = (Math.abs(Math.sin(r)) * q.w + Math.abs(Math.cos(r)) * q.h) / 2;
    x1 = Math.min(x1, q.dx - ex); x2 = Math.max(x2, q.dx + ex); y1 = Math.min(y1, q.dy - ey); y2 = Math.max(y2, q.dy + ey);
    out.push(m);
  }
  if(!out.length) return null;
  const kit = { kind:"space-kit", version:1, label:t.name, widthFt:+(x2 - x1).toFixed(2), depthFt:+(y2 - y1).toFixed(2), members:out,
                description:(opts && opts.description) || `${out.length} items: ${mem.map(d => itemBaseName(d)).join(", ")}.` };
  if(t.kit && (t.kit.library === AssetLibrary.STD_NAME) === std) kit.id = t.kit.id;      // saving again → its next version
  return kit;
}
/* Place a kit with its anchor at pt (feet). Returns { ws, made, missing }. */
function placeKit(kit, pt){
  if(!kit || !Array.isArray(kit.members) || !window.AssetLibrary || !window.PlanSync) return null;
  const libName = kit._libraryName || AssetLibrary.STD_NAME;
  let type = Object.keys(TY()).find(k => TY()[k].kit && TY()[k].kit.id === kit.id && TY()[k].kit.library === libName && !TY()[k].variantOf);
  const id = uid("ws_");
  if(!type){ type = uid("wst_"); TY()[type] = { name:kit.label || "Workstation", slots:{}, kit:{ library:libName, id:kit.id } }; }
  const ws = { id, type, n:Math.max(0, ...stations(type).map(w => w.n)) + 1, anchor:null };
  WS()[id] = ws;
  const made = [], missing = [];
  const anchor = kit.members.find(m => m.anchor) || kit.members[0];
  const order = [anchor].concat(kit.members.filter(m => m !== anchor));
  const a0 = { x:pt.x, y:pt.y, rot:0 };
  for(const m of order){
    const asset = AssetLibrary.kitMemberAsset(m, kit);
    if(!asset){ missing.push((m.ref && m.ref.id) || m.slot); continue; }
    const def = AssetLibrary.addToProject(asset);
    if(!m.ref && def.library){ delete def.library.assetId; delete def.library.library; delete def.library.rev; }   // an inline item is custom
    if(m.level) def.level = m.level; else delete def.level;
    const p = m === anchor ? { x:pt.x, y:pt.y, rot:0, w:m.w, h:m.h } : abs(a0, m);
    const pid = PlanSync.placeDef(def.id, { x:p.x, y:p.y }, { w:p.w || m.w, h:p.h || m.h, rot:p.rot || 0 });
    const d = pid && defById(pid); if(!d) continue;
    d.ws = { id, slot:m.slot === "a" || m === anchor ? "a" : m.slot };
    if(m.chair) d.chair = JSON.parse(JSON.stringify(m.chair));
    if(m === anchor) ws.anchor = d.id;
    made.push(d);
  }
  for(const d of made) if(d.chair && d.chair.pairSlot){ const p = made.find(o => o.ws.slot === d.chair.pairSlot); delete d.chair.pairSlot; if(p) d.chair.pair = p.id; if(!Object.keys(d.chair).length) delete d.chair; }
  if(!ws.anchor){ const a = pickAnchor(made); if(!a){ delete WS()[id]; if(!stations(type).length) delete TY()[type]; return null; } ws.anchor = a.id; a.ws.slot = "a"; }
  if(stations(type).length > 1) apply(ws); else capture(ws);   // a second copy matches the first
  return { ws, made, missing };
}
// After saving: the station's type is that kit.
function linkKit(ws, libName, id){ const t = typeOf(typeof ws === "string" ? get(ws) : ws); if(t) t.kit = { library:libName, id }; }

window.Workstations = { toKit, placeKit, linkKit, get, of, typeOf, members, stations, name, create, capture, apply, applyAll, changed, follow,
                        duplicate, addTo, removeFrom, twins, makeVariant, joinType, signature, matching, groupSame, rename, ungroup, rotate, seats, tidy, pairedChairs, adoptChairs, adoptAll };
})();
