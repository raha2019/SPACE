#!/usr/bin/env node
/* Standard library tooling: versions and their saved copies (tools/build_asset_index.mjs).
   Works on a temporary copy of standard-library/assets; the real library is never written. */
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = join(ROOT, 'tools', 'build_asset_index.mjs');
const dir = mkdtempSync(join(tmpdir(), 'space-lib-'));
cpSync(join(ROOT, '..', 'standard-library', 'assets'), dir, { recursive:true });
let pass = 0, fail = 0;
const run = (...a) => { const r = spawnSync(process.execPath, [TOOL, '--dir', dir, ...a], { encoding:'utf8' }); return { ok:r.status === 0, out:(r.stdout || '') + (r.stderr || '') }; };
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + (detail || '')}`); ok ? pass++ : fail++; };
const J = f => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const F = 'wood/drill-press.json', V = n => `versions/drill-press/${n}.json`;
try {
  check('the library as it is passes --check', run('--check').ok, run('--check').out);
  const idx = J('index.json');
  check('every item has a saved copy of its current version, listed in the index',
    Object.values(idx.versions).every(v => v.removed || v.copies[v.rev]) && existsSync(join(dir, V(1))));
  const c1 = readFileSync(join(dir, V(1)), 'utf8');
  check('a saved copy is the item without its history, plus that version\'s entry (who published and approved it)',
    !('history' in JSON.parse(c1)) && JSON.parse(c1).published && JSON.parse(c1).published.by && JSON.parse(c1).published.approvedBy);
  // a hand edit → the next version and its own copy; the old copy stays as it was
  const a = J(F); a.noiseDba = 83; writeFileSync(join(dir, F), JSON.stringify(a, null, 2) + '\n');
  check('--check refuses a hand edit until the index is rebuilt', !run('--check').ok);
  const r = run('--note', 'Quieter model'); const b = J(F);
  check('rebuilding gives the edited item version 2 with a history note, and saves a copy of version 2',
    r.ok && b.rev === 2 && b.history.at(-1).note === 'Quieter model' && existsSync(join(dir, V(2))) && J(V(2)).noiseDba === 83, r.out);
  check('the copy of version 1 is unchanged, and the index lists versions 1 and 2',
    readFileSync(join(dir, V(1)), 'utf8') === c1 && Object.keys(J('index.json').versions['drill-press'].copies).join() === '1,2');
  check('and it passes --check', run('--check').ok, run('--check').out);
  // an old copy can't change
  writeFileSync(join(dir, V(1)), c1.replace('"noiseDba": 82', '"noiseDba": 70'));
  const t1 = run('--check'), t2 = run(), t3 = run('--check');
  check('changing the copy of an old version is refused by --check and by a rebuild, and stays refused',
    !t1.ok && /old version/.test(t1.out) && !t2.ok && !t3.ok && /old version/.test(t3.out), t1.out + t2.out + t3.out);
  writeFileSync(join(dir, V(1)), c1);
  check('restoring it fixes it', run('--check').ok, run('--check').out);
  // the current copy is kept up to date
  rmSync(join(dir, V(2)));
  const m1 = run('--check'), m2 = run();
  check('a missing copy of the current version is reported, and a rebuild saves it again', !m1.ok && /missing/.test(m1.out) && m2.ok && existsSync(join(dir, V(2))), m1.out + m2.out);
  // a removed item keeps its old versions in the index
  rmSync(join(dir, F)); const d = run();
  check('a removed item keeps its saved versions, listed as removed', d.ok && J('index.json').versions['drill-press'].removed === true && existsSync(join(dir, V(1))), d.out);
} finally { rmSync(dir, { recursive:true, force:true }); }
console.log(`=== library tests: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
