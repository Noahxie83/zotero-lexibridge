import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFile(path.join(root, file), 'utf8');
const REPOSITORY = 'https://github.com/Noahxie83/zotero-lexibridge/';
const PAGES = 'https://noahxie83.github.io/zotero-lexibridge/';

async function markdownFiles() {
  const files = ['docs', '.github'];
  const found = (await readdir(root)).filter(name => name.endsWith('.md'));
  for (const folder of files) for (const name of await readdir(path.join(root, folder), { recursive: true })) {
    if (name.endsWith('.md')) found.push(path.join(folder, name));
  }
  return found;
}
const slug = heading => heading.toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').trim().replace(/\s/g, '-');
const anchors = markdown => new Set([...markdown.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(match => slug(match[1])));

test('every relative link and heading link in the documentation resolves', async () => {
  const broken = [], files = await markdownFiles();
  assert.ok(files.length > 30);
  for (const file of files) {
    const text = (await read(file)).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    const links = [...text.matchAll(/\]\(<?([^)\s>]+)/g), ...text.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
    for (const link of links) {
      let target = link, base = path.dirname(file);
      if (link.startsWith(REPOSITORY + 'blob/main/')) { target = link.slice((REPOSITORY + 'blob/main/').length); base = '.'; }
      else if (link.startsWith(PAGES)) { target = link.slice(PAGES.length).split('?')[0]; base = 'docs'; }
      else if (/^[a-z][a-z\d+.-]*:/i.test(link)) continue;
      const [name, fragment] = target.split('#');
      const resolved = path.normalize(name ? path.join(base, decodeURIComponent(name.split('?')[0])) : file);
      if (!existsSync(path.join(root, resolved))) broken.push(`${file} -> ${link}`);
      else if (fragment && resolved.endsWith('.md') && !anchors(await read(resolved)).has(decodeURIComponent(fragment))) broken.push(`${file} -> ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the documentation index lists every current document', async () => {
  const index = await read('docs/README.md');
  for (const name of await readdir(path.join(root, 'docs'))) {
    if (name.endsWith('.md') && name !== 'README.md') assert.ok(index.includes(`](${name})`), name);
  }
});

test('both READMEs, the notes and the update manifest name the current version', async () => {
  const { version } = JSON.parse(await read('package.json'));
  for (const file of ['README.md', 'README_EN.md']) {
    const text = await read(file);
    assert.ok(text.includes(`release-v${version}-`), file);
    assert.ok(text.includes(`lexibridge-${version}.xpi`), file);
    assert.ok(!/browseWordsAsync|css-tree|Damerau|WeakMap/.test(text), file);
    assert.equal((text.match(/shields\.io\/badge|badge\.svg|\/badge\//g) || []).length >= 4, true, file);
  }
  assert.ok((await read('README.md')).includes('href="README_EN.md"'));
  assert.ok((await read('README_EN.md')).includes('href="README.md"'));
  assert.ok((await read('RELEASE_NOTES.md')).startsWith(`# ${version}\n`));
  const [latest] = Object.values(JSON.parse(await read('updates.json')).addons)[0].updates;
  assert.equal(latest.version, version);
  assert.equal(latest.update_link, `${REPOSITORY}releases/download/v${version}/lexibridge-${version}.xpi`);
  assert.match(latest.update_hash, /^sha256:[\da-f]{64}$/);
});

test('the showcase has share tags, both languages and no source map', async () => {
  const page = await read('docs/lexibridge/index.html'), script = await read('docs/assets/showcase.js');
  const { version } = JSON.parse(await read('package.json'));
  for (const tag of ['og:type', 'og:url', 'og:title', 'og:description', 'og:image']) assert.ok(page.includes(`property="${tag}"`), tag);
  assert.match(page, /property="og:image" content="https:\/\/noahxie83\.github\.io\/zotero-lexibridge\/assets\/social-preview\.png"/);
  assert.match(page, /name="twitter:card" content="summary_large_image"/);
  assert.ok(page.includes(version));
  assert.ok(page.includes('releases/latest'));
  assert.ok(!script.includes('sourceMappingURL'));
  assert.ok(!existsSync(path.join(root, 'docs/assets/showcase.js.map')));
  assert.match(await read('docs/sitemap.xml'), /zotero-lexibridge\/lexibridge\//);
  assert.match(await read('docs/404.html'), /lexibridge\//);
});

test('the English site text contains no Chinese', async () => {
  const english = JSON.parse(await read('examples/site-en.json'));
  const chinese = Object.entries(english).filter(([, text]) => /\p{Script=Han}/u.test(text));
  assert.deepEqual(chinese, []);
});

test('committed images have the published sizes', async () => {
  const png = await readFile(path.join(root, 'docs/assets/social-preview.png'));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 640]);
  for (const name of ['lookup-demo.gif', 'lookup-demo-en.gif']) {
    const gif = await readFile(path.join(root, 'docs/assets', name));
    assert.equal(gif.toString('latin1', 0, 6), 'GIF89a');
    assert.ok(gif.length < 1.2 * 1024 * 1024, `${name}: ${gif.length}`);
  }
});
