'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

const theme = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');

function declarations(css) {
  const source = css.replace(/\/\* HABITAT-ICONS:START[\s\S]*?\/\* HABITAT-ICONS:END \*\//g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const result = [];
  for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [, property, value] of body.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)) {
      result.push({ selector: selector.trim().replace(/\s+/g, ' '), property, value: value.trim() });
    }
  }
  return result;
}

const grafit = declarations(theme);
const plugin = declarations(layout);
const ring = 'html[data-habitat-layout] #channel-list .channel-voice-user.talking [data-habitat-face]';

test('voice faces take the presence centre of their shape from the portrait', () => {
  // A value set on the dot itself beat the per-shape value the theme sets on
  // the portrait, and every shaped voice face had its dot in the box corner.
  const onDot = plugin.filter(r => r.property === '--hb-presence-center' && /presence-dot\s*$/.test(r.selector));
  assert.deepEqual(onDot, []);
  const fallback = plugin.find(r => r.property === '--hb-presence-center');
  assert.equal(fallback.value, '100%');
  assert.match(fallback.selector, /^:where\(\[data-habitat-portrait\]:has\(> \[data-habitat-face-art\]:not\(\.avatar-circle\)\)\)$/);
  for (const [shape, centre] of [['square', '100%'], ['rounded', '92%'], ['hex', '83.3333%'], ['diamond', '75%']]) {
    const rule = grafit.find(r => r.property === '--hb-presence-center' && r.selector.includes('.avatar-' + shape));
    assert.equal(rule.value, centre, shape);
    assert.ok(rule.selector.includes('[data-habitat-portrait]):has(> '), shape + ' is set on the voice portrait');
  }
  // The dot reads the inherited value.
  const dot = plugin.find(r => r.selector === ':where([data-habitat-portrait]) > .habitat-presence-dot' && r.property === 'left');
  assert.equal(dot.value, 'var(--hb-presence-center, 85.3553%)');
});

test('the speaking ring follows the avatar shape', () => {
  const circle = grafit.find(r => r.selector === ring + '::before' && r.property === 'box-shadow');
  assert.equal(circle.value, '0 0 0 .125rem var(--success)');
  const shaped = ring + ':has(> [data-habitat-face-art]:not(.avatar-circle))::before';
  const shapedValue = property => grafit.find(r => r.selector === shaped && r.property === property)?.value;
  assert.equal(shapedValue('box-shadow'), 'none');
  assert.equal(shapedValue('background'), 'var(--success)');
  assert.equal(shapedValue('z-index'), '-1');
  assert.equal(shapedValue('inset'), '-.125rem');
  const clip = selector => grafit.find(r => r.selector === ring + selector + '::before' && r.property === 'clip-path')?.value;
  assert.equal(clip(':has(> .avatar-diamond)'), 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)');
  assert.equal(clip(':has(> :is(.avatar-hex, .avatar-hexagon))'), 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)');
  for (const shape of ['square', 'rounded', 'squircle']) assert.match(clip(':has(> .avatar-' + shape + ')'), /^inset\(0 round /, shape);
  // The slanted edge grows by about √2 times the band.
  assert.equal(grafit.find(r => r.selector === ring + ':has(> .avatar-diamond)::before' && r.property === 'inset')?.value, '-.1875rem');
});

test('drawn faces fit inside a diamond instead of being cropped to a band', () => {
  const art = grafit.find(r => r.property === 'background-image' && r.value === 'var(--hb-face)');
  assert.ok(grafit.some(r => r.selector === art.selector && r.property === 'background-size' && r.value === 'var(--hb-face-size, cover)'));
  assert.equal(grafit.find(r => r.selector === '[data-haven-page="app"] .avatar-diamond' && r.property === '--hb-face-size')?.value, '70%');
});
