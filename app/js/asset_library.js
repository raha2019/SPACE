"use strict";
/* ==================================================================
   ASSET LIBRARY — ready-made tools and safety items with their values
   filled in (footprint, risk, noise, fire / fume ratings, PPE, coverage),
   so setting up a new space is "pick and place".

   A library is a JSON file (format: docs/ASSET_LIBRARY.md):
     { "kind":"space-asset-library", "version":1, "name":"…",
       "categories":[{ "id":"wood", "label":"Woodworking" }, …],
       "assets":[{ "id":"miter-saw", "category":"wood", "label":"Miter Saw",
                   "elementClass":"tool", "widthFt":4, "depthFt":2.5, … }, …] }

   • The standard library ships with the app as one file per asset in
     standard-library/assets/<category>/<id>.json, listed by standard-library/assets/index.json
     (npm run assets:index rebuilds the list after files are added/removed)
     and is fetched on demand.
   • Imported libraries are kept in state.assetLibraries (saved with the app).
   • Placing an asset turns it into a normal element definition in the
     project (assetToDef), which the sims, scoring, Element Builder and
     export all understand. Later edits to the library don't change
     elements already placed: the project keeps the version it was placed
     from, and takes a newer one only when you choose to (see "versions").
   • exportProjectAsLibrary() turns the project's own tools back into a
     library file, so a configured space seeds the next one.
   ================================================================== */
(function(){

// app/serve.py serves standard-library/ as library/. A static host (GitHub Pages) serves the
// repository as it is, so there the folder is found one level up, beside app/.
const INDEX_URLS = ["library/assets/index.json", "../standard-library/assets/index.json"];
let indexUrl = INDEX_URLS[0];   // the one that answered
const PPE_KEYS = ["eye","hearing","gloves","respirator","faceshield","closedtoe","apron","noLoose","training"];
const GEOM_KEYS = ["shapes","principalAxis","operatorFootprints","maintenanceFootprints","kickbackVectors","materialVectors","zoneSpec","activityZones","approachZone","viewZone"];
const ZONE_KEYS = ["principalAxis","operatorFootprints","maintenanceFootprints","kickbackVectors","materialVectors","zoneSpec","activityZones","approachZone","viewZone"];
const RATING = v => Number.isFinite(v) ? Math.max(0, Math.min(4, v)) : undefined;

let _starter = null, _starterErr = null, _starterLoading = null;

// Errors that make a library unusable, plus per-asset problems (those assets are skipped).
function validate(lib){
  const errs = [], skipped = [];
  if(!lib || typeof lib !== "object") return { errs:["The file is not a JSON object."], skipped, assets:[] };
  if(lib.kind !== "space-asset-library") errs.push(`"kind" must be "space-asset-library".`);
  if(!Array.isArray(lib.assets)) errs.push(`"assets" must be an array.`);
  if(errs.length) return { errs, skipped, assets:[] };
  const ids = new Set(), assets = [];
  lib.assets.forEach((a, i) => {
    const where = `asset ${i + 1}${a && a.id ? ` ("${a.id}")` : ""}`;
    const bad = [];
    if(!a || typeof a !== "object") bad.push("not an object");
    else {
      if(typeof a.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(a.id)) bad.push(`"id" must use letters, digits, - or _`);
      else if(ids.has(a.id)) bad.push(`duplicate id`);
      if(typeof a.label !== "string" || !a.label.trim()) bad.push(`"label" is required`);
      if(!["tool","amenity","furniture"].includes(a.elementClass)) bad.push(`"elementClass" must be "tool", "amenity" or "furniture"`);
      if(!(a.widthFt > 0) || !(a.depthFt > 0)) bad.push(`"widthFt" and "depthFt" must be positive numbers`);
    }
    if(bad.length){ skipped.push(`${where}: ${bad.join("; ")}`); return; }
    ids.add(a.id); assets.push(a);
  });
  return { errs, skipped, assets };
}

// Library asset → element definition (the shape every other module reads).
function assetToDef(a, id){
  const def = {
    id: id || a.id,
    label: a.label,
    short: a.short || a.label,
    elementClass: a.elementClass,
    custom: true,
    risk: Number.isFinite(a.risk) ? Math.max(0, Math.min(5, Math.round(a.risk))) : (a.elementClass === "tool" ? 2 : 0),
    wReal: a.widthFt, hReal: a.depthFt, realUnit: "ft",
    w: 5, h: 5,
    library: { assetId: a.id, library: a._libraryName || "", rev: revOf(a) },      // the version its values come from
  };
  if(a.description) def.description = a.description;
  // Where the values come from (maker's spec sheet vs typical values).
  if(a.make) def.library.make = a.make;
  if(a.model) def.library.model = a.model;
  if(a.generic) def.library.generic = true;
  if(a.specs && typeof a.specs === "object") def.specs = { ...a.specs };
  if(Array.isArray(a.sources) && a.sources.length) def.sources = a.sources.slice();
  if(a.valueNotes) def.library.valueNotes = String(a.valueNotes);
  if(a.category) def.library.category = a.category;
  if(a.elementClass === "furniture") def.subtype = a.subtype || "table";
  if(a.surface && a.elementClass !== "furniture"){ def.elementClass = "furniture"; def.subtype = "table"; }   // the old "holds items" flag
  if(a.benchtop && !a.surface) def.benchtop = true; // sits on a table or shelf
  // safety labels (safety_rules.js)
  if(Array.isArray(a.fireClasses)) def.fireClasses = a.fireClasses.slice();
  if(Array.isArray(a.extinguisherClasses)) def.extClasses = a.extinguisherClasses.slice();
  for(const k of ["hotWork","arcFlash","captures"]) if(typeof a[k] === "boolean") def[k] = a[k];
  if(a.building){ def.building = true; def.fixed = true; }   // fixed in place (piping, wiring): the optimizer leaves it
  if(a.walkable) def.walkable = true;               // a mat / floor tape: never an obstacle
  if(a.water && typeof a.water === "object") def.water = { drain:!!a.water.drain, leak:Math.max(0, Math.min(4, +a.water.leak || 0)) };   // needs a floor drain; leak level 0–4
  if(Array.isArray(a.docs) && a.docs.length) def.docs = a.docs.filter(x => x && x.url).map(x => ({ label:String(x.label || "Documentation"), url:String(x.url) }));
  // Footprint drawn in the Element Builder: shapes and work zones in % of the
  // footprint box (0–100), so they fit any plan scale.
  if(a.footprint && Array.isArray(a.footprint.shapes) && a.footprint.shapes.length)
    for(const k of GEOM_KEYS) if(a.footprint[k] != null) def[k] = JSON.parse(JSON.stringify(a.footprint[k]));
  if(a.footprint && a.footprint.placeholder) def.library.zonesPlaceholder = true;   // work zones are a first guess
  if(a.color) def.color = a.color;
  if(a.elementClass === "amenity"){
    if(a.subtype) def.subtype = a.subtype;
    if(a.coverageFt > 0) def.coverage = a.coverageFt;
  } else {
    if(Number.isFinite(a.noiseDba)) def.dba_active = a.noiseDba;
    if(Number.isFinite(a.usageShare)) def.schedule_prob = Math.max(0, Math.min(1, a.usageShare));
    const va = {};
    if(RATING(a.flammability) !== undefined) va.flammability = RATING(a.flammability);
    if(RATING(a.fumes) !== undefined) va.smellFumes = RATING(a.fumes);
    if(RATING(a.chemical) !== undefined) va.chemical = RATING(a.chemical);
    if(Number.isFinite(a.noiseDba)) va.noiseDb = a.noiseDba;
    if(Array.isArray(a.ppe)) va.ppe = a.ppe.filter(k => PPE_KEYS.includes(k));
    if(a.safetyPractices) va.safetyPractices = String(a.safetyPractices);
    if(Object.keys(va).length) def.variableAttrs = va;
    if(Number.isFinite(a.operationRisk)) def.operationRisk = a.operationRisk;
  }
  return def;
}

// Element definition → library asset (for "save the project's tools as a library").
function defToAsset(d){
  const ft = v => (d.realUnit === "m" && Number.isFinite(v)) ? +(v / 0.3048).toFixed(2) : v;
  const va = d.variableAttrs || {};
  const a = { id: String(d.id).replace(/[^A-Za-z0-9_-]+/g, "-"), label: typeof labelBase === "function" ? labelBase(d.label) : d.label, elementClass: ["amenity","furniture"].includes(d.elementClass) ? d.elementClass : "tool",
              widthFt: ft(d.wReal) || 4, depthFt: ft(d.hReal) || 3 };
  if(d.short && d.short !== d.label) a.short = typeof labelBase === "function" ? labelBase(d.short) : d.short;
  if(Number.isFinite(d.risk)) a.risk = d.risk;
  if(d.description) a.description = d.description;
  if(d.color) a.color = d.color;
  const L = d.library || {};
  if(L.make) a.make = L.make; if(L.model) a.model = L.model;
  if(d.specs) a.specs = { ...d.specs };
  if(Array.isArray(d.sources)) a.sources = d.sources.slice();
  if(d.elementClass === "furniture" && d.subtype) a.subtype = d.subtype;
  if(Array.isArray(d.fireClasses)) a.fireClasses = d.fireClasses.slice();
  if(Array.isArray(d.extClasses) && d.elementClass === "amenity") a.extinguisherClasses = d.extClasses.slice();
  for(const k of ["hotWork","arcFlash","captures"]) if(typeof d[k] === "boolean") a[k] = d[k];
  if(d.building) a.building = true;
  if(d.benchtop) a.benchtop = true;
  if(d.walkable) a.walkable = true;
  if(d.water && (d.water.drain || d.water.leak > 0)) a.water = { drain:!!d.water.drain, leak:+d.water.leak || 0 };
  if(Array.isArray(d.docs) && d.docs.length) a.docs = d.docs.map(x => ({ label:x.label, url:x.url }));
  if(Array.isArray(d.shapes) && d.shapes.length){
    a.footprint = {};
    for(const k of GEOM_KEYS) if(d[k] != null && !(Array.isArray(d[k]) && !d[k].length && k !== "shapes")) a.footprint[k] = JSON.parse(JSON.stringify(d[k]));
  }
  if(a.elementClass === "amenity"){ if(d.subtype) a.subtype = d.subtype; if(d.coverage > 0) a.coverageFt = d.coverage; }
  else {
    const dba = Number.isFinite(d.dba_active) ? d.dba_active : va.noiseDb;
    if(Number.isFinite(dba)) a.noiseDba = dba;
    if(Number.isFinite(d.schedule_prob)) a.usageShare = d.schedule_prob;
    if(Number.isFinite(va.flammability)) a.flammability = va.flammability;
    if(Number.isFinite(va.smellFumes)) a.fumes = va.smellFumes;
    if(Number.isFinite(va.chemical)) a.chemical = va.chemical;
    const ppe = Array.isArray(va.ppe) && va.ppe.length ? va.ppe : (Array.isArray(d.ppe) ? d.ppe : []);
    if(ppe.length) a.ppe = ppe.filter(k => PPE_KEYS.includes(k));
    if(va.safetyPractices) a.safetyPractices = va.safetyPractices;
  }
  return a;
}

function _uniqueId(base){
  const ids = new Set((typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).map(d => d.id));
  if(!ids.has(base)) return base;
  let n = 2; while(ids.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

// Add an asset to the project as a new element definition; returns the def.
// A second copy of the same asset gets "_2", "_3"… and a numbered label.
function addToProject(asset){
  const id = _uniqueId(asset.id);
  const def = assetToDef(asset, id);
  const n = id.match(/_(\d+)$/);
  const lb = s => typeof labelBase === "function" ? labelBase(s) : s;
  if(n && id !== asset.id){ def.label = `${lb(asset.label)} ${n[1]}`; if(asset.short) def.short = `${lb(asset.short)} ${n[1]}`; }
  (def.elementClass === "amenity" ? state.amenityElements : state.customElements).push(def);
  pinAsset(asset);                         // the library item as it is now, kept with the project
  if(window.Boe) Boe.stampNew(def);        // on this alternative's equipment list
  return def;
}

// Fetch the built-in standard library once: its index, then every asset file
// (in parallel). A file that fails to load is skipped and reported; the rest
// still load. Resolves to the library or null.
let _starterSkipped = [];
function loadStarter(){
  if(_starter) return Promise.resolve(_starter);
  if(_starterLoading) return _starterLoading;
  const getJson = url => fetch(url, { cache:"no-store" }).then(r => { if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  _starterLoading = getJson(INDEX_URLS[0])
    .catch(() => getJson(indexUrl = INDEX_URLS[1]))
    .then(idx => {
      if(!idx || idx.kind !== "space-asset-index" || !Array.isArray(idx.files)) throw new Error("standard-library/assets/index.json is not an asset index");
      const base = indexUrl.replace(/[^/]+$/, "");
      return Promise.all(idx.files.map(f => getJson(base + f).then(a => a, e => { _starterSkipped.push(`${f}: ${e.message}`); return null; })))
        .then(list => {
          const lib = { kind:"space-asset-library", version:1, name:idx.name || "SPACE standard library", description:idx.description || "",
                        maintainer:idx.maintainer || null, repository:idx.repository || null, license:idx.license || "",
                        categories:(idx.categories || []).filter(c => c.id !== KIT_CAT),      // kits are listed on their own
                        assets:list.filter(a => a && a.kind === "space-asset") };
          const kits = list.filter(a => a && a.kind === "space-kit").map(k => ({ ...k, _libraryName:lib.name }));
          const v = validate(lib); if(v.errs.length) throw new Error(v.errs.join(" "));
          _starterSkipped = _starterSkipped.concat(v.skipped);
          _starter = { ...lib, assets:v.assets.map(a => ({ ...a, _libraryName:lib.name })), kits, builtIn:true, skipped:_starterSkipped.slice() };
          _versions = idx.versions && typeof idx.versions === "object" ? idx.versions : {};
          return _starter;
        });
    })
    .catch(e => { _starterErr = e.message || String(e); return null; })
    .finally(() => { _starterLoading = null; });
  return _starterLoading;
}

// All libraries: built-in first, then imported (most recent last).
function libraries(){
  const out = [];
  if(_starter) out.push(_starter);
  const mine = myLibrary(); if(mine.assets.length || mine.kits.length) out.push(mine);
  for(const l of (state.assetLibraries || [])) out.push(l);
  return out;
}

/* ---------------- My library ----------------
   Your own items — custom elements you made, or library items you changed —
   saved for reuse in any project in this browser (localStorage "space.myLibrary").
   It is not the standard library: nothing is written to standard-library/assets/. Export
   it to back it up or share it; import that file on another computer. */
const MY_KEY = "space.myLibrary", MY_NAME = "My library", STD_NAME = "SPACE standard library";
const MY_CATS = [{ id:"mine-tools", label:"My machines & tools" }, { id:"mine-furniture", label:"My tables, shelves & mats" }, { id:"mine-safety", label:"My safety items & displays" }];
function _myAssets(){ try{ const a = JSON.parse(localStorage.getItem(MY_KEY) || "[]"); return Array.isArray(a) ? a : []; }catch(e){ return []; } }
let _myCache = null;   // the same objects between calls, so "the item being placed" stays the same item
function _mySave(list){ _myCache = null; try{ localStorage.setItem(MY_KEY, JSON.stringify(list)); return true; }catch(e){ return false; } }
function myLibrary(){
  if(!_myCache){ const all = _myAssets();
    _myCache = { kind:"space-asset-library", version:1, name:MY_NAME, mine:true, description:"Your own items, kept in this browser for every project.",
           categories:MY_CATS.slice(), assets:all.filter(a => a.kind !== "space-kit").map(a => ({ ...a, _libraryName:MY_NAME })),
           kits:all.filter(a => a.kind === "space-kit").map(k => ({ ...k, _libraryName:MY_NAME })) }; }
  return _myCache;
}
// Where a project element came from: the standard library, My library, another
// imported library, or made in this project (custom). Structure has none.
function sourceOf(d){
  if(!d || d.elementClass === "structural") return null;
  const L = d.library || {};
  if(L.assetId && L.library === MY_NAME) return { kind:"mine", label:"My library", short:"Mine" };
  if(L.assetId && (L.library === STD_NAME || (_starter && L.library === _starter.name) || (!L.library && findStandard(L.assetId))))
    return { kind:"standard", label:"Standard library", short:"Std" };
  if(L.assetId && L.library) return { kind:"library", label:L.library, short:"Lib" };
  return { kind:"custom", label:"Custom (made in this project)", short:"Custom" };
}
// Save a project element to My library (a new item, or update the one it came from there).
function saveToMyLibrary(d){
  if(!d || d.elementClass === "structural") return null;
  const a = defToAsset(d);
  delete a._libraryName;
  if(d.typeId) a.typeId = d.typeId;
  a.kind = "space-asset"; a.version = 1;
  a.category = a.elementClass === "amenity" ? "mine-safety" : a.elementClass === "furniture" ? "mine-furniture" : "mine-tools";
  if(d.walkable) a.walkable = true;
  const list = _myAssets();
  const L = d.library || {};
  // every copy of this item (same type) is the same My-library item
  const group = typeof itemsOfType === "function" ? itemsOfType(d) : [d];
  const already = group.map(x => x.library || {}).find(x => x.library === MY_NAME && x.assetId);
  let id = already ? already.assetId : String((d.typeId || a.id || "item")).replace(/^t_/, "").replace(/(_\d+)+$/, "").replace(/[^A-Za-z0-9_-]+/g, "-");
  if(!already){ const taken = new Set(list.map(x => x.id)); let n = 2, base = id; while(taken.has(id)) id = `${base}-${n++}`; }
  a.id = id; a.updated = new Date().toLocaleDateString("en-CA");
  if(d.label) a.label = itemBaseName(d);
  const i = list.findIndex(x => x.id === id);
  if(i >= 0){ const prev = list[i]; a.rev = sameContent(prev, a) ? revOf(prev) : revOf(prev) + 1; } else a.rev = 1;
  if(i >= 0) list[i] = a; else list.push(a);
  if(!_mySave(list)) return null;
  pinAsset({ ...a, _libraryName:MY_NAME });
  for(const x of group){
    if(!x.typeId) x.typeId = itemTypeKey(d);                   // keep them one group
    x.library = Object.assign({}, x.library || {}, { assetId:id, library:MY_NAME, rev:a.rev });
    delete x.library.notInLibrary; delete x.library.skipRev;
  }
  a._count = group.length;
  if(typeof saveAppState === "function") saveAppState();
  return a;
}
function removeFromMyLibrary(id){ _mySave(_myAssets().filter(a => a.id !== id)); }
function exportMyLibrary(){
  const strip = a => { const c = { ...a }; delete c._libraryName; return c; }, my = myLibrary();
  const lib = { ...my, assets:my.assets.map(strip), kits:my.kits.map(strip) };
  delete lib.mine; if(!lib.kits.length) delete lib.kits;
  const blob = new Blob([JSON.stringify(lib, null, 2)], { type:"application/json" });
  const l = document.createElement("a"); l.href = URL.createObjectURL(blob); l.download = "my-space-library.json";
  document.body.appendChild(l); l.click(); setTimeout(() => { URL.revokeObjectURL(l.href); l.remove(); }, 200);
  return lib;
}

// Import a parsed library object, or a single asset file (kind "space-asset",
// as in standard-library/assets/), which joins the "My assets" library. Returns { ok, message }.
function importLibrary(obj, filename){
  if(obj && obj.kind === "space-asset"){
    const name = "My assets", prev = (state.assetLibraries || []).find(l => l.name === name);
    const assets = (prev ? prev.assets.filter(a => a.id !== obj.id) : []).concat([{ ...obj, category:obj.category || "mine" }]);
    const cats = (prev ? prev.categories : []).slice();
    const cid = obj.category || "mine"; if(!cats.some(c => c.id === cid)) cats.push({ id:cid, label:cid === "mine" ? "My assets" : cid });
    obj = { kind:"space-asset-library", version:1, name, description:"Single asset files you imported.", categories:cats, assets };
  }
  const v = validate(obj);
  if(v.errs.length) return { ok:false, message:"Not a SPACE asset library: " + v.errs.join(" ") };
  const name = obj.name || filename || "Imported library";
  const kits = Array.isArray(obj.kits) ? obj.kits.filter(k => k && k.kind === "space-kit" && Array.isArray(k.members) && k.members.length).map(k => ({ ...k, _libraryName:name })) : [];
  if(!v.assets.length && !kits.length) return { ok:false, message:"The library has no usable assets." + (v.skipped.length ? " " + v.skipped.join(" · ") : "") };
  const lib = { kind:obj.kind, version:obj.version || 1, name, description:obj.description || "",
                categories:Array.isArray(obj.categories) ? obj.categories : [],
                assets:v.assets.map(a => ({ ...a, _libraryName:name })), kits, importedAt:new Date().toISOString(), source:filename || "" };
  state.assetLibraries = (state.assetLibraries || []).filter(l => l.name !== name).concat([lib]);
  if(typeof saveAppState === "function") saveAppState();
  return { ok:true, message:`Imported “${name}”: ${lib.assets.length} asset${lib.assets.length === 1 ? "" : "s"}${kits.length ? ` and ${kits.length} workstation${kits.length === 1 ? "" : "s"}` : ""}` +
                            (v.skipped.length ? ` (${v.skipped.length} skipped: ${v.skipped.join(" · ")})` : "") + "." };
}
function removeLibrary(name){
  state.assetLibraries = (state.assetLibraries || []).filter(l => l.name !== name);
  if(typeof saveAppState === "function") saveAppState();
}

// The project's tools & amenities as a library file (downloaded).
function exportProjectAsLibrary(){
  const defs = (typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).filter(d => d && d.elementClass !== "structural");
  const seen = new Set();
  const assets = defs.map(defToAsset).filter(a => { if(seen.has(a.id)) return false; seen.add(a.id); return true; });
  const lib = { kind:"space-asset-library", version:1,
    name:(state.projectInfo && state.projectInfo.project ? state.projectInfo.project + " — tools" : "Project tools"),
    description:"Exported from SPACE: this project's tools and safety items with their current values.",
    categories:[{ id:"tools", label:"Tools" }, { id:"safety", label:"Safety" }, { id:"amenities", label:"Amenities" }],
    assets:assets.map(a => ({ ...a, category: a.elementClass !== "amenity" ? "tools" : (window.SafetyRules && SafetyRules.family(a) === "safety" ? "safety" : "amenities") })) };
  const blob = new Blob([JSON.stringify(lib, null, 2)], { type:"application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "space-asset-library.json";
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 200);
  return lib;
}

/* ---------------- editing the standard library ----------------
   Library → Edit opens the Element Builder on a temporary copy of the asset
   (not added to the project). Saving it writes the asset file back to
   standard-library/assets/<category>/<id>.json through the dev server
   (app/serve.py, POST /__library/asset), which also rebuilds
   index.json. Served any other way, saving downloads the file instead. */
let _canSave = null;
function canSave(){
  if(_canSave) return _canSave;
  _canSave = fetch("__library/status", { cache:"no-store" }).then(r => r.ok ? r.json() : null).then(j => !!(j && j.writable)).catch(() => false);
  return _canSave;
}
const findStandard = id => (_starter && _starter.assets.find(a => a.id === id)) || null;
// The asset file for a def: the library asset it came from (keeps make, model,
// specs, sources, notes) updated with the def's current values and footprint.
function assetFromDef(def, orig, ftPerPct){
  const fresh = defToAsset(def);
  const a = Object.assign({}, orig || {});
  delete a._libraryName; delete a.surface;     // the old "holds items" flag: furniture's type decides
  const keys = ["label","make","model","benchtop","fireClasses","extinguisherClasses","hotWork","arcFlash","captures","building","risk","noiseDba","usageShare","flammability","fumes","chemical","ppe","safetyPractices","description","subtype","coverageFt","footprint","water","docs"];
  if(def.elementClass !== "amenity") keys.push("short");          // an amenity's short name is its icon
  for(const k of keys) if(fresh[k] !== undefined) a[k] = fresh[k];
  if(def.walkable) a.walkable = true; else delete a.walkable;
  // real size: from the def's real-world size, or (no plan scale) scaled from the original
  const realOk = Number.isFinite(def.wReal) && def.wReal > 0 && Number.isFinite(def.hReal) && def.hReal > 0;
  if(realOk){ a.widthFt = +(+fresh.widthFt).toFixed(2); a.depthFt = +(+fresh.depthFt).toFixed(2); }
  else if(ftPerPct && def.w > 0 && def.h > 0){ a.widthFt = +(def.w * ftPerPct.x).toFixed(2); a.depthFt = +(def.h * ftPerPct.y).toFixed(2); }
  a.kind = "space-asset"; a.version = 1;
  a.id = (orig && orig.id) || a.id; a.category = (orig && orig.category) || a.category;
  a.elementClass = ["amenity","furniture"].includes(def.elementClass) ? def.elementClass : "tool";
  a.updated = new Date().toLocaleDateString("en-CA");
  // keep a stable key order: identity first, then the rest as they were
  const lead = ["kind","version","id","category","label","short","make","model","elementClass","subtype","widthFt","depthFt"];
  const out = {}; for(const k of lead) if(a[k] !== undefined) out[k] = a[k];
  for(const k in a) if(!(k in out)) out[k] = a[k];
  return out;
}
// Write an asset to the standard library (or download it) as its next version.
// Resolves to { saved:true, path, rev, asset } or { saved:false, downloaded:true, rev, asset };
// unchanged:true when there was nothing new to save. The server refuses a version
// that isn't newer than the one on disk (someone else saved it meanwhile).
function saveStandardAsset(asset0, opts){
  const prev = findStandard(asset0.id), asset = Object.assign({}, asset0);
  for(const k of ["_libraryName","_count","typeId"]) delete asset[k];
  if(prev && sameContent(prev, asset)) return Promise.resolve({ saved:true, unchanged:true, rev:revOf(prev), asset:prev, path:`standard-library/assets/${prev.category}/${prev.id}.json` });
  asset.rev = prev ? revOf(prev) + 1 : 1; asset.updated = new Date().toLocaleDateString("en-CA");
  const note = (opts && opts.note) || (prev ? "Changed: " + (changedFields(prev, asset).join(", ") || "notes") : "Added");
  asset.history = ((prev && prev.history) || []).concat([{ rev:asset.rev, date:asset.updated, note }]);
  return _writeStandard(_ordered(asset)).then(r => Object.assign(r, { rev:asset.rev, asset:findStandard(asset.id) || asset }));
}
// Project items that aren't in the standard library → a new item there. Its
// copies then count as that library item.
function addToStandard(defs, category, note){
  const def = defs[0], label = itemBaseName(def);
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
  let id = base, n = 2; while(findStandard(id)) id = `${base}-${n++}`;
  const a = assetFromDef(def, { id, category }); a.label = label;
  if(!a.valueNotes) a.valueNotes = "Added from a project: check the size, ratings and work zones against the maker's datasheet.";
  return saveStandardAsset(a, { note:note || "Added" }).then(r => {
    for(const d of defs){ d.library = Object.assign(d.library || {}, { assetId:id, library:STD_NAME, rev:r.rev, category }); delete d.library.notInLibrary; if(d.typeId) delete d.typeId; }
    pinAsset({ ...r.asset, _libraryName:STD_NAME });
    if(typeof saveAppState === "function") saveAppState();
    return r;
  });
}
function _ordered(a){ const out = {}; for(const k of ["kind","version","id","rev","updated","category","label","short","make","model","elementClass","subtype","widthFt","depthFt"]) if(a[k] !== undefined) out[k] = a[k];
  for(const k in a) if(!(k in out) && k !== "history") out[k] = a[k]; if(a.history) out.history = a.history; return out; }
function _writeStandard(asset){
  return canSave().then(ok => {
    if(!ok){
      const blob = new Blob([JSON.stringify(asset, null, 2) + "\n"], { type:"application/json" });
      const l = document.createElement("a"); l.href = URL.createObjectURL(blob); l.download = asset.id + ".json";
      document.body.appendChild(l); l.click(); setTimeout(() => { URL.revokeObjectURL(l.href); l.remove(); }, 200);
      _remember(asset); return { saved:false, downloaded:true };
    }
    return fetch("__library/asset", { method:"POST", headers:{ "Content-Type":"application/json", "X-Space-Library":"1" }, body:JSON.stringify(asset) })
      .then(r => r.json().then(j => { if(!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; }))
      .then(j => { _remember(asset); _savedCopy(asset); return { saved:true, path:j.path, index:j.index }; });
  });
}
function _remember(asset){       // show the change in the Library tab without a reload
  if(!_starter) return;
  const a = { ...asset, _libraryName:_starter.name }, i = _starter.assets.findIndex(x => x.id === asset.id);
  if(i >= 0) _starter.assets[i] = a; else _starter.assets.push(a);
}
// Library → Edit: the Element Builder on a temporary copy of the asset.
let _edit = null;
function editAsset(asset, onDone){
  const tmpId = "__libedit_" + asset.id;
  const def = assetToDef(asset, tmpId);
  def.label = asset.label;
  // a size the builder can draw at, with the right proportions
  let ftPerPct;
  if(typeof hasScale === "function" && hasScale() && typeof unitsToPct === "function"){
    const u = (state.scale.unit === "m") ? 0.3048 : 1;
    def.w = unitsToPct(asset.widthFt * u, "x"); def.h = unitsToPct(asset.depthFt * u, "y");
  } else { def.w = asset.widthFt * 2; def.h = asset.depthFt * 2; }
  ftPerPct = { x:asset.widthFt / def.w, y:asset.depthFt / def.h };
  const list = def.elementClass === "amenity" ? state.amenityElements : state.customElements;
  _dropTemp();
  list.push(def);
  _edit = { asset, tmpId, list, ftPerPct, onDone };
  openElementBuilderForEdit(tmpId);
  const sub = document.getElementById("ebSubtitle"); if(sub) sub.textContent = `Standard library: ${asset.label}`;
  const btn = document.getElementById("ebSave"); if(btn) btn.textContent = "Save to standard library";
}
function _dropTemp(){
  if(!_edit) return;
  for(const k of ["customElements","amenityElements"]) state[k] = state[k].filter(d => d.id !== _edit.tmpId);
  delete state.zones[_edit.tmpId];
  _edit = null;
}
if(typeof document !== "undefined" && typeof document.addEventListener === "function"){
  document.addEventListener("space:element-saved", e => {
    if(!_edit || !e.detail || e.detail.id !== _edit.tmpId) return;
    const ed = _edit, def = allZoneDefs().find(d => d.id === ed.tmpId);
    if(!def) return;
    const asset = assetFromDef(def, ed.asset, ed.ftPerPct);
    _dropTemp();
    saveStandardAsset(asset).then(r => ed.onDone && ed.onDone(null, r, asset), err => ed.onDone && ed.onDone(err, null, asset));
  });
  document.addEventListener("space:builder-closed", () => { if(_edit) _dropTemp(); });
}

// Project items added from the library before it had work zones get the
// library's zones (only when they have none: zones you set are never replaced).
// Only items with no recorded version: anything placed since keeps the version it has.
function fillMissingZones(){
  if(!_starter) return 0;
  let n = 0;
  const all = typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs();
  for(const d of all){
    const id = d && d.library && d.library.assetId; if(!id || d.zonesFilled || d.library.rev) continue;
    const has = d.zoneSpec || ["operatorFootprints","maintenanceFootprints","kickbackVectors","materialVectors","activityZones"].some(k => Array.isArray(d[k]) && d[k].length);
    if(has) continue;
    const a = findStandard(id); if(!a || !a.footprint) continue;
    for(const k of ZONE_KEYS) if(a.footprint[k] != null) d[k] = JSON.parse(JSON.stringify(a.footprint[k]));
    if(d.zoneSpec && typeof furnitureZonesFromSpec === "function"){ const k = d.realUnit === "m" ? 1 / 0.3048 : 1;
      d.operatorFootprints = furnitureZonesFromSpec(d.zoneSpec, (d.wReal || a.widthFt) * k, (d.hReal || a.depthFt) * k); }
    if(a.footprint.placeholder) d.library.zonesPlaceholder = true;
    d.zonesFilled = true; n++;
  }
  recordVersions();
  if(n){ if(typeof saveAppState === "function") saveAppState(); if(typeof evaluate === "function") evaluate(); if(typeof render === "function") render(); }
  return n;
}

/* ---------------- versions ----------------
   Every library item has a version: `rev` (1 when absent), the date it was
   saved (`updated`) and a short `history` [{ rev, date, note }]. Saving a
   changed item makes the next version; the git history of standard-library/assets/
   has who changed it and the old values.

   A project never takes new library values by itself. Placing an item copies
   its values into the project and records the version (def.library.rev). The
   library item as it was then is kept once per version in state.assetPins,
   saved and exported with the project, so a later comparison can tell what the
   library changed from what you changed. updates() lists the differences and
   applyUpdate() takes them, only when asked. */
const META_KEYS = new Set(["_libraryName","_count","kind","version","rev","updated","history","typeId"]);
const revOf = a => (a && Number.isInteger(a.rev) && a.rev > 0) ? a.rev : 1;
// JSON with sorted keys and nothing empty, so equal content gives equal text.
function _canon(v){
  if(v === null || v === undefined || v === "" || v === false) return undefined;
  if(typeof v === "number") return +v.toFixed(3);
  if(Array.isArray(v)) return v.length ? v.map(x => { const c = _canon(x); return c === undefined ? null : c; }) : undefined;
  if(typeof v === "object"){ const o = {}; let n = 0; for(const k of Object.keys(v).sort()){ const c = _canon(v[k]); if(c !== undefined){ o[k] = c; n++; } } return n ? o : undefined; }
  return v;
}
const _same = (a, b) => JSON.stringify(_canon(a)) === JSON.stringify(_canon(b));
function contentOf(a){ const o = {}; for(const k in a || {}) if(!META_KEYS.has(k)) o[k] = a[k]; return o; }
const sameContent = (a, b) => _same(contentOf(a), contentOf(b));

const _pinKey = (lib, id, rev) => `${lib || ""}/${id}@${rev}`;
function pinAsset(a){
  if(!a || !a.id) return;
  if(!state.assetPins || typeof state.assetPins !== "object") state.assetPins = {};
  const o = JSON.parse(JSON.stringify(a)); delete o._libraryName; delete o._count; delete o.history;
  state.assetPins[_pinKey(a._libraryName, a.id, revOf(a))] = o;
}
function pinOf(def){ const L = def && def.library; return (L && L.assetId && L.rev && state.assetPins && state.assetPins[_pinKey(L.library, L.assetId, L.rev)]) || null; }
// The pins this project's items use (for the project file).
function usedPins(){
  const out = {}; let n = 0;
  for(const d of _allItems()){ const L = d.library; if(!L || !L.rev) continue; const k = _pinKey(L.library, L.assetId, L.rev), p = state.assetPins && state.assetPins[k]; if(p && !out[k]){ out[k] = p; n++; } }
  return n ? out : undefined;
}
function _allItems(){ return (typeof allZoneDefsAll === "function" ? allZoneDefsAll() : allZoneDefs()).filter(d => d && d.library && d.library.assetId && !/^__libedit_/.test(d.id)); }
function findAsset(libName, id){
  const ls = libraries(), l = ls.find(x => x.name === libName) || (!libName || libName === STD_NAME ? ls.find(x => x.builtIn) : null);
  return (l && l.assets.find(a => a.id === id)) || null;
}

/* The values an update can change, read from an element definition. get() is
   what is compared, text() what is shown. */
const _ft = (d, k) => { const v = d[k]; return Number.isFinite(v) ? +(d.realUnit === "m" ? v / 0.3048 : v).toFixed(2) : null; };
const _va = (d, k) => d.variableAttrs ? d.variableAttrs[k] : undefined;
const _n = v => Number.isFinite(v) ? v : undefined;
const _pick = (d, ks) => { const o = {}; for(const k of ks) if(d[k] != null) o[k] = d[k]; return o; };
const _list = v => Array.isArray(v) && v.length ? v.length : 0;
const _set = (d, k, v) => { if(v === undefined || v === null) delete d[k]; else d[k] = JSON.parse(JSON.stringify(v)); };
const _setVa = (d, k, v) => { if(v === undefined){ if(d.variableAttrs) delete d.variableAttrs[k]; } else (d.variableAttrs = d.variableAttrs || {})[k] = JSON.parse(JSON.stringify(v)); };
const _vaField = (key, k, label, unit) => ({ key, label, get:d => _va(d, k), text:d => _va(d, k) === undefined ? "not set" : _va(d, k) + (unit || ""), set:(d, t) => _setVa(d, k, _va(t, k)) });
const _zonesOf = d => { const o = _pick(d, ZONE_KEYS); delete o.principalAxis; if(o.zoneSpec) delete o.operatorFootprints; return o; };
const _noise = d => _n(d.dba_active) !== undefined ? d.dba_active : _n(_va(d, "noiseDb"));
const FIELDS = [
  { key:"size", label:"Size", get:d => [_ft(d, "wReal"), _ft(d, "hReal")], text:d => `${_ft(d, "wReal")} × ${_ft(d, "hReal")} ft`, set:(d, t) => _resizeDef(d, _ft(t, "wReal"), _ft(t, "hReal")) },
  { key:"shape", label:"Footprint shape", get:d => d.shapes, text:d => _list(d.shapes) ? `drawn (${_list(d.shapes)} part${_list(d.shapes) > 1 ? "s" : ""})` : "plain rectangle", set:(d, t) => _set(d, "shapes", t.shapes) },
  { key:"zones", label:"Work zones", get:_zonesOf,
    text:d => { const p = []; const add = (k, one) => { const n = _list(d[k]); if(n) p.push(`${n} ${one}`); }; if(d.zoneSpec) p.push("use side"); else add("operatorFootprints", "operator");
      add("maintenanceFootprints", "access"); add("kickbackVectors", "kickback"); add("materialVectors", "material"); add("activityZones", "activity"); if(d.approachZone) p.push("approach"); if(d.viewZone) p.push("viewing"); return p.join(", ") || "none"; },
    set:(d, t) => { for(const k of ZONE_KEYS) _set(d, k, t[k]);
      if(d.zoneSpec && typeof furnitureZonesFromSpec === "function") d.operatorFootprints = furnitureZonesFromSpec(d.zoneSpec, _ft(d, "wReal"), _ft(d, "hReal"));
      if(t.library && t.library.zonesPlaceholder) d.library.zonesPlaceholder = true; else delete d.library.zonesPlaceholder; } },
  { key:"noise", label:"Noise", get:_noise, text:d => _noise(d) === undefined ? "not set" : _noise(d) + " dBA", set:(d, t) => { const v = _noise(t); _set(d, "dba_active", v); _setVa(d, "noiseDb", v); } },
  { key:"risk", label:"Risk", get:d => _n(d.risk), text:d => String(d.risk == null ? "not set" : d.risk), set:(d, t) => _set(d, "risk", t.risk) },
  { key:"usage", label:"Share of open hours in use", get:d => _n(d.schedule_prob), text:d => _n(d.schedule_prob) === undefined ? "not set" : Math.round(d.schedule_prob * 100) + "%", set:(d, t) => _set(d, "schedule_prob", t.schedule_prob) },
  _vaField("fire", "flammability", "Fire rating"), _vaField("fumes", "smellFumes", "Fume rating"), _vaField("chemical", "chemical", "Chemical rating"),
  { key:"ppe", label:"PPE", get:d => (_va(d, "ppe") || []).slice().sort(), text:d => (_va(d, "ppe") || []).join(", ") || "none", set:(d, t) => _setVa(d, "ppe", _va(t, "ppe")) },
  { key:"practices", label:"Safety practices", get:d => _va(d, "safetyPractices"), text:d => _va(d, "safetyPractices") || "none", set:(d, t) => _setVa(d, "safetyPractices", _va(t, "safetyPractices")) },
  { key:"water", label:"Water", get:d => d.water, text:d => d.water && (d.water.drain || d.water.leak) ? `${d.water.drain ? "needs a drain" : "no drain"}, leak ${d.water.leak || 0}` : "none", set:(d, t) => _set(d, "water", t.water) },
  { key:"coverage", label:"Reach", get:d => _n(d.coverage), text:d => d.coverage ? d.coverage + " ft" : "none", set:(d, t) => _set(d, "coverage", t.coverage) },
  { key:"stands", label:"How it stands", get:d => _pick(d, ["surface","benchtop","walkable","subtype"]), text:d => [d.subtype, d.surface && "holds items", d.benchtop && "benchtop", d.walkable && "walkable"].filter(Boolean).join(", ") || "on the floor",
    set:(d, t) => { for(const k of ["surface","benchtop","walkable","subtype"]) _set(d, k, t[k] || undefined); } },
  { key:"maker", label:"Make and model", get:d => _pick(d.library || {}, ["make","model"]), text:d => [d.library && d.library.make, d.library && d.library.model].filter(Boolean).join(" ") || "generic", set:(d, t) => { _set(d.library, "make", t.library.make); _set(d.library, "model", t.library.model); } },
  { key:"specs", label:"Specs", get:d => d.specs, text:d => `${Object.keys(d.specs || {}).length} values`, set:(d, t) => _set(d, "specs", t.specs) },
  { key:"docs", label:"Datasheets and links", get:d => [d.docs, d.sources], text:d => `${_list(d.docs)} document${_list(d.docs) === 1 ? "" : "s"}, ${_list(d.sources)} source${_list(d.sources) === 1 ? "" : "s"}`, set:(d, t) => { _set(d, "docs", t.docs); _set(d, "sources", t.sources); } },
  { key:"description", label:"Description", get:d => d.description, text:d => d.description || "none", set:(d, t) => _set(d, "description", t.description) },
];
// Keep the centre where it is; every configuration's copy of it too.
function _resizeDef(d, w, h){
  const ow = _ft(d, "wReal"), oh = _ft(d, "hReal"); if(!(ow > 0) || !(oh > 0) || !(w > 0) || !(h > 0)) return;
  const rx = w / ow, ry = h / oh, u = d.realUnit === "m" ? 0.3048 : 1;
  d.wReal = +(w * u).toFixed(4); d.hReal = +(h * u).toFixed(4); d.w *= rx; d.h *= ry;
  const fit = z => { if(!z || !Number.isFinite(z.w) || !Number.isFinite(z.h)) return; const cx = z.x + z.w / 2, cy = z.y + z.h / 2; z.w *= rx; z.h *= ry; z.x = cx - z.w / 2; z.y = cy - z.h / 2; };
  fit(state.zones[d.id]);
  if(typeof PRESETS === "object") for(const p of Object.values(PRESETS)) if(p && p.zones) fit(p.zones[d.id]);
}

// What a project item changed from a library item (default: the version it was
// placed from, else the library's), as field names. Compared as element values,
// like updates(), so a round trip through the plan is not a change.
function changedFromLibrary(d, asset){
  const a = asset || pinOf(d) || findAsset((d.library || {}).library || "", (d.library || {}).assetId); if(!a) return [];
  const T = assetToDef(a, "t");
  return FIELDS.filter(f => !_same(f.get(d), f.get(T))).map(f => f.label);
}
// What changed between two versions of a library item, as field names.
function changedFields(a, b){
  const A = assetToDef(a, "a"), B = assetToDef(b, "b");
  const out = FIELDS.filter(f => !_same(f.get(A), f.get(B))).map(f => f.label);
  if(a.label !== b.label) out.unshift("Name");
  return out;
}

/* Items whose library item is not what they were placed from:
   [{ key, state, asset, base, from, to, defs, skipped, fields:[{ key, label, from, to, mine:[defs you changed], mineText }] }]
   state: "newer" (a later version), "older" (the library here is behind the
   project), "unrecorded" (placed before versions were recorded: only the
   difference is known, not who changed it), "gone" (no longer in the library). */
function updates(){
  const groups = new Map();
  for(const d of _allItems()){
    const L = d.library, lib = L.library || "", k = `${lib}/${L.assetId}@${L.rev || 0}`;
    if(!groups.has(k)) groups.set(k, { key:k, lib, id:L.assetId, rev:L.rev || 0, defs:[] });
    groups.get(k).defs.push(d);
  }
  const loaded = !!_starter, out = [];
  for(const g of groups.values()){
    const asset = findAsset(g.lib, g.id), base = pinOf(g.defs[0]);
    const row = { key:g.key, asset, base, from:g.rev || null, to:asset ? revOf(asset) : null, defs:g.defs, skipped:false, fields:[] };
    if(!asset){
      if(g.lib === MY_NAME || (g.lib !== STD_NAME && g.lib) || loaded){ row.state = "gone"; out.push(row); }
      continue;
    }
    const d = _diffRow(g, asset); if(d.same) continue;
    Object.assign(row, d, { state:g.rev && base ? (revOf(asset) < g.rev ? "older" : "newer") : "unrecorded" });
    row.skipped = g.defs.every(d => d.library.skipRev === revOf(asset));
    out.push(row);
  }
  return out;
}
// What taking `asset` would change for one group of items (all on the same version).
function _diffRow(g, asset){
  const base = pinOf(g.defs[0]), T = assetToDef(asset, "t");
  const row = { key:g.key, asset, base, from:g.rev || null, to:revOf(asset), defs:g.defs, skipped:false, fields:[], same:false };
  {
    if(g.rev && base){
      if(sameContent(base, asset)){ row.same = true; return row; }
      const B = assetToDef(base, "b");
      for(const f of FIELDS){
        if(_same(f.get(B), f.get(T))) continue;
        const mine = g.defs.filter(d => !_same(f.get(d), f.get(B)) && !_same(f.get(d), f.get(T)));
        row.fields.push({ key:f.key, label:f.label, from:f.text(B), to:f.text(T), mine, mineText:mine.length ? f.text(mine[0]) : "" });
      }
      if(base.label !== asset.label) row.fields.unshift({ key:"label", label:"Name", from:base.label, to:asset.label, mine:[], mineText:"" });
    } else {
      for(const f of FIELDS){
        const mine = g.defs.filter(d => !_same(f.get(d), f.get(T)));
        if(mine.length) row.fields.push({ key:f.key, label:f.label, from:f.text(mine[0]), to:f.text(T), mine, mineText:f.text(mine[0]) });
      }
      if(!row.fields.length) row.same = true;               // the same as the library: nothing to say
    }
  }
  return row;
}
/* The version picker: move these project items (defs, default every use of the
   item) to a saved version of a standard item, older or newer. One row per
   version they are on now, shaped like an updates() row (state "pick"), so the
   same review and applyUpdate take it. Resolves null if the copy can't be loaded. */
function versionRows(id, rev, defs){
  return fetchVersion(id, rev).then(copy => {
    if(!copy) return null;
    const groups = new Map();
    for(const d of defs || _allItems().filter(d => d.library.assetId === id && (d.library.library || STD_NAME) === STD_NAME)){
      const L = d.library; if((L.rev || 0) === +rev) continue;
      const k = `${L.library || ""}/${id}@${L.rev || 0}`;
      if(!groups.has(k)) groups.set(k, { key:k, lib:L.library || "", id, rev:L.rev || 0, defs:[] });
      groups.get(k).defs.push(d);
    }
    return [...groups.values()].map(g => Object.assign(_diffRow(g, copy), { state:"pick" }));
  });
}
// Take a picked version. An older one than the library's stays put: no "newer
// version" banner until a version after today's appears (like keepVersion).
function useVersion(row, opts){
  const n = applyUpdate(row, opts), cur = findStandard(row.asset.id);
  if(cur && revOf(row.asset) < revOf(cur)) for(const d of row.defs) d.library.skipRev = revOf(cur);
  return n;
}
/* Take a library version for the items of one updates() row. Values you changed
   in the project are kept, unless their field is in opts.take. */
function applyUpdate(row, opts){
  const a = row && row.asset; if(!a) return 0;
  const take = new Set((opts && opts.take) || []);
  const T = assetToDef(a, "t"), B = row.base ? assetToDef(row.base, "b") : null;
  for(const d of row.defs){
    for(const f of FIELDS){
      const own = f.get(d), lib = f.get(T); if(_same(own, lib)) continue;
      const untouched = B && _same(own, f.get(B));
      if(untouched || take.has(f.key)) f.set(d, T);
    }
    if(row.base && row.base.label !== a.label && d.label.startsWith(row.base.label)){
      d.label = a.label + d.label.slice(row.base.label.length);
      if(a.short && row.base.short && String(d.short || "").startsWith(row.base.short)) d.short = a.short + d.short.slice(row.base.short.length);
    }
    for(const k of ["generic","valueNotes","category"]) _set(d.library, k, T.library[k]);
    d.library.rev = revOf(a); delete d.library.skipRev;
  }
  pinAsset(a);
  return row.defs.length;
}
// Stay on the version this project has; ask again when a later one appears.
function keepVersion(row){ for(const d of row.defs) d.library.skipRev = row.asset ? revOf(row.asset) : 0; }
// Record the version of items placed before versions were recorded, when they
// still equal the library item (nothing about them changes).
function recordVersions(){
  if(!_starter) return 0;
  let n = 0;
  for(const d of _allItems()){
    const L = d.library; if(L.rev) continue;
    const a = findAsset(L.library || "", L.assetId); if(!a) continue;
    const T = assetToDef(a, "t");
    if(FIELDS.every(f => _same(f.get(d), f.get(T)))){ L.rev = revOf(a); if(!L.library) L.library = a._libraryName; pinAsset(a); n++; }
  }
  if(n && typeof saveAppState === "function") saveAppState();
  return n;
}

/* ---------------- documents ---------------- */
// What a documentation link is, from its label: datasheet, manual, safety, CAD or a page.
function docKind(x){
  const t = `${(x && x.label) || ""}`.toLowerCase();
  return /data ?sheet|spec(ification)?s? ?sheet|specifications|brochure/.test(t) ? "datasheet" : /manual|guide|instruction/.test(t) ? "manual" : /safety|sds|sop/.test(t) ? "safety" : /cad|drawing|step|dxf/.test(t) ? "cad" : "page";
}
const hasDatasheet = a => (a.docs || []).some(x => docKind(x) === "datasheet");
const zonesState = a => !a.footprint || !ZONE_KEYS.some(k => k !== "principalAxis" && a.footprint[k] != null && !(Array.isArray(a.footprint[k]) && !a.footprint[k].length)) ? "none" : a.footprint.placeholder ? "guess" : "drawn";

/* ---------------- workstation kits ----------------
   A workstation saved to a library (js/workstations.js › toKit): kind "space-kit",
   category "workstations". Members that come from a library are referenced by id
   (so a later library version reaches the kit); the others are kept inline.
     { kind:"space-kit", version:1, id, rev, updated, category:"workstations", label,
       description, widthFt, depthFt, history,
       members:[{ slot, anchor?, ref:{ id, library? } | asset:{…space-asset}, dx, dy, drot, w, h,
                  level?, chair? }] }
   A standard kit may reference only standard items. */
const KIT_CAT = "workstations";

/* ---------------- saved versions (standard-library/assets/versions/<id>/<rev>.json) ----------------
   Every published version of a standard item is kept as a copy (tools/build_asset_index.mjs);
   index.json lists which ones exist. A copy is the item at that version plus "published":
   that version's history entry (who published and approved it). */
let _versions = {};
const versionsUrl = () => indexUrl.replace(/[^/]+$/, "") + "versions/";
function savedVersions(id){ const v = _versions[id]; return v && v.copies ? Object.keys(v.copies).map(Number).sort((a, b) => a - b) : []; }
const hasCopy = (id, rev) => savedVersions(id).includes(+rev);
const _verCache = new Map();
function fetchVersion(id, rev){
  if(!hasCopy(id, rev)) return Promise.resolve(null);
  const k = id + "@" + rev; if(_verCache.has(k)) return _verCache.get(k);
  const p = fetch(versionsUrl() + encodeURIComponent(id) + "/" + (+rev) + ".json", { cache:"no-store" })
    .then(r => r.ok ? r.json() : null).then(_fromCopy).catch(() => null);
  _verCache.set(k, p); return p;
}
// A saved copy as a library item: its "published" entry becomes its one-line history.
function _fromCopy(c){
  if(!c || (c.kind !== "space-asset" && c.kind !== "space-kit")) return null;
  const a = { ...c, _libraryName:STD_NAME }; delete a.published;
  if(c.published) a.history = [c.published];
  return a;
}
// The dev server saved a new version: its copy now exists (assets:index wrote it).
function _savedCopy(asset){
  const v = _versions[asset.id] || (_versions[asset.id] = { copies:{} });
  v.rev = revOf(asset); v.copies = { ...(v.copies || {}), [revOf(asset)]:"new" }; delete v.removed;
}
function kitsOf(lib){ return (lib && Array.isArray(lib.kits)) ? lib.kits : []; }
const findStandardKit = id => (_starter && kitsOf(_starter).find(k => k.id === id)) || null;
function findKit(libName, id){ const lib = libraries().find(l => l.name === libName || (!libName && l.builtIn)); return lib ? kitsOf(lib).find(k => k.id === id) || null : null; }
// The library item a kit member stands for (the library's current version), else its inline copy.
function kitMemberAsset(m, kit){
  if(m.ref && m.ref.id){
    const own = kit && kit._libraryName, names = [m.ref.library, own, STD_NAME].filter(Boolean);
    for(const n of names){ const a = n === STD_NAME || (_starter && n === _starter.name) ? findStandard(m.ref.id) : (libraries().find(l => l.name === n) || { assets:[] }).assets.find(x => x.id === m.ref.id);
      if(a) return a; }
  }
  return m.asset ? { ...m.asset, _libraryName:"" } : null;
}
function _kitId(label){ return String(label || "workstation").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "workstation"; }
function saveKitToMyLibrary(kit0){
  const list = _myAssets(), kit = { ...kit0, kind:"space-kit", version:1, category:"mine-workstations" };
  delete kit._libraryName;
  if(!kit.id){ const taken = new Set(list.map(x => x.id)); let id = _kitId(kit.label), n = 2; const b = id; while(taken.has(id)) id = `${b}-${n++}`; kit.id = id; }
  const i = list.findIndex(x => x.id === kit.id && x.kind === "space-kit");
  const prev = i >= 0 ? list[i] : null;
  if(prev && sameContent(prev, kit)) return { ...prev, unchanged:true };
  kit.rev = prev ? revOf(prev) + 1 : 1; kit.updated = new Date().toLocaleDateString("en-CA");
  if(i >= 0) list[i] = kit; else list.push(kit);
  if(!_mySave(list)) return null;
  return kit;
}
function removeKitFromMyLibrary(id){ _mySave(_myAssets().filter(a => !(a.kind === "space-kit" && a.id === id))); }
// Write a kit to the standard library (or download it) as its next version.
function saveKitToStandard(kit0, opts){
  const kit = { ...kit0, kind:"space-kit", version:1, category:KIT_CAT };
  for(const k of ["_libraryName","unchanged"]) delete kit[k];
  if(!kit.id){ let id = _kitId(kit.label), n = 2; const b = id; while(findStandardKit(id) || findStandard(id)) id = `${b}-${n++}`; kit.id = id; }
  const bad = (kit.members || []).filter(m => !m.ref && m.asset).map(m => m.asset.label);
  if(bad.length) return Promise.reject(new Error(`add these to the standard library first: ${bad.join(", ")}`));
  const prev = findStandardKit(kit.id);
  if(prev && sameContent(prev, kit)) return Promise.resolve({ saved:true, unchanged:true, rev:revOf(prev), kit:prev, path:`standard-library/assets/${KIT_CAT}/${kit.id}.json` });
  kit.rev = prev ? revOf(prev) + 1 : 1; kit.updated = new Date().toLocaleDateString("en-CA");
  kit.history = ((prev && prev.history) || []).concat([{ rev:kit.rev, date:kit.updated, note:(opts && opts.note) || (prev ? "Changed the arrangement" : "Added") }]);
  const out = {}; for(const k of ["kind","version","id","rev","updated","category","label","description","widthFt","depthFt"]) if(kit[k] !== undefined) out[k] = kit[k];
  for(const k in kit) if(!(k in out) && k !== "history") out[k] = kit[k]; out.history = kit.history;
  return _writeStandard(out).then(r => {
    if(_starter){ const k = { ...out, _libraryName:_starter.name }, L = _starter.kits || (_starter.kits = []), i = L.findIndex(x => x.id === out.id); if(i >= 0) L[i] = k; else L.push(k); }
    return Object.assign(r, { rev:out.rev, kit:findStandardKit(out.id) || out });
  });
}

window.AssetLibrary = { savedVersions, hasCopy, fetchVersion, versionRows, useVersion, kitsOf, findKit, findStandardKit, kitMemberAsset, saveKitToMyLibrary, removeKitFromMyLibrary, saveKitToStandard, KIT_CAT,
                        fillMissingZones, revOf, contentOf, sameContent, pinAsset, pinOf, usedPins, findAsset, updates, applyUpdate, keepVersion, recordVersions,
                        changedFields, changedFromLibrary, docKind, hasDatasheet, zonesState, STD_NAME, MY_NAME, validate, assetToDef, defToAsset, addToProject, loadStarter, libraries, importLibrary,
                        sourceOf, saveToMyLibrary, removeFromMyLibrary, exportMyLibrary, myLibrary,
                        removeLibrary, exportProjectAsLibrary, PPE_KEYS,
                        starterError:() => _starterErr, starterSkipped:() => _starterSkipped.slice(),
                        canSave, saveStandardAsset, addToStandard, assetFromDef, editAsset, findStandard };
})();
