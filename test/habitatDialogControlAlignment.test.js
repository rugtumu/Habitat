'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = file => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, declarations]) =>
  [selector.trim().replace(/\s+/g, ' '), declarations]);

function rule(selector, declaration) {
  const entry = rules.find(([s, block]) => s.includes(selector) && block.includes(declaration));
  assert.ok(entry, selector + ' should set ' + declaration);
  return entry[1];
}

test('tooltip arrows point back to the anchor from the inside of the popover border', () => {
  rule(':is(.haven-tooltip,', 'border: .0625rem solid var(--hb-popover-edge);');
  rule('.haven-tooltip::before', '--tip-center: calc(var(--hb-tip-arrow) - .0625rem);');
  for (const side of ['below', 'above']) rule(`.haven-tooltip[data-side="${side}"]::before`, 'left: var(--tip-center);');
  rule('.haven-tooltip[data-side="right"]::before', 'top: var(--tip-center);');
});

test('popover labels start after a fixed square shared by SVG, Glyphs and masked icons', () => {
  rule(':root', '--hb-control-mark: 1.25rem;');
  rule('[data-habitat-menu] button[data-habitat-label]', 'grid-template-columns: var(--hb-control-mark) minmax(0, 1fr);');
  const slot = rules.find(([s]) => s.includes('button > :is(.ctx-icon, .haven-glyph, .server-icon-text'));
  assert.ok(slot);
  for (const surface of ['.user-context-menu', '[data-habitat-menu]', '.msg-toolbar-overflow', '.thread-msg-overflow']) {
    assert.ok(slot[0].includes(surface), surface);
  }
  for (const size of ['flex: none;', 'width: var(--hb-control-mark);', 'height: var(--hb-control-mark);']) {
    assert.ok(slot[1].includes(size), size);
  }
  rule('button > :is(.ctx-icon, .server-icon-text)', 'place-items: center;');
  for (const alternate of [':is(button, .ctx-icon, .tb-icon) > .haven-glyph::before', '.tb-icon > svg']) {
    const box = rule(alternate, 'display: block;');
    assert.match(box, /width: var\(--hb-control-mark\); height: var\(--hb-control-mark\);/);
  }
});

test('dialog controls centre one drawing before and after Haven converts a cross to an SVG', () => {
  const buttons = rule('.modal-controls button', '--hb-button-mark: var(--hb-control-mark);');
  assert.match(buttons, /width: 2rem; height: 2rem; flex-shrink: 0; gap: 0;/);
  for (const close of ['.modal-close', '.modal-close-btn', '.media-gallery-header .icon-btn']) {
    const plain = rules.find(([s, block]) => s.includes(close) && s.endsWith(':not(:has(> [data-habitat-mark]))::before')
      && block.includes('mask: var(--hb-icon-close)'));
    assert.ok(plain, close);
    assert.match(plain[1], /width: var\(--hb-control-mark\); height: var\(--hb-control-mark\);/);
    assert.ok(rules.some(([s, block]) => s.includes(close) && s.endsWith('> :is(.glyph-icon, .haven-glyph)') && block.includes('display: none;')));
  }
});

test('dialog headings clear both 32px controls and phone footers use the card inset', () => {
  // The group ends 8px before the edge. Two 32px buttons, a 4px gap and 8px of clearance bring the title to 84px.
  const clearance = rule('.modal:has(> .modal-controls) > h3', 'padding-inline-end: calc(5.25rem - var(--dialog-inset, 1.5rem));');
  const outerEdge = parseFloat(clearance.match(/calc\(([\d.]+)rem/)[1]) * 16;
  const groupWidth = 2 * 32 + 4;
  assert.equal(outerEdge - 8 - groupWidth, 8);
  const top = rule('.modal:has(> h3:first-child, > .modal-controls:first-child + h3)', 'top: var(--dialog-inset);');
  assert.match(top, /height: calc\(var\(--hb-text-lg\) \* 1.35\);/);
  rule('.modal-overlay > .modal > h3,', 'line-height: 1.35;');
  rule('#all-members-modal > .modal', '--dialog-inset: 1rem;');
  rule('#all-members-modal > .modal', 'padding-block-start: var(--dialog-inset);');
  rule('.modal-actions, .modal-footer, .wizard-footer', 'padding: .75rem var(--dialog-inset, 1.5rem);');
});
