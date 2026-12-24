/* SPDX-License-Identifier: GPL-3.0-or-later */
import { build } from 'esbuild';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { deflate } from 'pako';
import { makeDictionary } from '../tests/fixtures.mjs';
import { dictionaries, entries, diagram, tone, wordForms } from '../examples/demo-dictionaries.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// pako gives the same bytes on every machine, so CI can compare the built page.
const dictionary = (pairs, options) => makeDictionary(pairs, { ...options, deflate }).toString('base64');
const files = {}, wav = tone();
for (const item of dictionaries) {
  const definitions = [...Object.entries(entries).map(item.entry), wordForms].sort((a, b) => a[0].localeCompare(b[0], 'en'));
  files[item.path] = dictionary(definitions);
  files[item.path.replace('.mdx', '.mdd')] = dictionary([['style.css', Buffer.from(item.style)], ['tone.wav', wav]], { binary: true, keyBlockSize: 1, recordChunk: 8192 });
  // The second volume shows that numbered MDD files are found automatically.
  files[item.path.replace('.mdx', '.2.mdd')] = dictionary([['images/network.svg', Buffer.from(diagram)]], { binary: true });
}
// Source maps stay out of docs/, which GitHub Pages publishes.
const bundle = await build({ entryPoints: [path.join(root, 'examples/showcase.js')], bundle: true, platform: 'browser', format: 'iife',
  target: 'es2022', minify: true, write: false, loader: { '.wasm': 'binary' }, legalComments: 'none' });
const script = bundle.outputFiles[0].text;
const esc = text => text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
let licenses = 'LexiBridge - GPL-3.0-or-later\n'+await readFile(path.join(root,'LICENSE'),'utf8');
for(const name of (await readdir(path.join(root,'addon/licenses'))).sort()) licenses += '\n\n--- '+name+' ---\n'+await readFile(path.join(root,'addon/licenses',name),'utf8');
licenses += '\n\n--- LXGW ZhenKai Slab GB (website display font) ---\n'+(await readFile(path.join(root,'docs/assets/fonts/OFL-ZhenKai.txt'),'utf8')).replace(/[ \t]+$/gm,'');
const displayFont = 'data:font/woff2;base64,'+(await readFile(path.join(root,'docs/assets/fonts/lxgw-zhenkai-cover.woff2'))).toString('base64');
const logo = 'data:image/svg+xml;base64,'+(await readFile(path.join(root,'docs/assets/wordmark.svg'))).toString('base64');
const icon = 'data:image/svg+xml;base64,'+(await readFile(path.join(root,'addon/icons/local-mdx.svg'))).toString('base64');
const hero = 'data:image/webp;base64,'+(await readFile(path.join(root,'docs/assets/reading-desk.webp'))).toString('base64');
const manifest = JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
const template = await readFile(path.join(root,'examples/template.html'),'utf8');
const siteCSS = await readFile(path.join(root,'examples/site.css'),'utf8');
const pageScript = await readFile(path.join(root,'examples/page.js'),'utf8');
const english = JSON.parse(await readFile(path.join(root, 'examples/site-en.json'), 'utf8'));
const used = new Set(['title', 'description', ...[...template.matchAll(/data-i18n="([^"]+)"/g)].map(match => match[1]),
  ...[...template.matchAll(/data-i18n-attr="([^"]+)"/g)].flatMap(match => match[1].split(';').map(pair => pair.split(':')[1]))]);
const unmatched = [...used].filter(key => !(key in english)).concat(Object.keys(english).filter(key => !used.has(key)));
if (unmatched.length) throw new Error('examples/site-en.json does not match the template: ' + unmatched.join(', '));

const SITE = 'https://noahxie83.github.io/zotero-lexibridge/';
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const demoData = { dictionaries: dictionaries.map(({ path, name, nameEn }) => ({ path, name, nameEn })), files };
const fill = (html, values) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`__${name}__`, () => value), html);
const shared = {
  SITE_CSS: siteCSS, WORDMARK: logo, ICON: icon, ENGLISH: json(english), DATA: json(demoData), PAGE_SCRIPT: pageScript,
  LICENSES: esc(licenses.replace(/[ \t]+$/gm, '')), VERSION: manifest.version, SITE_URL: SITE,
  DOCS: 'https://github.com/Noahxie83/zotero-lexibridge/blob/main/docs/',
};
// The downloaded page keeps every resource inline, so it opens offline.
const offline = fill(template, { ...shared, DISPLAY_FONT_PRELOAD: '', DISPLAY_FONT: displayFont, HERO_IMAGE: hero, PREVIEW_URL: SITE + 'interface-preview.html', BUNDLE: script.replace(/<\/script/gi, '<\\/script') });
// The website caches images and fonts, and loads the demo when it comes into view.
const online = fill(template
  .replace('src="__HERO_IMAGE__"', 'src="../assets/reading-desk.webp" srcset="../assets/reading-desk-768.webp 768w, ../assets/reading-desk.webp 1536w" sizes="(max-width:767px) calc(100vw - 40px), (max-width:1248px) 50vw, 590px"')
  .replace('<script>__BUNDLE__</script>', '')
  .replace('<script>__PAGE_SCRIPT__', '<script id="demo-loader" data-src="../assets/showcase.js"></script><script>__PAGE_SCRIPT__'), {
  ...shared, DISPLAY_FONT: '../assets/fonts/lxgw-zhenkai-cover.woff2', PREVIEW_URL: '../interface-preview.html',
  DISPLAY_FONT_PRELOAD: '<link rel="preload" href="../assets/fonts/lxgw-zhenkai-cover.woff2" as="font" type="font/woff2" crossorigin>',
});
const redirect = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=./lexibridge/"><link rel="canonical" href="${SITE}lexibridge/"><title>LexiBridge 词译桥</title><script>location.replace('./lexibridge/'+location.search+location.hash)</script><p><a href="./lexibridge/">LexiBridge 词译桥</a></p></html>`;
for (const [name, content] of [
  ['docs/assets/showcase.js', script], ['docs/lexibridge/index.html', online], ['docs/index.html', redirect], ['docs/.nojekyll', ''],
  ['docs/404.html', fill(await readFile(path.join(root, 'examples/404.html'), 'utf8'), { ICON: icon })],
  [`dist/lexibridge-demo-${manifest.version}.html`, offline],
]) {
  await mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await writeFile(path.join(root, name), content);
}
console.log('Built standalone showcase: ' + Buffer.byteLength(offline) + ' bytes');
