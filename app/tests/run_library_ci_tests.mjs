#!/usr/bin/env node
/* The GitHub side of the standard library, run locally in a temporary git repo:
   the pull request check (tools/library_pr_check.mjs, .github/workflows/library-check.yml)
   and publishing a merged pull request (tools/build_asset_index.mjs --by/--approved-by,
   .github/workflows/library-publish.yml). The real library is never written. */
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runCheck, summary, agreed } from '../tools/library_pr_check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = join(ROOT, 'tools', 'build_asset_index.mjs');
const repo = mkdtempSync(join(tmpdir(), 'space-libci-')), LIB = join(repo, 'standard-library', 'assets');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + (detail || '')}`); ok ? pass++ : fail++; };
const git = (...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd:repo, encoding:'utf8' });
const build = (...a) => { const r = spawnSync(process.execPath, [TOOL, '--dir', LIB, ...a], { encoding:'utf8' }); return { ok:r.status === 0, out:(r.stdout || '') + (r.stderr || '') }; };
const J = f => JSON.parse(readFileSync(join(LIB, f), 'utf8'));
const W = (f, o) => { mkdirSync(dirname(join(LIB, f)), { recursive:true }); writeFileSync(join(LIB, f), typeof o === 'string' ? o : JSON.stringify(o, null, 2) + '\n'); };
const commit = m => { git('add', '-A'); git('commit', '-q', '-m', m); };
const LICENCE = 'Library contribution from Test Lab\n\n- Changed: …\n\nI agree that these values are published under CC BY 4.0 (anyone may use them with credit).';
const has = (r, file, re) => r.problems.some(p => p.file === file && re.test(p.msg));
try {
  cpSync(join(ROOT, '..', 'standard-library'), join(repo, 'standard-library'), { recursive:true });
  writeFileSync(join(repo, 'README.md'), 'test\n');
  git('init', '-q', '-b', 'main'); commit('library'); git('tag', 'start');

  // A. a good contribution: one changed item, one new item
  git('checkout', '-q', '-b', 'good');
  const dp = J('wood/drill-press.json'); dp.risk = 5; W('wood/drill-press.json', dp);
  const nw = { ...J('bench/bike-repair-stand.json') }; delete nw.history; delete nw.updated;
  Object.assign(nw, { id:'test-widget', label:'Test Widget', rev:1 }); W('bench/test-widget.json', nw);
  commit('contribution');
  const rA = runCheck({ base:'main', head:'good', contribution:true, body:LICENCE, root:repo }), sA = summary(rA);
  check('a contribution that changes one item and adds one passes; the comment lists each field that changed',
    rA.problems.length === 0 && rA.items.length === 2 && rA.items.find(i => i.id === 'drill-press').fields.some(f => f.field === 'risk' && f.now === '5') &&
    rA.items.find(i => i.id === 'test-widget').kind === 'new' && /Library check passed/.test(sA) && /\| risk \|/.test(sA) && /version 1 → 2 when merged/.test(sA), JSON.stringify(rA.problems) + sA.slice(0, 400));
  const rB = runCheck({ base:'main', head:'good', contribution:true, body:'Here are my items', root:repo });
  check('without agreeing to CC BY 4.0 it fails; the app\'s line or a ticked box counts, the template\'s empty box does not',
    rB.problems.length === 1 && has(rB, '(pull request text)', /CC BY 4\.0/) && agreed('- [x] I agree that the library values I\'m sending are published under CC BY 4.0') &&
    !agreed('- [ ] I agree that the library values I\'m sending are published under CC BY 4.0'), JSON.stringify(rB.problems));

  // C. a contribution that breaks every rule
  git('checkout', '-q', '-b', 'bad', 'start');
  const d2 = J('wood/drill-press.json'); d2.rev = 2; W('wood/drill-press.json', d2);
  const bs = J('wood/bandsaw.json'); bs.history = [{ rev:1, date:'2026-01-01', note:'mine', by:{ github:'someone' } }]; W('wood/bandsaw.json', bs);
  const v1 = J('versions/drill-press/1.json'); v1.risk = 1; W('versions/drill-press/1.json', v1);
  const ix = J('index.json'); ix.name = 'x'; W('index.json', ix);
  const cj = J('categories.json'); cj.description = 'x'; W('categories.json', cj);
  W('laser/manual.pdf', '%PDF-1.4 not really');
  const dup = { ...J('wood/drill-press.json'), category:'metal' }; W('metal/drill-press.json', dup);
  unlinkSync(join(LIB, 'wood', 'jointer.json'));
  W('bench/broken.json', '{ "kind": "space-asset", ');
  W('bench/negative.json', { ...nw, id:'negative', label:'Negative', widthFt:-1 });
  W('bench/new-with-history.json', { ...nw, id:'new-with-history', label:'X', rev:3, history:[{ rev:3, note:'x' }] });
  writeFileSync(join(repo, 'README.md'), 'changed\n');
  commit('bad');
  const rC = runCheck({ base:'main', head:'bad', contribution:true, body:LICENCE, root:repo });
  const want = [['wood/drill-press.json', /Leave "rev" at 1/], ['wood/bandsaw.json', /Leave "history" as it is/], ['versions/drill-press/1.json', /versions\/ and index\.json/],
    ['index.json', /versions\/ and index\.json/], ['categories.json', /category list/], ['laser/manual.pdf', /PDFs are not kept/], ['metal/drill-press.json', /already has "drill-press" \(wood\/drill-press\.json\)/],
    ['wood/jointer.json', /Removing an item/], ['bench/broken.json', /Not valid JSON/], ['bench/negative.json', /widthFt/], ['bench/new-with-history.json', /starts at "rev": 1/],
    ['bench/new-with-history.json', /Leave "history" out/], ['README.md', /changes only files in standard-library\/assets/]];
  const miss = want.filter(([f, re]) => !has(rC, f, re));
  check('a contribution is refused for: a raised rev, edited history, versions/, index.json, categories.json, a PDF, an id already used elsewhere, a removal, bad JSON, a failed rule, a new item with history, files outside the library',
    miss.length === 0, 'missing: ' + JSON.stringify(miss.map(m => m[0] + ' ' + m[1])) + ' got: ' + JSON.stringify(rC.problems));
  const rD = runCheck({ base:'main', head:'bad', contribution:false, root:repo });
  check('the maintainer\'s own pull request may change versions/, index.json, categories.json and other files, but still not break item rules or reuse an id',
    !has(rD, 'index.json', /./) && !has(rD, 'versions/drill-press/1.json', /./) && !has(rD, 'categories.json', /./) && !rD.problems.some(p => p.file === 'README.md') &&
    has(rD, 'metal/drill-press.json', /already has/) && has(rD, 'bench/broken.json', /Not valid JSON/) && has(rD, 'laser/manual.pdf', /PDF/) && rD.other.includes('README.md'), JSON.stringify(rD.problems));

  // F. merge the good contribution and publish it, as library-publish.yml does
  git('checkout', '-q', 'main'); git('merge', '-q', '--no-ff', '-m', 'Merge pull request #7', 'good');
  const baseIdx = join(repo, 'base-index.json'); writeFileSync(baseIdx, git('show', 'start:standard-library/assets/index.json'));
  const pub = build('--note', 'Pull request #7: Test widget', '--by', 'alice', '--approved-by', 'raha2019', '--space', 'Test Lab', '--pr', '7', '--since', baseIdx);
  const dpM = J('wood/drill-press.json'), twM = J('bench/test-widget.json'), last = dpM.history.at(-1);
  const c2 = existsSync(join(LIB, 'versions/drill-press/2.json')) && J('versions/drill-press/2.json'), c1 = J('versions/drill-press/1.json'), idxM = J('index.json');
  check('publishing: the changed item becomes version 2, credited to the author (with their space) and approved by whoever merged; its copy is saved and version 1\'s copy kept',
    pub.ok && dpM.rev === 2 && dpM.risk === 5 && last.rev === 2 && last.note === 'Pull request #7: Test widget' && last.by.github === 'alice' && last.by.space === 'Test Lab' && last.approvedBy.github === 'raha2019' && last.pr === 7 &&
    c2 && c2.rev === 2 && c2.published.by.github === 'alice' && c1.risk !== 5 && !c1.published.by.space && Object.keys(idxM.versions['drill-press'].copies).join() === '1,2', pub.out + JSON.stringify(last));
  check('publishing: the new item is version 1 with an "Added" entry credited the same way, and its copy is saved',
    twM.rev === 1 && twM.history.length === 1 && twM.history[0].by.github === 'alice' && twM.history[0].approvedBy.github === 'raha2019' && /added/.test(twM.history[0].note) &&
    existsSync(join(LIB, 'versions/test-widget/1.json')) && idxM.versions['test-widget'].copies[1] && build('--check').ok, JSON.stringify(twM.history));
  commit('Library: publish pull request #7');
  const again = build('--note', 'Pull request #7: Test widget', '--by', 'alice', '--approved-by', 'raha2019', '--pr', '7', '--since', baseIdx);
  check('publishing twice changes nothing more', again.ok && git('status', '--porcelain').trim() === '', git('status', '--porcelain'));

  // E. a contribution made from the version before the merge is stale now
  git('checkout', '-q', '-b', 'stale', 'start');
  const ds = J('wood/drill-press.json'); ds.noiseDba = 70; W('wood/drill-press.json', ds); commit('stale');
  const rE = runCheck({ base:'main', head:'stale', contribution:true, body:LICENCE, root:repo });
  check('a change made from an older version than the library has now is refused, with how to fix it',
    has(rE, 'wood/drill-press.json', /Made from version 1, but the library has version 2 now/), JSON.stringify(rE.problems));

  // G. the maintainer's own change (saved with the dev server: next version, no "by") is credited on merge
  git('checkout', '-q', 'main'); const before = join(repo, 'before.json'); writeFileSync(before, readFileSync(join(LIB, 'index.json')));
  git('checkout', '-q', '-b', 'owner');
  const pl = J('wood/planer.json'); pl.noiseDba = 99; W('wood/planer.json', pl); build('--note', 'Measured'); commit('owner edit');
  const rG = runCheck({ base:'main', head:'owner', contribution:false, root:repo });
  git('checkout', '-q', 'main'); git('merge', '-q', '--no-ff', '-m', 'Merge pull request #8', 'owner');
  build('--note', 'Pull request #8: planer', '--by', 'raha2019', '--approved-by', 'raha2019', '--pr', '8', '--since', before);
  const plM = J('wood/planer.json');
  check('the maintainer\'s own pull request passes, and on merge its new version is credited without changing its number or note',
    rG.problems.length === 0 && plM.rev === 2 && plM.history.at(-1).note === 'Measured' && plM.history.at(-1).by.github === 'raha2019' && build('--check').ok, JSON.stringify({ p:rG.problems, h:plM.history }));
} catch(e){ check('ran without an exception', false, e.stack); }
finally { try{ rmSync(repo, { recursive:true, force:true }); }catch(e){} }
console.log(`=== library CI tests: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
