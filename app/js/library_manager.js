"use strict";
/* ==================================================================
   LIBRARY MANAGER
     #/library           every standard (and own / imported) library item with
                         its version, datasheet, work zones and use here
     info(asset | def)   one item: size, values, datasheets, sources, versions,
                         and the version picker (pickVersion: any saved version)
     reviewUpdates()     library items this project uses that have changed since
                         it was made: what changed, take it or keep this version
   A project never takes new library values by itself (js/asset_library.js).
   ================================================================== */
(function(){
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const P = { q:"", cat:"all", show:"all" };
const PPE = { eye:"eye protection", hearing:"hearing protection", gloves:"gloves", respirator:"respirator", faceshield:"face shield", closedtoe:"closed-toe shoes", apron:"apron", noLoose:"no loose clothing", training:"training" };
const KIND = { datasheet:"Datasheet", manual:"Manual", safety:"Safety", cad:"Drawing", page:"Link" };
const ZN = { drawn:"Drawn", guess:"First guess", none:"None" };
const SPEC = { widthIn:"Width (in)", depthIn:"Depth (in)", heightIn:"Height (in)", weightLb:"Weight (lb)", power:"Power", exhaustCfm:"Exhaust (cfm)", clearanceIn:"Clearance (in)", workArea:"Work area", laserPowerW:"Laser power (W)" };
const url = u => /^https?:\/\//i.test(u || "") ? u : "#";
const L = () => window.AssetLibrary;
const refreshAll = () => { if(window.ProjectViews) ProjectViews.refresh(); if(window.Engine && $("eng-props")) Engine.render(); };

/* ---------------- dialog shell ---------------- */
function dialog(id, title, sub, body, foot, cls){
  shut(id);
  const el = document.createElement("div"); el.id = id; el.className = "modal-backdrop open"; el._back = document.activeElement;
  el.innerHTML = `<div class="modal ${cls || "wide"}" role="dialog" aria-modal="true" aria-labelledby="${id}T"><div class="modal-hdr"><h2 id="${id}T">${title}</h2><span class="mh-sub">${sub || ""}</span><button type="button" class="mh-close" data-x aria-label="Close">×</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-ftr">${foot}</div>` : ""}</div>`;
  document.body.appendChild(el);
  el.querySelectorAll("[data-x]").forEach(b => b.addEventListener("click", () => shut(id)));
  el.addEventListener("keydown", e => { if(e.key === "Escape"){ e.stopPropagation(); shut(id); } });
  el.querySelector(".mh-close").focus();
  return el;
}
function shut(id){ const e = $(id); if(!e) return; const b = e._back; e.remove(); if(b && b.isConnected && b.focus) b.focus(); }

/* ---------------- updates ---------------- */
// Changes worth telling the user about unasked: a later version, not dismissed.
function pending(){ return L() ? L().updates().filter(u => u.state === "newer" && !u.skipped) : []; }
function bannerHtml(){
  const n = pending().length; if(!n) return "";
  return `<div class="pv-banner" id="libUpdBanner" role="status"><span><b>${n} library item${n === 1 ? " has" : "s have"} a newer version.</b> This project still uses the version${n === 1 ? "" : "s"} it was made with; nothing has changed here.</span><button type="button" class="btn sm" data-libupd>Review changes…</button></div>`;
}
function updHtml(u, i){
  const n = u.defs.length, name = u.asset ? u.asset.label : labelBase(u.defs[0].label);
  const head = u.state === "pick" ? `${u.from ? `version ${u.from}` : "version not recorded"} → ${u.to}` : u.state === "newer" ? `version ${u.from} → ${u.to}` : u.state === "older" ? `this project has version ${u.from}; the library here has ${u.to}` : u.state === "gone" ? "no longer in the library" : `version not recorded; the library has ${u.to}`;
  const hist = u.state === "pick" ? (u.asset.history || []) : u.asset && u.from ? (u.asset.history || []).filter(h => h.rev > u.from) : [];
  let h = `<section class="lu" data-u="${i}"><div class="lu-h"><b>${esc(name)}</b><span class="mute">${esc(head)} · ${n} item${n === 1 ? "" : "s"} here${u.skipped ? " · kept" : ""}</span></div>`;
  if(u.state === "gone") return h + `<p class="help-text">The project keeps its own copy of the values, so nothing is lost.</p></section>`;
  if(hist.length) h += `<p class="lu-note">${hist.map(x => `v${x.rev}, ${esc(x.date || "")}: ${esc(x.note || "")}${x.by ? ` (${_who(x.by)})` : ""}`).join("<br>")}</p>`;
  const un = u.state === "unrecorded" || (u.state === "pick" && !u.base);
  h += `<div class="lu-t"><div class="lu-r head"><span></span><span>${un ? "In this project" : "Was"}</span><span>${un ? "In the library" : "Now"}</span><span></span></div>${u.fields.map(f => `<div class="lu-r"><b>${esc(f.label)}</b><span>${esc(f.from)}</span><span>${esc(f.to)}${f.from === f.to ? " (details changed)" : ""}</span><span>${f.mine.length
    ? `<label class="lu-mine"><input type="checkbox" data-take="${esc(f.key)}"> ${un ? "Use the library's" : `Replace yours${f.mineText && f.mineText !== f.from ? ` (${esc(f.mineText)})` : ""}`}</label>` : ""}</span></div>`).join("") || `<div class="lu-r"><span>Notes only</span></div>`}</div>`;
  if(!un && u.fields.some(f => f.mine.length)) h += `<p class="help-text">Values you changed in this project are kept unless you tick Replace yours.</p>`;
  return h + `<div class="lu-b"><button type="button" class="btn" data-do="update">${u.state === "pick" ? `Use version ${u.to}` : un ? "Use the ticked values" : u.state === "older" ? `Go back to version ${u.to}` : `Update to version ${u.to}`}</button>${u.state === "newer" && !u.skipped ? `<button type="button" class="link-btn" data-do="keep">Keep version ${u.from}</button>` : ""}</div></section>`;
}
// Undo covers the other configurations' positions too (a size change moves edges there).
function undoable(){
  const V = window.ProjectViews, u = V.undoPoint(), pz = JSON.stringify(Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, p.zones || {}])));
  return () => { const o = JSON.parse(pz); for(const k in o) if(PRESETS[k]) PRESETS[k].zones = o[k]; u(); refreshAll(); };
}
function reviewUpdates(){
  const all = L().updates(), by = s => all.filter(u => u.state === s), newer = by("newer"), rest = [...by("older"), ...by("unrecorded"), ...by("gone")];
  const list = [...newer, ...rest], open = newer.filter(u => !u.skipped);
  const body = (newer.length ? newer.map((u, i) => updHtml(u, i)).join("") : `<p>Every library item in this project is at the version the library has now.</p>`) +
    (rest.length ? `<details class="lu-rest" ${newer.length ? "" : "open"}><summary>${rest.length} more that differ${rest.length === 1 ? "s" : ""} from the library</summary><p class="help-text">Placed before versions were recorded, made with a later library than this one, or no longer in it. The project's own values stay in use.</p>${rest.map((u, i) => updHtml(u, newer.length + i)).join("")}</details>` : "");
  const el = dialog("libUpdates", "Library changes", "this project keeps its own values until you update", body,
    `<button type="button" class="btn" data-x>Close</button>${open.length > 1 ? `<button type="button" class="btn primary" data-all>Update all ${open.length}</button>` : ""}`);
  const done = (msg, undo) => { ProjectViews.changed({ sync:true }); refreshAll(); if(L().updates().some(u => u.state === "newer" && !u.skipped)) reviewUpdates(); else shut("libUpdates"); ProjectViews.toast(msg, undo); };
  el.querySelectorAll("[data-do]").forEach(b => b.addEventListener("click", () => {
    const sec = b.closest("[data-u]"), u = list[+sec.dataset.u], undo = undoable();
    if(b.dataset.do === "keep"){ L().keepVersion(u); done(`Keeping version ${u.from} of <b>${esc(u.asset.label)}</b>.`, undo); return; }
    const take = [...sec.querySelectorAll("[data-take]:checked")].map(x => x.dataset.take);
    const n = L().applyUpdate(u, { take }); done(`<b>${esc(u.asset.label)}</b>: ${n} item${n === 1 ? "" : "s"} now on version ${u.to}.`, undo);
  }));
  const a = el.querySelector("[data-all]"); if(a) a.addEventListener("click", () => { const undo = undoable(); let n = 0; for(const u of open) n += L().applyUpdate(u); done(`Updated ${open.length} library items (${n} in this project). Values you had changed were kept.`, undo); });
}

/* ---------------- version picker ---------------- */
// Move project items to a saved version: the same review as an update (values
// you changed here are kept unless ticked), then back to the item (reopen).
function pickVersion(a, rev, defs, reopen){
  L().versionRows(a.id, rev, defs).then(rows => {
    if(!rows){ ProjectViews.toast(`Couldn't load version ${rev} of <b>${esc(a.label)}</b>.`); return; }
    if(!rows.length){ ProjectViews.toast(`Already on version ${rev}.`); return; }
    shut("libInfo");
    const el = dialog("libPick", `${esc(a.label)}: use version ${rev}`, "only the items in this project change; the library stays as it is", rows.map((u, i) => updHtml(u, i)).join(""),
      `<button type="button" class="btn" data-x>Cancel</button>`);
    el.querySelectorAll("[data-do]").forEach(b => b.addEventListener("click", () => {
      const sec = b.closest("[data-u]"), u = rows[+sec.dataset.u], undo = undoable();
      const take = [...sec.querySelectorAll("[data-take]:checked")].map(x => x.dataset.take);
      const n = L().useVersion(u, { take });
      sec.remove(); ProjectViews.changed({ sync:true }); refreshAll();
      ProjectViews.toast(`<b>${esc(a.label)}</b>: ${n} item${n === 1 ? "" : "s"} now on version ${rev}.`, undo);
      if(!el.querySelector("[data-u]")){ shut("libPick"); if(reopen) reopen(); }
    }));
  });
}

/* ---------------- one item ---------------- */
function usesOf(a){ return allZoneDefsAll().filter(d => d && d.library && d.library.assetId === a.id && (d.library.library || L().STD_NAME) === (a._libraryName || L().STD_NAME)); }
// x: a library asset, or a project item (its library item is shown, with this project's version)
// Who published and approved a version (set when it is merged into the standard library).
const _who = p => !p ? "" : esc([p.name, p.github ? "@" + p.github : "", p.space ? `(${p.space})` : ""].filter(Boolean).join(" "));
function whoHtml(h){
  if(!h || (!h.by && !h.approvedBy)) return "";
  return `<br><small class="mute">${h.by ? `Published by ${_who(h.by)}` : "Publisher not recorded"}${h.approvedBy ? ` · approved by ${_who(h.approvedBy)}` : ""}</small>`;
}
function info(x){
  const def = x && x.library && typeof x.library === "object" ? x : null;
  const a = def ? L().findAsset(def.library.library || "", def.library.assetId) || L().pinOf(def) : x;
  if(!a) return;
  const std = L().findStandard(a.id) === a, rev = L().revOf(a), uses = usesOf(a), docs = a.docs || [], sp = a.specs || {};
  const r = (k, v) => v === undefined || v === null || v === "" ? "" : `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const rate = v => Number.isFinite(v) ? `${v} of 4` : "";
  const here = [...new Set(uses.map(d => d.library.rev || 0))].sort();
  const hist = (a.history || []).slice().reverse();
  // the version picker: any saved version of a standard item, for every use here (or only the one opened)
  const picks = std && uses.length ? uses : [];
  const verBtn = r => !picks.length || !L().hasCopy(a.id, r) ? "" : picks.some(d => (d.library.rev || 0) !== r) ? ` <button type="button" class="link-btn" data-use="${r}">Use this version</button>` : "";
  const hereTag = r => here.includes(r) ? ` <span class="li-here">in this project</span>` : "";
  const body = `<dl class="li-dl">
      ${r("Make and model", a.make ? esc([a.make, a.model].filter(Boolean).join(" ")) : "Typical values, not one model")}
      ${r("Footprint", `${a.widthFt} × ${a.depthFt} ft${a.footprint && (a.footprint.shapes || []).length ? ", drawn outline" : ""}`)}
      ${r("Work zones", ZN[L().zonesState(a)])}
      ${a.elementClass === "tool" ? r("Risk", Number.isFinite(a.risk) ? a.risk + " of 5" : "") + r("Noise", Number.isFinite(a.noiseDba) ? a.noiseDba + " dBA" : "") + r("Fire", rate(a.flammability)) + r("Fumes", rate(a.fumes)) + r("Chemical", rate(a.chemical)) : r("Reach", a.coverageFt ? a.coverageFt + " ft" : "")}
      ${r("PPE", (a.ppe || []).map(k => PPE[k] || k).join(", "))}
      ${r("Water", a.water ? `${a.water.drain ? "needs a floor drain" : "no drain needed"}, leak level ${a.water.leak || 0}` : "")}
      ${Object.keys(sp).filter(k => typeof sp[k] !== "object").map(k => r(SPEC[k] || esc(k.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase())), esc(sp[k]))).join("")}
    </dl>
    ${a.safetyPractices ? `<h3>Safety practices</h3><p>${esc(a.safetyPractices)}</p>` : ""}
    <h3>Datasheets and documents</h3>
    ${docs.length ? `<ul class="li-docs">${docs.map(x => `<li><span class="li-k ${L().docKind(x)}">${KIND[L().docKind(x)]}</span> <a href="${esc(url(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.label)} ↗</a></li>`).join("")}</ul>` : `<p class="mute">No datasheet or manual linked yet.</p>`}
    ${std ? `<form class="li-add" id="liDoc"><select id="liDocK" aria-label="Kind of document"><option>Datasheet</option><option>Manual</option><option>Safety sheet</option><option>CAD drawing</option><option>Product page</option></select><input type="url" id="liDocU" placeholder="https://… on the maker's site" aria-label="Link" required><button class="btn" type="submit">Add link</button></form>` : ""}
    ${(a.sources || []).length || a.valueNotes ? `<h3>Where the values come from</h3>${a.valueNotes ? `<p>${esc(a.valueNotes)}</p>` : ""}${(a.sources || []).length ? `<ul class="li-docs">${a.sources.map(u => `<li><a href="${esc(url(u))}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 80))} ↗</a></li>`).join("")}</ul>` : ""}` : ""}
    <h3>Versions</h3>
    ${hist.length ? `<ul class="li-hist">${hist.map(h => `<li><b>${h.rev}</b> <span class="mute">${esc(h.date || "")}</span> ${esc(h.note || "")}${hereTag(h.rev)}${verBtn(h.rev)}${std && !L().hasCopy(a.id, h.rev) ? ` <small class="mute">(no saved copy)</small>` : ""}${whoHtml(h)}<small class="mute li-chg" data-chg="${h.rev}"></small></li>`).join("")}${hist[hist.length - 1].rev > 1 ? `<li><b>1</b> Original${hereTag(1)}${verBtn(1)}</li>` : ""}</ul>` : `<p class="mute">Version ${rev}, the original. Each saved change adds an entry here.</p>`}
    ${def && picks.length > 1 && L().savedVersions(a.id).length > 1 ? `<label class="li-only"><input type="checkbox" id="liOnly"> Change only the selected one, not all ${picks.length} in this project</label>` : ""}
    ${uses.length ? `<p>${uses.length} in this project, ${here.length === 1 && here[0] === rev ? "on this version." : `on version ${here.map(v => v || "not recorded").join(", ")}. <button type="button" class="link-btn" data-upd>See what changed</button>`}</p>` : ""}`;
  const el = dialog("libInfo", esc(a.label), `${esc(a._libraryName || L().STD_NAME)} · version ${rev}${a.updated ? ", " + esc(a.updated) : ""}`, body,
    `${std ? `<button type="button" class="btn" data-edit>Edit footprint and values…</button>` : ""}<button type="button" class="btn primary" data-x>Close</button>`, "wide li");
  const up = el.querySelector("[data-upd]"); if(up) up.addEventListener("click", () => { shut("libInfo"); reviewUpdates(); });
  el.querySelectorAll("[data-use]").forEach(b => b.addEventListener("click", () => {
    const only = $("liOnly") && $("liOnly").checked;
    pickVersion(a, +b.dataset.use, only ? [def] : picks, () => info(x));
  }));
  // what each saved version changed from the one before it
  const revs = std ? L().savedVersions(a.id) : [];
  if(revs.length > 1) Promise.all(revs.map(r => L().fetchVersion(a.id, r))).then(cs => {
    for(let i = 1; i < cs.length; i++){
      const t = el.querySelector(`[data-chg="${revs[i]}"]`); if(!t || !cs[i] || !cs[i - 1]) continue;
      const f = L().changedFields(cs[i - 1], cs[i]);
      t.innerHTML = `<br>${f.length ? "Changed from version " + revs[i - 1] + ": " + esc(f.join(", ")) : "Same values as version " + revs[i - 1]}`;
    }
  });
  const ed = el.querySelector("[data-edit]"); if(ed) ed.addEventListener("click", () => { shut("libInfo"); L().editAsset(a, (err, res, as) => { saved(err, res, as); }); });
  const f = el.querySelector("#liDoc"); if(f) f.addEventListener("submit", e => { e.preventDefault(); const u = $("liDocU").value.trim(), k = $("liDocK").value;
    if(!/^https?:\/\//i.test(u)) return;
    const b = Object.assign({}, a, { docs:docs.concat([{ label:k, url:u }]) });
    L().saveStandardAsset(b, { note:`${k} link added` }).then(res => { saved(null, res, b); info(L().findStandard(a.id)); }, err => saved(err, null, b)); });
}
function saved(err, res, a){
  // in Edit plan the message goes to its hint line (the page's toast sits under the editor)
  const say = window.Engine && Engine.isOpen && Engine.isOpen() ? m => Engine.notify(m) : m => ProjectViews.toast(m);
  say(err ? `Couldn't save ${esc(a.label)}: ${esc(err.message || err)}.` : res.unchanged ? `Nothing changed in <b>${esc(a.label)}</b>.` : res.saved ? `Saved <b>${esc(a.label)}</b> as version ${res.rev}${res.path ? ` to <code>${esc(res.path)}</code>` : ""}. Projects that use it keep the version they have.`
    : `Downloaded <b>${esc(a.id)}.json</b> (version ${res.rev}). This page can't write to the library: put the file in standard-library/assets/${esc(a.category)}/, or send it in as a contribution.`);
  refreshAll();
  if(window.Engine && Engine.refreshPalette) Engine.refreshPalette();
  // copies already in this project keep the version they were placed from: offer to update them now
  if(!err && res && res.saved && !res.unchanged){
    const u = pending().find(x => x.asset && x.asset.id === a.id), n = u ? u.defs.length : 0;
    if(n) setTimeout(() => {
      say(`Saved <b>${esc(a.label)}</b> as version ${res.rev}. <b>${n}</b> item${n === 1 ? "" : "s"} in this project still use${n === 1 ? "s" : ""} version ${u.from}. <button type="button" class="link-btn" id="libUpdNow">Update ${n === 1 ? "it" : "them"}…</button>`);
      const b = document.getElementById("libUpdNow"); if(b) b.addEventListener("click", () => reviewUpdates());
    }, 0);
  }
}

/* ---------------- #/library ---------------- */
function rows(){
  const lib = L().libraries(), out = [];
  const used = new Map(); for(const d of allZoneDefsAll()) if(d.library && d.library.assetId){ const k = `${d.library.library || L().STD_NAME}/${d.library.assetId}`; used.set(k, (used.get(k) || 0) + 1); }
  const upd = new Set(L().updates().filter(u => u.state === "newer").map(u => u.asset));
  for(const l of lib){ const cats = Object.fromEntries((l.categories || []).map(c => [c.id, c.label]));
    for(const a of l.assets) out.push({ a, lib:l, cat:cats[a.category] || a.category || "", used:used.get(`${a._libraryName || l.name}/${a.id}`) || 0, upd:upd.has(a), zones:L().zonesState(a), ds:L().hasDatasheet(a) }); }
  return out;
}
const SHOW = [["all","Everything",() => true],["used","In this project",r => r.used],["upd","Newer than this project's",r => r.upd],["nods","Branded, no datasheet",r => r.a.make && !r.ds],["guess","Work zones are a guess",r => r.zones === "guess"],["mine","My library and imported",r => !r.lib.builtIn]];
function pageHtml(){
  const all = rows(), q = P.q.trim().toLowerCase(), f = (SHOW.find(s => s[0] === P.show) || SHOW[0])[2], std = L().libraries().find(l => l.builtIn);
  const list = all.filter(r => f(r) && (P.cat === "all" || r.a.category === P.cat) && (!q || [r.a.label, r.a.make, r.a.model, r.cat, r.a.short].join(" ").toLowerCase().includes(q)));
  return `<div class="pv-page al"><div class="pv-main wide"><a href="#/equipment" class="pv-back">← Back to the equipment list</a>
    <div class="pv-titlebar"><div class="pv-title"><h1>Library</h1><p class="pv-sub">${std ? `<b>${std.assets.length}</b> standard items` : "Loading the library…"}. Every saved change makes a new version; projects stay on the version they were made with until you update them.</p></div>
      <div class="pv-toolbar-r"><button type="button" class="btn" data-libupd>Library changes…</button><a class="btn" href="#/contribute">Contribute…</a></div></div>
    ${bannerHtml()}
    <div class="pv-toolbar"><input type="search" id="lmQ" placeholder="Search make, model or type" aria-label="Search the library" value="${esc(P.q)}">
      <select id="lmCat" aria-label="Category"><option value="all">All categories</option>${((std || {}).categories || []).map(c => `<option value="${esc(c.id)}" ${P.cat === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>
      <label class="pv-lbl">Show <select id="lmShow">${SHOW.map(([v, t, fn]) => `<option value="${v}" ${P.show === v ? "selected" : ""}>${t} (${all.filter(fn).length})</option>`).join("")}</select></label><span class="spacer"></span><span class="mute">${list.length} shown</span></div>
    <div class="al-scroll"><div class="al-table lm" role="table" aria-label="Library items"><div class="al-tr head" role="row">${["Item","Category","Footprint","Version","Datasheet","Work zones","In this project"].map(c => `<span role="columnheader">${c}</span>`).join("")}</div>
      ${list.map(r => `<div class="al-tr" role="row"><span role="cell"><button type="button" class="link lm-n" data-info="${esc((r.a._libraryName || r.lib.name) + "/" + r.a.id)}">${esc(r.a.label)}</button>${r.lib.builtIn ? "" : ` <i class="src-tag ${r.lib.mine ? "mine" : "library"}">${esc(r.lib.mine ? "My library" : "Imported")}</i>`}</span>
        <span role="cell" class="mute">${esc(r.cat)}</span><span role="cell" class="num">${+(+r.a.widthFt).toFixed(1)} × ${+(+r.a.depthFt).toFixed(1)} ft</span><span role="cell" class="num">${L().revOf(r.a)}${r.a.updated ? ` <small class="mute">${esc(r.a.updated)}</small>` : ""}</span>
        <span role="cell">${r.ds ? "Yes" : r.a.make ? `<span class="warn-t">${(r.a.sources || []).length ? "Source links only" : "Missing"}</span>` : `<span class="mute">Generic item</span>`}</span><span role="cell" class="${r.zones === "drawn" ? "" : "mute"}">${ZN[r.zones]}</span>
        <span role="cell">${r.used ? `${r.used}${r.upd ? ` · <span class="warn-t">older version</span>` : ""}` : ""}</span></div>`).join("") || `<div class="bq-none">Nothing matches.</div>`}</div></div>
    ${kitsHtml()}
    <p class="pv-note">Values are the makers' published specs or estimates; each item says which. Found a mistake or have a datasheet? Open the item and add it, or <a href="#/contribute">send your items and corrections</a> to the shared library.</p></div></div>`;
}
// Workstation kits: a saved arrangement of library items (place one from Edit plan → Library).
function kitsHtml(){
  const kits = []; for(const l of L().libraries()) for(const k of L().kitsOf(l)) kits.push({ k, l });
  if(!kits.length) return "";
  const nm = (m, k) => { const a = L().kitMemberAsset(m, k); return (m.level ? esc(m.level) + ": " : "") + (a ? esc(a.label) : `<span class="warn-t">${esc((m.ref && m.ref.id) || m.slot)} (not in the library)</span>`); };
  return `<h2 class="pv-h2" style="margin-top:18px">Workstations</h2><div class="al-scroll"><div class="al-table lmk" role="table" aria-label="Workstation kits"><div class="al-tr head" role="row">${["Workstation","Items","Size","Version","Library"].map(c => `<span role="columnheader">${c}</span>`).join("")}</div>
    ${kits.map(({ k, l }) => `<div class="al-tr" role="row"><span role="cell"><b>${esc(k.label)}</b></span><span role="cell" class="mute">${(k.members || []).map(m => nm(m, k)).join(", ")}</span>
      <span role="cell" class="num">${+(+k.widthFt).toFixed(1)} × ${+(+k.depthFt).toFixed(1)} ft</span><span role="cell" class="num">${L().revOf(k)}${k.updated ? ` <small class="mute">${esc(k.updated)}</small>` : ""}</span><span role="cell">${l.builtIn ? "Standard" : `<i class="src-tag ${l.mine ? "mine" : "library"}">${esc(l.mine ? "My library" : l.name)}</i>`}</span></div>`).join("")}</div></div>`;
}
function show(R){
  R.innerHTML = L() ? pageHtml() : "";
  const q = $("lmQ"); if(q) q.addEventListener("input", () => { P.q = q.value; const p = q.selectionStart; show(R); const n = $("lmQ"); n.focus(); n.setSelectionRange(p, p); });
  const on = (id, k) => { const e = $(id); if(e) e.addEventListener("change", () => { P[k] = e.value; show(R); }); }; on("lmCat", "cat"); on("lmShow", "show");
  wire(R);
}
function wire(R){
  R.querySelectorAll("[data-libupd]").forEach(b => b.addEventListener("click", reviewUpdates));
  R.querySelectorAll("[data-info]").forEach(b => b.addEventListener("click", () => { const k = b.dataset.info, i = k.lastIndexOf("/"), a = L().findAsset(k.slice(0, i), k.slice(i + 1)); if(a) info(a); }));
}
window.LibraryManager = { show, wire, info, reviewUpdates, bannerHtml, pending };
})();
