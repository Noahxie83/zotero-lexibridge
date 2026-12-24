/* SPDX-License-Identifier: GPL-3.0-or-later */
// Minimal DOM double shared by the 1.7.0 interface tests.
export const descendants = node => [node, ...(node.children || []).flatMap(descendants)];

function matchesSimple(node, simple) {
  let rest = simple.trim();
  if (!rest) return false;
  const tagMatch = rest.match(/^[a-z0-9-]+/i);
  if (tagMatch) {
    const nodeTag = String(node.localName || node.tagName || '').toLowerCase();
    if (nodeTag !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    if (rest.startsWith('.')) {
      const clsMatch = rest.match(/^\.([a-z0-9_-]+)/i);
      if (!clsMatch) return false;
      const classes = String(node.className || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(clsMatch[1])) return false;
      rest = rest.slice(clsMatch[0].length);
    } else if (rest.startsWith('[')) {
      const attrMatch = rest.match(/^\[([^\]=]+)(?:="([^"]*)")?\]/);
      if (!attrMatch) return false;
      const [, attr, expected] = attrMatch;
      const value = node.getAttribute(attr);
      if (value === null) return false;
      if (expected !== undefined && value !== expected) return false;
      rest = rest.slice(attrMatch[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(node, selector) {
  return selector.split(',').some(part => {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || !matchesSimple(node, tokens.at(-1))) return false;
    let current = node.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (current && !matchesSimple(current, tokens[i])) current = current.parentNode;
      if (!current) return false;
      current = current.parentNode;
    }
    return true;
  });
}

export class DomNode extends EventTarget {
  children = [];
  childNodes = [];
  dataset = {};
  attributes = {};
  style = {};
  parentNode = null;
  isConnected = true;
  hidden = false;
  open = false;
  disabled = false;
  checked = false;
  value = '';
  focused = 0;
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
    this.localName = tag.startsWith('#') ? undefined : tag.replace(/^html:/i, '').toLowerCase();
    this.nodeType = tag === '#text' ? 3 : 1;
    this.classList = {
      add: (...names) => {
        const set = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        this.className = [...set].join(' ');
      },
      contains: name => String(this.className || '').split(/\s+/).includes(name),
      remove: (...names) => { this.className = String(this.className || '').split(/\s+/).filter(name => name && !names.includes(name)).join(' '); },
      toggle: (name, force) => {
        const on = force ?? !this.classList.contains(name);
        if (on) this.classList.add(name); else this.classList.remove(name);
        return on;
      },
    };
  }

  get firstChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }
  get nodeValue() { return this.#text; }
  set nodeValue(value) { this.#text = String(value); }

  _syncChildNodes() { this.childNodes = this.children.slice(); }

  _detach(node) {
    if (node.parentNode) {
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
      node.parentNode._syncChildNodes();
    }
    node.parentNode = this;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const text = this.ownerDocument.createTextNode(node);
        this._detach(text);
        this.children.push(text);
      } else {
        this._detach(node);
        this.children.push(node);
      }
    }
    this._syncChildNodes();
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      this._detach(node);
      this.children.unshift(node);
    }
    this._syncChildNodes();
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.#text = '';
    this.append(...nodes);
  }
  insertBefore(node, next) {
    this._detach(node);
    const idx = next ? this.children.indexOf(next) : -1;
    if (idx < 0) this.children.push(node);
    else this.children.splice(idx, 0, node);
    this._syncChildNodes();
  }
  remove() {
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode._syncChildNodes();
      this.parentNode = null;
    }
    this.isConnected = false;
  }
  get textContent() { return this.#text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.#text = String(value); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'id') this.id = String(value);
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name) {
    if (Object.hasOwn(this.attributes, name)) return this.attributes[name];
    if (name === 'id' && this.id) return this.id;
    if (name === 'type' && typeof this.type === 'string') return this.type;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      if (Object.hasOwn(this.dataset, key)) return String(this.dataset[key]);
    }
    return null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[key];
    }
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (matchesSelector(node, selector)) return node;
    }
    return null;
  }
  attachShadow() { return this.shadowRoot = new DomNode(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).slice(1).find(node => matchesSelector(node, selector)) || null; }
  querySelectorAll(selector) { return descendants(this).slice(1).filter(node => matchesSelector(node, selector)); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 540, height: 420 }; }
  scrollCalls = [];
  scrollIntoView(options) { this.scrollCalls.push(options); }
  matches(selector) { return matchesSelector(this, selector); }
  contains(node) { for (; node; node = node.parentNode) if (node === this) return true; return false; }
  focus() { this.focused++; this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

export function makeDoc({ clipboard } = {}) {
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800,
    setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: clipboard ? { clipboard } : {},
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => {
    const el = new DomNode(doc, tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    return el;
  };
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => {
    const node = new DomNode(doc, '#text');
    node.nodeValue = text;
    return node;
  };
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  doc.getElementById = id => descendants(doc.body).find(node => node.id === id || node.getAttribute('id') === id) || null;
  win.document = doc;
  return { doc, win };
}
