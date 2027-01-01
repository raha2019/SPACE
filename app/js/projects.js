"use strict";
/* ==================================================================
   PROJECTS — several makerspaces in one browser, and the page routes.

   Storage (all in this browser):
     space.projects.v1   index { active, list:[{ id, name, created, updated, meta }] }
     space.v1.app        the OPEN project's workspace (the app's own autosave)
     space.project.<id>  every other project's workspace (same format)
     IndexedDB "floorPlan"        the open project's floor-plan image
     IndexedDB "floorPlan:<id>"   the others' images
   Opening another project stashes the open one, swaps the target in, and
   reloads the page so the app starts clean on it. Nothing is deleted without
   a copy: the outgoing workspace is written before the incoming one replaces it.

   Routes (location.hash): #/projects · #/equipment · #/assets · #/library · #/contribute · #/layout (#/rooms, now part of Equipment, redirects)
   ================================================================== */
(function(){

const IDX = "space.projects.v1", LIVE = "space.v1.app", NEWKEY = "space.newProject";
const SNAP = id => "space.project." + id;
const IMG = "floorPlan", IMGOF = id => "floorPlan:" + id;
const ROUTES = ["projects","equipment","rooms","assets","library","contribute","layout"];
const esc = s => String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

function readIdx(){ try{ const o = JSON.parse(localStorage.getItem(IDX) || "null"); if(o && Array.isArray(o.list)) return o; }catch(e){} return null; }
function writeIdx(o){ try{ localStorage.setItem(IDX, JSON.stringify(o)); return true; }catch(e){ console.warn("[projects] index not saved:", e && e.message); return false; } }
const newId = () => "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function _idbDel(key){
  if(typeof _idbOpen !== "function") return Promise.resolve();
  return _idbOpen().then(db => new Promise(res => { const tx = db.transaction(_IDB_STORE, "readwrite"); tx.objectStore(_IDB_STORE).delete(key); tx.oncomplete = () => res(); tx.onerror = () => res(); })).catch(() => {});
}
const _get = k => typeof _idbGet === "function" ? _idbGet(k).catch(() => null) : Promise.resolve(null);
const _put = (k, v) => typeof _idbPut === "function" ? _idbPut(k, v).catch(() => {}) : Promise.resolve();

/* ---------- boot: make sure an index exists (the current workspace becomes the first project) ---------- */
function boot(){
  let idx = readIdx();
  if(idx) return idx;
  idx = { active:null, list:[] };
  let raw = null; try{ raw = localStorage.getItem(LIVE); }catch(e){}
  if(raw){
    let name = "My makerspace";
    try{ const s = JSON.parse(raw); name = (s && s.state && s.state.projectInfo && s.state.projectInfo.project) || name; }catch(e){}
    const id = newId();
    idx.list.push({ id, name, created:Date.now(), updated:Date.now(), meta:{} });
    idx.active = id;
  }
  writeIdx(idx);
  return idx;
}
function list(){ const idx = readIdx(); return idx ? idx.list.slice() : []; }
function active(){ const idx = readIdx(); return idx && idx.active ? idx.list.find(p => p.id === idx.active) || null : null; }

/* ---------- after every autosave: refresh the open project's card ---------- */
let _metaTimer = null;
function noteSaved(){
  clearTimeout(_metaTimer);
  if(window.__spaceSwitching) return;
  _metaTimer = setTimeout(() => {
    if(window.__spaceSwitching) return;          // the page is handing over to another project
    const idx = readIdx(); if(!idx || !idx.active) return;
    const p = idx.list.find(x => x.id === idx.active); if(!p) return;
    p.name = (state.projectInfo && state.projectInfo.project) || p.name;
    p.updated = Date.now();
    p.meta = meta();
    writeIdx(idx);
  }, 250);
}
function meta(){
  const s = window.Boe ? Boe.summary() : { rooms:0, items:0, toPlace:0 };
  return { rooms:s.rooms, items:s.items, toPlace:s.toPlace, alts:Object.keys(PRESETS || {}).length,
           score:Number.isFinite(state.score) ? state.score : null, gate:state.gate || null,
           hasPlan:!!(window.Boe && Boe.planRooms().length), thumb:thumb() };
}
// A small picture of the plan for the card: rooms, walls and what's on the plan (feet).
function thumb(){
  const m = state.engineModel; if(!m || !m.nodes) return null;
  const pts = Object.values(m.nodes); if(!pts.length) return null;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const r1 = v => Math.round(v * 10) / 10;
  const out = { vb:[r1(Math.min(...xs)), r1(Math.min(...ys)), r1(Math.max(...xs) - Math.min(...xs)), r1(Math.max(...ys) - Math.min(...ys))], rooms:[], walls:[], els:[] };
  for(const r of (m.rooms || [])) if(r.nodes && r.nodes.every(id => m.nodes[id])) out.rooms.push(r.nodes.map(id => [r1(m.nodes[id].x), r1(m.nodes[id].y)]));
  for(const w of (m.walls || []).slice(0, 200)){ const a = m.nodes[w.a], b = m.nodes[w.b]; if(a && b) out.walls.push([r1(a.x), r1(a.y), r1(b.x), r1(b.y)]); }
  if(window.PlanSync) for(const e of PlanSync.elements().slice(0, 120)){ if(e.structural) continue;
    const d = window.Boe && Boe.defById(e.defId); out.els.push([r1(e.x), r1(e.y), r1(e.w), r1(e.h), d && typeof isFurnitureDef === "function" && isFurnitureDef(d) ? 1 : d && d.elementClass === "amenity" ? 2 : 0]); }
  return out;
}

/* ---------- switching ---------- */
function _stashActive(idx){
  if(!idx.active) return true;
  if(typeof saveAppStateNow === "function") saveAppStateNow();
  const p = idx.list.find(x => x.id === idx.active);
  if(p){ p.meta = meta(); p.name = (state.projectInfo && state.projectInfo.project) || p.name; p.updated = Date.now(); }
  let raw = null; try{ raw = localStorage.getItem(LIVE); }catch(e){}
  if(!raw) return true;
  try{ localStorage.setItem(SNAP(idx.active), raw); return true; }
  catch(e){ alert("This browser's storage is full, so the open project couldn't be put away. Export it (top bar → Export), delete a project you no longer need, and try again."); return false; }
}
async function _imgOut(id){ const url = await _get(IMG); if(url) await _put(IMGOF(id), url); }
async function _imgIn(id){ const url = await _get(IMGOF(id)); if(url){ await _put(IMG, url); await _idbDel(IMGOF(id)); } else await _idbDel(IMG); }

async function open(id, route){
  route = route || "#/equipment";
  const idx = readIdx(); if(!idx || !idx.list.some(p => p.id === id)) return;
  if(idx.active === id){ location.hash = route; return; }
  window.__spaceSwitching = true; clearTimeout(_metaTimer);
  if(!_stashActive(idx)){ window.__spaceSwitching = false; return; }
  if(idx.active) await _imgOut(idx.active);
  let raw = null; try{ raw = localStorage.getItem(SNAP(id)); }catch(e){}
  try{ if(raw) localStorage.setItem(LIVE, raw); else localStorage.removeItem(LIVE); }
  catch(e){ window.__spaceSwitching = false; alert("Couldn't open that project: this browser's storage is full."); return; }
  try{ localStorage.removeItem(SNAP(id)); }catch(e){}
  await _imgIn(id);
  idx.active = id; writeIdx(idx);
  _reload(route);
}
function _reload(route){ location.hash = route; location.reload(); }

// New project. start: "blank" | "image" | "csv" | "file" (fileText = a project JSON).
async function create(name, start, fileText){
  const idx = readIdx() || { active:null, list:[] };
  name = String(name || "").trim() || "New makerspace";
  window.__spaceSwitching = true; clearTimeout(_metaTimer);
  if(!_stashActive(idx)){ window.__spaceSwitching = false; return; }
  if(idx.active) await _imgOut(idx.active);
  try{ localStorage.removeItem(LIVE); }catch(e){}
  await _idbDel(IMG);
  const id = newId();
  idx.list.push({ id, name, created:Date.now(), updated:Date.now(), meta:{} });
  idx.active = id; writeIdx(idx);
  try{ sessionStorage.setItem(NEWKEY, JSON.stringify({ id, name, start:start || "blank", fileText:fileText || null })); }
  catch(e){ try{ sessionStorage.setItem(NEWKEY, JSON.stringify({ id, name, start:"blank" })); }catch(e2){} alert("That project file is too large to open here; use Import in the top bar once the project is open."); }
  _reload("#/equipment");
}
function rename(id, name){
  name = String(name || "").trim(); if(!name) return false;
  const idx = readIdx(); if(!idx) return false;
  const p = idx.list.find(x => x.id === id); if(!p) return false;
  p.name = name;
  if(idx.active === id){
    state.projectInfo = Object.assign({}, state.projectInfo, { project:name });
    if(typeof applyProjectHeader === "function") applyProjectHeader();
    if(typeof saveAppState === "function") saveAppState();
  } else {
    try{ const s = JSON.parse(localStorage.getItem(SNAP(id)) || "null"); if(s && s.state){ s.state.projectInfo = Object.assign({}, s.state.projectInfo, { project:name }); localStorage.setItem(SNAP(id), JSON.stringify(s)); } }catch(e){}
  }
  writeIdx(idx);
  return true;
}
async function duplicate(id){
  const idx = readIdx(); if(!idx) return null;
  const p = idx.list.find(x => x.id === id); if(!p) return null;
  let raw = null;
  if(idx.active === id){ if(typeof saveAppStateNow === "function") saveAppStateNow(); raw = localStorage.getItem(LIVE); }
  else raw = localStorage.getItem(SNAP(id));
  const nid = newId(), name = p.name + " (copy)";
  if(raw){
    try{ const s = JSON.parse(raw); if(s && s.state) s.state.projectInfo = Object.assign({}, s.state.projectInfo, { project:name }); localStorage.setItem(SNAP(nid), JSON.stringify(s)); }
    catch(e){ alert("Couldn't copy the project: this browser's storage is full."); return null; }
  }
  const url = await _get(idx.active === id ? IMG : IMGOF(id)); if(url) await _put(IMGOF(nid), url);
  const fresh = readIdx() || idx;
  fresh.list.push({ id:nid, name, created:Date.now(), updated:Date.now(), meta:JSON.parse(JSON.stringify(p.meta || {})) });
  writeIdx(fresh);
  return nid;
}
async function remove(id){
  const idx = readIdx(); if(!idx) return;
  if(idx.active === id){
    window.__spaceSwitching = true; clearTimeout(_metaTimer);
    try{ localStorage.removeItem(LIVE); }catch(e){}
    await _idbDel(IMG);
    idx.active = null;
  } else {
    try{ localStorage.removeItem(SNAP(id)); }catch(e){}
    await _idbDel(IMGOF(id));
  }
  idx.list = idx.list.filter(p => p.id !== id);
  writeIdx(idx);
  if(window.__spaceSwitching) _reload("#/projects");
}

/* ---------- start (after init): a pending new project, then route ---------- */
function start(){
  let pending = null; try{ pending = JSON.parse(sessionStorage.getItem(NEWKEY) || "null"); sessionStorage.removeItem(NEWKEY); }catch(e){}
  if(pending){
    // a blank project starts with one layout, an empty equipment list, and its name
    for(const k of Object.keys(PRESETS)) if(k !== "current" && PRESETS[k] && !Object.keys(PRESETS[k].zones || {}).length) delete PRESETS[k];
    if(!PRESETS.current) PRESETS.current = { name:"Current configuration", zones:{} };
    if(["Current Configuration","Current layout"].includes(PRESETS.current.name)) PRESETS.current.name = "Current configuration";
    state.boe = { v:1, rooms:[], nonEquip:[] };
    if(pending.fileText){
      try{ const proj = JSON.parse(pending.fileText); applyProject(proj); }
      catch(e){ alert("That project file couldn't be read: " + (e && e.message)); }
    }
    state.projectInfo = Object.assign({}, state.projectInfo, { project:(pending.fileText && state.projectInfo && state.projectInfo.project && pending.start === "file") ? state.projectInfo.project : pending.name });
    if(pending.start === "file" && state.projectInfo.project !== pending.name) rename(pending.id, state.projectInfo.project);
    if(typeof rebuildTabs === "function") rebuildTabs();
    if(typeof applyProjectHeader === "function") applyProjectHeader();
    if(window.ProjectViews) ProjectViews.setStartHint(pending.start);
    evaluate(); render();
    if(typeof saveAppStateNow === "function") saveAppStateNow();
  }
  // keep the header's project name and the index in step
  const nameEl = document.getElementById("piProject");
  if(nameEl) nameEl.addEventListener("blur", () => noteSaved());
  window.addEventListener("hashchange", route);
  route();
}
function current(){
  const h = (location.hash || "").replace(/^#\/?/, "").split(/[/?]/)[0];
  return ROUTES.includes(h) ? h : null;
}
function route(){
  let r = current();
  let idx = readIdx();
  if(!r) r = "projects";
  if(r === "rooms") r = "equipment";        // linking rooms is part of the Equipment page now
  // a project page without an open project: the workspace on screen becomes one
  if(r !== "projects" && (!idx || !idx.active)){
    idx = idx || { active:null, list:[] };
    const id = newId();
    idx.list.push({ id, name:(state.projectInfo && state.projectInfo.project) || "My makerspace", created:Date.now(), updated:Date.now(), meta:{} });
    idx.active = id; writeIdx(idx);
  }
  if(("#/" + r) !== location.hash) history.replaceState(null, "", "#/" + r);
  document.body.dataset.route = r;
  const grid = document.getElementById("appGrid"), pv = document.getElementById("pvRoot");
  const isLayout = r === "layout";
  if(grid) grid.style.display = isLayout ? "" : "none";
  if(pv) pv.hidden = isLayout;
  document.querySelectorAll("#projNav a[data-route]").forEach(a => { const on = a.dataset.route === r || ((r === "assets" || r === "library" || r === "contribute") && a.dataset.route === "equipment");
    a.classList.toggle("on", on); if(on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  if(r === "projects") renderHome();
  else if(!isLayout && window.ProjectViews) ProjectViews.show(r);
  if(isLayout){ if(window.PlanSync) PlanSync.renderStage(); if(typeof render === "function") render(); }
  window.scrollTo(0, 0);
}
function go(r){ location.hash = "#/" + r; }

/* ---------- the Projects home page ---------- */
function ago(t){
  if(!t) return "";
  const s = (Date.now() - t) / 1000;
  if(s < 60) return "just now"; if(s < 3600) return Math.round(s / 60) + " min ago";
  if(s < 86400) return Math.round(s / 3600) + " h ago"; if(s < 172800) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, { month:"short", day:"numeric", year: (Date.now() - t > 3e10 ? "numeric" : undefined) });
}
function thumbSvg(t){
  if(!t || !t.vb || !(t.vb[2] > 0)) return `<div class="ph-none">Equipment list only · no floor plan yet</div>`;
  const pad = Math.max(t.vb[2], t.vb[3]) * 0.04, vb = [t.vb[0] - pad, t.vb[1] - pad, t.vb[2] + 2 * pad, t.vb[3] + 2 * pad].map(v => +v.toFixed(1));
  const sw = Math.max(vb[2], vb[3]) / 140;
  let h = `<svg viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">`;
  for(const r of t.rooms) h += `<polygon points="${r.map(p => p.join(",")).join(" ")}" class="th-room"/>`;
  for(const w of t.walls) h += `<line x1="${w[0]}" y1="${w[1]}" x2="${w[2]}" y2="${w[3]}" class="th-wall" style="stroke-width:${sw * 1.4}"/>`;
  for(const e of t.els) h += `<rect x="${(e[0] - e[2] / 2).toFixed(1)}" y="${(e[1] - e[3] / 2).toFixed(1)}" width="${e[2]}" height="${e[3]}" rx="${sw}" class="th-el th-el${e[4]}"/>`;
  return h + `</svg>`;
}
let _homeQ = "", _homeSort = "recent";
function renderHome(){
  const pv = document.getElementById("pvRoot"); if(!pv) return;
  const idx = readIdx() || { active:null, list:[] };
  if(idx.active && window.Boe){ const p = idx.list.find(x => x.id === idx.active); if(p){ p.meta = meta(); p.name = (state.projectInfo && state.projectInfo.project) || p.name; } }
  let L = idx.list.slice();
  if(_homeQ) L = L.filter(p => p.name.toLowerCase().includes(_homeQ.toLowerCase()));
  L.sort(_homeSort === "name" ? (a, b) => a.name.localeCompare(b.name) : (a, b) => (b.updated || 0) - (a.updated || 0));
  const card = p => {
    const m = p.meta || {}, isActive = p.id === idx.active;
    const tone = m.score == null || !m.hasPlan ? "none" : m.gate === "fail" ? "bad" : m.gate === "warn" ? "warn" : "good";
    const score = !m.hasPlan ? "No plan" : m.score == null ? "—" : `${m.score} · ${m.gate === "fail" ? "Fail" : m.gate === "warn" ? "Check" : "Pass"}`;
    const counts = [`${m.rooms || 0} room${m.rooms === 1 ? "" : "s"}`, `${m.items || 0} item${m.items === 1 ? "" : "s"}`].concat(m.alts > 1 ? [`${m.alts} layouts`] : []).join(" · ");
    return `<article class="ph-card${isActive ? " active" : ""}">
      <button type="button" class="ph-open" data-open="${esc(p.id)}" aria-label="Open ${esc(p.name)}">
        <div class="ph-thumb">${thumbSvg(m.thumb)}</div>
        <div class="ph-body">
          <div class="ph-title"><b>${esc(p.name)}</b><span class="ph-score ${tone}">${esc(score)}</span></div>
          <div class="ph-counts">${esc(counts)}${isActive ? ` · <span class="ph-open-tag">open</span>` : ""}</div>
          ${m.toPlace ? `<div class="ph-toplace"><i></i>${m.toPlace} item${m.toPlace > 1 ? "s" : ""} not on the plan yet</div>` : ""}
        </div>
      </button>
      <div class="ph-foot"><span>Edited ${esc(ago(p.updated))}</span>
        <span class="ph-acts"><button type="button" data-ren="${esc(p.id)}">Rename</button><button type="button" data-dup="${esc(p.id)}">Duplicate</button>${isActive ? `<button type="button" data-exp="1">Export</button>` : ""}<button type="button" class="danger" data-del="${esc(p.id)}">Delete</button></span></div>
    </article>`;
  };
  pv.innerHTML = `<div class="ph">
    <header class="ph-top"><span class="tb-brand">${Brand.logo({ height:20 })}</span><span class="ph-sub">Makerspace layout &amp; safety</span><span class="spacer"></span>
      <button type="button" class="btn tb-btn" id="phAbout">About &amp; disclaimer</button>
      <button type="button" class="btn tb-btn tb-icon-btn" id="phTheme" aria-label="Switch colour theme" title="Switch colour theme">◐</button></header>
    <main class="ph-main">
      <section class="ph-hero"><div><h1>Projects</h1><p>A project is one makerspace: its rooms, the equipment list for each room, and the floor plan you arrange that equipment on.</p></div>
        <div class="ph-hero-btns"><button type="button" class="btn" id="phOpenFile">Open a project file…</button><button type="button" class="btn primary" id="phNew">＋ New project</button></div></section>
      <section aria-labelledby="phStartH"><h2 id="phStartH" class="ph-h">Start a new project</h2>
        <div class="ph-starts">
          <button type="button" class="ph-start" data-start="blank"><span class="ph-ico">＋</span><span><b>Blank project</b><span>Name it, add rooms and list their equipment. Draw the plan whenever you're ready.</span></span></button>
          <button type="button" class="ph-start" data-start="image"><span class="ph-ico">▦</span><span><b>From a floor-plan image</b><span>A PNG, JPG or DXF: set its scale, then trace the rooms in Edit plan.</span></span></button>
          <button type="button" class="ph-start" data-start="csv"><span class="ph-ico">☰</span><span><b>From an equipment list</b><span>Paste your tools or open a CSV; each one is matched to the library.</span></span></button>
        </div></section>
      <section aria-labelledby="phRecentH"><div class="ph-row"><h2 id="phRecentH" class="ph-h">${idx.list.length ? "Your projects" : "No projects yet"}</h2>
        ${idx.list.length > 1 ? `<input type="search" id="phQ" placeholder="Search projects" aria-label="Search projects" value="${esc(_homeQ)}">
        <div class="seg" role="group" aria-label="Sort"><button type="button" data-sort="recent" class="${_homeSort === "recent" ? "on" : ""}">Recent</button><button type="button" data-sort="name" class="${_homeSort === "name" ? "on" : ""}">Name</button></div>` : ""}</div>
        <div class="ph-grid">${L.map(card).join("") || (idx.list.length ? `<p class="ph-empty">No project matches “${esc(_homeQ)}”.</p>` : `<p class="ph-empty">Start one above, or open a project file you exported earlier.</p>`)}</div></section>
      <p class="ph-note">Projects are saved in this browser. Export a project to back it up or move it to another computer; opening a project file adds it here.</p>
    </main>
    <input type="file" id="phFile" accept=".json,application/json" hidden>
  </div>`;
  const $ = id => document.getElementById(id);
  const ask = (start) => { const n = prompt(start === "file" ? "Name for the imported project (leave as is to use the file's name):" : "Name the new project:", start === "file" ? "Imported project" : "New makerspace"); return n == null ? null : n; };
  pv.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => open(b.dataset.open, "#/equipment")));
  pv.querySelectorAll("[data-start]").forEach(b => b.addEventListener("click", () => { const n = ask(b.dataset.start); if(n != null) create(n, b.dataset.start); }));
  $("phNew").addEventListener("click", () => { const n = ask("blank"); if(n != null) create(n, "blank"); });
  $("phOpenFile").addEventListener("click", () => $("phFile").click());
  $("phFile").addEventListener("change", () => { const f = $("phFile").files[0]; if(!f) return;
    f.text().then(t => { let p; try{ p = JSON.parse(t); }catch(e){ alert(`${f.name} isn't a valid project file (not JSON).`); return; }
      const errs = typeof validateProject === "function" ? validateProject(p) : [];
      if(errs.length){ alert(`${f.name} isn't a SPACE project file: ${errs.join(" ")}`); return; }
      const nm = (p.projectInfo && p.projectInfo.project) || p.name || f.name.replace(/\.json$/i, "");
      create(nm, "file", t); }); });
  pv.querySelectorAll("[data-ren]").forEach(b => b.addEventListener("click", () => { const p = idx.list.find(x => x.id === b.dataset.ren); const n = prompt("Rename the project:", p ? p.name : ""); if(n && rename(b.dataset.ren, n)) renderHome(); }));
  pv.querySelectorAll("[data-dup]").forEach(b => b.addEventListener("click", () => duplicate(b.dataset.dup).then(id => { if(id) renderHome(); })));
  pv.querySelectorAll("[data-exp]").forEach(b => b.addEventListener("click", () => { if(typeof exportProject === "function") exportProject(); }));
  pv.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => { const p = idx.list.find(x => x.id === b.dataset.del); if(!p) return;
    if(confirm(`Delete “${p.name}” from this browser? Its plan, equipment list and floor-plan image are removed and can't be recovered. Export it first if you might want it back.`)) remove(p.id).then(() => renderHome()); }));
  const q = $("phQ"); if(q) q.addEventListener("input", () => { _homeQ = q.value; const pos = q.selectionStart; renderHome(); const q2 = $("phQ"); if(q2){ q2.focus(); q2.setSelectionRange(pos, pos); } });
  pv.querySelectorAll("[data-sort]").forEach(b => b.addEventListener("click", () => { _homeSort = b.dataset.sort; renderHome(); }));
  $("phAbout").addEventListener("click", () => { if(typeof openDisclaimer === "function") openDisclaimer(); });
  $("phTheme").addEventListener("click", () => { const t = document.getElementById("themeToggle"); if(t) t.click(); });
}

window.Projects = { boot, start, list, active, open, create, rename, duplicate, remove, noteSaved, meta, route, go, current, renderHome };
})();
