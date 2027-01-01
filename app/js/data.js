"use strict";
/* =================================================================
   INVENTION STUDIO LAYOUT RISK SIMULATOR — vanilla JS
   -----------------------------------------------------------------
   v1 starts EMPTY: ZONE_DEFS, PRESETS, and REGIONS are populated at
   runtime by importing an elements-bundle JSON (see default-elements.json
   in this folder, and the elements-bundle handling in controls.js).
   ================================================================= */

/* ------------------------------------------------------------------
   1. ZONE CATALOG
       Mutated in place by applyElementsBundle() in controls.js.
       Always declared as a const array so other modules can hold a
       stable reference; populate with .push(...newDefs).
   ------------------------------------------------------------------ */
const ZONE_DEFS = [];

/* The app's version, shown in the page footer. Bump `build` together with the
   ?v= cache-busting number on the script and style tags in index.html. */
const SPACE_VERSION = { major:3, build:63, date:"2026-12-29" };

const RISK_TAGS = { 0:"—", 1:"Low", 2:"Mod", 3:"Mod-Hi", 4:"High", 5:"V.High" };

/* ------------------------------------------------------------------
   2. LAYOUT PRESETS
       Empty stubs so loadPreset(name) doesn't crash before an
       elements bundle is imported. applyElementsBundle() replaces
       the contents in place (Object.assign after deleting old keys).
   ------------------------------------------------------------------ */
// One configuration to start with; more are added from the + next to the tabs.
const PRESETS = {
  current: { name: "Current configuration", zones: {} },
};

/* ------------------------------------------------------------------
   3. REGION SHADES — populated by applyElementsBundle().
   ------------------------------------------------------------------ */
const REGIONS = [];

// The score's bars. "code" bars are built from the Code checks groups listed
// (js/sim_checks.js) and open that simulation's heatmap; "design" bars are
// layout preferences measured in feet (scoring.js).
const METRIC_DEFS = [
  { id:"egress",     label:"Getting out",            weight:0.20, kind:"code",   groups:["egress"],          sim:"egress" },
  { id:"access",     label:"Accessibility",          weight:0.15, kind:"code",   groups:["ada"],             sim:"ada" },
  { id:"fire",       label:"Fire & first aid",       weight:0.15, kind:"code",   groups:["fire","eyewash"],  sim:"fire" },
  { id:"noise",      label:"Noise exposure",         weight:0.15, kind:"code",   groups:["noise"],           sim:"noise" },
  { id:"air",        label:"Fumes & ventilation",    weight:0.10, kind:"code",   groups:["fumes"],           sim:"fumes" },
  { id:"congestion", label:"Room to work & traffic", weight:0.15, kind:"design" },
  { id:"safety",     label:"Layout safety",          weight:0.10, kind:"design" },
  { id:"workzones",  label:"Work zones",             weight:0.15, kind:"zones",  sim:"zones" },
];
