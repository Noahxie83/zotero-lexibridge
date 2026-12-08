import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountNativeDefinition, prepareNativeDefinition, ResourceScope } from '../src/native-render.js';
import * as render from '../src/render.js';
import { setSpeexLoader } from '../src/speex.js';
import { speexSilence } from './fixtures.mjs';

class TestNode extends EventTarget {
  attrs = {};
  dataset = {};
  style = {};
  children = [];
  classes = new Set();
  classList = { add: name => this.classes.add(name) };

  constructor(tag, text) { super(); this.tag = tag; this.text = text; }
  append(...nodes) {
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  appendChild(node) { this.append(node); }
  setAttribute(name, value) {
    this.attrs[name] = value;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = value;
  }
  removeAttribute(name) { delete this.attrs[name]; if (name === 'src') delete this.src; }
  matches(selector) {
    return selector.split(',').some(part => part.startsWith('[') ? Object.hasOwn(this.attrs, part.slice(1, -1)) : this.tag === part);
  }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  getBoundingClientRect() { return { height: 80 }; }
  remove() { this.parentNode.children = this.parentNode.children.filter(child => child !== this); }
  toJSON() { return { tag: this.tag, text: this.text, attrs: this.attrs, classes: [...this.classes], children: this.children }; }
}

function makeDoc(create = tag => new TestNode(tag)) {
  return Object.assign(new EventTarget(), {
    body: Object.assign(new TestNode('body'), { scrollHeight: 80 }), head: new TestNode('head'),
    defaultView: { ResizeObserver: class { observe() {} disconnect() {} } },
    createElementNS: (_, tag) => create(tag),
    createDocumentFragment: () => new TestNode('#fragment'), createTextNode: text => new TestNode('#text', text),
    querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
  });
}

function mount(t, plan, scope, startPlayback = async () => {}) {
  const frame = makeDoc(), media = [], statuses = [], played = [], diagnostics = [];
  let player, settled;
  const doc = makeDoc(tag => {
    const node = new TestNode(tag);
    if (tag === 'iframe') node.contentDocument = frame;
    if (tag === 'audio') {
      media.push(node);
      Object.assign(node, { play: () => startPlayback(node), pause: () => { node.paused = true; } });
    }
    return node;
  });
  const dispose = mountNativeDefinition(doc, doc.body, plan, scope, {
    onAudio: event => { if (event.keys) player = event; else played.push(event.played); },
    onStatus: status => statuses.push(status),
    onResourceStatus: () => { diagnostics.push([...scope.missing]); settled?.(); },
    onError: error => assert.fail(error),
  });
  t.after(() => { if (doc.body.children.length) dispose(); });
  doc.body.children[0].dispatchEvent(new Event('load'));
  return {
    frame, media, statuses, played, diagnostics, player, dispose,
    async activate(target, key) {
      const event = new Event(key ? 'keydown' : 'click', { cancelable: true });
      Object.defineProperties(event, { target: { value: target }, key: { value: key } });
      const done = new Promise(resolve => { settled = resolve; });
      frame.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
      await done;
    },
  };
}

function openScope(t, files = {}) {
  const reads = [], blobs = [], revoked = [];
  const scope = new ResourceScope({ read: async key => {
    reads.push(key);
    return Object.hasOwn(files, key) ? { key, ...files[key] } : null;
  } }, {
    Blob, setTimeout, crypto: { getRandomValues: bytes => bytes.fill(0) },
    URL: {
      createObjectURL: blob => 'blob:' + blobs.push(blob),
      revokeObjectURL: url => revoked.push(url),
    },
  });
  t.after(() => scope.close());
  const resolveAudio = t.mock.method(scope, 'audioURL');
  return { scope, reads, blobs, revoked, audioKeys: () => resolveAudio.mock.calls.map(({ arguments: [key] }) => key) };
}

const mp3 = { bytes: Uint8Array.of(1, 2, 3), mime: 'audio/mpeg' };

test('Native audio controls defer all reads and Speex initialization through mount', async t => {
  const speex = { bytes: speexSilence(4, 1), mime: 'audio/ogg' };
  const { scope, reads, blobs, revoked, audioKeys } = openScope(t, { 'a.spx': speex, 'b.spx': speex, 'c.spx': speex, 'd.mp3': mp3 });
  let wasmLoads = 0;
  setSpeexLoader(() => {
    wasmLoads++;
    return readFile(new URL('../src/vendor/speex/decoder.wasm', import.meta.url));
  });
  t.after(() => setSpeexLoader(undefined));
  const instantiate = t.mock.method(WebAssembly, 'instantiate');
  const assertIdle = () => {
    assert.deepEqual({ audioURL: audioKeys(), reads, wasmLoads, instantiations: instantiate.mock.callCount() },
      { audioURL: [], reads: [], wasmLoads: 0, instantiations: 0 });
  };
  const html = '<a href="sound://a.spx">发音</a><audio src="b.spx" autoplay preload="auto"></audio>' +
    '<audio><source src="c.spx" type="audio/ogg; codecs=speex"><source src="d.mp3"></audio><audio name="meta"></audio>';
  const plan = await prepareNativeDefinition(html, scope);
  assertIdle();
  const { frame, media, played, player, activate, dispose } = mount(t, plan, scope);
  assertIdle();
  assert.deepEqual(media, [], 'mount must not create a player in the parent document');
  const controls = frame.querySelectorAll('[data-mdx-audio]');
  assert.deepEqual(player.keys, ['a.spx', 'b.spx', 'c.spx']);
  assert.deepEqual(controls.map(node => node.dataset.mdxAudio), player.keys);
  for (const control of controls) {
    assert.equal(control.attrs.role, 'button');
    assert.equal(control.attrs.tabindex, '0');
    assert.ok(control.attrs['aria-label']);
    assert.match(control.attrs.title, /SPX\/Speex/);
  }
  assert.match(controls[2].attrs.title, /MP3/);
  assert.deepEqual(JSON.parse(controls[2].dataset.mdxAudioCandidates), [
    { key: 'c.spx', type: 'audio/ogg; codecs=speex' }, { key: 'd.mp3', type: 'audio/mpeg' },
  ]);
  assert.equal(frame.querySelectorAll('audio,source').filter(node => node.attrs.src).length, 0);
  const [metadata] = frame.querySelectorAll('audio');
  assert.equal(metadata?.attrs.name, 'meta');
  assert.equal(metadata.dataset.mdxAudio, undefined);

  await activate(controls[1]);
  assert.deepEqual(audioKeys(), ['b.spx']);
  assert.deepEqual(reads, ['b.spx']);
  assert.equal(wasmLoads, 1);
  assert.equal(instantiate.mock.callCount(), 1);
  assert.deepEqual(played, ['b.spx']);
  assert.equal(media[0].src, 'blob:1');
  assert.equal(blobs[0].type, 'audio/wav');
  assert.equal(Buffer.from(await blobs[0].arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
  dispose(); scope.close();
  assert.equal(media[0].paused, true);
  assert.deepEqual(revoked, ['blob:1']);
});

for (const [reason, key, first, startFirst] of [
  ['missing', 'Enter', null],
  ['invalid Speex', ' ', { bytes: Uint8Array.of(1), mime: 'audio/ogg' }],
  ['unsupported format', undefined, mp3, () => Promise.reject(new DOMException('unsupported', 'NotSupportedError'))],
  ['media error during startup', undefined, mp3, media => {
    queueMicrotask(() => media.dispatchEvent(new Event('error')));
    return new Promise(() => {});
  }],
]) {
  test(`A native audio control falls back after ${reason}`, async t => {
    const firstKey = reason === 'invalid Speex' ? 'first.spx' : 'first.mp3';
    const { scope, reads, revoked, audioKeys } = openScope(t, { ...(first && { [firstKey]: first }), 'next.mp3': mp3 });
    const plan = await prepareNativeDefinition(`<audio><source src="${firstKey}"><source src="next.mp3"></audio>`, scope);
    const attempts = [];
    const { frame, played, statuses, diagnostics, activate, dispose } = mount(t, plan, scope, async media => {
      attempts.push(media.src);
      if (startFirst && attempts.length === 1) await startFirst(media);
    });
    const [control] = frame.querySelectorAll('[data-mdx-audio]');
    assert.ok(control, 'the native <audio> must mount as a controlled player');
    await activate(control, key);
    assert.deepEqual(audioKeys(), [firstKey, 'next.mp3']);
    assert.deepEqual(reads, [firstKey, 'next.mp3']);
    assert.deepEqual(attempts, startFirst ? ['blob:1', 'blob:2'] : ['blob:1']);
    assert.deepEqual(played, ['next.mp3']);
    assert.deepEqual(statuses, ['正在读取发音…', '正在播放发音']);
    assert.deepEqual(diagnostics, [[]]);
    if (reason === 'missing') {
      assert.equal(await scope.audioURL(firstKey), '');
      assert.ok(scope.missing.has(firstKey), 'a required lookup still reports a cached miss');
    }
    dispose(); scope.close();
    assert.deepEqual(revoked, attempts);
  });
}

test('The popup first key carries native fallback even when a sound link shares it', async t => {
  const { scope, audioKeys } = openScope(t, { 'next.mp3': mp3 });
  const plan = await prepareNativeDefinition('<a href="sound://first.spx">发音</a>' +
    '<audio src="first.spx"><source src="next.mp3"></audio>', scope);
  const { frame, player, played, activate } = mount(t, plan, scope);
  assert.deepEqual(player.keys, ['first.spx']);
  await activate(frame.querySelectorAll('[data-mdx-audio]')[0]);
  assert.deepEqual(audioKeys(), ['first.spx'], 'the link keeps its own candidate list');
  await player.play(player.keys[0]);
  assert.deepEqual(audioKeys(), ['first.spx', 'first.spx', 'next.mp3']);
  await player.play(['missing.mp3', 'next.mp3']);
  assert.deepEqual(audioKeys().slice(-2), ['missing.mp3', 'next.mp3']);
  assert.deepEqual(played, ['next.mp3', 'next.mp3']);
});

test('Playback policy denial is reported for the popup key and stops subsequent candidates', async t => {
  const { scope, audioKeys } = openScope(t, { 'blocked.mp3': mp3, 'next.mp3': mp3 });
  const plan = await prepareNativeDefinition('<audio src="missing.spx"><source src="blocked.mp3"><source src="next.mp3"></audio>', scope);
  const { player, played, statuses, diagnostics } = mount(t, plan, scope, async () => {
    throw new DOMException('autoplay denied', 'NotAllowedError');
  });
  assert.deepEqual(player.keys, ['missing.spx']);
  await player.play(player.keys[0]);
  assert.deepEqual(audioKeys(), ['missing.spx', 'blocked.mp3']);
  assert.deepEqual(played, []);
  assert.match(statuses.at(-1), /^发音播放失败：播放权限被阻止/);
  assert.deepEqual(diagnostics, [['missing.spx（autoplay denied）']]);
});

test('A native audio key retains URL-encoded filename punctuation on playback', async t => {
  const key = 'dialect#1?.mp3';
  const { scope, reads } = openScope(t, { [key]: mp3 });
  const plan = await prepareNativeDefinition('<audio src="dialect%231%3F.mp3"></audio>', scope);
  const { player, played } = mount(t, plan, scope);
  assert.deepEqual(player.keys, [key]);
  await player.play(key);
  assert.deepEqual(reads, [key]);
  assert.deepEqual(played, [key]);
});

test('Closing the native view cancels a pending candidate before it can fall back', async t => {
  let release;
  const reads = [];
  const scope = new ResourceScope({ read: key => {
    reads.push(key);
    return new Promise(resolve => { release = resolve; });
  } });
  t.after(() => scope.close());
  const plan = await prepareNativeDefinition('<audio src="first.spx"><source src="next.mp3"></audio>', {
    audioURL: async () => '', missing: new Set(),
  });
  const { player, played, diagnostics, dispose } = mount(t, plan, scope);
  assert.deepEqual(player.keys, ['first.spx']);
  const pending = player.play('first.spx');
  await Promise.resolve();
  assert.ok(release);
  dispose(); scope.close(); release(null);
  await pending;
  assert.deepEqual(reads, ['first.spx']);
  assert.deepEqual(played, []);
  assert.deepEqual(diagnostics, []);
});

test('Unsafe audio sources are inert and other media keep their local source filtering', async t => {
  const { scope, reads, audioKeys } = openScope(t, {
    'clip.mp4': { bytes: Uint8Array.of(1), mime: 'video/mp4' },
  });
  const plan = await prepareNativeDefinition(`
    <audio src="https://evil.example/a.mp3" controls></audio>
    <audio src="javascript:alert(1)" data-mdx-audio="injected.mp3"></audio>
    <audio><source src="//evil.example/b.mp3"><source src="%2e%2e/outside.spx"></audio>
    <audio src="file:///outside.mp3"><source src="./local/../valid.mp3" type="audio/mpeg"></audio>
    <video><source src="clip.mp4" type="video/mp4"><source src="https://evil.example/clip.mp4"></video>
    <picture><source srcset="https://evil.example/picture.png"></picture>`, scope);
  const { frame, player } = mount(t, plan, scope);
  assert.deepEqual(audioKeys(), []);
  assert.deepEqual(reads, ['clip.mp4']);
  assert.deepEqual(player.keys, ['valid.mp3']);
  for (const audio of frame.querySelectorAll('audio')) {
    assert.equal(audio.attrs.src, undefined);
    assert.equal(audio.attrs.controls, undefined);
  }
  assert.deepEqual(frame.querySelectorAll('source').filter(node => node.attrs.src).map(node => node.attrs),
    [{ type: 'video/mp4', src: 'blob:1' }]);
  assert.ok(frame.querySelectorAll('source').every(node => !node.attrs.srcset));
});

function freezeTree(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  Object.freeze(value);
  for (const child of Object.values(value)) freezeTree(child, seen);
}

test('A single read-only definition AST is reusable across both renderers', async t => {
  const html = '<style>p { background: url(https://evil.example/remote.png) }</style>' +
    '<p onclick="bad()"><script>bad()</script><img src="https://evil.example/image.png">safe</p>' +
    '<vp-gs><vpform>past</vpform><vp-g>ran</vp-g><vpform>participle</vpform><vp-g>run</vp-g></vp-gs>' +
    '<xhtml:ol start="3"><xhtml:li>item</xhtml:li></xhtml:ol><audio src="local.spx"></audio>';
  const { scope, reads } = openScope(t);
  const expectedText = JSON.stringify(render.renderDefinition(makeDoc(), html));
  const expectedNative = JSON.stringify(await prepareNativeDefinition(html, scope));
  const parsed = render.parseDefinitionFragment(html);
  freezeTree(parsed);
  const options = { parsed };
  // Both renderers may check the length, but any attempt to tokenize again fails.
  const guardedHtml = new Proxy(new String(html), { get(buffer, key) {
    assert.equal(key, 'length', 'the supplied parse tree must bypass the parser');
    return buffer.length;
  } });
  for (const input of [html, guardedHtml]) {
    assert.equal(JSON.stringify(render.renderDefinition(makeDoc(), input, options)), expectedText);
    assert.equal(JSON.stringify(await prepareNativeDefinition(input, scope, options)), expectedNative);
  }
  assert.match(expectedText, /dict-form-row/);
  assert.match(expectedNative, /data-mdx-prefixed-list/);
  assert.match(expectedNative, /url\(data:,\)/);
  assert.doesNotMatch(expectedText + expectedNative, /onclick|bad\(\)/);
  assert.deepEqual(reads, []);

  const oversized = 'x'.repeat(4_000_001);
  assert.throws(() => render.parseDefinitionFragment(oversized), /词条过大/);
  assert.throws(() => render.renderDefinition(makeDoc(), oversized, options), /词条过大/);
  await assert.rejects(prepareNativeDefinition(oversized, scope, options), /词条过大/);
});
