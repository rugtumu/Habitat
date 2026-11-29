'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)];

function sharedRule(...selectors) {
  const rule = rules.find(([, selector]) => selectors.every(s => selector.includes(s)));
  assert.ok(rule, selectors.join(', '));
  return rule[2];
}

test('notification and count pills share a centred one-rem box that grows with the digits', () => {
  const body = sharedRule('.channel-badge,', '.dm-unread-count', '.sub-panel-badge', '.mentions-btn-count',
    '.threads-btn-badge', '.thread-preview-new', '.qs-badge', '.media-tab-count', '.media-gallery-tagfilter-count',
    '.stream-viewer-badge', '.voice-stream-badge.watching', '.voice-stream-badge.live:where(:not([data-habitat-watch-label]))',
    '[data-habitat-limit]', '[data-habitat-count]:not(:empty)', '#thread-mentions-pill-count', '#pinned-count[data-count]::after');
  for (const declaration of ['display: inline-flex;', 'align-items: center;', 'justify-content: center;', 'flex: none;',
    'box-sizing: border-box;', 'min-width: 1rem;', 'height: 1rem;', 'padding: 0 .25rem;', 'white-space: nowrap;',
    'font-size: var(--hb-text-xs);', 'font-variant-numeric: tabular-nums;', 'line-height: 1;', 'border-radius: var(--hb-radius-pill);']) {
    assert.ok(body.includes(declaration), declaration);
  }
  assert.doesNotMatch(body, /(?:^|;)\s*(?:max-)?width\s*:/);
  assert.match(layout, /\[data-habitat-count\]:empty\s*\{\s*display: none;/, 'empty rail and drawer copies must not add a flex gap');
});

test('unread dots have an eight-pixel diameter at default zoom and keep still in both palettes', () => {
  const dots = sharedRule('.qs-unread', '.channel-badge-nested-dot', '.forum-unread-dot', '.thread-new-dot');
  assert.match(dots, /width: \.5rem; height: \.5rem;/);
  assert.match(sharedRule('.mentions-btn-count', '.forum-unread-dot'), /animation: none;/);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import url\(["']?habitat-grafit\.theme\.css/);
});

test('bell and eye fit beside each count, and Watch replaces the live dot', () => {
  assert.match(sharedRule('.thread-mention-badge > span[data-habitat-mark]'), /width: \.75rem; height: \.75rem;/);
  assert.match(sharedRule('.voice-stream-badge .voice-live-dot'), /width: \.5rem; height: \.5rem;/);
  assert.match(sharedRule('.stream-viewer-badge, .voice-stream-badge.watching) .viewer-eye'),
    /width: \.75rem; height: \.75rem;[^}]*mask: var\(--hb-icon-eye\)/);
  assert.match(sharedRule('[data-habitat-watch-label] > :is(.haven-glyph, .voice-live-dot)'), /display: none;/);
});
