#!/usr/bin/env node
/* Build the standard asset library index.

   The standard library lives in standard-library/assets/: one JSON file per asset
   (kind "space-asset") in a folder per category, plus categories.json. The
   browser can't list a folder, so it loads index.json, which this script
   writes from whatever files are there. Add, edit or delete asset files,
   then run:

     npm run assets:index          # rewrite standard-library/assets/index.json
     npm run assets:index -- --check   # fail if index.json is out of date / a file is invalid
     node tools/build_asset_index.mjs --dir <folder>   # another assets folder (the dev server uses this)
     ... --note "…"                # the history note for files edited by hand
     ... --by <github> --approved-by <github> [--space <name>] [--pr <n>] [--since <old index.json>]
                                   # publishing a merged pull request (.github/workflows/library-publish.yml):
                                   # new versions are credited to the author and approver; with --since,
                                   # history entries added since that index that have no "by" are credited too

   VERSIONS: every version of every item is kept as a copy in
   versions/<id>/<rev>.json (the item without its history, plus that version's
   history entry as "published"). The copy of an item's current version follows
   the item (it is rewritten when the item's file is); a copy of an older version
   never changes: index.json records each copy's fingerprint, and a changed one is
   refused. index.json lists, per item, the versions that have copies.

   readAssetFolder() is also used by the unit tests. */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ASSET_DIR = join(ROOT, '..', 'standard-library', 'assets');
const PPE = ['eye','hearing','gloves','respirator','faceshield','closedtoe','apron','noLoose','training'];

// Problems with one asset file (empty array = fine).
export function checkAsset(a, file, cats){
  const p = [];
  const base = file.split('/').pop().replace(/\.json$/, '');
  const folder = file.split('/').slice(-2, -1)[0];
  if(!a || typeof a !== 'object') return ['not a JSON object'];
  if(a.kind !== 'space-asset') p.push('"kind" must be "space-asset"');
  if(typeof a.id !== 'string' || !/^[a-z0-9-]+$/.test(a.id)) p.push('"id" must use lowercase letters, digits and -');
  else if(a.id !== base) p.push(`"id" (${a.id}) must match the file name (${base})`);
  if(typeof a.label !== 'string' || !a.label.trim()) p.push('"label" is required');
  if(!['tool', 'amenity', 'furniture'].includes(a.elementClass)) p.push('"elementClass" must be "tool", "amenity" or "furniture"');
  if(a.elementClass === 'furniture' && !['table', 'shelf', 'cart', 'cabinet', 'chair', 'mat'].includes(a.subtype)) p.push('furniture "subtype" must be table, shelf, cart, cabinet, chair or mat');
  if(!(a.widthFt > 0) || !(a.depthFt > 0)) p.push('"widthFt" and "depthFt" must be positive numbers');
  if(a.category === 'workstations') p.push('"workstations" is for workstation kits (kind "space-kit")');
  else if(!cats.has(a.category)) p.push(`"category" "${a.category}" is not in categories.json`);
  else if(a.category !== folder) p.push(`"category" (${a.category}) must match its folder (${folder})`);
  for(const k of ['flammability','fumes','chemical']) if(a[k] != null && !(a[k] >= 0 && a[k] <= 4)) p.push(`"${k}" must be 0–4`);
  if(a.risk != null && !(a.risk >= 0 && a.risk <= 5)) p.push('"risk" must be 0–5');
  if(a.usageShare != null && !(a.usageShare >= 0 && a.usageShare <= 1)) p.push('"usageShare" must be 0–1');
  if(a.ppe != null && (!Array.isArray(a.ppe) || a.ppe.some(k => !PPE.includes(k)))) p.push(`"ppe" keys must be from: ${PPE.join(', ')}`);
  if(a.sources != null && (!Array.isArray(a.sources) || a.sources.some(u => !/^https?:\/\//.test(u)))) p.push('"sources" must be a list of URLs');
  for(const k of ['surface','benchtop','generic','hotWork','arcFlash','captures','building']) if(a[k] != null && typeof a[k] !== 'boolean') p.push(`"${k}" must be true or false`);
  for(const k of ['fireClasses','extinguisherClasses']) if(a[k] != null && (!Array.isArray(a[k]) || a[k].some(c => !['A','B','C','D','K'].includes(c)))) p.push(`"${k}" must be a list of fire classes: A, B, C, D, K`);
  if(a.extinguisherClasses != null && a.elementClass !== 'amenity') p.push('"extinguisherClasses" is for extinguishers (elementClass "amenity")');
  if(a.building && a.elementClass !== 'tool') p.push('"building" is for building services such as an air compressor (elementClass "tool")');
  if(a.rev != null && !(Number.isInteger(a.rev) && a.rev >= 1)) p.push('"rev" must be a whole number from 1');
  if(a.docs != null && (!Array.isArray(a.docs) || a.docs.some(x => !x || !/^https?:\/\//.test(x.url)))) p.push('"docs" must be a list of { label, url }');
  if(a.history != null && (!Array.isArray(a.history) || a.history.some(x => !x || !Number.isInteger(x.rev)))) p.push('"history" must be a list of { rev, date, note }');
  if(a.surface && a.benchtop) p.push('"surface" and "benchtop" cannot both be true');
  if(a.footprint != null){
    const f = a.footprint;
    if(typeof f !== 'object' || !Array.isArray(f.shapes) || !f.shapes.length) p.push('"footprint.shapes" must be a non-empty list');
    else if(f.shapes.some(s => !['rect','circle','polygon'].includes(s && s.type))) p.push('"footprint.shapes" types must be rect, circle or polygon');
  }
  return p;
}

// A workstation kit (kind "space-kit", folder workstations/): its members are standard
// items referenced by id ({ ref:{ id } }), placed relative to the anchor.
export function checkKit(a, file, cats){
  const p = [];
  const base = file.split('/').pop().replace(/\.json$/, ''), folder = file.split('/').slice(-2, -1)[0];
  if(typeof a.id !== 'string' || !/^[a-z0-9-]+$/.test(a.id)) p.push('"id" must use lowercase letters, digits and -');
  else if(a.id !== base) p.push(`"id" (${a.id}) must match the file name (${base})`);
  if(typeof a.label !== 'string' || !a.label.trim()) p.push('"label" is required');
  if(a.category !== 'workstations' || !cats.has(a.category)) p.push('"category" must be "workstations" (and in categories.json)');
  else if(folder !== 'workstations') p.push('a workstation kit must be in the workstations folder');
  if(a.rev != null && !(Number.isInteger(a.rev) && a.rev >= 1)) p.push('"rev" must be a whole number from 1');
  if(a.history != null && (!Array.isArray(a.history) || a.history.some(x => !x || !Number.isInteger(x.rev)))) p.push('"history" must be a list of { rev, date, note }');
  if(!Array.isArray(a.members) || !a.members.length) p.push('"members" must be a non-empty list');
  else {
    if(a.members.filter(m => m && m.anchor).length > 1) p.push('only one member can be the anchor');
    a.members.forEach((m, i) => {
      const w = `member ${i + 1}`;
      if(!m || typeof m !== 'object'){ p.push(`${w}: not an object`); return; }
      if(typeof m.slot !== 'string' || !m.slot) p.push(`${w}: "slot" is required`);
      if(!(m.ref && typeof m.ref.id === 'string')) p.push(`${w}: a standard kit's members must be standard items ({ "ref": { "id": … } })`);
      for(const k of ['dx', 'dy']) if(!Number.isFinite(m[k])) p.push(`${w}: "${k}" must be a number`);
      if(!(m.w > 0) || !(m.h > 0)) p.push(`${w}: "w" and "h" must be positive`);
      if(m.level != null && !['above', 'under'].includes(m.level)) p.push(`${w}: "level" must be above or under`);
    });
  }
  return p;
}
export const VERSIONS_DIR = 'versions';
const sha = t => createHash('sha1').update(t).digest('hex').slice(0, 10);
// The saved copy of an item's current version: no history; that version's entry as "published".
export function snapshotOf(a){
  const o = {}, rev = a.rev || 1;
  for(const k in a){ if(k === 'history') continue; o[k] = a[k]; if(k === 'id' && a.rev == null) o.rev = rev; }
  const h = (a.history || []).find(x => x && x.rev === rev); if(h) o.published = h;
  return o;
}
const snapText = a => JSON.stringify(snapshotOf(a), null, 2) + '\n';
// The copies on disk: { id: { rev: text } }.
function readSnapshots(dir){
  const out = {}, vd = join(dir, VERSIONS_DIR);
  if(!existsSync(vd)) return out;
  for(const id of readdirSync(vd)){ const d = join(vd, id); if(!statSync(d).isDirectory()) continue;
    for(const f of readdirSync(d)){ const m = f.match(/^(\d+)\.json$/); if(m) (out[id] = out[id] || {})[+m[1]] = readFileSync(join(d, f), 'utf8'); } }
  return out;
}
// Write the copy of each item's current version where it is missing or out of date.
export function writeSnapshots(dir, entries){
  const done = [];
  for(const { a } of entries){
    const rev = a.rev || 1, d = join(dir, VERSIONS_DIR, a.id), f = join(d, rev + '.json'), t = snapText(a);
    if(existsSync(f) && readFileSync(f, 'utf8') === t) continue;
    mkdirSync(d, { recursive:true }); writeFileSync(f, t); done.push(`${a.id} v${rev}`);
  }
  return done;
}
// A fingerprint of an item's values (not its version, date or history).
export function contentHash(a){
  const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
  const o = Object.assign({}, a); for(const k of ['kind','version','rev','updated','history']) delete o[k];
  return createHash('sha1').update(JSON.stringify(canon(o))).digest('hex').slice(0, 10);
}
// Files edited by hand: changed values under the same version number → the next
// version. Compares with the fingerprints in the last index.json.
// stamp: { by, approvedBy, pr } for the new history entries (publishing a pull request), or null.
const stampOf = st => !st ? {} : Object.fromEntries([['by', st.by], ['approvedBy', st.approvedBy], ['pr', st.pr]].filter(([, v]) => v != null && v !== ''));
export function bumpEdited(dir, note, stamp){
  const idx = join(dir, 'index.json'); if(!existsSync(idx)) return [];
  const prev = JSON.parse(readFileSync(idx, 'utf8')).versions || {}, out = [];
  for(const { rel, a } of readAssetFolder(dir).entries){
    const was = prev[a.id]; if(!was || was.hash === contentHash(a) || (a.rev || 1) > was.rev) continue;
    const rev = was.rev + 1, date = new Date().toLocaleDateString('en-CA'), b = {};
    const history = (a.history || []).concat([{ rev, date, note:note || 'Edited', ...stampOf(stamp) }]);
    for(const k in a){ if(k === 'rev' || k === 'updated' || k === 'history') continue; b[k] = a[k]; if(k === 'id'){ b.rev = rev; b.updated = date; } }
    b.history = history;
    writeFileSync(join(dir, rel), JSON.stringify(b, null, 2) + '\n');
    out.push(`${a.id} → version ${rev}`);
  }
  return out;
}

// Publishing a pull request: credit what it added. A new item (not in `since`, the
// index before the pull request) without a history entry for its version gets one
// ("Added"); a history entry newer than `since` has with no "by" is credited.
export function stampNew(dir, since, stamp, note){
  const out = [], st = stampOf(stamp); if(!st.by && !st.approvedBy) return out;
  const date = new Date().toLocaleDateString('en-CA');
  for(const { rel, a } of readAssetFolder(dir).entries){
    const was = since[a.id], from = was && !was.removed ? was.rev : 0, rev = a.rev || 1;
    let hist = (a.history || []).slice(), changed = false;
    if(!was && !hist.some(h => h && h.rev === rev)){ hist.push({ rev, date, note:note || 'Added', ...st }); changed = true; }
    hist = hist.map(h => h && h.rev > from && !h.by ? (changed = true, { ...h, ...st }) : h);
    if(!changed) continue;
    const b = {}; for(const k in a){ if(k === 'rev' || k === 'history') continue; b[k] = a[k]; if(k === 'id') b.rev = rev; }
    if(!was && !b.updated) b.updated = date;
    b.history = hist;
    writeFileSync(join(dir, rel), JSON.stringify(b, null, 2) + '\n');
    out.push(`${a.id} v${rev}`);
  }
  return out;
}

// Read the folder → { index, library, problems, entries }.
export function readAssetFolder(dir = ASSET_DIR, opts){
  const catFile = join(dir, 'categories.json');
  const meta = JSON.parse(readFileSync(catFile, 'utf8'));
  const cats = new Set(meta.categories.map(c => c.id));
  const order = Object.fromEntries(meta.categories.map((c, i) => [c.id, i]));
  const problems = [], entries = [];
  for(const sub of readdirSync(dir)){
    const sd = join(dir, sub);
    if(sub === VERSIONS_DIR || !statSync(sd).isDirectory()) continue;
    for(const f of readdirSync(sd)){
      if(!f.endsWith('.json')) continue;
      const rel = relative(dir, join(sd, f)).split(sep).join('/');
      let a;
      try{ a = JSON.parse(readFileSync(join(sd, f), 'utf8')); }
      catch(e){ problems.push(`${rel}: not valid JSON (${e.message})`); continue; }
      const bad = a && a.kind === 'space-kit' ? checkKit(a, rel, cats) : checkAsset(a, rel, cats);
      if(bad.length){ problems.push(`${rel}: ${bad.join('; ')}`); continue; }
      entries.push({ rel, a });
    }
  }
  // a kit's members must be items in this library
  const ids = new Set(entries.filter(e => e.a.kind === 'space-asset').map(e => e.a.id));
  for(let i = entries.length - 1; i >= 0; i--){ const e = entries[i]; if(e.a.kind !== 'space-kit') continue;
    const gone = e.a.members.filter(m => !ids.has(m.ref.id)).map(m => m.ref.id);
    if(gone.length){ problems.push(`${e.rel}: not in the library: ${gone.join(', ')}`); entries.splice(i, 1); } }
  const seen = new Map();
  for(const e of entries){ if(seen.has(e.a.id)) problems.push(`${e.rel}: duplicate id "${e.a.id}" (also ${seen.get(e.a.id)})`); else seen.set(e.a.id, e.rel); }
  entries.sort((x, y) => (order[x.a.category] - order[y.a.category]) || (!!x.a.make - !!y.a.make) || x.a.label.localeCompare(y.a.label));
  const assets = entries.filter(e => e.a.kind !== 'space-kit'), kits = entries.filter(e => e.a.kind === 'space-kit');
  // saved copies of every version: the current one must match its item; older ones never change
  const snaps = readSnapshots(dir), idxFile = join(dir, 'index.json');
  const prevV = (opts && opts.prevVersions) || (existsSync(idxFile) ? (JSON.parse(readFileSync(idxFile, 'utf8')).versions || {}) : {});
  const byId = new Map(entries.map(e => [e.a.id, e]));
  const versions = {};
  for(const id of [...new Set([...byId.keys(), ...Object.keys(snaps)])].sort()){
    const e = byId.get(id), cur = e ? (e.a.rev || 1) : null, have = snaps[id] || {}, was = (prevV[id] && prevV[id].copies) || {};
    const copies = {};
    for(const r of Object.keys(have).map(Number).sort((x, y) => x - y)){
      const h = sha(have[r]);
      if(cur != null && r > cur) problems.push(`${VERSIONS_DIR}/${id}/${r}.json: a copy of version ${r}, but ${id} is at version ${cur}`);
      else if(r !== cur && was[r] && was[r] !== h) problems.push(`${VERSIONS_DIR}/${id}/${r}.json: the copy of an old version was changed. Old versions can't change: restore it (git checkout) and make a new version instead`);
      else if(r === cur && have[r] !== snapText(e.a)) problems.push(`${VERSIONS_DIR}/${id}/${r}.json: out of date with ${e.rel}: run npm run assets:index`);
      copies[r] = r !== cur && was[r] ? was[r] : h;        // a changed old copy keeps its recorded fingerprint, so it stays refused
    }
    if(cur != null && !have[cur]) problems.push(`${VERSIONS_DIR}/${id}/${cur}.json: missing: run npm run assets:index`);
    versions[id] = e ? { rev:cur, hash:contentHash(e.a), copies } : { removed:true, copies };
  }
  const index = { kind:'space-asset-index', version:1, name:meta.name, description:meta.description,
                  maintainer:meta.maintainer, repository:meta.repository, license:meta.license,
                  categories:meta.categories, files:entries.map(e => e.rel), versions };
  const library = { kind:'space-asset-library', version:1, name:meta.name, description:meta.description,
                    categories:meta.categories, assets:assets.map(e => e.a), kits:kits.map(e => e.a) };
  return { index, library, problems, entries };
}

if(import.meta.url === pathToFileURL(process.argv[1]).href){
  const check = process.argv.includes('--check');
  const di = process.argv.indexOf('--dir'), dir = di > 0 ? process.argv[di + 1] : ASSET_DIR;
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
  const gh = v => v ? { github:String(v).replace(/^@/, '') } : null;
  const by = gh(arg('--by')); if(by && arg('--space')) by.space = arg('--space').slice(0, 80);
  const stamp = by || arg('--approved-by') ? { by, approvedBy:gh(arg('--approved-by')), pr:arg('--pr') ? +arg('--pr') : null } : null;
  let prevVersions;
  if(!check){
    const idxF = join(dir, 'index.json'); prevVersions = existsSync(idxF) ? (JSON.parse(readFileSync(idxF, 'utf8')).versions || {}) : {};
    const b = bumpEdited(dir, arg('--note'), stamp); if(b.length) console.log('new versions: ' + b.join(', '));
    const since = !stamp ? null : arg('--since') ? JSON.parse(readFileSync(arg('--since'), 'utf8')).versions : prevVersions;
    if(stamp && !since) console.log('not crediting new items: the earlier index lists no versions');
    if(stamp && since){
      const s = stampNew(dir, since, stamp, arg('--note') ? arg('--note') + ' (added)' : ''); if(s.length) console.log('credited: ' + s.join(', ')); }
    const w = writeSnapshots(dir, readAssetFolder(dir, { prevVersions }).entries); if(w.length) console.log(`saved copies of ${w.length} version(s)` + (w.length <= 8 ? ': ' + w.join(', ') : ''));
  }
  const { index, problems } = readAssetFolder(dir, { prevVersions });
  const out = join(dir, 'index.json');
  const text = JSON.stringify(index, null, 2) + '\n';
  if(problems.length){ console.error('Asset files with problems:\n  ' + problems.join('\n  ')); }
  if(check){
    const cur = existsSync(out) ? readFileSync(out, 'utf8') : '';
    if(cur !== text){ console.error('index.json is out of date: run  npm run assets:index'); process.exit(1); }
    if(problems.length) process.exit(1);
    const nk = index.files.filter(f => f.startsWith('workstations/')).length;
    console.log(`index.json OK: ${index.files.length - nk} assets${nk ? ` and ${nk} workstation kits` : ''} in ${index.categories.length} categories`);
  } else {
    writeFileSync(out, text);
    console.log(`wrote ${relative(ROOT, out)}: ${index.files.length} assets` + (problems.length ? `, ${problems.length} file(s) skipped` : ''));
    if(problems.length) process.exit(1);
  }
}
