#!/usr/bin/env node
/* Writes the logo and icon files from the one drawing in app/js/brand.js.
     npm run brand                       SVG files, then PNG and ICO files (Playwright, installed Edge)
     node tools/build_brand.mjs --check  exit 1 when an SVG file differs from the drawing */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = join(ROOT, 'brand');
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, 'js', 'brand.js'), 'utf8'), ctx);
const B = ctx.Brand;

const files = { 'icon.svg': B.icon({ height:96 }), 'icon-small.svg': B.icon({ height:32, small:true }) };
for(const [on, suffix] of [['light', ''], ['dark', '-dark'], ['white', '-white'], ['black', '-black']]){
  files[`logo${suffix}.svg`] = B.logo({ on, height:56 });
  files[`logo-full${suffix}.svg`] = B.full({ on, height:96 });
  files[`mark${suffix}.svg`] = B.mark({ on, height:56 });
}

if(process.argv.includes('--check')){
  const bad = Object.keys(files).filter(f => !existsSync(join(OUT, f)) || readFileSync(join(OUT, f), 'utf8').trim() !== files[f]);
  if(bad.length){ console.error(`app/brand is out of date (${bad.join(', ')}): run npm run brand`); process.exit(1); }
  console.log(`brand: ${Object.keys(files).length} logo files match app/js/brand.js`);
  process.exit(0);
}

mkdirSync(OUT, { recursive:true });
for(const [f, s] of Object.entries(files)) writeFileSync(join(OUT, f), s + '\n');

const { chromium } = await import('playwright');
const browser = await chromium.launch({ channel:'msedge' });
async function png(path, w, h, html, bg){
  const page = await browser.newPage({ viewport:{ width:w, height:h } });
  await page.setContent(`<body style="margin:0;background:${bg || 'transparent'}">${html}</body>`);
  const data = await page.screenshot({ path, omitBackground:!bg });
  await page.close();
  return data;
}
const block = s => s.replace('<svg ', '<svg style="display:block" ');
const small = {};
for(const n of [16, 32, 48]) small[n] = await png(join(OUT, `icon-${n}.png`), n, n, block(B.icon({ height:n, small:true })));
await png(join(OUT, 'icon-180.png'), 180, 180, block(B.icon({ height:180, square:true })));
for(const n of [192, 512]) await png(join(OUT, `icon-${n}.png`), n, n, block(B.icon({ height:n })));
await png(join(OUT, 'icon-maskable-512.png'), 512, 512, block(B.icon({ height:512, maskable:true })));

// favicon.ico: the three small PNGs in one file
const sizes = [16, 32, 48], head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((n, i) => { const o = 6 + 16 * i; head[o] = n; head[o + 1] = n; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(small[n].length, o + 8); head.writeUInt32LE(at, o + 12); at += small[n].length; });
writeFileSync(join(OUT, 'favicon.ico'), Buffer.concat([head, ...sizes.map(n => small[n])]));

// for Word, PowerPoint and email
for(const [on, suffix] of [['light', ''], ['dark', '-dark']]){
  await png(join(OUT, `logo${suffix}.png`), Math.ceil(240 * B.ratio), 240, block(B.logo({ on, height:240 })));
  await png(join(OUT, `logo-full${suffix}.png`), Math.ceil(480 * B.fullRatio), 480, block(B.full({ on, height:480 })));
}
// GitHub's social preview (Settings → General → Social preview), 1280 × 640
await png(join(ROOT, '..', '.github', 'social-preview.png'), 1280, 640, `
  <div style="box-sizing:border-box;width:1280px;height:640px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#e6ecf5;font-family:'Segoe UI',Arial,sans-serif;
    background-image:linear-gradient(rgba(90,169,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(90,169,255,.07) 1px,transparent 1px);background-size:40px 40px">
    ${block(B.full({ on:'dark', height:330 }))}
    <div style="margin-top:52px;font-size:36px;color:#9aa6bd">Makerspace layout &amp; safety</div>
  </div>`, '#0e1116');
await browser.close();
console.log(`brand: wrote ${Object.keys(files).length} SVG, 11 PNG and 1 ICO files to app/brand, and .github/social-preview.png`);
