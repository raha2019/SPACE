"use strict";
/* ==================================================================
   PROJECT VIEWS — the Equipment list, Rooms and Asset list pages.
   They read and edit the equipment list through window.Boe (js/boe.js);
   the Layout & analysis page is the app's existing workspace.
   ================================================================== */
(function(){

const esc = s => String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const U = { view:null, sel:null, collapsed:{}, q:"", show:"all", libQ:"", libCat:"all", libTab:"std", open:{}, compare:"", startHint:null,
            toast:null, group:"room", incFurn:true, incSafety:true, onlyOff:false };
let _toastTimer = null;
const $ = id => document.getElementById(id);
const root = () => $("pvRoot");

/* ---------------- shared helpers ---------------- */
function changed(opts){
  opts = opts || {};
  if(typeof evaluate === "function") evaluate();
  if(typeof saveAppState === "function") saveAppState();
  if(opts.sync && window.PlanSync) PlanSync.sync({ render:false });
  refresh();
}
function undoPoint(){
  const fp = window.Plans ? Plans.activeId() : null;
  const s = JSON.stringify({ store:window.PlanSync ? PlanSync.storeSnapshot() : null, boe:state.boe || null, zd:ZONE_DEFS });
  return () => {
    // the snapshot's frame / scale belong to the floor plan shown when it was taken
    if(fp && window.Plans && Plans.activeId() !== fp && Plans.get(fp)) Plans.switchTo(fp, { quiet:true });
    const o = JSON.parse(s); if(o.store && window.PlanSync) PlanSync.storeRestore(o.store); state.boe = o.boe; ZONE_DEFS.splice(0, ZONE_DEFS.length, ...o.zd); changed({ sync:true });
    if(window.Plans) Plans.renderPicker();
  };
}
function toast(msg, undo){
  U.toast = { msg, undo };
  clearTimeout(_toastTimer); _toastTimer = setTimeout(() => { U.toast = null; const t = $("pvToast"); if(t) t.remove(); }, undo ? 9000 : 5000);
  drawToast();
}
function drawToast(){
  let t = $("pvToast"); if(t) t.remove();
  if(!U.toast) return;
  t = document.createElement("div"); t.id = "pvToast"; t.className = "pv-toast"; t.setAttribute("role", "status");
  t.innerHTML = `<span>${U.toast.msg}</span>${U.toast.undo ? `<button type="button" id="pvToastUndo">Undo</button>` : ""}<button type="button" class="x" aria-label="Dismiss">×</button>`;
  document.body.appendChild(t);
  const u = $("pvToastUndo"); if(u) u.addEventListener("click", () => { const f = U.toast && U.toast.undo; U.toast = null; t.remove(); if(f) f(); });
  t.querySelector(".x").addEventListener("click", () => { U.toast = null; t.remove(); });
}
function libs(){ return window.AssetLibrary ? AssetLibrary.libraries() : []; }
function stdLib(){ return libs().find(l => l.builtIn) || null; }
function assetByKey(k){ const [li, ai] = String(k).split(":").map(Number); const l = libs()[li]; return l ? l.assets[ai] : null; }
const fmt = v => +(+v).toFixed(1);
function kindOf(d){ return typeof isChairDef === "function" && isChairDef(d) ? "chair" : typeof isSurfaceDef === "function" && isSurfaceDef(d) ? "surface"
  : typeof isFurnitureDef === "function" && isFurnitureDef(d) ? "furn" : d.elementClass === "amenity" ? "safety" : "tool"; }
function makeModel(d){ const L = d.library || {}; if(L.make) return `${L.make}${L.model ? " · " + L.model : ""}`;
  if(typeof isFurnitureDef === "function" && isFurnitureDef(d)) return ((FURNITURE_TYPES[d.subtype] || {}).label || "Furniture");
  if(L.notInLibrary) return "Not in the library"; return d.elementClass === "amenity" ? "Safety" : "Generic"; }
function sizeTxt(d){ const s = Boe.sizeFt(d); return `${fmt(s.w)} × ${fmt(s.h)} ft`; }
function stText(d){
  const st = Boe.status(d);
  switch(st.state){
    case "placed":    return st.home ? ["Placed", "good"] : [`On the plan in ${st.where}`, "good"];
    case "wrong":     return [`In ${st.where} on the plan`, "bad"];
    case "elsewhere": return [`On the plan in ${st.where}`, "warn"];
    case "toplace":   return ["To place", "warn"];
    case "noroom":    return ["Room not on plan", "mute"];
    default:          return ["Not on the plan", "mute"];
  }
}
function openPlanAt(id, kind){
  location.hash = "#/layout";
  if(typeof openLayoutEngine === "function") openLayoutEngine(id ? { focus:{ kind:kind || "element", id } } : {});
}
// Standard-library items carry no tag; custom ones and My-library ones are marked.
// Where an item comes from (standard library, My library, custom): in the name's tooltip, not a tag on every row.
function srcTitle(d){ const s = window.AssetLibrary && AssetLibrary.sourceOf ? AssetLibrary.sourceOf(d) : null;
  return s ? (s.kind === "custom" ? "Custom item (not from a library)" : s.kind === "mine" ? "From My library" : s.label || "From the standard library") : ""; }
// The one tag a row carries: the workstation it belongs to.
let _inWsRows = false;   // rows listed under their workstation don't repeat its name
function wsTag(d){ const W = window.Workstations, ws = W && W.of(d);
  return ws && !_inWsRows ? `<i class="src-tag ws" title="Part of the workstation ${esc(W.name(ws))}">⬡ ${esc(W.name(ws))}</i>` : ""; }
function presetName(k){ return (PRESETS[k] && PRESETS[k].name) || k; }

/* ---------------- popover menu ---------------- */
function openMenu(anchor, items){
  closeMenu();
  const m = document.createElement("div"); m.id = "pvMenu"; m.className = "pv-menu"; m.setAttribute("role", "menu");
  m.innerHTML = items.map((it, i) => it.head ? `<div class="pv-menu-h">${esc(it.head)}</div>` : it.sep ? `<hr>` :
    `<button type="button" role="menuitem" data-i="${i}" class="${it.danger ? "danger" : ""}${it.on ? " on" : ""}" ${it.disabled ? "disabled" : ""}>${esc(it.label)}</button>`).join("");
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + window.scrollX + "px";
  m.style.top = (r.bottom + mh + 8 > window.innerHeight ? r.top - mh - 4 : r.bottom + 4) + window.scrollY + "px";
  m.addEventListener("click", e => { const b = e.target.closest("button[data-i]"); if(!b) return; const it = items[+b.dataset.i]; closeMenu(); if(it && it.act) it.act(); });
  const f = m.querySelector("button:not([disabled])"); if(f) f.focus();
  setTimeout(() => document.addEventListener("pointerdown", _menuAway, true), 0);
  m.addEventListener("keydown", e => { if(e.key === "Escape"){ closeMenu(); anchor.focus(); } });
}
function _menuAway(e){ const m = $("pvMenu"); if(m && !m.contains(e.target)) closeMenu(); }
function closeMenu(){ const m = $("pvMenu"); if(m) m.remove(); document.removeEventListener("pointerdown", _menuAway, true); }

/* =========================== EQUIPMENT =========================== */
const inWs = d => !!(window.Workstations && Workstations.of(d));
function groupKey(d){ return [itemTypeKey(d), Boe.status(d).state].join("|"); }
// Top-level items of a room and their children (items on a table / shelf).
function tree(list){
  const ids = new Set(list.map(d => d.id));
  const parent = d => { const s = Boe.surfaceOf(d); return s && ids.has(s.id) ? s : null; };
  const kids = {}; const top = [];
  for(const d of list){ const p = parent(d); if(p) (kids[p.id] = kids[p.id] || []).push(d); else top.push(d); }
  return { top, kids };
}
function groups(defs, kids){
  const out = [];
  for(const d of defs){
    const key = (kids && kids[d.id] && kids[d.id].length) ? "u|" + d.id : groupKey(d);
    const g = out.find(x => x.key === key);
    if(g && !key.startsWith("u|")) g.defs.push(d); else out.push({ key, defs:[d] });
  }
  return out;
}
function matchQ(d){
  const q = U.q.trim().toLowerCase(); if(!q) return true;
  const L = d.library || {};
  return [d.label, d.tag, L.make, L.model, d.short].join(" ").toLowerCase().includes(q);
}
function matchShow(d){
  if(U.show === "all") return true;
  const s = Boe.status(d).state;
  if(U.show === "toplace") return !Boe.placed(d);
  if(U.show === "wrong") return s === "wrong" || s === "elsewhere";
  if(U.show === "placed") return Boe.placed(d);
  return true;
}
function rowHtml(defs, lvl, kids, roomId){
  const d = defs[0], n = defs.length, kind = kindOf(d), isSurf = kind === "surface";
  const children = (kids && kids[d.id]) || [];
  const key = "g:" + defs.map(x => x.id).join(",");
  const open = !!U.open[key];
  let st;
  if(n === 1) st = stText(d);
  else { const p = defs.filter(Boe.placed).length; const same = defs.every(x => Boe.status(x).state === Boe.status(d).state);
    st = same ? stText(d) : [`${p} of ${n} placed`, p ? "warn" : "mute"]; }
  const subs = [];
  const tags = defs.map(x => x.tag).filter(Boolean);
  if(tags.length) subs.push(tags.length > 1 ? `${tags[0]}…${String(tags[tags.length - 1]).replace(/^.*-/, "")}` : tags[0]);
  if(isSurf){ const on = children.length; subs.push(on ? `${on} item${on > 1 ? "s" : ""} on it` : "nothing on it yet");
  }
  const fl = d.variableAttrs && d.variableAttrs.flammability;
  if(typeof isFurnitureDef === "function" && isFurnitureDef(d) && fl >= 2) subs.push(fl >= 3 ? "stored: flammable liquids" : "stored: combustible stock");
  if(n === 1 && d.benchtop && !Boe.placed(d) && !d.boeOn) subs.push("benchtop: drag it onto a table");
  const warnSub = isFurnitureDef && typeof isFurnitureDef === "function" && isFurnitureDef(d) && fl >= 2;
  let h = `<div class="bq-row lvl${lvl}${isSurf ? " surf" : ""}" draggable="true" data-ids="${esc(defs.map(x => x.id).join(","))}"${isSurf && n === 1 ? ` data-surface="${esc(d.id)}"` : ""}>
    <span class="bq-grip" aria-hidden="true">⋮⋮</span>
    <span class="bq-name">${lvl ? `<i class="bq-elbow" aria-hidden="true"></i>` : ""}${n > 1 ? `<button type="button" class="bq-exp" data-exp="${esc(key)}" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} each ${esc(d.label)}">${open ? "▾" : "▸"}</button>` : ""}<i class="bq-glyph k-${kind}" aria-hidden="true"></i>
      <span class="bq-nm"><span class="bq-nm-top"><b title="${esc(srcTitle(d))}">${esc(n > 1 ? labelBase(d.label) : d.label)}</b>${wsTag(d)}</span>${subs.length ? `<small class="${warnSub ? "warn" : ""}">${esc(subs.join(" · "))}</small>` : ""}</span></span>
    <span class="bq-model">${esc(makeModel(d))}</span>
    <span class="bq-qty">${n}</span>
    <span class="bq-size">${esc(sizeTxt(d))}</span>
    <span class="bq-st ${st[1]}"><i aria-hidden="true"></i>${esc(st[0])}</span>
    <button type="button" class="bq-more" data-imenu="${esc(defs.map(x => x.id).join(","))}" aria-label="Actions for ${esc(d.label)}">···</button>
  </div>`;
  if(n > 1 && open) for(const x of defs) h += rowHtml([x], lvl + 1, kids, roomId);
  if(n === 1 && children.length) for(const g of groups(children, kids)) h += rowHtml(g.defs, lvl + 1, kids, roomId);
  if(n === 1 && isSurf && !children.length && lvl === 0) h += `<div class="bq-empty-surf" data-surface="${esc(d.id)}"><span>Drop benchtop items here</span></div>`;
  return h;
}
// WORKSTATIONS on the list: one row per kind ("Sticker production bench ×2"),
// opening into each station and then its items (js/workstations.js).
function wsRows(defs, kids, roomId){
  const W = window.Workstations; if(!W || !defs.length) return "";
  const byType = new Map();
  for(const d of defs){ const ws = W.of(d); if(!byType.has(ws.type)) byType.set(ws.type, new Map()); const m = byType.get(ws.type); if(!m.has(ws.id)) m.set(ws.id, []); m.get(ws.id).push(d); }
  const all = list => list.flatMap(d => [d].concat(kidsOf(d, kids)));
  const st = list => { const a = all(list), p = a.filter(Boe.placed).length; return p === a.length ? ["On the plan", "good"] : [`${p} of ${a.length} placed`, p ? "warn" : "mute"]; };
  const row = (lvl, key, open, label, sub, qty, s, ids, menu) => `<div class="bq-row lvl${lvl} ws" data-ids="${esc(ids.join(","))}">
    <span class="bq-grip" aria-hidden="true"></span>
    <span class="bq-name">${lvl ? `<i class="bq-elbow" aria-hidden="true"></i>` : ""}<button type="button" class="bq-exp" data-exp="${esc(key)}" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} ${esc(label)}">${open ? "▾" : "▸"}</button><i class="bq-glyph k-ws" aria-hidden="true"></i>
      <span class="bq-nm"><span class="bq-nm-top"><b>${esc(label)}</b><span class="src-tag ws">⬡ Workstation</span></span><small>${esc(sub)}</small></span></span>
    <span class="bq-model"></span><span class="bq-qty">${qty}</span><span class="bq-size"></span>
    <span class="bq-st ${s[1]}"><i aria-hidden="true"></i>${esc(s[0])}</span><button type="button" class="bq-more" data-wsmenu="${esc(menu)}" aria-label="Actions for ${esc(label)}">···</button></div>`;
  let h = "";
  _inWsRows = true;
  for(const [type, stns] of byType){
    const t = state.wsTypes[type] || { name:"Workstation" }, key = "ws:" + type, open = !!U.open[key], lists = [...stns.values()];
    const each = all(lists[0]).length, seats = W.seats(W.get([...stns.keys()][0])), same = W.matching ? W.matching(W.get([...stns.keys()][0])).length : 0;
    h += row(0, key, open, t.name, `${stns.size > 1 ? stns.size + " stations · " : ""}${each} item${each === 1 ? "" : "s"}${stns.size > 1 ? " each" : ""}${seats ? ` · ${seats} seat${seats > 1 ? "s" : ""}${stns.size > 1 ? " each" : ""}` : ""}${same ? ` · same items as ${same} other${same > 1 ? "s" : ""} (··· › Group)` : ""}`,
             stns.size, st(lists.flat()), all(lists.flat()).map(d => d.id), stns.size > 1 ? "type:" + type : "ws:" + [...stns.keys()][0]);
    if(!open) continue;
    for(const [id, list] of stns){
      const ws = W.get(id);
      if(stns.size > 1){ const k2 = "ws:" + id, o2 = !!U.open[k2];
        h += row(1, k2, o2, W.name(ws), `${all(list).length} items`, 1, st(list), all(list).map(d => d.id), "ws:" + id);
        if(!o2) continue; }
      for(const g of groups(list, kids)) h += rowHtml(g.defs, stns.size > 1 ? 2 : 1, kids, roomId);
    }
  }
  _inWsRows = false;
  return h;
}
function kidsOf(d, kids){ const k = (kids && kids[d.id]) || []; return k.flatMap(x => [x].concat(kidsOf(x, kids))); }
function roomCard(r, list){
  const closed = !!U.collapsed[r ? r.id : "_none"];
  const shown = list.filter(d => matchQ(d) && matchShow(d));
  const off = list.filter(d => !Boe.placed(d)).length, wrong = list.filter(d => Boe.status(d).state === "wrong").length;
  const pr = r && r.planRoom && Boe.planRoomById(r.planRoom);
  const fpTxt = pr && window.Plans && Plans.multi() ? ` · ${esc(pr.fpName)}` : "";   // which floor plan it is drawn on
  const pill = !r ? "" : pr ? `<button type="button" class="bq-pill" data-linkmenu="${esc(r.id)}" title="Linked to a room drawn on the plan. Click to change.">⛓ On the plan${fpTxt} · ${Math.round(pr.area)} sq ft${typeof occText === "function" ? " · " + occText(pr.area, pr) : ""}</button>`
    : `<button type="button" class="bq-pill warn" data-linkmenu="${esc(r.id)}" title="Pick the room drawn on the plan that this list room is">Not on the plan · Link…</button>`;
  const summary = `${list.length} item${list.length === 1 ? "" : "s"}${off ? ` · ${off} to place` : list.length ? " · all placed" : ""}${wrong ? ` · ${wrong} in another room` : ""}`;
  const t = tree(shown);
  const body = closed ? "" : (!r && !list.length) ? "" : `<div class="bq-scroll"><div class="bq-table">
      <div class="bq-head" aria-hidden="true"><span></span><span>Item</span><span>Make · model</span><span>Qty</span><span>Footprint</span><span>On the plan</span><span></span></div>
      ${(wsRows(t.top.filter(inWs), t.kids, r && r.id) + groups(t.top.filter(d => !inWs(d)), t.kids).map(g => rowHtml(g.defs, 0, t.kids, r && r.id)).join("")) || `<div class="bq-none">${list.length ? "Nothing matches the filter." : r ? "No equipment yet. Drag items in from the library, or type below." : "Everything is in a room."}</div>`}
      <div class="bq-add"><span aria-hidden="true">＋</span><label class="sr" for="bqAdd_${esc(r ? r.id : "none")}">Add an item to ${esc(r ? r.name : "Not in a room")}</label>
        <input id="bqAdd_${esc(r ? r.id : "none")}" data-addto="${esc(r ? r.id : "")}" list="bqLibNames" placeholder="Type to add, e.g. drill press" autocomplete="off"></div>
    </div></div>`;
  return `<section class="bq-room${r && U.sel === r.id ? " sel" : ""}${r ? "" : " none"}" data-room="${esc(r ? r.id : "")}" aria-label="${esc(r ? r.name : "Not in a room")}">
    <div class="bq-rhead">
      <button type="button" class="bq-chev" data-tog="${esc(r ? r.id : "_none")}" aria-expanded="${!closed}" aria-label="${closed ? "Show" : "Hide"} ${esc(r ? r.name : "Not in a room")}">${closed ? "▸" : "▾"}</button>
      ${r ? `<i class="bq-sw" style="background:${esc(r.color)}" aria-hidden="true"></i>` : ""}
      ${r ? `<h2><button type="button" class="bq-rname" data-ren="${esc(r.id)}" title="Rename">${esc(r.name)}</button></h2>` : `<h2>Not in a room</h2><span class="bq-hint">On the plan outside every linked room, or kept in storage. Still on the asset list.</span>`}
      ${pill}<span class="spacer"></span><span class="bq-sum">${esc(summary)}</span>
      ${r && pr && off ? `<button type="button" class="btn sm" data-auto="${esc(r.id)}" title="Pack this room's items that aren't on the plan into ${esc(pr.name)}">Place ${off} automatically</button>` : ""}
      ${r ? `<button type="button" class="bq-more" data-rmenu="${esc(r.id)}" aria-label="More for ${esc(r.name)}">···</button>` : ""}
    </div>${body}</section>`;
}
function libraryAside(){
  const L = stdLib(), mine = libs().filter(l => !l.builtIn);
  const q = U.libQ.trim().toLowerCase();
  let h = `<aside class="bq-lib" aria-label="Library"><div class="bq-lib-top">
    <div class="bq-lib-row"><h2>Library</h2><a href="#/library" title="Versions, datasheets and changes">Manage</a><div class="seg" role="tablist" aria-label="Library source">
      <button type="button" role="tab" data-libtab="std" aria-selected="${U.libTab === "std"}" class="${U.libTab === "std" ? "on" : ""}">Standard · ${L ? L.assets.length : "…"}</button>
      <button type="button" role="tab" data-libtab="mine" aria-selected="${U.libTab === "mine"}" class="${U.libTab === "mine" ? "on" : ""}">Imported · ${mine.reduce((n, l) => n + l.assets.length, 0)}</button></div></div>
    <div class="bq-lib-filters"><input type="search" id="bqLibQ" placeholder="Search make, model or type" aria-label="Search the library" value="${esc(U.libQ)}">${U.libTab === "std" && L ? `<select id="bqLibCat" aria-label="Category"><option value="all">All categories</option>${(L.categories || []).map(c => `<option value="${esc(c.id)}" ${U.libCat === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>` : ""}</div>`;
  const tgt = Boe.room(U.sel);
  h += `<p class="bq-lib-hint">Drag onto a room or a table. <b>＋</b> adds to ${tgt ? `<b class="acc">${esc(tgt.name)}</b>` : "<b>Not in a room</b> (click a room first)"}.</p></div><div class="bq-lib-list">`;
  const ls = U.libTab === "std" ? (L ? [L] : []) : mine;
  if(!ls.length) h += `<div class="bq-none">${U.libTab === "std" ? (window.AssetLibrary && AssetLibrary.starterError() ? "The standard library couldn't load." : "Loading the library…") : "No imported libraries. Import one in Edit plan → Library."}</div>`;
  for(const lib of ls){
    const li = libs().indexOf(lib), cats = Object.fromEntries((lib.categories || []).map(c => [c.id, c.label])), byCat = {};
    lib.assets.forEach((a, ai) => {
      if(U.libTab === "std" && U.libCat !== "all" && a.category !== U.libCat) return;
      if(q && ![a.label, a.short, a.make, a.model, a.category, cats[a.category]].join(" ").toLowerCase().includes(q)) return;
      (byCat[a.category || "other"] = byCat[a.category || "other"] || []).push([a, ai]);
    });
    for(const k of Object.keys(byCat)){
      h += `<div class="bq-lib-h">${esc(cats[k] || k)}</div>`;
      for(const [a, ai] of byCat[k]){
        const meta = [`${fmt(a.widthFt)} × ${fmt(a.depthFt)} ft`];
        if(Number.isFinite(a.noiseDba) && a.elementClass === "tool") meta.push(`${a.noiseDba} dBA`);
        if(a.benchtop) meta.push("benchtop"); if(a.surface || (a.elementClass === "furniture" && ["table","shelf","cart"].includes(a.subtype))) meta.push("holds items");
        h += `<div class="bq-asset" draggable="true" data-asset="${li}:${ai}"><span class="bq-grip" aria-hidden="true">⋮⋮</span><i class="bq-glyph k-${a.elementClass === "furniture" ? (a.subtype === "chair" ? "chair" : "surface") : a.elementClass === "amenity" ? "safety" : "tool"}" aria-hidden="true"></i>
          <span class="bq-nm"><b>${esc(a.label)}</b><small>${esc(meta.join(" · "))}</small></span>
          <button type="button" class="bq-plus" data-addasset="${li}:${ai}" aria-label="Add ${esc(a.label)} to ${esc(tgt ? tgt.name : "Not in a room")}">＋</button></div>`;
      }
    }
  }
  h += `</div><div class="bq-lib-foot"><button type="button" class="btn" id="bqCustom">Custom item…</button><button type="button" class="btn" id="bqCsv">Import list…</button></div></aside>`;
  return h;
}
function equipmentHtml(){
  if(window.Workstations && Workstations.adoptAll) try { if(Workstations.adoptAll() && typeof saveAppState === "function") saveAppState(); } catch(e){ console.warn("[equipment] adding chairs to workstations failed.", e); }
  const rs = Boe.rooms(), list = Boe.items();
  const placedN = list.filter(Boe.placed).length, wrongN = list.filter(d => Boe.status(d).state === "wrong").length;
  const unlinkedPlan = Boe.planRooms().filter(pr => !Boe.roomByPlan(pr.id) && !Boe.isNonEquip(pr.id));
  const unlinkedList = rs.filter(r => !r.planRoom);
  const keys = Object.keys(PRESETS);
  let h = `<div class="pv-page bq">
    <div class="pv-main">
      <div class="pv-titlebar"><div class="pv-title"><h1>Equipment</h1>
        <p class="pv-sub">What goes in each room. <b>${rs.length}</b> room${rs.length === 1 ? "" : "s"} · <b>${list.length}</b> item${list.length === 1 ? "" : "s"} · ${list.length - placedN ? `<b class="warn">${list.length - placedN}</b> not on the plan yet` : list.length ? "all on the plan" : "nothing listed yet"}${wrongN ? ` · <b class="bad">${wrongN}</b> in another room` : ""}</p></div></div>
      <div class="pv-toolbar">
        <button type="button" class="btn acc" id="bqAddRoom">＋ Add room</button>
        <button type="button" class="btn acc" id="bqList">Import list…</button>
        <input type="search" id="bqQ" placeholder="Filter items in all rooms" aria-label="Filter items" value="${esc(U.q)}">
        <label class="pv-lbl">Show <select id="bqShow">${[["all","Everything"],["toplace","Not on the plan"],["wrong","In another room"],["placed","On the plan"]].map(([v, t]) => `<option value="${v}" ${U.show === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <span class="spacer"></span>
        ${keys.length > 1 ? `<button type="button" class="link" id="bqCmpBtn" aria-expanded="${!!U.showCmp}">${U.showCmp ? "Hide comparison" : "Compare layouts"}</button>` : ""}
        <button type="button" class="link" id="bqExpand">${rs.every(r => U.collapsed[r.id]) ? "Expand all" : "Collapse all"}</button>
        <a class="btn" href="#/assets">Asset list</a>
      </div>`;
  if(window.LibraryManager) h += LibraryManager.bannerHtml();
  if(U.startHint === "image") h += `<div class="pv-banner acc"><span>Start by adding your floor plan: pick the image, set its scale, then trace the rooms in Edit plan.</span><button type="button" class="btn primary" id="bqStartImg">Choose a floor-plan image…</button><button type="button" class="link" data-hint-x>Later</button></div>`;
  if(U.startHint === "csv") h += `<div class="pv-banner acc"><span>Start from your equipment list: paste it or open a file, and each tool is matched to the library.</span><button type="button" class="btn primary" id="bqStartCsv">Import list…</button><button type="button" class="link" data-hint-x>Later</button></div>`;
  if(unlinkedPlan.length){
    const norm = x => String(x || "").trim().toLowerCase();
    const byName = unlinkedPlan.some(p => unlinkedList.some(r => norm(r.name) === norm(p.name)));
    h += `<div class="pv-banner" role="status"><span>${unlinkedPlan.length === 1 ? "A room drawn on the plan has" : unlinkedPlan.length + " rooms drawn on the plan have"} no list yet:</span>
      ${byName ? `<button type="button" class="btn sm" id="bqByName">Link by matching names</button>` : ""}
      <div class="pv-banner-rows">${unlinkedPlan.map(p => `<div class="pv-banner-row"><b>${esc(p.name)}</b><span class="mute">${window.Plans && Plans.multi() ? esc(p.fpName) + " · " : ""}${Math.round(p.area)} sq ft</span>
        <button type="button" class="link" data-mkroom="${esc(p.id)}">Add it as a list room</button>
        ${unlinkedList.length ? `<button type="button" class="link" data-linkplan="${esc(p.id)}">Link to a list room…</button>` : ""}
        <button type="button" class="link" data-nonequip="${esc(p.id)}">Not an equipment room</button></div>`).join("")}</div></div>`;
  }
  if(!Boe.planRooms().length && rs.length) h += `<div class="pv-banner" role="status"><span>No rooms are drawn on the plan yet. List the equipment now; draw the rooms on Layout &amp; analysis (Edit plan) when you're ready.</span><a href="#/layout">Go to Layout &amp; analysis</a></div>`;
  if(U.showCmp && keys.length > 1){
    if(!PRESETS[U.compare] || U.compare === state.preset) U.compare = keys.find(k => k !== state.preset);
    const df = Boe.diff(state.preset, U.compare);
    h += `<div class="pv-diff"><div class="pv-diff-h"><b>${esc(presetName(state.preset))}</b> compared with <select id="bqCmp" aria-label="Compare with">${keys.filter(k => k !== state.preset).map(k => `<option value="${esc(k)}" ${U.compare === k ? "selected" : ""}>${esc(presetName(k))}</option>`).join("")}</select>: ${df.onlyA.length} only here · ${df.onlyB.length} only there</div>
      <div class="pv-diff-cols"><div><h3>Only in ${esc(presetName(state.preset))}</h3>${df.onlyA.map(d => `<div class="pv-diff-row add"><span>＋ ${esc(d.label)} <small>${esc((Boe.room(d.boeRoom) || {}).name || "no room")}</small></span><button type="button" class="link" data-copyto="${esc(d.id)}">Copy to ${esc(presetName(U.compare))}</button></div>`).join("") || `<div class="bq-none">Nothing</div>`}</div>
      <div><h3>Only in ${esc(presetName(U.compare))}</h3>${df.onlyB.map(d => `<div class="pv-diff-row rem"><span>${esc(d.label)} <small>${esc((Boe.room(d.boeRoom) || {}).name || "no room")}</small></span><button type="button" class="link" data-copyhere="${esc(d.id)}">Copy here</button></div>`).join("") || `<div class="bq-none">Nothing</div>`}</div></div></div>`;
  }
  if(!rs.length && !list.length) h += `<div class="pv-empty"><b>No rooms or equipment yet.</b><p>Add a room (Wood shop, Digital fab…), then drag machines into it from the library on the right, or use <b>Import list</b> to paste everything at once.</p></div>`;
  for(const r of rs) h += roomCard(r, list.filter(d => d.boeRoom === r.id));
  const loose = list.filter(d => !Boe.room(d.boeRoom));
  if(loose.length || rs.length) h += roomCard(null, loose);
  h += `</div>${libraryAside()}</div>
    <datalist id="bqLibNames">${(stdLib() ? stdLib().assets : []).map(a => `<option value="${esc(a.label)}">`).join("")}</datalist>
    <input type="file" id="bqCsvFile" accept=".csv,text/csv,.txt" hidden>`;
  return h;
}
// Put items on a table; a table in a workstation takes them into the station (every copy of it gets
// them too: stations of one kind hold the same things). Returns the station, if any.
function putOnTable(ids, surf){
  ids.forEach(id => Boe.putOn(id, surf));
  const W = window.Workstations, ws = W && W.of(surf);
  if(ws) W.addTo(ws, ids.filter(id => !W.of(id)));
  return ws;
}
const onTableMsg = (what, surf, ws) => { const W = window.Workstations, n = ws ? W.stations(ws.type).length : 0;
  return `Put ${what} on <b>${esc(Boe.defById(surf).label)}</b>${ws ? `, in <b>⬡ ${esc(W.typeOf(ws).name)}</b>${n > 1 ? `: ${n === 2 ? "both" : `all ${n}`} stations have it now` : ""}` : ""}.`; };
// Take a station item out (opts.dropTwins: the copies in the other stations go) / a loose item off its table.
function takeOutItem(d, opts){
  const W = window.Workstations, ws = W && W.of(d);
  if(ws){ const n = W.stations(ws.type).length, nm = W.typeOf(ws).name; W.removeFrom(d, opts);
    return `<b>${esc(d.label)}</b> is out of <b>⬡ ${esc(nm)}</b>${n > 1 ? `; its cop${n > 2 ? "ies" : "y"} in the other ${n > 2 ? n - 1 + " stations" : "station"} ${opts && opts.dropTwins ? (n > 2 ? "were" : "was") + " removed" : (n > 2 ? "stay" : "stays") + " on the plan as separate items"}` : ""}.`; }
  if(Boe.offSurface(d.id)) return `<b>${esc(d.label)}</b> is off the table${Boe.placed(d) ? ", on the floor beside it" : ""}.`;
  return "";
}
function itemMenu(btn){
  const ids = btn.dataset.imenu.split(","), defs = ids.map(Boe.defById).filter(Boolean); if(!defs.length) return;
  const d = defs[0], one = defs.length === 1, rs = Boe.rooms();
  const items = [{ head:"Move to room" }].concat(rs.filter(r => r.id !== d.boeRoom).map(r => ({ label:r.name, act:() => { Boe.moveToRoom(ids, r.id); changed(); toast(`Moved ${one ? esc(d.label) : defs.length + " items"} to <b>${esc(r.name)}</b>.`); } })));
  if(d.boeRoom) items.push({ label:"Not in a room", act:() => { Boe.moveToRoom(ids, null); changed(); } });
  const surfaces = Boe.items().filter(s => s !== d && typeof isSurfaceDef === "function" && isSurfaceDef(s) && s.boeRoom === d.boeRoom && !ids.includes(s.id));
  if(kindOf(d) !== "surface" && kindOf(d) !== "chair" && surfaces.length){
    items.push({ sep:true }, { head:"Put on a table or shelf" });
    for(const s of surfaces) items.push({ label:`${s.label}${s.tag ? " (" + s.tag + ")" : ""}`, act:() => { const u = undoPoint(), w = putOnTable(ids, s.id); changed({ sync:true }); toast(onTableMsg(one ? `<b>${esc(d.label)}</b>` : `${defs.length} items`, s.id, w), u); } });
  }
  items.push({ sep:true });
  const placedOnes = defs.filter(Boe.placed);
  if(one && Boe.placed(d)) items.push({ label:"Show on the plan", act:() => openPlanAt(d.id) });
  const W = window.Workstations, ws = W && W.of(d);
  items.push({ label: !one ? "Add one more" : ws ? "Duplicate this item only" : "Duplicate", act:() => duplicateItem(defs[defs.length - 1]) });
  const nWs = ws ? W.stations(ws.type).length : 0;
  if(one && ws && nWs > 1){
    items.push({ label:`Take out of ${nWs === 2 ? "both" : `all ${nWs}`} stations · keep only this one`, act:() => { const u = undoPoint(), m = takeOutItem(d, { dropTwins:true }); changed({ sync:true }); toast(m, u); } });
    items.push({ label:`Take out of ${nWs === 2 ? "both" : `all ${nWs}`} stations · keep ${nWs === 2 ? "both" : `all ${nWs}`} copies`, act:() => { const u = undoPoint(), m = takeOutItem(d); changed({ sync:true }); toast(m, u); } });
  } else if(one && ws) items.push({ label:`Take out of ${W.name(ws)}`, act:() => { const u = undoPoint(), m = takeOutItem(d); changed({ sync:true }); toast(m, u); } });
  else if(one && W && kindOf(d) === "surface" && Boe.placed(d)) items.push({ label:"Make it a workstation…", act:() => {
    const nm = prompt("Workstation name (its items on the table join it):", `${labelBase(d.label)} station`); if(nm == null) return;
    const u = undoPoint(), w = W.create([d.id], nm); changed();
    toast(w ? `<b>${esc(W.name(w))}</b> is a workstation now (${W.members(w).length} item${W.members(w).length > 1 ? "s" : ""}).` : "It couldn't be made a workstation.", u); } });
  if(!placedOnes.length && one) items.push({ label:"Place it in Edit plan", act:() => { openPlanAt(); if(window.Engine) requestAnimationFrame(() => Engine.showEquipment && Engine.showEquipment(d.id)); } });
  if(placedOnes.length) items.push({ label:`Take off the plan (keep on the list)`, act:() => { placedOnes.forEach(x => Boe.takeOff(x.id)); changed(); } });
  { const sf = one && !ws && Boe.placed(d) ? Boe.surfaceOf(d) : null, sws = sf && W && W.of(sf);
    if(sws){ const n = W.stations(sws.type).length;
      items.push({ label:`Add to ⬡ ${W.typeOf(sws).name}${n > 1 ? ` (${n === 2 ? "both" : `all ${n}`} stations)` : ""}`, act:() => { const u = undoPoint(); W.addTo(sws, [d.id]); changed({ sync:true }); toast(onTableMsg(`<b>${esc(d.label)}</b>`, sf.id, sws), u); } }); }
    if(sf) items.push({ label:"Take it off the table", act:() => { const u = undoPoint(), m = takeOutItem(d); changed({ sync:true }); toast(m, u); } }); }
  if(d.boeOn && !Boe.placed(d)) items.push({ label:"Take off the table / shelf", act:() => { ids.forEach(id => { const x = Boe.defById(id); if(x) delete x.boeOn; }); changed(); } });
  if(one) items.push({ label:"Rename…", act:() => { const n = prompt("Item name:", d.label); if(n && n.trim()){ d.label = n.trim(); d.short = n.trim().slice(0, 14); changed(); } } },
                     { label:"Change tag…", act:() => { const n = prompt("Asset tag (kept when the item moves):", d.tag || ""); if(n != null && n.trim()){ d.tag = n.trim(); changed(); } } });
  if(d.library && d.library.assetId && window.LibraryManager) items.push({ label:"Library item info…", act:() => LibraryManager.info(d) });
  const others = Object.keys(PRESETS).filter(k => k !== state.preset);
  if(others.length){ items.push({ sep:true });
    for(const k of others) if(defs.some(x => !Boe.listedIn(x, k))) items.push({ label:`Copy to ${presetName(k)}`, act:() => { ids.forEach(id => Boe.copyToAlt(id, k)); changed(); toast(`Copied to <b>${esc(presetName(k))}</b>'s list (not on its plan yet).`); } });
    items.push({ label:`Remove from ${presetName(state.preset)} only`, act:() => { const u = undoPoint(); ids.forEach(id => Boe.removeFromAlt(id)); changed(); toast(`Removed from ${esc(presetName(state.preset))}.`, u); } });
  }
  const twins = W ? [...new Set(defs.flatMap(x => W.twins(x).map(t => t.id)))].filter(id => !ids.includes(id)) : [];
  items.push({ label:`Delete from the project${twins.length ? ` (and from the other ${twins.length > 1 ? twins.length + " stations" : "station"})` : one ? "" : ` (${defs.length})`}`, danger:true, act:() => {
    const u = undoPoint(); if(W) defs.forEach(x => { if(W.of(x)) W.removeFrom(x, { dropTwins:true }); }); ids.forEach(Boe.deleteItem); changed({ sync:true });
    toast(`Deleted ${one ? esc(d.label) : defs.length + " items"}${twins.length ? ` from every station (${twins.length + defs.length} in all)` : ""}.`, u); } });
  openMenu(btn, items);
}
// Duplicate an item: a placed one gets a copy on the plan beside it; one not on the plan gets
// a copy on the list. A workstation's main table copies the whole station.
function duplicateItem(d){
  const u = undoPoint(), W = window.Workstations, ws = W && W.of(d);
  let copy = null;
  const e = Boe.placed(d) && window.PlanSync ? PlanSync.elements().find(x => x.id === d.id) : null;
  if(e){ const a = (e.rot || 0) * Math.PI / 180, bw = Math.abs(Math.cos(a)) * e.w + Math.abs(Math.sin(a)) * e.h;
    const id = PlanSync.placeDef(d.id, { x:e.x + bw + 0.5, y:e.y }, { w:e.w, h:e.h, rot:e.rot || 0 }); copy = id && Boe.defById(id); }
  if(!copy && window.PlanSync && PlanSync.duplicateDef){ copy = PlanSync.duplicateDef(d); if(window.Boe) Boe.stampNew(copy); }
  if(!copy){ toast("It couldn't be duplicated."); return; }
  changed({ sync:true });
  const kids = Boe.ridersOf ? Boe.ridersOf(d).length : 0;
  toast(`Added <b>${esc(copy.label)}</b>${e ? ", beside it on the plan" : " to the list (not on the plan yet)"}.${ws ? ` The copy isn't in the workstation (the station's own ··· duplicates the whole station).` : ""}${kids ? " The items on it weren't copied." : ""}`, u);
}
// A workstation row's menu ("ws:<id>" one station, "type:<type>" every station of a kind).
function wsMenu(btn){
  const W = window.Workstations; if(!W) return;
  const [k, id] = btn.dataset.wsmenu.split(/:(.*)/s);
  const stns = k === "type" ? W.stations(id) : [W.get(id)].filter(Boolean); if(!stns.length) return;
  const ws = stns[stns.length - 1], t = W.typeOf(ws), many = stns.length > 1, nm = many ? t.name : W.name(ws);
  const anchorEl = () => window.PlanSync && PlanSync.elements().some(e => e.id === ws.anchor);
  const items = [];
  items.push({ label: many ? "Add another station" : "Duplicate the station", act:() => {
    if(!anchorEl()){ toast(`<b>${esc(nm)}</b> is on another floor plan or not placed: open that floor plan to duplicate it.`); return; }
    const u = undoPoint(), r = W.duplicate(ws); changed({ sync:true });
    toast(r ? `Added <b>${esc(W.name(r.ws))}</b> (${r.made.length} item${r.made.length > 1 ? "s" : ""}), beside ${esc(W.name(ws))} on the plan. The stations stay in step: change one and the others follow.` : "It couldn't be duplicated.", u); } });
  const same = W.matching ? W.matching(ws) : [];
  if(same.length) items.push({ label:`Group with ${same.length} matching station${same.length > 1 ? "s" : ""}`, act:() => {
    const u = undoPoint(); W.groupSame(ws); changed({ sync:true }); U.open["ws:" + ws.type] = true;
    toast(`Grouped <b>${W.stations(ws.type).length}</b> stations as <b>${esc(t.name)}</b>: one row now, and they stay in step (change one and the others follow). They took ${esc(W.name(ws))}'s arrangement.`, u); } });
  if(!many && anchorEl()) items.push({ label:"Show on the plan", act:() => openPlanAt(ws.id, "station") });
  items.push({ label:"Rename…", act:() => { const n = prompt("Workstation name:", t.name); if(n && n.trim()){ W.rename(ws, n); changed(); } } });
  if(window.AssetLibrary && AssetLibrary.saveKitToMyLibrary) items.push({ label: t.kit && t.kit.library === AssetLibrary.MY_NAME ? "Update it in My library" : "Save to My library", act:() => {
    const kit = W.toKit(ws, { standard:false }); if(!kit) return; if(t.kit && t.kit.library === AssetLibrary.MY_NAME) kit.id = t.kit.id;
    const r = AssetLibrary.saveKitToMyLibrary(kit); if(!r){ toast("Couldn't save to My library (browser storage is full?)."); return; }
    W.linkKit(ws, AssetLibrary.MY_NAME, r.id); changed();
    toast(r.unchanged ? `<b>${esc(r.label)}</b> already matches My library.` : `Saved <b>${esc(r.label)}</b> to My library (version ${r.rev}).`); } });
  items.push({ sep:true });
  items.push({ label: many ? `Ungroup all ${stns.length} (keep the items)` : "Ungroup (keep the items)", act:() => { const u = undoPoint(); stns.forEach(w => W.ungroup(w)); changed(); toast(`Ungrouped <b>${esc(nm)}</b>: its items stay on the list and the plan.`, u); } });
  if(!many) items.push({ label:`Delete the station and its ${W.members(ws).length} items`, danger:true, act:() => {
    const u = undoPoint(), ids = W.members(ws).map(d => d.id); W.ungroup(ws); ids.forEach(Boe.deleteItem); changed({ sync:true }); toast(`Deleted <b>${esc(nm)}</b> and its items.`, u); } });
  openMenu(btn, items);
}
function roomMenu(btn){
  const r = Boe.room(btn.dataset.rmenu); if(!r) return;
  const n = Boe.items().filter(d => d.boeRoom === r.id).length;
  openMenu(btn, [
    { label:"Rename…", act:() => startRename(r.id) },
    { label:"Link to a room on the plan…", act:() => linkMenu(btn, r.id) },
    { head:"Colour" }, ...Boe.COLORS.slice(0, 8).map(c => ({ label:"● " + c, on:r.color === c, act:() => { r.color = c; changed(); } })),
    { sep:true },
    { label:`Delete room${n ? ` (its ${n} item${n > 1 ? "s go" : " goes"} to Not in a room)` : ""}`, danger:true, act:() => { if(!confirm(`Delete the list room “${r.name}”?${n ? ` Its ${n} item${n > 1 ? "s stay" : " stays"} in the project, under Not in a room.` : ""}`)) return; Boe.deleteRoom(r.id); if(U.sel === r.id) U.sel = null; changed(); } },
  ]);
}
function startRename(id){
  const b = root().querySelector(`[data-ren="${CSS.escape(id)}"]`), r = Boe.room(id); if(!b || !r) return;
  const inp = document.createElement("input"); inp.className = "bq-rinput"; inp.value = r.name; inp.setAttribute("aria-label", "Room name");
  b.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const fin = ok => { if(done) return; done = true; if(ok && inp.value.trim() && inp.value.trim() !== r.name) Boe.renameRoom(id, inp.value.trim()); changed({ sync:true }); };
  inp.addEventListener("keydown", e => { if(e.key === "Enter") fin(true); if(e.key === "Escape") fin(false); });
  inp.addEventListener("blur", () => fin(true));
}
function addTyped(input){
  const v = input.value.trim(); if(!v) return;
  const roomId = input.dataset.addto || null;
  const all = [].concat(...libs().map(l => l.assets));
  const a = all.find(x => x.label.toLowerCase() === v.toLowerCase()) || Boe.matchAsset({ item:v }, all);
  const d = a ? Boe.addAsset(a, roomId) : Boe.addCustom(v, roomId);
  U.sel = roomId || U.sel;
  changed();
  toast(a ? `Added <b>${esc(d.label)}</b> from the library.` : `Added <b>${esc(v)}</b> (not in the library: 3 × 2 ft; set its size in Edit plan).`);
  const again = $(input.id); if(again) again.focus();
}
// A CSV opens in the import list, already matched, to check before adding.
function importCsvFile(f){ f.text().then(t => importList({ text:t, review:true })); }
function importList(opts){ if(window.ImportList) ImportList.open(Object.assign({ roomId:U.sel || "" }, opts)); }
function wireEquipment(){
  const R = root();
  const on = (id, ev, fn) => { const e = $(id); if(e) e.addEventListener(ev, fn); };
  on("bqAddRoom", "click", () => { const n = prompt("Room name (e.g. Wood shop):", "New room"); if(!n || !n.trim()) return; const r = Boe.addRoom(n); U.sel = r.id; changed(); });
  on("bqQ", "input", e => { U.q = e.target.value; const pos = e.target.selectionStart; refresh(); const q = $("bqQ"); if(q){ q.focus(); q.setSelectionRange(pos, pos); } });
  on("bqShow", "change", e => { U.show = e.target.value; refresh(); });
  on("bqCmpBtn", "click", () => { U.showCmp = !U.showCmp; refresh(); });
  on("bqCmp", "change", e => { U.compare = e.target.value; refresh(); });
  on("bqExpand", "click", () => { const all = Boe.rooms().every(r => U.collapsed[r.id]); Boe.rooms().forEach(r => U.collapsed[r.id] = !all); U.collapsed._none = !all; refresh(); });
  on("bqStartImg", "click", () => { U.startHint = null; location.hash = "#/layout"; const f = $("importImageInput"); if(f) f.click(); });
  for(const id of ["bqStartCsv", "bqCsv", "bqList"]) on(id, "click", () => importList());
  if(window.LibraryManager) LibraryManager.wire(R);
  on("bqCsvFile", "change", e => { const f = e.target.files[0]; e.target.value = ""; if(f) importCsvFile(f); });
  on("bqCustom", "click", () => { if(typeof openElementBuilder !== "function") return; state.boePendingRoom = U.sel || null; openElementBuilder(); });
  on("bqLibQ", "input", e => { U.libQ = e.target.value; const pos = e.target.selectionStart; refresh(); const q = $("bqLibQ"); if(q){ q.focus(); q.setSelectionRange(pos, pos); } });
  R.querySelectorAll("[data-hint-x]").forEach(b => b.addEventListener("click", () => { U.startHint = null; refresh(); }));
  R.querySelectorAll("[data-libtab]").forEach(b => b.addEventListener("click", () => { U.libTab = b.dataset.libtab; refresh(); }));
  on("bqLibCat", "change", e => { U.libCat = e.target.value; refresh(); });
  R.querySelectorAll("[data-tog]").forEach(b => b.addEventListener("click", () => { U.collapsed[b.dataset.tog] = !U.collapsed[b.dataset.tog]; refresh(); }));
  R.querySelectorAll("[data-exp]").forEach(b => b.addEventListener("click", () => { U.open[b.dataset.exp] = !U.open[b.dataset.exp]; refresh(); }));
  R.querySelectorAll("[data-ren]").forEach(b => b.addEventListener("click", () => startRename(b.dataset.ren)));
  R.querySelectorAll("[data-imenu]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); itemMenu(b); }));
  R.querySelectorAll("[data-wsmenu]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); wsMenu(b); }));
  R.querySelectorAll("[data-rmenu]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); roomMenu(b); }));
  R.querySelectorAll("[data-linkmenu]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); linkMenu(b, b.dataset.linkmenu); }));
  R.querySelectorAll("[data-linkplan]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); planLinkMenu(b, b.dataset.linkplan); }));
  R.querySelectorAll("[data-mkroom]").forEach(b => b.addEventListener("click", () => { const lr = Boe.roomFromPlan(b.dataset.mkroom); if(lr) U.sel = lr.id; changed({ sync:true }); }));
  R.querySelectorAll("[data-nonequip]").forEach(b => b.addEventListener("click", () => { Boe.setNonEquip(b.dataset.nonequip, true); changed(); toast("Marked as not an equipment room (a corridor, office or storage). Pick it from a room's Link button to change that."); }));
  on("bqByName", "click", () => { const n = Boe.linkByNames(); changed({ sync:true }); toast(n ? `Linked ${n} room${n > 1 ? "s" : ""} by name.` : "No unlinked rooms share a name."); });
  R.querySelectorAll("[data-auto]").forEach(b => b.addEventListener("click", () => {
    const u = undoPoint(), res = Boe.autoPlace(b.dataset.auto);
    if(res.error){ alert(res.error); return; }
    changed({ sync:true });
    toast(`Placed ${res.placed.length} item${res.placed.length === 1 ? "" : "s"} in <b>${esc(res.room.name)}</b>${res.skipped.length ? `; ${res.skipped.length} didn't fit` : ""}. Open Edit plan to adjust.`, u);
  }));
  R.querySelectorAll("[data-addto]").forEach(inp => inp.addEventListener("keydown", e => { if(e.key === "Enter"){ e.preventDefault(); addTyped(inp); } }));
  R.querySelectorAll("[data-addasset]").forEach(b => b.addEventListener("click", () => { const a = assetByKey(b.dataset.addasset); if(!a) return;
    const d = Boe.addAsset(a, U.sel); changed(); toast(`Added <b>${esc(d.label)}</b> to ${esc((Boe.room(U.sel) || { name:"Not in a room" }).name)}.`); }));
  R.querySelectorAll("[data-copyto]").forEach(b => b.addEventListener("click", () => { Boe.copyToAlt(b.dataset.copyto, U.compare); changed(); }));
  R.querySelectorAll("[data-copyhere]").forEach(b => b.addEventListener("click", () => { Boe.copyToAlt(b.dataset.copyhere, state.preset); changed(); }));
  R.querySelectorAll(".bq-room").forEach(c => c.addEventListener("pointerdown", ev => {
    if(ev.target.closest("button,input,select,a")) return; const id = c.dataset.room || null; if(U.sel !== id && id){ U.sel = id; R.querySelectorAll(".bq-room").forEach(x => x.classList.toggle("sel", x === c)); const lh = R.querySelector(".bq-lib-hint"); if(lh) lh.innerHTML = `Drag onto a room or a table. <b>＋</b> adds to <b class="acc">${esc(Boe.room(id).name)}</b>.`; } }));
  wireDnd(R);
}
// Drag and drop: list items and library assets onto rooms and tables / shelves.
function wireDnd(R){
  R.querySelectorAll(".bq-row[draggable]").forEach(row => row.addEventListener("dragstart", e => {
    e.dataTransfer.setData("text/space-items", row.dataset.ids); e.dataTransfer.effectAllowed = "move"; row.classList.add("dragging"); }));
  R.querySelectorAll(".bq-asset[draggable]").forEach(a => a.addEventListener("dragstart", e => {
    e.dataTransfer.setData("text/space-asset", a.dataset.asset); e.dataTransfer.effectAllowed = "copy"; }));
  R.addEventListener("dragend", () => { R.querySelectorAll(".dragging,.drop").forEach(x => x.classList.remove("dragging", "drop")); });
  const target = el => el.closest("[data-surface]") || el.closest(".bq-room");
  R.querySelectorAll(".bq-room").forEach(card => {
    card.addEventListener("dragover", e => { const t = e.dataTransfer.types; if(!t.includes("text/space-items") && !t.includes("text/space-asset")) return;
      e.preventDefault(); const tg = target(e.target); R.querySelectorAll(".drop").forEach(x => x !== tg && x.classList.remove("drop")); if(tg) tg.classList.add("drop"); });
    card.addEventListener("dragleave", e => { if(!card.contains(e.relatedTarget)) card.classList.remove("drop"); });
    card.addEventListener("drop", e => {
      e.preventDefault(); const tg = target(e.target); R.querySelectorAll(".drop").forEach(x => x.classList.remove("drop"));
      const surf = tg && tg.dataset.surface, roomId = card.dataset.room || null;
      const ids = (e.dataTransfer.getData("text/space-items") || "").split(",").filter(Boolean), ak = e.dataTransfer.getData("text/space-asset");
      if(ak){ const a = assetByKey(ak); if(!a) return; const u = undoPoint(), d = Boe.addAsset(a, roomId, surf ? { on:surf } : null); U.sel = roomId || U.sel;
        const w = surf && window.Workstations && Workstations.of(surf); if(w && Boe.placed(d)) Workstations.addTo(w, [d.id]); changed({ sync:true });
        toast(surf ? onTableMsg(`<b>${esc(d.label)}</b>`, surf, w && Workstations.of(d) ? w : null).replace(/^Put/, "Added") : `Added <b>${esc(d.label)}</b>.`, u); return; }
      if(!ids.length) return;
      if(surf && !ids.includes(surf)){ const u = undoPoint(), w = putOnTable(ids, surf); changed({ sync:true }); toast(onTableMsg(ids.length > 1 ? ids.length + " items" : `<b>${esc(Boe.defById(ids[0]).label)}</b>`, surf, w), u); return; }
      const d0 = Boe.defById(ids[0]); if(!d0) return;
      // dragged out onto its own room: out of its station (only this one stays) or off its table
      if((d0.boeRoom || null) === roomId){ if(ids.length !== 1) return;
        const W = window.Workstations; if(!(W && W.of(d0) && W.of(d0).anchor !== d0.id) && !(Boe.placed(d0) ? Boe.surfaceOf(d0) : d0.boeOn)) return;
        const u = undoPoint(), m = takeOutItem(d0, { dropTwins:true }); changed({ sync:true }); if(m) toast(m, u); return; }
      const wasPlaced = ids.some(id => Boe.placed(Boe.defById(id)));
      Boe.moveToRoom(ids, roomId); U.sel = roomId || U.sel; changed();
      const to = Boe.room(roomId);
      toast(`Moved ${ids.length > 1 ? ids.length + " items" : `<b>${esc(d0.label)}</b>`} to <b>${esc(to ? to.name : "Not in a room")}</b>${wasPlaced && ids.some(id => !Boe.placed(Boe.defById(id))) ? " (off the plan: place it in its new room)" : ""}.`);
    });
  });
}
function switchAlt(key){
  if(!PRESETS[key]) return;
  loadPreset(key);
  if(typeof rebuildTabs === "function") rebuildTabs();
  if(U.compare === key) U.compare = "";
  changed();
}

/* =========================== LINKING ROOMS ===========================
   A list room ↔ a room drawn on the plan, picked from the room's pill. */
function linkMenu(anchor, listId){
  const r = Boe.room(listId); if(!r) return;
  const prs = Boe.planRooms();
  if(!prs.length){ openMenu(anchor, [{ head:"No rooms are drawn on the plan yet" }, { label:"Go to Layout & analysis to draw them", act:() => { location.hash = "#/layout"; } }]); return; }
  const items = [{ head:`Which drawn room is ${r.name}?` }];
  const multi = window.Plans && Plans.multi();
  let lastFp = null;
  for(const pr of prs){
    // rooms are grouped by the floor plan they're drawn on
    if(multi && pr.fp !== lastFp){ if(lastFp !== null) items.push({ sep:true }); items.push({ head:`Floor plan: ${pr.fpName}` }); lastFp = pr.fp; }
    const other = Boe.roomByPlan(pr.id), ne = Boe.isNonEquip(pr.id);
    items.push({ label:`${pr.name} · ${Math.round(pr.area)} sq ft${other && other !== r ? (other.name === pr.name ? " (already linked)" : ` (linked to ${other.name})`) : ne ? " (not an equipment room)" : ""}`, on:r.planRoom === pr.id,
      act:() => { Boe.linkRoom(r.id, pr.id); changed({ sync:true }); toast(`<b>${esc(r.name)}</b> is linked to the drawn room; the plan now shows its name.`); } });
  }
  if(r.planRoom) items.push({ sep:true }, { label:"Not linked", act:() => { Boe.linkRoom(r.id, null); changed({ sync:true }); } });
  openMenu(anchor, items);
}
function planLinkMenu(anchor, planId){
  const pr = Boe.planRoomById(planId); if(!pr) return;
  openMenu(anchor, [{ head:`Which list room is ${pr.name}?` }].concat(Boe.rooms().filter(r => !r.planRoom).map(r => ({ label:r.name,
    act:() => { Boe.linkRoom(r.id, planId); changed({ sync:true }); toast(`Linked <b>${esc(r.name)}</b> to the drawn room.`); } }))));
}

/* =========================== ASSET LIST =========================== */
function assetRowsFiltered(){
  let rows = Boe.assetRows();
  if(!U.incFurn) rows = rows.filter(r => !r.furniture);
  if(!U.incSafety) rows = rows.filter(r => !r.safety);
  if(U.onlyOff) rows = rows.filter(r => r.planState !== "placed" && r.planState !== "elsewhere");
  const order = Boe.rooms().map(r => r.id);
  const cat = window.AssetLibrary && stdLib() ? Object.fromEntries((stdLib().categories || []).map(c => [c.id, c.label])) : {};
  rows.forEach(r => r.catLabel = cat[r.category] || (r.category === "amenity" ? "Safety" : r.category === "tool" ? "Tools" : r.category));
  if(U.group === "room") rows.sort((a, b) => (order.indexOf(a.roomId) + 1 || 999) - (order.indexOf(b.roomId) + 1 || 999) || String(a.tag).localeCompare(String(b.tag), undefined, { numeric:true }));
  else if(U.group === "category") rows.sort((a, b) => a.catLabel.localeCompare(b.catLabel) || a.item.localeCompare(b.item));
  else rows.sort((a, b) => String(a.tag).localeCompare(String(b.tag), undefined, { numeric:true }));
  return Boe.mergeRows(rows);
}
function assetsHtml(){
  const rows = assetRowsFiltered();
  const groupOf = r => U.group === "room" ? r.room : U.group === "category" ? r.catLabel : "";
  let h = `<div class="pv-page al"><div class="pv-main wide">
    <div class="print-brand">${Brand.full({ on:"light", height:60 })}<span>${esc((state.projectInfo && state.projectInfo.project) || "")}</span></div>
    <a href="#/equipment" class="pv-back">← Back to the equipment list</a>
    <div class="pv-titlebar"><div class="pv-title"><h1>Asset list</h1><p>Every item in ${esc(presetName(state.preset))} with its library specs, ready for purchasing, facilities or electrical.</p></div>
      <div class="pv-toolbar-r"><button type="button" class="btn" id="alPrint" title="Print, or save as PDF from the print dialog">Print / PDF</button><button type="button" class="btn primary" id="alCsv">Export CSV</button></div></div>
    <div class="pv-toolbar card-ish"><span class="pv-lbl">Group by</span><div class="seg" role="group" aria-label="Group by">${[["room","Room"],["category","Category"],["none","None"]].map(([v, t]) => `<button type="button" data-grp="${v}" aria-pressed="${U.group === v}" class="${U.group === v ? "on" : ""}">${t}</button>`).join("")}</div>
      <label class="pv-chk"><input type="checkbox" id="alFurn" ${U.incFurn ? "checked" : ""}> Furniture</label>
      <label class="pv-chk"><input type="checkbox" id="alSafety" ${U.incSafety ? "checked" : ""}> Safety equipment</label>
      <label class="pv-chk"><input type="checkbox" id="alOff" ${U.onlyOff ? "checked" : ""}> Only items not on the plan</label>
      <span class="spacer"></span><span class="mute">${rows.reduce((n, r) => n + r.qty, 0)} items</span></div>
    <div class="al-scroll"><div class="al-table" role="table" aria-label="Asset list">
      <div class="al-tr head" role="row">${["Tag","Item","Make","Model","Qty","W × D (in)","Weight","Power","Noise","Sits on","Plan"].map(c => `<span role="columnheader">${c}</span>`).join("")}</div>`;
  let last = null;
  for(const r of rows){
    const g = groupOf(r);
    if(U.group !== "none" && g !== last){ last = g; const n = rows.filter(x => groupOf(x) === g).reduce((a, x) => a + x.qty, 0);
      h += `<div class="al-group" role="row"><span role="cell">${U.group === "room" ? `<i class="bq-sw" style="background:${esc((Boe.room(r.roomId) || {}).color || "var(--panel-3)")}" aria-hidden="true"></i>` : ""}${esc(g)} <small>${n} item${n === 1 ? "" : "s"}</small></span></div>`; }
    h += `<div class="al-tr" role="row"><span role="cell" class="mono">${esc(r.tag)}</span><span role="cell"><b>${esc(r.item)}</b>${r.source && r.source !== "Standard" ? ` <i class="src-tag ${r.source === "Custom" ? "custom" : r.source === "My library" ? "mine" : "library"}">${esc(r.source)}</i>` : ""}</span><span role="cell">${esc(r.make)}</span><span role="cell" class="mute">${esc(r.model)}</span>
      <span role="cell" class="num">${r.qty}</span><span role="cell" class="num">${r.wIn} × ${r.dIn}</span><span role="cell" class="num">${r.weight != null ? r.weight + " lb" : "—"}</span>
      <span role="cell" class="mute">${esc(r.power || "—")}</span><span role="cell" class="num">${r.noise != null ? r.noise + " dBA" : "—"}</span><span role="cell" class="mute">${esc(r.on)}</span>
      <span role="cell" class="st-${r.planState}">${esc(r.plan)}</span></div>`;
  }
  if(!rows.length) h += `<div class="bq-none">No items${U.onlyOff ? " off the plan" : ""}.</div>`;
  return h + `</div></div><p class="pv-note">Tags are permanent IDs (room prefix + number) that stay the same when an item moves; a QR label or a kiosk can point at them. Specs come from the library files; "—" means the library has no value for that item yet.</p></div></div>`;
}
function wireAssets(){
  const R = root(), on = (id, ev, fn) => { const e = $(id); if(e) e.addEventListener(ev, fn); };
  R.querySelectorAll("[data-grp]").forEach(b => b.addEventListener("click", () => { U.group = b.dataset.grp; refresh(); }));
  on("alFurn", "change", e => { U.incFurn = e.target.checked; refresh(); });
  on("alSafety", "change", e => { U.incSafety = e.target.checked; refresh(); });
  on("alOff", "change", e => { U.onlyOff = e.target.checked; refresh(); });
  on("alPrint", "click", () => window.print());
  on("alCsv", "click", () => {
    const csv = Boe.assetCsv(assetRowsFiltered()), name = ((state.projectInfo && state.projectInfo.project) || "space").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type:"text/csv" })); a.download = `${name}-asset-list.csv`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 200);
  });
}

/* =========================== router entry =========================== */
let _libLoading = false;
function show(view){
  U.view = view;
  const R = root(); if(!R || !window.Boe) return;
  closeMenu();
  if(typeof evaluate === "function" && !state.flags) evaluate();
  Boe.reconcile();
  if(view === "equipment"){ R.innerHTML = equipmentHtml(); wireEquipment(); }
  else if(view === "assets"){ R.innerHTML = assetsHtml(); wireAssets(); }
  else if(view === "library" && window.LibraryManager) LibraryManager.show(R);
  else if(view === "contribute" && window.Contribute) Contribute.show(R);
  if(window.AssetLibrary && !stdLib() && !_libLoading){ _libLoading = true; AssetLibrary.loadStarter().then(() => { _libLoading = false; if(AssetLibrary.recordVersions) AssetLibrary.recordVersions(); if(U.view !== "layout") refresh(); }); }
  drawToast();
}
function refresh(){ const r = window.Projects && Projects.current ? Projects.current() : null; if(r && r !== "projects" && r !== "layout" && U.view === r) show(r); }
function setStartHint(k){ U.startHint = k === "image" || k === "csv" ? k : null; }

// The top-bar alternative tabs switch the list too.
if(typeof document !== "undefined" && typeof document.addEventListener === "function") document.addEventListener("click", e => { if(e.target.closest && e.target.closest("#tabs button")) setTimeout(refresh, 0); });

window.ProjectViews = { show, refresh, setStartHint, toast, changed, undoPoint, _U:U };
})();
