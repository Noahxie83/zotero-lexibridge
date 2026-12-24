/* SPDX-License-Identifier: GPL-3.0-or-later */
import { DARK_SURFACE } from './ui-theme.js';

export const THEMES = Object.freeze(['auto', 'original', 'light', 'dark']);
// The dark filter below turns this page colour into DARK_SURFACE.
export const DARK_PAGE = '#d9e6f0';
export const DARK_FILTER = 'invert(.92) hue-rotate(180deg)';
const darkScheme = win => { try { return win?.matchMedia?.('(prefers-color-scheme: dark)') || undefined; } catch { return undefined; } };
const bounded = (value, fallback, min, max) => value != null && value !== '' && Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
export function appearanceSettings(get) {
  const theme = get('theme') ?? 'auto';
  return { fontSize: bounded(get('fontSize'), 16, 12, 28), width: bounded(get('popupWidth'), 540, 320, 1000), height: bounded(get('popupHeight'), 580, 240, 1000),
    theme: THEMES.includes(theme) ? theme : 'original' };
}
export const systemDark = win => !!darkScheme(win)?.matches;
// Automatic keeps the dictionary's own colours in a light system and darkens
// them in a dark one. Every other choice is used as it is.
export function effectiveTheme(theme, win) {
  return theme === 'auto' ? (systemDark(win) ? 'dark' : 'original') : theme;
}
export function watchSystemTheme(win, listener) {
  const query = darkScheme(win);
  query?.addEventListener?.('change', listener);
  return () => query?.removeEventListener?.('change', listener);
}
export function applyAppearance(current, appearance) {
  const card = current.host.shadowRoot.querySelector('.card');
  // popup-position.js sets both variables to the space beside the word.
  card.style.width = `min(${appearance.width}px, calc(100vw - 24px), var(--popup-room, 100vw))`;
  card.style.maxHeight = `min(${appearance.height}px, calc(100vh - 24px), var(--popup-space, 100vh))`;
  card.style.fontSize = appearance.fontSize + 'px';
  // CSS owns the complete palette so switching themes never leaves stale colors.
  card.dataset.theme = appearance.theme;
}
export function nativeAppearanceCSS(appearance = {}) {
  const size = bounded(appearance.fontSize, 16, 12, 28);
  let css = size === 16 && (!appearance.theme || ['original', 'auto'].includes(appearance.theme)) ? '' : `body{font-size:${size}px!important}`;
  if (appearance.theme === 'dark') css += `html{color-scheme:dark;min-height:100%;background:${DARK_PAGE}!important;filter:${DARK_FILTER}}` +
    // A dictionary's own light page would otherwise show as a black box.
    'html[data-mdx-light-page] body{background:transparent!important}' +
    // An image inside <picture> must not be inverted back twice.
    'img,video,canvas,picture{filter:invert(1) hue-rotate(180deg)}picture img{filter:none}';
  else if (appearance.theme === 'light') css += 'html,body{color-scheme:light;background:white!important;color:#222!important}';
  return css;
}
export const nativeBackground = appearance => appearance?.theme === 'dark' ? DARK_SURFACE : 'white';
export function preferredAudio(keys, preference = 'first') {
  const pattern = preference === 'us' ? /(?:^|[\/_.\s-])(?:us|am|nam|american)(?:[\/_.\s-]|$)/i : /(?:^|[\/_.\s-])(?:gb|uk|br|bre|british)(?:[\/_.\s-]|$)/i;
  return preference === 'first' ? keys[0] : keys.find(key => pattern.test(key)) || keys[0];
}
