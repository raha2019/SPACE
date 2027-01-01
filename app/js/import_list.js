"use strict";
/* ==================================================================
   IMPORT LIST — Equipment page: paste (or open) a list of tools, match each
   line to a library item on the spot, and add them all at once. Lines the
   library doesn't have become custom items, which can also be saved to My
   library or added to the standard library from here.

   Parsing and matching: Boe.parseList, Boe.matchCandidates, Boe.importRows.
   ImportList.open({ text, roomId, review }) opens it.
   ================================================================== */
(function(){
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const KINDS = [["tool","Machine or tool (on the floor)"],["bench","Sits on a table or shelf"],["table","Table"],["shelf","Shelf or rack"],["cart","Cart"],["cabinet","Cabinet"],["chair","Chair or stool"],["mat","Mat"]];
let I = null;

const allAssets = () => [].concat(...(window.AssetLibrary ? AssetLibrary.libraries() : []).map(l => l.assets));
const akey = a => `${a._libraryName || ""}/${a.id}`;
const byKey = k => allAssets().find(a => akey(a) === k) || null;
const isStd = a => a._libraryName === AssetLibrary.STD_NAME || AssetLibrary.findStandard(a.id) === a;
const size = a => `${+(+a.widthFt).toFixed(1)} × ${+(+a.depthFt).toFixed(1)} ft`;

function open(opts){
  opts = opts || {};
  close();
  I = { step:"paste", text:opts.text || "", roomId:opts.roomId || "", rows:[], errors:[], canStd:false, back:document.activeElement };
  const el = document.createElement("div"); el.id = "importListBackdrop"; el.className = "modal-backdrop open";
  el.innerHTML = `<div class="modal il" role="dialog" aria-modal="true" aria-labelledby="ilTitle">
    <div class="modal-hdr"><h2 id="ilTitle">Import list</h2><span class="mh-sub" id="ilSub"></span><button type="button" class="mh-close" id="ilClose" aria-label="Close">×</button></div>
    <div class="modal-body" id="ilBody"></div><div class="modal-ftr" id="ilFoot"></div>
    <input type="file" id="ilFile" accept=".csv,text/csv,.txt,.tsv" hidden></div>`;
  document.body.appendChild(el);
  $("ilClose").addEventListener("click", close);
  el.addEventListener("keydown", e => { if(e.key === "Escape"){ e.stopPropagation(); close(); } });
  $("ilFile").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if(f) f.text().then(t => { if(!I) return; I.text = t; review(); }); });
  draw();
  const ready = window.AssetLibrary ? AssetLibrary.loadStarter() : Promise.resolve();
  ready.then(() => AssetLibrary.canSave()).then(ok => { if(!I) return; I.canStd = !!ok; if(opts.review && I.text) review(); else if(I.step === "review") draw(); });
}
function close(){ const e = $("importListBackdrop"); if(e) e.remove(); const b = I && I.back; I = null; if(b && b.isConnected && b.focus) b.focus(); }

function review(){
  const p = Boe.parseList(I.text);
  if(!p.rows.length){ I.step = "paste"; I.errors = [p.errors.join(" ") || "Nothing to import: type one tool per line."]; draw(); return; }
  const assets = allAssets(), ix = Boe.matchIndex(assets);
  const old = new Map(I.rows.map(r => [r.src, r]));             // keep choices already made when the list is edited
  I.errors = p.errors;
  I.rows = p.rows.map((r, i) => {
    const src = [r.item, r.make, r.model].join("|").toLowerCase(), o = old.get(src);
    const cands = Boe.matchCandidates(r, assets, 6, ix), top = cands[0];
    const room = r.room ? "name:" + r.room : I.roomId;
    if(o) return Object.assign({}, o, { qty:r.qty, room:r.room ? room : o.room, id:i });
    return { id:i, src, item:r.item, qty:r.qty, room, make:r.make, model:r.model, cands,
             pick:top && top.score >= Boe.MATCH_MIN ? akey(top.asset) : "custom", touched:false, searching:false,
             c:{ name:r.item, w:3, h:2, kind:"tool", doc:"", save:"", cat:"" } };
  });
  I.step = "review"; draw();
}
function levelOf(r){
  if(r.pick === "custom") return ["new", "New"];
  if(r.touched) return ["ok", "Chosen"];
  const c = r.cands.find(x => akey(x.asset) === r.pick); if(!c) return ["ok", "Chosen"];
  const n = r.cands.filter(x => x.level === "exact" && Math.abs(x.score - c.score) < 0.5).length;
  return c.level === "exact" && n < 2 ? ["ok", "Match"] : c.level === "good" ? ["ok", "Likely"] : ["check", "Check"];
}
function roomOpts(sel){
  const names = [...new Set(I.rows.map(r => r.room).filter(x => String(x).startsWith("name:")).map(x => x.slice(5)))];
  const have = new Map(Boe.rooms().map(r => [r.name.trim().toLowerCase(), r]));
  const at = v => String(v).startsWith("name:") && have.has(v.slice(5).trim().toLowerCase()) ? have.get(v.slice(5).trim().toLowerCase()).id : v;
  sel = at(sel);
  return `<option value="">Not in a room</option>${Boe.rooms().map(r => `<option value="${esc(r.id)}" ${r.id === sel ? "selected" : ""}>${esc(r.name)}</option>`).join("")}` +
    names.filter(n => !have.has(n.trim().toLowerCase())).map(n => `<option value="${esc("name:" + n)}" ${"name:" + n === sel ? "selected" : ""}>${esc(n)} (new room)</option>`).join("");
}
function rowHtml(r){
  const lv = levelOf(r), a = r.pick !== "custom" && byKey(r.pick);
  const opts = r.cands.map(c => c.asset).concat(a && !r.cands.some(c => akey(c.asset) === r.pick) ? [a] : []);
  const other = a && (r.make || r.model) && lv[0] === "check" ? `<small>Your list says ${esc([r.make, r.model].filter(Boolean).join(" "))}; this has ${a.make ? esc(a.make) + "'s" : "typical"} values.</small>` : "";
  let h = `<div class="il-row ${lv[0]}" data-r="${r.id}">
    <span><input type="number" min="1" max="200" value="${r.qty}" data-f="qty" aria-label="Quantity of ${esc(r.item)}"></span>
    <span class="il-item"><b>${esc(r.item)}</b>${r.make || r.model ? `<small>${esc([r.make, r.model].filter(Boolean).join(" "))}</small>` : ""}</span>
    <span class="il-match"><span class="il-pick"><select data-f="pick" aria-label="Library item for ${esc(r.item)}">
        ${opts.length ? `<optgroup label="From the library">${opts.map(x => `<option value="${esc(akey(x))}" ${akey(x) === r.pick ? "selected" : ""}>${esc(x.label)} · ${size(x)}${isStd(x) ? "" : " · " + esc(x._libraryName)}</option>`).join("")}</optgroup>` : ""}
        <option value="custom" ${r.pick === "custom" ? "selected" : ""}>New custom item</option></select>
      <button type="button" class="link-btn" data-f="find" aria-expanded="${r.searching}">Search…</button></span>
      ${r.searching ? `<input type="search" data-f="search" list="ilNames" placeholder="Type a library item's name" aria-label="Search the library for ${esc(r.item)}">` : ""}${other}</span>
    <span class="il-lv ${lv[0]}">${lv[1]}</span>
    <span><select data-f="room" aria-label="Room for ${esc(r.item)}">${roomOpts(r.room)}</select></span>
    <button type="button" class="il-x" data-f="rm" aria-label="Leave out ${esc(r.item)}" title="Leave out">×</button>`;
  if(r.pick === "custom"){ const c = r.c, cats = (AssetLibrary.libraries().find(l => l.builtIn) || {}).categories || [];
    h += `<div class="il-new"><label>Name <input type="text" data-c="name" value="${esc(c.name)}"></label>
      <label>Width (ft) <input type="number" min="0.1" step="0.1" data-c="w" value="${c.w}"></label><label>Depth (ft) <input type="number" min="0.1" step="0.1" data-c="h" value="${c.h}"></label>
      <label>Kind <select data-c="kind">${KINDS.map(([v, t]) => `<option value="${v}" ${c.kind === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="wide">Datasheet link <input type="url" data-c="doc" value="${esc(c.doc)}" placeholder="https://… (optional)"></label>
      <label>Also save to <select data-c="save"><option value="">This project only</option><option value="mine" ${c.save === "mine" ? "selected" : ""}>My library</option><option value="std" ${c.save === "std" ? "selected" : ""} ${I.canStd ? "" : "disabled"}>Standard library${I.canStd ? "" : " (needs the SPACE dev server)"}</option></select></label>
      ${c.save === "std" ? `<label>Category <select data-c="cat"><option value="">Choose…</option>${cats.map(x => `<option value="${esc(x.id)}" ${c.cat === x.id ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>` : ""}</div>`; }
  return h + `</div>`;
}
function counts(){ const n = { items:0, ok:0, check:0, new:0 }; for(const r of I.rows){ n.items += r.qty; n[levelOf(r)[0]]++; } return n; }
function subText(){ const n = counts(); return `${I.rows.length} line${I.rows.length === 1 ? "" : "s"}: ${n.ok} matched${n.check ? `, ${n.check} to check` : ""}${n.new ? `, ${n.new} new` : ""}`; }
function draw(){
  const body = $("ilBody"), foot = $("ilFoot"); if(!body || !I) return;
  const err = I.errors.length ? `<p class="il-err" role="alert">${esc(I.errors.slice(0, 4).join(" "))}</p>` : "";
  if(I.step === "paste"){
    $("ilSub").textContent = "";
    body.innerHTML = `${err}<label class="il-lbl" for="ilText">Your tools, one per line</label>
      <textarea id="ilText" rows="12" placeholder="Wood shop:&#10;2x drill press&#10;SawStop table saw&#10;Band saw&#10;&#10;Metal shop:&#10;Bridgeport mill&#10;TIG welder x2">${esc(I.text)}</textarea>
      <p class="help-text">Quantities like <b>2x</b>, <b>x3</b> or <b>(4)</b> are read. A line ending in a colon is the room for the lines under it. You can paste cells from a spreadsheet, or a CSV with Room, Item, Qty, Make and Model columns.</p>
      <label class="il-lbl il-inline">Room for lines without one <select id="ilRoom">${roomOpts(I.roomId)}</select></label>`;
    foot.innerHTML = `<button type="button" class="btn" id="ilOpen">Open a file…</button><span style="flex:1"></span><button type="button" class="btn" id="ilCancel">Cancel</button><button type="button" class="btn primary" id="ilNext">Match to the library</button>`;
    $("ilText").addEventListener("input", e => { I.text = e.target.value; });
    $("ilRoom").addEventListener("change", e => { I.roomId = e.target.value; });
    $("ilOpen").addEventListener("click", () => $("ilFile").click());
    $("ilCancel").addEventListener("click", close); $("ilNext").addEventListener("click", review);
    $("ilText").focus();
    return;
  }
  const top = body.scrollTop, n = counts();
  $("ilSub").textContent = subText();
  body.innerHTML = `${err}<div class="il-table"><div class="il-row head" aria-hidden="true"><span>Qty</span><span>Your list</span><span>Library item</span><span></span><span>Room</span><span></span></div>${I.rows.map(rowHtml).join("")}</div>
    ${n.new > 1 ? `<p class="il-all">For all ${n.new} new items: <button type="button" class="link-btn" data-all="mine">also save to My library</button> · <button type="button" class="link-btn" data-all="">this project only</button></p>` : ""}
    <datalist id="ilNames">${allAssets().map(a => `<option value="${esc(a.label)}">`).join("")}</datalist>`;
  foot.innerHTML = `<button type="button" class="btn" id="ilBack">← Edit the list</button><span style="flex:1"></span><button type="button" class="btn" id="ilCancel">Cancel</button><button type="button" class="btn primary" id="ilAdd" ${I.rows.length ? "" : "disabled"}>Add ${n.items} item${n.items === 1 ? "" : "s"}</button>`;
  body.scrollTop = top;
  $("ilBack").addEventListener("click", () => { I.step = "paste"; I.errors = []; draw(); });
  $("ilCancel").addEventListener("click", close); $("ilAdd").addEventListener("click", add);
  body.querySelectorAll("[data-all]").forEach(b => b.addEventListener("click", () => { for(const r of I.rows) if(r.pick === "custom") r.c.save = b.dataset.all; draw(); }));
  body.querySelectorAll(".il-row[data-r]").forEach(el => wireRow(el, I.rows.find(r => r.id === +el.dataset.r)));
}
function refocus(id, sel){ const e = document.querySelector(`.il-row[data-r="${id}"] ${sel}`); if(e) e.focus(); }
function wireRow(el, r){
  const f = k => el.querySelector(`[data-f="${k}"]`);
  f("qty").addEventListener("input", e => { const v = parseInt(e.target.value, 10); if(v > 0){ r.qty = Math.min(200, v); $("ilSub").textContent = subText(); const n = counts().items; $("ilAdd").textContent = `Add ${n} item${n === 1 ? "" : "s"}`; } });
  f("pick").addEventListener("change", e => { r.pick = e.target.value; r.touched = true; r.searching = false; draw(); refocus(r.id, '[data-f="pick"]'); });
  f("room").addEventListener("change", e => { r.room = e.target.value; });
  f("rm").addEventListener("click", () => { I.rows = I.rows.filter(x => x !== r); draw(); });
  f("find").addEventListener("click", () => { r.searching = !r.searching; draw(); refocus(r.id, r.searching ? '[data-f="search"]' : '[data-f="find"]'); });
  const s = f("search");
  if(s) s.addEventListener("change", () => { const v = s.value.trim(); if(!v) return; const as = allAssets();
    const a = as.find(x => x.label.toLowerCase() === v.toLowerCase()) || (Boe.matchCandidates({ item:v }, as, 1)[0] || {}).asset;
    if(!a){ s.setCustomValidity("Nothing in the library matches."); s.reportValidity(); return; }
    r.pick = akey(a); r.touched = true; r.searching = false; draw(); refocus(r.id, '[data-f="pick"]'); });
  el.querySelectorAll("[data-c]").forEach(i => i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => { const k = i.dataset.c; r.c[k] = i.type === "number" ? parseFloat(i.value) : i.value;
    if(k === "save"){ draw(); refocus(r.id, `[data-c="${k}"]`); } }));
}
function add(){
  // what a new item needs before it can be added
  for(const r of I.rows){ if(r.pick !== "custom") continue; const c = r.c, bad = !String(c.name).trim() ? "name" : !(c.w > 0) ? "w" : !(c.h > 0) ? "h" : c.doc.trim() && !/^https?:\/\/\S+$/i.test(c.doc.trim()) ? "doc" : c.save === "std" && !c.cat ? "cat" : null;
    if(bad){ const e = document.querySelector(`.il-row[data-r="${r.id}"] [data-c="${bad}"]`); e.setCustomValidity({ name:"Give it a name.", w:"Enter a width.", h:"Enter a depth.", doc:"Enter a web address starting with https://", cat:"Choose a category." }[bad]); e.reportValidity();
      e.addEventListener("input", () => e.setCustomValidity(""), { once:true }); e.addEventListener("change", () => e.setCustomValidity(""), { once:true }); return; } }
  const rows = I.rows.map(r => { const c = r.c, isNew = String(r.room).startsWith("name:");
    return { src:r, room:isNew ? r.room.slice(5) : "", roomId:isNew ? "" : r.room, qty:r.qty, make:r.make, model:r.model, item:r.pick === "custom" ? String(c.name).trim() : r.item,
             asset:r.pick === "custom" ? null : byKey(r.pick), custom:r.pick === "custom" ? { w:c.w, h:c.h, kind:c.kind, docs:c.doc.trim() ? [{ label:"Datasheet", url:c.doc.trim() }] : [] } : null }; });
  const V = window.ProjectViews, undo = V.undoPoint(), res = Boe.importRows(rows);
  // new items that also go to a library (one library item per name)
  const std = [], mine = new Set();
  for(const it of res.items){ if(it.asset || !it.defs.length) continue; const c = it.row.src.c, name = it.row.item.toLowerCase();
    if(c.save === "mine"){ if(!mine.has(name)){ mine.add(name); AssetLibrary.saveToMyLibrary(it.defs[0]); } }
    else if(c.save === "std"){ const o = std.find(x => x.name === name); if(o) o.defs.push(...it.defs); else std.push({ name, cat:c.cat, defs:it.defs.slice() }); } }
  close();
  V._U.startHint = null; V.changed();
  const msg = extra => V.toast(`Added ${res.added} item${res.added === 1 ? "" : "s"}${res.newRooms ? ` and ${res.newRooms} room${res.newRooms > 1 ? "s" : ""}` : ""}: ${res.matched} line${res.matched === 1 ? "" : "s"} from the library${res.custom.length ? `, ${res.custom.length} new` : ""}.${mine.size ? ` ${mine.size} saved to My library.` : ""}${extra || ""}`, undo);
  msg();
  if(std.length) std.reduce((p, s) => p.then(list => AssetLibrary.addToStandard(s.defs, s.cat, "Added from an equipment list").then(r => list.concat(r.asset.label), e => { list.err = `${s.defs[0].label}: ${e.message || e}`; return list; })), Promise.resolve([]))
    .then(list => { V.changed(); msg(`${list.length ? ` Added to the standard library: ${esc(list.join(", "))}.` : ""}${list.err ? ` Couldn't add ${esc(list.err)}.` : ""}`); });
}
window.ImportList = { open, close, _state:() => I };
})();
