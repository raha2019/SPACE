/**
 * tests/smoke_v3.mjs — end-to-end browser smoke test for SPACE v3.
 *
 *   npm run smoke                      (uses the installed Microsoft Edge)
 *   SMOKE_BROWSER=chrome npm run smoke (use installed Google Chrome instead)
 *   HEADED=1 npm run smoke             (watch it run)
 *
 * Starts its own dev server on a free port (fresh browser storage — your
 * real saved layout is never touched), drives the app like a user, and
 * writes every heatmap + a review report to:
 *
 *   tests/smoke-output/report.html
 *
 * Scenarios
 *   A. MRDC 2323 hub — imported through the real Import Project wizard, then
 *      set up exactly like tools/mosa_validate.mjs (scale, L-shaped floor,
 *      SE-notch blocker). All five sims + a full MOSA run (responsiveness
 *      measured while it runs).
 *   B. Wood room — full two-step wizard (floor plan → Skip scale → project
 *      file, which carries the scale). All five sims.
 *   C. Layout Engine — two rooms with walls/doors/exits/windows + tools and
 *      amenities. Engine sims + rules panel, then the same plan on the main
 *      Layout Builder stage (shared renderer), main-app ADA/egress on the
 *      synced structure, the room→wall/door sidebar tree, and persistence
 *      across a reload.
 *   D. Floor-plan image persistence — the image is stored in IndexedDB and
 *      comes back after a reload, with a small autosave snapshot.
 *
 * Fails (exit 1) on any page/console error, a sim taking > SIM_BUDGET_MS,
 * MOSA freezing the page > FREEZE_BUDGET_MS, or a failed functional check.
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync, cpSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import net from 'net';
import http from 'http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT  = join(ROOT, 'tests', 'smoke-output');
const TC   = join(ROOT, 'testcase');
const SIM_BUDGET_MS    = 1500;   // any single sim run, incl. painting
const FREEZE_BUDGET_MS = 250;    // longest main-thread block while MOSA runs
const SIMS = ['ada', 'egress', 'noise', 'fire', 'fumes'];
const SIM_TITLE = { ada:'ADA clearance', egress:'Egress travel distance', noise:'Noise (dBA)', fire:'Fire safety', fumes:'Fumes / odor' };

rmSync(OUT, { recursive:true, force:true });
mkdirSync(OUT, { recursive:true });

/* ---------------- report bookkeeping ---------------- */
const checks = [];          // {scenario, name, ok, detail}
const sections = [];        // {title, note, figures:[{file, caption, detail}]}
let cur = null;
function section(title, note){ cur = { title, note, figures:[] }; sections.push(cur); console.log('\n== ' + title); }
function check(name, ok, detail = ''){
  checks.push({ scenario:cur ? cur.title : '', name, ok:!!ok, detail:String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`);
}
async function shot(locator, file, caption, detail = ''){
  await locator.screenshot({ path:join(OUT, file) });
  cur.figures.push({ file, caption, detail });
}

/* ---------------- dev server ---------------- */
const port = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
// Library saves go to a copy of library/assets (the real files are never touched).
const LIB_COPY = join(OUT, 'lib-assets');
rmSync(LIB_COPY, { recursive:true, force:true });
cpSync(join(ROOT, '..', 'standard-library', 'assets'), LIB_COPY, { recursive:true });
const server = spawn('python', [join(ROOT, 'serve.py'), String(port)], { stdio:['ignore', 'ignore', 'pipe'], env:{ ...process.env, SPACE_ASSET_WRITE_DIR:LIB_COPY } });
let serverLog = ''; server.stderr.on('data', d => { serverLog += d; });
const BASE = `http://127.0.0.1:${port}/`;
const serverUp = () => new Promise(res => {
  const req = http.get(BASE, r => { r.resume(); r.on('end', () => res(r.statusCode === 200)); });
  req.on('error', () => res(false));
  req.setTimeout(1000, () => { req.destroy(); res(false); });
});
for(let i = 0; !(await serverUp()); i++){
  if(i > 100){ console.error('Dev server did not start:\n' + serverLog); process.exit(1); }
  await new Promise(r => setTimeout(r, 100));
}

/* ---------------- browser ---------------- */
const channel = process.env.SMOKE_BROWSER === 'chrome' ? 'chrome' : 'msedge';
const browser = await chromium.launch({ channel, headless:!process.env.HEADED });
const health = [];          // console / page errors per scenario
async function freshPage(label, opts){
  const context = await browser.newContext({ viewport:{ width:1600, height:1000 } });
  // the first-visit disclaimer is acknowledged, except where a scenario tests it
  if(!(opts && opts.disclaimer)) await context.addInitScript(() => { try{ localStorage.setItem('space.disclaimerAck', '1'); }catch(e){} });
  const page = await context.newPage();
  page.on('pageerror', e => health.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', m => { if(m.type() === 'error') health.push(`[${label}] console: ${m.text()}`); });
  await page.goto(opts && opts.home ? BASE : BASE + '#/layout');
  await page.waitForFunction(() => typeof applyProject === 'function' && typeof runSingleSim === 'function');
  // Screenshots only: let the Layout Builder card grow to the stage's full height
  // (in the dashboard it scrolls inside a short card, which would crop the heatmaps).
  await page.addStyleTag({ content:'.stage-card{height:auto!important;max-height:none!important;z-index:60!important}' +
                                   '.stage-wrap{overflow:visible!important;height:auto!important;max-height:none!important}' });
  return { context, page };
}
async function importProjectFile(page, file){
  await page.evaluate(() => { state.pendingProjectImport = 'step-project-file'; });
  await page.setInputFiles('#importConfigInput', file);
  await page.waitForFunction(() => !state.pendingProjectImport, null, { timeout:5000 });
  await page.waitForTimeout(200);
}
async function runMainSims(page, prefix){
  const stage = page.locator('#stage');
  for(const s of SIMS){
    const r = await page.evaluate(s => {
      const t0 = performance.now(); runSingleSim(s); const ms = performance.now() - t0;
      const card = document.getElementById('simResults');
      return { ms, result:_simResultCache[s], text:card ? card.innerText.replace(/\s+/g, ' ').slice(0, 240) : '' };
    }, s);
    await page.waitForTimeout(50);
    const err = /requires|No noise sources|not found/i.test(r.text) && !r.result;
    await shot(stage, `${prefix}-${s}.png`, SIM_TITLE[s], `${r.ms.toFixed(0)} ms · ${r.text}`);
    check(`${prefix} ${s}: ran in < ${SIM_BUDGET_MS} ms`, r.ms < SIM_BUDGET_MS, r.ms.toFixed(0) + ' ms');
    if(!err) check(`${prefix} ${s}: produced a result`, !!r.result, r.result ? JSON.stringify(r.result).slice(0, 160) : r.text);
  }
}

try {
  /* ======================= A. MRDC 2323 hub ======================= */
  {
    section('A. MRDC 2323 hub (validator setup)', 'The same data tools/mosa_validate.mjs pins — testcase/hub/default-elements.json (measured machine dBA) + default-configuration.json, loaded through the file inputs of the app — with the canonical scale, L-shaped floor and SE-notch blocker from mrdc2323-scale.json. No floor-plan image (the validator does not use one). The hub data has no flammability/fume attributes or amenities, so Fire and Fumes are expected to be empty here (see scenario C).');
    const { context, page } = await freshPage('hub');
    await page.setInputFiles('#importElementsInput', join(TC, 'hub', 'default-elements.json'));
    await page.waitForFunction(() => allZoneDefs().length >= 21, null, { timeout:5000 });
    await importProjectFile(page, join(TC, 'hub', 'default-configuration.json'));
    const placed = await page.evaluate(() => new Set(Object.values(state.zones).map(z => z.x + ',' + z.y)).size);
    check('hub project: elements land at their saved positions', placed >= 20, placed + ' distinct positions');
    const scale = JSON.parse(readFileSync(join(TC, 'hub', 'mrdc2323-scale.json'), 'utf8'));
    await page.evaluate(sc => {
      state.scale = { pxPerUnit:sc.pxPerUnit, unit:sc.unit, stageWidthPx:sc.stageWidthPx, stageHeightPx:sc.stageHeightPx };
      state.units = sc.unit;
      state.structuralElements.push(sc.floorDef, sc.notchBlockerDef);
      state.zones[sc.floorDef.id] = { x:0, y:0, w:100, h:100, included:true, activeUse:false, locked:false };
      const nb = sc.notchBlockerDef;
      state.zones[nb.id] = { x:nb.x, y:nb.y, w:nb.w, h:nb.h, rotation:0, included:true, activeUse:false, locked:true };
      document.getElementById('stage').style.setProperty('--stage-aspect', `${sc.stageWidthPx} / ${sc.stageHeightPx}`);
      refreshStatusBars(); evaluate(); render();
    }, scale);
    await shot(page.locator('#stage'), 'hub-layout.png', 'Layout (no overlay)');
    await runMainSims(page, 'hub');
    // the one-file validator setup (hub-validator.project.json) must reproduce this exact hub
    const simKey = () => { const c = _simResultCache;
      return { ada:c.ada && c.ada.corr, egress:c.egress && { max:c.egress.maxTravel, occ:c.egress.occupants, cap:c.egress.exitCap.capacity },
               noise:c.noise && { max:+c.noise.maxDb.toFixed(2), act:c.noise.actionCells, pel:c.noise.pelCells, n:c.noise.totalCells } }; };
    const hubRef = await page.evaluate(simKey);
    {
      const { context:c3, page:p3 } = await freshPage('hub-validator-file');
      await importProjectFile(p3, join(TC, 'hub', 'hub-validator.project.json'));
      const st = await p3.evaluate(() => { const du = stageDimsUnits();
        return { px:state.scale && state.scale.pxPerUnit, w:du && +du.w.toFixed(2), h:du && +du.h.toFixed(2),
                 aspect:document.getElementById('stage').style.getPropertyValue('--stage-aspect').trim(),
                 floor:!!state.zones.floor_mrdc2323, notch:!!(allZoneDefs().find(d => d.id === 'notch_mrdc2323') || {}).blocksMovement }; });
      check('hub validator file: canonical scale, stage, floor and notch', st.px === 9 && st.w === 96.6 && st.h === 88.6 && st.aspect === '869.4 / 797.4' && st.floor && st.notch, JSON.stringify(st));
      const got = await p3.evaluate(simKey => { for(const s of ['ada', 'egress', 'noise']) runSingleSim(s); return (new Function('return ' + simKey))()(); }, simKey.toString());
      check('hub validator file reproduces the scripted hub sims', JSON.stringify(got) === JSON.stringify(hubRef), JSON.stringify(got).slice(0, 220));
      await shot(p3.locator('#stage'), 'hub-validator-file-noise.png', 'hub-validator.project.json imported · Noise', JSON.stringify(got.noise));
      await p3.reload(); await p3.waitForFunction(() => typeof PlanSync === 'object'); await p3.waitForTimeout(300);
      const asp = await p3.evaluate(() => document.getElementById('stage').style.getPropertyValue('--stage-aspect').trim());
      check('hub validator file: stage shape survives a reload', asp === '869.4 / 797.4', asp);
      await c3.close();
    }
    {   // the one-file demo (default-project.json) must carry the same measured noise data
      const { context:c2, page:p2 } = await freshPage('hub-project');
      await importProjectFile(p2, join(TC, 'hub', 'default-project.json'));
      const want = JSON.parse(readFileSync(join(TC, 'hub', 'default-elements.json'), 'utf8')).elementDefs.filter(d => Number.isFinite(d.dba_active)).length;
      const got = await p2.evaluate(() => allZoneDefs().filter(d => Number.isFinite(d.dba_active)).length);
      check('hub demo project (default-project.json) carries the measured noise levels', got === want, `${got}/${want} tools with dBA`);
      await c2.close();
    }

    // MOSA: run the real button handler; sample event-loop gaps while it works.
    await page.evaluate(() => {
      window.__gap = 0; let last = performance.now();
      window.__probe = setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - last); last = n; }, 5);
      window.__mosaT0 = performance.now(); _runMosa();
    });
    await page.waitForTimeout(300);
    const overlayShown = await page.evaluate(() => { const o = document.getElementById('mosaBusy'); return !!o && o.style.display !== 'none'; });
    await shot(page.locator('#mosaBusy > div'), 'hub-mosa-progress.png', 'MOSA running (progress + Cancel)');
    await page.waitForFunction(() => !_mosaRunning, null, { timeout:180000, polling:250 });
    const mosa = await page.evaluate(() => { clearInterval(window.__probe);
      return { totalS:(performance.now() - window.__mosaT0) / 1000, gap:window.__gap, front:(_mosaCurrentFront || []).length }; });
    check('MOSA shows the progress overlay', overlayShown);
    check(`MOSA never freezes the page > ${FREEZE_BUDGET_MS} ms`, mosa.gap < FREEZE_BUDGET_MS, `longest block ${mosa.gap.toFixed(0)} ms, total ${mosa.totalS.toFixed(1)} s`);
    check('MOSA returns a Pareto front', mosa.front >= 1, mosa.front + ' solutions');
    await shot(page.locator('#simResultsCard'), 'hub-mosa-front.png', 'MOSA Pareto front', `${mosa.front} solutions in ${mosa.totalS.toFixed(1)} s`);
    await context.close();
  }

  /* ======================= B. Wood room ======================= */
  {
    section('B. Wood room (full Import Project wizard)', 'Floor plan → Skip scale → project file (which carries the scale).');
    const { context, page } = await freshPage('wood');
    await page.evaluate(() => { state.pendingProjectImport = 'step-floor-plan'; });
    await page.setInputFiles('#importImageInput', join(TC, 'wood room', 'wood_room.png'));
    await page.waitForSelector('#calSkip', { state:'visible', timeout:5000 });
    await page.click('#calSkip');
    await page.waitForTimeout(300);
    await importProjectFile(page, join(TC, 'wood room', 'Current Project Saved', 'exports_2026-05-25-06-41-32__project.json'));
    const st = await page.evaluate(() => ({ scaled:hasScale(), image:!!(state.imports.floorPlan && state.imports.floorPlan.dataUrl),
      positions:new Set(Object.values(state.zones).map(z => z.x + ',' + z.y)).size, n:Object.keys(state.zones).length,
      dims:stageDimsUnits() }));
    check('wood room: floor plan + scale applied', st.scaled && st.image, st.dims ? `${st.dims.w.toFixed(1)} × ${st.dims.h.toFixed(1)} ft` : 'no scale');
    check('wood room: elements at their saved positions', st.positions === st.n, `${st.positions}/${st.n}`);
    await shot(page.locator('#stage'), 'wood-layout.png', 'Layout (no overlay)');
    await runMainSims(page, 'wood');
    await context.close();
  }

  /* ======================= C. Layout Engine ======================= */
  {
    section('C. Layout Engine plan → main Layout Builder', 'Two rooms (Wood Shop with a partition, CNC Bay), shared double door, two exit doors, two windows, tools and amenities. Rooms own their walls/doors; the main stage draws the plan with the same renderer as the engine. Tools and amenities are ONE store: placing or dragging them in either view moves the same element. Every heatmap comes from the main sim pipeline; the engine shows that exact grid.');
    const { context, page } = await freshPage('engine');
    await page.evaluate(() => {
      const T = (o) => Object.assign({ elementClass:'tool', custom:true, realUnit:'ft' }, o);
      const A = (o) => Object.assign({ elementClass:'amenity', custom:true }, o);
      state.customElements.push(
        T({ id:'s_saw', label:'Table Saw', short:'Saw', risk:4, dba_active:95, schedule_prob:0.6, variableAttrs:{ flammability:3, noiseDb:95 }, ppe:['Safety glasses','Hearing protection'], wReal:6, hReal:4, color:'#e0913a' }),
        T({ id:'s_band', label:'Bandsaw', short:'Bandsaw', risk:3, dba_active:88, variableAttrs:{ flammability:2 }, wReal:3, hReal:3 }),
        T({ id:'s_cnc', label:'CNC Router', short:'CNC', risk:3, dba_active:92, variableAttrs:{ flammability:1, smellFumes:1 }, wReal:8, hReal:5 }),
        T({ id:'s_sol', label:'Solder Bench', short:'Solder', risk:2, variableAttrs:{ smellFumes:3, chemical:2 }, wReal:5, hReal:2.5 }));
      state.amenityElements.push(
        A({ id:'s_ext', label:'Fire Extinguisher', short:'Ext', subtype:'fire_extinguisher', coverage:25 }),
        A({ id:'s_eye', label:'Eyewash Station', short:'Eyewash', subtype:'eyewash' }),
        A({ id:'s_hood', label:'Fume Hood', short:'Hood', subtype:'fume_hood', coverage:14 }));
      openLayoutEngine();
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const W = (id,a,b) => ({ id, a, b, thick:0.5 });
      Engine.setModel({
        nodes:{ A:{x:0,y:0}, B:{x:30,y:0}, C:{x:52,y:0}, D:{x:52,y:24}, E:{x:30,y:24}, F:{x:0,y:24}, P1:{x:12,y:0}, P2:{x:12,y:9} },
        walls:[W('wAB','A','B'), W('wBE','B','E'), W('wEF','E','F'), W('wFA','F','A'), W('wBC','B','C'), W('wCD','C','D'), W('wDE','D','E'), W('wP','P1','P2')],
        openings:[ { id:'dW', wall:'wFA', t:0.5, w:3, kind:'door', style:'single', side:1, hinge:0, exit:true },
                   { id:'dE', wall:'wCD', t:0.6, w:3.5, kind:'door', style:'double', side:-1, hinge:0, exit:true },
                   { id:'dS', wall:'wBE', t:0.5, w:3, kind:'door', style:'double', side:1, hinge:0 },
                   { id:'win1', wall:'wAB', t:0.7, w:5, kind:'window' }, { id:'win2', wall:'wBC', t:0.5, w:4, kind:'window' } ],
        rooms:[ { id:'r1', nodes:['A','B','E','F'], name:'Wood Shop' }, { id:'r2', nodes:['B','C','D','E'], name:'CNC Bay' } ],
        elements:[ { id:'e1', defId:'s_saw', x:8, y:15, w:6, h:4, rot:0 }, { id:'e2', defId:'s_band', x:22, y:6, w:3, h:3, rot:0 },
                   { id:'e3', defId:'s_ext', x:3, y:20, w:1, h:1, rot:0 }, { id:'e4', defId:'s_eye', x:27, y:21, w:1.5, h:1.5, rot:0 },
                   { id:'e5', defId:'s_cnc', x:41, y:8, w:8, h:5, rot:0 }, { id:'e6', defId:'s_sol', x:43, y:19, w:5, h:2.5, rot:0 },
                   { id:'e7', defId:'s_hood', x:48, y:21, w:2, h:2, rot:0 }, { id:'e8', defId:'s_ext', x:34, y:22, w:1, h:1, rot:0 } ],
        gridFt:1, unit:'ft' });
      Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView();
    });
    await page.waitForTimeout(150);
    await shot(page.locator('#engineRoot'), 'engine-plan.png', 'Layout Engine — plan');
    // room selected: its subelements highlighted + listed
    await page.evaluate(() => Engine.focus('room', 'r1'));
    await page.evaluate(() => Engine.fitView());
    const rows = await page.evaluate(() => [...document.querySelectorAll('#eng-props .eng-mem-row')].map(b => b.textContent));
    check('engine: a room lists its walls, partition, doors and window', rows.length === 8, rows.join(' | '));
    await shot(page.locator('#engineRoot'), 'engine-room-selected.png', 'Room selected — subelements highlighted & listed', rows.join(' · '));
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView(); });
    for(const s of SIMS){
      const t0 = Date.now();
      await page.click(`#eng-sim [data-sim="${s}"]`);
      const ms = Date.now() - t0;
      await page.waitForTimeout(80);
      const out = await page.evaluate(() => document.getElementById('eng-simOut').innerText.replace(/\s+/g, ' '));
      await shot(page.locator('#engineRoot .eng-canvas'), `engine-${s}.png`, 'Engine · ' + SIM_TITLE[s], out);
      check(`engine ${s}: ran without error`, !/error/i.test(out) && ms < SIM_BUDGET_MS, `${ms} ms · ${out.slice(0, 120)}`);
      const par = await page.evaluate(s => {
        const ov = Engine._M.simOverlay, g = _simLastGrid[SIM_CANVAS_IDS[s]], fr = PlanSync.frame();
        if(!ov || !g) return { ok:false, why:'missing ' + (!ov ? 'engine overlay' : 'stage grid') };
        let shown = 0, mism = 0;
        for(let i = 0; i < ov.buf.length; i++){ if(ov.buf[i]) shown++; if(ov.buf[i] !== g.buf[i]) mism++; }
        const extent = Math.abs(ov.resX*ov.cols - g.rx*g.cols*fr.wFt/g.wU) < 1e-6 && Math.abs(ov.resY*ov.rows - g.ry*g.rows*fr.hFt/g.hU) < 1e-6 && ov.x0 === fr.ox && ov.y0 === fr.oy;
        return { ok: ov.cols === g.cols && ov.rows === g.rows && shown > 0 && mism === 0 && extent, cells:`${g.cols}×${g.rows}`, shown, mism, extent };
      }, s);
      check(`engine ${s}: shows the main pipeline's grid (one heatmap)`, par.ok, JSON.stringify(par));
    }
    await page.click('#eng-sim [data-sim="clear"]');
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.waitForTimeout(120);
    const overall = await page.evaluate(() => ({ sum:(document.getElementById('eng-chkSum') || {}).innerText || '', rules:document.querySelectorAll('#eng-props details.eng-chk').length,
      out:document.getElementById('eng-simOut').hidden, pill:document.querySelector('#eng-sim [data-sim="clear"]').classList.contains('on') }));
    await shot(page.locator('#engineRoot .fpb-props'), 'engine-rules.png', 'Nothing selected: the plan overview with Checks (the safety & adjacency rules)', overall.sum);
    check('engine: nothing selected → the panel shows the Checks (rules evaluated); Off hides the heatmap note', /fail/.test(overall.sum) && /pass/.test(overall.sum) && overall.rules >= 5 && overall.out && overall.pill, JSON.stringify(overall));

    // engine drag → the shared store; engine undo → restores it
    const d0 = await page.evaluate(() => {
      const e = Engine.getModel().elements.find(x => x.id === 's_band'), v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { sx:r.left + v.panX + e.x*v.PPF*v.zoom, sy:r.top + v.panY + e.y*v.PPF*v.zoom, pxPerFt:v.PPF*v.zoom, x:e.x, y:e.y, z:JSON.stringify(state.zones.s_band) };
    });
    await page.mouse.move(d0.sx, d0.sy); await page.mouse.down();
    await page.mouse.move(d0.sx + 5*d0.pxPerFt, d0.sy, { steps:6 }); await page.mouse.up();
    const d1 = await page.evaluate(() => { const e = PlanSync.elements().find(x => x.id === 's_band'); return { x:e.x, y:e.y }; });
    check('engine drag moves the shared element (main zone updated)', Math.abs(d1.x - (d0.x + 5)) < 0.6 && Math.abs(d1.y - d0.y) < 0.6, `x ${d0.x.toFixed(1)} → ${d1.x.toFixed(1)} ft`);
    await page.click('#eng-undoBtn');
    const d2 = await page.evaluate(() => JSON.stringify(state.zones.s_band));
    check('engine undo restores the shared zone', d2 === d0.z, d2);

    // → main Layout Builder
    await page.evaluate(() => closeLayoutEngine());
    await page.waitForTimeout(300);
    const main = await page.evaluate(() => ({
      layers:!!document.getElementById('planRooms') && !!document.getElementById('planWalls'),
      exitTag:/EXIT/.test((document.getElementById('planWalls') || {}).innerHTML || ''),
      synced:state.structuralElements.filter(d => d.rawDraw && d.rawDraw.source === 'engine').length,
      zoneDivs:document.querySelectorAll('.zone[data-id^="eng_"]').length, frame:PlanSync.frame() }));
    check('main stage draws the engine plan (shared renderer)', main.layers && main.exitTag, `${main.synced} synced pieces`);
    check('engine structure is not double-drawn as zone boxes', main.zoneDivs === 0);
    await shot(page.locator('#stage'), 'main-stage-plan.png', 'Same plan on the main Layout Builder stage', `frame ${main.frame.wFt}×${main.frame.hFt} ft (${main.frame.mode})`);
    const mz = await page.evaluate(() => ({
      divs:['s_saw', 's_band', 's_cnc', 's_sol', 's_ext', 's_ext_2', 's_eye', 's_hood'].filter(id => document.querySelector(`.zone[data-id="${id}"]`)).length,
      copy:!!allZoneDefs().find(d => d.id === 's_ext_2'), legacy:'elements' in (state.engineModel || {}) }));
    check('engine-placed tools are main-stage elements (one store)', mz.divs === 8 && mz.copy && !mz.legacy, JSON.stringify(mz));
    for(const s of SIMS){
      const r = await page.evaluate(s => { runSingleSim(s); return _simResultCache[s]; }, s);
      await page.waitForTimeout(50);
      await shot(page.locator('#stage'), `main-${s}.png`, 'Main app · ' + SIM_TITLE[s] + ' (same store as the engine)', JSON.stringify(r).slice(0, 200));
      if(s === 'egress') check('main-app egress sees both engine exits at their real width', r.exitCap.exitCount === 2 && r.exitCap.totalWidthIn === 78, JSON.stringify(r.exitCap));
      if(s === 'noise') check('main-app noise hears the engine-placed tools', r && r.sources === 3, JSON.stringify(r).slice(0, 160));
      if(s === 'fire') check('main-app fire sees both engine-placed extinguishers', r && r.count === 2, JSON.stringify(r).slice(0, 160));
    }

    // the main page is for viewing: a drag doesn't move anything; a click shows details; a double-click opens the plan editor on it
    const box = await page.locator('.zone[data-id="s_saw"]').boundingBox();
    const z0 = await page.evaluate(() => JSON.stringify(state.zones.s_saw));
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2); await page.mouse.down();
    await page.mouse.move(box.x + box.width/2 + 80, box.y + box.height/2 + 30, { steps:6 }); await page.mouse.up();
    await page.click('.zone[data-id="s_saw"]');
    const card = await page.evaluate(() => ({ open:document.getElementById('transformPanel').classList.contains('open'),
      rows:document.getElementById('tpRows').innerText.replace(/\s+/g, ' '), inputs:document.querySelectorAll('#transformPanel input').length }));
    const z1 = await page.evaluate(() => JSON.stringify(state.zones.s_saw));
    await shot(page.locator('.stage-card'), 'main-details-card.png', 'Main page — read-only details of a selected element', card.rows);
    await page.dblclick('.zone[data-id="s_saw"]');
    await page.waitForTimeout(300);
    const eng = await page.evaluate(() => ({ open:isLayoutEngineOpen(), sel:Engine._M.sel && Engine._M.sel.id }));
    check('main page is view-only: no drag; click shows details; double-click opens it in Edit plan',
      z0 === z1 && card.open && card.inputs === 0 && /Operating noise 95 dBA/.test(card.rows) && eng.open && eng.sel === 's_saw', JSON.stringify({ moved:z0 !== z1, card, eng }));
    await page.evaluate(() => closeLayoutEngine());
    await page.waitForTimeout(200);
    await page.evaluate(() => { if(state.showSidebar === false && typeof applySidebarVisibility === 'function'){ state.showSidebar = true; applySidebarVisibility(); } });
    // Tools tab lists the engine-placed tools; Plan tab lists rooms, collapsed to a summary.
    await page.click('[data-eltab="tools"]');
    const toolRows = await page.evaluate(() => [...document.querySelectorAll('#elementsList .el-row')].map(r => r.dataset.id));
    check('Elements › Tools lists every tool and amenity (Element Builder tools included)', ['s_saw', 's_band', 's_cnc', 's_sol', 's_ext', 's_ext_2', 's_eye', 's_hood'].every(id => toolRows.includes(id)), toolRows.join(', '));
    await page.click('[data-eltab="plan"]');
    const collapsed = await page.evaluate(() => [...document.querySelectorAll('#elementsList .el-row')].map(r => r.innerText.replace(/\s+/g, ' ').trim()));
    check('Elements › Plan shows each room as one summary line', collapsed.length === 2 && collapsed.every(t => /walls/.test(t)), collapsed.join(' | '));
    for(let i = 0; i < 4; i++){ const c = page.locator('#elementsList .el-caret:not(.open)').first(); if(await c.count()) await c.click(); }
    const tree = await page.evaluate(() => [...document.querySelectorAll('#elementsList .el-row')].map(r => (r.classList.contains('el-child') ? '  ' : '') + r.querySelector('.el-label').innerText.trim()));
    check('sidebar nests walls/doors under their room', tree.some(t => t.startsWith('  ') && /Wall/.test(t)) && tree.some(t => /^  Exit door/.test(t)), tree.slice(0, 6).join(' / '));
    const list = page.locator('#elementsCard');
    if(await list.isVisible()) await shot(list, 'sidebar-tree.png', 'Elements › Plan — rooms expanded to their walls / doors / windows');
    // the shell: one-row top bar, heatmap chips track the sim shown, Optimize offers both optimizers
    const shell = await page.evaluate(() => {
      runSingleSim('egress');
      const chip = [...document.querySelectorAll('.hm-chip.sim-active')].map(b => b.textContent.trim());
      document.getElementById('simClearBtn').click();
      const chip2 = [...document.querySelectorAll('.hm-chip.sim-active')].map(b => b.textContent.trim());
      document.getElementById('optimizeLayoutBtn').click();
      const opt = [...document.querySelectorAll('#optimizeMenu .pm-item')].map(b => b.id);
      const open = !document.getElementById('optimizeMenu').hidden;
      document.body.click();
      return { topH:document.querySelector('.topbar').getBoundingClientRect().height, chip, chip2, opt, open,
               meta:document.getElementById('topMeta').textContent,
               closed:document.getElementById('optimizeMenu').hidden };
    });
    check('shell: one-row top bar; heatmap chips follow the sim; Optimize holds both modes',
      shell.topH < 64 && shell.chip.join() === 'Egress' && shell.chip2.join() === 'None' && shell.open && shell.closed &&
      shell.opt.join() === 'optQuickBtn,simMosaBtn' && /^58 × 30 ft · 24 px\/ft$/.test(shell.meta), JSON.stringify(shell));
    await shot(page.locator('body'), 'main-shell.png', 'Main screen (new layout)');
    const th = await page.evaluate(() => {
      const a = document.documentElement.dataset.theme, l0 = document.getElementById('planWalls').style.cssText.includes('#5a6478');
      document.getElementById('themeToggle').click();
      return { a, b:document.documentElement.dataset.theme, l0, d0:document.getElementById('planWalls').style.cssText.includes('#e6ecf7'),
               saved:localStorage.getItem('space.theme'), label:document.getElementById('themeToggle').getAttribute('aria-label') }; });
    await shot(page.locator('body'), 'main-shell-dark.png', 'Main screen — dark mode');
    await page.evaluate(() => document.getElementById('themeToggle').click());   // it lives in the ··· menu
    check('light mode by default; the toggle switches to dark (plan colours follow) and is remembered',
      th.a === 'light' && th.b === 'dark' && th.l0 && th.d0 && th.saved === 'dark' && th.label === 'Switch to light mode', JSON.stringify(th));

    // persistence across a reload
    await page.waitForTimeout(700);                     // autosave debounce
    await page.reload();
    await page.waitForFunction(() => typeof PlanSync === 'object');
    await page.waitForTimeout(300);
    const back = await page.evaluate(() => ({ model:!!(state.engineModel && state.engineModel.walls && state.engineModel.walls.length),
      layers:!!document.getElementById('planWalls'),
      synced:state.structuralElements.filter(d => d.rawDraw && d.rawDraw.source === 'engine').length,
      tools:PlanSync.elements().length }));
    check('engine plan survives a reload and re-syncs', back.model && back.layers && back.synced === main.synced && back.tools === 8, JSON.stringify(back));
    await context.close();
  }

  /* ======================= E. Engine demo as a project file ======================= */
  {
    section('E. Engine demo project file (testcase/engine-two-rooms)', 'The two-room engine plan from C, exported with Export Project and re-imported through the Import Project wizard (project-file step only, no floor plan). Rooms/walls/doors travel as the engine plan; tools as normal elements.');
    const { context, page } = await freshPage('engine-file');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const imp = await page.evaluate(() => ({ walls:(state.engineModel && state.engineModel.walls || []).length,
      synced:state.structuralElements.filter(d => d.rawDraw && d.rawDraw.source === 'engine').length,
      tools:PlanSync.elements().length, frame:PlanSync.frame(), layers:!!document.getElementById('planWalls'),
      saw:(() => { const e = PlanSync.elements().find(x => x.id === 's_saw'); return e && [+e.x.toFixed(2), +e.y.toFixed(2)]; })() }));
    check('engine demo file imports: plan, frame and tools', imp.walls === 8 && imp.synced === 20 && imp.tools === 8 && imp.layers &&
      imp.frame.wFt === 58 && imp.frame.hFt === 30 && imp.saw && imp.saw[0] === 8 && imp.saw[1] === 15, JSON.stringify(imp));
    await shot(page.locator('#stage'), 'import-engine-demo.png', 'Imported engine demo on the main stage');
    const eg = await page.evaluate(() => { runSingleSim('egress'); return _simResultCache.egress; });
    check('imported demo: egress sees both exits', eg && eg.exitCap.exitCount === 2 && eg.exitCap.totalWidthIn === 78, JSON.stringify(eg && eg.exitCap));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const en = await page.evaluate(() => { const m = Engine.getModel(); return { walls:m.walls.length, rooms:m.rooms.length, els:m.elements.length }; });
    check('imported demo opens in the Layout Engine', en.walls === 8 && en.rooms === 2 && en.els === 8, JSON.stringify(en));
    await shot(page.locator('#engineRoot'), 'import-engine-demo-engine.png', 'Imported engine demo in the Layout Engine');
    await context.close();
  }

  /* ======================= F. Traffic (datasets + playback) ======================= */
  {
    section('F. Traffic: datasets and playback', 'testcase/traffic-demo carries three traffic datasets: a weekday (Bob on the Miter Saw 7–8 AM, Jimmy on the Wood CNC 7:30 AM–noon, an evening rush, one session never signed out), a quiet Saturday and a build night. The Traffic view plays the chosen dataset back in 15-minute steps; the same choice is the score\'s Expected traffic. Frames below: People at several times, then Noise and Total use.');
    const { context, page } = await freshPage('traffic');
    await importProjectFile(page, join(TC, 'traffic-demo', 'traffic-demo.project.json'));
    const sel0 = await page.evaluate(() => [...document.getElementById('trafficDataset').options].map(o => o.textContent));
    check('the project brings its three datasets into the dataset menus', sel0.length === 4 && /Weekday/.test(sel0[1]) && /Build night/.test(sel0[3]), sel0.join(' | '));
    // manager: open, import a CSV (replaces by name), rename, delete
    await page.click('[data-viewmode="traffic"]');
    await page.click('#trafficManageBtn');
    await page.setInputFiles('#trafficFile', [join(TC, 'traffic-demo', 'signins-saturday.csv')]);
    await page.waitForFunction(() => /Imported/.test((document.querySelector('#tmList .tm-status') || {}).textContent || ''));
    const m1 = await page.evaluate(() => [...document.querySelectorAll('#tmList .tm-row')].map(r => r.querySelector('.tm-name').value + ' :: ' + r.innerText.replace(/\s+/g, ' ')));
    await shot(page.locator('#trafficManagerBackdrop .modal'), 'traffic-manager.png', 'Traffic manager — import, rename, download, delete, choose the dataset in use');
    check('manager lists each dataset with its traffic level', m1.length === 4 && m1.some(t => /Weekday.*normal traffic.*in use/.test(t)) && m1.some(t => /Saturday.*light traffic/.test(t)) && m1.some(t => /Build night.*heavy traffic/.test(t)), m1.map(t => t.slice(0, 120)).join(' | '));
    await page.locator('#tmList .tm-row').last().locator('.tm-name').fill('Saturday (imported again)');
    await page.locator('#tmList .tm-row').last().locator('.tm-name').press('Tab');
    page.once('dialog', d => d.accept());
    await page.locator('#tmList .tm-row').last().locator('[data-del]').click();
    const m2 = await page.evaluate(() => trafficDatasets().map(d => d.name));
    check('rename and delete in the manager', m2.length === 3 && !m2.includes('signins-saturday'), m2.join(' | '));
    await page.click('#tmDone');
    // playback of the weekday
    await page.waitForTimeout(150);
    const st = await page.evaluate(() => ({ bar:!document.getElementById('trafficBar').hidden, frames:_tl.framed.frames.length, step:_tl.framed.stepMin,
      tools:!document.getElementById('trafficTools').hidden, chips:document.getElementById('analysisTools').hidden }));
    check('Traffic view: its own toolbar and the playback bar', st.bar && st.frames === 54 && st.step === 15 && st.tools && st.chips, JSON.stringify(st));
    const at = async (hm, layer, file, caption) => {
      const r = await page.evaluate(([hm, layer]) => {
        const b = document.querySelector(`[data-tl-layer="${layer}"]`); if(b && !b.classList.contains('on')) b.click();
        const i = _tl.framed.frames.findIndex(x => new Date(x.t0).toISOString().slice(11, 16) === hm); trafficSeek(i);
        const g = _simLastGrid.simCanvasTraffic; let lit = 0; if(g) for(let k = 0; k < g.buf.length; k++) if(g.buf[k]) lit++;
        return { i, lit, text:document.getElementById('simResults').innerText.replace(/\s+/g, ' ') };
      }, [hm, layer]);
      await shot(page.locator('.stage-card'), file, caption, r.text.slice(0, 200));
      return r;
    };
    const r1 = await at('07:45', 'people', 'traffic-0745-people.png', '7:45 AM · People — Bob at the Miter Saw, Jimmy at the Wood CNC');
    check('7:45 AM: Bob at the Miter Saw and Jimmy at the Wood CNC light up', r1.lit > 0 && /People in the space 2/.test(r1.text) && /Miter Saw — Bob/.test(r1.text) && /Wood CNC — Jimmy/.test(r1.text), r1.text.slice(0, 160));
    await at('12:30', 'people', 'traffic-1230-people.png', '12:30 PM · People');
    const r3 = await at('18:15', 'people', 'traffic-1815-people.png', '6:15 PM · People — evening rush');
    const r4 = await at('18:15', 'noise', 'traffic-1815-noise.png', '6:15 PM · Noise from the machines in use');
    check('6:15 PM noise layer reports the loudest point', r4.lit > 0 && /Loudest point now \d+ dBA/.test(r4.text), r4.text.slice(0, 220));
    const last = await page.evaluate(() => { document.querySelector('[data-tl-layer="cumulative"]').click(); trafficSeek(_tl.framed.frames.length - 1);
      const g = _simLastGrid.simCanvasTraffic; let lit = 0; for(let k = 0; k < g.buf.length; k++) if(g.buf[k]) lit++; return lit; });
    await shot(page.locator('.stage-card'), 'traffic-total.png', 'End of day · Total use (person-hours since opening)');
    check('Total use layer at the end of the day', last > r3.lit, `${last} cells lit (vs ${r3.lit} at 6:15 PM people)`);
    // switching datasets from the toolbar menu → playback + score follow
    const sw = await page.evaluate(async () => {
      const sel = document.getElementById('trafficDataset');
      const score0 = state.score, cong0 = state.metrics.congestion;
      sel.value = trafficDatasets().find(d => /Build night/.test(d.name)).id; sel.dispatchEvent(new Event('change'));
      await new Promise(r => setTimeout(r, 50));
      return { frames:_tl.framed.frames.length, peak:_tl.stats.peak, level:trafficActiveLevel(), score0, score1:state.score, cong0, cong1:state.metrics.congestion,
               settings:document.getElementById('analysisTrafficMode').value === sel.value,
               note:document.getElementById('trafficLevelNote').textContent.replace(/\s+/g, ' '),
               summary:document.getElementById('statusSummary').textContent };
    });
    await at('19:00', 'people', 'traffic-buildnight-1900.png', 'Build night · 7:00 PM · People');
    check('switching dataset: playback, settings menu and score follow', sw.level === 'heavy' && sw.peak >= 9 && sw.settings && sw.cong1 < sw.cong0 && sw.score1 <= sw.score0 && /Heavy traffic/.test(sw.note) && /heavy traffic/.test(sw.summary), JSON.stringify(sw).slice(0, 300));
    // step size, play, back to Analysis
    const sp = await page.evaluate(async () => {
      const sel = document.getElementById('tlStep'); sel.value = '60'; sel.dispatchEvent(new Event('change'));
      const n60 = _tl.framed.frames.length;
      trafficSeek(0); document.getElementById('tlPlay').click();
      await new Promise(r => setTimeout(r, 1100));
      const moved = _tl.idx; document.getElementById('tlPlay').click();
      document.querySelector('[data-viewmode="analysis"]').click();
      return { n60, moved, hidden:document.getElementById('trafficBar').hidden, canvas:getComputedStyle(document.getElementById('simCanvasTraffic')).display,
               chips:!document.getElementById('analysisTools').hidden };
    });
    check('1-hour steps (build night 6–9 PM = 3), playback advances, back to Analysis hides playback', sp.n60 === 3 && sp.moved >= 2 && sp.hidden && sp.canvas === 'none' && sp.chips, JSON.stringify(sp));
    await context.close();
  }

  /* ======================= G. Asset library + moving everything in Edit plan ======================= */
  {
    section('G. Edit plan: asset library, and every element movable', 'Library tab with the starter library; placing a library item fills in its values; importing a custom library file. The wood-room project (walls / floor drawn with the older editor, a locked blocker) opens in the plan editor where those pieces can be unlocked and moved.');
    const { context, page } = await freshPage('library');
    await importProjectFile(page, join(TC, 'wood room', 'Current Project Saved', 'exports_2026-05-25-06-41-32__project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const els = await page.evaluate(() => Engine._M.elements.map(e => ({ id:e.id, structural:!!e.structural, floor:!!e.floor, locked:!!e.locked })));
    const cnc = els.find(e => e.id === 'struct_cnc_space'), floor = els.find(e => e.id === 'struct_wood_room_area');
    check('plan editor shows walls / floors drawn outside it', !!cnc && cnc.structural && !!floor && floor.floor, JSON.stringify(els));
    await shot(page.locator('#engineRoot'), 'edit-plan-legacy.png', 'Edit plan — the wood room\'s older floor (dashed) and blocker (grey, locked) are now in the editor');
    // locked → unlock all → drag
    const box0 = await page.evaluate(() => { const e = Engine._M.elements.find(x => x.id === 'struct_cnc_space'), v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { sx:r.left + v.panX + e.x * v.PPF * v.zoom, sy:r.top + v.panY + e.y * v.PPF * v.zoom, k:v.PPF * v.zoom, x:e.x, z:state.zones.struct_cnc_space.x }; });
    await page.mouse.move(box0.sx, box0.sy); await page.mouse.down(); await page.mouse.move(box0.sx + 3 * box0.k, box0.sy, { steps:4 }); await page.mouse.up();
    const stillLocked = await page.evaluate(() => state.zones.struct_cnc_space.x);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.click('#eng-unlockAll');
    await page.mouse.move(box0.sx, box0.sy); await page.mouse.down(); await page.mouse.move(box0.sx + 3 * box0.k, box0.sy, { steps:4 }); await page.mouse.up();
    const moved = await page.evaluate(() => ({ x:Engine._M.elements.find(e => e.id === 'struct_cnc_space').x, locked:state.zones.struct_cnc_space.locked }));
    check('a locked piece stays put; after Unlock all it drags', stillLocked === box0.z && !moved.locked && Math.abs(moved.x - (box0.x + 3)) < 0.6, `${box0.x.toFixed(1)} → ${moved.x.toFixed(1)} ft`);
    // library
    await page.evaluate(() => Engine.showLibrary());
    await page.waitForTimeout(300);
    const nAssets = await page.locator('#eng-drawer .eng-asset').count();
    const nIndex = await page.evaluate(async () => (await (await fetch('library/assets/index.json')).json()).files.length);
    await shot(page.locator('#engineRoot'), 'edit-plan-library.png', 'Edit plan — Library tab (standard library, one file per asset)');
    await page.fill('#eng-libQ', 'miter');
    const filtered = await page.locator('#eng-drawer .eng-asset').count();
    await page.locator('#eng-drawer .eng-asset', { hasText:'Miter Saw (sliding' }).first().click();
    const pt = await page.evaluate(() => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + 20 * v.PPF * v.zoom, y:r.top + v.panY + 12 * v.PPF * v.zoom }; });
    await page.mouse.click(pt.x, pt.y);
    await page.mouse.click(pt.x + 120, pt.y);
    const placed = await page.evaluate(() => { const d = allZoneDefs().find(x => x.id === 'miter-saw'), d2 = allZoneDefs().find(x => x.id === 'miter-saw_2');
      return { d:d && { dba:d.dba_active, ppe:d.variableAttrs.ppe.join(), w:d.wReal, on:state.zones['miter-saw'].included }, two:!!d2 }; });
    check('Library: every file in library/assets loads, search filters, a placed item arrives with its values', nAssets === nIndex && nAssets >= 46 && filtered >= 1 && placed.d && placed.d.dba === 98 &&
      /hearing/.test(placed.d.ppe) && placed.d.w === 4 && placed.two, JSON.stringify({ nAssets, nIndex, filtered, placed }));
    const libFile = join(OUT, 'custom-library.json');
    writeFileSync(libFile, JSON.stringify({ kind:'space-asset-library', version:1, name:'Test shop library', categories:[{ id:'x', label:'Our tools' }],
      assets:[{ id:'our-saw', category:'x', label:'Our Panel Saw', elementClass:'tool', widthFt:8, depthFt:5, risk:4, noiseDba:97 },
              { id:'broken', label:'No size', elementClass:'tool' }] }));
    await page.setInputFiles('#eng-libFile', libFile);
    await page.waitForTimeout(200);
    await page.fill('#eng-libQ', 'panel');
    const custom = await page.evaluate(() => ({ libs:AssetLibrary.libraries().map(l => l.name), rows:[...document.querySelectorAll('#eng-drawer .eng-asset b')].map(b => b.textContent),
      saved:(state.assetLibraries || []).map(l => l.assets.length) }));
    check('importing a library file adds its valid items (bad ones skipped)', custom.libs.includes('Test shop library') && custom.rows.join() === 'Our Panel Saw' && custom.saved.join() === '1', JSON.stringify(custom));
    // the Element Builder lives in Edit plan: New element… → builder on top → save → click on the plan to place it
    await page.evaluate(() => { Engine._M.palTab = 'project'; Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.click('#eng-newElement');
    const ebz = await page.evaluate(() => { const bd = document.getElementById('elementBuilderBackdrop'); return { open:bd.classList.contains('open'), z:+getComputedStyle(bd).zIndex }; });
    await shot(page.locator('body'), 'edit-plan-element-builder.png', 'Element Builder, opened from Edit plan');
    await page.click('#elementBuilderBackdrop [data-choice="new-amenity"]');
    await page.click('#ebSave');
    await page.waitForTimeout(150);
    const pending = await page.evaluate(() => { const id = Engine._M.placingDefId; return { id, inc:id && state.zones[id] ? state.zones[id].included : null }; });
    const pt2 = await page.evaluate(() => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + 8 * v.PPF * v.zoom, y:r.top + v.panY + 8 * v.PPF * v.zoom }; });
    await page.mouse.click(pt2.x, pt2.y);
    const placed2 = await page.evaluate(id => ({ inc:!!(state.zones[id] && state.zones[id].included), el:!!Engine._M.elements.find(e => e.id === id),
      mainBtn:!!document.getElementById('elementBuilderBtn') }), pending.id);
    check('Element Builder opens inside Edit plan (not on the main page); a new element is placed by clicking',
      ebz.open && ebz.z > 900 && !!pending.id && pending.inc === false && placed2.inc && placed2.el && !placed2.mainBtn, JSON.stringify({ ebz, pending, placed2 }));
    await context.close();
  }

  /* ======================= H. Splitting rooms, element layers, settings on the left ======================= */
  {
    section('H. Splitting a room, element layers, settings on the left', 'testcase/engine-two-rooms in Edit plan. A wall drawn from one wall of the CNC Bay to the opposite wall splits that wall and the room (no need to close a loop). The Layers menu draws what each element brings to the layout: work zones from its settings, and reach rings for noise ≥ 85 dBA, fire hazard, fumes and safety coverage. The Element Builder preview has the same layers as toggles.');
    const { context, page } = await freshPage('split');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    // settings card now sits under the Elements list
    const left = await page.evaluate(() => { const c = document.getElementById('analysisCard'); c.open = true;
      return { inLeft:!!c.closest('.ws-left'), notRight:!c.closest('.ws-right'), elVisible:document.getElementById('elementsCard').getBoundingClientRect().height > 150 }; });
    await shot(page.locator('.ws-left'), 'left-panel-settings.png', 'Left panel: Elements list with Simulation settings under it');
    check('Simulation settings moved to the left panel', left.inLeft && left.notRight && left.elVisible, JSON.stringify(left));
    await page.evaluate(() => { document.getElementById('analysisCard').open = false; openLayoutEngine(); });
    await page.waitForTimeout(300);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const clickFt = async (x, y) => { const p = await toScreen(x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
    // 1) wall across the CNC Bay (x = 44 ft, from the top wall to the bottom wall)
    await page.evaluate(() => Engine.setTool('wall'));
    await clickFt(44, 0.1);
    await clickFt(44, 23.9);
    const s1 = await page.evaluate(() => { const M = Engine._M, area = r => PlanRender.polyArea(M, r.nodes);
      return { rooms:M.rooms.map(r => [r.name, Math.round(area(r))]), walls:M.walls.length, tool:M.tool, sel:M.sel && M.sel.kind,
               win2:(() => { const o = M.openings.find(o => o.id === 'win2'); const c = PlanRender.openingCenter(M, o); return [+c.x.toFixed(2), +c.y.toFixed(2)]; })(),
               synced:(state.engineModel.rooms || []).length }; });
    await shot(page.locator('#engineRoot'), 'engine-split-room.png', 'A wall drawn across the CNC Bay split it into two rooms');
    check('a wall from one side of a room to the other splits the walls and the room', s1.rooms.length === 3 &&
      s1.rooms.some(([n, a]) => n === 'CNC Bay' && a === 336) && s1.rooms.some(([n, a]) => n === 'Room 3' && a === 192) &&
      s1.walls === 11 && s1.tool === 'select' && s1.sel === 'room' && s1.win2[0] === 41 && s1.win2[1] === 0 && s1.synced === 3, JSON.stringify(s1));
    const eg = await page.evaluate(() => { runSingleSim('egress'); const r = _simResultCache.egress; return r && r.exitCap.exitCount; });
    check('egress still sees both exits after the split', eg === 2, String(eg));
    await page.keyboard.press('Control+z');
    const u = await page.evaluate(() => ({ rooms:Engine._M.rooms.length, walls:Engine._M.walls.length }));
    await page.keyboard.press('Control+y');
    const r2 = await page.evaluate(() => ({ rooms:Engine._M.rooms.length, walls:Engine._M.walls.length }));
    check('undo / redo the split', u.rooms === 2 && u.walls === 8 && r2.rooms === 3 && r2.walls === 11, JSON.stringify({ u, r2 }));
    // 2) "Split with a wall" from the room panel, Wood Shop, horizontal at y = 18 with Shift
    await page.evaluate(() => Engine.focus('room', 'r1'));
    await page.click('#eng-rSplit');
    const tool = await page.evaluate(() => Engine._M.tool);
    await clickFt(0, 18);
    await page.keyboard.down('Shift');
    const pEnd = await toScreen(29.2, 18.6);           // Shift locks it horizontal and lands on the wall
    await page.mouse.move(pEnd.x, pEnd.y); await page.mouse.click(pEnd.x, pEnd.y);
    await page.keyboard.up('Shift');
    const s2 = await page.evaluate(() => { const M = Engine._M, area = r => Math.round(PlanRender.polyArea(M, r.nodes)); return M.rooms.map(r => [r.name, area(r)]); });
    check('"Split with a wall" on a room, Shift-locked to horizontal', tool === 'wall' && s2.length === 4 && s2.some(([n, a]) => n === 'Wood Shop' && a === 540) && s2.some(([, a]) => a === 180), JSON.stringify({ tool, s2 }));
    // 3) element layers: give the saw work zones, then turn layers on from the menu
    await page.evaluate(() => { const d = allZoneDefs().find(x => x.id === 's_saw');
      d.principalAxis = { angle:0, length:40 };
      d.operatorFootprints = [{ type:'shape', w:60, h:80, offsetX:-80, offsetY:0 }];
      d.maintenanceFootprints = [{ type:'radius', radius:70 }];
      d.kickbackVectors = [{ type:'vector', angle:180, angleSpread:8 }];
      Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView(); });
    const z0 = await page.evaluate(() => { const g = document.querySelector('#engineRoot .eng-layers-g'); return g ? g.children.length : 0; });
    await page.click('#eng-layersBtn');
    const pop = await page.evaluate(() => [...document.querySelectorAll('#eng-layersPop [data-layer]')].map(i => i.dataset.layer + ':' + i.checked));
    for(const k of ['noise', 'fire', 'fumes', 'coverage']) await page.click(`#eng-layersPop [data-layer="${k}"]`);
    await shot(page.locator('#engineRoot'), 'engine-layers.png', 'Edit plan › Layers: work zones, noise ≥ 85 dBA, fire, fumes and safety coverage overlaid on the plan');
    const z1 = await page.evaluate(() => { const g = document.querySelector('#engineRoot .eng-layers-g');
      return { n:g ? g.children.length : 0, labels:g ? [...g.querySelectorAll("text")].map(t => t.textContent) : [], cov:g ? g.querySelectorAll("circle[stroke=\"#2f7bff\"]").length : 0, count:document.getElementById('eng-layerCount').textContent,
               saved:JSON.parse(localStorage.getItem('space.engLayers') || '{}') }; });
    check('Layers menu: work zones on by default, every layer draws', z0 === 3 && pop.join() === 'zones:true,usable:true,seats:false,noise:false,fire:false,fumes:false,coverage:false,water:false' &&
      z1.count === '6' && z1.saved.coverage === true && z1.labels.some(t => /85 dBA · 95/.test(t)) && z1.labels.some(t => /fire hazard/.test(t)) &&
      z1.labels.some(t => /fumes/.test(t)) && z1.cov === 3,
      JSON.stringify({ z0, pop, n:z1.n, count:z1.count, labels:z1.labels }));
    for(const k of ['noise', 'fire', 'fumes', 'coverage']) await page.click(`#eng-layersPop [data-layer="${k}"]`);
    await page.mouse.click(10, 10);
    // 4) the Element Builder preview has the same layers as toggles
    await page.evaluate(() => { Engine.focus('element', 's_saw'); });
    await page.click('#eng-eSettings');
    await page.click('#screenTool .modal-tab[data-tab="zones"]');
    const b0 = await page.evaluate(() => ({ boxes:document.querySelectorAll('#screenTool [data-tab="zones"] [data-eb-layer]').length,
      op:document.querySelectorAll('#ebCanvasContentZ .op-zone').length, kb:document.querySelectorAll('#ebCanvasContentZ .kb-vector').length }));
    await page.click('#screenTool .tab-panel[data-tab="zones"] [data-eb-layer="noise"]');
    await page.click('#screenTool .tab-panel[data-tab="zones"] [data-eb-layer="op"]');
    const b1 = await page.evaluate(() => ({ op:document.querySelectorAll('#ebCanvasContentZ .op-zone').length, rings:document.querySelectorAll('#ebCanvasContentZ .reach-ring').length,
      fpChecked:document.querySelector('#screenTool .tab-panel[data-tab="footprint"] [data-eb-layer="op"]').checked }));
    await shot(page.locator('#elementBuilderBackdrop .modal'), 'builder-layers.png', 'Element Builder › Operator / Risk Zones: layer toggles; operator hidden, noise ≥ 85 dBA ring shown');
    check('Element Builder preview: layer toggles hide / show zones and add reach rings', b0.boxes === 10 && b0.op === 1 && b0.kb === 1 && b1.op === 0 && b1.rings === 1 && b1.fpChecked === false,
      JSON.stringify({ b0, b1 }));
    // Update Element keeps the tool's placed size (it has no footprint shapes of its own)
    const zBefore = await page.evaluate(() => { const z = state.zones.s_saw; return [z.x, z.y, z.w, z.h].map(v => +v.toFixed(3)); });
    await page.click('#ebSave');
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => { const z = state.zones.s_saw, d = allZoneDefs().find(x => x.id === 's_saw'), e = Engine._M.elements.find(x => x.id === 's_saw');
      return { z:[z.x, z.y, z.w, z.h].map(v => +v.toFixed(3)), ft:[+e.w.toFixed(2), +e.h.toFixed(2)], op:(d.operatorFootprints || []).length, kb:(d.kickbackVectors || []).length }; });
    check('Update Element keeps the placed size and the zones', JSON.stringify(after.z) === JSON.stringify(zBefore) && after.ft[0] === 6 && after.ft[1] === 4 && after.op === 1 && after.kb === 1,
      JSON.stringify({ zBefore, after }));
    await context.close();
  }

  /* ======================= I. Wall and window types in Edit plan ======================= */
  {
    section('I. Wall and window types', 'testcase/engine-two-rooms in Edit plan. Selecting a wall shows its type (wall, sound wall, false wall, construction line) and its sound rating; a window shows its glazing. The types feed the simulations: STC → noise, construction lines let people and sound through. A room can set all its walls at once, several selected walls can be set together, and new walls / windows can start as any type.');
    const { context, page } = await freshPage('walltypes');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const defOf = (eid) => page.evaluate((eid) => { PlanSync.sync({ render:false });
      const d = (state.structuralElements || []).find(x => x.rawDraw && x.rawDraw.engineId === eid && x.rawDraw.engineKind !== 'room');
      return d ? { label:d.label, subtype:d.subtype, wallType:d.wallType || null, stc:d.stc, blocks:d.blocksMovement } : null; }, eid);
    const noiseMean = () => page.evaluate(() => { PlanSync.sync({ render:false }); runSingleSim('noise'); return +_simResultCache.noise.meanDb.toFixed(3); });
    const n0 = await noiseMean();
    // 1) the shared wall between the rooms → sound wall
    await page.evaluate(() => Engine.focus('wall', 'wBE'));
    const p0 = await page.evaluate(() => ({ btns:[...document.querySelectorAll('#eng-wKind button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')),
      stc:document.getElementById('eng-wStc').value, h:(document.querySelector('#eng-props h3')||{}).textContent }));
    check('a selected wall shows its type and sound rating', p0.btns.join() === 'WallSTC 35*,Sound wallSTC 52,False wallSTC 30,Construction line,Welding curtainSTC 8' && p0.stc === '35', JSON.stringify(p0));
    await page.click('#eng-wKind [data-k="sound"]');
    const d1 = await defOf('wBE'); const n1 = await noiseMean();
    check('sound wall → STC 52 in the sims, and the noise level drops', d1 && d1.wallType === 'sound' && d1.stc === 52 && d1.blocks === true && /^Sound wall/.test(d1.label) && n1 < n0,
      JSON.stringify({ d1, n0, n1 }));
    // 2) type a custom STC (the field keeps focus while typing)
    await page.fill('#eng-wStc', '');
    await page.type('#eng-wStc', '60');
    await page.press('#eng-wStc', 'Tab');            // leaving the field refreshes its hint
    const d2 = await defOf('wBE'); const n2 = await noiseMean();
    const hint = await page.evaluate(() => document.getElementById('eng-wStc').closest('.pf').querySelector('.eng-hint').textContent);
    check('custom STC on a wall', d2.stc === 60 && n2 < n1 && /default is 52/.test(hint), JSON.stringify({ d2, n2, hint }));
    // 3) the partition → construction line (no body, people and sound pass)
    await page.evaluate(() => Engine.focus('wall', 'wP'));
    await page.click('#eng-wKind [data-k="construction"]');
    const d3 = await defOf('wP');
    const p3 = await page.evaluate(() => ({ thick:!!document.getElementById('eng-pf_wThick'), stc:!!document.getElementById('eng-wStc'),
      dashed:[...document.querySelectorAll('#engineRoot line[stroke-dasharray]')].length }));
    check('construction line: divides, but does not block people or sound', d3 && d3.subtype === 'construction' && d3.blocks === false && d3.stc === 0 && !p3.thick && !p3.stc && p3.dashed > 0,
      JSON.stringify({ d3, p3 }));
    // 4) window glazing
    await page.evaluate(() => Engine.focus('opening', 'win2'));
    await page.click('#eng-oGlaze [data-k="acoustic"]');
    const d4 = await defOf('win2');
    check('window type: acoustic glazing → STC 42', d4 && d4.stc === 42 && d4.blocks === true && /^Acoustic window/.test(d4.label), JSON.stringify(d4));
    // 5) a room sets all of its walls at once
    await page.evaluate(() => Engine.focus('room', 'r1'));
    await page.click('#eng-rwKind [data-k="false"]');
    const r5 = await page.evaluate(() => Engine._M.walls.filter(w => ['wAB', 'wBE', 'wEF', 'wFA'].includes(w.id)).map(w => w.type + ':' + (w.stc == null ? '-' : w.stc)));
    const labels = await page.evaluate(() => [...document.querySelectorAll('.eng-mem-row')].map(b => b.textContent).filter(t => /wall|line/i.test(t)));
    check('room panel: make all its walls false walls', r5.join() === 'false:-,false:-,false:-,false:-' && labels.some(t => /^False wall/.test(t)), JSON.stringify({ r5, labels }));
    await page.keyboard.press('Control+z');
    const u5 = await page.evaluate(() => Engine._M.walls.find(w => w.id === 'wBE'));
    check('undo restores the previous wall types', u5.type === 'sound' && u5.stc === 60, JSON.stringify(u5));
    // 6) several selected walls at once
    await page.evaluate(() => { const M = Engine._M; M.sel = null; M.selSet = [{ kind:'wall', id:'wBC' }, { kind:'wall', id:'wCD' }, { kind:'opening', id:'win2' }]; Engine.focus('wall', 'wBC');
      M.sel = null; M.selSet = [{ kind:'wall', id:'wBC' }, { kind:'wall', id:'wCD' }, { kind:'opening', id:'win2' }]; Engine.render(); });
    const m6 = await page.evaluate(() => ({ w:!!document.getElementById('eng-mwKind'), g:document.querySelector('#eng-mgKind .on') && document.querySelector('#eng-mgKind .on').dataset.k }));
    await page.click('#eng-mwKind [data-k="sound"]');
    const t6 = await page.evaluate(() => Engine._M.walls.filter(w => w.id === 'wBC' || w.id === 'wCD').map(w => w.type));
    check('multi-select: set the type of every selected wall', m6.w && m6.g === 'acoustic' && t6.join() === 'sound,sound', JSON.stringify({ m6, t6 }));
    // 7) new walls start as the chosen type (set on the Drawing tab)
    await page.evaluate(() => { const M = Engine._M; M.sel = null; M.selSet = []; Engine.render(); });
    await page.click('#eng-buildTgl');                  // Build › Wall: the drawer shows what it draws next
    await page.click('#eng-buildGrp [data-tool="wall"]');
    await page.click('#eng-drawer #eng-newWKind [data-k="sound"]');
    await page.evaluate(() => { Engine.fitView(); Engine.setTool('wall'); });
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    for(const [x, y] of [[44, 0.1], [44, 23.9]]){ const p = await toScreen(x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); }
    const n7 = await page.evaluate(() => { const M = Engine._M; return { rooms:M.rooms.length, newest:M.walls.filter(w => !/^w[A-Z]/.test(w.id)).map(w => w.type || 'wall') }; });
    check('"New walls are: Sound wall" → the wall drawn next is a sound wall', n7.rooms === 3 && n7.newest.includes('sound'), JSON.stringify(n7));
    await page.evaluate(() => { const M = Engine._M; M.sel = null; M.selSet = []; Engine.render(); Engine.fitView(); });
    await shot(page.locator('#engineRoot'), 'engine-wall-types.png', 'Wall types: sound walls (blue, dashed core), false walls (dashed edge), a construction line (dash-dot), an acoustic window (double pane)');
    await page.evaluate(() => Engine.focus('wall', 'wBE'));
    await shot(page.locator('#eng-props'), 'engine-wall-panel.png', 'Wall panel: type, sound rating (STC), thickness');
    await context.close();
  }

  /* ======================= J. Angle lock, asset files, code checks ======================= */
  {
    section('J. Lock angles, one-file assets, code checks', 'testcase/engine-two-rooms. With Lock angles on (default), dragging a corner or a wall keeps every wall\'s direction: neighbouring walls stretch, rectangles stay rectangles; Alt-drag bends freely. A single asset file imports into "My assets". Code checks turns the heatmaps into numbers against code limits (IBC, NFPA 10, OSHA, ADA, ANSI Z358.1, ASHRAE 62.1), and compares the noise model with sound-meter readings.');
    const { context, page } = await freshPage('lockchecks');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const drag = async (from, to, mods) => { const a = await toScreen(...from), b = await toScreen(...to);
      for(const m of (mods || [])) await page.keyboard.down(m);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up();
      for(const m of (mods || [])) await page.keyboard.up(m); };
    const nodes = () => page.evaluate(() => JSON.parse(JSON.stringify(Engine._M.nodes)));
    const isRect = (N, ids) => { const p = ids.map(i => N[i]); return p.every((q, k) => { const a = p[(k + 3) % 4], b = p[(k + 1) % 4];
      return Math.abs((a.x - q.x) * (b.x - q.x) + (a.y - q.y) * (b.y - q.y)) < 1e-3; }); };
    const lock0 = await page.evaluate(() => document.getElementById('eng-lockChk').checked);
    // 1) drag corner E (30,24) to (33,27): CNC Bay and Wood Shop stay rectangles
    await drag([30, 24], [33, 27]);
    const n1 = await nodes();
    check('Lock angles (on by default): dragging a corner keeps both rooms rectangular', lock0 && n1.E.x === 33 && n1.E.y === 27 && isRect(n1, ['A', 'B', 'E', 'F']) && isRect(n1, ['B', 'C', 'D', 'E']) && n1.B.x === 33,
      JSON.stringify({ lock0, E:n1.E, B:n1.B, F:n1.F, D:n1.D }));
    await page.keyboard.press('Control+z');
    // 2) drag the CNC Bay's east wall (x = 52) out by 4 ft: moves parallel, door stays on it
    await drag([52, 8], [56, 9.3]);
    const n2 = await nodes();
    check('dragging a wall moves it parallel; its neighbours stretch', n2.C.x === 56 && n2.D.x === 56 && n2.C.y === 0 && n2.D.y === 24, JSON.stringify({ C:n2.C, D:n2.D }));
    await page.keyboard.press('Control+z');
    // 3) Alt-drag bends freely; turning the lock off persists
    await drag([52, 0], [54, -2], ['Alt']);
    const n3 = await nodes();
    await page.keyboard.press('Control+z');
    await page.click('#eng-drawBtn');            // Lock angles lives in the Drawing menu
    await page.click('#eng-lockChk');
    const saved = await page.evaluate(() => localStorage.getItem('space.engLockAngles'));
    await page.click('#eng-lockChk');
    await page.click('#eng-drawBtn');
    check('Alt-drag moves a corner freely; the Lock angles choice is remembered', n3.C.x === 54 && n3.C.y === -2 && n3.D.x === 52 && saved === '0', JSON.stringify({ C:n3.C, D:n3.D, saved }));
    await shot(page.locator('#engineRoot .eng-top'), 'engine-lock-angles.png', 'Edit plan top bar: Lock angles');
    // 4) a single asset file imports into "My assets"
    const one = join(OUT, 'one-asset.json');
    writeFileSync(one, JSON.stringify({ kind:'space-asset', version:1, id:'our-laser', category:'laser', label:'Our laser', make:'Acme', model:'L1', elementClass:'tool', widthFt:5, depthFt:3, noiseDba:70, specs:{ exhaustCfm:350 }, sources:['https://example.com/spec'] }));
    await page.evaluate(() => Engine.showLibrary());
    await page.setInputFiles('#eng-libFile', one);
    await page.waitForTimeout(200);
    const mine = await page.evaluate(() => { const l = AssetLibrary.libraries().find(x => x.name === 'My assets'); return l && l.assets.map(a => a.id + ':' + a.make); });
    const tags = await page.locator('#eng-drawer .eng-tag').count();
    check('a single asset file imports into "My assets"; generic items are tagged "typical"', mine && mine.join() === 'our-laser:Acme' && tags > 0, JSON.stringify({ mine, tags }));
    await page.evaluate(() => closeLayoutEngine());
    await page.waitForTimeout(200);
    // 5) code checks
    await page.click('#ccRun');
    const card = await page.evaluate(() => document.getElementById('codeChecksBody').innerText);
    const R = await page.evaluate(() => { const R = CodeChecks.last(); const g = {}; R.groups.forEach(x => x.rows.forEach(r => g[x.id + '.' + r.id] = { v:r.value, s:r.status, l:r.limit })); return g; });
    const travel = parseFloat(R['egress.travel'].v);
    check('Code checks card: every group, counts by status', /fail|check|pass/.test(card) && /Getting out/.test(card) && /Noise/.test(card) && /Fumes/.test(card), card.replace(/\n/g, ' · '));
    check('egress: walking distance to the exits (8-direction), 2 exits far enough apart, capacity', travel > 25 && travel < 45 && R['egress.travel'].s === 'pass' && R['egress.nexits'].s === 'pass' &&
      R['egress.sep'].s === 'pass' && R['egress.cap'].s === 'pass' && R['egress.unreach'].s === 'pass', JSON.stringify({ travel:R['egress.travel'], sep:R['egress.sep'], unreach:R['egress.unreach'] }));
    check('accessibility, extinguishers, eyewash measured as walking distance', R['ada.route'].s === 'pass' && R['ada.doors'].s === 'pass' && R['fire.extA'].s === 'pass' && R['eyewash.eye'].s === 'pass',
      JSON.stringify({ route:R['ada.route'], ext:R['fire.extA'], eye:R['eyewash.eye'] }));
    check('noise: per-station OSHA / NIOSH dose; the saw (95 dBA) is over the limit', R['noise.stations'].s !== 'pass' && /\d/.test(R['noise.zone'].v), JSON.stringify({ st:R['noise.stations'], zone:R['noise.zone'] }));
    // 6) the report: sprinklers raise the travel limit; a meter reading is compared with the model
    await page.click('#ccOpen');
    await page.waitForSelector('#codeChecksBackdrop.open');
    await page.click('#ccSprk');
    const lim2 = await page.evaluate(() => CodeChecks.last().groups[0].rows.find(r => r.id === 'travel').limit);
    await page.selectOption('#ccFSrc', 's_saw'); await page.selectOption('#ccFAt', 's_saw');
    const pred = await page.textContent('#ccFPred');
    await page.fill('#ccFVal', '96'); await page.click('#ccFAdd');
    const fit = await page.evaluate(() => { const R = CodeChecks.last(); return { fit:R.fit, saved:state.codeChecks.field.length, text:(document.querySelector('.cc-fit') || {}).textContent || '' }; });
    await page.evaluate(() => { document.querySelector('#cc-noise .cc-row').open = true; document.getElementById('cc-noise').scrollIntoView(); });
    await shot(page.locator('#codeChecksBackdrop .modal'), 'code-checks-report.png', 'Code checks report: numbers against code limits, how each is calculated, how to check it on site; sound-meter readings vs the model');
    check('report: sprinklered → 300 ft limit; a meter reading is compared with the model', lim2 === '≤ 300 ft' && pred === '95.0' && fit.fit && fit.fit.n === 1 && Math.abs(fit.fit.bias - 1) < 0.01 && fit.saved === 1 && /agrees/.test(fit.text),
      JSON.stringify({ lim2, pred, fit }));
    const srcs = await page.evaluate(() => { const R = CodeChecks.last(); const rows = R.groups.flatMap(g => g.rows);
      return { noSrc:rows.filter(r => !(r.src && r.src.length)).map(r => r.id), colLinks:document.querySelectorAll('#ccReportBody .cc-src a[href^="https://"]').length,
               list:[...document.querySelectorAll('#cc-sources li a')].map(a => a.href), travel:(document.querySelector('#cc-egress .cc-src a') || {}).textContent }; });
    check('every check names its source, linked, with a Sources list', srcs.noSrc.length === 0 && srcs.colLinks >= 15 && srcs.list.length >= 8 && srcs.list.every(u => /^https:\/\//.test(u)) &&
      srcs.travel === 'IBC 2021 Table 1017.2', JSON.stringify(srcs));
    await page.evaluate(() => document.getElementById('cc-sources').scrollIntoView());
    await shot(page.locator('#codeChecksBackdrop .modal'), 'code-checks-sources.png', 'Code checks: the Sources list');
    await page.click('#ccClose');
    await shot(page.locator('#codeChecksCard'), 'code-checks-card.png', 'Code checks card on the main page');
    await context.close();
  }

  /* ======================= K. Deleting walls heals the plan; setting angles ======================= */
  {
    section('K. Deleting walls, setting angles', 'testcase/engine-two-rooms. Deleting the wall that split a room makes it one room again and removes the junctions it left on the outer walls (doors and windows stay put). A corner shows the angle between its walls and can set it; a wall can be given an exact length and direction.');
    const { context, page } = await freshPage('heal');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const clickFt = async (x, y) => { const p = await toScreen(x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
    const model = () => page.evaluate(() => { const M = Engine._M; const c = PlanRender.openingCenter(M, M.openings.find(o => o.id === 'win2'));
      return { rooms:M.rooms.map(r => r.name + ':' + Math.round(PlanRender.polyArea(M, r.nodes))), walls:M.walls.length, nodes:Object.keys(M.nodes).length,
               at44:Object.values(M.nodes).filter(n => Math.abs(n.x - 44) < 0.01).length, win2:[+c.x.toFixed(2), +c.y.toFixed(2)] }; });
    const m0 = await model();
    // 1) split the CNC Bay, then delete the divider
    await page.evaluate(() => Engine.setTool('wall'));
    await clickFt(44, 0.1); await clickFt(44, 23.9);
    const m1 = await model();
    const div = await page.evaluate(() => { const M = Engine._M; const w = M.walls.find(w => Math.abs(M.nodes[w.a].x - 44) < 0.01 && Math.abs(M.nodes[w.b].x - 44) < 0.01); return w && w.id; });
    await page.evaluate(id => Engine.focus('wall', id), div);
    await page.keyboard.press('Delete');
    const m2 = await model();
    check('deleting the dividing wall makes one room again and removes its junctions', m1.rooms.length === 3 && m2.rooms.length === 2 && m2.rooms.includes('CNC Bay:528') &&
      m2.walls === m0.walls && m2.nodes === m0.nodes && m2.at44 === 0 && m2.win2[0] === 41 && m2.win2[1] === 0, JSON.stringify({ m0, m1, m2 }));
    // 2) a stub wall off a wall, deleted → no junction left behind
    await page.evaluate(() => Engine.setTool('wall'));
    await clickFt(44, 0.1); await clickFt(44, 8); await page.keyboard.press('Escape');
    const m3 = await model();
    const stub = await page.evaluate(() => { const M = Engine._M; const w = M.walls.find(w => Math.abs(M.nodes[w.a].x - 44) < 0.01 && Math.abs(M.nodes[w.b].x - 44) < 0.01); return w && w.id; });
    await page.evaluate(id => Engine.focus('wall', id), stub);
    await page.keyboard.press('Delete');
    const m4 = await model();
    check('deleting a stub wall leaves no junction splitting the wall it touched', m3.walls === m0.walls + 2 && m4.walls === m0.walls && m4.at44 === 0 && m4.nodes === m0.nodes, JSON.stringify({ m3, m4 }));
    await page.keyboard.press('Control+z');
    const m5 = await model();
    check('undo brings the stub wall back', m5.walls === m0.walls + 2 && m5.at44 === 2, JSON.stringify(m5));
    await page.keyboard.press('Control+y');
    // 3) a corner: angle between its walls, set from the panel
    await page.evaluate(() => Engine.focus('node', 'F'));
    const a0 = await page.evaluate(() => ({ v:document.getElementById('eng-cAng').value, opts:[...document.querySelectorAll('#eng-cMove option')].map(o => o.textContent) }));
    await page.fill('#eng-cAng', '80'); await page.press('#eng-cAng', 'Enter');
    const a1 = await page.evaluate(() => Engine.angleAt('F', 'wEF', 'wFA'));
    await shot(page.locator('#eng-props'), 'engine-corner-angle.png', 'Corner panel: the angle between its walls, quick angles, which wall turns');
    await page.click('#eng-props [data-ang="90"]');
    const a2 = await page.evaluate(() => ({ ang:Engine.angleAt('F', 'wEF', 'wFA'), A:Engine._M.nodes.A, F:Engine._M.nodes.F, E:Engine._M.nodes.E }));
    check('corner: shows the angle between its walls and sets it (80°, then the 90° button)', a0.v === '90' && a0.opts.length === 2 && Math.abs(a1 - 80) < 0.05 && Math.abs(a2.ang - 90) < 0.05,
      JSON.stringify({ a0, a1, a2 }));
    // 4) a wall: exact length and direction around its pivot
    await page.evaluate(() => Engine.focus('wall', 'wP'));
    await page.fill('#eng-wLen', '6'); await page.press('#eng-wLen', 'Enter');
    const l1 = await page.evaluate(() => ({ a:Engine._M.nodes.P1, b:Engine._M.nodes.P2 }));
    await page.fill('#eng-wDir', '315'); await page.press('#eng-wDir', 'Enter');
    const l2 = await page.evaluate(() => Engine._M.nodes.P2);
    check('wall: set its length and direction', l1.a.x === 12 && l1.a.y === 0 && Math.abs(l1.b.y - 6) < 1e-3 && Math.abs(l2.x - (12 + 6 * Math.SQRT1_2)) < 1e-3 && Math.abs(l2.y - 6 * Math.SQRT1_2) < 1e-3,
      JSON.stringify({ l1, l2 }));
    await context.close();
  }

  /* ======================= L. Disclaimer; editing the standard library ======================= */
  {
    section('L. Disclaimer, editing the standard library', 'First visit shows the "Recommendations only" disclaimer until acknowledged; a short version stays under the analysis column and at the top of the Code checks report. In Edit plan → Library, Edit opens an item in the Element Builder (without adding it to the project) and Save writes library/assets/<category>/<id>.json through the dev server, keeping maker, specs and sources and adding the drawn footprint. (The test server writes to a copy of the library.)');
    const { context, page } = await freshPage('library-edit', { disclaimer:true });
    const d0 = await page.evaluate(() => ({ open:document.getElementById('disclaimerBackdrop').classList.contains('open'), text:document.querySelector('#disclaimerBackdrop .disc-body').textContent }));
    await shot(page.locator('#disclaimerBackdrop .modal'), 'disclaimer.png', 'First visit: the disclaimer');
    await page.click('#discAck');
    await page.reload(); await page.waitForFunction(() => typeof applyProject === 'function');
    const d1 = await page.evaluate(() => ({ open:document.getElementById('disclaimerBackdrop').classList.contains('open'), line:!!document.querySelector('.disc-line [data-disclaimer]') }));
    await page.click('.disc-line [data-disclaimer]');
    const d2 = await page.evaluate(() => document.getElementById('disclaimerBackdrop').classList.contains('open'));
    await page.click('#discClose');
    check('disclaimer: shown on first visit, remembered after "I understand", reopenable', d0.open && /not certified/.test(d0.text) && /authority having jurisdiction/.test(d0.text) && !d1.open && d1.line && d2,
      JSON.stringify({ d0:d0.open, d1, d2 }));
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.click('#ccOpen'); await page.waitForSelector('#codeChecksBackdrop.open');
    const cc = await page.evaluate(() => (document.querySelector('#ccReportBody .cc-disc') || {}).textContent || '');
    await page.click('#ccClose');
    check('Code checks report opens with the disclaimer', /Recommendations only/.test(cc) && /not certified/.test(cc), cc.slice(0, 80));
    // Library → Edit → draw a footprint → Save to standard library
    await page.evaluate(() => openLayoutEngine());
    await page.evaluate(() => Engine.showLibrary());
    await page.waitForTimeout(300);
    const nDefs0 = await page.evaluate(() => allZoneDefs().length);
    const status = await page.evaluate(() => AssetLibrary.canSave());
    await page.fill('#eng-libQ', 'speedy 400 laser');
    await page.click('#eng-drawer [data-asset-info]');          // ⓘ → Info → Edit footprint and values…
    await page.click('#libInfo [data-edit]');
    await page.waitForSelector('#elementBuilderBackdrop.open');
    const b0 = await page.evaluate(() => ({ sub:document.getElementById('ebSubtitle').textContent, btn:document.getElementById('ebSave').textContent, n:allZoneDefs().length,
      inPalette:!!document.querySelector('#eng-drawer [data-place^="__libedit"]') }));
    // an L-shaped footprint: the machine body plus the exhaust connection at the back
    await page.evaluate(() => { const s = ebDraft.shapes[0]; ebDraft.shapes = [{ type:'rect', x:s.x, y:s.y, w:s.w, h:s.h * 0.85, rotation:0 }, { type:'rect', x:s.x + s.w * 0.7, y:s.y + s.h * 0.85, w:s.w * 0.3, h:s.h * 0.15, rotation:0 }];
      ebDraft.operatorFootprints = [{ type:'shape', w:60, h:50, offsetX:0, offsetY:-80 }]; loadDraftIntoForm(); });
    await page.click('#ebSave');
    await page.waitForFunction(() => /Saved|Downloaded|Couldn/.test((document.getElementById('eng-hint') || {}).textContent || ''), null, { timeout:8000 }).catch(() => {});
    await page.waitForTimeout(500);
    const file = JSON.parse(readFileSync(join(LIB_COPY, 'laser', 'trotec-speedy-400.json'), 'utf8'));
    const idx = JSON.parse(readFileSync(join(LIB_COPY, 'index.json'), 'utf8'));
    { const vd = join(LIB_COPY, 'versions', 'trotec-speedy-400'), c1 = existsSync(join(vd, '1.json')) && JSON.parse(readFileSync(join(vd, '1.json'), 'utf8')), c2 = existsSync(join(vd, '2.json')) && JSON.parse(readFileSync(join(vd, '2.json'), 'utf8'));
      check('the save is version 2 with its own saved copy; the copy of version 1 (who published and approved it) is kept unchanged',
        file.rev === 2 && c2 && c2.rev === 2 && c2.footprint.shapes.length === 2 && c1 && c1.rev === 1 && (!c1.footprint || c1.footprint.shapes.length === 1) && c1.published && c1.published.by && c1.published.approvedBy && Object.keys(idx.versions['trotec-speedy-400'].copies).join() === '1,2',
        JSON.stringify({ rev:file.rev, c1:!!c1, c2:!!c2, copies:idx.versions['trotec-speedy-400'] })); }
    const after = await page.evaluate(() => ({ n:allZoneDefs().length, temp:allZoneDefs().some(d => /^__libedit/.test(d.id)), tag:!!document.querySelector('#eng-drawer .eng-asset'),
      hint:(document.getElementById('eng-hint') || {}).textContent || '' }));
    await shot(page.locator('#engineRoot'), 'library-edit-saved.png', 'Library → Edit → Save: written to library/assets/laser/trotec-speedy-400.json; the item now shows a footprint tag');
    check('Library → Edit opens the builder on the item without adding it to the project', status === true && /Standard library: Trotec Speedy 400/.test(b0.sub) && b0.btn === 'Save to standard library' && b0.n === nDefs0 + 1,
      JSON.stringify({ status, b0, nDefs0 }));
    check('Save writes the asset file: footprint added; maker, specs, sources and size kept; index rebuilt; nothing left in the project',
      file.footprint && file.footprint.shapes.length === 2 && file.footprint.operatorFootprints.length === 1 && file.make === 'Trotec' && file.specs && file.specs.exhaustCfm === 235 &&
      file.sources.length >= 1 && Math.abs(file.widthFt - 4.7) < 0.05 && Math.abs(file.depthFt - 3.1) < 0.05 && file.id === 'trotec-speedy-400' && file.category === 'laser' && /^\d{4}-\d\d-\d\d$/.test(file.updated) &&
      idx.files.includes('laser/trotec-speedy-400.json') && after.n === nDefs0 && !after.temp && after.tag && /trotec-speedy-400\.json/.test(after.hint),
      JSON.stringify({ footprint:file.footprint && file.footprint.shapes.length, w:file.widthFt, d:file.depthFt, make:file.make, updated:file.updated, after }));
    // placing the edited item uses its drawn footprint
    await page.fill('#eng-libQ', 'speedy 400 laser');
    await page.locator('#eng-drawer .eng-asset').first().click();
    const pt = await page.evaluate(() => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect(); return { x:r.left + v.panX + 15 * v.PPF * v.zoom, y:r.top + v.panY + 12 * v.PPF * v.zoom }; });
    await page.mouse.click(pt.x, pt.y);
    const placed = await page.evaluate(() => { const d = allZoneDefs().find(x => x.id === 'trotec-speedy-400'); return d && { shapes:(d.shapes || []).length, op:(d.operatorFootprints || []).length, make:d.library && d.library.make }; });
    check('placing the edited item brings its footprint and work zones', placed && placed.shapes === 2 && placed.op === 1 && placed.make === 'Trotec', JSON.stringify(placed));
    // a placed item, resized on the plan → Save to standard library from its panel
    await page.evaluate(() => Engine.focus('element', 'trotec-speedy-400'));
    await page.fill('#eng-eW', '5'); await page.press('#eng-eW', 'Tab');
    await page.click('#eng-props .eng-tabs [data-tab="rec"]');   // tag, list room and library are on the Record tab
    await page.click('#eng-eStd');
    await page.waitForTimeout(800);
    const file2 = JSON.parse(readFileSync(join(LIB_COPY, 'laser', 'trotec-speedy-400.json'), 'utf8'));
    check('"Save to standard library" from a placed element writes its current size', Math.abs(file2.widthFt - 5) < 0.01 && file2.footprint.shapes.length === 2 && file2.make === 'Trotec', JSON.stringify({ w:file2.widthFt, d:file2.depthFt }));
    const real = JSON.parse(readFileSync(join(ROOT, '..', 'standard-library', 'assets', 'laser', 'trotec-speedy-400.json'), 'utf8'));
    check('the real library file was not touched by the test', (!real.footprint || (real.footprint.placeholder && real.footprint.shapes.length === 1)) && real.widthFt === 4.7, JSON.stringify({ w:real.widthFt, fp:!!real.footprint }));
    await context.close();
  }

  /* ======================= M. Score built on the code checks; doors; importing replaces ======================= */
  {
    section('M. Score built on the code checks', 'testcase/engine-two-rooms. The score\'s safety bars come from the Code checks rows; PASS/CHECK/FAIL follows them; failed checks are Issues with a fix; a failing layout is capped at 59. Bars are measured in feet, so the empty space around a plan doesn\'t change them. Simulation cards show the same rows as the report. A door\'s "Leads to" says whether it is an exit. Importing a project replaces the previous one.');
    const { context, page } = await freshPage('score');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const s0 = await page.evaluate(() => ({ score:state.score, gate:state.gate, m:state.metrics, shown:document.getElementById('overallScore').textContent,
      secs:[...document.querySelectorAll('#metricsBody .metric-sec')].map(e => e.textContent), bars:[...document.querySelectorAll('#metricsBody .metric .lbl > span')].map(e => e.textContent),
      issue:state.flags.filter(f => f.source === 'checks').map(f => f.severity + ':' + f.key), summary:document.getElementById('statusSummary').textContent,
      noiseRow:CodeChecks.last().groups.find(g => g.id === 'noise').rows.find(r => r.id === 'stations').value }));
    await shot(page.locator('#scoreCard'), 'score-on-checks.png', 'Score card: bars from the code checks, then layout preferences in feet; FAIL with the score capped at 59');
    check('score bars come from the code checks; a failed check fails the gate and caps the score', s0.gate === 'fail' && s0.score <= 59 && s0.shown === String(s0.score) && s0.m.noise < 3 && s0.m.egress === 5 &&
      s0.secs.length === 3 && s0.bars.join() === 'Getting out,Accessibility,Fire & first aid,Noise exposure,Fumes & ventilation,Room to work & traffic,Layout safety,Work zones' && s0.m.workzones == null &&
      s0.issue.includes('crit:cc-noise-stations') && /capped at 59/.test(s0.summary), JSON.stringify(s0));
    // "Show the math": every step, and it adds up to the score shown
    await page.click('#scoreMath > summary');
    await page.click('#scoreMathBody .sm-bar[data-bar="noise"]');
    const math = await page.evaluate(() => { const S = state.scoreMath, t = document.getElementById('scoreMathBody').innerText;
      const sumPW = S.bars.filter(b => b.v != null).reduce((a, b) => a + b.pts * b.w, 0);
      return { avgOk:Math.abs(sumPW / S.wsum - S.avg) < 1e-9, rows:document.querySelectorAll('#scoreMathBody .sm-bar').length, sumOk:Math.abs(S.sum / S.wsum - S.avg) < 1e-9 && Math.round(S.avg) === S.rounded, final:S.final, shown:+document.getElementById('overallScore').textContent,
               capped:S.capped, rounded:S.rounded, hasCap:/capped at 59/.test(t), hasRow:/Workstations over the daily noise limit/.test(t), hasEq:/½ × average/.test(t), hasFinal:new RegExp('Score = ' + S.final).test(t) }; });
    await shot(page.locator('#scoreCard'), 'score-math.png', 'Score card → Show the math: bar values → points, weights, weighted average, issue points, cap, final score; Noise exposure opened to its code-check rows');
    check('"Show the math" shows every step and adds up to the score shown', math.avgOk && math.sumOk && math.rows === 8 && math.final === math.shown && math.hasRow && math.hasEq && math.hasFinal && (!math.capped || math.hasCap),
      JSON.stringify(math));
    // the same layout on a stage twice as large scores the same (feet, not % of the stage)
    const sc = await page.evaluate(() => { const before = { ...state.metrics, score:state.score }, s = state.scale, W = s.stageWidthPx, H = s.stageHeightPx;
      s.stageWidthPx = W * 2; s.stageHeightPx = H * 2; for(const id in state.zones){ const z = state.zones[id]; z.x /= 2; z.y /= 2; z.w /= 2; z.h /= 2; } evaluate();
      const after = { ...state.metrics, score:state.score };
      s.stageWidthPx = W; s.stageHeightPx = H; for(const id in state.zones){ const z = state.zones[id]; z.x *= 2; z.y *= 2; z.w *= 2; z.h *= 2; } evaluate();
      return { before, after }; });
    const same = Object.keys(sc.before).every(k => sc.before[k] == null ? sc.after[k] == null : Math.abs(sc.before[k] - sc.after[k]) < 0.11);
    check('the same layout on a bigger stage gets the same bars and score', same, JSON.stringify(sc));
    // clicking a bar opens its heatmap; the card shows the same rows as the report
    await page.click('#metricsBody .metric.clickable:has-text("Noise exposure") .lbl span');
    await page.waitForTimeout(300);
    const card = await page.evaluate(() => document.getElementById('simResults').innerText);
    await page.evaluate(() => runSingleSim('ada')); await page.waitForTimeout(200);
    const ada = await page.evaluate(() => document.getElementById('simResults').innerText);
    await shot(page.locator('#simResultsCard'), 'ada-card-checks.png', 'Accessibility heatmap card: the same rows as the Code checks report');
    check('simulation cards show the code-check rows (noise, accessibility)', /Noise exposure/.test(card) && card.includes(s0.noiseRow) && /Workstations over the daily noise limit/.test(card) &&
      /Tools reachable on a 36-in route/.test(ada) && !/walkable area fails/.test(ada), JSON.stringify({ card:card.slice(0, 200), ada:ada.slice(0, 200) }));
    // doors: "Leads to" another room / outside
    await page.evaluate(() => { openLayoutEngine(); Engine.focus('opening', 'dS'); });
    const d0 = await page.evaluate(() => ({ on:(document.querySelector('#eng-oLeads .on') || {}).textContent, desc:(document.querySelector('#eng-oLeads + .eng-kind-desc') || {}).textContent }));
    await shot(page.locator('#eng-props'), 'door-leads-to.png', 'Door panel: Leads to another room (interior door) or outside / exit route');
    await page.click('#eng-oLeads [data-exit="1"]');
    const d1 = await page.evaluate(() => ({ exit:Engine._M.openings.find(o => o.id === 'dS').exit, n:(PlanSync.sync({ render:false }), CodeChecks.compute().groups[0].rows.find(r => r.id === 'nexits').value) }));
    await page.click('#eng-oLeads [data-exit="0"]');
    const d2 = await page.evaluate(() => Engine._M.openings.find(o => o.id === 'dS').exit);
    await page.evaluate(() => closeLayoutEngine());
    check('door "Leads to": interior by default, Outside makes it an egress exit', d0.on === 'Another room' && /interior door/.test(d0.desc) && d1.exit === true && d1.n === '3' && !d2, JSON.stringify({ d0, d1, d2 }));
    // importing a project replaces the previous one
    await importProjectFile(page, join(TC, 'hub', 'default-project.json'));
    const hub = await page.evaluate(() => ({ ids:allZoneDefs().filter(d => d.elementClass !== 'structural').map(d => d.id), walls:(state.engineModel.walls || []).length }));
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const two = await page.evaluate(() => ({ n:allZoneDefs().filter(d => d.elementClass !== 'structural').length, walls:state.engineModel.walls.length, hubLeft:allZoneDefs().some(d => d.id === 'laser') }));
    check('importing a project replaces the previous one (no leftover tools or walls)', !hub.ids.includes('s_saw') && hub.walls === 0 && two.n === 8 && two.walls === 8 && !two.hubLeft,
      JSON.stringify({ hub:{ n:hub.ids.length, walls:hub.walls }, two }));
    await context.close();
  }

  /* ======================= N. Tables and shelves hold benchtop items ======================= */
  {
    section('N. Tables and shelves', 'A workbench (a surface) with a 3D printer (benchtop) on it: not an overlap, the printer takes no extra floor, it moves with the bench, and it still counts as a noise source and a workstation. A floor machine pushed onto the bench is still an overlap.');
    const { context, page } = await freshPage('surfaces');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.evaluate(() => Engine.showLibrary()); await page.waitForTimeout(300);
    const cover0 = await page.evaluate(() => state.metricInfo.congestion);
    const ids = await page.evaluate(() => ({ bench:Engine.placeAsset('workbench', { x:15, y:12 }), printer:Engine.placeAsset('bambu-lab-x1-carbon', { x:15, y:12 }) }));
    await page.evaluate(() => { PlanSync.sync({ render:false }); evaluate(); });
    const p1 = await page.evaluate(({ bench, printer }) => { const d = id => allZoneDefs().find(x => x.id === id);
      return { surface:isSurfaceDef(d(bench)), furniture:d(bench).elementClass === 'furniture', benchtop:!!d(printer).benchtop, overlap:state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes(printer)),
               on:(simSurfaceUnder(d(printer)) || {}).id, cover:state.metricInfo.congestion,
               source:CodeChecks.forScore().sources.some(x => x.id === printer), station:CodeChecks.forScore().stations.some(x => x.id === printer) }; }, ids);
    check('a printer on a workbench: not an overlap, still a noise source and a workstation', p1.surface && p1.furniture && p1.benchtop && !p1.overlap && p1.on === ids.bench && p1.source && p1.station,
      JSON.stringify({ ids, p1 }));
    // the bench's floor share counts once (the printer adds none)
    const benchOnly = await page.evaluate(({ printer }) => { const z = state.zones[printer]; const inc = z.included; z.included = false; evaluate(); const c = state.metricInfo.congestion; z.included = inc; evaluate(); return c; }, ids);
    check('an item on a table takes no extra floor', benchOnly === p1.cover && p1.cover !== cover0, JSON.stringify({ cover0, benchOnly, withPrinter:p1.cover }));
    // the panel says where it sits; dragging the bench carries the printer
    await page.evaluate(id => Engine.focus('element', id), ids.printer);
    await page.click('#eng-props .eng-tabs [data-tab="type"]');   // the type's settings are on the Every copy tab
    const desc = await page.evaluate(() => (document.querySelector('#eng-eBench') || {}).checked + ' | ' + ((document.querySelector('#eng-eBench') || { closest:() => null }).closest('.pf') || {}).textContent);
    await shot(page.locator('#eng-props'), 'benchtop-panel.png', 'A benchtop item\'s panel: Placement — sits on a table or shelf, on the Workbench');
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    const a = await toScreen(17.5, 12), b = await toScreen(20.5, 16);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up();
    const mv = await page.evaluate(({ bench, printer }) => { const M = Engine._M, B = M.elements.find(e => e.id === bench), P = M.elements.find(e => e.id === printer); return { B:[B.x, B.y], P:[P.x, P.y] }; }, ids);
    await shot(page.locator('#engineRoot'), 'bench-with-printer.png', 'A workbench carrying a 3D printer: drawn on top, moved together');
    check('the panel shows it sits on the workbench; dragging the bench carries the printer', /true/.test(desc) && /Workbench/.test(desc) && Math.abs((mv.P[0] - mv.B[0])) < 0.01 && Math.abs(mv.P[1] - mv.B[1]) < 0.01 && mv.B[0] !== 15,
      JSON.stringify({ desc:desc.slice(0, 140), mv }));
    // a floor machine on the bench is still an overlap
    const saw = await page.evaluate(({ bench }) => { const M = Engine._M, B = M.elements.find(e => e.id === bench), s = M.elements.find(e => e.defId === 's_band');
      s.x = B.x + 2; s.y = B.y; PlanSync.writeElement(s); PlanSync.sync({ render:false }); evaluate(); return state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes('s_band') && f.key.includes(bench)); }, ids);
    check('a floor machine pushed onto the bench is still an overlap', saw, String(saw));
    await context.close();
  }

  /* ======================= O. Furniture: tables, shelves, chairs ======================= */
  {
    section('O. Furniture', 'Tables, shelves, carts, cabinets and chairs are their own element type: they block walking routes, tables / shelves / carts hold benchtop machines, a chair can tuck under a table, and what is stored on a shelf counts for fire — including the OSHA 1910.252 rule keeping combustibles 35 ft from hot work.');
    const { context, page } = await freshPage('furniture');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.evaluate(() => Engine.showLibrary()); await page.waitForTimeout(300);
    await page.fill('#eng-libQ', 'chair');
    const lib = await page.evaluate(() => ({ heads:[...document.querySelectorAll('#eng-drawer .eng-pal-h')].map(h => h.textContent), rows:[...document.querySelectorAll('#eng-drawer .eng-asset b')].map(b => b.textContent) }));
    const ids = await page.evaluate(() => ({ table:Engine.placeAsset('folding-table-6ft', { x:14, y:6 }), chair:Engine.placeAsset('task-chair', { x:14, y:7.6 }),
      rack:Engine.placeAsset('lumber-rack', { x:6, y:3 }), mig:Engine.placeAsset('miller-millermatic-211', { x:20, y:20 }) }));
    await page.evaluate(() => { PlanSync.sync({ render:false }); evaluate(); });
    const f1 = await page.evaluate(({ table, chair, rack, mig }) => { const d = id => allZoneDefs().find(x => x.id === id), R = CodeChecks.forScore();
      const row = R.groups.find(g => g.id === 'fire').rows.find(r => r.id === 'hotwork');
      // is the chair an obstacle on the walking grid?
      const G = CodeChecks._grid(), it = G.items.find(i => i.def.id === chair), c = Math.floor(it.cx / G.res), r = Math.floor(it.cy / G.res);
      return { cls:[d(table).elementClass, d(table).subtype, d(chair).subtype, d(rack).subtype], chairUnderTable:state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes(chair) && f.key.includes(table)),
               chairBlocks:G.block[r * G.cols + c] === 1, notTool:!_scTools().some(t => t.id === table || t.id === chair),
               hot:row && { status:row.status, value:row.value, items:row.items }, fireSrc:typeof _fireSources === 'function' && _fireSources(stageDimsUnits().w, stageDimsUnits().h).hazards.some(h => h.id === rack) }; }, ids);
    check('furniture is its own type in the Library (Tables, shelving & seating)', lib.heads.includes('Tables, shelving & seating') && lib.rows.some(t => /Task chair/.test(t)), JSON.stringify(lib));
    // tucked under its table while the table isn't in use, the chair takes no floor (scenario AC: in use it takes its seat)
    check('a chair tucks under a table without an overlap (no floor while idle), and isn\'t a tool', f1.cls.join() === 'furniture,table,chair,shelf' && !f1.chairUnderTable && !f1.chairBlocks && f1.notTool, JSON.stringify(f1));
    check('combustible storage near hot work is flagged (OSHA 1910.252, 35 ft); it adds to the fire heatmap', f1.hot && f1.hot.status === 'warn' && /Lumber/.test(f1.hot.items.join()) && f1.fireSrc, JSON.stringify(f1.hot));
    // the shelf's panel: type + what's stored; emptying it clears the warning
    await page.evaluate(id => Engine.focus('element', id), ids.rack);
    await page.click('#eng-props .eng-tabs [data-tab="type"]');   // the type's settings are on the Every copy tab
    const pan = await page.evaluate(() => ({ type:(document.querySelector('#eng-fType .on') || {}).textContent, store:(document.querySelector('#eng-fStore .on') || {}).textContent, settings:!!document.getElementById('eng-eSettings') }));
    await shot(page.locator('#eng-props'), 'furniture-panel.png', 'A lumber rack\'s panel: furniture type and what is stored on it');
    await page.click('#eng-fStore [data-k="1"]');
    await page.evaluate(() => { PlanSync.sync({ render:false }); evaluate(); });
    const after = await page.evaluate(() => CodeChecks.forScore().groups.find(g => g.id === 'fire').rows.find(r => r.id === 'hotwork').status);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView(); });
    await shot(page.locator('#engineRoot'), 'furniture-plan.png', 'Furniture on the plan: a folding table with a chair tucked in, a lumber rack (shelf boards), a MIG welder');
    check('furniture panel: type and stored contents; "parts & tools" clears the hot-work warning', pan.type === 'Shelf' && pan.store === 'Combustible stock' && !pan.settings && after === 'pass', JSON.stringify({ pan, after }));
    // fire classes (NFPA 10, safety_rules.js): the welder can start A and C fires; a CO2 unit alone has no Class A rating, an ABC fixes it
    const extRow = () => page.evaluate(() => { const r = CodeChecks.forScore().groups.find(g => g.id === 'fire').rows.find(r => r.id === 'extCls'); return r && { status:r.status, items:r.items }; });
    const fc0 = await page.evaluate(({ mig }) => {
      for(const d of allZoneDefs().filter(d => SafetyRules.isExtinguisher(d) && state.zones[d.id] && state.zones[d.id].included !== false)) PlanSync.removeElement(d.id);   // start with none
      Engine.reload && Engine.reload(); Engine.placeAsset('extinguisher-co2', { x:24, y:20 }); PlanSync.sync({ render:false }); evaluate();
      const d = allZoneDefs().find(x => x.id === mig); return { cls:SafetyRules.fireClassesOf(d).join(), hot:SafetyRules.isHotWork(d), arc:SafetyRules.isArcFlash(d), rules:EngineRules.evaluate().find(x => x.id === 'fire').status }; }, ids);
    const fr0 = await extRow();
    await page.evaluate(() => { Engine.placeAsset('extinguisher-abc', { x:24, y:22 }); PlanSync.sync({ render:false }); evaluate(); });
    const fr1 = await extRow(), rules1 = await page.evaluate(() => EngineRules.evaluate().find(x => x.id === 'fire').status);
    check('fire classes: a CO2 extinguisher leaves the welder\'s Class A fire uncovered; an ABC unit covers it (Code checks and Rules agree)',
      fc0.cls === 'A,C' && fc0.hot && fc0.arc && fr0 && fr0.status === 'fail' && /Class A/.test(fr0.items.join()) && !/Class C/.test(fr0.items.join()) && fc0.rules === 'fail' && fr1.status === 'pass' && rules1 === 'pass',
      JSON.stringify({ fc0, fr0, fr1, rules1 }));
    // the welder's panel: fire class toggles and hazard flags; adding Class D needs a Class D extinguisher
    await page.evaluate(id => Engine.focus('element', id), ids.mig);
    await page.click('#eng-props .eng-tabs [data-tab="type"]');   // the type's settings are on the Every copy tab
    const mp = await page.evaluate(() => ({ on:[...document.querySelectorAll('#eng-tFire .on')].map(b => b.textContent).join(), hot:document.getElementById('eng-tHot').checked, arc:document.getElementById('eng-tArc').checked,
      walk:!!document.getElementById('eng-eWalk'), chip:(document.querySelector('#eng-props .eng-chip.fire') || {}).textContent }));
    await page.click('#eng-tFire [data-k="D"]');
    const fr2 = await extRow(), cls2 = await page.evaluate(id => allZoneDefs().find(x => x.id === id).fireClasses.join(), ids.mig);
    await page.click('#eng-tFire [data-k="D"]');
    await page.click('label.eng-pill:has(#eng-tHot)');
    const hot2 = await page.evaluate(id => ({ flag:allZoneDefs().find(x => x.id === id).hotWork, row:(CodeChecks.forScore().groups.find(g => g.id === 'fire').rows.find(r => r.id === 'hotwork') || {}).status }), ids.mig);
    await page.click('label.eng-pill:has(#eng-tHot)');
    check('machine panel: fire classes A C on, hot work and arc flash ticked, no Walkable; Class D added → uncovered; unticking hot work drops the hot-work check',
      mp.on === 'A,C' && mp.hot && mp.arc && !mp.walk && /A C/.test(mp.chip) && cls2 === 'A,C,D' && fr2.status === 'fail' && /Class D/.test(fr2.items.join()) && hot2.flag === false && hot2.row === undefined,
      JSON.stringify({ mp, cls2, fr2, hot2 }));
    // flammable liquids (resin wash IPA = Class B) want a flammables cabinet, a safety item; a fume extractor captures only while running
    const fl0 = await page.evaluate(() => { const wash = Engine.placeAsset('formlabs-form-wash', { x:10, y:14 }); PlanSync.sync({ render:false }); evaluate();
      const r = CodeChecks.forScore().groups.find(g => g.id === 'fire').rows.find(r => r.id === 'flamcab'); return { wash, status:r && r.status }; });
    const fl1 = await page.evaluate(() => { const cab = Engine.placeAsset('flammables-cabinet', { x:4, y:14 }), arm = Engine.placeAsset('fume-extractor-arm', { x:12.5, y:14 }); PlanSync.sync({ render:false }); evaluate();
      const r = CodeChecks.forScore().groups.find(g => g.id === 'fire').rows.find(r => r.id === 'flamcab'), d = allZoneDefs().find(x => x.id === cab);
      return { cab, arm, status:r && r.status, fam:SafetyRules.family(d) }; });
    const capItem = () => page.evaluate(() => (CodeChecks.forScore().groups.find(g => g.id === 'fumes').rows.find(r => r.id === 'capture').items || []).find(t => /Wash/.test(t)) || '');
    const cap0 = await capItem();
    await page.evaluate(id => Engine.focus('element', id), fl1.arm);
    const kindTxt = await page.evaluate(() => (document.querySelector('#eng-props .eng-hd .sub') || {}).textContent);
    await page.click('#eng-vRun');
    const cap1 = await capItem(), off = await page.evaluate(id => !!state.zones[id].ventOff, fl1.arm);
    await page.click('#eng-vRun');
    check('flammable liquids want a flammables cabinet (now a safety item); a fume extractor has a Running switch and captures nothing when off',
      fl0.status === 'warn' && fl1.status === 'pass' && fl1.fam === 'safety' && /Safety item/.test(kindTxt) && /Extractor/.test(cap0) && off && !/Extractor/.test(cap1),
      JSON.stringify({ fl0, fl1, kindTxt, cap0, cap1, off }));
    await context.close();
  }

  /* ======================= P. Projects ======================= */
  {
    section('P. Projects', 'Several makerspaces in one browser. A fresh browser opens on the Projects home; a blank project opens on its Equipment page; opening another project puts the open one away and swaps the other in (each keeps its own plan and list); rename, duplicate and delete.');
    const { context, page } = await freshPage('projects', { home:true });
    const answer = v => page.once('dialog', d => d.accept(v));
    const routed = r => page.waitForFunction(r => !!window.Projects && document.body.dataset.route === r, r, { timeout:15000 });
    await routed('projects');
    const h0 = await page.evaluate(() => ({ cards:document.querySelectorAll('.ph-card').length, starts:document.querySelectorAll('.ph-start').length, topbar:getComputedStyle(document.querySelector('.topbar')).display }));
    check('a fresh browser opens on the Projects home: no projects yet, three ways to start', h0.cards === 0 && h0.starts === 3 && h0.topbar === 'none', JSON.stringify(h0));
    answer('Wood annex');
    await Promise.all([page.waitForEvent('load'), page.click('[data-start="blank"]')]);
    await routed('equipment');
    const p1 = await page.evaluate(() => ({ name:Projects.active().name, presets:Object.keys(PRESETS), header:document.getElementById('piProject').textContent, n:Projects.list().length,
      nav:[...document.querySelectorAll('#projNav a')].map(a => a.textContent + (a.classList.contains('on') ? '*' : '')).join('|') }));
    const tb = await page.evaluate(() => { const vis = id => { const e = document.getElementById(id); return !!(e && e.offsetParent); };
      return { edit:vis('engineOpenBtn'), more:vis('moreBtn'), imp:!!document.querySelector('#moreMenu #importProjectBtn'), exp:!!document.querySelector('#moreMenu #exportBtn'),
               theme:!!document.querySelector('#moreMenu #themeToggle'), foot:document.getElementById('appFoot').innerText.replace(/\s+/g, ' ') }; });
    check('project pages: no Edit plan button; Import, Export and the theme in the ··· menu; author and version in the footer', !tb.edit && tb.more && tb.imp && tb.exp && tb.theme && /© \d{4} Rahul Gupta/.test(tb.foot) && /SPACE v3 · build \d+/.test(tb.foot), JSON.stringify(tb));
    check('Blank project: named, one layout, opens on its Equipment page under the project tabs', p1.name === 'Wood annex' && p1.presets.join() === 'current' && p1.header === 'Wood annex' && p1.n === 1 && p1.nav === 'Equipment*|Layout & analysis', JSON.stringify(p1));
    await page.evaluate(() => { Boe.addRoom('Wood shop'); evaluate(); saveAppStateNow(); location.hash = '#/projects'; });
    await routed('projects');
    answer('Metal shop');
    await Promise.all([page.waitForEvent('load'), page.click('#phNew')]);
    await routed('equipment');
    const p2 = await page.evaluate(() => { const idx = JSON.parse(localStorage.getItem('space.projects.v1')), first = idx.list.find(x => x.name === 'Wood annex');
      return { name:Projects.active().name, rooms:Boe.rooms().length, n:Projects.list().length, stashed:!!localStorage.getItem('space.project.' + first.id) }; });
    check('a second project starts empty; the first is put away, not lost', p2.name === 'Metal shop' && p2.rooms === 0 && p2.n === 2 && p2.stashed, JSON.stringify(p2));
    await page.evaluate(() => { location.hash = '#/projects'; }); await routed('projects');
    await shot(page.locator('#pvRoot'), 'projects-home.png', 'Projects home: start a project, or open one (each card: plan thumbnail, rooms, items, score, items not on the plan)');
    const firstId = await page.evaluate(() => Projects.list().find(x => x.name === 'Wood annex').id);
    await Promise.all([page.waitForEvent('load'), page.click(`[data-open="${firstId}"]`)]);
    await routed('equipment');
    const p3 = await page.evaluate(() => ({ name:Projects.active().name, rooms:Boe.rooms().map(r => r.name).join() }));
    check('opening the first project again brings back its own list', p3.name === 'Wood annex' && p3.rooms === 'Wood shop', JSON.stringify(p3));
    await page.evaluate(() => { location.hash = '#/projects'; }); await routed('projects');
    await page.click(`[data-dup="${firstId}"]`); await page.waitForFunction(() => document.querySelectorAll('.ph-card').length === 3);
    const otherId = await page.evaluate(() => Projects.list().find(x => x.name === 'Metal shop').id);
    answer('Metal & welding'); await page.click(`[data-ren="${otherId}"]`);
    await page.waitForFunction(() => Projects.list().some(x => x.name === 'Metal & welding'));
    const dupId = await page.evaluate(() => Projects.list().find(x => /copy/.test(x.name)).id);
    page.once('dialog', d => d.accept()); await page.click(`[data-del="${dupId}"]`);
    await page.waitForFunction(() => document.querySelectorAll('.ph-card').length === 2);
    const p4 = await page.evaluate(() => ({ names:Projects.list().map(p => p.name).sort().join('|'), renamedInside:JSON.parse(localStorage.getItem('space.project.' + Projects.list().find(x => x.name === 'Metal & welding').id)).state.projectInfo.project }));
    check('rename (also inside the stored project), duplicate and delete', p4.names === 'Metal & welding|Wood annex' && p4.renamedInside === 'Metal & welding', JSON.stringify(p4));
    await context.close();
  }

  /* ======================= Q. Equipment list, rooms, Edit plan, asset list ======================= */
  {
    section('Q. Equipment list', 'The bill of equipment for each room: an existing plan gets one list room per drawn room; items are added from the library (button, drag, typing, CSV), nested on tables, moved between rooms; Edit plan places them (Equipment tab, a drop into the wrong room asks, Delete keeps them on the list, a new room is linked and filled automatically); the Rooms page links rooms; the asset list exports; layout alternatives keep their own lists.');
    const { context, page } = await freshPage('equipment');
    const answer = v => page.once('dialog', d => d.accept(v));
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => { location.hash = '#/equipment'; });
    await page.waitForFunction(() => document.body.dataset.route === 'equipment' && document.querySelector('.bq-room'));
    await page.waitForFunction(() => document.querySelector('.bq-asset'), null, { timeout:15000 });
    const q1 = await page.evaluate(() => ({ rooms:Boe.rooms().map(r => r.name + ':' + !!r.planRoom).join(), tags:Boe.items().map(d => d.tag), n:Boe.items().length, placed:Boe.items().filter(Boe.placed).length }));
    check('an existing plan: one list room per drawn room (linked), every item tagged', q1.rooms === 'Wood Shop:true,CNC Bay:true' && q1.n === 8 && q1.placed === 8 && new Set(q1.tags).size === 8 && q1.tags.every(t => /^(WS|CB)-\d\d$/.test(t)), JSON.stringify(q1));
    // add a room and items from the library ( ＋ button adds to the room clicked last )
    answer('Textiles'); await page.click('#bqAddRoom');
    const ids = await page.evaluate(() => ({ ws:Boe.rooms()[0].id, cb:Boe.rooms()[1].id, tex:Boe.rooms().find(r => r.name === 'Textiles').id }));
    const addAsset = async (roomId, q) => {
      await page.locator(`.bq-room[data-room="${roomId}"] .bq-sum`).click();
      await page.fill('#bqLibQ', q); await page.waitForTimeout(80);
      await page.locator('[data-addasset]').first().click();
    };
    await addAsset(ids.tex, 'PR1055X');
    await addAsset(ids.ws, 'Workbench (6 ft)');
    await page.fill('#bqLibQ', '');
    const bench = await page.evaluate(id => Boe.items().find(d => d.boeRoom === id && /Workbench/.test(d.label)).id, ids.ws);
    // drag a printer from the library onto the workbench row
    await page.fill('#bqLibQ', 'Bambu Lab X1E'); await page.waitForTimeout(80);
    await page.locator('.bq-asset').first().dragTo(page.locator(`.bq-row[data-surface="${bench}"]`));
    // typing adds from the library; a name the library doesn't know becomes a custom item
    await page.fill(`#bqAdd_${ids.tex}`, 'Sewing Machine Station'); await page.press(`#bqAdd_${ids.tex}`, 'Enter');
    // drag the Bandsaw row from the Wood Shop to the CNC Bay (it stood in the Wood Shop: comes off the plan)
    await page.locator('.bq-row[data-ids="s_band"]').dragTo(page.locator(`.bq-room[data-room="${ids.cb}"] .bq-rhead`));
    const q2 = await page.evaluate(({ bench, tex, ws, cb }) => { const d = id => Boe.defById(id);
      const pr = Boe.items().find(x => /X1E/.test(x.label));
      return { tex:Boe.items().filter(x => x.boeRoom === tex).map(x => x.label).join('|'), bench:d(bench).boeRoom === ws && !Boe.placed(d(bench)),
               printer:pr && pr.boeOn === bench && pr.boeRoom === ws && !!pr.benchtop, band:d('s_band').boeRoom === cb && !Boe.placed(d('s_band')),
               nested:!!document.querySelector(`.bq-row[data-surface="${bench}"] + .bq-row.lvl1`) }; }, { bench, ...ids });
    check('add from the library (＋, drag onto a table, typing); drag an item to another room', /PR1055X/.test(q2.tex) && /Sewing Machine Station/.test(q2.tex) && q2.bench && q2.printer && q2.band && q2.nested, JSON.stringify(q2));
    // CSV
    const csv = join(OUT, 'boe-import.csv');
    writeFileSync(csv, 'Room,Item,Qty,Make,Model\nTextiles,Sewing machine,3,Brother,CS7000X\nLaser lab,Speedy 400,1,Trotec,Speedy 400\nTextiles,Mystery loom,1,,\n');
    await page.setInputFiles('#bqCsvFile', csv);
    await page.waitForSelector('.il-row[data-r]'); await page.click('#ilAdd');       // a CSV opens in the import list, matched
    await page.waitForFunction(() => Boe.rooms().some(r => r.name === 'Laser lab'));
    const q3 = await page.evaluate(() => ({ cs:Boe.items().filter(d => /CS7000X/.test(d.label)).length, trotec:Boe.items().some(d => /Speedy 400/.test(d.label) && (Boe.room(d.boeRoom) || {}).name === 'Laser lab'),
      loom:(Boe.items().find(d => d.label === 'Mystery loom') || {}).library, toast:(document.getElementById('pvToast') || {}).textContent }));
    check('CSV import: matched to the library by make and model; new room; unknown item kept', q3.cs === 3 && q3.trotec && q3.loom && q3.loom.notInLibrary && /Added 5 items and 1 room/.test(q3.toast), JSON.stringify(q3));
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page.locator('#pvRoot'), 'equipment-list.png', 'Equipment: list rooms (linked to plan rooms), items nested on tables, status on the plan, the library beside it');
    // place the Wood Shop's new items automatically: the bench goes down and carries its printer
    await page.click(`[data-auto="${ids.ws}"]`);
    const q4 = await page.evaluate(bench => { const b = Boe.defById(bench), pr = Boe.items().find(x => /X1E/.test(x.label));
      return { bench:Boe.placed(b) && Boe.status(b).state === 'placed', printer:Boe.placed(pr) && Boe.surfaceOf(pr) === b, overlap:state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes(b.id)) }; }, bench);
    check('Place automatically: the workbench lands in its room and carries its printer; no overlap', q4.bench && q4.printer && !q4.overlap, JSON.stringify(q4));
    // Edit plan: Equipment tab
    await page.evaluate(() => { openLayoutEngine(); });
    await page.waitForTimeout(400);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine._M.palTab = 'project'; Engine._M.eqMode = 'off'; Engine.render(); });
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const tab = await page.evaluate(() => [...document.querySelectorAll('#eng-drawer .eng-eq-row')].map(b => b.textContent.replace(/\s+/g, ' ').trim()));
    await shot(page.locator('#eng-props'), 'engine-equipment-tab.png', 'Edit plan · Equipment tab: what is on the list but not on the plan, by room');
    // place the Bandsaw (now on the CNC Bay's list) from the tray into the CNC Bay
    await page.locator('#eng-drawer .eng-eq-row', { hasText:'Bandsaw' }).click();
    let pt = await toScreen(41, 6); await page.mouse.click(pt.x, pt.y);
    const q5 = await page.evaluate(() => ({ placed:Boe.placed(Boe.defById('s_band')), room:Boe.status(Boe.defById('s_band')).state, ask:!document.getElementById('eng-ask').hidden }));
    check('Edit plan · Equipment tab lists what to place by room; a click places it in its room', tab.some(t => /Bandsaw/.test(t)) && tab.some(t => /PR1055X/.test(t)) && q5.placed && q5.room === 'placed' && !q5.ask, JSON.stringify({ tab:tab.slice(0, 6), q5 }));
    // drag the Table Saw (Wood Shop) into the CNC Bay → asks which list
    const saw = await page.evaluate(() => { const e = Engine._M.elements.find(x => x.id === 's_saw'); return { x:e.x, y:e.y }; });
    const a = await toScreen(saw.x, saw.y), b = await toScreen(44, 18);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:8 }); await page.mouse.up();
    await page.waitForSelector('#eng-ask:not([hidden])');
    await shot(page.locator('#engineRoot'), 'engine-drop-other-room.png', 'Dropped in a room linked to another list room: Edit plan asks which list it belongs on');
    await page.click('#eng-askMove');
    const q6 = await page.evaluate(ids => ({ room:Boe.defById('s_saw').boeRoom === ids.cb, tag:Boe.defById('s_saw').tag, hidden:document.getElementById('eng-ask').hidden }), ids);
    check('dropping an item in another list room asks; "Move it" changes its list room, keeps its tag', q6.room && q6.tag === 'WS-01' && q6.hidden, JSON.stringify(q6));
    // Delete takes it off the plan, keeps it on the list
    await page.evaluate(() => Engine.focus('element', 's_saw')); await page.keyboard.press('Delete');
    const q7 = await page.evaluate(() => ({ listed:!!Boe.defById('s_saw') && Boe.listedIn(Boe.defById('s_saw')), placed:Boe.placed(Boe.defById('s_saw')) }));
    check('Delete in Edit plan takes an item off the plan; it stays on the list (To place)', q7.listed && !q7.placed, JSON.stringify(q7));
    // draw a new room → its panel asks for a list room → link Textiles → place its items automatically
    await page.evaluate(() => { Engine._M.zoom = 0.6; Engine._M.panX = 40; Engine._M.panY = 60; Engine.render(); Engine.setTool('room'); });
    const r0 = await toScreen(58, 2), r1 = await toScreen(78, 22);
    await page.mouse.move(r0.x, r0.y); await page.mouse.down(); await page.mouse.move(r1.x, r1.y, { steps:6 }); await page.mouse.up();
    await page.waitForSelector('#eng-rList');
    const newRoom = await page.evaluate(() => Engine._M.sel && Engine._M.sel.kind === 'room' ? Engine._M.sel.id : null);
    await page.selectOption('#eng-rList', `lr:${ids.tex}`);
    await page.waitForSelector('#eng-rAuto');
    await shot(page.locator('#eng-props'), 'engine-room-list.png', 'A room drawn in Edit plan: pick its equipment list room, then place its items automatically');
    await page.click('#eng-rAuto');
    const q8 = await page.evaluate(([nr, tex]) => { const its = Boe.items().filter(d => d.boeRoom === tex); const pr = Boe.planRoomById(nr);
      return { linked:(Boe.room(tex) || {}).planRoom === nr, name:pr && pr.name, n:its.length, placed:its.filter(Boe.placed).length, inRoom:its.filter(d => Boe.status(d).state === 'placed').length }; }, [newRoom, ids.tex]);
    check('a new room is linked from its panel (it takes the list name) and filled automatically', q8.linked && q8.name === 'Textiles' && q8.n === 6 && q8.placed >= 5 && q8.inRoom === q8.placed, JSON.stringify(q8));
    await shot(page.locator('#engineRoot'), 'engine-room-autoplaced.png', 'Textiles placed automatically: sewing machines, embroidery machine, the unknown loom (typical size)');
    await page.click('#engineCloseBtn');
    const q9 = await page.evaluate(() => ({ route:document.body.dataset.route, notices:state.flags.filter(f => f.source === 'boe').map(f => f.title) }));
    check('Done goes to Layout & analysis; Issues list what is not on the plan', q9.route === 'layout' && q9.notices.some(t => /aren't on the plan|isn't on the plan/.test(t)), JSON.stringify(q9));
    // Linking rooms on the Equipment page: unlink Textiles from its pill, then the banner links it again by name
    await page.evaluate(() => { location.hash = '#/equipment'; }); await page.waitForSelector(`[data-linkmenu="${ids.tex}"]`);
    await page.click(`[data-linkmenu="${ids.tex}"]`);
    await page.locator('#pvMenu button', { hasText:'Not linked' }).click();
    await page.waitForSelector('#bqByName');
    const banner = await page.evaluate(() => document.querySelector('.pv-banner').innerText.replace(/\s+/g, ' '));
    await shot(page.locator('.pv-banner'), 'equipment-link-banner.png', 'A drawn room with no list room: add it, link it, or mark it as not an equipment room');
    await page.click('#bqByName');
    const q10 = await page.evaluate(([nr, tex]) => ({ relinked:(Boe.room(tex) || {}).planRoom === nr, rooms:location.hash, nav:[...document.querySelectorAll('#projNav a')].map(a => a.textContent).join('|') }), [newRoom, ids.tex]);
    check('linking rooms is part of the Equipment page: unlink from the pill; the banner links it again by name', q10.relinked && /Textiles/.test(banner) && /Add it as a list room/.test(banner) && q10.nav === 'Equipment|Layout & analysis', JSON.stringify({ q10, banner }));
    await page.click(`[data-linkmenu="${ids.tex}"]`);
    await shot(page.locator('#pvRoot'), 'equipment-link-menu.png', "A list room's Link button: pick the drawn room it is");
    await page.keyboard.press('Escape');
    // Asset list + CSV
    await page.evaluate(() => { location.hash = '#/assets'; }); await page.waitForSelector('.al-tr');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#alCsv')]);
    const csvOut = readFileSync(await dl.path(), 'utf8');
    const q11 = await page.evaluate(() => ({ rows:document.querySelectorAll('.al-tr:not(.head)').length, groups:[...document.querySelectorAll('.al-group')].map(g => g.firstChild.textContent.trim()) }));
    check('asset list: grouped by room; CSV with tags, specs and plan status', q11.rows > 5 && q11.groups.some(g => g.startsWith('Wood Shop')) && /^Tag,Room,Item,Type ID,Make,Model,Source,Qty/.test(csvOut) && /Speedy 400/.test(csvOut) && /CB-\d\d/.test(csvOut), JSON.stringify({ q11, head:csvOut.split('\n').slice(0, 3) }));
    await shot(page.locator('#pvRoot'), 'asset-list.png', 'Asset list: every item with tag, make, model, size, weight, power, noise, what it sits on, plan status');
    // alternatives keep their own list; what's on the plan survives a switch
    await page.evaluate(() => addConfiguration('Option B', 'copy'));
    const q12 = await page.evaluate(() => { const key = state.preset, laser = Boe.items().find(d => /Speedy 400/.test(d.label));
      Boe.removeFromAlt(laser.id); const df = Boe.diff('current', key);
      Boe.takeOff(Boe.items().find(d => /Bandsaw/.test(d.label)).id);
      loadPreset('current'); const inCur = Boe.listedIn(laser, 'current'), bandCur = Boe.placed(Boe.defById('s_band'));
      loadPreset(key); const bandB = Boe.placed(Boe.defById('s_band')); loadPreset('current');
      return { key, onlyCur:df.onlyA.map(d => d.label), inCur, bandCur, bandB }; });
    check('layout alternatives: their own equipment lists; on/off the plan kept per alternative', q12.onlyCur.some(l => /Speedy 400/.test(l)) && q12.inCur && q12.bandCur && !q12.bandB, JSON.stringify(q12));
    await context.close();
  }

  /* ======================= S. Traffic time-lapse ======================= */
  {
    section('S. Traffic time-lapse', 'Playing back a build night: people in each room at that moment (by equipment-list room), a warning when people work in the 85 dBA zone, and jumps to the busiest and the loudest moments.');
    const { context, page } = await freshPage('timelapse');
    await importProjectFile(page, join(TC, 'traffic-demo', 'traffic-demo.project.json'));
    await page.click('[data-viewmode="traffic"]');
    await page.evaluate(() => { const sel = document.getElementById('trafficDataset'); sel.value = trafficDatasets().find(d => /Build night/.test(d.name)).id; sel.dispatchEvent(new Event('change')); });
    await page.waitForSelector('.tl-jump');
    await page.locator('.tl-jump').first().click();
    const s1 = await page.evaluate(() => ({ rooms:[...document.querySelectorAll('.tl-room')].map(r => r.innerText.replace(/\s+/g, ' ')), jumps:[...document.querySelectorAll('.tl-jump')].map(b => b.innerText.replace(/\s+/g, ' ')), idx:_tl.idx, peak:_tl.stats.peak, people:_tl.framed.frames[_tl.idx].people }));
    check('time-lapse: people per room, busiest / loudest jumps (busiest lands on the peak)', s1.rooms.length >= 2 && s1.jumps.length === 2 && s1.people === s1.peak && /Busiest/.test(s1.jumps[0]) && /Loudest workstation: \d+ dBA/.test(s1.jumps[1]), JSON.stringify(s1));
    await page.locator('.tl-jump').nth(1).click();
    const s2 = await page.evaluate(() => ({ layer:_tl.layer, alert:(document.querySelector('.tl-alert') || {}).textContent || '' }));
    check('loudest moment: noise layer, and a hearing-protection warning when people are in the 85 dBA zone', s2.layer === 'noise' && /85 dBA action level/.test(s2.alert), JSON.stringify(s2));
    await shot(page.locator('#simResults'), 'timelapse-moment.png', 'Time-lapse at the loudest moment: people per room, the exposure warning, jumps');
    await context.close();
  }

  /* ======================= U. Work zones ======================= */
  {
    section('U. Work zones', 'Operator, maintenance and kickback zones are checked against each other. Two metal lathes facing each other with their operators in between share operator space (a risk-4 machine: FAIL) and each operator stands in the other\'s kickback path. Zones count for machines marked Active use, or for every machine in worst-case mode. A shelf behind a lathe blocks its maintenance zone; a table\'s usable zone tolerates chairs and walls but not a machine. Library items carry placeholder zones.');
    const { context, page } = await freshPage('workzones');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const u0 = await page.evaluate(async () => {
      await AssetLibrary.loadStarter();
      const lib = AssetLibrary.libraries()[0], lathe = lib.assets.find(a => a.id === 'metal-lathe');
      const placeholders = lib.assets.filter(a => a.footprint && a.footprint.placeholder).length;
      const a = AssetLibrary.addToProject(lathe), b = AssetLibrary.addToProject(lathe);
      PlanSync.placeDef(a.id, { x:21, y:9 }, { w:6, h:2.5, rot:0 });          // operator side faces +y
      PlanSync.placeDef(b.id, { x:21, y:15.5 }, { w:6, h:2.5, rot:180 });     // faces the first: operators in between
      evaluate();
      const off = { bar:state.metrics.workzones, rows:(state.workZones_.rows || []).map(r => r.id) };
      state.zones[a.id].activeUse = true; state.zones[b.id].activeUse = true; evaluate(); render();
      const R = state.workZones_, row = id => (R.rows.find(r => r.id === id) || {});
      return { placeholders, zoned:!!a.library.zonesPlaceholder, off, shared:row('shared').status, sharedVal:row('shared').value, kb:row('kickback').value, gate:state.gate,
               flags:state.flags.filter(f => f.source === 'workzones').map(f => f.severity + ':' + f.key.split('-')[1]), ids:[a.id, b.id], bar:state.metrics.workzones };
    });
    check('library items carry placeholder work zones', u0.placeholders > 80 && u0.zoned, String(u0.placeholders));
    check('lathes facing each other, not in active use: their operator zones don\'t count yet', !u0.off.rows.includes('shared'), JSON.stringify(u0.off));
    check('in active use: shared operator space at risk-4 lathes FAILS; each operator is in the other\'s kickback path', u0.shared === 'fail' && /1 conflict/.test(u0.sharedVal) && /2 people/.test(u0.kb) &&
      u0.gate === 'fail' && u0.flags.includes('crit:shared') && u0.flags.filter(f => f === 'warn:kb').length === 2 && u0.bar < 3, JSON.stringify(u0));
    await page.click('#simZonesBtn');
    await page.waitForTimeout(150);
    await shot(page.locator('.stage-card'), 'workzones-lathes.png', 'Zones heatmap: two lathes with their operators in the middle — red = shared operator space, orange = kickback paths over the other operator');
    const card = await page.evaluate(() => document.getElementById('simResults').innerText);
    const cv = await page.evaluate(() => { const c = document.getElementById('simCanvasZones'), R = WorkZones.run();
      return { shown:!!c && c.style.display !== 'none' && c.width > 0, red:R.draw.red.length, op:R.draw.op.length, kb:R.draw.kb.length }; });
    check('the Zones overlay is shown the first time (operator zones, kickback paths, conflict area)', cv.shown && cv.red > 0 && cv.op === 2 && cv.kb === 2, JSON.stringify(cv));
    check('Zones heatmap card lists the work-zone checks', /Work zones/.test(card) && /No shared operator space/.test(card) && /machines in active use/.test(card), card.slice(0, 200));
    // worst case: every machine counts, without marking any
    const u1 = await page.evaluate(ids => { ids.forEach(id => state.zones[id].activeUse = false); evaluate(); const before = state.workZones_.counts.machines;
      const sel = document.getElementById('workZoneMode'); sel.value = 'worst'; sel.dispatchEvent(new Event('change'));
      return { before, after:state.workZones_.counts.machines, shared:(state.workZones_.rows.find(r => r.id === 'shared') || {}).status }; }, u0.ids);
    check('worst case: every machine\'s operator zone counts (Simulation settings › Operator zones count)', u1.before === 0 && u1.after >= 2 && u1.shared === 'fail', JSON.stringify(u1));
    // turn one lathe away: the conflict is gone
    const u2 = await page.evaluate(ids => { PlanSync.writeElement({ id:ids[1], x:21, y:20, w:6, h:2.5, rot:0 }); evaluate();
      const R = state.workZones_; return { shared:(R.rows.find(r => r.id === 'shared') || {}).status, kb:R.counts.exposed }; }, u0.ids);
    check('moving the second lathe so each operator has their own space clears the conflict', u2.shared === 'pass', JSON.stringify(u2));
    // a shelf behind the first lathe: maintenance zone blocked (the lathe needs 2 ft behind it)
    const u3 = await page.evaluate(ids => {
      const shelf = { id:'t_shelf', label:'Test shelf', elementClass:'furniture', subtype:'shelf', custom:true, risk:0, w:5, h:5, wReal:6, hReal:1.5, realUnit:'ft', zoneSpec:{ sides:['front'], depth:3 } };
      shelf.operatorFootprints = furnitureZonesFromSpec(shelf.zoneSpec, 6, 1.5);
      state.customElements.push(shelf); state.zones.t_shelf = { x:0, y:0, w:5, h:5, rotation:180, included:false };
      PlanSync.placeDef('t_shelf', { x:21, y:6.8 }, { w:6, h:1.5, rot:180 }); evaluate();
      const R = state.workZones_; return { mt:(R.rows.find(r => r.id === 'maint') || {}).status, flag:state.flags.some(f => f.key === 'wz-mt-' + ids[0] + '-t_shelf') }; }, u0.ids);
    check('a shelf in a lathe\'s maintenance zone: "Maintenance zones clear" asks to check it', u3.mt === 'warn' && u3.flag, JSON.stringify(u3));
    // ADA / egress: the operator zone blocks walking routes when it counts
    const u4 = await page.evaluate(ids => { const d = Boe.defById(ids[0]), z = state.zones[ids[0]];
      const on = workZoneOn(d, z); const sel = document.getElementById('workZoneMode'); sel.value = 'active'; sel.dispatchEvent(new Event('change'));
      return { worst:on, active:workZoneOn(d, z), furn:workZoneOn(Boe.defById('t_shelf'), state.zones.t_shelf) }; }, u0.ids);
    check('walking routes (ADA / egress) treat a machine\'s operator zone as occupied only when it counts; shelves never', u4.worst && !u4.active && !u4.furn, JSON.stringify(u4));
    // table / shelf form: a usable zone on chosen sides keeps its depth when resized
    await page.evaluate(() => startFurniture());
    await page.click('#fuType [data-k="table"]');
    await page.fill('#fuW', '8'); await page.fill('#fuD', '3');
    await page.click('#fuSides [data-side="back"]');                      // front only
    await page.fill('#fuZoneD', '3');
    await page.click('#fuCreate');
    const u5 = await page.evaluate(() => { const d = state.customElements.filter(x => x.elementClass === 'furniture' && x.subtype === 'table').pop();
      const z0 = d.operatorFootprints.map(q => [q.offsetY, q.h]);
      PlanSync.placeDef(d.id, { x:45, y:20 }, { w:8, h:3, rot:0 }); PlanSync.writeElement({ id:d.id, x:45, y:20, w:8, h:6, rot:0 });
      return { spec:d.zoneSpec, z0, z1:d.operatorFootprints.map(q => [q.offsetY, q.h]) }; });
    check('Table form: usable zone on the front only, 3 ft deep; resizing the table keeps it 3 ft', JSON.stringify(u5.spec.sides) === '["front"]' && u5.spec.depth === 3 &&
      u5.z0.length === 1 && u5.z0[0][1] === 100 && Math.abs(u5.z1[0][1] - 50) < 0.01, JSON.stringify(u5));
    await context.close();
  }

  /* ======================= V. Mats and activity zones ======================= */
  {
    section('V. Mats and activity zones', 'A walkable mat (an anti-fatigue mat in front of a lathe) is floor: it blocks no aisle, ADA route or egress, and a machine can stand on it. An activity zone (here a 20 × 18 ft VR / class area around a foam floor in the CNC Bay) is a safety cell: nothing may stand in it; while in use another operator inside it is a conflict and walking routes go around it, so a lathe in the strip behind it can only be reached through it. Fenced, it blocks walking and egress at all times.');
    const { context, page } = await freshPage('activity');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const v0 = await page.evaluate(async () => {
      await AssetLibrary.loadStarter();
      const lib = AssetLibrary.libraries()[0], find = id => lib.assets.find(a => a.id === id);
      const mats = lib.assets.filter(a => a.subtype === 'mat').map(a => a.id);
      for(const id of ['s_saw','s_band','s_cnc','s_sol','s_ext','s_eye','s_hood','s_ext_2']) if(state.zones[id]) state.zones[id].included = false;
      // an anti-fatigue mat in front of a lathe in the Wood Shop
      const lathe = AssetLibrary.addToProject(find('metal-lathe')), mat = AssetLibrary.addToProject(find('anti-fatigue-mat-3x5'));
      PlanSync.placeDef(lathe.id, { x:20, y:16 }, { w:6, h:2.5, rot:0 });
      PlanSync.placeDef(mat.id, { x:20, y:18.6 }, { w:5, h:3, rot:0 });
      evaluate();                                  // probe the grids before the lathe's operator zone counts
      const du = stageDimsUnits(), z = state.zones[mat.id], cx = (z.x + z.w / 2) / 100 * du.w, cy = (z.y + z.h / 2) / 100 * du.h;
      const A = _adaBuildGrid(du.w, du.h), ai = Math.floor(cy / ADA_GRID_RES_FT) * A.cols + Math.floor(cx / ADA_GRID_RES_FT);
      const E = _egressBuildGrid(du.w, du.h), ei = Math.floor(cy / EGRESS_GRID_RES_FT) * E.cols + Math.floor(cx / EGRESS_GRID_RES_FT);
      const C = CodeChecks._grid(0.5), ci = Math.floor(cy / C.res) * C.cols + Math.floor(cx / C.res);
      state.zones[lathe.id].activeUse = true; evaluate();
      return { mats, walk:!!mat.walkable, ada:A.grid[ai], egress:E.grid[ei], code:C.block[ci],
               stand:(state.workZones_.rows.find(r => r.id === 'stand') || {}).status, overlap:state.flags.filter(f => /overlap/.test(f.key) && f.key.includes(mat.id)).length,
               wz:state.flags.filter(f => f.source === 'workzones' && f.key.includes(mat.id)).map(f => f.key), ids:[lathe.id, mat.id] };
    });
    check('the library has walkable mats (anti-fatigue, VR / AR, foam floor)', v0.mats.length === 3 && v0.walk, JSON.stringify(v0.mats));
    check('a walkable mat is floor: ADA, egress and code-check grids leave it open; a lathe\'s operator stands on it with no conflict or overlap', v0.ada === 0 && v0.egress === 0 && v0.code === 0 &&
      v0.stand === 'pass' && v0.overlap === 0 && v0.wz.length === 0, JSON.stringify(v0));
    // a foam floor with an activity zone filling the CNC Bay below a 5 ft strip; a lathe in the strip
    const v1 = await page.evaluate(async () => {
      const lib = AssetLibrary.libraries()[0], find = id => lib.assets.find(a => a.id === id);
      const foam = AssetLibrary.addToProject(find('interlocking-floor-mat-6x6')), lathe = AssetLibrary.addToProject(find('metal-lathe'));
      foam.activityZones = [{ type:'margin', ft:6, fenced:false, people:4 }];
      PlanSync.placeDef(foam.id, { x:41, y:14.5 }, { w:8, h:6, rot:0 });
      PlanSync.placeDef(lathe.id, { x:41, y:3 }, { w:6, h:2.5, rot:0 });          // operator side faces the activity zone
      evaluate();
      const row = id => (state.workZones_.rows.find(r => r.id === id) || {});
      const idle = { act:row('activity').status, through:row('through').status || null };
      state.zones[foam.id].activeUse = true; state.zones[lathe.id].activeUse = true; evaluate(); render();
      const R = state.workZones_;
      return { idle, act:row('activity').status, through:row('through').status, throughItems:row('through').items, shared:row('shared').status,
               flags:state.flags.filter(f => f.source === 'workzones').map(f => f.severity + ':' + f.key.split('-')[1]), gate:state.gate, ids:[foam.id, lathe.id],
               draw:(R.draw && R.draw.act || []).length };
    });
    check('an activity zone not in use: checked to be empty, but no through-traffic check', v1.idle.act === 'pass' && v1.idle.through === null, JSON.stringify(v1.idle));
    check('in use: the lathe\'s operator inside it is a conflict (risk 4: FAIL), and the lathe can only be reached through it', v1.shared === 'fail' && v1.flags.includes('crit:shact') &&
      v1.through === 'warn' && v1.flags.includes('warn:thru') && /only reachable through/.test((v1.throughItems || []).join()) && v1.draw === 1, JSON.stringify(v1));
    await page.click('#simZonesBtn');
    await page.waitForTimeout(150);
    await shot(page.locator('.stage-card'), 'workzones-activity.png', 'Zones heatmap: a foam-floor class area in use (purple) with a lathe\'s operator zone reaching into it (red) and the lathe in the strip behind it');
    const card = await page.evaluate(() => document.getElementById('simResults').innerText);
    check('the Zones card lists the activity-zone checks', /Activity zones clear/.test(card) && /No through traffic/.test(card), card.slice(0, 300));
    // something left inside it: FAIL, always
    const v2 = await page.evaluate(ids => {
      const cab = { id:'t_cab', label:'Test cabinet', elementClass:'furniture', subtype:'cabinet', custom:true, risk:0, w:5, h:5, wReal:3, hReal:1.5, realUnit:'ft' };
      state.customElements.push(cab); state.zones.t_cab = { x:0, y:0, w:5, h:5, rotation:0, included:false };
      PlanSync.placeDef('t_cab', { x:36, y:20 }, { w:3, h:1.5, rot:0 });
      state.zones[ids[0]].activeUse = false; evaluate();
      return { act:(state.workZones_.rows.find(r => r.id === 'activity') || {}).status, flag:state.flags.some(f => f.key === 'wz-act-' + ids[0] + '-t_cab' && f.severity === 'crit') };
    }, v1.ids);
    check('a cabinet left inside the activity zone FAILS "Activity zones clear", in use or not', v2.act === 'fail' && v2.flag, JSON.stringify(v2));
    // fenced: blocks the code-check, ADA and egress grids at all times; unfenced it doesn't
    const v3 = await page.evaluate(ids => {
      const foam = Boe.defById(ids[0]), du = stageDimsUnits(), z = state.zones[ids[0]];
      const px = (z.x + z.w / 2) / 100 * du.w, py = (z.y + z.h / 2) / 100 * du.h - 6 * (state.scale.unit === 'm' ? 0.3048 : 1);   // in the zone, off the mat
      const probe = () => { const C = CodeChecks._grid(0.5), A = _adaBuildGrid(du.w, du.h), E = _egressBuildGrid(du.w, du.h);
        return [C.block[Math.floor(py / C.res) * C.cols + Math.floor(px / C.res)], A.grid[Math.floor(py / ADA_GRID_RES_FT) * A.cols + Math.floor(px / ADA_GRID_RES_FT)],
                E.grid[Math.floor(py / EGRESS_GRID_RES_FT) * E.cols + Math.floor(px / EGRESS_GRID_RES_FT)]].join(); };
      const open = probe(); foam.activityZones[0].fenced = true; evaluate(); const fenced = probe();
      return { open, fenced };
    }, v1.ids);
    check('Fenced: the activity zone blocks walking, ADA routes and egress; unfenced it is crossable', v3.open === '0,0,0' && v3.fenced === '1,1,1', JSON.stringify(v3));
    // the table / shelf form makes a mat (walkable) with an activity zone around it
    await page.evaluate(() => startFurniture());
    await page.click('#fuType [data-k="mat"]');
    await page.check('#fuAct');
    await page.fill('#fuActFt', '2.5'); await page.fill('#fuActPpl', '2');
    await page.click('#fuCreate');
    const v4 = await page.evaluate(() => { const d = state.customElements.filter(x => x.subtype === 'mat' && !x.library.assetId).pop();
      return d && { walk:d.walkable, az:d.activityZones, zoneSpec:d.zoneSpec || null, op:(d.operatorFootprints || []).length }; });
    check('Table / shelf form › Mat: walkable, with a 2.5 ft activity zone for 2 people', !!v4 && v4.walk === true && v4.az && v4.az[0].type === 'margin' && v4.az[0].ft === 2.5 && v4.az[0].people === 2 &&
      !v4.zoneSpec && v4.op === 0, JSON.stringify(v4));
    // the Element Builder: an activity zone on a machine, and the Walkable setting
    const v5 = await page.evaluate(ids => {
      openElementBuilderForEdit(ids[1]);
      document.querySelector('.rz-add[data-zone="activity"]').click();
      const shown = !!document.querySelector('.rz-params[data-zone-params="activity"] .rz-entry');
      saveCustomElement();
      const d = Boe.defById(ids[1]); return { shown, az:d.activityZones, walk:!!d.walkable };
    }, v1.ids);
    check('Element Builder › Activity Zone: "+ Add" makes an "around the item" zone that saves with the machine', v5.shown && v5.az && v5.az.length === 1 && v5.az[0].type === 'margin' && !v5.walk, JSON.stringify(v5));
    await context.close();
  }

  /* ======================= W. Walls: snapping items, items through walls, the tool rail ======================= */
  {
    section('W. Items and walls', 'Edit plan on testcase/engine-two-rooms. Dragged near a wall, an item lines up with it and sits flush against its face (and in the corner when two walls meet); Alt-drag places it freely. An item drawn partly inside a wall is flagged (FAIL). The tool rail has Select, Pan and Duplicate, and folds the wall / room / door drawing tools away under Build.');
    const { context, page } = await freshPage('walls');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const saw = () => page.evaluate(() => { const e = Engine._M.elements.find(x => x.id === 's_saw'); return { x:+e.x.toFixed(3), y:+e.y.toFixed(3), w:e.w, h:e.h, rot:e.rot || 0 }; });
    const dragSaw = async (x, y, alt) => { const s = await saw(), a = await toScreen(s.x, s.y), b = await toScreen(x, y);
      if(alt) await page.keyboard.down('Alt');
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps:4 }); await page.mouse.move(b.x, b.y, { steps:4 }); await page.mouse.up();
      if(alt) await page.keyboard.up('Alt');
      return saw(); };
    // the west wall of the Wood Shop is x = 0 (0.5 ft thick): its face is x = 0.25
    const w1 = await dragSaw(4.0, 16);                                     // left side ~0.75 ft from the face
    check('Snap items to walls: dragged near a wall, the saw sits flush against its face', Math.abs(w1.x - (0.25 + w1.w / 2)) < 0.01 && w1.rot === 0, JSON.stringify(w1));
    await page.evaluate(() => { const e = Engine._M.elements.find(x => x.id === 's_saw'); e.rot = 10; PlanSync.writeElement(e); });
    const w2 = await dragSaw(3.9, 21.4);                                   // near the SW corner, turned 10°
    check('…turned square to the wall and into the corner when two walls meet', w2.rot === 0 && Math.abs(w2.x - (0.25 + w2.w / 2)) < 0.01 && Math.abs(w2.y - (24 - 0.25 - w2.h / 2)) < 0.01, JSON.stringify(w2));
    const w3 = await dragSaw(1.0, 15, true);                               // Alt: free, half through the wall
    await page.evaluate(() => { PlanSync.sync({ render:false }); evaluate(); });
    const f3 = await page.evaluate(() => ({ flag:state.flags.find(f => f.key === 'wz-inwall-s_saw'), row:(state.workZones_.rows.find(r => r.id === 'walls') || {}).status, gate:state.gate }));
    check('Alt-drag places it freely; an item through a wall is flagged (FAIL)', Math.abs(w3.x - 1) < 0.01 && f3.flag && f3.flag.severity === 'crit' && f3.row === 'fail' && f3.gate === 'fail',
      JSON.stringify({ w3, f3:{ sev:f3.flag && f3.flag.severity, row:f3.row, gate:f3.gate } }));
    await shot(page.locator('#engineRoot'), 'engine-rail.png', 'Edit plan: the rail (Select, Pan · Lock, Duplicate, Delete · Add, Build), the Add drawer on the left, the inspector on the right');
    // the rail: Select, Pan · Lock, Duplicate, Delete · Add (the drawer), Build (a flyout; shows the tool that's on)
    const r0 = await page.evaluate(() => [...document.querySelectorAll('#eng-rail .tool')].filter(b => !b.closest('#eng-buildGrp')).map(b => b.dataset.tool || b.dataset.act));
    await page.click('#eng-buildTgl');
    const r1 = await page.evaluate(() => ({ open:!document.getElementById('eng-buildGrp').hidden, tools:[...document.querySelectorAll('#eng-buildGrp .tool')].map(b => b.dataset.tool).join() }));
    await shot(page.locator('#engineRoot'), 'engine-build-flyout.png', 'Build opens a flyout with the five drawing tools');
    await page.click('#eng-buildGrp [data-tool="room"]');
    const r2 = await page.evaluate(() => ({ closed:document.getElementById('eng-buildGrp').hidden, tool:Engine._M.tool, btn:document.getElementById('eng-buildTgl').textContent.trim(),
      on:document.getElementById('eng-buildTgl').classList.contains('on'), drawer:(document.querySelector('#eng-drawer .eng-dr-title') || {}).textContent || '' }));
    await page.keyboard.press('Escape');
    await page.keyboard.press('w');
    const r3 = await page.evaluate(() => ({ tool:Engine._M.tool, btn:document.getElementById('eng-buildTgl').textContent.trim() }));
    await page.keyboard.press('v');
    await page.click('#eng-addBtn');
    const r4 = await page.evaluate(() => ({ hidden:getComputedStyle(document.getElementById('eng-drawer')).display === 'none', saved:localStorage.getItem('space.engDrawer') }));
    await page.click('#eng-addBtn');
    const r5 = await page.evaluate(() => ({ shown:getComputedStyle(document.getElementById('eng-drawer')).display !== 'none', tabs:[...document.querySelectorAll('#eng-drawer [data-pal]')].map(b => b.dataset.pal).join() }));
    check('Rail: Select, Drag, Pan · Lock, Duplicate, Delete · Add, Build; Build is a flyout whose button shows the tool that\'s on (its settings in the drawer); W picks Wall; Add shows / hides the drawer (remembered)',
      r0.join() === 'select,move,pan,lock,dup,del,add,build' && r1.open && r1.tools === 'wall,curve,room,door,window' && r2.closed && r2.tool === 'room' && /Room/.test(r2.btn) && r2.on && /Room tool/.test(r2.drawer) &&
      r3.tool === 'wall' && /Wall/.test(r3.btn) && r4.hidden && r4.saved === '0' && r5.shown && r5.tabs === 'project,library', JSON.stringify({ r0, r1, r2, r3, r4, r5 }));
    // Drag mode: a press off the item's centre with a small wobble doesn't move it, and a drag keeps the point
    // you grabbed (no jump to the centre). Select mode (S) never moves anything; D goes back; P pans; O is Door.
    {
      await page.keyboard.press('d');
      const did = await page.evaluate(() => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();   // the middle of the view
        const x = Math.round((r.width / 2 - v.panX) / (v.PPF * v.zoom)), y = Math.round((r.height / 2 - v.panY) / (v.PPF * v.zoom));
        const id = Engine.placeAsset('sawstop-pcs-3hp-52', { x, y }); Engine.render(); return id; });
      const pos = () => page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); return [+e.x.toFixed(2), +e.y.toFixed(2)]; }, did);
      const scr = (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect(); return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
      const drag = async (fx, fy, tx, ty) => { const a = await scr(fx, fy), b = await scr(tx, ty); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:5 }); await page.mouse.up(); };
      const p0 = await pos();
      { const a = await scr(p0[0] + 2.5, p0[1] + 0.8); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 2, a.y + 1); await page.mouse.up(); }
      const p1 = await pos();
      await page.keyboard.down('Alt'); await drag(p0[0] + 2.5, p0[1] + 0.8, p0[0] + 5.5, p0[1] + 0.8); await page.keyboard.up('Alt');   // Alt: no snap to a wall
      const p2 = await pos();
      await page.keyboard.press('s');
      const s0 = await page.evaluate(() => ({ on:[...document.querySelectorAll('#engineRoot .tool.on[data-tool]')].map(t => t.dataset.tool).join(), saved:localStorage.getItem('space.engDrag') }));
      await drag(p2[0], p2[1], p2[0] + 6, p2[1] + 4);
      const p3 = await pos(), s1 = await page.evaluate(() => ({ sel:Engine._M.sel && Engine._M.sel.id, hint:/clicks pick things/.test(document.querySelector('#engineRoot .fpb-hint').textContent) }));
      await page.keyboard.press('p'); const kp = await page.evaluate(() => Engine._M.tool);
      await page.keyboard.press('o'); const ko = await page.evaluate(() => Engine._M.tool);
      await page.keyboard.press('Escape'); await page.keyboard.press('d');
      const kd = await page.evaluate(() => [Engine._M.tool, Engine._M.moveOn].join());
      await page.evaluate(id => { Boe.deleteItem(id); Engine.reload(); Engine.render(); }, did);   // leave the scenario as it was
      check('Select / Drag: an off-centre click with a wobble doesn\'t move an item; a drag keeps the grab point; Select (S) never moves but picks; D, P and O (Door) switch tools',
        p1.join() === p0.join() && Math.abs(p2[0] - p0[0] - 3) < 0.3 && Math.abs(p2[1] - p0[1]) < 0.3 && s0.on === 'select' && s0.saved === '0' && p3.join() === p2.join() && s1.sel === did && s1.hint &&
        kp === 'pan' && ko === 'door' && kd === 'select,true', JSON.stringify({ p0, p1, p2, p3, s0, s1, kp, ko, kd }));
    }
    // Shift / Ctrl-click selects several; Ctrl-click again takes one out; dragging one moves them all
    const clickEl = async (id, mod) => { const p = await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); return { x:e.x, y:e.y }; }, id), s = await toScreen(p.x, p.y);
      if(mod) await page.keyboard.down(mod); await page.mouse.click(s.x, s.y); if(mod) await page.keyboard.up(mod); };
    const selIds = () => page.evaluate(() => Engine._M.selSet.filter(s => s.kind === 'element').map(s => s.id).sort().join());
    await clickEl('s_saw'); await clickEl('s_cnc', 'Shift'); await clickEl('s_sol', 'Control');
    const m1 = await selIds();
    await clickEl('s_cnc', 'Control');
    const m2 = await selIds();
    const p0 = await page.evaluate(() => Engine._M.elements.filter(e => ['s_saw','s_sol'].includes(e.id)).map(e => [e.x, e.y]));
    { const s = await page.evaluate(() => { const e = Engine._M.elements.find(x => x.id === 's_sol'); return { x:e.x, y:e.y }; }), a = await toScreen(s.x, s.y), b = await toScreen(s.x, s.y + 2);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:5 }); await page.mouse.up(); }
    const p1 = await page.evaluate(() => Engine._M.elements.filter(e => ['s_saw','s_sol'].includes(e.id)).map(e => [e.x, e.y]));
    check('Shift / Ctrl-click selects several items, Ctrl-click again takes one out, and dragging one moves them all', m1 === 's_cnc,s_saw,s_sol' && m2 === 's_saw,s_sol' &&
      p1.every((q, i) => Math.abs(q[1] - p0[i][1] - 2) < 0.6 && Math.abs(q[0] - p0[i][0]) < 0.6), JSON.stringify({ m1, m2, p0, p1 }));
    // Arrange: align the selection's left edges, then space three evenly; Ctrl+Z undoes
    const ar = await page.evaluate(() => { const M = Engine._M, ids = ['s_saw','s_sol','s_cnc'], ext = e => { const r = (e.rot || 0) * Math.PI / 180; return (Math.abs(Math.cos(r)) * e.w + Math.abs(Math.sin(r)) * e.h) / 2; };
      const get = () => ids.map(id => M.elements.find(e => e.id === id)), before = get().map(e => [e.x, e.y]);
      M.selSet = ids.map(id => ({ kind:'element', id })); M.sel = null; Engine.render();
      const btns = [...document.querySelectorAll('#eng-props [data-arr]')].map(b => b.dataset.arr).join();
      document.querySelector('#eng-props [data-arr="left"]').click();
      const lefts = get().map(e => +(e.x - ext(e)).toFixed(3));
      Engine.arrange('v'); const es = get().slice().sort((a, b) => a.y - b.y), gaps = [];
      for(let i = 1; i < es.length; i++){ const a = es[i - 1], b = es[i], ra = (a.rot || 0) * Math.PI / 180, rb = (b.rot || 0) * Math.PI / 180;
        const ha = (Math.abs(Math.sin(ra)) * a.w + Math.abs(Math.cos(ra)) * a.h) / 2, hb = (Math.abs(Math.sin(rb)) * b.w + Math.abs(Math.cos(rb)) * b.h) / 2; gaps.push(+((b.y - hb) - (a.y + ha)).toFixed(2)); }
      return { btns, lefts, gaps, before }; });
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
    const arU = await page.evaluate(() => ['s_saw','s_sol','s_cnc'].map(id => { const e = Engine._M.elements.find(x => x.id === id); return [e.x, e.y]; }));
    check('Arrange: align left lines up the left edges; space evenly down makes equal gaps; undo puts them back',
      ar.btns === 'left,centre,right,top,middle,bottom,h,v' && new Set(ar.lefts).size === 1 && Math.abs(ar.gaps[0] - ar.gaps[1]) < 0.01 && JSON.stringify(arU) === JSON.stringify(ar.before), JSON.stringify({ ar, arU }));
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    // Lock with something selected locks just that: the saw can't be dragged, the panel shows 🔒; Lock again unlocks it
    await page.evaluate(() => Engine.focus('element', 's_saw'));
    await page.click('#eng-lockBtn');
    const lk1 = await page.evaluate(() => ({ locked:!!state.zones.s_saw.locked, chip:[...document.querySelectorAll('#eng-props .eng-chip')].some(c => /locked/.test(c.textContent)) }));
    const sL0 = await saw(); await dragSaw(sL0.x + 2, sL0.y); const sL1 = await saw();
    await page.evaluate(() => Engine.focus('element', 's_saw'));
    await page.click('#eng-lockBtn');
    const lk2 = await page.evaluate(() => !!state.zones.s_saw.locked);
    // with nothing selected Lock offers the room layout and all equipment
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.click('#eng-lockBtn');
    const lk3 = await page.evaluate(() => ({ open:!document.getElementById('eng-lockPop').hidden, rows:[...document.querySelectorAll('#eng-lockPop .eng-sw2 b')].map(b => b.textContent).join() }));
    await page.click('#eng-lockEquip');
    const lk4 = await page.evaluate(() => Engine._M.elements.filter(e => !e.structural && !e.floor).every(e => e.locked));
    await page.click('#eng-lockEquip');
    const lk5 = await page.evaluate(() => Engine._M.elements.filter(e => !e.structural && !e.floor).some(e => e.locked));
    await page.keyboard.press('Escape');
    check('Lock: with an item selected it locks just that (🔒 in its panel, it can\'t be dragged), Lock again unlocks; with nothing selected it offers Room layout and All equipment',
      lk1.locked && lk1.chip && sL1.x === sL0.x && !lk2 && lk3.open && lk3.rows === 'Room layout,All equipment' && lk4 && !lk5, JSON.stringify({ lk1, sL0, sL1, lk2, lk3, lk4, lk5 }));
    // Lock the room layout: walls / rooms can't be dragged, drawn on or deleted; equipment still moves; saved
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.click('#eng-lockBtn');
    await page.click('#eng-lockLayout');
    await page.keyboard.press('Escape');
    const wallPt = await toScreen(0, 5);
    const n0 = await page.evaluate(() => JSON.stringify(Engine._M.nodes));
    await page.mouse.move(wallPt.x, wallPt.y); await page.mouse.down(); await page.mouse.move(wallPt.x + 60, wallPt.y, { steps:5 }); await page.mouse.up();
    await page.keyboard.press('w');
    const k1 = await page.evaluate(n0 => ({ locked:Engine._M.layoutLocked, same:JSON.stringify(Engine._M.nodes) === n0, tool:Engine._M.tool,
      disabled:[...document.querySelectorAll('#eng-buildGrp .tool')].every(b => b.disabled), saved:state.engineModel.layoutLocked === true }), n0);
    const sBefore = await saw(); await dragSaw(sBefore.x + 2, sBefore.y + 3);
    const sAfter = await saw();
    const k2 = await page.evaluate(() => { Engine.reload(); return Engine._M.layoutLocked; });
    await page.click('#eng-layersBtn');
    await page.click('#eng-layoutLockChk');
    await page.mouse.click(10, 10);
    const k3 = await page.evaluate(() => ({ locked:Engine._M.layoutLocked, enabled:[...document.querySelectorAll('#eng-buildGrp .tool')].every(b => !b.disabled) }));
    check('Lock the room layout: walls can\'t be dragged or drawn on, equipment still moves, the lock is saved; the Layers menu unlocks it',
      k1.locked && k1.same && k1.tool === 'select' && k1.disabled && k1.saved && (sAfter.x !== sBefore.x || sAfter.y !== sBefore.y) && k2 === true && !k3.locked && k3.enabled,
      JSON.stringify({ k1, moved:[sBefore, sAfter], k2, k3 }));
    // Max occupancy: each room's area ÷ its use's occupant load factor (IBC Table 1004.5)
    const o1 = await page.evaluate(() => { const M = Engine._M, ws = M.rooms.find(r => r.name === 'Wood Shop');
      const labels = [...document.querySelectorAll('#engineRoot text')].map(t => t.textContent).filter(t => /max \d+ people/.test(t));
      Engine.focus('room', ws.id);
      return { labels, panel:(document.querySelector('#engineRoot .eng-occ b') || {}).textContent, ol:(CodeChecks.compute().groups.flatMap(g => g.rows).find(r => r.id === 'ol') || {}).value, wsId:ws.id }; });
    await page.selectOption('#eng-rUse', 'class');
    const o2 = await page.evaluate(() => ({ panel:(document.querySelector('#engineRoot .eng-occ b') || {}).textContent,
      label:[...document.querySelectorAll('#engineRoot text')].map(t => t.textContent).find(t => /^720 sq ft/.test(t)),
      ol:(CodeChecks.compute().groups.flatMap(g => g.rows).find(r => r.id === 'ol') || {}).value, saved:(state.engineModel.rooms.find(r => r.name === 'Wood Shop') || {}).occUse }));
    await page.selectOption('#eng-rUse', '');
    check('Max occupancy per room (area ÷ 50 net ft² for a shop): Wood Shop 14, CNC Bay 10, on the plan and in the room panel; as a classroom (20 ft²) the Wood Shop holds 36, and the occupant load follows',
      o1.labels.some(t => /720 sq ft · max 14 people/.test(t)) && o1.labels.some(t => /528 sq ft · max 10 people/.test(t)) && o1.panel === '14' && o1.ol === '26 people' &&
      o2.panel === '36' && /max 36 people/.test(o2.label || '') && o2.ol === '47 people' && o2.saved === 'class', JSON.stringify({ o1, o2 }));
    // Duplicate: the copy goes to the right of the original and is selected
    await page.evaluate(() => Engine.focus('element', 's_cnc'));
    await page.click('#eng-dupBtn');
    const d1 = await page.evaluate(() => { const M = Engine._M, o = M.elements.find(e => e.id === 's_cnc'), c = M.sel && M.elements.find(e => e.id === M.sel.id);
      return { n:M.elements.length, copy:c && { id:c.id, x:c.x, y:c.y, label:(allZoneDefs().find(d => d.id === c.id) || {}).label }, orig:{ x:o.x, y:o.y, w:o.w } }; });
    check('Duplicate: a copy of the selected item, to its right, selected', d1.copy && d1.copy.id !== 's_cnc' && Math.abs(d1.copy.x - (d1.orig.x + d1.orig.w + 0.5)) < 0.01 && d1.copy.y === d1.orig.y && /CNC/.test(d1.copy.label),
      JSON.stringify(d1));
    await page.keyboard.press('Control+d');
    const d2 = await page.evaluate(() => Engine._M.elements.filter(e => /^s_cnc/.test(e.id)).length);
    check('Ctrl+D duplicates too', d2 === 3, String(d2));
    const d3 = await page.evaluate(() => { const ds = allZoneDefsAll().filter(d => /^s_cnc/.test(d.id));
      return { labels:ds.map(d => d.label).sort(), keys:[...new Set(ds.map(itemTypeKey))] }; });
    check('copies of copies stay one type (grouped together) and are named from the base name', d3.keys.length === 1 && d3.labels.join() === 'CNC Router,CNC Router 2,CNC Router 3', JSON.stringify(d3));
    // Edit plan panel: "Every <type>" settings go to all copies by default; "Only this one" makes the copy its own type first
    const sc0 = await page.evaluate(() => ({ seg:(document.querySelector('#eng-tScope .on') || {}).textContent, sel:Engine._M.sel && Engine._M.sel.id,
      secs:[...document.querySelectorAll('#eng-props .eng-tsec')].map(d => d.dataset.sec),
      tabs:[...document.querySelectorAll('#eng-props .eng-tabs [data-tab]')].map(b => b.dataset.tab).join() }));
    await page.click('#eng-props .eng-tabs [data-tab="type"]');
    await page.click('#eng-eAct');
    const sc1 = await page.evaluate(() => allZoneDefsAll().filter(d => /^s_cnc/.test(d.id)).map(d => !!(d.activityZones && d.activityZones.length)));
    await page.click('#eng-tScope [data-k="one"]');
    await page.click('#eng-eAct');
    const sc2 = await page.evaluate(sel => { const ds = allZoneDefsAll().filter(d => /^s_cnc/.test(d.id)), me = ds.find(d => d.id === sel);
      return { mine:!!(me.activityZones && me.activityZones.length), others:ds.filter(d => d !== me).map(d => !!(d.activityZones && d.activityZones.length)),
        keys:[...new Set(ds.map(itemTypeKey))].length, seg:(document.querySelector('#eng-tScope .on') || {}).textContent || 'none' }; }, sc0.sel);
    check('item panel: tabs Here, Every copy, Record with its sections in order; a type setting goes to all 3 copies, and "Only this one" splits the copy off as its own type',
      sc0.seg === 'All 3 copies' && sc0.secs.join() === 'copy,type,vals,list' && sc0.tabs === 'here,type,rec' && sc1.every(Boolean) && sc1.length === 3 && !sc2.mine && sc2.others.every(Boolean) && sc2.keys === 2 && sc2.seg === 'none',
      JSON.stringify({ sc0, sc1, sc2 }));
    // Delete: the selected copy goes; with nothing selected it explains what to do
    await page.click('#eng-delBtn');
    const x1 = await page.evaluate(() => ({ n:Engine._M.elements.filter(e => /^s_cnc/.test(e.id)).length, sel:Engine._M.selSet.length }));
    await page.click('#eng-delBtn');
    const x2 = await page.evaluate(() => ({ n:Engine._M.elements.filter(e => /^s_cnc/.test(e.id)).length, hint:document.querySelector('#engineRoot .fpb-hint').textContent }));
    check('Delete button removes the selected item; with nothing selected it says what to select', x1.n === 2 && x1.sel === 0 && x2.n === 2 && /Select something/.test(x2.hint), JSON.stringify({ x1, x2 }));
    await context.close();
  }

  /* ======================= X. Sign-in kiosk and TV ======================= */
  {
    section('X. Sign-in kiosk and TV', 'Standard library items (Front desk, displays & signage). A sign-in kiosk needs an accessible approach: 30 × 48 in of clear floor in front (ADA 305), chairs included, reachable from an exit on a 36-in route (ADA 402); blocked or facing a wall fails the layout. A TV wants to be seen: a machine standing in front of it is only noted (not scored). Snapped to a wall, both turn to face the room.');
    const { context, page } = await freshPage('kiosk');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const x0 = await page.evaluate(async () => {
      await AssetLibrary.loadStarter();
      const lib = AssetLibrary.libraries()[0], find = id => lib.assets.find(a => a.id === id);
      for(const id of ['s_saw','s_band','s_cnc','s_sol','s_ext','s_eye','s_hood','s_ext_2']) if(state.zones[id]) state.zones[id].included = false;
      const fac = lib.assets.filter(a => a.category === 'facility').map(a => a.id).sort();
      const kiosk = AssetLibrary.addToProject(find('sign-in-kiosk')), tv = AssetLibrary.addToProject(find('wall-tv-65'));
      PlanSync.placeDef(kiosk.id, { x:4, y:7 }, { w:2, h:1.5, rot:0 });               // faces +y: open floor in front
      PlanSync.placeDef(tv.id, { x:20, y:23.6 }, { w:4.8, h:0.3, rot:180 });           // on the south wall, facing the room
      PlanSync.sync({ render:false }); evaluate();
      const row = id => (state.workZones_.rows.find(r => r.id === id) || {});
      return { fac, appr:kiosk.approachZone, view:tv.viewZone, kiosk:row('kiosk').status, kioskItems:row('kiosk').items, tvRow:row('view').status + ':' + row('view').value, ids:[kiosk.id, tv.id] };
    });
    check('Library › Amenities: desk monitor, trash can, sign-in kiosk, wall tablet, sink, TV (approach / viewing zones)', x0.fac.join() === 'desk-monitor-32,rubbermaid-brute-55,sign-in-kiosk,sign-in-tablet-wall,sink,wall-tv-65' &&
      x0.appr && x0.appr.w === 2.5 && x0.appr.d === 4 && x0.view && x0.view.ft === 16, JSON.stringify(x0));
    check('a kiosk with clear floor in front, on a 36-in route from an exit: "Kiosks accessible" passes', x0.kiosk === 'pass' && /ft from the nearest exit/.test(x0.kioskItems.join()) && /info:1 clear/.test(x0.tvRow), JSON.stringify(x0));
    const x1 = await page.evaluate(ids => {
      const chair = { id:'t_chair', label:'Test chair', elementClass:'furniture', subtype:'chair', custom:true, risk:0, w:5, h:5, wReal:1.5, hReal:1.5, realUnit:'ft' };
      state.customElements.push(chair); state.zones.t_chair = { x:0, y:0, w:5, h:5, rotation:0, included:false };
      PlanSync.placeDef('t_chair', { x:4, y:9.5 }, { w:1.5, h:1.5, rot:0 }); evaluate();
      const a = { row:(state.workZones_.rows.find(r => r.id === 'kiosk') || {}).status, flag:state.flags.some(f => f.key === `wz-kiosk-${ids[0]}-t_chair` && f.severity === 'crit'), gate:state.gate };
      state.zones.t_chair.included = false;
      PlanSync.writeElement({ id:ids[0], x:6, y:1.3, w:2, h:1.5, rot:180 }); PlanSync.sync({ render:false }); evaluate();   // turned to face the north wall
      const b = { row:(state.workZones_.rows.find(r => r.id === 'kiosk') || {}).status, flag:state.flags.some(f => f.key === `wz-kioskwall-${ids[0]}`) };
      PlanSync.writeElement({ id:ids[0], x:4, y:7, w:2, h:1.5, rot:0 });
      // a lathe in front of the TV: only a note
      const lib = AssetLibrary.libraries()[0], lathe = AssetLibrary.addToProject(lib.assets.find(a => a.id === 'metal-lathe'));
      PlanSync.placeDef(lathe.id, { x:20, y:19 }, { w:6, h:2.5, rot:0 }); PlanSync.sync({ render:false }); evaluate();
      const v = state.flags.find(f => f.key.startsWith(`wz-view-${ids[1]}`));
      render();
      return { a, b, view:{ sev:v && v.severity, row:(state.workZones_.rows.find(r => r.id === 'view') || {}).status } };
    }, x0.ids);
    check('a chair in the kiosk\'s approach space, or the kiosk facing a wall, FAILS', x1.a.row === 'fail' && x1.a.flag && x1.a.gate === 'fail' && x1.b.row === 'fail' && x1.b.flag, JSON.stringify(x1));
    check('a machine in front of the TV is only a note (info row, notice flag)', x1.view.sev === 'notice' && x1.view.row === 'info', JSON.stringify(x1.view));
    await page.click('#simZonesBtn');
    await page.waitForTimeout(150);
    await shot(page.locator('.stage-card'), 'kiosk-tv.png', 'Zones heatmap: the sign-in kiosk\'s approach space (blue) near the west exit, and the TV\'s viewing area (yellow) with a lathe in front of it');
    // Edit plan: dragged to a wall, the TV turns to face the room
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const tvAt = () => page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); return { x:e.x, y:e.y, rot:e.rot || 0 }; }, x0.ids[1]);
    await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); e.rot = 0; PlanSync.writeElement(e); Engine.render(); }, x0.ids[1]);
    { const t = await tvAt(), a = await toScreen(t.x, t.y), b = await toScreen(26, 0.9);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up(); }
    const x2 = await tvAt();
    check('Edit plan: the TV dragged to the north wall sits flush and turns to face the room', Math.abs(x2.y - (0.25 + 0.15)) < 0.02 && Math.abs(x2.rot - 0) < 0.5, JSON.stringify(x2));
    { const t = await tvAt(), a = await toScreen(t.x, t.y), b = await toScreen(20, 23.2);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up(); }
    const x3 = await tvAt();
    check('…and dragged to the south wall it turns around (front toward the room)', Math.abs(x3.y - (24 - 0.25 - 0.15)) < 0.02 && Math.abs(x3.rot - 180) < 0.5, JSON.stringify(x3));
    // made 8 ft wide and dropped right onto the wall line: it still snaps out, flush and facing the room
    await page.evaluate(id => Engine.focus('element', id), x0.ids[1]);
    await page.fill('#eng-eW', '8'); await page.press('#eng-eW', 'Enter');
    await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); e.x = 20; e.y = 18; PlanSync.writeElement(e); Engine.render(); }, x0.ids[1]);
    { const t = await tvAt(), a = await toScreen(t.x, t.y), b = await toScreen(20, 24.05);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up(); }
    const x4 = await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); return { x:e.x, y:e.y, w:e.w, rot:e.rot }; }, x0.ids[1]);
    check('a wider TV (8 ft) dropped right onto the wall line still snaps out flush, facing the room', x4.w === 8 && Math.abs(x4.y - 23.6) < 0.02 && Math.abs(x4.rot - 180) < 0.5, JSON.stringify(x4));
    // Library › Edit on the TV (a safety-item type the old form didn't know): saving a new width works
    // and keeps its viewing area. The save is intercepted: no library file is written.
    let libSaved = null;
    await page.route('**/__library/status', r => r.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ writable:true, dir:'(test)' }) }));
    await page.route('**/__library/asset', async r => { libSaved = JSON.parse(r.request().postData()); await r.fulfill({ status:200, contentType:'application/json', body:'{"path":"(test)"}' }); });
    const errs0 = health.length;
    await page.evaluate(() => AssetLibrary.editAsset(AssetLibrary.findStandard('wall-tv-65'), () => {}));
    await page.fill('#amWidth', '8'); await page.dispatchEvent('#amWidth', 'input'); await page.dispatchEvent('#amWidth', 'change');
    await page.click('#ebSave');
    await page.waitForTimeout(300);
    check('Library › Edit on the TV: a new width saves, and its viewing area and footprint are kept', !!libSaved && libSaved.widthFt === 8 && libSaved.subtype === 'display' &&
      libSaved.footprint && libSaved.footprint.viewZone && libSaved.footprint.viewZone.ft === 16 && health.length === errs0,
      JSON.stringify(libSaved && { widthFt:libSaved.widthFt, subtype:libSaved.subtype, fp:libSaved.footprint && Object.keys(libSaved.footprint) }));
    // Standard vs custom, and saving a custom item to My library (this browser, not the standard library)
    await page.evaluate(() => { if(typeof closeElementBuilder === 'function') closeElementBuilder(); });
    const m0 = await page.evaluate(() => { const w = Boe.addCustom('Laser fume cart', null, { w:2, h:2 });
      PlanSync.placeDef(w.id, { x:24, y:12 }, { w:2, h:2, rot:0 }); PlanSync.sync({ render:false }); evaluate(); Engine.reload(); Engine.render(); Engine.focus('element', w.id);
      return { id:w.id, std:AssetLibrary.sourceOf(Boe.defById('sign-in-kiosk')).kind, custom:AssetLibrary.sourceOf(w).kind,
               badge:(document.querySelector('#engineRoot .eng-srcbadge') || {}).textContent, btn:!!document.getElementById('eng-eMine') }; });
    await page.click('#eng-props .eng-tabs [data-tab="rec"]');   // tag, list room and library are on the Record tab
    await page.click('#eng-eMine');
    const m1 = await page.evaluate(id => { const mine = JSON.parse(localStorage.getItem('space.myLibrary') || '[]'), d = Boe.defById(id);
      const lib = AssetLibrary.libraries().find(l => l.mine);
      const nid = Engine.placeAsset(mine[0] && mine[0].id, { x:24, y:16 }, 'My library');
      return { n:mine.length, label:mine[0] && mine[0].label, nowMine:AssetLibrary.sourceOf(d).kind, inTab:!!lib && lib.assets.length === 1, placed:nid && AssetLibrary.sourceOf(Boe.defById(nid)).kind,
               csv:Boe.assetCsv(Boe.mergeRows(Boe.assetRows())).split('\n')[0], wrote:!!document.querySelector('#engineRoot .eng-srcbadge.mine') }; }, m0.id);
    check('Each item shows where it came from (standard / custom); a custom one saves to My library (this browser, not the standard library) and places from there in any project',
      m0.std === 'standard' && m0.custom === 'custom' && m0.badge === 'Custom' && m0.btn && m1.n === 1 && m1.label === 'Laser fume cart' && m1.nowMine === 'mine' && m1.inTab &&
      m1.placed === 'mine' && /Model,Source,Qty/.test(m1.csv) && !libSaved.label.includes('Laser'), JSON.stringify({ m0, m1 }));
    // a duplicated custom item saved to My library converts every copy (one library item);
    // a copy made a different size becomes its own type, with its own id
    const g0 = await page.evaluate(() => { const a = Boe.addCustom('Rolling tool chest', null, { w:2.5, h:1.5 });
      PlanSync.placeDef(a.id, { x:8, y:4 }, { w:2.5, h:1.5, rot:0 });
      const bId = PlanSync.placeDef(a.id, { x:12, y:4 }, { w:2.5, h:1.5, rot:0 });            // a duplicate
      PlanSync.sync({ render:false }); evaluate(); Engine.reload(); Engine.render(); Engine.focus('element', bId);
      return { a:a.id, b:bId, n0:JSON.parse(localStorage.getItem('space.myLibrary') || '[]').length }; });
    await page.click('#eng-props .eng-tabs [data-tab="rec"]');   // tag, list room and library are on the Record tab
    await page.click('#eng-eMine');
    const g1 = await page.evaluate(g => { const A = Boe.defById(g.a), B = Boe.defById(g.b), mine = JSON.parse(localStorage.getItem('space.myLibrary') || '[]');
      return { n:mine.length - g.n0, both:[A, B].map(d => AssetLibrary.sourceOf(d).kind), same:A.library.assetId === B.library.assetId && itemTypeKey(A) === itemTypeKey(B) }; }, g0);
    await page.evaluate(g => Engine.focus('element', g.b), g0);
    await page.click('#eng-props .eng-tabs [data-tab="here"]');   // the same item stays on its tab (Record); size is on Here
    await page.fill('#eng-eW', '4'); await page.press('#eng-eW', 'Enter');
    await page.evaluate(g => { Engine.focus('element', g.a); Engine.focus('element', g.b); }, g0);   // the panel shows its new type
    const g2 = await page.evaluate(g => { const A = Boe.defById(g.a), B = Boe.defById(g.b);
      return { typeA:itemTypeKey(A), typeB:itemTypeKey(B), srcA:AssetLibrary.sourceOf(A).kind, srcB:AssetLibrary.sourceOf(B).kind, from:B.library.derivedFrom,
               idShown:(document.querySelector('#engineRoot .eng-src + .eng-kind-desc code') || {}).textContent }; }, g0);
    check('Save to My library on a duplicate converts every copy (one library item); a copy made a different size gets its own type ID and is custom again',
      g1.n === 1 && g1.both.join() === 'mine,mine' && g1.same && g2.typeA !== g2.typeB && g2.srcA === 'mine' && g2.srcB === 'custom' && /My library/.test(g2.from || '') && g2.idShown === g2.typeB,
      JSON.stringify({ g1, g2 }));
    // export → import keeps the types, the library links, active use, locks and the room-use / code-check settings
    await page.evaluate(g => { state.zones[g.a].activeUse = true; state.zones[g.a].locked = true; state.codeChecks = Object.assign({}, state.codeChecks, { sprinklered:true, occUse:'class' });
      const r = state.engineModel.rooms[0]; r.occUse = 'standing'; }, g0);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.render(); });
    await page.click('#eng-lockBtn'); await page.click('#eng-lockLayout');   // the room layout locked
    await page.keyboard.press('Escape');
    const [dlx] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportProject())]);
    const fx = join(OUT, 'kiosk.project.json'); await dlx.saveAs(fx);
    const pjx = JSON.parse(readFileSync(fx, 'utf8'));
    await page.evaluate(() => { location.hash = '#/layout'; });
    await importProjectFile(page, fx);
    const g3 = await page.evaluate(g => { const A = Boe.defById(g.a), B = Boe.defById(g.b);
      return { typeA:A && itemTypeKey(A), typeB:B && itemTypeKey(B), libA:A && A.library.library, from:B && B.library.derivedFrom, active:!!(state.zones[g.a] || {}).activeUse,
               locked:!!(state.zones[g.a] || {}).locked, cc:state.codeChecks && [state.codeChecks.sprinklered, state.codeChecks.occUse].join(), room:(state.engineModel.rooms[0] || {}).occUse,
               layoutLocked:!!state.engineModel.layoutLocked,
               kiosk:!!Boe.defById('sign-in-kiosk') && !!Boe.defById('sign-in-kiosk').approachZone, tv:!!Boe.defById('wall-tv-65') && !!Boe.defById('wall-tv-65').viewZone }; }, g0);
    check('export → import keeps item types, library links, active use, locks, the locked room layout, the room’s use and the code-check settings (and the kiosk / TV zones)',
      g3.typeA === g2.typeA && g3.typeB === g2.typeB && g3.libA === 'My library' && /My library/.test(g3.from || '') && g3.active && g3.locked && g3.cc === 'true,class' && g3.room === 'standing' && g3.layoutLocked && g3.kiosk && g3.tv &&
      !!pjx.codeChecks && pjx.elementDefs.some(d => d.typeId), JSON.stringify(g3));
    await context.close();
  }

  /* ======================= Y. Configurations: add, rename, delete ======================= */
  {
    section('Y. Configurations', 'A project starts with one configuration, "Current configuration". + asks for a name and whether to start from a copy of the configuration shown or from the floor plan only (same rooms and equipment list, nothing placed). The shown tab has a ▾ menu: Rename, Duplicate, Delete; double-click also renames. The first configuration can be renamed but not deleted.');
    const { context, page } = await freshPage('configs', { home:true });
    const routed = r => page.waitForFunction(r => !!window.Projects && document.body.dataset.route === r, r, { timeout:15000 });
    // a new blank project: one configuration
    await routed('projects');
    page.once('dialog', d => d.accept('Config test'));
    await Promise.all([page.waitForEvent('load'), page.click('[data-start="blank"]')]);
    await routed('equipment');
    const c0 = await page.evaluate(() => ({ keys:Object.keys(PRESETS), name:PRESETS.current && PRESETS.current.name }));
    check('a new project starts with one configuration, "Current configuration"', c0.keys.join() === 'current' && c0.name === 'Current configuration', JSON.stringify(c0));
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => { location.hash = '#/layout'; for(const k of Object.keys(PRESETS)) if(k !== 'current') delete PRESETS[k]; loadPreset('current'); evaluate(); render(); });
    await page.waitForTimeout(200);
    const onPlan = () => page.evaluate(() => allZoneDefs().filter(d => d.elementClass !== 'structural' && state.zones[d.id] && state.zones[d.id].included !== false).length);
    const placed0 = await onPlan();
    // + → floor plan only
    await page.click('#addAltBtn');
    const dlg = await page.evaluate(() => ({ open:document.getElementById('newCfgBackdrop').classList.contains('open'), from:document.getElementById('newCfgFromName').textContent }));
    await page.fill('#newCfgName', 'Plan only'); await page.check('input[name="newCfgMode"][value="plan"]'); await page.click('#newCfgCreate');
    const c1 = await page.evaluate(() => ({ key:state.preset, name:PRESETS[state.preset].name, walls:allZoneDefs().filter(d => /^eng_/.test(d.id) && state.zones[d.id] && state.zones[d.id].included !== false).length,
      tabs:[...document.querySelectorAll('#tabs button[data-preset]')].map(b => b.textContent), menuOn:!!document.querySelector('#tabs .cfg-tab.active [data-altmenu]') }));
    const placed1 = await onPlan();
    check('+ asks for a name and a start: "the floor plan only" keeps the walls and rooms, with nothing placed', dlg.open && /^current configuration$/i.test(dlg.from) && c1.name === 'Plan only' &&
      placed0 > 3 && placed1 === 0 && c1.walls > 5 && /^current configuration,plan only$/i.test(c1.tabs.join()) && c1.menuOn, JSON.stringify({ dlg, c1, placed0, placed1 }));
    // + → a copy
    await page.click('#tabs button[data-preset="current"]');
    await page.click('#addAltBtn'); await page.fill('#newCfgName', 'Copy test'); await page.click('#newCfgCreate');
    const placed2 = await onPlan();
    check('"a copy of" the configuration shown keeps everything placed', placed2 === placed0, String(placed2));
    // rename the first one from its ▾ menu; it can't be deleted
    await page.click('#tabs button[data-preset="current"]');
    page.once('dialog', d => d.accept('XR_12_01_26_Current'));
    await page.click('#tabs .cfg-tab.active [data-altmenu]'); await page.click('#cfgMenu [data-cfg="rename"]');
    await page.click('#tabs .cfg-tab.active [data-altmenu]');
    const c3 = await page.evaluate(() => ({ name:PRESETS.current.name, tab:document.querySelector('#tabs .cfg-tab.active button[data-preset]').textContent,
      delDisabled:document.querySelector('#cfgMenu [data-cfg="del"]').disabled }));
    await page.keyboard.press('Escape');
    check('Rename from the tab’s ▾ menu ("XR_12_01_26_Current"); the first configuration can’t be deleted', c3.name === 'XR_12_01_26_Current' && c3.tab === 'XR_12_01_26_Current' && c3.delDisabled, JSON.stringify(c3));
    // delete "Plan only" from its menu
    await page.click('#tabs button[data-preset^="alt_plan_only"]');
    page.once('dialog', d => d.accept());
    await page.click('#tabs .cfg-tab.active [data-altmenu]'); await page.click('#cfgMenu [data-cfg="del"]');
    const c4 = await page.evaluate(() => ({ keys:Object.keys(PRESETS).map(k => PRESETS[k].name), shown:state.preset }));
    check('Delete from the ▾ menu removes the configuration and shows the first one', c4.keys.join() === 'XR_12_01_26_Current,Copy test' && c4.shown === 'current', JSON.stringify(c4));
    // double-click renames too
    page.once('dialog', d => d.accept('Copy renamed'));
    await page.dblclick('#tabs button[data-preset^="alt_copy_test"]');
    const c5 = await page.evaluate(() => Object.keys(PRESETS).map(k => PRESETS[k].name).join());
    check('double-clicking a tab renames it', c5 === 'XR_12_01_26_Current,Copy renamed', c5);
    await context.close();
  }

  /* ======================= Z. Rooms from walls already drawn; one unit everywhere ======================= */
  {
    section('Z. Rooms from walls', 'A new floor plan holding two rooms, drawn as walls only: an outline, a partition whose ends rest on the outline (not split there) and a stray stub. With the Room tool, a click inside each closed outline makes it a room (the partition is split where it meets the outline). Edit plan\'s unit (Drawing › Units) is also the unit on Layout & analysis.');
    const { context, page } = await freshPage('roomwalls');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => { location.hash = '#/layout'; Plans.add('XR + storage', { open:true }); openLayoutEngine();
      Engine.setModel({ nodes:{ a:{x:0,y:0}, b:{x:40,y:0}, c:{x:40,y:20}, d:{x:0,y:20}, p1:{x:24,y:0}, p2:{x:24,y:20}, s1:{x:6,y:6}, s2:{x:10,y:6} },
        walls:[{id:'w1',a:'a',b:'b',thick:0.5},{id:'w2',a:'b',b:'c',thick:0.5},{id:'w3',a:'c',b:'d',thick:0.5},{id:'w4',a:'d',b:'a',thick:0.5},
               {id:'wp',a:'p1',b:'p2',thick:0.5},{id:'ws',a:'s1',b:'s2',thick:0.5}],
        openings:[{ id:'xd', wall:'w4', t:0.5, w:3, kind:'door', style:'single', side:1, hinge:0, exit:true }], rooms:[] });
      Engine.fitView(); Engine.setTool('room'); });
    await page.waitForTimeout(200);
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    const clickFt = async (x, y) => { const p = await toScreen(x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
    await clickFt(12, 12);                                         // left of the partition (not on the stub)
    await page.evaluate(() => Engine.setTool('room'));
    await clickFt(32, 10);                                         // right of it
    await page.evaluate(() => Engine.setTool('room'));
    await clickFt(32, 10);                                         // again: already a room
    const z1 = await page.evaluate(() => { const M = Engine._M, area = r => Math.round(PlanRender.polyArea(M, r.nodes));
      return { rooms:M.rooms.map(r => [r.name, area(r)]), walls:M.walls.length, plan:Plans.active().name, list:Boe.planRooms(Plans.activeId()).map(r => Math.round(r.area)).sort((a, b) => a - b),
               occ:[...document.querySelectorAll('#engineRoot text')].map(t => t.textContent).filter(t => /max \d+/.test(t)) }; });
    check('click inside walls already drawn: each closed outline becomes a room (two rooms on a new floor plan; the partition is split where it meets the outline; a second click finds the existing room)',
      z1.plan === 'XR + storage' && z1.rooms.length === 2 && z1.rooms.map(r => r[1]).sort((a, b) => a - b).join() === '320,480' && z1.walls === 8 && z1.list.join() === '320,480' && z1.occ.length === 2,
      JSON.stringify(z1));
    await shot(page.locator('#engineRoot'), 'rooms-from-walls.png', 'Edit plan: two rooms made by clicking inside walls already drawn (the stub inside is ignored)');
    // wall locks: the right wall (b → c, 20 ft, vertical). Lock icons beside the length and direction fields.
    // Locked walls come along with a dragged corner: angle locked → the wall stays parallel (its far end
    // slides); length and angle locked → it moves as one piece; unlocked → free. Fix in place: both corners stay.
    await page.evaluate(() => { Engine.setTool('select'); Engine.focus('wall', 'w2'); });
    const icons = await page.evaluate(() => ['eng-wLockLen','eng-wLockAng','eng-wFix'].map(id => { const b = document.getElementById(id); return b ? b.tagName + ':' + (b.type === 'checkbox' ? b.closest('label').textContent.trim() : b.textContent.trim()) : null; }));
    await page.click('#eng-wLockAng');
    await page.evaluate(() => Engine.fitView());
    const dragNode = async (id, x, y) => { const n = await page.evaluate(id => Engine._M.nodes[id], id), a = await toScreen(n.x, n.y), b = await toScreen(x, y);
      await page.keyboard.down('Alt');                          // Alt: a corner moves on its own (no angle-keeping of its neighbours)
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up();
      await page.keyboard.up('Alt');
      return page.evaluate(id => ({ x:+Engine._M.nodes[id].x.toFixed(2), y:+Engine._M.nodes[id].y.toFixed(2) }), id); };
    const L1 = await dragNode('c', 43, 23), L1b = await page.evaluate(() => ({ x:+Engine._M.nodes.b.x.toFixed(2), y:+Engine._M.nodes.b.y.toFixed(2) }));
    await page.evaluate(() => Engine.focus('wall', 'w2'));
    await page.click('#eng-wLockLen');
    await page.evaluate(() => Engine.fitView());
    const L2 = await dragNode('c', 46, 26), L2b = await page.evaluate(() => ({ x:+Engine._M.nodes.b.x.toFixed(2), y:+Engine._M.nodes.b.y.toFixed(2) }));
    const lk = await page.evaluate(() => { Engine.focus('wall', 'w2'); const w = Engine._M.walls.find(x => x.id === 'w2'); return { len:!!w.lockLen, ang:w.lockAng != null,
      on:[...document.querySelectorAll('#engineRoot .eng-lockico.on')].length, dim:[...document.querySelectorAll('#engineRoot text')].map(t => t.textContent).find(t => /🔒/.test(t)) }; });
    await page.evaluate(() => Engine.focus('wall', 'w2'));
    await page.click('#eng-wLockLen'); await page.click('#eng-wLockAng');
    await page.evaluate(() => Engine.fitView());
    const L3 = await dragNode('c', 42, 24);
    // fixed in place: its corners stay; the walls around it still change
    await page.evaluate(() => Engine.focus('wall', 'w2'));
    await page.click('#eng-wFix');
    await page.evaluate(() => Engine.fitView());                 // selecting the wall pans to it: show the whole plan again
    const F1 = await dragNode('c', 45, 26);
    const F2 = await dragNode('a', -2, -2);                       // a corner of other walls: moves
    await page.evaluate(() => Engine.focus('wall', 'w2'));
    await page.click('#eng-wFix');
    await page.evaluate(() => Engine.fitView());
    const F3 = await dragNode('c', 41, 25);
    // a lock whose saved value is out of date (changed by some other edit) no longer freezes the plan
    const S1 = await page.evaluate(() => { const w = Engine._M.walls.find(x => x.id === 'w2'); w.lockLen = 99; return true; });
    const S2 = await dragNode('a', 1, 1);
    await page.evaluate(() => { const w = Engine._M.walls.find(x => x.id === 'w2'); delete w.lockLen; });
    check('Wall locks: lock icons beside the length and direction fields; a dragged corner carries its locked wall (angle → stays parallel; length + angle → moves as one piece); unlocked → free',
      /^BUTTON:🔓,BUTTON:🔓,INPUT:📌 Fix in place/.test(icons.join()) && L1.x === 43 && L1.y === 23 && L1b.x === 43 && L1b.y === 0 && lk.len && lk.ang && lk.on === 2 &&
      L2.x === 46 && L2.y === 26 && L2b.x === 46 && L2b.y === 3 && /🔒/.test(lk.dim || '') && L3.x === 42 && L3.y === 24, JSON.stringify({ icons, L1, L1b, lk, L2, L2b, L3 }));
    // your case: a corner between a length-locked wall and an angle-locked wall still moves (both walls follow);
    // fixing the corner itself holds it
    await page.evaluate(() => { const M = Engine._M, w = M.walls.find(x => (x.a === 'p1' && x.b === 'b') || (x.a === 'b' && x.b === 'p1')); w.lockLen = true;
      M.walls.find(x => x.id === 'w2').lockAng = true; Engine.render(); Engine.fitView(); });
    const geo = () => page.evaluate(() => { const M = Engine._M, w = M.walls.find(x => (x.a === 'p1' && x.b === 'b') || (x.a === 'b' && x.b === 'p1')), A = M.nodes[w.a], B = M.nodes[w.b],
      v = M.walls.find(x => x.id === 'w2'), P = M.nodes[v.a], Q = M.nodes[v.b], ang = Math.atan2(Q.y - P.y, Q.x - P.x);
      return { len:+Math.hypot(B.x - A.x, B.y - A.y).toFixed(2), ang:+(((ang % Math.PI) + Math.PI) % Math.PI).toFixed(3), b:{ x:+M.nodes.b.x.toFixed(2), y:+M.nodes.b.y.toFixed(2) } }; });
    const J1 = await geo();
    const J2 = await dragNode('b', J1.b.x + 2, J1.b.y - 2);
    const J3 = await geo();
    await page.evaluate(() => { Engine.focus('node', 'b'); });
    await page.click('#eng-nFix'); await page.evaluate(() => Engine.fitView());
    const J4 = await dragNode('b', J2.x + 3, J2.y + 3);
    const J5 = await page.evaluate(() => ({ pin:!!Engine._M.nodes.b.fixed, drawn:!!document.querySelector('#engineRoot rect title') }));
    check('a corner between a length-locked and an angle-locked wall moves, and both walls follow (length kept, the other stays parallel); a fixed corner (📌 in its panel) stays put',
      J2.x === +(J1.b.x + 2).toFixed(2) && J2.y === +(J1.b.y - 2).toFixed(2) && J3.len === J1.len && J3.ang === J1.ang && J4.x === J2.x && J4.y === J2.y && J5.pin && J5.drawn, JSON.stringify({ J1, J2, J3, J4, J5 }));
    check('Fix in place: the wall’s corners stay while the walls around it move; unfixed, it moves again; a stale lock never freezes the plan',
      F1.x === 42 && F1.y === 24 && F2.x === -2 && F2.y === -2 && F3.x === 41 && F3.y === 25 && S1 && S2.x === 1 && S2.y === 1, JSON.stringify({ F1, F2, F3, S2 }));
    // one unit: metres in Edit plan → metres on Layout & analysis
    await page.click('#eng-drawBtn'); await page.click('#eng-unitSeg [data-unit="m"]'); await page.mouse.click(10, 10);
    await page.evaluate(() => { closeLayoutEngine(); render(); });
    await page.waitForTimeout(300);
    const z2 = await page.evaluate(() => ({ saved:state.engineModel.unit, stage:[...document.querySelectorAll('#stage text')].map(t => t.textContent).filter(t => /m²|sq ft/.test(t)) }));
    check('Edit plan’s unit is the unit on Layout & analysis too (metres here)', z2.saved === 'm' && z2.stage.length >= 2 && z2.stage.every(t => /m²/.test(t)), JSON.stringify(z2));
    await context.close();
  }

  /* ======================= AA. Welding curtains, arc light, water ======================= */
  {
    section('AA. Welding curtains and water', 'A MIG welder in the Wood Shop with a lathe operator 12 ft away and combustible stock on a shelf: the arc light reaches the operator and the stock is inside 35 ft. A welding curtain (a wall type) between them screens both. A waterjet in the CNC Bay needs a floor drain and its leak reach covers a soldering station; a floor drain nearby clears the drain check.');
    const { context, page } = await freshPage('weldwater');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const w0 = await page.evaluate(async () => {
      await AssetLibrary.loadStarter();
      const lib = AssetLibrary.libraries()[0], add = id => AssetLibrary.addToProject(lib.assets.find(a => a.id === id));
      for(const id of ['s_saw','s_band','s_cnc','s_sol','s_ext','s_eye','s_hood','s_ext_2']) if(state.zones[id]) state.zones[id].included = false;
      const weld = add('mig-welder'), lathe = add('metal-lathe'), wj = add('waterjet'), sol = add('hakko-fx-888dx');
      const shelf = { id:'t_stock', label:'Lumber shelf', elementClass:'furniture', subtype:'shelf', custom:true, risk:0, w:5, h:5, wReal:6, hReal:1.5, realUnit:'ft', variableAttrs:{ flammability:2 } };
      state.customElements.push(shelf); state.zones.t_stock = { x:0, y:0, w:5, h:5, rotation:0, included:false };
      PlanSync.placeDef(weld.id, { x:6, y:18 }, { w:2, h:2.5, rot:0 });
      PlanSync.placeDef(lathe.id, { x:20, y:18 }, { w:6, h:2.5, rot:0 });
      PlanSync.placeDef('t_stock', { x:22, y:11 }, { w:6, h:1.5, rot:0 });
      PlanSync.placeDef(wj.id, { x:42, y:14 }, { w:7, h:7, rot:0 });
      PlanSync.placeDef(sol.id, { x:42, y:3 }, { w:1, h:1, rot:0 });
      state.zones[weld.id].activeUse = true; state.zones[lathe.id].activeUse = true; state.zones[wj.id].activeUse = true;
      PlanSync.sync({ render:false }); evaluate();
      const R = state.workZones_, row = id => (R.rows.find(r => r.id === id) || {}), cc = CodeChecks.compute().groups.flatMap(g => g.rows);
      return { ids:{ weld:weld.id, lathe:lathe.id, wj:wj.id, sol:sol.id }, water:wj.water, arc:row('arc').status, wat:row('water').status, watItems:row('water').items,
               hot:(cc.find(r => r.id === 'hotwork') || {}).status, flags:state.flags.filter(f => f.source === 'workzones').map(f => f.key.split('-')[1]) };
    });
    check('a MIG welder in use: the lathe operator 12 ft away sees the arc, and the combustible shelf is inside 35 ft', w0.arc === 'warn' && w0.flags.includes('arc') && w0.hot === 'warn', JSON.stringify(w0));
    check('a waterjet needs a floor drain and its leak reach covers the soldering station', w0.water && w0.water.drain && w0.water.leak === 3 && w0.wat === 'warn' && w0.flags.includes('drain') && w0.flags.includes('leak'), JSON.stringify(w0));
    const w1 = await page.evaluate(ids => {
      // a welding curtain from (14,12) to (14,24), between the welder and the lathe / shelf
      const M = Engine._M || {}, m = JSON.parse(JSON.stringify(state.engineModel));
      m.nodes.c1 = { x:14, y:10 }; m.nodes.c2 = { x:14, y:23.75 }; m.walls.push({ id:'wc', a:'c1', b:'c2', thick:0.15, type:'curtain' });
      state.engineModel = m; if(window.Engine && Engine.reload) Engine.reload(); PlanSync.sync({ render:false });
      // and a floor drain beside the waterjet
      const lib = AssetLibrary.libraries()[0], dr = AssetLibrary.addToProject(lib.assets.find(a => a.id === 'floor-drain'));
      PlanSync.placeDef(dr.id, { x:47, y:20 }, { w:1, h:1, rot:0 }); PlanSync.sync({ render:false }); evaluate(); render();
      const R = state.workZones_, row = id => (R.rows.find(r => r.id === id) || {}), cc = CodeChecks.compute().groups.flatMap(g => g.rows);
      return { kinds:Object.keys(PlanRender.WALL_KINDS), arc:row('arc').status, hot:(cc.find(r => r.id === 'hotwork') || {}).status, wat:row('water').items,
               drainFlag:state.flags.some(f => f.key === 'wz-drain-' + ids.wj), walkable:!!dr.walkable }; }, w0.ids);
    check('Welding curtain is a wall type; one between them screens the arc light and shields the combustible stock', w1.kinds.includes('curtain') && w1.arc === 'pass' && w1.hot === 'pass', JSON.stringify(w1));
    check('a floor drain within 15 ft clears the drain check (the soldering station is still in the leak reach)', !w1.drainFlag && w1.walkable && w1.wat.some(t => /leak reach/.test(t)), JSON.stringify(w1));
    // the researched machines: real sizes, water settings and documentation links, shown in Edit plan
    const w2 = await page.evaluate(() => { const lib = AssetLibrary.libraries()[0], A = id => lib.assets.find(a => a.id === id);
      const ids = ['omax-globalmax-1530','omax-maxiem-1530x','harrison-m300','bridgeport-series-i'];
      const d = AssetLibrary.addToProject(A('omax-maxiem-1530x'));
      return { found:ids.filter(id => A(id)).length, sizes:ids.map(id => A(id) && [A(id).widthFt, A(id).depthFt].join('x')), water:A('omax-maxiem-1530x').water, docs:(d.docs || []).length,
               zones:ids.map(id => A(id) && A(id).footprint.operatorFootprints.length).join(), id:d.id }; });
    await page.evaluate(id => { PlanSync.placeDef(id, { x:40, y:21 }, { w:18.42, h:13.58, rot:0 }); openLayoutEngine(); Engine.focus('element', id); }, w2.id);
    await page.waitForTimeout(200);
    await page.click('#eng-props .eng-tabs [data-tab="rec"]');   // tag, list room and library are on the Record tab
    const w3 = await page.evaluate(() => ({ links:[...document.querySelectorAll('#engineRoot .eng-docs a')].map(a => a.textContent), water:[...document.querySelectorAll('#engineRoot .pf-read')].map(p => p.textContent).find(t => /^Water/.test(t)) }));
    await page.evaluate(() => closeLayoutEngine());
    check('Library: GlobalMAX 1530, MAXIEM 1530X, Harrison M300 and a Bridgeport manual mill, with published sizes, estimated zones, water (waterjets need a drain) and documentation links in Edit plan',
      w2.found === 4 && w2.sizes.join() === '12.67x11.58,18.42x13.58,7x3.35,8.3x5.3' && w2.water.drain && w2.water.leak === 4 && w2.docs >= 4 && w2.zones === '1,1,1,1' &&
      w3.links.length >= 4 && /Spec sheet/.test(w3.links.join()) && /needs a floor drain/.test(w3.water || ''), JSON.stringify({ w2, w3 }));
    // your layout: a length-locked top wall, a slanted middle wall, a fixed bottom wall. Dragging the middle
    // wall swings it round the fixed corner, and the top wall follows keeping its length; swapped, the same.
    {
      await page.evaluate(() => { Plans.add('Pivot test', { open:true }); openLayoutEngine();
        Engine.setModel({ nodes:{ V:{x:0,y:-10}, U:{x:0,y:0}, X:{x:6,y:0}, Y:{x:2,y:20}, Zb:{x:-4,y:20} },
          walls:[{id:'pv',a:'U',b:'V',thick:0.5},{id:'pt',a:'U',b:'X',thick:0.5,lockLen:true},{id:'pm',a:'X',b:'Y',thick:0.5},{id:'pb',a:'Y',b:'Zb',thick:0.5,fixed:true}], openings:[], rooms:[] });
        Engine.fitView(); Engine.setTool('select'); });
      await page.waitForTimeout(150);
      const toScr = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
        return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
      const dragFt = async (x0, y0, x1, y1) => { const a = await toScr(x0, y0), b = await toScr(x1, y1);
        await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:8 }); await page.mouse.up(); };
      const st = () => page.evaluate(() => { const N = Engine._M.nodes, r = p => ({ x:+p.x.toFixed(2), y:+p.y.toFixed(2) }), d = (p, q) => +Math.hypot(q.x - p.x, q.y - p.y).toFixed(2);
        return { X:r(N.X), Y:r(N.Y), U:r(N.U), top:d(N.U, N.X), bot:d(N.Y, N.Zb) }; });
      await dragFt(4, 10, 9, 10);                                   // grab the middle wall halfway, pull it right
      const P1 = await st();
      await page.evaluate(() => Engine.fitView());
      await dragFt(P1.X.x, P1.X.y, P1.X.x + 1, P1.X.y + 2);         // and its top corner on its own
      const P2 = await st();
      // swapped: the top wall fixed, the bottom one length-locked
      await page.evaluate(() => { Engine.setModel({ nodes:{ V:{x:0,y:-10}, U:{x:0,y:0}, X:{x:6,y:0}, Y:{x:2,y:20}, Zb:{x:-4,y:20} },
          walls:[{id:'pv',a:'U',b:'V',thick:0.5},{id:'pt',a:'U',b:'X',thick:0.5,fixed:true},{id:'pm',a:'X',b:'Y',thick:0.5},{id:'pb',a:'Y',b:'Zb',thick:0.5,lockLen:true}], openings:[], rooms:[] });
        Engine.fitView(); });
      await dragFt(4, 10, 0, 10);
      const P3 = await st();
      await page.evaluate(() => closeLayoutEngine());
      check('your case: a middle wall between a length-locked wall and a fixed wall swings round the fixed corner when dragged (the locked wall follows, keeping its length); its free corner moves too; swapped, the same',
        P1.Y.x === 2 && P1.Y.y === 20 && P1.top === 6 && P1.X.x > 7 && P1.bot === 6 &&
        P2.X.x === +(P1.X.x + 1).toFixed(2) && P2.top === 6 && P2.Y.x === 2 &&
        P3.X.x === 6 && P3.X.y === 0 && P3.Y.x < 2 && P3.bot === 6, JSON.stringify({ P1, P2, P3 }));
    }
    // construction lines are guides: they don't bound a room made by clicking, a loop of them isn't a room,
    // and one drawn across a room doesn't split it
    {
      await page.evaluate(() => { Plans.add('Guides', { open:true }); openLayoutEngine();
        Engine.setModel({ nodes:{ a:{x:0,y:0}, m1:{x:10,y:0}, b:{x:20,y:0}, c:{x:20,y:10}, m2:{x:10,y:10}, d:{x:0,y:10}, g1:{x:30,y:0}, g2:{x:40,y:0}, g3:{x:40,y:10}, g4:{x:30,y:10} },
          walls:[{id:'o1',a:'a',b:'m1',thick:0.5},{id:'o2',a:'m1',b:'b',thick:0.5},{id:'o3',a:'b',b:'c',thick:0.5},{id:'o4',a:'c',b:'m2',thick:0.5},{id:'o5',a:'m2',b:'d',thick:0.5},{id:'o6',a:'d',b:'a',thick:0.5},
                 {id:'cl',a:'m1',b:'m2',thick:0.1,type:'construction'},
                 {id:'q1',a:'g1',b:'g2',thick:0.1,type:'construction'},{id:'q2',a:'g2',b:'g3',thick:0.1,type:'construction'},{id:'q3',a:'g3',b:'g4',thick:0.1,type:'construction'},{id:'q4',a:'g4',b:'g1',thick:0.1,type:'construction'}],
          openings:[], rooms:[] });
        Engine.fitView(); Engine.setTool('room'); });
      await page.waitForTimeout(150);
      const toScr = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
        return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
      const click = async (x, y) => { const p = await toScr(x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
      await click(5, 5);                                            // left of the construction line
      await page.evaluate(() => Engine.setTool('room'));
      await click(35, 5);                                           // inside a loop of construction lines only
      const g1 = await page.evaluate(() => Engine._M.rooms.map(r => Math.round(PlanRender.polyArea(Engine._M, r.nodes))));
      // draw a construction line across that room: it stays one room
      await page.evaluate(() => { Engine._M.wallType = 'construction'; Engine.setTool('wall'); });
      await click(5, 0); await click(5, 10);
      await page.keyboard.press('Escape');
      const g2 = await page.evaluate(() => ({ rooms:Engine._M.rooms.length, kinds:Engine._M.walls.filter(w => w.type === 'construction').length }));
      await page.evaluate(() => { Engine._M.wallType = 'wall'; closeLayoutEngine(); });
      check('construction lines are guides: clicking inside an outline crossed by one makes the whole outline a room; a loop of them isn’t a room; one drawn across a room doesn’t split it',
        g1.join() === '200' && g2.rooms === 1 && g2.kinds >= 6, JSON.stringify({ g1, g2 }));
    }
    await page.click('#simZonesBtn'); await page.waitForTimeout(150);
    await shot(page.locator('.stage-card'), 'weld-water.png', 'A welding curtain (orange) between the MIG welder and the lathe / lumber shelf; a waterjet with a floor drain and a soldering station in its leak reach');
    await context.close();
  }

  /* ======================= AB. Import list and library versions ======================= */
  {
    section('AB. Import list and library versions', 'Equipment › Import list: paste tools, each line is matched to the library on the spot; what the library lacks becomes a new item, optionally saved to the standard library. Placed items keep the library version they came from: a later library version is offered, never applied by itself.');
    const { context, page } = await freshPage('importlist');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => { location.hash = '#/equipment'; });
    await page.waitForSelector('#bqList');
    const n0 = await page.evaluate(() => Boe.items().length);
    await page.click('#bqList'); await page.waitForSelector('#ilText');
    await page.fill('#ilText', 'Metal shop:\n2x drill press\nband saw (2)\nBridgeport mill\nFire extinguishers\n4 x 8 table\n\nCeramics:\nPottery wheel x3\nEpson 3880\n');
    await shot(page.locator('#importListBackdrop .modal'), 'import-list-paste.png', 'Import list: paste the tools');
    await page.click('#ilNext'); await page.waitForSelector('.il-row[data-r]');
    const r0 = await page.evaluate(() => ImportList._state().rows.map(r => `${r.room}|${r.qty}|${r.item}|${r.pick.split('/').pop()}`));
    const lv = await page.evaluate(() => [...document.querySelectorAll('.il-row[data-r] .il-lv')].map(e => e.textContent));
    check('a pasted list is read (quantities, rooms) and matched line by line; ties are marked Check, the rest New',
      r0[0] === 'name:Metal shop|2|drill press|drill-press' && r0[1] === 'name:Metal shop|2|band saw|bandsaw' && /bridgeport-series-i$/.test(r0[2]) && /extinguisher/.test(r0[3]) && r0[5] === 'name:Ceramics|3|Pottery wheel|custom' && r0[6] === 'name:Ceramics|1|Epson 3880|custom' &&
      lv.join() === 'Match,Match,Likely,Check,New,New,New', JSON.stringify({ r0, lv }));
    const hp = await page.evaluate(() => Boe.parseList('The Hub\nSiser Vinyl Cutter 2x\nSoldering Space\nSink 1x\n\nMetal Room\nTormach CNC Mill\n\n\nWood Room\nWorkbench (5ftx3ft) 3x\n').rows.map(r => `${r.room}|${r.qty}|${r.item}`));
    check('room headings without a colon ("The Hub", "Metal Room" opening a paragraph) and trailing "2x" quantities are read',
      hp.join(';') === 'The Hub|2|Siser Vinyl Cutter;The Hub|1|Soldering Space;The Hub|1|Sink;Metal Room|1|Tormach CNC Mill;Wood Room|3|Workbench (5ftx3ft)', JSON.stringify(hp));
    // change a match by searching; fill in a new item and send it to the standard library
    await page.click('.il-row[data-r="4"] [data-f="find"]');
    await page.fill('.il-row[data-r="4"] [data-f="search"]', 'Assembly Table (8x4)'); await page.press('.il-row[data-r="4"] [data-f="search"]', 'Tab');
    const r1 = await page.evaluate(() => ({ pick:ImportList._state().rows[4].pick, search:!!document.querySelector('[data-f="search"]') }));
    const R5 = '.il-row[data-r="5"] ';
    await page.fill(R5 + '[data-c="w"]', '2.5'); await page.fill(R5 + '[data-c="h"]', '3.5'); await page.fill(R5 + '[data-c="doc"]', 'https://example.com/wheel-datasheet.pdf');
    await page.selectOption(R5 + '[data-c="save"]', 'std');
    await page.click('#ilAdd');
    const blocked = await page.evaluate(() => !!document.getElementById('ilAdd'));       // no category yet
    await page.selectOption(R5 + '[data-c="cat"]', 'bench');
    await page.selectOption('.il-row[data-r="6"] [data-c="kind"]', 'bench');
    await shot(page.locator('#importListBackdrop .modal'), 'import-list-review.png', 'Import list: each line with its match; new items get a size, a datasheet link and where to save them');
    await page.click('#ilAdd');
    await page.waitForFunction(() => /Added to the standard library/.test((document.getElementById('pvToast') || {}).textContent || ''), null, { timeout:8000 }).catch(() => {});
    const r2 = await page.evaluate(() => { const it = Boe.items(), rn = d => (Boe.room(d.boeRoom) || {}).name, w = it.filter(d => /Pottery/.test(d.label)), e = it.find(d => /Epson/.test(d.label));
      return { n:it.length, drills:it.filter(d => d.library && d.library.assetId === 'drill-press' && rn(d) === 'Metal shop').length, wheels:w.map(d => [rn(d), d.library.assetId, d.library.rev, AssetLibrary.sourceOf(d).kind, d.wReal]), epson:e && [rn(e), !!e.benchtop, AssetLibrary.sourceOf(e).kind], toast:(document.getElementById('pvToast') || {}).textContent,
               pins:Object.keys(state.assetPins).filter(k => /drill-press|pottery/.test(k)) }; });
    const wf = existsSync(join(LIB_COPY, 'bench', 'pottery-wheel.json')) ? JSON.parse(readFileSync(join(LIB_COPY, 'bench', 'pottery-wheel.json'), 'utf8')) : {};
    check('a match can be changed by searching; a new item needs a category before it goes to the standard library', /assembly-table$/.test(r1.pick) && !r1.search && blocked, JSON.stringify({ r1, blocked }));
    check('Add: everything lands in its (new) rooms; the new item is in the project and in the standard library as version 1, with its datasheet',
      r2.n === n0 + 11 && r2.drills === 2 && r2.wheels.length === 3 && r2.wheels.every(w => w[0] === 'Ceramics' && w[1] === 'pottery-wheel' && w[2] === 1 && w[3] === 'standard' && w[4] === 2.5) && r2.epson && r2.epson.join() === 'Ceramics,true,custom' &&
      wf.rev === 1 && wf.docs && wf.docs[0].label === 'Datasheet' && wf.history.length === 1 && r2.pins.length === 2, JSON.stringify({ r2, wf }));
    // someone else saves the wheel: a save based on the old version is refused
    const conflict = await page.evaluate(async () => { const a = AssetLibrary.findStandard('pottery-wheel'), post = b => fetch('__library/asset', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Space-Library':'1' }, body:JSON.stringify(b) });
      const o = Object.assign({}, a, { rev:2, widthFt:2.6 }); delete o._libraryName; const s1 = (await post(o)).status, s2 = (await post(o)).status; return { s1, s2 }; });
    health.splice(0, health.length, ...health.filter(h => !/409/.test(h)));                 // the refused save is expected
    check('a save that is not a later version than the file on disk is refused', conflict.s1 === 200 && conflict.s2 === 409, JSON.stringify(conflict));

    // the project file carries the versions; reopened with a changed library it keeps its values
    await page.evaluate(() => { location.hash = '#/layout'; const d = Boe.items().find(x => x.library && x.library.assetId === 'bandsaw'); d.risk = 4;
      const dp = Boe.items().find(x => x.library && x.library.assetId === 'drill-press'); PlanSync.placeDef(dp.id, { x:8, y:8 }, { w:AssetLibrary.findStandard('drill-press').widthFt, h:AssetLibrary.findStandard('drill-press').depthFt, rot:0 }); saveAppState(); });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportProject())]);
    const file = readFileSync(await dl.path(), 'utf8');
    const proj = JSON.parse(file || '{}'), PF = join(OUT, 'versions.project.json'); writeFileSync(PF, file || '{}');
    const pk = Object.keys(proj.assetPins || {});
    check('the project file carries the library items it uses, at their versions', pk.some(k => /drill-press@1$/.test(k)) && pk.some(k => /bandsaw@1$/.test(k)) && proj.elementDefs.find(d => d.library && d.library.assetId === 'drill-press').library.rev === 1, pk.slice(0, 6).join(' '));
    await context.close();
    const s2 = await freshPage('libupdate'), p2 = s2.page;
    const bump = (a, ch) => Object.assign({}, a, ch, { rev:2, updated:'2026-12-20', history:[{ rev:2, date:'2026-12-20', note:'Corrected from the datasheet' }] });
    await p2.route('**/library/assets/wood/drill-press.json', async r => { const a = await (await r.fetch()).json(); r.fulfill({ json:bump(a, { widthFt:a.widthFt + 1, noiseDba:91 }) }); });
    await p2.route('**/library/assets/wood/bandsaw.json', async r => { const a = await (await r.fetch()).json(); r.fulfill({ json:bump(a, { risk:5, noiseDba:99 }) }); });
    // saved copies the dev server wrote (to LIB_COPY, not the served library) are read from there
    await p2.route('**/library/assets/versions/**', r => { const f = join(LIB_COPY, ...new URL(r.request().url()).pathname.split('/library/assets/')[1].split('/').map(decodeURIComponent));
      return existsSync(f) ? r.fulfill({ path:f, contentType:'application/json' }) : r.fallback(); });
    // a saved copy of drill press version 2 (stage 2: the version picker loads it)
    await p2.route('**/library/assets/index.json', async r => { const j = await (await r.fetch()).json(); j.versions['drill-press'] = { rev:2, hash:'x', copies:{ ...j.versions['drill-press'].copies, 2:'y' } }; r.fulfill({ json:j }); });
    await p2.route('**/library/assets/versions/drill-press/2.json', async r => { const c = JSON.parse(readFileSync(join(ROOT, '..', 'standard-library', 'assets', 'versions', 'drill-press', '1.json'), 'utf8'));
      r.fulfill({ json:{ ...c, rev:2, widthFt:c.widthFt + 1, noiseDba:91, published:{ rev:2, date:'2026-12-20', note:'Corrected from the datasheet', by:{ github:'other-space' }, approvedBy:{ github:'raha2019' } } } }); });
    await p2.reload(); await p2.waitForFunction(() => typeof applyProject === 'function');
    await importProjectFile(p2, PF);
    await p2.evaluate(() => { location.hash = '#/equipment'; }); await p2.waitForSelector('#libUpdBanner');
    const g = () => p2.evaluate(() => { const f = id => Boe.items().filter(d => d.library && d.library.assetId === id), z = state.zones[f('drill-press')[0].id]; return { drill:f('drill-press').map(d => [+d.wReal.toFixed(2), d.dba_active, d.library.rev]), saw:f('bandsaw').map(d => [d.risk, d.dba_active, d.library.rev]), cx:+(z.x + z.w / 2).toFixed(2), w:+z.w.toFixed(2) }; });
    const u0 = await g(), ban = await p2.locator('#libUpdBanner').innerText();
    await p2.click('#libUpdBanner [data-libupd]'); await p2.waitForSelector('#libUpdates .lu');
    await shot(p2.locator('#libUpdates .modal'), 'library-updates.png', 'Library changes: what the library changed since the project was made, and which values you changed yourself');
    const txt = await p2.locator('#libUpdates .modal-body').innerText();
    check('reopened with a newer library: the project keeps its values; a notice offers the changes', u0.drill[0][2] === 1 && u0.drill[0][1] !== 91 && u0.saw.every(s => s[1] !== 99) && /2 library items have a newer version/.test(ban) && /Corrected from the datasheet/.test(txt) && /Replace yours \(4\)/.test(txt), JSON.stringify({ u0, ban }));
    await p2.click('#libUpdates [data-all]'); await p2.waitForSelector('#libUpdates', { state:'detached' });
    const u1 = await g();
    await p2.click('#pvToastUndo'); const u2 = await g();
    check('Update all takes the new values, keeps the one you changed (risk 4) and the item\'s place on the plan; Undo brings version 1 back',
      Math.abs(u1.drill[0][0] - u0.drill[0][0] - 1) < 0.02 && u1.drill[0][1] === 91 && u1.drill[0][2] === 2 && u1.saw.map(s => s[0]).sort().join() === '4,5' && u1.saw.every(s => s[1] === 99 && s[2] === 2) && Math.abs(u1.cx - u0.cx) < 0.05 && u1.w > u0.w &&
      JSON.stringify(u2) === JSON.stringify(u0), JSON.stringify({ u0, u1, u2 }));
    // keep one version: not asked again
    await p2.click('#libUpdBanner [data-libupd]'); await p2.click('#libUpdates [data-do="keep"]'); await p2.waitForTimeout(150);
    const k1 = await p2.evaluate(() => LibraryManager.pending().length);
    await p2.evaluate(() => { const c = document.querySelector('#libUpdates [data-x]'); if(c) c.click(); location.hash = '#/library'; }); await p2.waitForSelector('#lmShow');
    await p2.selectOption('#lmShow', 'nods');
    const l1 = await p2.evaluate(() => ({ n:document.querySelectorAll('.lm .al-tr:not(.head)').length, missing:[...document.querySelectorAll('.lm .al-tr:not(.head)')].every(r => /Missing|Source links only/.test(r.textContent)), nav:(document.querySelector('#projNav a.on') || {}).textContent }));
    await p2.selectOption('#lmShow', 'all'); await p2.evaluate(() => window.scrollTo(0, 0));
    await shot(p2.locator('#pvRoot'), 'library-manager.png', 'Library: every item with its version, datasheet, work zones and use in this project');
    await p2.fill('#lmQ', 'harrison'); await p2.click('.lm-n'); await p2.waitForSelector('#libInfo');
    await shot(p2.locator('#libInfo .modal'), 'library-item.png', 'One library item: values, datasheets, sources, versions');
    await p2.fill('#liDocU', 'https://example.com/m300-manual.pdf'); await p2.selectOption('#liDocK', 'Manual'); await p2.click('#liDoc button');
    await p2.waitForFunction(() => /version 2/.test((document.querySelector('#libInfo .mh-sub') || {}).textContent || ''), null, { timeout:8000 }).catch(() => {});
    const hf = JSON.parse(readFileSync(join(LIB_COPY, 'metal', 'harrison-m300.json'), 'utf8'));
    const hl = await p2.evaluate(() => (document.querySelector('#libInfo .li-hist') || {}).textContent || '');
    check('the item\'s versions list who published and approved version 1', /Published by @\w+/.test(hl) && /approved by @\w+/.test(hl) && /Manual link added/.test(hl), hl.slice(0, 300));
    check('Library page: filters, item info, and adding a manual link saves version 2 with a note', k1 === 1 && l1.n > 10 && l1.missing && l1.nav === 'Equipment' && hf.rev === 2 && hf.history.at(-1).note === 'Manual link added' && hf.docs.length === 6, JSON.stringify({ k1, l1, rev:hf.rev, h:hf.history, d:hf.docs && hf.docs.length }));
    // the version picker: move the drill presses to version 2 and back to version 1 from the item's dialog
    const dp = () => p2.evaluate(() => Boe.items().filter(d => d.library && d.library.assetId === 'drill-press').map(d => [+d.wReal.toFixed(2), d.dba_active, d.library.rev, d.library.skipRev || 0]));
    const vOpen = async () => { await p2.evaluate(() => { const c = document.querySelector('#libInfo [data-x]'); if(c) c.click(); LibraryManager.info(Boe.items().find(d => d.library && d.library.assetId === 'drill-press')); });
      await p2.waitForSelector('#libInfo .li-hist'); await p2.waitForTimeout(300); return p2.locator('#libInfo .li-hist').innerText(); };
    const v0 = await dp(), t0 = await vOpen();
    await p2.click('#libInfo [data-use="2"]'); await p2.waitForSelector('#libPick .lu');
    await shot(p2.locator('#libPick .modal'), 'library-pick-version.png', 'Version picker: what moving to version 2 changes, before anything changes');
    const pk2 = await p2.locator('#libPick .modal-body').innerText();
    await p2.click('#libPick [data-do="update"]'); await p2.waitForSelector('#libPick', { state:'detached' }); await p2.waitForSelector('#libInfo');
    const v2 = await dp(), t2 = await p2.locator('#libInfo .li-hist').innerText();
    check('version picker: each saved version shows what it changed and who published it; Use this version reviews the change first, then moves every copy here',
      v0.every(d => d[2] === 1) && /in this project/.test(t0) && /Changed from version 1: Size, Noise/.test(t0) && /@other-space/.test(pk2) && /Use version 2/.test(pk2) &&
      v2.length === v0.length && v2.every((d, i) => d[2] === 2 && d[1] === 91 && Math.abs(d[0] - v0[i][0] - 1) < 0.02), JSON.stringify({ v0, v2, t0, pk2:pk2.slice(0, 200) }));
    await p2.click('#libInfo [data-use="1"]'); await p2.waitForSelector('#libPick .lu');
    await p2.click('#libPick [data-do="update"]'); await p2.waitForSelector('#libPick', { state:'detached' });
    const v1 = await dp(), pend = await p2.evaluate(() => LibraryManager.pending().filter(u => u.asset.id === 'drill-press').length);
    check('going back to an older saved version restores its values and stops the "newer version" notice for it',
      v1.every((d, i) => d[2] === 1 && Math.abs(d[0] - v0[i][0]) < 0.02 && d[1] === v0[i][1] && d[3] === 2) && pend === 0, JSON.stringify({ v1, pend }));
    await s2.context.close();
  }

  /* ======================= AC. Workstations and chairs ======================= */
  {
    section('AC. Workstations and chairs', 'A sticker production bench: a workbench with a cutter (benchtop) on it, a shelf above it and a chair at its front, made into one workstation and duplicated. Copies stay in step (moving, adding, deleting an item applies to all copies) until one is made a variant. A chair at a table is where a person sits: tucked (no floor) while the station is idle, a seat zone of its own width and 1–2 ft deep at the table edge in use or in worst case. A loose chair blocks walking where it is drawn; a cabinet under the table keeps the chair out.');
    const { context, page } = await freshPage('workstations');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine());
    await page.evaluate(() => Engine.showLibrary()); await page.waitForTimeout(300);
    const ids = await page.evaluate(() => {
      const bench = Engine.placeAsset('workbench', { x:16, y:12 });
      const B = Engine._M.elements.find(e => e.id === bench);
      const out = { bench, B:{ w:B.w, h:B.h },
        cutter:Engine.placeAsset('bambu-lab-x1-carbon', { x:16 - B.w / 4, y:12 }),
        shelf:Engine.placeAsset('shelving-unit-48x24', { x:16 + B.w / 4, y:12 - B.h / 4 }),
        chair:Engine.placeAsset('task-chair', { x:16, y:12 + B.h / 2 + 0.9 }),
        loose:Engine.placeAsset('shop-stool', { x:24, y:3 }) };
      const d = id => allZoneDefs().find(x => x.id === id);
      d(out.shelf).level = 'above';
      PlanSync.sync({ render:false }); evaluate(); return out; });
    const probe = (page, chairId) => page.evaluate(chairId => { const du = stageDimsUnits(), d = allZoneDefs().find(x => x.id === chairId), st = chairSimState(d, state.zones[d.id], du.w, du.h);
      const G = CodeChecks._grid(), it = G.items.find(i => i.def.id === chairId);
      const k = (state.scale && state.scale.unit === 'm') ? 1 / 0.3048 : 1;
      const cx = st.seat ? st.seat.cx * k : it.cx, cy = st.seat ? st.seat.cy * k : it.cy;
      return { kind:st.kind, side:st.pairing && st.pairing.side, at:st.pairing && st.pairing.surface.id, seat:st.seat && [+(st.seat.hw * 2 * k).toFixed(2), +(st.seat.hh * 2 * k).toFixed(2)],
               blocks:G.block[Math.floor(cy / G.res) * G.cols + Math.floor(cx / G.res)] === 1 }; }, chairId);
    const c0 = await probe(page, ids.chair), l0 = await probe(page, ids.loose);
    const sh = await page.evaluate(({ shelf, bench }) => { const d = allZoneDefs().find(x => x.id === shelf), fp = simBlockerFootprint(d, state.zones[shelf], stageDimsUnits().w, stageDimsUnits().h, false, 0);
      return { empty:fp.aabb.x2 < fp.aabb.x1, overlap:state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes(shelf) && f.key.includes(bench)) }; }, ids);
    check('a shelf above the bench takes no floor and is no overlap', sh.empty && !sh.overlap, JSON.stringify(sh));
    check('a chair at the bench pairs with its front and is tucked (no floor) while idle; a loose stool blocks walking', c0.kind === 'tucked' && c0.side === 'front' && c0.at === ids.bench && !c0.blocks && l0.kind === 'loose' && l0.blocks,
      JSON.stringify({ c0, l0 }));
    await page.evaluate(id => { state.zones[id].activeUse = true; PlanSync.sync({ render:false }); evaluate(); }, ids.bench);
    const c1 = await probe(page, ids.chair);
    await page.evaluate(id => { state.zones[id].activeUse = false; state.workZoneMode = 'worst'; PlanSync.sync({ render:false }); evaluate(); }, ids.bench);
    const c2 = await probe(page, ids.chair);
    await page.evaluate(() => { state.workZoneMode = 'active'; PlanSync.sync({ render:false }); evaluate(); });
    check('in use (or worst case) the chair takes a seat zone of its width, 1–2 ft deep, at the table edge', c1.kind === 'seat' && c1.blocks && c2.kind === 'seat' && c2.blocks && c1.seat[1] >= 1 && c1.seat[1] <= 2,
      JSON.stringify({ c1, c2 }));
    // the chair's panel explains it, and the seat zone is drawn
    await page.evaluate(id => Engine.focus('element', id), ids.chair);
    const cp = await page.evaluate(() => ({ txt:(document.getElementById('eng-cPair') || { closest:() => null }).closest('.pf').textContent, tuck:(document.getElementById('eng-cTuck') || {}).checked, seat:!!document.querySelector('.eng-seat') }));
    await shot(page.locator('#eng-props'), 'chair-seat-panel.png', 'A chair\'s Seat panel: at the workbench (front), tucked when idle, a seat zone in use');
    // where a chair sits shows up front: a chip, a link line on the plan, Select the table →; the table lists its chairs; Layers › Chair seats
    const ln = await page.evaluate(() => ({ chip:[...document.querySelectorAll('#eng-props .eng-chip')].map(c => c.textContent).find(t => /🪑/.test(t)) || '', line:document.querySelectorAll('#engineRoot .eng-clink').length }));
    await page.click('#eng-cTable');
    const ln2 = await page.evaluate(() => ({ sel:Engine._M.sel && Engine._M.sel.id, chairs:[...document.querySelectorAll('#eng-props .eng-chairs .eng-mem-row')].map(b => b.textContent) }));
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.setLayer('seats', true); });
    const ln3 = await page.evaluate(() => ({ links:document.querySelectorAll('#engineRoot .eng-clink').length, loose:document.querySelectorAll('#engineRoot .eng-closse').length }));
    await shot(page.locator('#engineRoot .eng-canvas'), 'chair-seats-layer.png', 'Layers › Chair seats: each chair linked to its table edge; a loose stool ringed in amber');
    await page.evaluate(() => Engine.setLayer('seats', false));
    check('a chair shows the table it sits at (chip, link line, Select the table →); the table lists its chairs; the Chair seats layer links every chair and rings loose ones',
      /🪑 at Workbench.*front/.test(ln.chip) && ln.line === 1 && ln2.sel === ids.bench && ln2.chairs.length === 1 && /Task chair/i.test(ln2.chairs[0]) && ln3.links === 1 && ln3.loose === 1,
      JSON.stringify({ ln, ln2, ln3 }));
    await page.evaluate(id => Engine.focus('element', id), ids.chair);
    // a cabinet under the bench on that side keeps the chair out
    const cab = await page.evaluate(({ bench, B }) => { const id = Engine.placeAsset('storage-cabinet', { x:16, y:12 + B.h / 4 }); allZoneDefs().find(x => x.id === id).level = 'under'; PlanSync.sync({ render:false }); evaluate();
      return { id, overlap:state.flags.some(f => /^overlap-/.test(f.key) && f.key.includes(id) && f.key.includes(bench)) }; }, ids);
    const c3 = await probe(page, ids.chair);
    await page.evaluate(id => { Engine._M.sel = { kind:'element', id }; Engine._M.selSet = [Engine._M.sel]; Engine.render(); }, ids.chair);
    const cp2 = await page.evaluate(() => (document.getElementById('eng-cPair') || { closest:() => null }).closest('.pf').textContent);
    await page.evaluate(id => { PlanSync.removeElement(id); PlanSync.sync({ render:false }); evaluate(); }, cab.id);
    check('the chair panel says where it sits; a cabinet under that side (no overlap) means it can\'t tuck', /Workbench/.test(cp.txt) && /tucked/i.test(cp.txt) && cp.tuck && cp.seat && !cab.overlap && c3.kind === 'seat' && c3.blocks && /can't tuck/.test(cp2),
      JSON.stringify({ cp:cp.txt.slice(0, 200), c3, cab, cp2:cp2.slice(0, 160) }));
    // make a workstation from the bench, shelf and chair (the cutter on the bench comes along)
    await page.evaluate(i => { const M = Engine._M; M.selSet = [i.bench, i.shelf, i.chair].map(id => ({ kind:'element', id })); M.sel = null; Engine.render(); }, ids);
    await page.fill('#eng-wsName', 'Sticker production bench');
    await page.click('#eng-wsMake');
    const w1 = await page.evaluate(i => { const ws = Workstations.of(i.bench); return ws && { anchor:ws.anchor, n:Workstations.members(ws).length, cutter:!!Workstations.of(i.cutter), name:Workstations.typeOf(ws).name }; }, ids);
    await page.evaluate(() => Engine.fitView());
    await shot(page.locator('#engineRoot'), 'workstation.png', 'A workstation: workbench (anchor), cutter on it, shelf above, chair at the front');
    check('Make a workstation: the bench is the anchor; what is on it joins', w1 && w1.anchor === ids.bench && w1.n === 4 && w1.cutter && w1.name === 'Sticker production bench', JSON.stringify(w1));
    // the Add drawer's equipment list shows the station as one row that opens into its items
    const wsRow = await page.evaluate(() => { const M = Engine._M; M.palTab = 'project'; M.eqMode = 'all'; M.eqQ = 'e'; M.sel = null; M.selSet = []; Engine.render();
      const r = document.querySelector('#eng-drawer [data-eqws]'); if(!r) return { row:null }; r.click();
      const items = [...document.querySelectorAll('#eng-drawer .eng-eq-row:not(.eng-eq-ws)')].map(b => b.textContent.replace(/\s+/g, ' ').trim());
      M.eqQ = ''; return { row:r.textContent.replace(/\s+/g, ' ').trim(), items }; });
    await page.evaluate(() => Engine.render());
    check('the editor\'s equipment list shows a workstation as one row (⬡, its items inside)', /Sticker production bench/.test(wsRow.row || '') && /\d items/.test(wsRow.row) && wsRow.items.some(t => /Workbench.*🪑 1 chair/.test(t)),
      JSON.stringify(wsRow));
    // clicking an item selects the whole station: the station's own panel (its items listed)
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView(); });
    { const be = await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id), v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
        return { x:r.left + v.panX + (e.x - e.w / 2 + 0.3) * v.PPF * v.zoom, y:r.top + v.panY + (e.y + e.h / 2 - 0.25) * v.PPF * v.zoom }; }, ids.bench);
      await page.mouse.click(be.x, be.y); await page.waitForTimeout(100);
      const sp = await page.evaluate(() => ({ st:Engine.stationSel(), kicker:(document.querySelector('#engineRoot .eng-ws-kicker') || {}).textContent || '', items:document.querySelectorAll('#engineRoot [data-wsitem]').length }));
      await shot(page.locator('#engineRoot .fpb-props'), 'workstation-panel.png', 'Clicking any item of a workstation selects the station: its own panel, its items listed');
      await page.mouse.click(be.x, be.y); await page.waitForTimeout(60); await page.mouse.click(be.x, be.y); await page.waitForTimeout(100);
      const ip = await page.evaluate(() => ({ st:Engine.stationSel(), sel:Engine._M.sel && Engine._M.sel.id, crumb:(document.getElementById('eng-wsSel') || {}).textContent || '' }));
      await page.keyboard.press('Escape'); await page.waitForTimeout(60);
      const up = await page.evaluate(() => Engine.stationSel());
      check('a click on a station item selects the whole station (station panel, its 4 items); a double-click goes into one item (breadcrumb back); Esc goes back up',
        !!sp.st && /Workstation/.test(sp.kicker) && sp.items === 4 && !ip.st && ip.sel === ids.bench && /Sticker production bench/.test(ip.crumb) && up === sp.st, JSON.stringify({ sp, ip, up })); }
    // duplicate the station
    await page.evaluate(id => Engine.selectStation(Workstations.of(id).id), ids.bench);
    await page.click('#eng-wsDup');
    const w2 = await page.evaluate(i => { const ws = Workstations.of(i.bench), st = Workstations.stations(ws.type), o = st.find(x => x !== ws);
      const rel = (s, slot) => { const a = Engine._M.elements.find(e => e.id === s.anchor), m = Workstations.members(s).find(d => d.ws.slot === slot), e = Engine._M.elements.find(x => x.id === m.id); return [+(e.x - a.x).toFixed(2), +(e.y - a.y).toFixed(2)]; };
      const slot = allZoneDefs().find(d => d.id === i.cutter).ws.slot;
      return { n:st.length, m2:o && Workstations.members(o).length, same:o && JSON.stringify(rel(ws, slot)) === JSON.stringify(rel(o, slot)), other:o && o.anchor, levels:o && Workstations.members(o).map(d => d.level || '').sort().join() }; }, ids);
    check('Duplicate it: a second station of the same kind with the same arrangement (shelf still above)', w2.n === 2 && w2.m2 === 4 && w2.same && /above/.test(w2.levels), JSON.stringify(w2));
    // move the cutter on station 1 → the cutter on station 2 moves the same way
    const toScreen = async (x, y) => page.evaluate(([x, y]) => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect();
      return { x:r.left + v.panX + x * v.PPF * v.zoom, y:r.top + v.panY + y * v.PPF * v.zoom }; }, [x, y]);
    await page.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.fitView(); });
    const cu = await page.evaluate(id => { const e = Engine._M.elements.find(x => x.id === id); return [e.x, e.y]; }, ids.cutter);
    { const a = await toScreen(cu[0], cu[1]), b = await toScreen(cu[0] + 1.5, cu[1]);
      await page.mouse.dblclick(a.x, a.y); await page.waitForTimeout(100);   // into the station: the cutter alone
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:6 }); await page.mouse.up(); }
    const w3 = await page.evaluate(i => { const ws = Workstations.of(i.bench), o = Workstations.stations(ws.type).find(x => x !== ws), slot = allZoneDefs().find(d => d.id === i.cutter).ws.slot;
      const rel = s => { const a = Engine._M.elements.find(e => e.id === s.anchor), m = Workstations.members(s).find(d => d.ws.slot === slot), e = Engine._M.elements.find(x => x.id === m.id); return +(e.x - a.x).toFixed(2); };
      return { r1:rel(ws), r2:rel(o) }; }, ids);
    check('changes apply to all copies: moving the cutter on one bench moves it on the other', Math.abs(w3.r1 - w3.r2) < 0.02 && Math.abs(w3.r1 - (cu[0] + 1.5 - 16)) < 0.3, JSON.stringify({ w3, cu }));
    // drag the copy's bench: its station comes along
    const o0 = await page.evaluate(i => { const ws = Workstations.of(i.bench), o = Workstations.stations(ws.type).find(x => x !== ws); const p = id => { const e = Engine._M.elements.find(x => x.id === id); return [e.x, e.y]; };
      return { anchor:o.anchor, a:p(o.anchor), m:Workstations.members(o).map(d => [d.id, p(d.id)]) }; }, ids);
    { const a = await toScreen(o0.a[0] - ids.B.w / 2 + 0.3, o0.a[1] + ids.B.h / 2 - 0.25), b = await toScreen(o0.a[0] - ids.B.w / 2 + 0.3, o0.a[1] + ids.B.h / 2 + 5.75);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps:8 }); await page.mouse.up(); }
    const o1 = await page.evaluate(o0 => { const p = id => { const e = Engine._M.elements.find(x => x.id === id); return [e.x, e.y]; }; return o0.m.map(([id, q]) => +(p(id)[1] - q[1]).toFixed(2)); }, o0);
    check('dragging a station\'s anchor moves the whole station', o1.every(v => Math.abs(v - o1[0]) < 0.05) && o1[0] > 4, JSON.stringify(o1));
    // the Equipment page lists it as one kind of workstation, ×2
    const eq = await page.evaluate(() => { closeLayoutEngine(); Projects.go('equipment'); return true; });
    await page.waitForTimeout(500);
    const row = await page.evaluate(() => { const r = [...document.querySelectorAll('.bq-row.ws')][0]; return r && { txt:r.textContent.replace(/\s+/g, ' '), qty:(r.querySelector('.bq-qty') || {}).textContent }; });
    if(row) await page.click('.bq-row.ws .bq-exp');
    await page.waitForTimeout(200);
    const rows2 = await page.evaluate(() => document.querySelectorAll('.bq-row.ws').length);
    await shot(page.locator('.bq-room').first(), 'workstation-list.png', 'Equipment: the workstation kind, ×2, opening into each station');
    check('Equipment: one row "Sticker production bench" ×2 that opens into the two stations', eq && row && /Sticker production bench/.test(row.txt) && row.qty === '2' && rows2 === 3, JSON.stringify({ row, rows2 }));
    // back in Edit plan: only this one → a variant; its changes stay with it
    await page.evaluate(() => openLayoutEngine()); await page.waitForTimeout(300);
    const v = await page.evaluate(i => { const ws = Workstations.of(i.bench), o = Workstations.stations(ws.type).find(x => x !== ws);
      Engine.focus('element', o.anchor); document.querySelector('#eng-wsApply [data-k="one"]').click();
      const slot = allZoneDefs().find(d => d.id === i.cutter).ws.slot, m = Workstations.members(o).find(d => d.ws.slot === slot), e = Engine._M.elements.find(x => x.id === m.id);
      e.x += 0.7; PlanSync.writeElement(e); Workstations.changed(m.id); Engine.reload();
      const rel = s => { const a = PlanSync.elements().find(x => x.id === s.anchor), mm = Workstations.members(s).find(d => d.ws.slot === slot), ee = PlanSync.elements().find(x => x.id === mm.id); return +(ee.x - a.x).toFixed(2); };
      return { types:new Set(Object.values(state.workstations).map(w => w.type)).size, r1:rel(ws), r2:rel(o), name:Workstations.typeOf(o).name }; }, ids);
    check('Only this one makes the copy a variant: its changes no longer reach the original', v.types === 2 && Math.abs(v.r2 - v.r1 - 0.7) < 0.05 && /variant/.test(v.name), JSON.stringify(v));
    // rejoin the variant, then delete the shelf from one station: the copy loses it too (Ctrl+Z brings both back)
    await page.evaluate(i => { const ws = Workstations.of(i.bench), o = Object.values(state.workstations).find(w => w !== ws);
      Workstations.joinType(o, ws.type); Engine.reload(); Engine.focus('element', i.shelf); }, ids);
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    const live = () => page.evaluate(i => Workstations.stations(Workstations.of(i.bench).type).map(s => Workstations.members(s).filter(d => state.zones[d.id] && state.zones[d.id].included !== false).length), ids);
    const d0 = await live();
    await page.keyboard.press('Delete'); await page.waitForTimeout(100);
    const d1 = await live();
    await page.keyboard.press('Control+z'); await page.waitForTimeout(100);
    const d2 = await live();
    check('deleting the shelf from one station removes it from the copy; Ctrl+Z restores both', JSON.stringify(d0) === '[4,4]' && JSON.stringify(d1) === '[3,3]' && JSON.stringify(d2) === '[4,4]', JSON.stringify({ d0, d1, d2 }));
    // the project file carries the stations, levels and chair settings
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportProject())]);
    const file = readFileSync(await dl.path(), 'utf8'), PF = join(OUT, 'workstations.project.json'); writeFileSync(PF, file || '{}');
    await context.close();
    const s2 = await freshPage('workstations-reopen');
    await importProjectFile(s2.page, PF);
    const re = await s2.page.evaluate(() => { const st = Object.values(state.workstations || {}); const t = st[0] && state.wsTypes[st[0].type];
      return { n:st.length, name:t && t.name, members:st.map(w => Workstations.members(w).length), above:allZoneDefsAll().filter(d => d.level === 'above').length }; });
    check('export and import keep the workstations (name, members) and the shelf above', re.n === 2 && re.name === 'Sticker production bench' && re.members.join() === '4,4' && re.above === 2, JSON.stringify(re));
    // save the station to My library, then place the whole station from the Library tab
    const P2 = s2.page;
    await P2.evaluate(() => openLayoutEngine()); await P2.waitForTimeout(300);
    await P2.evaluate(() => { const w = Object.values(state.workstations)[0]; Engine.focus('station', w.id); });
    await P2.click('#eng-wsMore'); await P2.click('#eng-wsMine');
    const k1 = await P2.evaluate(() => { const k = AssetLibrary.myLibrary().kits[0], w = Object.values(state.workstations)[0];
      return k && { id:k.id, label:k.label, n:k.members.length, refs:k.members.filter(m => m.ref).length, above:k.members.filter(m => m.level === 'above').length, pairSlot:k.members.filter(m => m.chair && m.chair.pairSlot).length,
                    link:Workstations.typeOf(w).kit, flash:(document.querySelector('.eng-flash') || {}).textContent || '' }; });
    check('Save to My library: the station becomes a workstation kit (its items as library references, the shelf above)', k1 && k1.label === 'Sticker production bench' && k1.n === 4 && k1.refs === 4 && k1.above === 1 && k1.link && k1.link.id === k1.id,
      JSON.stringify(k1));
    await P2.evaluate(() => { Engine._M.sel = null; Engine._M.selSet = []; Engine.showLibrary(); Engine.fitView(); }); await P2.waitForTimeout(300);
    await P2.click('[data-kit]');
    const at = await P2.evaluate(() => { const v = Engine.viewport(), r = document.getElementById('eng-paper').getBoundingClientRect(); return { x:r.left + v.panX + 30 * v.PPF * v.zoom, y:r.top + v.panY + 8 * v.PPF * v.zoom }; });
    await P2.mouse.click(at.x, at.y); await P2.keyboard.press('Escape');
    const k2 = await P2.evaluate(() => { const st = Object.values(state.workstations), types = new Set(st.map(w => w.type)), nw = st[st.length - 1], mem = Workstations.members(nw);
      const ch = mem.find(d => d.subtype === 'chair'), an = PlanSync.elements().find(e => e.id === nw.anchor), du = stageDimsUnits();
      const pr = ch && chairSimState(ch, state.zones[ch.id], du.w, du.h);
      return { n:st.length, types:types.size, mem:mem.length, above:mem.filter(d => d.level === 'above').length, at:an && [+an.x.toFixed(1), +an.y.toFixed(1)], pair:pr && pr.pairing && pr.pairing.surface.id === nw.anchor, std:mem.every(d => d.library && d.library.library === AssetLibrary.STD_NAME) }; });
    await P2.evaluate(() => Engine.fitView());
    await shot(P2.locator('#engineRoot'), 'workstation-kit-placed.png', 'A third bench placed in one click from My library → Workstations');
    check('Placing the kit makes a third station of the same kind: 4 items, the shelf above, the chair at its own bench, the items still standard', k2.n === 3 && k2.types === 1 && k2.mem === 4 && k2.above === 1 && k2.pair && k2.std && Math.abs(k2.at[0] - 30) < 1,
      JSON.stringify(k2));
    // add it to the standard library (written to the test copy of library/assets)
    await P2.evaluate(() => { const w = Object.values(state.workstations)[0]; Engine.focus('station', w.id); });
    await P2.click('#eng-wsMore'); await P2.click('#eng-wsStd'); await P2.waitForTimeout(1500);
    const kp = join(LIB_COPY, 'workstations', 'sticker-production-bench.json');
    const kf = existsSync(kp) ? JSON.parse(readFileSync(kp, 'utf8')) : {}, kidx = JSON.parse(readFileSync(join(LIB_COPY, 'index.json'), 'utf8'));
    check('Add to standard library writes library/assets/workstations/<id>.json (version 1, members by id) and the index lists it', kf.kind === 'space-kit' && kf.rev === 1 && kf.members && kf.members.every(m => m.ref && !m.asset) && kidx.files.includes('workstations/sticker-production-bench.json'),
      JSON.stringify({ kind:kf.kind, rev:kf.rev, n:kf.members && kf.members.length, files:kidx.files.filter(f => f.startsWith('workstations/')) }));
    await s2.context.close();
    // a fresh browser sees the standard kit and can place it (this server serves the real
    // library/assets; the test copy it wrote to is served here instead)
    const s3 = await freshPage('workstation-kit');
    await s3.context.route(/\/library\/assets\/.+\.json$/, (route, req) => { const rel = new URL(req.url()).pathname.split('/library/assets/')[1];
      route.fulfill({ status:200, contentType:'application/json', body:readFileSync(join(LIB_COPY, ...rel.split('/')), 'utf8') }); });
    await s3.page.reload(); await s3.page.waitForFunction(() => typeof applyProject === 'function' && window.AssetLibrary);
    const k3 = await s3.page.evaluate(async () => { await AssetLibrary.loadStarter(); openLayoutEngine(); const k = AssetLibrary.findStandardKit('sticker-production-bench');
      const r = k && Workstations.placeKit(k, { x:10, y:10 }); PlanSync.sync({ render:false });
      await new Promise(res => setTimeout(res, 50)); location.hash = '#/library'; await new Promise(res => setTimeout(res, 400));
      return { found:!!k, made:r && r.made.length, missing:r && r.missing.length, page:/Workstations/.test(document.body.textContent) && /Sticker production bench/.test(document.body.textContent) }; });
    check('A fresh browser finds it in the standard library, places all 4 items, and the Library page lists it under Workstations', k3.found && k3.made === 4 && k3.missing === 0 && k3.page, JSON.stringify(k3));
    await s3.context.close();
  }

  /* ======================= AD. Contributing to the standard library ======================= */
  {
    section('AD. Contributing to the standard library', 'Library → Contribute: tick items made in this project and standard items whose values changed here, pick a category, add a source link, download one .zip with each file in its category folder, and copy the pull request text for the upload on GitHub.');
    const { context, page } = await freshPage('contribute');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(async () => { await AssetLibrary.loadStarter(); const d = AssetLibrary.addToProject(AssetLibrary.findStandard('drill-press'));
      d.risk = 5; d.dba_active = 95; d.library.make = 'Acme'; d.library.model = 'DP-17'; AssetLibrary.addToProject(AssetLibrary.findStandard('bandsaw')); saveAppState(); location.hash = '#/contribute'; });
    await page.waitForSelector('.ctt');
    const c0 = await page.evaluate(() => Contribute.candidates().map(r => `${r.kind}:${r.label}:${r.fields.join('|')}`));
    const row = t => page.locator('.ctt .al-tr', { hasText:t });
    await row('Table Saw').locator('[data-sel]').check(); await row('Drill Press (floor)').locator('[data-sel]').check();
    const blocked = await page.evaluate(() => ({ dis:document.getElementById('ctDl').disabled, warn:/Pick a category/.test(document.querySelector('.ctt').textContent) }));
    await row('Table Saw').locator('[data-cat]').selectOption('wood');
    await row('Drill Press (floor)').locator('[data-src]').fill('https://example.com/dp-17-datasheet.pdf'); await row('Drill Press (floor)').locator('[data-src]').press('Tab');
    await page.fill('#ctName', 'Test Person'); await page.fill('#ctSpace', 'Test Lab');
    await shot(page.locator('#pvRoot'), 'contribute.png', 'Contribute: tick items, download one .zip, upload its folders on GitHub, paste the pull request text');
    const pr = await page.inputValue('#ctPr'), up = await page.getAttribute('.ct-steps a', 'href');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ctDl')]);
    const zp = join(OUT, 'contribution.zip'); await dl.saveAs(zp);
    let files = {}; try { files = JSON.parse(execFileSync('python', ['-I', '-c', 'import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); z.testzip(); print(json.dumps({n: json.loads(z.read(n)) for n in z.namelist()}))', zp], { encoding:'utf8' })); } catch(e){ files = { error:String(e.message).slice(0, 200) }; }
    const names = Object.keys(files), ts = names.find(n => /^wood\/table-saw(-\d+)?\.json$/.test(n)), dpf = files['wood/drill-press.json'] || {}, tsf = files[ts] || {};
    const stdDp = JSON.parse(readFileSync(join(ROOT, '..', 'standard-library', 'assets', 'wood', 'drill-press.json'), 'utf8'));
    check('Contribute lists items made here and changed standard items (a make and model given to a generic item is not a change); the unchanged band saw is not listed',
      c0.some(x => /^new:Table Saw:/.test(x)) && c0.includes('edit:Drill Press (floor):Noise|Risk') && !c0.some(x => /Bandsaw \(/.test(x) && /^edit/.test(x)), JSON.stringify(c0));
    check('a new item needs a category before the download', blocked.dis && blocked.warn, JSON.stringify(blocked));
    check('the .zip holds one file per ticked item in its category folder: the new one without history, the changed one on the version it is based on, with its source link and no brand',
      names.length === 2 && ts && tsf.kind === 'space-asset' && tsf.category === 'wood' && tsf.label === 'Table Saw' && !tsf.history && tsf.rev === 1 &&
      dpf.rev === (stdDp.rev || 1) && dpf.risk === 5 && dpf.noiseDba === 95 && dpf.label === stdDp.label && !dpf.make && dpf.sources.includes('https://example.com/dp-17-datasheet.pdf') && dpf.history.length === stdDp.history.length &&
      JSON.stringify(dpf.footprint) === JSON.stringify(stdDp.footprint) && dpf.widthFt === stdDp.widthFt,
      JSON.stringify({ names, tsf:{ rev:tsf.rev, cat:tsf.category, h:tsf.history }, dpf:{ rev:dpf.rev, risk:dpf.risk, n:dpf.noiseDba, make:dpf.make, src:dpf.sources }, err:files.error }));
    // the downloaded files, uploaded as they are, pass the GitHub pull request check (tools/library_pr_check.mjs)
    let ci = { problems:['not run'] };
    try {
      const { runCheck } = await import(new URL('../tools/library_pr_check.mjs', import.meta.url).href);
      const repo = join(OUT, 'contribution-repo'); rmSync(repo, { recursive:true, force:true });
      const g = (...a) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd:repo, encoding:'utf8', stdio:['ignore', 'pipe', 'ignore'] });
      cpSync(join(ROOT, '..', 'standard-library'), join(repo, 'standard-library'), { recursive:true });
      g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-q', '-m', 'library'); g('checkout', '-q', '-b', 'upload');
      for(const [n, o] of Object.entries(files)){ const f = join(repo, 'standard-library', 'assets', ...n.split('/')); mkdirSync(dirname(f), { recursive:true }); writeFileSync(f, JSON.stringify(o, null, 2) + '\n'); }
      g('add', '-A'); g('commit', '-q', '-m', 'upload');
      const r = runCheck({ base:'main', head:'upload', contribution:true, body:pr, root:repo });
      ci = { problems:r.problems.map(p => p.file + ': ' + p.msg), fields:(r.items.find(i => i.id === 'drill-press') || {}).fields };
      rmSync(repo, { recursive:true, force:true });
    } catch(e){ ci = { problems:['error: ' + String(e.message).slice(0, 200)] }; }
    check('the downloaded files pass the GitHub check as they are, and only the changed values (noise, risk) and the source show as changes',
      ci.problems.length === 0 && ci.fields && ci.fields.map(f => f.field).sort().join() === 'noiseDba,risk,sources', JSON.stringify(ci));
    check('the pull request text names each item and the licence; the upload link opens the library folder on GitHub',
      /from Test Lab/.test(pr) && /New: Table Saw \(wood\//.test(pr) && /Changed: Drill Press \(floor\) \(wood\/drill-press\.json\), based on version \d+; Noise, Risk/.test(pr) && /CC BY 4\.0/.test(pr) &&
      up === 'https://github.com/raha2019/SPACE/upload/main/standard-library/assets', JSON.stringify({ pr, up }));
    await context.close();
  }

  /* ======================= T. Several floor plans in one project ======================= */
  {
    section('T. Floor plans', 'A project whose rooms are not next to each other: each floor plan has its own image, scale, walls and rooms, and is edited and scored on its own. The equipment list, layout alternatives and project file cover all of them. Here: the two-room engine demo (no image) plus a "Metal shop" floor plan with its own imported, calibrated image.');
    const { context, page } = await freshPage('floorplans');
    const answer = v => page.once('dialog', d => d.accept(v));
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    const t0 = await page.evaluate(() => ({ n:Plans.list().length, multi:Plans.multi(), bar:document.querySelectorAll('#planBar .fp-tab').length, els:PlanSync.elements().length }));
    check('a project starts with one floor plan (bar shown, nothing filtered)', t0.n === 1 && !t0.multi && t0.bar === 1 && t0.els === 8, JSON.stringify(t0));
    const first = await page.evaluate(() => Plans.activeId());
    // add a floor plan from the bar: name it, decline the image prompt, then import its image from the bar's menu
    // two dialogs: the name (prompt), then "import an image now?" (confirm: not now)
    let nDlg = 0; const onDlg = d => { nDlg++; if(d.type() === 'prompt') d.accept('Metal shop'); else d.dismiss(); if(nDlg >= 2) page.off('dialog', onDlg); };
    page.on('dialog', onDlg);
    await page.click('#fpAddBtn');
    await page.waitForFunction(() => Plans.list().length === 2);
    const t1 = await page.evaluate(() => ({ name:Plans.active().name, els:PlanSync.elements().length, walls:(state.engineModel.walls || []).length, img:!!state.imports.floorPlan, toPlace:Boe.items().length }));
    check('new floor plan: shown, empty, no image; the other plan\'s tools are not on it', t1.name === 'Metal shop' && t1.els === 0 && t1.walls === 0 && !t1.img && t1.toPlace === 8, JSON.stringify(t1));
    await page.click('#fpMoreBtn');
    await page.locator('[data-fpact="image"]').click().catch(() => {});
    await page.setInputFiles('#importImageInput', join(TC, 'hub', 'imports_2026-05-23-17-45-54__floorplan.jpg'));
    await page.waitForSelector('#calConfirm', { state:'visible', timeout:5000 });
    const wrap = await page.locator('#calCanvasWrap').boundingBox();
    await page.mouse.click(wrap.x + wrap.width * 0.2, wrap.y + wrap.height * 0.5);
    await page.mouse.click(wrap.x + wrap.width * 0.7, wrap.y + wrap.height * 0.5);
    await page.fill('#calDistance', '60'); await page.selectOption('#calUnit', 'ft');
    await page.click('#calConfirm');
    await page.waitForFunction(() => !!(state.imports.floorPlan && state.scale && state.scale.pxPerUnit));
    // draw the Metal shop room (40 × 30 ft) and list a welder and a grinder in it
    await page.evaluate(() => {
      Engine.setModel({ nodes:{ M1:{x:20,y:20}, M2:{x:60,y:20}, M3:{x:60,y:50}, M4:{x:20,y:50} },
        walls:[{id:'mw1',a:'M1',b:'M2',thick:0.5},{id:'mw2',a:'M2',b:'M3',thick:0.5},{id:'mw3',a:'M3',b:'M4',thick:0.5},{id:'mw4',a:'M4',b:'M1',thick:0.5}],
        openings:[{ id:'mdoor', wall:'mw3', t:0.5, w:3, kind:'door', style:'single', side:1, hinge:0, exit:true }],
        rooms:[{ id:'mroom', nodes:['M1','M2','M3','M4'], name:'Metal shop' }] });
      PlanSync.sync({ render:false });
      const lr = Boe.addRoom('Metal shop', { planRoom:'mroom' });
      Boe.addCustom('MIG welder', lr.id, { w:3, h:2 }); Boe.addCustom('Bench grinder', lr.id, { w:2, h:2 });
      Boe.autoPlace(lr.id); evaluate(); render(); Plans.renderPicker();
    });
    const t2 = await page.evaluate(() => { const ids = Boe.items().filter(d => /MIG|grinder/i.test(d.label)).map(d => d.id);
      return { metal:Plans.activeId(), plans:ids.map(id => state.zones[id].plan), st:ids.map(id => Boe.status(Boe.defById(id)).state), els:PlanSync.elements().length,
               bg:/data:image/.test(document.getElementById('stage').style.backgroundImage) }; });
    check('Metal shop: its own calibrated image; items placed there stand on that floor plan', t2.bg && t2.els === 2 && t2.plans.every(p => p === t2.metal) && t2.st.every(s => s === 'placed'), JSON.stringify(t2));
    await shot(page.locator('.stage-card'), 'floorplans-metal.png', 'The Metal shop floor plan: its own image and room; the bar above switches floor plans');
    // on an image, a long item turned 90° is kept on the image by its turned extent (a 10 × 0.3 ft TV
    // turned to stand along a wall 1.5 ft from the image's edge stays there; it was pushed 5 ft in)
    const t2b = await page.evaluate(() => { const id = Boe.items().find(d => /grinder/i.test(d.label)).id, fr = PlanSync.frame();
      const orig = Object.assign({}, PlanSync.elements().find(x => x.id === id));
      const e = { id, x:fr.ox + 1.5, y:fr.oy + 20, w:10, h:0.3, rot:90 }; PlanSync.writeElement(e);
      const back = PlanSync.elements().find(x => x.id === id), dx = +(back.x - fr.ox).toFixed(3);
      const e2 = { id, x:fr.ox + 1.5, y:fr.oy + 20, w:10, h:0.3, rot:0 }; PlanSync.writeElement(e2);
      PlanSync.writeElement(orig); evaluate();
      return { mode:fr.mode, dx, unturned:+(e2.x - fr.ox).toFixed(3) }; });
    check('on a floor-plan image, a 10-ft item turned 90° can stand 1.5 ft from the image edge (kept on it by its turned size)', t2b.mode === 'image' && Math.abs(t2b.dx - 1.5) < 0.01 && Math.abs(t2b.unturned - 5) < 0.01, JSON.stringify(t2b));
    // back to the first floor plan
    await page.locator(`.fp-tab[data-fp="${first}"]`).click();
    const t3 = await page.evaluate(() => ({ els:PlanSync.elements().length, walls:state.engineModel.walls.length, img:!!state.imports.floorPlan, bg:document.getElementById('stage').style.backgroundImage,
      frame:PlanSync.frame(), welder:Boe.status(Boe.items().find(d => /MIG/.test(d.label))) }));
    check('first floor plan again: its 8 tools, walls and frame, no image; the welder still stands in the Metal shop', t3.els === 8 && t3.walls === 8 && !t3.img && !/data:image/.test(t3.bg) &&
      t3.frame.wFt === 58 && t3.frame.hFt === 30 && t3.welder.state === 'placed' && t3.welder.where === 'Metal shop', JSON.stringify({ ...t3, welder:t3.welder.where }));
    const eg = await page.evaluate(() => { runSingleSim('egress'); return _simResultCache.egress.exitCap.exitCount; });
    check('the sims run on the floor plan shown (first plan: its 2 exits)', eg === 2, String(eg));
    // scores per floor plan + project
    await page.click('#fpScoreAll');
    const t4 = await page.evaluate(() => ({ s:Plans.list().map(e => Plans.scoreOf(e.id)), p:Plans.projectScore(), txt:document.getElementById('planBar').innerText.replace(/\s+/g, ' ') }));
    check('Facility ↻ (was Score all): a score per floor plan and a facility score', t4.s.every(r => r && Number.isFinite(r.score)) && t4.p && Number.isFinite(t4.p.score) && /Facility \d+/.test(t4.txt), JSON.stringify(t4));
    await shot(page.locator('#planBar'), 'floorplans-bar.png', 'Floor plans with their scores, and the project score');
    // the equipment list links rooms on every floor plan
    await page.evaluate(() => { location.hash = '#/equipment'; });
    await page.waitForFunction(() => document.querySelector('.bq-room'));
    const lr = await page.evaluate(() => Boe.rooms().find(r => r.name === 'Metal shop').id);
    const pill = await page.locator(`.bq-room[data-room="${lr}"] .bq-pill`).innerText();
    await page.locator(`.bq-room[data-room="${lr}"] .bq-pill`).click();
    const menu = await page.evaluate(() => [...document.querySelectorAll('#pvMenu .pv-menu-h, #pvMenu button')].map(b => b.innerText.trim()).filter(Boolean));
    check('Equipment: the room pill names its floor plan; the link menu groups drawn rooms by floor plan', /Metal shop/.test(pill) && menu.some(t => /Floor plan: Metal shop/i.test(t)) && menu.some(t => /Floor plan: /i.test(t) && !/Metal/i.test(t)), JSON.stringify({ pill, menu }));
    await page.keyboard.press('Escape');
    await shot(page.locator('#pvRoot'), 'floorplans-equipment.png', 'Equipment page: list rooms on both floor plans');
    // a layout alternative can put an item on a different floor plan
    await page.evaluate(() => { location.hash = '#/layout'; });
    const nAlts = await page.evaluate(() => Object.keys(PRESETS).length);
    await page.click('#addAltBtn'); await page.fill('#newCfgName', 'Welder upstairs'); await page.click('#newCfgCreate');
    await page.waitForFunction(n => Object.keys(PRESETS).length === n + 1, nAlts);
    const alt = await page.evaluate(first => { const w = Boe.items().find(d => /MIG/.test(d.label));
      if(Plans.activeId() !== first) Plans.switchTo(first);
      Boe.takeOff(w.id); PlanSync.placeDef(w.id, { x:10, y:10 }, { w:3, h:2 }); evaluate();
      const inAlt = Plans.planOf(w.id); loadPreset('current'); rebuildTabs(); const inCur = Plans.planOf(w.id); return { inAlt, inCur, first }; }, first);
    check('alternatives keep their own floor plan per item (welder: first plan in the new alternative, Metal shop in the current one)', alt.inAlt === alt.first && alt.inCur !== alt.first && alt.inCur, JSON.stringify(alt));
    // export → import round trip (one file, both images and plans inside)
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportProject())]);
    const file = join(OUT, 'floorplans.project.json'); await dl.saveAs(file);
    const pj = JSON.parse(readFileSync(file, 'utf8'));
    const metalOut = pj.plans && pj.plans.list.find(p => p.name === 'Metal shop');
    check('export: one file with both floor plans, the Metal shop image embedded', pj.plans && pj.plans.list.length === 2 && metalOut && /^data:image/.test(metalOut.floorPlan.dataUrl) && metalOut.engineModel.rooms.length === 1 &&
      Object.values(pj.presets).filter(p => Object.values(p.zones).some(z => z.plan)).length >= 2, JSON.stringify({ n:pj.plans && pj.plans.list.length, img:!!(metalOut && metalOut.floorPlan.dataUrl) }));
    // persistence: reload keeps both floor plans; the put-away image comes back from IndexedDB
    await page.evaluate(() => saveAppStateNow());
    await page.waitForTimeout(1200);
    const bytes = await page.evaluate(() => localStorage.getItem('space.v1.app').length);
    await page.reload();
    await page.waitForFunction(() => typeof Plans !== 'undefined' && Plans.list().length === 2);
    await page.evaluate(() => Plans.switchTo(Plans.list().find(e => e.name === 'Metal shop').id));
    await page.waitForFunction(() => /data:image/.test(document.getElementById('stage').style.backgroundImage), null, { timeout:5000 });
    const t5 = await page.evaluate(() => ({ els:PlanSync.elements().length, rooms:Boe.planRooms().length }));
    check('reload: both floor plans kept (autosave small), the Metal shop image restored from IndexedDB', bytes < 200000 && t5.els === 2 && t5.rooms === 3, JSON.stringify({ bytes, ...t5 }));
    // Edit plan switches floor plans too
    await page.evaluate(() => openLayoutEngine());
    await page.waitForTimeout(300);
    const opts = await page.evaluate(() => [...document.querySelectorAll('#eng-planSel option')].map(o => o.textContent));
    await page.selectOption('#eng-planSel', first);
    const t6 = await page.evaluate(() => ({ walls:Engine.getModel().walls.length, active:Plans.activeId() }));
    check('Edit plan: a floor-plan picker; switching shows that plan\'s walls', opts.length === 3 && /New floor plan/.test(opts[2]) && t6.walls === 8 && t6.active === first, JSON.stringify({ opts, ...t6 }));
    // the top bar stays one row on a smaller screen; Image is where a floor plan's picture is added
    await page.setViewportSize({ width:1280, height:800 }); await page.waitForTimeout(150);
    await page.click('#eng-imgBtn');
    const tb = await page.evaluate(() => { const t = document.querySelector('#engineRoot .eng-top'); return { h:t.offsetHeight, fits:t.scrollWidth <= t.clientWidth + 1, pop:document.getElementById('eng-imgPop').innerText }; });
    check('Edit plan top bar: one row at 1280 px; Image menu imports this floor plan\'s image', tb.h <= 48 && tb.fits && /Import an image/.test(tb.pop), JSON.stringify(tb));
    await shot(page.locator('#engineRoot'), 'floorplans-engine.png', 'Edit plan at 1280 px: floor-plan picker and the Image menu');
    await page.setViewportSize({ width:1600, height:1000 });
    await page.keyboard.press('Escape');
    // Element Builder: "Edit existing" lists the selected room's elements (not the whole project)
    // work in the Wood Shop (select it), deselect, then open the builder from the panel
    await page.evaluate(() => { const wood = Boe.planRooms().find(r => r.name === 'Wood Shop'); Engine.focus('room', wood.id); });
    await page.keyboard.press('Escape'); await page.waitForTimeout(100);
    if(await page.locator('#eng-newElement').isVisible()) await page.click('#eng-newElement'); else await page.evaluate(() => openElementBuilder());
    const ch = await page.evaluate(() => ({ scope:document.getElementById('chooserScope').value, opts:document.getElementById('chooserScope').options.length,
      rows:[...document.querySelectorAll('#chooserExistingList .cli-label')].map(e => e.textContent), total:allZoneDefsAll().length }));
    check('Element Builder: Edit existing shows the selected room\'s elements (no walls, nothing from other rooms or floor plans)', /^room:/.test(ch.scope) && ch.rows.length === 4 &&
      ch.rows.every(t => /Saw|Bandsaw|Extinguisher|Eyewash/i.test(t)) && ch.opts >= 4, JSON.stringify(ch));
    await page.selectOption('#chooserScope', 'all');
    const nAll = await page.locator('#chooserExistingList .cli-label').count();
    // a custom shelf at any size
    await page.click('[data-choice="new-furniture"]');
    await page.click('#fuType [data-k="shelf"]');
    await page.fill('#fuW', '7'); await page.fill('#fuD', '1.75'); await page.fill('#fuQty', '2');
    await page.click('#fuCreate');
    const fu = await page.evaluate(() => { const ds = state.customElements.filter(d => d.elementClass === 'furniture' && /Shelf 7/.test(d.label));
      return { n:ds.length, sub:ds.map(d => d.subtype), size:ds.map(d => d.wReal + 'x' + d.hReal), surf:ds.every(isSurfaceDef), room:ds.map(d => (Boe.room(d.boeRoom) || {}).name), placing:Engine._M.placingDefId === (ds[0] && ds[0].id) }; });
    check('Table / shelf / storage: two 7 × 1.75 ft shelves, holding items, in the selected room\'s list; Edit plan places the first', nAll > 4 && fu.n === 2 && fu.sub.every(s => s === 'shelf') &&
      fu.size.every(s => s === '7x1.75') && fu.surf && fu.room.every(r => r === 'Wood Shop') && fu.placing, JSON.stringify({ nAll, ...fu }));
    await page.keyboard.press('Escape');
    await page.evaluate(() => closeLayoutEngine());
    await context.close();
    // the exported file opens in a fresh browser with everything in place
    {
      const { context, page } = await freshPage('floorplans-import');
      await importProjectFile(page, file);
      const t7 = await page.evaluate(() => { const metal = Plans.list().find(e => e.name === 'Metal shop');
        const r = { n:Plans.list().length, names:Plans.list().map(e => e.name), els:PlanSync.elements().length, items:Boe.items().length };
        Plans.switchTo(metal.id); r.metalEls = PlanSync.elements().length; r.img = !!(state.imports.floorPlan && state.imports.floorPlan.dataUrl); r.scale = !!(state.scale && state.scale.pxPerUnit); return r; });
      check('import: both floor plans, their elements, the Metal shop image and scale', t7.n === 2 && t7.els === 8 && t7.metalEls === 2 && t7.items === 10 && t7.img && t7.scale, JSON.stringify(t7));
      await context.close();
    }
  }

  /* ======================= AE. Layout report (PDF) and the equipment list's Duplicate ======================= */
  {
    section('AE. Layout report (PDF), Duplicate on the equipment list', 'testcase/engine-two-rooms with a bench, a printer on it, a chair, a saw and safety items. Report (PDF) from Edit plan and from the ··· menu; the PDF is checked byte by byte.');
    const { context, page } = await freshPage('report');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => openLayoutEngine()); await page.waitForTimeout(400);
    await page.evaluate(() => AssetLibrary.loadStarter()); await page.waitForTimeout(300);
    const ids = await page.evaluate(() => { const bench = Engine.placeAsset('workbench', { x:16, y:12 }), B = Engine._M.elements.find(e => e.id === bench);
      const o = { bench, pr:Engine.placeAsset('bambu-lab-x1-carbon', { x:16 - B.w / 4, y:12 }), chair:Engine.placeAsset('task-chair', { x:16, y:12 + B.h / 2 + 0.9 }),
        saw:Engine.placeAsset('sawstop-pcs-3hp-52', { x:8, y:8 }), ext:Engine.placeAsset('extinguisher-abc', { x:4, y:4 }) };
      PlanSync.sync({ render:false }); evaluate(); const M = Engine._M; M.sel = null; M.selSet = []; Engine.render(); return o; });
    // a PDF is well formed when its header, xref offsets, page count and trailer agree
    const pdfInfo = buf => { const t = buf.toString('latin1'), xi = t.lastIndexOf('startxref'), xref = +t.slice(xi + 9).trim().split(/\s/)[0];
      const rows = t.slice(xref).split('\n').slice(3).filter(l => / n $/.test(l)).map(l => +l.slice(0, 10));
      return { head:t.startsWith('%PDF-1.4'), eof:/%%EOF\s*$/.test(t), xrefOk:t.slice(xref, xref + 4) === 'xref' && rows.every((o, i) => t.startsWith(`${i + 1} 0 obj`, o)),
               pages:(t.match(/\/Type \/Page /g) || []).length, images:(t.match(/\/Subtype \/Image/g) || []).length,
               text:['Key findings', 'How the score was built', 'Issues', 'Getting out', 'Accessibility', 'Fire & first aid', 'Noise exposure', 'Fumes & ventilation', 'Work zones', 'Equipment list', 'Preliminary model estimate']
                 .filter(w => !t.includes(`(${w.replace(/[()\\]/g, m => '\\' + m)}`)) }; };
    const btn = await page.locator('#eng-report').count();
    await page.click('#eng-report');
    // the dialog lists the configurations (all ticked): keep only the one shown, as before
    const dlg0 = await page.evaluate(() => { const c = [...document.querySelectorAll('#reportDlg input[name="cfg"]')]; const r = { n:c.length, all:c.every(i => i.checked) };
      c.forEach(i => { i.checked = i.value === state.preset; }); const d = document.getElementById('reportDlg'); if(d) d.dispatchEvent(new Event('change')); return r; });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout:60000 }), dlg0.n ? page.click('#rpGo') : Promise.resolve()]);
    const f1 = join(OUT, 'layout-report.pdf'); await dl.saveAs(f1);
    const r1 = pdfInfo(readFileSync(f1)), last1 = await page.evaluate(() => Report._last);
    const hint = await page.evaluate(() => (document.querySelector('#eng-hint') || {}).innerText || '');
    check('Report (PDF) in Edit plan: a well-formed PDF with the score, issues, a page per heatmap (5 heatmap pictures + the plan), work zones and the equipment list',
      btn === 1 && (!dlg0.n || dlg0.all) && r1.head && r1.eof && r1.xrefOk && r1.pages === last1.pages && r1.pages >= 8 && r1.images === 6 && !r1.text.length && /\.pdf$/.test(dl.suggestedFilename()) && /Downloaded/.test(hint),
      JSON.stringify({ btn, dlg0, r1, last1, file:dl.suggestedFilename(), hint }));
    const br = await page.evaluate(() => ({ full:Brand.pdf(42, 750, 34, { part:'full' }), top:!!document.querySelector('.topbar .tb-brand svg[aria-label="SPACE"]'), ed:!!document.querySelector('.eng-top .logo svg'),
      icon:document.querySelector('link[rel=icon]').getAttribute('href') })), bt = readFileSync(f1).toString('latin1');
    check('branding: the logo is in the top bar and the editor, on the report cover, and the mark is in every page footer',
      br.top && br.ed && br.icon === 'brand/favicon.ico' && bt.includes(br.full) && bt.split('q 0.28571 0 0 -0.28571').length - 1 === r1.pages, JSON.stringify({ ...br, full:br.full.slice(0, 60) }));
    const after1 = await page.evaluate(() => ({ cc:!!document.querySelector('#eng-ccOpen'), simKind:Engine._M.simKind || null }));
    check('the editor still shows no heatmap afterwards, and "Full code checks…" is there', after1.cc && !after1.simKind, JSON.stringify(after1));

    // the equipment list: Duplicate, "not in a workstation", Make it a workstation
    await page.evaluate(() => closeLayoutEngine()); await page.evaluate(() => { location.hash = '#/equipment'; }); await page.waitForTimeout(500);
    const sub = await page.evaluate(() => (document.querySelector('.bq-row[data-surface]') || {}).innerText || '');
    const pills = await page.evaluate(() => document.querySelectorAll('.bq-row .src-tag:not(.ws)').length);
    const n0 = await page.evaluate(() => Boe.items().length);
    await page.click('.bq-row[data-surface] .bq-more'); await page.click('#pvMenu button:text-is("Duplicate")'); await page.waitForTimeout(300);
    const d1 = await page.evaluate(() => ({ n:Boe.items().length, copies:Boe.items().filter(d => /^Workbench/.test(d.label)).map(d => [d.label, Boe.placed(d)]), toast:(document.getElementById('pvToast') || {}).innerText || '' }));
    {
      check('equipment list: no source pills; a table outside a workstation has no ⬡ tag; Duplicate puts a numbered copy beside it on the plan (not the items on it)',
        pills === 0 && !/⬡/.test(sub) && d1.n === n0 + 1 && d1.copies.length === 2 && d1.copies.every(c => c[1]) && /Workbench.* 2/.test(d1.copies[1][0]) && /beside it on the plan.*weren't copied/.test(d1.toast),
        JSON.stringify({ sub, pills, n0, d1 }));
    }
    const d2 = await page.evaluate(() => { const ext = Boe.items().find(d => /Extinguisher \(ABC\)/.test(d.label)); Boe.takeOff(ext.id); ProjectViews.changed(); return ext.id; });
    await page.click(`.bq-row[data-ids="${d2}"] .bq-more`); await page.click('#pvMenu button:text-is("Duplicate")'); await page.waitForTimeout(300);
    const d3 = await page.evaluate(() => ({ list:Boe.items().filter(d => /Extinguisher \(ABC\)/.test(d.label)).map(d => [d.label, Boe.placed(d)]), toast:(document.getElementById('pvToast') || {}).innerText || '' }));
    check('Duplicate on an item not on the plan adds a copy to the list only', d3.list.length === 2 && d3.list.every(c => !c[1]) && /not on the plan yet/.test(d3.toast), JSON.stringify(d3));
    page.once('dialog', dlg => dlg.accept('Bench station'));
    await page.click('.bq-row[data-surface] .bq-more'); await page.click('#pvMenu button:text-is("Make it a workstation…")'); await page.waitForTimeout(300);
    const ws = await page.evaluate(() => ({ rows:[...document.querySelectorAll('.bq-row.ws')].map(r => r.innerText.replace(/\s+/g, ' ')), toast:(document.getElementById('pvToast') || {}).innerText || '' }));
    await page.click('.bq-row.ws .bq-exp'); await page.waitForTimeout(150);
    ws.memberTags = await page.evaluate(() => [...document.querySelectorAll('.bq-row:not(.ws) .src-tag.ws')].map(t => t.innerText));
    check('"Make it a workstation…" turns the table, the printer on it and its chair into a workstation row; its items, listed under it, don\'t repeat the station name', ws.rows.length === 1 && /Bench station.*\d items/.test(ws.rows[0]) && /workstation now/.test(ws.toast) && ws.memberTags.length === 0, JSON.stringify(ws));
    // the station's own ··· duplicates the whole station
    await page.click('.bq-row.ws [data-wsmenu]'); await page.click('#pvMenu button:text-is("Duplicate the station")'); await page.waitForTimeout(300);
    const wd = await page.evaluate(() => { const st = Object.values(state.workstations); return { n:st.length, mem:st.map(w => Workstations.members(w).length), placed:st.every(w => Workstations.members(w).every(d => Boe.placed(d))), toast:(document.getElementById('pvToast') || {}).innerText || '' }; });
    check('Equipment: a workstation row has its own ··· with Duplicate the station: a second station of the same kind, every item (chair included) on the plan', wd.n === 2 && wd.mem[0] === wd.mem[1] && wd.placed && /stay in step/.test(wd.toast), JSON.stringify(wd));
    // two stations with the same items but separate kinds (made one at a time) → the row says so, and ··· › Group makes them one kind
    const g0 = await page.evaluate(() => { const st = Object.values(state.workstations); Workstations.makeVariant(st[1]); delete Workstations.typeOf(st[1]).variantOf; ProjectViews.changed();
      return { types:new Set(st.map(w => w.type)).size, items:Boe.items().length, rows:[...document.querySelectorAll('.bq-row.ws.lvl0')].map(r => r.innerText.replace(/\s+/g, ' ')) }; });
    await page.click('.bq-row.ws.lvl0 [data-wsmenu]'); await page.click('#pvMenu button:text-matches("Group with 1 matching station")'); await page.waitForTimeout(300);
    const g1 = await page.evaluate(() => { const st = Object.values(state.workstations);
      return { types:new Set(st.map(w => w.type)).size, n:st.length, items:Boe.items().length, mem:st.map(w => Workstations.members(w).length), rows:document.querySelectorAll('.bq-row.ws.lvl0').length,
               qty:(document.querySelector('.bq-row.ws.lvl0 .bq-qty') || {}).textContent, toast:(document.getElementById('pvToast') || {}).innerText || '' }; });
    check('Equipment: stations with the same items made separately say "same items as 1 other"; ··· › Group makes them one kind (one row, ×2, in step) without adding or losing items',
      g0.types === 2 && g0.rows.length === 2 && g0.rows.every(r => /same items as 1 other/.test(r)) && g1.types === 1 && g1.n === 2 && g1.items === g0.items && g1.mem[0] === g1.mem[1] && g1.rows === 1 && g1.qty === '2' && /Grouped.*stay in step/.test(g1.toast),
      JSON.stringify({ g0, g1 }));
    // grouped stations hold the same things: a printer put on one station's table joins every station; taken out
    // ("keep only this one") the copy in the other station goes; it can then come off the table; deleting a
    // station item deletes it from every station
    const e0 = await page.evaluate(() => { const a = AssetLibrary.libraries().flatMap(l => l.assets).find(x => /Bambu Lab P2S/.test(x.label)), st = Object.values(state.workstations);
      const t = Boe.defById(st[0].anchor), d = Boe.addAsset(a, t.boeRoom); ProjectViews.changed(); return { pr:d.id, tag:t.tag, n:st.map(w => Workstations.members(w).length) }; });
    await page.click(`.bq-row[data-ids="${e0.pr}"] .bq-more`); await page.click(`#pvMenu button:text-matches("\\(${e0.tag}\\)")`); await page.waitForTimeout(300);
    const e1 = await page.evaluate(() => ({ n:Object.values(state.workstations).map(w => Workstations.members(w).length), pr:Boe.items().filter(d => /P2S/.test(d.label)).map(d => Boe.placed(d) && !!Workstations.of(d)), toast:document.getElementById('pvToast').innerText }));
    await page.evaluate(() => { Object.keys(state.wsTypes).concat(Object.keys(state.workstations)).forEach(k => { ProjectViews._U.open['ws:' + k] = true; }); ProjectViews.refresh(); });
    await page.click(`.bq-row[data-ids="${e0.pr}"] .bq-more`); await page.click('#pvMenu button:text-matches("keep only this one")'); await page.waitForTimeout(300);
    const e2 = await page.evaluate(id => ({ n:Object.values(state.workstations).map(w => Workstations.members(w).length), prs:Boe.items().filter(d => /P2S/.test(d.label)).length, inWs:!!Workstations.of(id) }), e0.pr);
    await page.click(`.bq-row[data-ids="${e0.pr}"] .bq-more`);
    const e3 = await page.evaluate(() => [...document.querySelectorAll('#pvMenu button')].map(b => b.textContent).filter(t => /station|table/.test(t)));
    await page.click('#pvMenu button:text-is("Take it off the table")'); await page.waitForTimeout(300);
    const e4 = await page.evaluate(id => { const d = Boe.defById(id); return Boe.placed(d) && !Boe.surfaceOf(d); }, e0.pr);
    const chair = await page.evaluate(() => Workstations.members(Object.values(state.workstations)[1]).find(d => /chair/i.test(d.label)).id);
    await page.click(`.bq-row[data-ids="${chair}"] .bq-more`);
    const delLabel = await page.evaluate(() => [...document.querySelectorAll('#pvMenu button')].map(b => b.textContent).find(t => /Delete from/.test(t)));
    await page.click('#pvMenu button:text-matches("Delete from the project")'); await page.waitForTimeout(300);
    const e5 = await page.evaluate(() => Object.values(state.workstations).map(w => Workstations.members(w).filter(d => /chair/i.test(d.label)).length));
    check('grouped stations stay identical on the Equipment list: an item put on one\'s table joins both; "keep only this one" removes the other copy; Take it off the table; deleting a station item deletes it from both',
      e1.n.every((k, i) => k === e0.n[i] + 1) && e1.pr.length === 2 && e1.pr.every(Boolean) && /both stations have it/.test(e1.toast) && e2.n.join() === e0.n.join() && e2.prs === 1 && !e2.inWs &&
      e3.some(t => /Add to ⬡/.test(t)) && e3.includes('Take it off the table') && e4 && /other station\)/.test(delLabel) && e5.every(k => k === 0), JSON.stringify({ e0, e1, e2, e3, e4, delLabel, e5 }));
    // weights by room use: a classroom's own weights blend with the shop's by floor area
    const wu = await page.evaluate(() => { const rs = state.engineModel.rooms; rs[rs.length - 1].occUse = 'class'; state.useWeights = { class:suggestedUseWeights('class') }; evaluate();
      const b = state.scoreMath.bars.find(x => x.id === 'egress'), from = state.scoreMath.weightsFrom, blend = useWeightBlend();
      const expect = blend.reduce((t, x) => t + x.frac * useMetricWeight(x.use, 'egress'), 0);
      const r = { from, w:b.w, expect, glob:globalMetricWeight('egress') }; state.useWeights = null; delete rs[rs.length - 1].occUse; evaluate(); r.after = state.scoreMath.weightsFrom; return r; });
    check('weights by room use: a floor plan\'s weight is its rooms\' use weights blended by floor area (classroom 25% getting out vs global 20%); none set → the global weights',
      wu.from && wu.from.length === 2 && Math.abs(wu.w - wu.expect) < 1e-9 && wu.w > wu.glob && wu.after === null, JSON.stringify(wu));
    await shot(page.locator('main, body').first(), 'equipment-duplicate.png', 'Equipment list after Duplicate and Make it a workstation');
    // a library item saved from a numbered copy keeps the base name
    const lab = await page.evaluate(() => AssetLibrary.defToAsset({ id:'t_bench_2', label:'Table (Desktop Workstation) 1 2', short:'Desk 2', wReal:5, hReal:2.5 }));
    check('saving a numbered copy to My library keeps its base name (no "1 2 2 2")', lab.label === 'Table (Desktop Workstation)' && lab.short === 'Desk', JSON.stringify(lab));

    // two floor plans (one empty): the report covers both and comes back to the plan you were on
    await page.evaluate(() => { location.hash = '#/layout'; }); await page.waitForTimeout(300);
    const b0 = await page.evaluate(() => { Plans.add('Metal Room', { open:false }); return { active:Plans.activeId(), walls:state.engineModel.walls.length }; });
    await page.click('#moreBtn'); await page.click('#reportBtn');
    const dlg = await page.evaluate(() => ({ plans:[...document.querySelectorAll('#reportDlg input[name="plan"]')].map(i => i.checked), cfgs:document.querySelectorAll('#reportDlg input[name="cfg"]').length }));
    const [dl2] = await Promise.all([page.waitForEvent('download', { timeout:90000 }), page.click('#rpGo')]);
    const f2 = join(OUT, 'layout-report-2-plans.pdf'); await dl2.saveAs(f2);
    const r2 = pdfInfo(readFileSync(f2)), b1 = await page.evaluate(() => ({ active:Plans.activeId(), walls:state.engineModel.walls.length, last:Report._last }));
    const t2 = readFileSync(f2).toString('latin1');
    check('··· › Export report (PDF)… asks which floor plans and configurations (all ticked); every floor plan of every configuration is in it (the empty one on one page), and the plan you were on is shown again',
      dlg.plans.join() === 'true,true' && dlg.cfgs === 3 && b1.last.configs.length === 3 && t2.includes('(Configurations compared)') && r2.head && r2.xrefOk && b1.last.plans === 2 && b1.active === b0.active && b1.walls === b0.walls && t2.includes('(Floor plan: Metal Room') && t2.includes('not drawn yet') && r2.pages > r1.pages,
      JSON.stringify({ dlg, r2, b0, b1 }));
    // a second configuration: untick Metal Room, keep both configurations → one floor plan × two configurations, compared
    const c0 = await page.evaluate(() => { PRESETS.alt_report = JSON.parse(JSON.stringify(PRESETS[state.preset])); PRESETS.alt_report.name = 'Option B'; if(typeof rebuildTabs === 'function') rebuildTabs(); return state.preset; });
    await page.click('#moreBtn'); await page.click('#reportBtn');
    const dlg2 = await page.evaluate(() => [...document.querySelectorAll('#reportDlg input[name="cfg"]')].map(i => i.checked).join());
    await page.click('#reportDlg label.rp-row:has-text("Metal Room") input');
    await page.evaluate(() => { document.querySelectorAll('#reportDlg input[name="cfg"]').forEach(i => { i.checked = i.value === state.preset || i.value === 'alt_report'; }); document.getElementById('reportDlg').dispatchEvent(new Event('change')); });
    const size = await page.evaluate(() => document.getElementById('rpSize').textContent);
    const [dl3] = await Promise.all([page.waitForEvent('download', { timeout:120000 }), page.click('#rpGo')]);
    const f3 = join(OUT, 'layout-report-configs.pdf'); await dl3.saveAs(f3);
    const r3 = pdfInfo(readFileSync(f3)), t3 = readFileSync(f3).toString('latin1'), b2 = await page.evaluate(() => ({ cfg:state.preset, active:Plans.activeId(), last:Report._last }));
    check('Export report: untick a floor plan and keep two of the four configurations → one floor plan, both configurations compared with their own pages; you are back on the configuration and plan you had',
      dlg2 === 'true,true,true,true' && /2 configurations/.test(size) && r3.head && r3.xrefOk && b2.last.plans === 1 && b2.last.configs.length === 2 && t3.includes('(Configurations compared)') &&
      t3.includes('(Configuration: Option B)') && !t3.includes('(Floor plan: Metal Room') && b2.cfg === c0 && b2.active === b0.active, JSON.stringify({ dlg2, size, r3, b2, c0 }));
    await context.close();
  }

  {
    section('AF. Tools list by room; desk monitor', 'The Layout page Tools list can show this floor plan, the whole project (every floor plan) or one equipment-list room; a row on another floor plan names it and opens it. The standard library has a 32-in monitor that sits on a desk.');
    const { context, page } = await freshPage('toolscope');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.evaluate(() => { location.hash = '#/layout'; }); await page.waitForTimeout(200);
    const opts = () => page.evaluate(() => [...document.querySelectorAll('#elScope option')].map(o => o.value));
    const rowsOf = () => page.evaluate(() => [...document.querySelectorAll('#elementsList .el-row')].map(r => ({ name:r.querySelector('.el-name').textContent.trim(), away:r.classList.contains('el-elsewhere') ? r.querySelector('.el-where').textContent : '' })));
    const o1 = await opts();
    const setup = await page.evaluate(() => { const first = Plans.activeId(); Plans.add('Metal shop', { open:true }); openLayoutEngine(); Engine.placeAsset('metal-lathe', { x:10, y:10 }); PlanSync.sync({ render:false }); closeLayoutEngine();
      const r = Boe.addRoom('Metal bay'), d = Boe.items().find(x => /lathe/i.test(x.label)); d.boeRoom = r.id; Plans.switchTo(first); renderElementsList(); return { rid:r.id, first }; });
    const o2 = await opts(), planN = (await rowsOf()).length;
    await page.selectOption('#elScope', 'all'); const all = await rowsOf();
    await page.selectOption('#elScope', 'room:' + setup.rid); const room = await rowsOf();
    await page.click('#elementsList .el-row.el-elsewhere'); await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ plan:Plans.nameOf(Plans.activeId()), sel:(allZoneDefsAll().find(d => d.id === state.selectedId) || {}).label || '', scope:document.getElementById('elScope').value }));
    check('Tools list: "This floor plan", "Whole project" and one room; another floor plan\'s item names it and a click opens it there',
      o1[0] === 'plan' && !o1.includes('all') && o1.some(v => v.startsWith('room:')) && o2.includes('all') && o2.includes('room:' + setup.rid) &&
      all.length === planN + 1 && all.filter(r => r.away === 'Metal shop').length === 1 && room.length === 1 && room[0].away === 'Metal shop' &&
      after.plan === 'Metal shop' && /lathe/i.test(after.sel) && after.scope === 'room:' + setup.rid, JSON.stringify({ o1, o2, planN, all:all.length, room, after }));
    const mon = await page.evaluate(() => { const a = AssetLibrary.libraries().flatMap(l => l.assets).find(x => x.id === 'desk-monitor-32'); if(!a) return { found:false };
      Plans.switchTo(Plans.list()[0].id); openLayoutEngine(); const bid = Engine.placeAsset('cabinet-table-7x2', { x:10, y:10 }); PlanSync.sync({ render:false }); closeLayoutEngine();
      const t = Boe.defById(bid) || Boe.items().find(d => typeof isSurfaceDef === 'function' && isSurfaceDef(d) && Boe.placed(d));
      if(!t) return { found:true, table:false };
      const d = Boe.addAsset(a, t.boeRoom, { on:t.id }); const ft = Boe.ftOf(t), op = (t.operatorFootprints || [])[0] || {};
      return { found:true, table:true, cab:t.library && t.library.assetId, size:ft && [+ft.w.toFixed(1), +ft.h.toFixed(1)], surface:isSurfaceDef(t), zoneFt:+(op.h / 100 * 2).toFixed(2), placed:Boe.placed(d), on:(Boe.surfaceOf(d) || {}).id === t.id, benchtop:!!d.benchtop, w:a.widthFt }; });
    check('the standard library\'s 7 × 2 ft cabinet workbench holds items (a table, 3-ft front zone) and the 32-in monitor goes on it', mon.found && mon.table && mon.cab === 'cabinet-table-7x2' && mon.size && mon.size.join() === '7,2' && mon.surface && mon.zoneFt === 3 &&
      mon.placed && mon.on && mon.benchtop && mon.w === 2.4, JSON.stringify(mon));
    // Library → Edit on a furniture item with a "sides people use" setting: other edits keep it; a redrawn operator zone replaces it
    const posted = [];
    await page.route('**/__library/asset', async r => { const x = JSON.parse(r.request().postData()); posted.push(x); await r.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, path:'x.json', rev:x.rev || 1, index:{ ok:true } }) }); });
    await page.route('**/__library/status', r => r.fulfill({ status:200, contentType:'application/json', body:'{"writable":true}' }));
    await page.evaluate(() => AssetLibrary._resetCanSave && AssetLibrary._resetCanSave());
    const ebRun = async redraw => {
      await page.evaluate(() => { const v = JSON.parse(JSON.stringify(AssetLibrary.findStandard('workbench'))); v.footprint = v.footprint || {}; v.footprint.shapes = v.footprint.shapes || [{ type:'rect', x:0, y:0, w:100, h:100, rotation:0 }];
        v.footprint.zoneSpec = { sides:['front'], depth:3 }; v.footprint.operatorFootprints = [{ type:'shape', offsetX:0, offsetY:111.728, w:100, h:123.457 }]; AssetLibrary.editAsset(v, () => {}); });
      await page.waitForTimeout(300);
      if(redraw) await page.evaluate(() => { ebDraft.operatorFootprints = [{ type:'shape', offsetX:0, offsetY:0, w:ebDraft.w * 1.8, h:ebDraft.h * 2.4 }]; });
      await page.click('#ebSave'); await page.waitForTimeout(500);
      const x = posted[posted.length - 1]; return x ? { spec:!!x.footprint.zoneSpec, w:Math.round(x.footprint.operatorFootprints[0].w) } : null; };
    const keep = await ebRun(false), redrawn = await ebRun(true);
    // the item panel's library bar: a newer version → Update all copies; changed here → Save as the next version (every copy takes it) / Publish… (Contribute, ticked)
    const lb = await page.evaluate(async () => { location.hash = '#/layout'; openLayoutEngine(); const a = Engine.placeAsset('sjobergs-elite-1500', { x:12, y:10 }), b = Engine.placeAsset('sjobergs-elite-1500', { x:12, y:16 }); PlanSync.sync({ render:false });
      const v1 = await fetch('library/assets/versions/sjobergs-elite-1500/1.json').then(r => r.json()); delete v1.published; const T = AssetLibrary.assetToDef(v1, 't');
      for(const id of [a, b]){ const d = allZoneDefsAll().find(x => x.id === id); for(const k of ['zoneSpec', 'operatorFootprints', 'dba_active', 'short']){ if(T[k] !== undefined) d[k] = JSON.parse(JSON.stringify(T[k])); else delete d[k]; } if(d.variableAttrs) delete d.variableAttrs.noiseDb; d.library.rev = 1; }
      AssetLibrary.pinAsset(Object.assign({}, v1, { rev:1, _libraryName:allZoneDefsAll().find(x => x.id === a).library.library })); Engine.reload(); Engine.focus('element', a); return { a, b, cur:AssetLibrary.revOf(AssetLibrary.findStandard('sjobergs-elite-1500')) }; });
    await page.waitForTimeout(250);
    const lbBar = () => page.evaluate(() => { const x = document.querySelector('.eng-libbar'); return x ? x.className.replace('eng-libbar ', '') + ':' + x.innerText.replace(/\s+/g, ' ').trim() : ''; });
    const lb0 = await lbBar(); await page.click('#eng-libUpd'); await page.waitForTimeout(250);
    const lbRevs = () => page.evaluate(o => [o.a, o.b].map(id => allZoneDefsAll().find(x => x.id === id).library.rev), lb);
    const lb1 = await lbRevs();
    await page.evaluate(o => { for(const id of [o.a, o.b]){ const d = allZoneDefsAll().find(x => x.id === id); d.dba_active = 72; d.variableAttrs = Object.assign({}, d.variableAttrs, { noiseDb:72 }); } Engine.focus('element', o.a); }, lb); await page.waitForTimeout(200);
    const lb2 = await lbBar(), n0 = posted.length; await page.click('#eng-libSave'); await page.waitForTimeout(500);
    const lbPost = posted[n0] ? [posted[n0].rev, posted[n0].noiseDba] : null, lb3 = await lbRevs();
    await page.evaluate(o => { const d = allZoneDefsAll().find(x => x.id === o.a); d.dba_active = 75; d.variableAttrs.noiseDb = 75; Engine.focus('element', o.a); }, lb); await page.waitForTimeout(200);
    await page.click('#eng-libPub'); await page.waitForTimeout(500);
    const lbPub = await page.evaluate(() => ({ hash:location.hash, ticked:[...document.querySelectorAll('.ctt [data-k]')].filter(r => r.querySelector('[data-sel]').checked).map(r => r.dataset.k) }));
    check('item panel library bar: "Update all 2 copies" takes the newer version; "Save as" the next version updates every copy; "Publish…" opens Contribute with it ticked',
      lb0.startsWith('warn:') && /Update all 2 copies to v/.test(lb0) && lb1.every(r => r === lb.cur) && lb2.startsWith('edit:') && /Save as v/.test(lb2) &&
      lbPost && lbPost[0] === lb.cur + 1 && lbPost[1] === 72 && lb3.every(r => r === lb.cur + 1) && lbPub.hash === '#/contribute' && lbPub.ticked.includes('edit:sjobergs-elite-1500'),
      JSON.stringify({ lb, lb0, lb1, lb2, lbPost, lb3, lbPub }));
    await page.unroute('**/__library/asset'); await page.unroute('**/__library/status');
    check('Library › Edit: a redrawn operator zone replaces a furniture item\'s "sides people use" setting; saving other edits keeps it',
      keep && keep.spec && keep.w === 100 && redrawn && !redrawn.spec && redrawn.w === 180, JSON.stringify({ keep, redrawn }));
    await context.close();
  }

  {
    section('AG. Rescale the building', 'A wall given its true length rescales the building: walls and rooms by the same factor; doors keep their widths; equipment keeps its size and moves with the floor, a workstation as one piece; Ctrl+Z undoes it.');
    const { context, page } = await freshPage('rescale');
    await importProjectFile(page, join(TC, 'engine-two-rooms', 'engine-two-rooms.project.json'));
    await page.waitForFunction(() => window.AssetLibrary && AssetLibrary.findStandard('workbench') && AssetLibrary.findStandard('task-chair'));   // placed below: the library loads after the page
    await page.evaluate(() => { location.hash = '#/layout'; openLayoutEngine(); const b = Engine.placeAsset('workbench', { x:10, y:10 }); Engine.placeAsset('task-chair', { x:10, y:12.2 }); PlanSync.sync({ render:false }); Workstations.create([b], 'Desk'); Engine.reload(); });
    const rsSnap = () => page.evaluate(() => { const M = Engine._M, els = PlanSync.elements().filter(e => !e.structural);
      return { walls:M.walls.map(w => { const a = M.nodes[w.a], b = M.nodes[w.b]; return +Math.hypot(b.x - a.x, b.y - a.y).toFixed(2); }), rooms:M.rooms.map(r => Math.round(PlanRender.polyArea(M, r.nodes))), doors:M.openings.map(o => o.w),
        items:els.map(e => [e.id, +e.x.toFixed(2), +e.y.toFixed(2), +e.w.toFixed(2), +e.h.toFixed(2)]) }; });
    const A = await rsSnap();
    const w0 = await page.evaluate(() => { const M = Engine._M, w = M.walls[0]; Engine.focus('wall', w.id); const a = M.nodes[w.a], b = M.nodes[w.b]; return Math.hypot(b.x - a.x, b.y - a.y); });
    await page.waitForTimeout(150); await page.click('#eng-rescale summary'); await page.fill('#eng-rsLen', String(+(w0 * 0.8).toFixed(3))); await page.click('#eng-rsGo'); await page.waitForTimeout(250);
    const B = await rsSnap();
    await page.keyboard.press('Control+z'); await page.waitForTimeout(250);
    const C = await rsSnap();
    const bench = i => A.items.findIndex(x => /workbench/i.test(x[0]) || x[3] === 6 && x[1] === 10), chair = A.items.findIndex(x => x[1] === 10 && x[2] === 12.2);
    const bi = A.items.findIndex(x => x[1] === 10 && x[2] === 10);
    check('Rescale the building from a wall: walls ×0.8, room areas ×0.64, doors and equipment the same size, a station\'s chair stays at its bench; Ctrl+Z undoes it',
      B.walls.every((v, i) => Math.abs(v - A.walls[i] * 0.8) < 0.02) && B.rooms.every((v, i) => Math.abs(v - A.rooms[i] * 0.64) <= 2) && B.doors.join() === A.doors.join() &&
      B.items.every((x, i) => x[3] === A.items[i][3] && x[4] === A.items[i][4]) && bi >= 0 && chair >= 0 &&
      Math.abs((B.items[chair][2] - B.items[bi][2]) - 2.2) < 0.02 && B.items[bi][1] === 8 && JSON.stringify(C) === JSON.stringify(A), JSON.stringify({ A, B }));
    await context.close();
  }

  /* ======================= D. Floor-plan image persistence ======================= */
  {
    section('D. Floor-plan image storage', 'The imported image is kept in IndexedDB; the autosave snapshot stays small.');
    const { context, page } = await freshPage('image');
    await page.evaluate(() => { state.pendingProjectImport = 'step-floor-plan'; });
    await page.setInputFiles('#importImageInput', join(TC, 'hub', 'imports_2026-05-23-17-45-54__floorplan.jpg'));
    await page.waitForSelector('#calSkip', { state:'visible', timeout:5000 });
    await page.click('#calSkip');
    await page.evaluate(() => saveAppState());
    await page.waitForTimeout(1500);                    // inline save → IndexedDB write → stripped re-save
    const snap = await page.evaluate(() => { const raw = localStorage.getItem('space.v1.app'); const s = JSON.parse(raw);
      return { bytes:raw.length, inIdb:!!(s.state.imports.floorPlan && s.state.imports.floorPlan.dataUrlInIdb) }; });
    check('autosave keeps the image out of localStorage', snap.inIdb && snap.bytes < 100000, `${snap.bytes} bytes`);
    await page.reload();
    await page.waitForFunction(() => !!(state.imports.floorPlan && state.imports.floorPlan.dataUrl), null, { timeout:5000 });
    const restored = await page.evaluate(() => ({ len:state.imports.floorPlan.dataUrl.length, bg:document.getElementById('stage').style.backgroundImage.slice(0, 30) }));
    check('image restored from IndexedDB after reload', restored.len > 100000 && /data:image/.test(restored.bg), `${restored.len} chars`);
    await shot(page.locator('#stage'), 'image-restored.png', 'Floor plan restored after reload');
    await context.close();
  }
} catch(err){
  check('smoke run completed', false, (err && err.stack) || String(err));
} finally {
  await browser.close();
  server.kill();
}

/* ---------------- health + report ---------------- */
cur = { title:'Health', figures:[] };
const errs = health.filter(e => !/favicon/i.test(e));
check('no page or console errors in any scenario', errs.length === 0, errs.slice(0, 5).join(' | '));

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const failed = checks.filter(c => !c.ok);
const html = `<!doctype html><html><head><meta charset="utf-8"><title>SPACE v3 smoke report</title>
<style>
body{margin:0;background:#0f131b;color:#e6ebf4;font:14px/1.5 system-ui,Segoe UI,sans-serif}
main{max-width:1500px;margin:0 auto;padding:24px}
h1{margin:0 0 4px} .sub{color:#9aa6bd;margin-bottom:20px}
.badge{display:inline-block;padding:2px 10px;border-radius:12px;font-weight:600}
.ok{background:#173d2a;color:#5fe0a0}.bad{background:#47191d;color:#ff8a92}
h2{margin:32px 0 4px;border-top:1px solid #263044;padding-top:16px} .note{color:#9aa6bd;max-width:1100px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(460px,1fr));gap:16px;margin-top:12px}
figure{margin:0;background:#161c27;border:1px solid #263044;border-radius:8px;padding:10px}
figure img{width:100%;border-radius:4px;background:#0b0e14;cursor:zoom-in}
figcaption{margin-top:6px;font-weight:600} .det{color:#9aa6bd;font:12px/1.45 ui-monospace,Consolas,monospace;word-break:break-word}
table{border-collapse:collapse;width:100%;margin-top:8px;font-size:13px} td{border-bottom:1px solid #263044;padding:5px 8px;vertical-align:top}
td.d{color:#9aa6bd;font-family:ui-monospace,Consolas,monospace;font-size:12px}
</style></head><body><main>
<h1>SPACE v3 — smoke report</h1>
<div class="sub">${new Date().toLocaleString()} · ${channel} · ${checks.length - failed.length}/${checks.length} checks passed
 <span class="badge ${failed.length ? 'bad' : 'ok'}">${failed.length ? failed.length + ' FAILED' : 'ALL PASS'}</span></div>
${sections.map(s => `<h2>${esc(s.title)}</h2><div class="note">${esc(s.note || '')}</div>
<div class="grid">${s.figures.map(f => `<figure><a href="${f.file}" target="_blank"><img src="${f.file}" alt=""></a>
<figcaption>${esc(f.caption)}</figcaption><div class="det">${esc(f.detail)}</div></figure>`).join('')}</div>`).join('')}
<h2>Checks</h2><table>${checks.map(c => `<tr><td><span class="badge ${c.ok ? 'ok' : 'bad'}">${c.ok ? 'PASS' : 'FAIL'}</span></td>
<td>${esc(c.scenario)}</td><td>${esc(c.name)}</td><td class="d">${esc(c.detail)}</td></tr>`).join('')}</table>
</main></body></html>`;
writeFileSync(join(OUT, 'report.html'), html);
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ checks, sections }, null, 2));
console.log(`\n=== smoke: ${checks.length - failed.length}/${checks.length} checks passed — report: ${join(OUT, 'report.html')}`);
process.exit(failed.length ? 1 : 0);
