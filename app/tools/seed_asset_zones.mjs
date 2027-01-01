// Seed PLACEHOLDER work zones into the standard library (standard-library/assets).
//   node tools/seed_asset_zones.mjs           write zones into assets that have no footprint
//   node tools/seed_asset_zones.mjs --dry     list what it would do
// Zones are rough guesses by machine type (front = the operator side, +y), in %
// of the asset's footprint box, marked footprint.placeholder = true so the app
// shows them as placeholders. Edit any asset in the app (Edit plan › Library ›
// Edit) or by hand; an asset that already has a footprint is never touched.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'standard-library', 'assets');
const DRY = process.argv.includes('--dry');
const r3 = v => +v.toFixed(3);

// strips along a side, `d` ft deep (front = +y)
function strip(side, d, W, D){
  const hy = d / D * 100, hx = d / W * 100;
  if(side === 'front') return { type:'shape', offsetX:0, offsetY:r3(50 + hy/2), w:100, h:r3(hy) };
  if(side === 'back')  return { type:'shape', offsetX:0, offsetY:r3(-(50 + hy/2)), w:100, h:r3(hy) };
  if(side === 'left')  return { type:'shape', offsetX:r3(-(50 + hx/2)), offsetY:0, w:r3(hx), h:100 };
  return { type:'shape', offsetX:r3(50 + hx/2), offsetY:0, w:r3(hx), h:100 };
}
const kick = (spread, angle = 90) => ({ type:'vector', offsetX:0, offsetY:50, angle, angleSpread:spread });

// furniture: usable zones (same defaults as the app's Table / shelf form)
const FURN = { 'assembly-table':{ sides:['front','back','left','right'], depth:2.5 }, 'workbench':{ sides:['front'], depth:3 },
  'electronics-bench':{ sides:['front'], depth:2.5 }, 'folding-table-6ft':{ sides:['front','back'], depth:2.5 },
  'lumber-rack':{ sides:['front'], depth:4 }, 'printer-farm-rack':{ sides:['front'], depth:3 }, 'rolling-cart':{ sides:[], depth:2 },
  'shelving-unit-48x24':{ sides:['front'], depth:3 }, 'shelving-unit-72x24':{ sides:['front'], depth:3 }, 'storage-cabinet':{ sides:['front'], depth:3 } };

// machines: [test, { op:[side,ft][], mt:[side,ft][], mat:[side,ft][], kb:[spread, angle?][] }]
const RULES = [
  [/table-saw|sawstop/,              { op:[['front',3]], mt:[['right',2]], mat:[['back',4]], kb:[[10]] }],
  [/router-table/,                   { op:[['front',3]], kb:[[15]] }],
  [/jointer/,                        { op:[['front',3]], kb:[[15]] }],
  [/planer/,                         { op:[['front',3]], mat:[['back',4]], kb:[[8]] }],
  [/miter-saw|dws780/,               { op:[['front',3]] }],
  [/horizontal-bandsaw/,             { op:[['front',3]], mat:[['left',4]] }],
  [/bandsaw/,                        { op:[['front',3]] }],
  [/drill-press|jdp-17/,             { op:[['front',2.5]] }],
  [/scroll-saw/,                     { op:[['front',2]] }],
  [/belt-disc-sander/,               { op:[['front',3]], kb:[[20]] }],
  [/lathe/,                          { op:[['front',3]], mt:[['back',2]], kb:[[25]] }],
  [/vertical-mill|tormach/,          { op:[['front',3]], mt:[['back',2.5]] }],
  [/shopbot|shapeoko|cnc-router/,    { op:[['front',3]], mt:[['back',2]] }],
  [/waterjet/,                       { op:[['front',3]], mt:[['back',3],['left',3]] }],
  [/grinder|grinding/,               { op:[['front',3]], kb:[[20]] }],
  [/weld|tig|mig|millermatic|lincoln/, { op:[['front',4]] }],
  [/plasma|powermax/,                { op:[['front',3]] }],
  [/dust-collector|dc-1100|air-compressor/, { mt:[['front',3]] }],
  [/flammables-cabinet/,             { mt:[['front',3]] }],
];
const SAFETY = [
  [/eyewash|safety-shower/,          { mt:[['front',3]] }],          // ANSI Z358.1: unobstructed
  [/extinguisher|aed|first-aid|spill-kit|sand-bucket/, { mt:[['front',3]] }],   // keep the way to it clear
  [/sink/,                           { op:[['front',2.5]] }],
  [/fume-hood/,                      { op:[['front',3]], mt:[['back',1]] }],
];
const BY_CAT = { laser:{ op:[['front',3]], mt:[['back',2.5]] }, '3d-printing':{ op:[['front',2.5]], mt:[['back',1.5]] },
  textile:{ op:[['front',2.5]] }, digital:{ op:[['front',2.5]] }, electronics:{ op:[['front',2]] } };

function zonesFor(a){
  const W = a.widthFt, D = a.depthFt;
  if(!(W > 0 && D > 0)) return null;
  const fp = { shapes:[{ type:'rect', x:0, y:0, w:100, h:100, rotation:0 }], principalAxis:{ angle:0, length:40 },
               operatorFootprints:[], maintenanceFootprints:[], kickbackVectors:[], materialVectors:[], placeholder:true };
  if(a.elementClass === 'furniture'){
    const spec = FURN[a.id] || (a.subtype === 'chair' ? null : { sides:['front'], depth:2.5 });
    if(!spec || !spec.sides.length) return null;
    fp.zoneSpec = spec;
    fp.operatorFootprints = spec.sides.map(s => strip(s, spec.depth, W, D));
    return fp;
  }
  let rule = null;
  for(const [re, r] of (a.elementClass === 'amenity' ? SAFETY : RULES)) if(re.test(a.id)){ rule = r; break; }
  if(!rule && a.elementClass === 'amenity') return null;           // fume arms, extractors…: none
  if(!rule) rule = BY_CAT[a.category] || { op:[['front', a.benchtop ? 2 : 3]] };
  if(a.benchtop && rule.op) rule = { ...rule, op:[['front', 2]], mt:[] };   // on a table: the operator in front, no floor zones
  fp.operatorFootprints = (rule.op || []).map(([s, d]) => strip(s, d, W, D));
  fp.maintenanceFootprints = (rule.mt || []).map(([s, d]) => strip(s, d, W, D));
  fp.materialVectors = (rule.mat || []).map(([s, d]) => strip(s, d, W, D));
  fp.kickbackVectors = (rule.kb || []).map(([sp, ang]) => kick(sp, ang));
  return fp;
}

let n = 0, skipped = 0, none = 0;
for(const cat of readdirSync(ROOT)){
  const dir = join(ROOT, cat); if(!statSync(dir).isDirectory()) continue;
  for(const f of readdirSync(dir).filter(f => f.endsWith('.json'))){
    const p = join(dir, f), a = JSON.parse(readFileSync(p, 'utf8'));
    if(a.footprint){ skipped++; continue; }
    const fp = zonesFor(a);
    if(!fp){ none++; continue; }
    a.footprint = fp;
    const note = 'Work zones (operator, maintenance, kickback, material) are PLACEHOLDER guesses by machine type; check them against the manual and your space.';
    if(!String(a.valueNotes || '').includes('PLACEHOLDER')) a.valueNotes = (a.valueNotes ? a.valueNotes + ' ' : '') + note;
    n++;
    if(DRY) console.log(`${cat}/${f}: op ${fp.operatorFootprints.length}, mt ${fp.maintenanceFootprints.length}, kb ${fp.kickbackVectors.length}, mat ${fp.materialVectors.length}`);
    else writeFileSync(p, JSON.stringify(a, null, 2) + '\n');
  }
}
console.log(`${DRY ? 'would seed' : 'seeded'} ${n} assets; ${skipped} already had a footprint; ${none} get no zones (chairs, carts, fume arms…)`);
