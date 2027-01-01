"use strict";
/* ==================================================================
   SAFETY RULES — the one place every safety check reads its rules from
   (docs/ARCHITECTURE.md › Safety rules). Code checks (sim_checks.js), the
   Rules panel (engine_rules.js), the fire and fume heatmaps (sim_fire.js,
   sim_fumes.js), work zones (sim_workzones.js) and the Edit plan panel all
   use these predicates and limits, so they can't disagree.

   - Item families: machine · safety · amenity · building · furniture · structure.
   - Fire classes (A B C D K) an item can cause, and the classes each
     extinguisher is rated for; coverage is checked class by class with the
     NFPA 10 travel distances.
   - Hot work, arc flash and fume capture come from flags on the item
     (hotWork, arcFlash; ventilation = fume_hood / fume_extractor subtype).
     Older items without the flags fall back to their name.
   ================================================================== */
(function(){

const CLASS_KEYS = ["A", "B", "C", "D", "K"];
const FIRE_CLASSES = {
  A:{ label:"Class A", short:"ordinary combustibles", what:"wood, paper, cloth, plastics, filament, dust" },
  B:{ label:"Class B", short:"flammable liquids & gases", what:"solvents, IPA (resin wash), finishes, fuel gas" },
  C:{ label:"Class C", short:"energized electrical", what:"machines and equipment plugged in or on battery" },
  D:{ label:"Class D", short:"combustible metals", what:"magnesium, titanium, fine aluminum dust and chips" },
  K:{ label:"Class K", short:"cooking oils & fats", what:"fryers, cooking oil" },
};
// NFPA 10-2022 maximum travel distance (walking) to an extinguisher rated for the class:
// A Table 6.2.1.1 · B Table 6.3.1.1 (20-B or larger; 30 ft for smaller units) · D §6.5.1.1 · K §6.6.2.
// Class C (§6.4) follows the A or B pattern of the hazard: the smallest of the item's other
// classes, else the Class A distance.
const TRAVEL_FT = { A:75, B:50, D:75, K:30 };
const EXT_TYPES = [
  { id:"water",     label:"Water",                          classes:["A"],         note:"never on electrical or liquid fires" },
  { id:"foam",      label:"Foam (AFFF)",                    classes:["A","B"],     note:"" },
  { id:"abc",       label:"ABC dry chemical",               classes:["A","B","C"], note:"the general-purpose shop extinguisher; leaves a corrosive powder" },
  { id:"bc",        label:"BC dry chemical",                classes:["B","C"],     note:"" },
  { id:"co2",       label:"CO₂",                            classes:["B","C"],     note:"no residue: good on electronics and lasers" },
  { id:"clean",     label:"Clean agent (Halotron, FE-36)",  classes:["B","C"],     note:"no residue: good on electronics; larger units are also rated A" },
  { id:"watermist", label:"Water mist",                     classes:["A","C"],     note:"safe on electrical equipment" },
  { id:"wetchem",   label:"Wet chemical (Class K)",         classes:["A","K"],     note:"for kitchens" },
  { id:"classd",    label:"Dry powder (Class D)",           classes:["D"],         note:"for metal fires; sand is a stopgap" },
];
const LIMITS = {
  eyewash:55,            // ANSI/ISEA Z358.1 §4.5.2 + App. B5: within 10 s ≈ 55 ft walk
  hotWork:35,            // OSHA 1910.252(a)(2)(vii), NFPA 51B: combustibles within 35 ft of hot work
  arcFlash:20,           // welding arc / plasma UV: keep sensitive items and walkways screened or 20 ft away
  captureDefaultFt:1.5,  // a hood / arm with no reach set captures about one inlet diameter (DallaValle)
  reachFt:2.5,           // ADA 305.3: 30 × 48 in clear floor space at an item
  clearanceFt:3,         // space between machines (Rules panel)
  noiseDba:85,           // OSHA 1910.95 action level
  extAreaPerUnit:6000,   // NFPA 10 Table 6.2.1.1, ordinary hazard, 4-A unit
};
// Safety & amenity items (elementClass "amenity") by subtype.
const SUBTYPE_GROUP = {
  eyewash:"safety", shower:"safety", first_aid:"safety", fire_extinguisher:"safety", sand:"safety",
  fume_hood:"safety", fume_extractor:"safety", aed:"safety", spill_kit:"safety", flammables_cabinet:"safety",
  sink:"amenity", trash:"amenity", display:"amenity", kiosk:"amenity",
  floor_drain:"building",
};
const VENT_SUBTYPES = new Set(["fume_hood", "fume_extractor"]);
const FAMILIES = {
  machine:  { label:"Machine",           plural:"Machines" },
  safety:   { label:"Safety item",       plural:"Safety" },
  amenity:  { label:"Amenity",           plural:"Amenities" },
  building: { label:"Building service",  plural:"Building services" },
  furniture:{ label:"Furniture",         plural:"Furniture" },
  structure:{ label:"Structure",         plural:"Building" },
};

const txt = d => `${d.label || ""} ${d.short || ""} ${d.subtype || ""}`;
const attr = (d, k) => (d && d.variableAttrs && Number.isFinite(d.variableAttrs[k])) ? d.variableAttrs[k] : 0;
const isAmenityClass = d => !!d && d.elementClass === "amenity";
const isFurn = d => !!d && d.elementClass === "furniture";
const isStruct = d => !!d && d.elementClass === "structural";
// a machine for the simulations: tools and building services (an air compressor is loud and
// can start a fire like any machine); a walkable item (mat, bare activity area) is floor
const isTool = d => !!d && !isAmenityClass(d) && !isStruct(d) && !isFurn(d) && !d.walkable;

function family(d){
  if(!d) return "machine";
  if(isStruct(d)) return "structure";
  if(isFurn(d)) return "furniture";
  if(isAmenityClass(d)) return d.group && FAMILIES[d.group] ? d.group : (SUBTYPE_GROUP[d.subtype] || "safety");
  if(d.building) return "building";
  return "machine";
}

// ---- extinguishers ----
const isExtinguisher = d => isAmenityClass(d) && (d.subtype === "fire_extinguisher" || /fire\s*extinguisher/i.test(d.label || ""));
const cleanClasses = a => Array.isArray(a) ? CLASS_KEYS.filter(k => a.includes(k)) : null;
function extClassesOf(d){
  if(!isAmenityClass(d)) return [];
  const own = cleanClasses(d.extClasses); if(own) return own;
  if(d.subtype === "sand") return ["D"];
  if(!isExtinguisher(d)) return [];
  const s = txt(d);
  if(/class\s*d\b|dry\s*powder|met-?l-?x/i.test(s)) return ["D"];
  if(/class\s*k\b|wet\s*chem/i.test(s)) return ["A","K"];
  if(/mist/i.test(s)) return ["A","C"];
  if(/co2|co₂|carbon\s*dioxide|clean\s*agent|halotron|fe-?36|\bbc\b/i.test(s)) return ["B","C"];
  if(/foam|afff/i.test(s)) return ["A","B"];
  if(/water/i.test(s)) return ["A"];
  return ["A","B","C"];                       // an unnamed extinguisher: the common ABC unit
}
// The agent named on the item wins (a CO₂ unit and a BC dry-chemical unit share classes B C); else the first type with these classes.
const EXT_NAME = [["co2", /co2|co₂|carbon\s*dioxide/i], ["clean", /clean\s*agent|halotron|fe-?36/i], ["watermist", /mist/i], ["wetchem", /wet\s*chem|class\s*k\b/i],
                  ["classd", /class\s*d\b|dry\s*powder|met-?l-?x/i], ["foam", /foam|afff/i], ["bc", /\bbc\b|b\/c\b/i], ["abc", /\babc\b|a\/b\/c\b/i], ["water", /water/i]];
const extTypeOf = d => { const c = extClassesOf(d).join(""); if(!c) return null; const s = txt(d);
  for(const [id, re] of EXT_NAME){ const t = EXT_TYPES.find(x => x.id === id); if(re.test(s) && t.classes.join("") === c) return t; }
  return EXT_TYPES.find(t => t.classes.join("") === c) || null; };

// ---- fire classes an item can cause ----
function fireClassesExplicit(d){ return !!d && Array.isArray(d.fireClasses); }
function fireClassesOf(d){
  if(!d) return [];
  const own = cleanClasses(d.fireClasses); if(own) return own;
  if(isStruct(d) || d.walkable) return [];
  if(isAmenityClass(d)) return d.subtype === "flammables_cabinet" ? ["B"] : [];
  const flam = Math.round(attr(d, "flammability"));
  if(isFurn(d)) return flam >= 3 ? ["A","B"] : flam >= 2 ? ["A"] : [];
  // older items without the label: guess from the ratings and the name
  const out = new Set(), s = txt(d), pw = d.specs && typeof d.specs.power === "string" ? d.specs.power : "";
  if(flam > 0) out.add("A");
  if(/\bwash\b|solvent|\bipa\b|spray|paint|lacquer|finish|oxy|acetylene|propane|fuel|forge/i.test(s)) out.add("B");
  if(!/^\s*(none|manual|compressed air)/i.test(pw) && !/manual|hand[- ]operated/i.test(s)) out.add("C");
  return CLASS_KEYS.filter(k => out.has(k));
}
// the travel limit for class k at an item with classes `all`
function travelFt(k, all){
  if(k !== "C") return TRAVEL_FT[k];
  const o = (all || []).filter(x => x !== "C" && TRAVEL_FT[x]).map(x => TRAVEL_FT[x]);
  return o.length ? Math.min(...o) : TRAVEL_FT.A;
}
// how far an extinguisher reaches (the fire heatmap): its longest class distance
function extReachFt(d){ const c = extClassesOf(d); return c.length ? Math.max(...c.map(k => travelFt(k, c))) : 0; }
// which extinguisher types put out every class of the item, or by class when none does
function extinguisherAdvice(classes){
  const cl = cleanClasses(classes) || [];
  if(!cl.length) return { all:[], byClass:{} };
  const all = EXT_TYPES.filter(t => cl.every(k => t.classes.includes(k))).map(t => t.label);
  const byClass = {}; for(const k of cl) byClass[k] = EXT_TYPES.filter(t => t.classes.includes(k)).map(t => t.label);
  return { all, byClass };
}
// "A, C: ABC dry chemical, water mist" — the label shown on equipment
function fireLabel(d){
  const cl = fireClassesOf(d); if(!cl.length) return "";
  const a = extinguisherAdvice(cl);
  const use = a.all.length ? a.all.slice(0, 3).join(", ") : cl.map(k => `${k}: ${a.byClass[k][0]}`).join("; ");
  return `${cl.join(", ")} — ${use}`;
}

// ---- hazards (explicit flags; older items fall back to the name) ----
const HOT_RX = /weld|\bmig\b|\btig\b|plasma|torch|braz|grind|forge|foundry/i;
const ARC_RX = /weld|\bmig\b|\btig\b|plasma|stick|arc\b/i;
function isHotWork(d){ if(!isTool(d)) return false; if(typeof d.hotWork === "boolean") return d.hotWork; return HOT_RX.test(txt(d)) && !/solder/i.test(d.label || ""); }
function isArcFlash(d){ if(!isTool(d)) return false; if(typeof d.arcFlash === "boolean") return d.arcFlash; return ARC_RX.test(txt(d)) && !/solder|brake/i.test(txt(d)); }
const hazardExplicit = (d, k) => !!d && typeof d[k] === "boolean";

// ---- ventilation (fume capture) ----
function isCapture(d){
  if(!isAmenityClass(d)) return false;
  if(typeof d.captures === "boolean") return d.captures;
  if(VENT_SUBTYPES.has(d.subtype)) return true;
  return !SUBTYPE_GROUP[d.subtype] && /hood|fume|extract|exhaust/i.test(txt(d));
}
const captureReachFt = d => Number.isFinite(d && d.coverage) && d.coverage > 0 ? d.coverage : LIMITS.captureDefaultFt;
// a hood or extractor captures only while running (per copy: zone.ventOff)
const isRunning = (d, z) => !(z && z.ventOff);
const isFumeSource = d => isTool(d) && attr(d, "smellFumes") >= 2;

// ---- eyewash, chemicals, flammable liquids ----
const isEyewash = d => isAmenityClass(d) && (d.subtype === "eyewash" || d.subtype === "shower" || (!SUBTYPE_GROUP[d.subtype] && /eye\s*wash|eyewash|shower/i.test(txt(d))));
const isChem = d => isTool(d) && (attr(d, "chemical") > 0 || attr(d, "smellFumes") >= 2);
const isFlammablesCabinet = d => (isAmenityClass(d) && d.subtype === "flammables_cabinet") || (!!d && !isAmenityClass(d) && /flammable.*cabinet/i.test(d.label || ""));
const usesFlammableLiquids = d => !!d && !isFlammablesCabinet(d) && !isFurn(d) && fireClassesOf(d).includes("B");

window.SafetyRules = {
  CLASS_KEYS, FIRE_CLASSES, TRAVEL_FT, EXT_TYPES, LIMITS, SUBTYPE_GROUP, VENT_SUBTYPES, FAMILIES,
  family, isTool, attr,
  isExtinguisher, extClassesOf, extTypeOf, extReachFt, extinguisherAdvice,
  fireClassesOf, fireClassesExplicit, travelFt, fireLabel,
  isHotWork, isArcFlash, hazardExplicit,
  isCapture, captureReachFt, isRunning, isFumeSource,
  isEyewash, isChem, isFlammablesCabinet, usesFlammableLiquids,
};
})();
