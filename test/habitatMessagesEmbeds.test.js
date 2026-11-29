'use strict';

// Messages and embeds: the preview controls, link underlines, preview width,
// reaction pills, the composer's drag strip and where notices appear.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const light = read('themes/habitat-grafit-light.theme.css');
const layout = read('plugins/HabitatLayout.plugin.js');
const rules = selector => {
  const start = theme.indexOf('\n' + selector + ' {');
  assert.notEqual(start, -1, selector);
  return theme.slice(start + selector.length, theme.indexOf('}', start));
};
const token = (sheet, name) => sheet.match(new RegExp('\\n\\s*' + name + ':\\s*(#[0-9a-f]{6})'))[1];
const rgb = hex => hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255);
const luminance = colour => {
  const [r, g, b] = colour.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a, b, share) => a.map((c, i) => Math.round((c * share + b[i] * (1 - share)) * 255) / 255);

test('a link preview never paints an empty control box around its hidden collapse button', () => {
  assert.match(layout, /html\[data-habitat-layout\] \.lp-header \.lp-size \{ display: none; \}/);
  const selector = 'html[data-habitat-layout] .lp-header > .media-controls:has(> .lp-size):not(:has(> .media-btn:not(.lp-size, .lp-collapse)))';
  assert.match(rules(selector), /background: none;/);
  // The button still appears on hover or focus and keeps Haven's hover fill.
  assert.match(theme, /\.link-preview:not\(:hover, :focus-within\) \.lp-collapse \{ opacity: 0; \}/);
  assert.match(read('public/css/style-media-controls.css'), /\.media-btn:hover \{\s*background: color-mix/);
});

test('medium previews reach the 27rem card instead of stopping at 377px', () => {
  assert.match(rules(':is(.message-content, .thread-msg-content) > .link-preview:not(.media-theater)'), /var\(--hb-embed-width, 27rem\)/);
  assert.doesNotMatch(theme, /\.embed-size-medium [^{]*\{ --hb-embed-width/);
  assert.match(rules('.embed-size-medium .link-preview--rich:not(.lp-thumb) :is(.lp-media, .lp-video, .link-preview-gallery)'), /max-width: 100%;/);
});

test('another member\'s reaction has an edge of at least 3:1 in both palettes', () => {
  const edge = rules('.reactions-row :is(.reaction-badge:not(.own), .reaction-add)');
  const share = Number(edge.match(/var\(--hb-control-edge\) (\d+)%, var\(--bg-primary\)/)[1]) / 100;
  for (const sheet of [theme, light]) {
    const paper = rgb(token(sheet, '--bg-primary'));
    const fill = rgb(token(sheet, '--bg-secondary'));
    const line = mix(rgb(token(sheet, '--hb-control-edge')), paper, share);
    assert.ok(contrast(line, paper) >= 3, 'edge on paper');
    assert.ok(contrast(line, fill) >= 3, 'edge on the pill fill');
  }
  assert.match(rules('.reactions-row :is(.reaction-badge:not(.own), .reaction-add):is(:hover, :focus-visible)'), /border-color: var\(--hb-control-edge\)/);
  // Your own reaction keeps its jade edge.
  assert.match(rules('.reactions-row .reaction-badge.own'), /border-color: var\(--accent\)/);
});

test('the composer drag strip shows its grip only under the pointer and leaves touch alone', () => {
  assert.match(read('public/app.html'), /data-haven-region="composer">\s*<div class="pip-input-resizer"/);
  assert.match(theme, /\n\.pip-input-resizer:not\(\.edit-resizer, :hover\)::before \{ opacity: 0; \}/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*\.pip-input-resizer:not\(\.edit-resizer\) \{ display: none; \}/);
});

test('desktop notices rise above the composer, centred on the conversation', () => {
  const desktop = theme.match(/html\[data-habitat-layout="desktop"\] body\[data-haven-page="app"\] #toast-container \{([^}]+)}/)[1];
  assert.match(desktop, /top: auto;/);
  assert.match(desktop, /bottom: calc\(\.5rem \+ var\(--hb-toast-clearance, 0rem\)\);/);
  assert.match(desktop, /--toast-enter-y: \.25rem;/);
  assert.doesNotMatch(theme, /html\[data-habitat-layout\] #toast-container \{ top:/);
  assert.match(theme, /html\[data-habitat-layout\] body\[data-haven-page="app"\] #toast-container \{ left: var\(--hb-toast-x, 50%\); \}/);
  const stage = theme.match(/html\[data-habitat-layout\] body\[data-haven-page="app"\] \[data-habitat-call-stage\] > #toast-container \{([^}]+)}/)[1];
  assert.match(stage, /bottom: auto;/);
  assert.match(stage, /left: 50%;/);
  // Both shapes measure the edge, not only phones.
  assert.match(layout, /\n {6}this\._watchToastClearance\(\);/);
  assert.doesNotMatch(layout, /if \(mode === 'compact'\) this\._watchToastClearance\(\)/);
});

test('message links underline under the pointer and keep the accessibility override', () => {
  const link = ':is(#messages, #thread-messages, #dm-pip-messages) :is(.message-content, .thread-msg-content) a:not(.file-download-link, .lp-meta)';
  assert.match(rules(link), /text-decoration: none;/);
  assert.match(rules(link + ':is(:hover, :focus-visible)'), /text-decoration-line: underline;/);
});
