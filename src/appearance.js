/* SPDX-License-Identifier: GPL-3.0-or-later */

// Popup chrome and the optional text fallback. Original dictionary CSS is
// loaded only inside its own sandboxed iframe by native-render.js.
import { themeCSS } from './ui-theme.js';
export const popupCSS = `
  :host { color-scheme: light dark; }
  * { box-sizing: border-box; }
  [hidden] { display:none!important; }
  ${themeCSS('.card')}
  .card {
    position:relative;
    width: min(540px, calc(100vw - 24px), var(--popup-room, 100vw));
    max-height: min(580px, calc(100vh - 24px), var(--popup-space, 100vh));
    display:flex; flex-direction:column; overflow:auto; scrollbar-width:thin;
    border: 1px solid var(--border); border-radius: 12px;
    background: var(--surface); color: var(--ink);
    box-shadow: 0 12px 36px var(--shadow), 0 2px 6px var(--shadow);
    font: 16px/1.65 var(--font-ui);
    text-align: left; user-select: text;
  }
  .card[data-entering] { animation:lexibridge-enter 140ms cubic-bezier(.2,.7,.3,1); }
  @keyframes lexibridge-enter { from { opacity:0; transform:translateY(4px); box-shadow:0 2px 8px var(--shadow); } }
  .announcer { position:absolute; width:1px; height:1px; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  header {
    display:flex; gap:4px; align-items:center; flex:0 0 auto;
    min-height:34px; padding:5px 10px 4px 14px;
    cursor:grab; user-select:none;
  }
  header h2 {
    flex:0 1 auto; min-width:0; margin:0 auto 0 0; color:var(--ink);
    font-size:13px; font-weight:600; line-height:1.4;
    overflow-wrap: anywhere; cursor:grab; user-select:none;
  }
  header[data-dragging="true"], header[data-dragging="true"] h2 { cursor:grabbing; }
  header button { cursor:pointer; }
  .resize-handle {
    position:absolute; right:0; bottom:0; width:16px; height:16px;
    cursor:nwse-resize; touch-action:none; z-index:2;
    background:linear-gradient(135deg, transparent 50%, var(--control-border) 50%, var(--control-border) 62%, transparent 62%, transparent 74%, var(--control-border) 74%, var(--control-border) 86%, transparent 86%);
    opacity:.65;
  }
  .resize-handle:hover { opacity:1; }
  button {
    min-height:28px; padding:4px 9px; flex:0 0 auto;
    border:1px solid var(--control-border); border-radius:8px; background:var(--surface);
    color:var(--ink); font:12px/1.4 var(--font-ui);
    cursor:pointer; white-space:nowrap; transition:background-color 120ms, border-color 120ms;
  }
  .card[data-switching] button { transition:none; }
  button:hover:not(:disabled) { background:var(--hover); border-color:var(--muted); }
  button:active:not(:disabled) { transform:translateY(1px); }
  button:disabled { color:var(--disabled); background:var(--chrome); cursor:default; }
  button[aria-pressed="true"] { background:var(--accent-soft); border-color:var(--blue); color:var(--blue); }
  button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible, a:focus-visible { outline:2px solid var(--blue); outline-offset:3px; }
  header .header-action { width:26px; min-height:26px; padding:0; font-size:13px; line-height:1; }
  header .header-pin { min-height:26px; padding:2px 8px; font-size:12px; }
  header .header-close { width:26px; min-height:26px; padding:0; border-color:transparent; background:transparent; color:var(--muted); font-size:20px; line-height:1; }
  .source-pills {
    display:flex; align-items:center; gap:6px; flex:0 0 auto;
    padding:5px 14px; border-bottom:1px solid var(--divider);
    background:var(--chrome); overflow-x:auto; scrollbar-width:thin;
  }
  .source-pill {
    display:inline-flex; align-items:center; gap:5px;
    min-height:24px; padding:2px 8px; border-radius:999px;
    border:1px solid var(--control-border); background:var(--surface);
    color:var(--ink); font-size:11px; line-height:1.4; flex:0 0 auto;
  }
  .source-pill[aria-current="true"] {
    background:var(--accent-soft); border-color:var(--blue); color:var(--blue); font-weight:600;
  }
  .source-pill-dot { display:inline-flex; align-items:center; width:10px; height:12px; flex:0 0 auto; }
  /* Each status has its own shape as well as its own colour. */
  .source-pill-dot::before, .source-status::before {
    content:'' / ''; display:inline-block; flex:0 0 auto; width:10px; color:var(--status,var(--muted));
    font:700 11px/12px var(--font-ui); text-align:center;
  }
  .source-status { gap:4px; }
  [data-status="queued"], [data-status="idle"], [data-status="cancelled"], [data-status="skipped"], [data-status="empty"] { --status:var(--muted); }
  [data-status="running"] { --status:var(--blue); }
  [data-status="ready"] { --status:var(--success); }
  [data-status="error"] { --status:var(--danger); }
  [data-status="cooldown"] { --status:var(--warning); }
  .source-pill:is([data-status="queued"],[data-status="idle"]) .source-pill-dot::before, .source-status:is([data-status="queued"],[data-status="idle"])::before { width:8px; height:8px; margin-inline:1px; border:1.5px solid var(--status); border-radius:50%; }
  .source-pill[data-status="running"] .source-pill-dot::before, .source-status[data-status="running"]::before { width:8px; height:8px; margin-inline:1px; border:1.5px solid var(--status); border-radius:50%; background:linear-gradient(90deg,var(--status) 50%,transparent 50%); }
  .source-pill[data-status="ready"] .source-pill-dot::before, .source-status[data-status="ready"]::before { content:'✓' / ''; }
  .source-pill[data-status="empty"] .source-pill-dot::before, .source-status[data-status="empty"]::before { content:'–' / ''; }
  .source-pill[data-status="error"] .source-pill-dot::before, .source-status[data-status="error"]::before { content:'!' / ''; }
  .source-pill[data-status="cooldown"] .source-pill-dot::before, .source-status[data-status="cooldown"]::before { content:'‖' / ''; }
  .source-pill[data-status="skipped"] .source-pill-dot::before, .source-status[data-status="skipped"]::before { content:'»' / ''; font-weight:400; }
  .source-pill[data-status="cancelled"] .source-pill-dot::before, .source-status[data-status="cancelled"]::before { content:'×' / ''; }
  .fallback-skipped {
    --gutter:10px; margin:10px 0; padding:6px var(--gutter); border:1px solid var(--divider); border-radius:8px;
    font-size:12px; color:var(--muted);
  }
  .fallback-skipped > summary { cursor:pointer; user-select:none; }
  .fallback-skipped[open] > summary { margin-bottom:6px; }
  .source-header {
    position:sticky; top:0; z-index:1; display:flex; align-items:center; gap:8px; min-height:34px;
    margin-inline:calc(-1 * var(--gutter)); padding:3px var(--gutter);
    background:var(--chrome); border-block:1px solid var(--divider);
  }
  /* Neighbouring bars share one hairline. */
  .query-source > .source-header { margin-top:-1px; }
  .body > .query-source:first-child > .source-header { margin-top:0; border-top:0; }
  .body .source-header h3 { flex:1 1 auto; min-width:0; margin:0; font-size:13px; line-height:1.4; }
  .source-toggle {
    display:flex; align-items:center; gap:7px; width:100%; min-height:26px; padding:2px 0;
    border:0; border-radius:4px; background:transparent; color:var(--ink);
    font:600 13px/1.4 var(--font-ui); text-align:start; white-space:normal; overflow-wrap:anywhere;
  }
  .source-toggle::before {
    content:'' / ''; flex:0 0 auto; width:6px; height:6px; margin:-3px 2px 0; border:solid var(--muted); border-width:0 1.5px 1.5px 0;
    transform:rotate(45deg); transition:transform 120ms;
  }
  .source-toggle[aria-expanded="false"]::before { margin-top:0; transform:rotate(-45deg); }
  .source-toggle:hover:not(:disabled) { background:transparent; color:var(--blue); }
  .source-toggle:active:not(:disabled) { transform:none; }
  .source-panel { padding-block:10px 12px; }
  .query-source:is([data-status="queued"],[data-status="running"],[data-status="skipped"],[data-status="cancelled"]) .source-footer { display:none; }
  .query-source:is([data-status="queued"],[data-status="skipped"],[data-status="cancelled"]) .source-panel:has(> .source-content:empty) { padding:0; }
  .body .source-status { flex:0 0 auto; display:inline-flex; align-items:center; max-width:55%; margin:0; padding:1px 8px 1px 5px; border:1px solid var(--divider); border-radius:999px; background:var(--surface); color:var(--status,var(--muted)); font-size:11px; line-height:1.5; }
  .source-footer { margin-top:6px; font-size:11px; color:var(--muted); }
  .source-retry { display:inline-flex; align-items:center; justify-content:center; min-height:28px; max-width:100%; margin:0; padding:3px 10px; border:1px solid var(--control-border); border-radius:8px; background:var(--surface); color:var(--ink); font:12px/1.5 var(--font-ui); white-space:normal; overflow-wrap:anywhere; }
  .source-retry:hover:not(:disabled) { background:var(--hover); border-color:var(--muted); }
  .source-diagnostic { margin:0; font:11px/1.5 monospace; white-space:pre-wrap; overflow-wrap:anywhere; }
  .query-form { display:flex; gap:6px; align-items:center; padding:2px 14px 6px; flex:0 0 auto; }
  .query-form input { width:100%; min-width:0; flex:1; height:32px; padding:5px 10px; color:var(--ink); background:var(--chrome); border:1px solid var(--control-border); border-radius:8px; font:13px/1.4 var(--font-ui); }
  .query-form input::placeholder { color:var(--muted); opacity:1; }
  .query-form .query-submit { height:32px; min-width:52px; background:var(--blue); border-color:var(--blue); color:var(--accent-ink); font-size:12px; font-weight:600; }
  .query-form .query-submit:hover { background:var(--blue); border-color:var(--blue); filter:brightness(.94); }
  .query-form .browse-action { height:32px; padding:4px 8px; font-size:12px; }
  .query-actions { display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap; padding:6px 14px; border-top:1px solid var(--divider); background:var(--chrome); flex:0 0 auto; }
  .action-group { display:flex; gap:6px; flex-wrap:wrap; }
  .query-diagnostics { font-size:11px; padding:6px 14px; flex:0 0 auto; border-top:1px solid var(--divider); color:var(--muted); }
  .query-diagnostics summary { cursor:pointer; width:fit-content; }
  .query-diagnostics pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:120px; overflow:auto; margin:8px 0 2px; color:var(--ink); font:12px/1.6 var(--font-ui); }
  .load-more { display:block; margin:8px auto; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
  .word-list { display:flex; flex-direction:column; margin-inline:calc(-1 * var(--gutter)); }
  .word-list .word-row {
    width:100%; min-height:32px; margin:0; padding:5px var(--gutter); border:0; border-bottom:1px solid var(--divider); border-radius:0;
    background:transparent; font-size:14px; text-align:start;
  }
  .word-list .word-row:is(:hover,:focus-visible) { background:var(--accent-soft); color:var(--blue); }
  .word-list .word-row:focus-visible { outline-offset:-2px; }
  .word-list .word-row:active { transform:none; }
  .browse-pages { display:flex; justify-content:space-between; gap:8px; margin-top:12px; }
  .browse-pages .load-more { margin:0; }
  .suggestion-list { display:flex; flex-wrap:wrap; gap:6px; margin:6px 0 4px; }
  .suggestion-list .suggestion-chip { margin:0; min-height:28px; padding:3px 12px; border-radius:999px; font-size:13px; }
  .body .suggestion-label { margin:0; color:var(--muted); font-size:12px; }
  .dictionary-choice {
    display: flex; align-items: center; gap: 8px;
    padding:6px 14px; border-top:1px solid var(--divider); border-bottom:1px solid var(--divider); background:var(--chrome); flex:0 0 auto;
  }
  .dictionary-label { color: var(--muted); font-size: 12px; flex: 0 0 auto; }
  .dictionary-choice[hidden], .body[hidden] { display: none; }
  select {
    flex: 1; min-width: 0; width: 100%; max-width: 100%;
    padding: 3px 8px; border: 1px solid var(--control-border); border-radius: 8px;
    background: var(--surface); color: var(--ink); font: inherit; font-size: 12px;
  }
  select:hover { border-color: var(--muted); }
  select:disabled { opacity: .6; cursor: default; }
  .query-alternatives {
    flex: 0 0 auto; padding: 6px 14px; border-bottom: 1px solid var(--divider);
    background: var(--note); color: var(--definition); font-size: 12px;
    line-height: 1.5; overflow-wrap: anywhere;
  }
  .query-alternatives[hidden] { display: none; }
  .selection-tools {
    padding: 6px 14px; background: var(--chrome); border-bottom: 1px solid var(--divider);
    display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; flex: 0 0 auto;
  }
  .selection-tools[hidden] { display: none; }
  .annotation-colors, .annotation-actions { display: flex; align-items: center; gap: 6px; }
  .annotation-color {
    width:24px; min-height:24px; height:24px; padding:0; border:1px solid #0004; border-radius:4px;
    background: var(--annotation-color); box-shadow: inset 0 0 0 1px #ffffff30;
  }
  .annotation-color:hover:not(:disabled), .annotation-color[aria-pressed="true"] { background:var(--annotation-color); }
  .annotation-color[aria-pressed="true"] { outline: 2px solid var(--ink); outline-offset: 2px; }
  .annotation-actions button {
    padding:4px 8px;
  }
  .annotation-comment-toggle {
    display: inline-flex; align-items: center; gap: 4px;
    color: var(--muted); font-size: 12px; line-height: 1.4;
    cursor: pointer; user-select: none; white-space: nowrap;
  }
  .annotation-comment-toggle input[type="checkbox"] {
    width: 14px; height: 14px; margin: 0; accent-color: var(--blue); cursor: pointer;
  }
  .annotation-comment-toggle:has(input:disabled) {
    color: var(--disabled); cursor: default; opacity: .75;
  }
  .annotation-comment-toggle input:disabled { cursor: default; }
  .annotation-color:disabled { background:var(--annotation-color); opacity:.5; }
  .selection-tools small { color: var(--muted); font-size: 11px; }
  .query-match {
    margin-bottom: 8px; color: var(--muted); font-size: 12px; line-height: 1.5;
  }
  .body {
    --gutter:16px; min-height:70px; flex:1 1 auto; padding:14px var(--gutter); overflow:auto;
    overscroll-behavior: contain; scrollbar-width: thin;
    scrollbar-color: var(--control-border) transparent;
    overflow-wrap: anywhere; text-wrap: pretty;
  }
  /* Source sections bring their own spacing and status bars. */
  .body[data-layout="sources"] { padding-block:0; }
  .body:not([data-layout="sources"]):is([data-state="empty"],[data-state="loading"],[data-state="error"]) { font-size:14px; line-height:1.7; color:var(--muted); }
  .body:not([data-layout="sources"])[data-state="error"] { color:var(--danger); background:var(--error-bg); }
  /* The placeholder has the shape of an entry: headword, phonetic, two lines. */
  .body:not([data-layout="sources"])[data-state="loading"]::after, .query-source[data-status="running"] .source-content:empty::after {
    content:'' / ''; display:block; height:78px; border-radius:4px;
    background:
      linear-gradient(var(--divider) 0 0) 0 2px/34% 22px,
      linear-gradient(var(--divider) 0 0) calc(34% + 30px) 7px/72px 14px,
      linear-gradient(var(--divider) 0 0) 0 44px/92% 10px,
      linear-gradient(var(--divider) 0 0) 0 64px/68% 10px;
    background-repeat:no-repeat;
  }
  .body:not([data-layout="sources"])[data-state="loading"]::after { margin-top:14px; }
  @keyframes lexibridge-pulse { 50% { opacity:.5; } }
  .source {
    flex:0 0 auto; padding:5px 14px; border-top:1px solid var(--divider);
    color:var(--muted); font-size:11px; line-height:1.5;
    max-height:56px; overflow:auto; overflow-wrap:anywhere;
  }
  .result-section + .result-section { margin-top:14px; padding-top:14px; border-top:1px solid var(--divider); }
  .result-section { margin:0; }
  .body p { margin: 5px 0; }
  .body h1, .body h2, .body h3, .body h4 { margin: 9px 0 5px; line-height: 1.3; }
  .body h1, .body h2 { font-size: 1.375em; color: var(--ink); }
  .body h3, .body h4 { font-size: 1em; }
  .body table { border-collapse: collapse; max-width: 100%; }
  .body td, .body th { padding: 3px 5px; }
  .body ul, .body ol { margin: 5px 0; padding-left: 1.4em; }
  .body li + li { margin-top: 5px; }
  .body li::marker { color: var(--definition); font-weight: 500; }
  .body hr { height: 1px; margin: 9px 0; border: 0; background: var(--border); }
  .dict-block { margin: 5px 0; }
  .dict-h-g, .dict-entry, .dict-entry-g, .dict-top-g, .dict-sn-gs,
  .dict-subentry-g, .dict-sn-blk, .dict-sn-blk-nolist { margin: 0; }
  .dict-top-g { margin-bottom: 7px; line-height: 1.65; }
  .body .dict-h, .body .dict-hw, .body .dict-headword, .body .dict-hwrap h2 {
    color:var(--ink); font-size:1.875em; font-weight:650; line-height:1.25; letter-spacing:-.01em;
  }
  /* Relative sizes multiply when these elements are nested. */
  .body :is(.dict-h,.dict-hw,.dict-headword) :is(h1,h2,h3,h4,.dict-h,.dict-hw,.dict-headword),
  .body .dict-example .dict-x { font-size:1em; }
  .body :is(.dict-h,.dict-hw,.dict-headword) :is(.dict-phon,.dict-phon-blk,.dict-pron,.dict-ipa) { font-size:.5em; }
  .body :is(.dict-h,.dict-hw,.dict-headword) .dict-pos { font-size:.4em; }
  .body :is(.dict-phon,.dict-phon-blk,.dict-pron,.dict-ipa) :is(.dict-phon,.dict-phon-blk,.dict-pron,.dict-ipa) { font-size:1em; }
  .dict-hwrap h2 { margin: 0 0 3px; }
  .dict-h { margin-right: 5px; }
  .dict-hkey { margin-right: 4px; }
  .dict-symbol { color: var(--symbol); font-size: .8em; font-variant-emoji: text; }
  .dict-pron-gs { display: inline; }
  .dict-pron-g-blk {
    --pron-color: var(--uk); display: inline-block; margin: 0 5px;
    color: var(--pron-color); white-space: nowrap; vertical-align: baseline;
  }
  .dict-phon-blk { white-space: nowrap; }
  .dict-pron-g-blk:has(.dict-namelabel), .dict-audio-us { --pron-color: var(--us); }
  .dict-pron-g-blk:has(.dict-brelabel), .dict-audio-gb { --pron-color: var(--uk); }
  .dict-phon, .dict-phon-blk, .dict-pron, .dict-ipa {
    color: var(--pron-color, var(--uk)); font-family: var(--font-ui);
    font-size:.9375em; font-weight:400; font-style:normal; letter-spacing:0;
  }
  .dict-brelabel, .dict-namelabel, .dict-pron-gs br { display: none; }
  .dict-pos-g { display:block; margin:18px 0 10px; border-bottom:1px solid var(--divider); line-height:1.3; }
  .dict-pos {
    display:inline-block; padding:0 0 8px; color:var(--muted);
    font-size:.75em; font-weight:600; line-height:1.4; font-style:normal;
  }
  .dict-shcut-blk { display: block; margin: 10px 0 6px; }
  .dict-shcut {
    display: inline; padding: 2px 5px; background: var(--ribbon); color: #fff;
    font-size: .8125em; font-weight: 700; line-height: 1.7; text-transform: uppercase;
    box-decoration-break: clone;
  }
  .dict-shcut .dict-chn { color: inherit; }
  .dict-sdsymb, .dict-xsymb { display: none; }
  .dict-sn-blk { margin: 7px 0 9px; }
  .dict-sn-blk > ol { margin: 0; }
  .dict-sn-g, .dict-licontent { display: inline; margin: 0; color: var(--definition); }
  .dict-gram-g, .dict-gram-blk { display: inline; margin: 0; color: var(--grammar); }
  .dict-label-g, .dict-label-g-blk, .dict-gl, .dict-gl-blk { color: var(--grammar); font-size: .93em; }
  .dict-def, .dict-definition { display: inline; color: var(--definition); }
  .dict-chn, .dict-cn, .dict-zh { color: var(--definition); font-style: normal; }
  .dict-cf, .dict-cl { font-weight: 600; }
  .dict-cf-blk { margin-right: .2em; }
  .dict-num, .dict-sn { color: var(--definition); font-weight: 600; margin-right: .3em; }
  .dict-x-gs { display: block; margin: 4px 0 6px; }
  .dict-x-g-blk, .dict-x-g { position: relative; display: block; margin: 4px 0; padding-left: 17px; }
  .dict-x-g-blk::before, .dict-x-g::before {
    content: '⇒'; position: absolute; left: 0; top: 1px; color: var(--blue);
    font: .8125em/1.65 var(--font-ui);
  }
  .dict-x, .dict-example {
    color:var(--example); font:italic .9375em/1.65 var(--font-ui);
  }
  .dict-x .dict-chn, .dict-example .dict-chn, .dict-example .dict-cn, .dict-example .dict-zh {
    display: block; margin-top: 1px; color: var(--example);
    font: normal .9333em/1.65 var(--font-ui);
  }
  .dict-x br:has(+ .dict-chn), .dict-example br:has(+ .dict-chn) { display: none; }
  .dict-unbox, .dict-note-g {
    padding: 8px 10px; margin: 9px 0; background: var(--note); border-radius: 4px;
  }
  .dict-unbox h2, .dict-unbox h3 { font-size: .9375em; }
  .dict-xr-gs { display: block; margin: 6px 0; font-size: .875em; color: var(--muted); }
  .dict-xrlabel { margin-right: 5px; }
  .dict-xr-gs .dict-xr-g-blk, .dict-xr-gs .dict-xr-g, .dict-xr-gs .dict-xh-blk {
    display: inline; margin: 0; padding: 0;
  }
  .dict-xr-gs .dict-xr-g { white-space: nowrap; }
  .dict-vp-gs {
    display: block; margin: 11px 0 15px; padding: 8px 11px 3px;
    background: var(--note); border-radius: 4px;
  }
  .dict-vp-gs::before {
    content: attr(data-label); display: block; margin-bottom: 3px;
    color: var(--muted); font-size: .75em; font-weight: 600;
  }
  .dict-form-row {
    display: grid; grid-template-columns: minmax(90px, 30%) minmax(0, 1fr);
    align-items: start; gap: 6px 12px; margin: 0; padding: 7px 0;
    border-top: 1px solid var(--border);
  }
  .dict-vpform {
    display: block; margin: 0; padding-top: 1px; color: var(--muted);
    font-size: .75em; font-style: normal; line-height: 1.45;
  }
  .dict-form-row > .dict-vp-g { display: block; min-width: 0; margin: 0; }
  .dict-form-row > .dict-vp-g:only-child { grid-column: 1 / -1; }
  .dict-vp-g > .dict-vp {
    display: block; margin-bottom: 2px; color: var(--definition);
    font-size: .9375em; font-weight: 600; line-height: 1.4;
  }
  .dict-vp-g > .dict-pron-gs, .dict-vp-g > .dict-pron {
    display: flex; flex-wrap: wrap; gap: 2px 10px; font: inherit;
  }
  .dict-vp-g .dict-pron-g-blk { margin: 0; }
  .dict-vp-g .dict-phon, .dict-vp-g .dict-phon-blk { font-size: .875em; line-height: 1.5; }
  .dict-xh, .dict-idm, .dict-pv { color: var(--definition); font-weight: 600; }
  .dict-boxtag, .dict-word-frequency .dict-label {
    display: inline-block; margin: 2px 4px 2px 0; padding: 1px 5px;
    background: var(--note); color: var(--definition); border-radius: 4px; font-size: .6875em;
  }
  .dict-dcb { margin: 8px 0; line-height: 1.65; }
  .dict-dcb .dict-pos { margin-right: 8px; }
  .dict-dcn { color: var(--definition); }
  @media (max-width: 420px) {
    header { padding-left:12px; }
    .query-form { padding-inline:12px; }
    .source-pills, .query-actions, .dictionary-choice, .selection-tools, .query-diagnostics, .source { padding-inline:12px; }
    .query-actions { gap:6px 10px; }
    .body { --gutter:12px; padding-block:12px; }
    .body .dict-h, .body .dict-hw, .body .dict-headword, .body .dict-hwrap h2 { font-size:1.625em; }
    .dict-pron-g-blk { margin-left: 0; margin-right: 8px; }
    .dict-form-row { grid-template-columns: minmax(85px, 30%) minmax(0, 1fr); column-gap: 8px; }
    .dict-vp-g .dict-pron-g-blk { margin: 0; }
  }
  @media (prefers-reduced-motion:no-preference) {
    .body[data-state="loading"]::after, .query-source[data-status="running"] .source-content:empty::after { animation:lexibridge-pulse 1.6s ease-in-out infinite; }
  }
  @media (prefers-reduced-motion:reduce) {
    .card[data-entering] { animation:none; }
    button, .source-toggle::before { transition:none; }
    button:active:not(:disabled) { transform:none; }
  }
`;
