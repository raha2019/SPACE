#!/usr/bin/env node
/* Check a pull request's changes to the standard library and write a summary
   (the comment .github/workflows/library-check.yml posts on the pull request).

     node tools/library_pr_check.mjs --base <ref> --head <ref> [--contribution]
          [--body-file <pull request text>] [--out <summary.md>] [--root <repo>]

   It reads the pull request's files with git (git show), as data: nothing in
   the pull request runs. --base is the library as it is now (the base branch),
   --head the pull request; the changed files are those since they diverged.

   Every changed item file must pass the same checks as npm run assets:index
   (checkAsset / checkKit). A contribution (--contribution: a pull request from
   a fork, the "Upload files" path from the app's Contribute page) may also only:
     - add or change <category>/<id>.json files in the library folder;
     - change an item from the version the library has now ("rev" unchanged)
       and leave its history as it is (both are written when it is merged);
     - add new items with ids the library doesn't use yet;
   and its text must agree to CC BY 4.0. versions/, index.json and
   categories.json are made or changed by the maintainer only.
   Exit code 1 when there is a problem. */
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkAsset, checkKit } from './build_asset_index.mjs';

export const LIB = 'standard-library/assets';
const MARK = '<!-- space-library-check -->';
const META = new Set(['kind', 'version', 'rev', 'updated', 'history']);
const MAX = 200 * 1024;

export function runCheck({ base, head, contribution = false, body = '', root = '.' }){
  const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=off', ...a], { cwd:root, encoding:'utf8', maxBuffer:64 << 20 });
  const show = (ref, path) => { try{ return git('show', `${ref}:${path}`); }catch(e){ return null; } };
  const json = t => { try{ return { a:JSON.parse(t) }; }catch(e){ return { err:e.message }; } };
  const problems = [], items = [], other = [];
  const bad = (file, msg) => problems.push({ file, msg });
  // the changed files since the pull request left the base branch
  const z = git('diff', '--name-status', '--no-renames', '-z', `${base}...${head}`).split('\0').filter(Boolean), changes = [];
  for(let i = 0; i + 1 < z.length; i += 2) changes.push({ st:z[i][0], path:z[i + 1] });
  const catsOf = ref => { const r = json(show(ref, `${LIB}/categories.json`) || ''); return new Set(((r.a && r.a.categories) || []).map(c => c.id)); };
  const cats = catsOf(contribution ? base : head);
  // where each id lives now, and in the pull request
  const idsAt = ref => { const m = new Map(); for(const f of git('ls-tree', '-r', '--name-only', ref, '--', LIB + '/').split('\n')){
    const r = f.slice(LIB.length + 1); if(/^[^/]+\/[^/]+\.json$/.test(r) && !r.startsWith('versions/')) m.set(r.split('/')[1].replace(/\.json$/, ''), r); } return m; };
  const baseIds = idsAt(base), headIds = idsAt(head);
  for(const { st, path } of changes){
    if(!path.startsWith(LIB + '/')){ other.push(path); if(contribution) bad(path, `A library contribution changes only files in ${LIB}/<category>/.`); continue; }
    const rel = path.slice(LIB.length + 1);
    if(rel.startsWith('versions/') || rel === 'index.json'){ if(contribution) bad(rel, 'Leave versions/ and index.json as they are: they are written when the pull request is merged.'); continue; }
    if(rel === 'categories.json'){ if(contribution) bad(rel, 'The category list is changed by the maintainer: ask for a new category in the pull request instead.'); continue; }
    if(!/^[^/]+\/[^/]+$/.test(rel) || !rel.endsWith('.json')){
      bad(rel, /\.pdf$/i.test(rel) ? 'PDFs are not kept in the library: link to the datasheet on the maker\'s site instead (in "docs").' : 'Only item files (<category>/<id>.json) belong in the library folder.'); continue; }
    const id = rel.split('/')[1].replace(/\.json$/, '');
    if(st === 'D'){ if(contribution) bad(rel, 'Removing an item is done by the maintainer: say why in the pull request.'); items.push({ rel, kind:'removed', id }); continue; }
    const text = show(head, path);
    if(text == null){ bad(rel, 'Could not read the file.'); continue; }
    if(text.length > MAX){ bad(rel, `The file is ${Math.round(text.length / 1024)} KB; an item file is a few KB.`); continue; }
    const h = json(text); if(h.err){ bad(rel, `Not valid JSON: ${h.err}`); continue; }
    const a = h.a, isKit = a && a.kind === 'space-kit';
    for(const m of (isKit ? checkKit(a, rel, cats) : checkAsset(a, rel, cats))) bad(rel, m.charAt(0).toUpperCase() + m.slice(1) + '.');
    if(isKit && Array.isArray(a.members)) for(const m of a.members) if(m && m.ref && m.ref.id && !headIds.has(m.ref.id)) bad(rel, `Member "${m.ref.id}" is not in the library.`);
    const was = baseIds.get(id), prevText = was ? show(base, `${LIB}/${was}`) : null, prev = prevText != null ? json(prevText).a : null;
    if(was && was !== rel) bad(rel, `The library already has "${id}" (${was}): change that file instead.`);
    if(contribution){
      if(prev && was === rel){
        const vb = prev.rev || 1, vh = a.rev || 1;
        if(vh < vb) bad(rel, `Made from version ${vh}, but the library has version ${vb} now: update the item in SPACE (Library changes), make your change again, and send the new file.`);
        else if(vh > vb) bad(rel, `Leave "rev" at ${vb}: the new version number is set when the pull request is merged.`);
        if(JSON.stringify(prev.history || []) !== JSON.stringify(a.history || [])) bad(rel, 'Leave "history" as it is: the new entry, with who published it, is written when the pull request is merged.');
      } else if(!was){
        if(a.rev != null && a.rev !== 1) bad(rel, 'A new item starts at "rev": 1 (or leave it out).');
        if(Array.isArray(a.history) && a.history.length) bad(rel, 'Leave "history" out of a new item: it is written when the pull request is merged.');
      }
    }
    items.push({ rel, id, kind:prev && was === rel ? 'changed' : 'new', label:(a && a.label) || id, from:prev ? (prev.rev || 1) : null, fields:prev && was === rel ? diff(prev, a) : null });
  }
  if(contribution && !agreed(body)) bad('(pull request text)', 'Agree to publish the values under CC BY 4.0: tick the box in the pull request text, or paste the text from SPACE\'s Contribute page (it ends with that line).');
  return { problems, items, other, contribution };
}
// The licence line from the app's Contribute page, or a ticked box mentioning CC BY 4.0.
export const agreed = body => /^\s*I agree that these values are published under CC BY 4\.0/mi.test(body || '') || /\[[xX]\][^\n]*CC BY 4\.0/.test(body || '');

// Field-by-field changes between two versions of an item: [{ field, was, now }].
export function diff(a, b){
  const out = [], show = v => v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const cut = s => s.length > 90 ? s.slice(0, 87) + '…' : s;
  for(const k of [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]){
    if(META.has(k)) continue;
    if(JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    if(a[k] && b[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) && typeof b[k] === 'object' && !Array.isArray(b[k])){
      for(const s of diff(a[k], b[k])) out.push({ field:`${k}.${s.field}`, was:s.was, now:s.now }); continue; }
    out.push({ field:k, was:cut(show(a[k])), now:cut(show(b[k])) });
  }
  return out;
}

const md = s => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/</g, '&lt;');
export function summary(r){
  const n = r.problems.length, L = [MARK];
  L.push(n ? `### ❌ Library check: ${n} problem${n === 1 ? '' : 's'} to fix` : `### ✅ Library check passed`);
  if(r.contribution) L.push('', 'Thank you for contributing to the SPACE standard library. ' + (n
    ? 'Fix the files below and upload them again to this pull request (Add file → Upload files on your branch); this check runs again by itself.'
    : 'The maintainer will review the values and merge or comment.'));
  if(n){ L.push(''); for(const p of r.problems) L.push(`- **${md(p.file)}**: ${md(p.msg)}`); }
  const items = r.items.filter(i => i.kind !== 'removed');
  if(items.length){ L.push('', '#### What changes');
    for(const i of items){
      L.push('', i.kind === 'new' ? `**New: ${md(i.label)}** (\`${i.rel}\`), version 1 when merged` : `**${md(i.label)}** (\`${i.rel}\`): version ${i.from} → ${i.from + 1} when merged`);
      if(i.fields && i.fields.length){ L.push('', '| Field | Was | Now |', '|---|---|---|'); for(const f of i.fields) L.push(`| ${md(f.field)} | ${md(f.was)} | ${md(f.now)} |`); }
      else if(i.fields) L.push('', '_No values changed (only the version, date or history)._');
    } }
  const gone = r.items.filter(i => i.kind === 'removed'); if(gone.length) L.push('', '#### Removed', ...gone.map(i => `- \`${i.rel}\``));
  if(r.other.length) L.push('', `#### Other files (${r.other.length})`, ...r.other.slice(0, 20).map(f => `- \`${md(f)}\``), r.other.length > 20 ? `- … and ${r.other.length - 20} more` : '');
  L.push('', '<sub>When this is merged, each item becomes its next version in the library, credited to the pull request\'s author and approved by whoever merged it. Old versions are kept. Library data is published under CC BY 4.0.</sub>');
  return L.filter(x => x !== undefined).join('\n') + '\n';
}

if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
  const base = arg('--base'), head = arg('--head');
  if(!base || !head){ console.error('usage: library_pr_check.mjs --base <ref> --head <ref> [--contribution] [--body-file f] [--out f] [--root dir]'); process.exit(2); }
  const body = arg('--body-file') ? readFileSync(arg('--body-file'), 'utf8') : '';
  const r = runCheck({ base, head, contribution:process.argv.includes('--contribution'), body, root:arg('--root') || '.' });
  const text = summary(r);
  if(arg('--out')) writeFileSync(arg('--out'), text); else process.stdout.write(text);
  console.error(r.problems.length ? `library check: ${r.problems.length} problem(s)` : `library check: OK (${r.items.length} item file(s))`);
  process.exit(r.problems.length ? 1 : 0);
}
