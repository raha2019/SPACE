/**
 * tests/run_v3_unit_tests.mjs  --  Node unit tests for the v3 app code.
 *
 *   node tests/run_v3_unit_tests.mjs        (npm run test:unit)
 *
 * Loads the real v3 sources (data, state, sims, optimizer, plan renderer /
 * sync, rules) into one vm script — so top-level const/let are shared, as in
 * the browser — then runs tests/tests_v3.js. No DOM: only the pure parts are
 * exercised here; the browser-level behaviour is covered by tests/smoke_v3.mjs.
 */
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';
import { readAssetFolder, checkKit } from '../tools/build_asset_index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const src = rel => readFileSync(join(ROOT, rel), 'utf8');

const ctx = vm.createContext({
  console, process, Math, JSON, Date, Promise,
  Array, Object, Number, String, Boolean, Function, Symbol,
  Set, Map, WeakMap, Error, TypeError, RangeError,
  parseInt, parseFloat, isFinite, isNaN, Infinity, NaN,
  Float32Array, Float64Array, Int32Array, Uint8Array, Uint32Array, Uint8ClampedArray,
  setTimeout, clearTimeout, performance,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
              createElement: () => ({ getContext: () => null, style: {} }) },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  alert: () => {}, confirm: () => false,
  // sim_ui.js is not loaded (DOM-heavy); the sims' result renderers are no-ops here.
  simShowError: () => {}, simShowAdaResults: () => {}, simShowEgressResults: () => {},
  simShowNoiseResults: () => {}, simShowFireResults: () => {}, simShowFumesResults: () => {},
});
ctx.window = ctx;     // window.X === global X, as in a browser
// Real data files the tests check (demo usage log + project, starter asset library).
ctx.__fixtures = {
  demoCsv:     src('testcase/traffic-demo/signins-demo.csv'),
  demoProject: JSON.parse(src('testcase/traffic-demo/traffic-demo.project.json')),
  starterLib:  readAssetFolder().library,      // standard-library/assets/*/*.json
  // docs/ARCHITECTURE.md must keep up with the code (its module map lists every js file)
  archDoc:     src('docs/ARCHITECTURE.md'),
  jsFiles:     readdirSync(join(ROOT, 'js')).filter(f => f.endsWith('.js')),
  indexHtml:   src('index.html'),
  checkKit,                                    // workstation kit rules (tools/build_asset_index.mjs)
};

const FILES = [
  'js/data.js', 'js/state.js', 'js/safety_rules.js', 'js/scoring.js',
  'js/sim_ada.js', 'js/sim_egress.js', 'js/sim_noise.js',
  'js/sim_eval.js', 'js/sim_mosa.js',
  'js/plan_render.js', 'js/plan_sync.js', 'js/engine_rules.js',
  'js/sim_traffic.js', 'js/asset_library.js',
  'tests/tests_v3.js',
];
const bundle = FILES.map(f => `/* ==== ${f} ==== */\n` + src(f)).join('\n\n');

let results;
try {
  results = await vm.runInContext(bundle + '\n;__runAll();', ctx, { filename: 'v3_unit_bundle.js' });
} catch (err) {
  console.error('VM execution error:', err && err.message);
  if (err && err.stack) console.error(err.stack.split('\n').slice(0, 12).join('\n'));
  process.exit(1);
}

const failed = results.filter(r => !r.pass);
console.log(`\n=== v3 unit tests: ${results.length - failed.length} passed, ${failed.length} failed ===\n`);
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
if (failed.length) process.exit(1);
