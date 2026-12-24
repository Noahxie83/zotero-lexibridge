import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePlacement } from '../src/popup-position.js';
import { createCard } from '../src/render.js';

// These doubles provide only DOM geometry and dispatch; all drag/state behavior
// under test runs through the real card and position controller.
class Surface {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  dispatch(type, values = {}) {
    const event = { type, target: this, button: 0, isPrimary: true, pointerId: 7,
      clientX: 100, clientY: 100, preventDefault() { this.defaultPrevented = true; }, ...values };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
    return event;
  }
  listenerCount() { return [...this.listeners.values()].reduce((n, items) => n + items.size, 0); }
}

class Node extends Surface {
  constructor(tag) {
    super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {};
    this.width = 300; this.height = 200; this.captures = new Set();
  }
  setAttribute(name, value) { this[name] = value; }
  append(...children) { this.children.push(...children); }
  attachShadow() { return this.shadowRoot = new Node('shadow'); }
  getBoundingClientRect() {
    const width = Math.min(this.width, Number.parseFloat(this.style['--popup-room']) || Infinity);
    const height = Math.min(this.height, Number.parseFloat(this.style['--popup-space']) || Infinity);
    const left = Number.parseFloat(this.style.left) || 0;
    const bottomEdge = Number.parseFloat(this.style.bottom);
    const top = Number.isFinite(bottomEdge) ? this.viewport.innerHeight - bottomEdge - height
      : Number.parseFloat(this.style.top) || 0;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  setPointerCapture(id) { this.captures.add(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
}

function setup({ width = 1000, height = 700, x = 100, y = 100, ...options } = {}) {
  const win = new Surface(); win.innerWidth = width; win.innerHeight = height;
  const doc = { defaultView: win, body: new Node('body'), documentElement: new Node('html'),
    createElementNS: (_ns, tag) => Object.assign(new Node(tag), { viewport: win }) };
  win.document = doc;
  const card = createCard(doc, x, y, 'word', () => {}, options);
  const header = card.host.shadowRoot.children[1].children[0];
  return { doc, win, card, header };
}

function drag(header, win, values = {}) {
  header.dispatch('pointerdown');
  win.dispatch('pointermove', { clientX: 140, clientY: 150, pageX: 9000, pageY: 8000, ...values });
  win.dispatch('pointerup');
}

test('blank header dragging uses iframe client coordinates and survives async positioning', () => {
  const { card, header, win } = setup();
  drag(header, win);
  assert.equal(card.host.style.left, '152px');
  assert.equal(card.host.style.top, '168px');
  card.host.height = 350;
  card.position();
  assert.equal(card.host.style.left, '152px');
  assert.equal(card.host.style.top, '168px');
  assert.deepEqual(card.positionState(), { mode: 'manual', left: 152, top: 168, x: 100, y: 100 });
});

test('header title h2 can start a drag while interactive controls and nonprimary presses cannot', () => {
  const { card, header, win } = setup();
  const title = header.children.find(node => node.tagName === 'h2');
  const closeButton = header.children.find(node => node.tagName === 'button');
  const roleButton = new Node('span');
  roleButton.setAttribute('role', 'button');
  const blocked = [closeButton, new Node('input'), new Node('select'), new Node('textarea'), new Node('a'), roleButton];
  for (const target of blocked) {
    header.dispatch('pointerdown', { target });
    win.dispatch('pointermove', { clientX: 500, clientY: 500 });
    win.dispatch('pointerup');
  }
  for (const values of [{ button: 2 }, { isPrimary: false }]) {
    header.dispatch('pointerdown', values);
    win.dispatch('pointermove', { clientX: 500, clientY: 500 });
    win.dispatch('pointerup');
  }
  assert.equal(card.host.style.left, '112px');
  assert.equal(card.host.style.top, '118px');
  assert.equal(card.positionState().mode, 'auto');

  header.dispatch('pointerdown', { target: title });
  assert.equal(header.dataset.dragging, 'true');
  win.dispatch('pointermove', { clientX: 140, clientY: 150 });
  win.dispatch('pointerup');
  assert.equal(header.dataset.dragging, undefined);
  assert.equal(card.host.style.left, '152px');
  assert.equal(card.host.style.top, '168px');
  assert.equal(card.positionState().mode, 'manual');
});

test('corner resize handle updates card dimensions within bounds, viewport limits and invokes onResizeEnd', () => {
  const resized = [];
  const { card, win, doc } = setup({ onResizeEnd: (width, height) => resized.push([width, height]) });
  const surface = card.host.shadowRoot.children[1];
  const handle = card.resizeHandle;
  assert.ok(handle, 'createCard should expose resizeHandle');
  assert.equal(handle['data-mdx-resize'], 'true');
  assert.equal(handle['aria-hidden'], 'true');

  surface.width = 500;
  surface.height = 400;
  doc.documentElement.style.userSelect = 'text';

  handle.dispatch('pointerdown', { clientX: 600, clientY: 500 });
  assert.equal(doc.documentElement.style.userSelect, 'none');
  assert.equal(handle.hasPointerCapture(7), true);
  // Clamps to minimum 320x240
  win.dispatch('pointermove', { clientX: 200, clientY: 100 });
  assert.equal(surface.style.width, '320px');
  assert.equal(surface.style.height, '240px');
  assert.equal(surface.style.maxHeight, '240px');
  // Clamps to viewport limit: left=112, innerWidth=1000 => maxW=880; top=118, innerHeight=700 => maxH=574
  win.dispatch('pointermove', { clientX: 2000, clientY: 2000 });
  assert.equal(surface.style.width, '880px');
  assert.equal(surface.style.height, '574px');
  assert.equal(surface.style.maxHeight, '574px');
  win.dispatch('pointerup');
  assert.equal(doc.documentElement.style.userSelect, 'text');
  assert.equal(handle.hasPointerCapture(7), false);
  assert.deepEqual(resized, [[880, 574]]);

  // Large viewport still clamps at 1000x1000
  win.innerWidth = 2000;
  win.innerHeight = 2000;
  surface.width = 880;
  surface.height = 574;
  handle.dispatch('pointerdown', { clientX: 900, clientY: 700 });
  win.dispatch('pointermove', { clientX: 1600, clientY: 1600 });
  win.dispatch('pointerup');
  assert.equal(surface.style.width, '1000px');
  assert.equal(surface.style.height, '1000px');
  assert.deepEqual(resized, [[880, 574], [1000, 1000]]);

  // Cleanup removes handle listeners
  card.cleanup();
  assert.equal(handle.listenerCount(), 0);
  assert.equal(win.listenerCount(), 0);
});

test('manual snapshot restores across replacement cards and remains independent of pin state', () => {
  const original = setup();
  original.card.pinned = false;
  drag(original.header, original.win);
  const next = setup({ positionState: original.card.positionState() });
  next.card.pinned = true;
  assert.equal(next.card.host.style.left, '152px');
  drag(next.header, next.win);
  assert.equal(next.card.host.style.left, '192px');
  assert.equal(next.card.host.style.top, '218px');
});

test('restoring an automatic snapshot preserves its current location across content changes', () => {
  const previous = setup();
  previous.card.host.height = 700;
  previous.card.position();
  const next = setup({ positionState: previous.card.positionState() });
  assert.equal(next.card.positionState().mode, 'auto');
  assert.equal(next.card.host.style.top, previous.card.host.style.top);
  const top = next.card.host.style.top;
  next.card.host.height = 350;
  next.card.position();
  assert.equal(next.card.host.style.top, top);
});

test('resize clamps current coordinates and oversized content stays inside the minimum margin', () => {
  const { card, header, win } = setup();
  drag(header, win, { clientX: 700, clientY: 500 });
  win.innerWidth = 500; win.innerHeight = 400;
  win.dispatch('resize');
  assert.equal(card.host.style.left, '192px');
  assert.equal(card.host.style.top, '192px');
  win.innerWidth = 1000; win.innerHeight = 700;
  win.dispatch('resize');
  assert.equal(card.host.style.left, '192px');
  assert.equal(card.host.style.top, '192px');
  card.host.width = 1500; card.host.height = 900;
  card.position();
  assert.equal(card.host.style.left, '8px');
  // The chosen top edge stays; the rest of the content scrolls inside.
  assert.equal(card.host.style.top, '192px');
  assert.equal(card.host.getBoundingClientRect().bottom, 692);
});

test('automatic cards stay below the word while content grows and shrinks', () => {
  const { card, win } = setup();
  assert.equal(card.host.style.top, '118px');
  for (const height of [600, 200, 900]) {
    card.host.height = height;
    card.position();
    assert.equal(card.host.style.top, '118px');
    assert.ok(card.host.getBoundingClientRect().bottom <= win.innerHeight - 8);
  }
  win.innerHeight = 200;
  win.dispatch('resize');
  const rect = card.host.getBoundingClientRect();
  assert.ok(rect.top >= 8 && rect.bottom <= 192, 'a tiny window still shows the whole card');
});

const wordAt = (y, x = 100, width = 60) => ({ left: x - width / 2, right: x + width / 2, top: y - 9, bottom: y + 9 });
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test('a growing popup never covers the looked-up word at any height of an 800px viewport', () => {
  for (const known of [true, false]) {
    for (const y of [150, 300, 450, 600, 700]) {
      const word = wordAt(y);
      const { card } = setup({ height: 800, y, ...(known ? { anchorRect: word } : {}) });
      const below = y <= 400;
      for (const height of [230, 300, 380, 460, 540, 580]) {
        card.host.height = height;
        card.position();
        const rect = card.host.getBoundingClientRect(), label = `y=${y} height=${height} rect=${known}`;
        assert.ok(below ? rect.top >= word.bottom : rect.bottom <= word.top, label + ': covers the word');
        assert.ok(rect.top >= 8 && rect.bottom <= 792, label + ': leaves the viewport');
        const room = below ? 792 - word.bottom : word.top - 8;
        assert.ok(rect.height >= Math.min(height, room - 10), label + ': wastes free space');
      }
    }
  }
});

test('the edge next to the word stays fixed while the popup grows', () => {
  const { card } = setup({ height: 800, y: 700, anchorRect: wordAt(700) });
  card.host.height = 230; card.position();
  const { bottom } = card.host.getBoundingClientRect();
  card.host.height = 580; card.position();
  assert.equal(card.host.getBoundingClientRect().bottom, bottom);
  assert.equal(card.host.style.top, 'auto');
});

test('a very low viewport places the popup beside the word at a bounded height', () => {
  for (const [x, side] of [[150, 'right'], [850, 'left']]) {
    const word = wordAt(200, x);
    const { card } = setup({ height: 400, x, y: 200, anchorRect: word });
    card.host.width = 540; card.host.height = 580; card.position();
    const rect = card.host.getBoundingClientRect();
    assert.equal(overlaps(rect, word), false, side);
    assert.ok(side === 'right' ? rect.left >= word.right : rect.right <= word.left);
    assert.ok(rect.top >= 8 && rect.bottom <= 392);
  }
  assert.equal(choosePlacement({ width: 1000, height: 400, x: 150, y: 200, rect: wordAt(200, 150) }).side, 'right');
  // Too small in both directions: stay usable on the roomier vertical side.
  const tiny = choosePlacement({ width: 340, height: 300, x: 170, y: 100 });
  assert.equal(tiny.side, 'below');
  assert.ok(tiny.height >= 160);
});

test('a selection that fills the page is avoided only around the pointer', () => {
  const choice = choosePlacement({ width: 1000, height: 800, x: 500, y: 700, rect: { left: 20, right: 980, top: 40, bottom: 760 } });
  assert.equal(choice.side, 'above');
  assert.equal(choice.zone.top, 682);
});

test('a dragged popup keeps its corner while content grows and the window changes', () => {
  const { card, header, win } = setup({ height: 800, y: 600, anchorRect: wordAt(600) });
  drag(header, win);
  const { left, top } = card.host.getBoundingClientRect();
  card.host.height = 260; card.position();
  assert.deepEqual([card.host.getBoundingClientRect().left, card.host.getBoundingClientRect().top], [left, top]);
  assert.equal(card.positionState().mode, 'manual');
  const next = setup({ height: 800, y: 600, positionState: card.positionState() });
  assert.deepEqual([next.card.host.getBoundingClientRect().left, next.card.host.getBoundingClientRect().top], [left, top]);
});

test('pointer cancellation restores selection, releases capture and ignores further moves', () => {
  const { card, header, win, doc } = setup();
  doc.documentElement.style.userSelect = 'text';
  header.dispatch('pointerdown');
  assert.equal(doc.documentElement.style.userSelect, 'none');
  assert.equal(header.hasPointerCapture(7), true);
  win.dispatch('pointermove', { pointerId: 9, clientX: 500 });
  assert.equal(card.host.style.left, '112px');
  win.dispatch('pointercancel');
  assert.equal(doc.documentElement.style.userSelect, 'text');
  assert.equal(header.hasPointerCapture(7), false);
  win.dispatch('pointermove', { clientX: 500 });
  assert.equal(card.host.style.left, '112px');
});

test('window fallback still drags when pointer capture is unavailable or throws', () => {
  for (const capture of [undefined, () => { throw new Error('unsupported'); }]) {
    const { card, header, win } = setup();
    header.setPointerCapture = capture;
    drag(header, win);
    assert.equal(card.host.style.left, '152px');
  }
});

test('lost capture and window blur end a drag without changing the final manual coordinates', () => {
  for (const end of ['lostpointercapture', 'blur']) {
    const { card, header, win, doc } = setup();
    header.dispatch('pointerdown');
    win.dispatch('pointermove', { clientX: 140, clientY: 150 });
    (end === 'blur' ? win : header).dispatch(end);
    win.dispatch('pointermove', { clientX: 500, clientY: 500 });
    assert.equal(card.host.style.left, '152px');
    assert.notEqual(doc.documentElement.style.userSelect, 'none');
  }
});

test('cleanup composes callbacks despite exceptions and removes all active drag listeners', () => {
  const { card, header, win, doc } = setup();
  const called = [];
  card.addCleanup(() => { called.push('first'); throw new Error('broken external cleanup'); });
  card.addCleanup(() => called.push('second'));
  header.dispatch('pointerdown');
  header.releasePointerCapture = () => { throw new Error('already released'); };
  card.cleanup();
  card.cleanup();
  assert.deepEqual(called, ['first', 'second']);
  assert.notEqual(doc.documentElement.style.userSelect, 'none');
  assert.equal(win.listenerCount(), 0);
  assert.equal(header.listenerCount(), 0);
  header.dispatch('pointerdown');
  win.dispatch('pointermove', { clientX: 500 });
  assert.equal(card.host.style.left, '112px');
});

test('unload runs card cleanup and late registered cleanup executes immediately', () => {
  const { card, header, win, doc } = setup();
  let called = 0;
  card.addCleanup(() => { called++; });
  header.dispatch('pointerdown');
  win.dispatch('unload');
  card.addCleanup(() => { called++; });
  assert.equal(called, 2);
  assert.notEqual(doc.documentElement.style.userSelect, 'none');
  assert.equal(win.listenerCount(), 0);
});
