import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { readFile, writeFile, mkdir, readdir, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
await build({
  entryPoints: [path.join(root, 'src/main.js')],
  outfile: path.join(root, 'addon/content/plugin.js'),
  bundle: true, format: 'iife', globalName: 'LocalDictionaryModule',
  platform: 'browser', target: ['firefox140'], legalComments: 'inline',
});
await cp(path.join(root, 'src/vendor/speex/decoder.wasm'), path.join(root, 'addon/content/speex-decoder.wasm'));
await mkdir(path.join(root, 'addon/licenses'), { recursive: true });
for (const [src, dest] of [
  ['LICENSE', 'LICENSE'], ['THIRD_PARTY.md', 'THIRD_PARTY.md'],
  ['node_modules/pako/LICENSE', 'licenses/pako.txt'],
  ['node_modules/parse5/LICENSE', 'licenses/parse5.txt'],
  ['node_modules/entities/LICENSE', 'licenses/entities.txt'],
  ['node_modules/css-tree/LICENSE', 'licenses/css-tree.txt'],
  ['node_modules/source-map-js/LICENSE', 'licenses/source-map-js.txt'],
  ['src/vendor/lzo1x.ts', 'licenses/lzo1x-source.ts'],
  ['src/vendor/NOTICE.md', 'licenses/lzo1x-NOTICE.md'],
  ['src/vendor/ripemd128.ts', 'licenses/ripemd128-source.ts'],
  ['src/vendor/js-mdict-LICENSE', 'licenses/js-mdict-MIT.txt'],
  ['src/vendor/speex/upstream/COPYING', 'licenses/speex-BSD.txt'],
  ['src/vendor/speex/assembly-MIT-LICENSE', 'licenses/speex-assembly-MIT.txt'],
  ['src/vendor/speex/NOTICE.md', 'licenses/speex-NOTICE.md'],
  ['src/vendor/speex/LLVM-LICENSE', 'licenses/LLVM-LICENSE.txt'],
  ['src/vendor/speex/WASI-LIBC-LICENSE', 'licenses/WASI-LIBC-LICENSE.txt'],
  ['src/vendor/speex/WASI-LICENSE-APACHE', 'licenses/WASI-LICENSE-APACHE.txt'],
  ['src/vendor/speex/WASI-LICENSE-APACHE-LLVM', 'licenses/WASI-LICENSE-APACHE-LLVM.txt'],
  ['src/vendor/speex/WASI-LICENSE-MIT', 'licenses/WASI-LICENSE-MIT.txt'],
  ['src/vendor/speex/WASI-MUSL-COPYRIGHT', 'licenses/WASI-MUSL-COPYRIGHT.txt'],
  ['src/vendor/speex/WASI-CLOUDLIBC-LICENSE', 'licenses/WASI-CLOUDLIBC-LICENSE.txt'],
]) await cp(path.join(root, src), path.join(root, 'addon', dest));
const files = {};
// A fixed timestamp keeps the archive byte-reproducible so updates.json hashes stay valid.
const FIXED_MTIME = Date.UTC(2026, 0, 1);
async function walk(dir, prefix = '') {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    const name = prefix + ent.name;
    if (ent.isDirectory()) await walk(path.join(dir, ent.name), name + '/');
    else files[name] = [new Uint8Array(await readFile(path.join(dir, ent.name))), { mtime: FIXED_MTIME }];
  }
}
await walk(path.join(root, 'addon'));
const manifest = JSON.parse(await readFile(path.join(root, 'addon/manifest.json'), 'utf8'));
await mkdir(path.join(root, 'dist'), { recursive: true });
const suffixIndex = process.argv.indexOf('--suffix');
const suffix = suffixIndex < 0 ? '' : process.argv[suffixIndex + 1];
if (suffixIndex >= 0 && (!suffix || !/^[a-z0-9-]{1,40}$/i.test(suffix))) throw new Error('Pass a safe --suffix for a separately named local test package.');
const artifactTag = suffix ? `-${suffix}` : '';
const name = `lexibridge-${manifest.version}${artifactTag}.xpi`;
const out = path.join(root, 'dist', name);
const xpi = zipSync(files, { level: 6 });
await writeFile(out, xpi);
await writeFile(path.join(root, `dist/SHA256SUMS${artifactTag}.txt`), createHash('sha256').update(xpi).digest('hex') + '  ' + name + '\n');
console.log(out);
