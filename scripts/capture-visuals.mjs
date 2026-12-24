/* SPDX-License-Identifier: GPL-3.0-or-later */
// Renders every image used by the README files and social cards from the built
// site. Run "npm run build && npm run build:site" first.
//
//   node scripts/capture-visuals.mjs              all images
//   node scripts/capture-visuals.mjs cover demo   only the names given
//
// Needs Chromium or Chrome (CHROME_PATH, or a Playwright download) and ffmpeg.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url)), assets = path.join(root, 'docs/assets');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = (file, query = '') => pathToFileURL(path.join(root, file)).href + query;

function findChrome() {
  const cache = path.join(homedir(), '.cache/ms-playwright');
  const downloads = existsSync(cache) ? readdirSync(cache).sort().reverse().flatMap(name => [
    path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'), path.join(cache, name, 'chrome-linux64/chrome'), path.join(cache, name, 'chrome-linux/chrome')]) : [];
  const found = [process.env.CHROME_PATH, ...downloads, '/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && existsSync(file));
  if (!found) throw new Error('Chromium was not found. Set CHROME_PATH to its executable.');
  return found;
}
function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] }); let log = '';
    child.stderr.on('data', data => { log += data; });
    child.on('error', reject);
    child.on('close', code => code ? reject(new Error(`${command} failed: ${log.slice(-800)}`)) : resolve());
  });
}

async function openBrowser(directory) {
  const chrome = spawn(findChrome(), ['--headless', '--no-sandbox', '--remote-debugging-port=0', '--allow-file-access-from-files', '--hide-scrollbars',
    '--disable-gpu', '--force-color-profile=srgb', '--user-data-dir=' + path.join(directory, 'profile'), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', data => { log += data; const match = /ws:\/\/\S+/.exec(log); if (match) resolve(match[0]); });
    chrome.on('error', reject); chrome.on('close', () => reject(new Error('Chromium closed early: ' + log.slice(-400))));
  });
  const target = await (await fetch(`http://${new URL(address).host}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl), pending = new Map(), problems = [];
  await new Promise(resolve => { socket.onopen = resolve; });
  let id = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) { const { resolve, reject } = pending.get(message.id); pending.delete(message.id); if (message.error) reject(new Error(message.error.message)); else resolve(message.result); }
    else if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') problems.push(message.params.args.map(value => value.description || value.value).join(' '));
  };
  await send('Page.enable'); await send('Runtime.enable');
  const evaluate = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async()=>{${expression}})()`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  return {
    send, evaluate, problems,
    async open(url, { width, height, scale = 1, dark = false, motion = false }) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: motion ? 'no-preference' : 'reduce' }] });
      await send('Page.navigate', { url }); await sleep(300);
      await evaluate('await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {})))');
    },
    async shot(name, quality) {
      const { data } = await send('Page.captureScreenshot', quality ? { format: 'jpeg', quality } : {});
      await writeFile(path.join(assets, name), Buffer.from(data, 'base64'));
    },
    frame: async () => Buffer.from((await send('Page.captureScreenshot')).data, 'base64'),
    close: () => new Promise(resolve => { chrome.on('close', resolve); chrome.kill(); }),
  };
}

// Fills the window with one part of a page, using that page's own components.
const only = css => `const style = document.createElement('style'); style.textContent = ${JSON.stringify(css)}; document.head.append(style);`;
const READER_ONLY = only('.reveal{opacity:1!important;transform:none!important;transition:none!important}.reader-view{position:fixed;inset:0;height:100vh!important;z-index:9}');
const SETTINGS_ONLY = only('.preview-top,.preview-note{display:none!important}main{padding:0!important}#settings-preview{max-width:none!important;height:100vh!important;padding-top:0!important;border:0!important;border-radius:0!important}');
const READER = "document.querySelector('#reader iframe').contentWindow";
const CARD = READER + ".document.querySelector('[data-local-mdx-popup]').shadowRoot";
async function until(browser, condition, label) {
  for (let i = 0; i < 80; i++) { if (await browser.evaluate(`try{return !!(${condition})}catch{return false}`)) return; await sleep(100); }
  throw new Error('Timed out waiting for ' + label);
}
const centre = (browser, node) => browser.evaluate(`const box=(${node}).getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2,left:box.left,right:box.right}`);
async function openReader(browser, language, options) {
  await browser.open(page('docs/lexibridge/index.html', '?lang=' + language), options);
  await browser.evaluate(READER_ONLY);
  await until(browser, "document.getElementById('reader').dataset.ready", 'the demo');
}
const finished = (browser, count = 4) => until(browser, `[...${CARD}.querySelectorAll('.query-source')].filter(node=>node.dataset.status==='ready').length>=${count}`, 'all sources');
async function press(browser, { x, y }) {
  for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

async function lookup(browser, language, dark, name) {
  await openReader(browser, language, { width: 800, height: 700, scale: 1.5, dark });
  await finished(browser); await sleep(500);
  await browser.shot(name, 90);
}
// Two real views of the settings side by side: the sources and the appearance.
async function settings(browser, language, name, directory) {
  const views = [];
  for (const group of ['sources', 'appearance']) {
    await browser.open(page('docs/interface-preview.html', `?view=settings&lang=${language}`), { width: 760, height: 1330, scale: 1.2 });
    await browser.evaluate(SETTINGS_ONLY + `document.querySelector('[data-settings-nav="${group}"]').click()`);
    await sleep(300);
    const file = path.join(directory, `${name}-${group}.png`); await writeFile(file, await browser.frame()); views.push(file);
  }
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', views[0], '-i', views[1], '-filter_complex',
    '[0]drawbox=x=iw-2:w=2:color=0xcbd5de:t=fill[a];[a][1]hstack', '-frames:v', '1', '-q:v', '5', path.join(assets, name)]);
}

// A real session: every step is a mouse event sent to the page.
async function demo(browser, language, name, directory) {
  await openReader(browser, language, { width: 800, height: 640, motion: true });
  await browser.evaluate(`${READER}.document.dispatchEvent(new (${READER}.KeyboardEvent)('keydown',{key:'Escape'}));
    const cursor=document.createElement('div');cursor.id='cursor';cursor.innerHTML='<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2v20l5-5 4 9 4-2-4-8h7z" fill="#14222d" stroke="#fff" stroke-width="1.6"/></svg>';
    cursor.style.cssText='position:fixed;left:0;top:0;z-index:10;pointer-events:none;transform:translate(640px,560px);transition:transform .55s cubic-bezier(.4,0,.2,1)';document.body.append(cursor)`);
  await sleep(400);
  const frames = []; let recording = true;
  const recorder = (async () => { while (recording) { const at = performance.now(); frames.push({ at, png: await browser.frame() }); await sleep(Math.max(0, 75 - (performance.now() - at))); } })();
  const point = ({ x, y }, time = 420) => browser.evaluate(`const cursor=document.getElementById('cursor');cursor.style.transitionDuration='${time}ms';cursor.style.transform='translate(${x - 2}px,${y - 2}px)'`).then(() => sleep(time + 60));
  const click = async node => { const at = await centre(browser, node); await point(at); await press(browser, at); };
  const mark = word => `[...${READER}.document.querySelectorAll('mark')].find(node=>node.textContent==='${word}')`;
  try {
    await sleep(300);
    await click(mark('network')); await finished(browser); await sleep(500);
    await click(`${CARD}.querySelectorAll('.source-pill')[1]`); await sleep(850);
    await click(`${CARD}.querySelector('[data-theme-toggle]')`); await sleep(1050);
    await click(`${CARD}.querySelector('[data-theme-toggle]')`); await sleep(250);
    await click(`[...${CARD}.querySelectorAll('.action-group button')][0]`); await sleep(700);
    await click(`${CARD}.querySelector('.header-close')`); await sleep(150);
    const phrase = await centre(browser, mark('neural network')), start = { x: phrase.left + 1, y: phrase.y }, end = { x: phrase.right - 1, y: phrase.y };
    await point(start, 380);
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 });
    const dragged = point(end, 400);
    for (let step = 1; step <= 6; step++) { await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + (end.x - start.x) * step / 6, y: end.y, button: 'left', buttons: 1 }); await sleep(55); }
    await dragged;
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', clickCount: 1 });
    await sleep(1000);
    await click(`${CARD}.querySelectorAll('.annotation-color')[2]`); await sleep(100);
    await click(`${CARD}.querySelector('.annotation-actions button')`); await sleep(450);
    await click(`${CARD}.querySelector('.header-close')`); await sleep(1100);
  } finally { recording = false; await recorder; }
  const list = [];
  for (const [index, { at, png }] of frames.entries()) {
    const file = path.join(directory, `${name}-${index}.png`); await writeFile(file, png);
    // A capture that stalls must not hold a half-finished transition on screen.
    list.push(`file '${file}'`, 'duration ' + Math.min(120, (frames[index + 1]?.at ?? at + 100) - at) / 1000);
  }
  const script = path.join(directory, name + '.txt'); await writeFile(script, list.join('\n') + '\n');
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', script, '-filter_complex',
    '[0]fps=12.5,split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', path.join(assets, name)]);
}

const tasks = {
  cover: async browser => { await browser.open(page('examples/cover.html'), { width: 1600, height: 720 }); await browser.shot('cover.jpg', 92); },
  social: async browser => { await browser.open(page('examples/social-preview.html'), { width: 1280, height: 640 }); await browser.shot('social-preview.png'); },
  light: async browser => { await lookup(browser, 'zh', false, 'lookup-light.jpg'); await lookup(browser, 'en', false, 'lookup-light-en.jpg'); },
  dark: async browser => { await lookup(browser, 'zh', true, 'lookup-dark.jpg'); await lookup(browser, 'en', true, 'lookup-dark-en.jpg'); },
  settings: async (browser, directory) => { await settings(browser, 'zh', 'settings-preview.jpg', directory); await settings(browser, 'en', 'settings-preview-en.jpg', directory); },
  site: async browser => { await browser.open(page('docs/lexibridge/index.html', '?lang=zh'), { width: 1440, height: 1080, dark: true }); await browser.shot('site-dark.jpg', 88); },
  demo: async (browser, directory) => { await demo(browser, 'zh', 'lookup-demo.gif', directory); await demo(browser, 'en', 'lookup-demo-en.gif', directory); },
};

const names = process.argv.slice(2), unknown = names.filter(name => !tasks[name]);
if (unknown.length) throw new Error(`Unknown image "${unknown[0]}". Choose from: ${Object.keys(tasks).join(', ')}`);
const directory = await mkdtemp(path.join(tmpdir(), 'lexibridge-visuals-'));
const browser = await openBrowser(directory);
try {
  for (const name of names.length ? names : Object.keys(tasks)) { await tasks[name](browser, directory); console.log('Rendered ' + name); }
  if (browser.problems.length) throw new Error('The page reported errors:\n' + [...new Set(browser.problems)].join('\n'));
} finally {
  await browser.close();
  await rm(directory, { recursive: true, force: true });
}
for (const file of readdirSync(assets).filter(name => /\.(?:jpg|png|gif)$/.test(name)).sort()) console.log(file, (await stat(path.join(assets, file))).size + ' bytes');
