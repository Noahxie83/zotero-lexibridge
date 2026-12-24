/* SPDX-License-Identifier: GPL-3.0-or-later */
import { parseFragment } from 'parse5';
import { popupCSS } from './appearance.js';
import { createPopupPosition } from './popup-position.js';
import { createI18n } from './i18n.js';

const defaultI18n = createI18n('zh-CN');

const HTML = 'http://www.w3.org/1999/xhtml';
const skip = new Set('script style link meta base iframe frame frameset object embed applet template svg math audio video source track img input button select textarea form noscript audio-wr audio-gbs-liju audio-uss-liju audio-brs-liju audio-br-liju audio-gb-liju audio-ams-liju audio-us-liju audio-n_am-liju'.split(' '));
const safe = new Set('div p span br hr b i em strong u s small sub sup ul ol li dl dt dd blockquote table tbody thead tfoot tr th td ruby rt rp h1 h2 h3 h4 h5 h6'.split(' '));
const blocks = new Set('entry entry-g h-g top-g sn-gs sn-blk sn-blk-nolist subentry-g x-gs x-g-blk unbox shcut-blk sense sense-g x-g xr-g idm-g pv-g runon-g phrvb-g etym-g note-g def-g examples idioms xr-gs vp-gs vp-g form-row'.split(' '));
const classTokens = new Set([
  ...blocks,
  ...'headword h hw def definition chn cn zh x example phon pos sn num label oxford3000 hkey symbol pron-gs pron-g-blk pron-g phon-blk brelabel namelabel audio-gb audio-us pos-g pos-blk shcut sdsymb sn-g licontent gram-g gram-blk gram xsymb x-wr cf-blk cf cl-blk cl gl-blk gl label-g label-g-blk xr-g-blk xrlabel xh-blk xh idm pv vp vpform boxtag pron ipa hwrap word-frequency dcb dcn'.split(' '),
]);

// Oxford alternates a form label and a spelling/pronunciation group. Make
// their relationship explicit so wrapping cannot mix two different forms.
function renderChildren(source) {
  const children = source.childNodes || [];
  if (source.tagName !== 'vp-gs') return children;
  const grouped = [];
  let label;
  for (const child of children) {
    if (child.nodeName === '#text' && !child.value.trim()) continue;
    if (child.tagName === 'vpform') {
      if (label) grouped.push(label);
      label = child;
    } else if (child.tagName === 'vp-g') {
      grouped.push({ tagName: 'form-row', childNodes: label ? [label, child] : [child] });
      label = undefined;
    } else {
      if (label) { grouped.push(label); label = undefined; }
      grouped.push(child);
    }
  }
  if (label) grouped.push(label);
  return grouped;
}

function retainListNumber(source, target, attribute) {
  const value = source.attrs?.find(attr => attr.name === attribute)?.value;
  if (value && /^-?\d{1,6}$/.test(value) && Math.abs(Number(value)) <= 100000) {
    target.setAttribute(attribute, String(Number(value)));
  }
}

export function element(doc, tag, text) {
  const node = doc.createElementNS(HTML, tag);
  if (text != null) node.textContent = text;
  return node;
}

// Both renderers treat the returned parse5 fragment as read-only.
export function parseDefinitionFragment(html, { parsed } = {}) {
  if (html.length > 4_000_000) throw new Error('词条过大，暂不能显示。');
  return parsed ?? parseFragment(html);
}

// parse5 has no DOM or network access. Only freshly created neutral HTML nodes
// reach Zotero's privileged document; no dictionary attributes or scripts do.
export function renderDefinition(doc, html, options = {}) {
  const { t } = options.i18n || defaultI18n;
  const parsed = parseDefinitionFragment(html, options);
  const fragment = doc.createDocumentFragment();
  const stack = [{ source: parsed, target: fragment, depth: 0 }];
  let count = 0;
  while (stack.length) {
    const { source, target, depth } = stack.pop();
    if (depth > 100) continue;
    const pending = [];
    for (const child of renderChildren(source)) {
      if (++count > 60000) throw new Error('词条结构过于复杂，暂不能显示。');
      if (child.nodeName === '#text') {
        target.appendChild(doc.createTextNode(child.value));
        continue;
      }
      const tag = child.tagName?.replace(/^xhtml:/, '');
      if (!tag || skip.has(tag)) continue;
      const classes = (child.attrs?.find(a => a.name === 'class')?.value || '').split(/\s+/);
      // This script-dependent navigation repeats the real NOUN/VERB headings.
      if (classes.includes('cixing_tiaozhuan')) continue;
      const node = element(doc, safe.has(tag) ? tag : blocks.has(tag) ? 'div' : 'span');
      if (classes.includes('lexibridge-audio')) { node.textContent = t('audio-play'); target.appendChild(node); continue; }
      const tokens = [tag, ...classes];
      for (const token of tokens) {
        if (classTokens.has(token)) node.classList.add('dict-' + token);
      }
      if (blocks.has(tag)) node.classList.add('dict-block');
      // Keep real sense numbering without copying arbitrary HTML attributes.
      if (tag === 'vp-gs') node.setAttribute('data-label', t('definition-forms'));
      if (tag === 'ol') retainListNumber(child, node, 'start');
      if (tag === 'li') retainListNumber(child, node, 'value');
      if (tag === 'pron-g-blk') {
        const region = child.childNodes?.some(part => part.tagName === 'namelabel') ? t('definition-phonetic-us') :
          child.childNodes?.some(part => part.tagName === 'brelabel') ? t('definition-phonetic-uk') : undefined;
        if (region) node.setAttribute('title', region);
      }
      target.appendChild(node);
      pending.push({ source: child, target: node, depth: depth + 1 });
    }
    stack.push(...pending.reverse());
  }
  return fragment;
}

export function createCard(doc, x, y, word, close, { positionState, anchorRect, onResizeEnd, i18n } = {}) {
  const { t } = i18n || defaultI18n;
  const win = doc.defaultView;
  const host = element(doc, 'div');
  host.setAttribute('data-local-mdx-popup', 'true');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:block;box-sizing:border-box;';
  const root = host.attachShadow({ mode: 'open' });
  const style = element(doc, 'style');
  style.textContent = popupCSS;
  const card = element(doc, 'div'); card.className = 'card';
  // Follow-up lookups replace the card in place and should not fade in again.
  if (!positionState) card.dataset.entering = 'true';
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', t('popup-dialog-label', { word }));
  const header = element(doc, 'header');
  header.append(element(doc, 'h2', t('popup-title')));
  const button = element(doc, 'button', '×'); button.type = 'button'; button.className = 'header-close';
  button.setAttribute('aria-label', t('popup-close-definition')); button.setAttribute('title', t('popup-close')); button.addEventListener('click', close);
  header.append(button);
  const body = element(doc, 'div', t('popup-searching')); body.className = 'body';
  const setState = state => { body.dataset.state = state; body.setAttribute('aria-busy', String(state === 'loading')); };
  setState('loading');
  const footer = element(doc, 'div', 'LexiBridge'); footer.className = 'source';
  // Definitions are long, so only these short messages are announced.
  const announcer = element(doc, 'div'); announcer.className = 'announcer';
  announcer.setAttribute('role', 'status'); announcer.setAttribute('aria-live', 'polite'); announcer.setAttribute('aria-atomic', 'true');
  const announce = text => { if (announcer.textContent !== text) announcer.textContent = text; };
  const report = text => { footer.textContent = text; announce(text); };
  const choice = element(doc, 'div'); choice.className = 'dictionary-choice';
  const selector = element(doc, 'select'); selector.setAttribute('aria-label', t('toolbar-source'));
  const choiceLabel = element(doc, 'span', t('popup-sources')); choiceLabel.className = 'dictionary-label';
  choice.append(choiceLabel, selector);
  const queries = element(doc, 'div'); queries.className = 'query-alternatives'; queries.hidden = true;
  const selectionTools = element(doc, 'div'); selectionTools.className = 'selection-tools'; selectionTools.hidden = true;
  const sourcePills = element(doc, 'div'); sourcePills.className = 'source-pills';
  sourcePills.setAttribute('role', 'navigation'); sourcePills.setAttribute('aria-label', t('popup-source-navigation')); sourcePills.hidden = true;
  const resizeHandle = element(doc, 'div'); resizeHandle.className = 'resize-handle';
  resizeHandle.setAttribute('data-mdx-resize', 'true'); resizeHandle.setAttribute('aria-hidden', 'true');
  card.append(header, selectionTools, choice, queries, sourcePills, body, footer, announcer, resizeHandle); root.append(style, card); doc.body.append(host);
  const placement = createPopupPosition({ host, header, win, x, y, anchorRect, state: positionState, resizeHandle, resizeTarget: card, onResizeEnd });
  let cleaned = false;
  const cleanups = new Set();
  const runCleanup = fn => { try { fn(); } catch (_) { /* keep cleaning other owners */ } };
  const addCleanup = fn => {
    if (typeof fn !== 'function') return;
    if (cleaned) runCleanup(fn);
    else cleanups.add(fn);
  };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const fn of cleanups) runCleanup(fn);
    cleanups.clear();
  };
  addCleanup(placement.cleanup);
  addCleanup(() => button.removeEventListener('click', close));
  win.addEventListener('unload', cleanup);
  addCleanup(() => win.removeEventListener('unload', cleanup));
  return { host, header, closeButton: button, sourcePills, resizeHandle, body, footer, selector, choice, queries, selectionTools, announcer, announce, report,
    position: placement.position, positionState: placement.snapshot, close, setState, addCleanup, cleanup };
}
