"use strict";
/* ==================================================================
   CONTRIBUTE (#/contribute)
   Send items to the standard library: items made in this project, items in
   My library, workstations saved there, and standard items whose values were
   changed in this project. Tick them, download one .zip with each item's file
   in its category folder, and upload those folders into the library folder of
   the GitHub repo (Add file → Upload files): GitHub opens a pull request from
   the contributor's copy (fork). The maintainer reviews and merges it; then it
   becomes the item's next version, credited to the pull request's author.
     candidates()   what can be sent: [{ key, kind:"new"|"edit"|"kit", … }]
     fileOf(row)    the item file for one row: { path, asset, problems }
     zip(files)     a .zip (stored, no compression) of [{ name, text }]
   An edited item keeps the version it is based on (its "rev"), so a stale edit
   shows up in review; new items carry no history (added on merge).
   ================================================================== */
(function(){
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const L = () => window.AssetLibrary;
// choices kept while the page is open: ticked, category, id and source link per row; filter; who
const S = { sel:{}, cat:{}, src:{}, show:"all", name:"", space:"" };
const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
const std = () => L() && L().libraries().find(l => l.builtIn);
// The item keys behind each changed-field label (asset_library.js › FIELDS): an edit
// takes only these from the project, so nothing else round-trips through the plan.
const KEYS = { "Size":["widthFt","depthFt"], "Footprint shape":["footprint"], "Work zones":["footprint"], "Noise":["noiseDba"], "Risk":["risk"],
  "Share of open hours in use":["usageShare"], "Fire rating":["flammability"], "Fume rating":["fumes"], "Chemical rating":["chemical"], "PPE":["ppe"],
  "Safety practices":["safetyPractices"], "Water":["water"], "Reach":["coverageFt"], "How it stands":["surface","benchtop","walkable","subtype"],
  "Make and model":["make","model"], "Specs":["specs"], "Datasheets and links":["docs","sources"], "Description":["description"] };

/* ---------------- what can be sent ---------------- */
function candidates(){
  const lib = std(); if(!lib) return [];
  const out = [], taken = new Set(lib.assets.map(a => a.id).concat(L().kitsOf(lib).map(k => k.id)));
  const newId = label => { const b = slug(label); let id = b, n = 2; while(taken.has(id)) id = `${b}-${n++}`; taken.add(id); return id; };
  const defs = (typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).filter(d => d && d.elementClass !== "structural" && !/^__libedit_/.test(d.id));
  // standard items changed in this project: one row per item, from the first changed copy
  const edits = new Map();
  for(const d of defs){
    const s = L().sourceOf(d); if(!s || s.kind !== "standard") continue;
    const a = L().findStandard(d.library.assetId); if(!a) continue;
    const behind = d.library.rev && d.library.rev < L().revOf(a);
    // a generic item given this space's make and model (an equipment list does that) is not a change to the generic item
    const fields = L().changedFromLibrary(d, behind ? null : a).filter(f => a.make || f !== "Make and model"); if(!fields.length) continue;
    const e = edits.get(a.id) || { key:"edit:" + a.id, kind:"edit", id:a.id, label:a.label, std:a, def:d, defs:[], fields, where:"this project",
      blocked:behind ? `Based on version ${d.library.rev}; the library has ${L().revOf(a)}. Update it first (Library changes).` : "" };
    e.defs.push(d); edits.set(a.id, e);
  }
  // items made in this project: one row per type
  const custom = new Map();
  for(const d of defs){
    const s = L().sourceOf(d); if(!s || s.kind !== "custom") continue;
    const k = itemTypeKey(d); if(custom.has(k)){ custom.get(k).defs.push(d); continue; }
    const label = itemBaseName(d);
    custom.set(k, { key:"new:" + k, kind:"new", id:newId(label), label, def:d, defs:[d], where:"this project", fields:[] });
  }
  // My library: its items (new, or a changed standard item) and its workstations
  const mine = L().myLibrary();
  for(const a of mine.assets){
    const s0 = L().findStandard(a.id);
    if(s0){ const fields = L().changedFields(s0, a); if(fields.length) out.push({ key:"mine:" + a.id, kind:"edit", id:a.id, label:a.label, std:s0, mine:a, fields, where:"My library", blocked:"" }); }
    else out.push({ key:"mine:" + a.id, kind:"new", id:newId(a.label), label:a.label, mine:a, where:"My library", fields:[] });
  }
  const kits = L().kitsOf(mine).filter(k => !L().findStandardKit(k.id)).map(k => {     // already in the standard library: skip
    const bad = (k.members || []).filter(m => !(m.ref && m.ref.id && (!m.ref.library || m.ref.library === L().STD_NAME) && L().findStandard(m.ref.id)));
    return { key:"kit:" + k.id, kind:"kit", id:(taken.add(k.id), k.id), label:k.label, kit:k, where:"My library", fields:[],
      blocked:bad.length ? `Uses ${bad.length} item${bad.length === 1 ? "" : "s"} not in the standard library; send ${bad.length === 1 ? "it" : "those"} first.` : "" };
  });
  return [...edits.values(), ...custom.values(), ...out, ...kits];
}

/* ---------------- one row's file ---------------- */
function fileOf(row){
  const lib = std(), cats = new Set(((lib && lib.categories) || []).map(c => c.id)), problems = [];
  const src = (S.src[row.key] || "").trim();
  if(src && !/^https?:\/\/\S+$/i.test(src)) problems.push("The source must be a web link (https://…).");
  let a;
  if(row.kind === "kit"){
    a = JSON.parse(JSON.stringify(row.kit)); delete a._libraryName;
    a.id = row.id; a.category = L().KIT_CAT; a.rev = 1; delete a.history;
    a.members = (a.members || []).map(m => { const o = { ...m }; if(o.ref) o.ref = { id:o.ref.id }; return o; });
  } else if(row.kind === "edit"){
    if(row.mine) a = { ...row.std, ...row.mine };
    else { const fresh = L().assetFromDef(row.def, row.std); a = JSON.parse(JSON.stringify(row.std));
      for(const f of row.fields) for(const k of KEYS[f] || []) if(fresh[k] === undefined) delete a[k]; else a[k] = fresh[k]; }
    a.id = row.std.id; a.category = row.std.category;
    a.label = row.std.label; if(row.std.short) a.short = row.std.short; else delete a.short;   // a copy's numbered name is not a rename
    if(!row.std.make){ delete a.make; delete a.model; }
    a.rev = L().revOf(row.std);                                    // the version it is based on
    a.history = (row.std.history || []).slice();
    a.updated = row.std.updated;
  } else {
    a = row.mine ? { ...row.mine } : L().assetFromDef(row.def, { id:row.id });
    a.label = row.label; a.id = row.id; a.rev = 1; delete a.history; delete a.updated;
    const c = S.cat[row.key] || (cats.has(a.category) ? a.category : "");
    if(c) a.category = c; else { delete a.category; problems.push("Pick a category."); }
    if(!a.valueNotes) a.valueNotes = row.def ? "Added from a project: check the size, ratings and work zones against the maker's datasheet." : a.valueNotes;
  }
  for(const k of ["_libraryName","_count","typeId","library"]) delete a[k];
  a.kind = row.kind === "kit" ? "space-kit" : "space-asset"; a.version = 1;
  if(src) a.sources = [...new Set((a.sources || []).concat([src]))];
  if(row.kind !== "kit"){
    const v = L().validate({ kind:"space-asset-library", assets:[a] });
    for(const s of v.skipped) problems.push(s.replace(/^asset 1( \("[^"]*"\))?: /, ""));
  }
  if(row.blocked) problems.push(row.blocked);
  // a stable key order: identity first
  const lead = ["kind","version","id","rev","updated","category","label","short","make","model","elementClass","subtype","widthFt","depthFt"];
  const o = {}; for(const k of lead) if(a[k] !== undefined) o[k] = a[k];
  for(const k in a) if(!(k in o) && k !== "history") o[k] = a[k]; if(a.history && a.history.length) o.history = a.history;
  return { path:`${o.category || "(category)"}/${o.id}.json`, asset:o, problems };
}

/* ---------------- .zip (stored) ---------------- */
const CRC = (() => { const t = new Uint32Array(256); for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b){ let c = 0xFFFFFFFF; for(let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files){
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for(const f of files){
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2],
     [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    parts.push(h, name, data); central.push(c, name);
    off += 30 + name.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, off, 4], [20, 0, 2]].forEach(([o, v, n]) => n === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...central, e].map(x => x instanceof DataView ? x.buffer : x), { type:"application/zip" });
}

/* ---------------- the pull request text ---------------- */
function prText(rows){
  const lines = [`Library contribution${S.space.trim() ? " from " + S.space.trim() : ""}`, ""];
  for(const r of rows){
    const f = fileOf(r), src = (S.src[r.key] || "").trim();
    lines.push(`- ${r.kind === "edit" ? "Changed" : r.kind === "kit" ? "New workstation" : "New"}: ${r.label} (${f.path})${r.kind === "edit" ? ", based on version " + f.asset.rev + "; " + r.fields.join(", ") : ""}${src ? " · source: " + src : ""}`);
  }
  lines.push("", `Sent by ${S.name.trim() || "(your name)"}${S.space.trim() ? ", " + S.space.trim() : ""}.`, "I agree that these values are published under CC BY 4.0 (anyone may use them with credit).");
  return lines.join("\n");
}

/* ---------------- the page ---------------- */
const SHOW = [["all", "Everything", () => true], ["new", "New items", r => r.kind === "new" || r.kind === "kit"], ["edit", "Changed standard items", r => r.kind === "edit"]];
const KIND = { new:"New item", edit:"Changed", kit:"New workstation" };
function uploadUrl(){
  const r = (std() || {}).repository; if(!r || !/^[\w.-]+\/[\w.-]+$/.test(r.github || "")) return "";
  return `https://github.com/${r.github}/upload/${encodeURIComponent(r.branch || "main")}/${String(r.path || "").split("/").map(encodeURIComponent).join("/")}`;
}
function pageHtml(){
  const lib = std();
  if(!lib) return `<div class="pv-page"><div class="pv-main"><p>Loading the library…</p></div></div>`;
  const all = candidates(), f = (SHOW.find(s => s[0] === S.show) || SHOW[0])[2], list = all.filter(f);
  const picked = all.filter(r => S.sel[r.key]), files = picked.map(fileOf), bad = files.filter(x => x.problems.length).length;
  const up = uploadUrl(), m = lib.maintainer && lib.maintainer.github, cats = lib.categories || [];
  const row = r => { const x = fileOf(r), on = !!S.sel[r.key];
    return `<div class="al-tr${on ? " on" : ""}" role="row" data-k="${esc(r.key)}">
      <span role="cell"><input type="checkbox" data-sel aria-label="Send ${esc(r.label)}" ${on ? "checked" : ""} ${r.blocked ? "disabled" : ""}></span>
      <span role="cell"><b>${esc(r.label)}</b> <i class="src-tag ${r.where === "My library" ? "mine" : "custom"}">${esc(r.where === "My library" ? "My library" : r.kind === "edit" ? "Changed here" : "Custom")}</i>${r.defs && r.defs.length > 1 ? ` <small class="mute">${r.defs.length} here</small>` : ""}</span>
      <span role="cell">${KIND[r.kind]}${r.fields.length ? `<br><small class="mute">${esc(r.fields.join(", "))}</small>` : ""}</span>
      <span role="cell">${r.kind === "new" ? `<select data-cat aria-label="Category for ${esc(r.label)}"><option value="">Category…</option>${cats.map(c => `<option value="${esc(c.id)}" ${(S.cat[r.key] || x.asset.category) === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>` : `<span class="mute">${esc((cats.find(c => c.id === x.asset.category) || {}).label || "Workstations")}</span>`}</span>
      <span role="cell" class="mono">${esc(x.path)}</span>
      <span role="cell"><input type="url" data-src placeholder="https://… datasheet" aria-label="Where the values for ${esc(r.label)} come from" value="${esc(S.src[r.key] || "")}"></span>
      <span role="cell">${x.problems.length ? `<span class="${on || r.blocked ? "warn-t" : "mute"}">${esc(x.problems.join(" "))}</span>` : `<span class="mute">Ready</span>`}</span></div>`; };
  return `<div class="pv-page al ct"><div class="pv-main wide"><a href="#/library" class="pv-back">← Back to the library</a>
    <div class="pv-titlebar"><div class="pv-title"><h1>Contribute to the standard library</h1><p class="pv-sub">Share items you made, or values you corrected, with every makerspace that uses SPACE. ${m ? `The library's maintainer (<b>@${esc(m)}</b>) reviews` : "The maintainer reviews"} each contribution on GitHub before it is added.</p></div></div>
    <h2 class="pv-h2">1. Pick what to send</h2>
    ${all.length ? `<div class="pv-toolbar"><label class="pv-lbl">Show <select id="ctShow">${SHOW.map(([v, t, fn]) => `<option value="${v}" ${S.show === v ? "selected" : ""}>${t} (${all.filter(fn).length})</option>`).join("")}</select></label>
      <button type="button" class="btn sm" id="ctAll">Tick all shown</button><button type="button" class="btn sm" id="ctNone">Clear</button><span class="spacer"></span><span class="mute">${picked.length} ticked</span></div>
    <div class="al-scroll"><div class="al-table ctt" role="table" aria-label="Items you can send"><div class="al-tr head" role="row">${["", "Item", "What", "Category", "File", "Where the values come from", ""].map(c => `<span role="columnheader">${c}</span>`).join("")}</div>
      ${list.map(row).join("") || `<div class="bq-none">Nothing of this kind.</div>`}</div></div>`
    : `<p class="help-text">Nothing to send yet. Items you make in this project, items in My library, and standard items whose values you change here are listed on this page.</p>`}
    <h2 class="pv-h2">2. Download</h2>
    <p><button type="button" class="btn primary" id="ctDl" ${picked.length && !bad ? "" : "disabled"}>Download ${picked.length || ""} file${picked.length === 1 ? "" : "s"} (.zip)</button>
      ${bad ? `<span class="warn-t">${bad} ticked item${bad === 1 ? " needs" : "s need"} attention (see the list).</span>` : `<span class="mute">One file per item, in its category folder. Nothing else about your project is included.</span>`}</p>
    <h2 class="pv-h2">3. Upload on GitHub</h2>
    <ol class="ct-steps">
      <li>Sign in to GitHub (a free account is enough).</li>
      <li>${up ? `<a class="btn sm" href="${esc(up)}" target="_blank" rel="noopener noreferrer">Open the library folder's upload page ↗</a>` : "Open the library folder of the repository, then Add file → Upload files."}</li>
      <li>Unzip the download and drag the folders inside it (for example <code>laser</code>) onto that page. Don't upload the .zip itself.</li>
      <li>GitHub makes your own copy of the repository (a fork) if you can't change it directly. Choose to start a pull request, then <b>Propose changes</b>.</li>
      <li>Paste the text below into the pull request's description and create it.</li></ol>
    <h2 class="pv-h2">4. Pull request description</h2>
    <div class="ct-who"><label>Your name <input id="ctName" value="${esc(S.name)}" placeholder="optional"></label><label>Your makerspace <input id="ctSpace" value="${esc(S.space)}" placeholder="optional"></label></div>
    <textarea id="ctPr" class="ct-pr" readonly rows="${Math.min(14, picked.length + 6)}" aria-label="Pull request description">${esc(prText(picked))}</textarea>
    <p><button type="button" class="btn sm" id="ctCopy">Copy</button></p>
    <h2 class="pv-h2">What happens next</h2>
    <p class="help-text">The maintainer checks the values against the sources, then merges the pull request or comments with questions. When it is merged, each item becomes the next version in the library, credited to your GitHub account, and every project can pick that version. Projects never change by themselves.</p>
    <p class="pv-note">Library data is published under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>: anyone may use it, with credit. Only send values you are free to share, such as the maker's published specs or your own measurements.</p></div></div>`;
}
function download(){
  const rows = candidates().filter(r => S.sel[r.key]), files = rows.map(fileOf);
  if(!files.length || files.some(x => x.problems.length)) return null;
  const blob = zip(files.map(x => ({ name:x.path, text:JSON.stringify(x.asset, null, 2) + "\n" })));
  const name = `space-library-contribution-${new Date().toLocaleDateString("en-CA")}.zip`, a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 300);
  if(window.ProjectViews) ProjectViews.toast(`Downloaded <b>${esc(name)}</b> (${files.length} file${files.length === 1 ? "" : "s"}). Next: upload its folders on GitHub.`);
  return name;
}
let _R = null;
function show(R){
  _R = R; R.innerHTML = L() ? pageHtml() : "";
  const keep = (sel, fn) => { const e = R.querySelector(sel); if(e) fn(e); };
  const redraw = focusSel => { const y = window.scrollY; show(R); window.scrollTo(0, y); if(focusSel){ const e = R.querySelector(focusSel); if(e){ e.focus(); if(e.setSelectionRange && e.value != null) e.setSelectionRange(e.value.length, e.value.length); } } };
  keep("#ctShow", e => e.addEventListener("change", () => { S.show = e.value; redraw(); }));
  keep("#ctAll", e => e.addEventListener("click", () => { R.querySelectorAll(".ctt [data-k]").forEach(r => { if(!r.querySelector("[data-sel]").disabled) S.sel[r.dataset.k] = true; }); redraw(); }));
  keep("#ctNone", e => e.addEventListener("click", () => { S.sel = {}; redraw(); }));
  R.querySelectorAll(".ctt [data-k]").forEach(r => { const k = r.dataset.k, q = s => r.querySelector(s);
    q("[data-sel]").addEventListener("change", e => { S.sel[k] = e.target.checked; redraw(); });
    if(q("[data-cat]")) q("[data-cat]").addEventListener("change", e => { S.cat[k] = e.target.value; redraw(); });
    q("[data-src]").addEventListener("change", e => { S.src[k] = e.target.value; redraw(); }); });
  keep("#ctName", e => e.addEventListener("input", () => { S.name = e.value; $("ctPr").value = prText(candidates().filter(r => S.sel[r.key])); }));
  keep("#ctSpace", e => e.addEventListener("input", () => { S.space = e.value; $("ctPr").value = prText(candidates().filter(r => S.sel[r.key])); }));
  keep("#ctDl", e => e.addEventListener("click", download));
  keep("#ctCopy", e => e.addEventListener("click", () => { const t = $("ctPr"); t.select();
    const ok = () => window.ProjectViews && ProjectViews.toast("Copied the pull request description.");
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.value).then(ok, () => { document.execCommand("copy"); ok(); }); else { document.execCommand("copy"); ok(); } }));
}

window.Contribute = { show, candidates, fileOf, zip, prText, download, uploadUrl, _S:S };
})();
