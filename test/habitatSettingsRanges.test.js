'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const css = read('themes/habitat-grafit.theme.css');
const pages = read('public/js/modules/app-settings-pages.js');

test('Settings draws a 4px track and a 16px thumb with keyboard focus and system contrast support', () => {
  assert.match(css, /#settings-modal input\[type="range"\] \{[^}]*appearance: none;[^}]*height: 1\.5rem/);
  for (const part of ['-webkit-slider-runnable-track', '-moz-range-track']) {
    assert.match(css.split('input[type="range"]::' + part + ' {')[1], /^[^}]*height: \.25rem;[^}]*var\(--hb-control-edge\)/);
  }
  for (const part of ['-webkit-slider-thumb', '-moz-range-thumb']) {
    assert.match(css.split('input[type="range"]::' + part + ' {')[1], /^[^}]*width: 1rem; height: 1rem;[^}]*background: var\(--accent\)/);
  }
  assert.match(css, /@media \(forced-colors: active\) \{\s*#settings-modal input\[type="range"\] \{ appearance: auto;/);
  assert.match(css, /\.toolbar-slots-row,[^{}]*\.rgb-slider-row \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(4rem, 32%\) auto;/);
  assert.match(css, /\[data-habitat-range-value\]::after \{\s*content: attr\(data-habitat-range-value\) \/ "";/);
});

test('member and admin banner captions can wrap beside the bounded slider and its numeric unit', () => {
  const html = read('public/app.html');
  for (const id of ['banner-height', 'banner-offset', 'banner-default-height', 'banner-default-offset']) {
    assert.match(html, new RegExp('<span[^>]+data-i18n=[^>]+>[^<]+<\\/span>\\s*<input type="range" id="' + id + '-slider"[^>]+>\\s*<span id="' + id + '-value"'));
  }
  assert.match(css, /span\[data-i18n\]:has\(\+ input\[type="range"\]\[id\^="banner-"\]\),[^{}]*\{[^}]*white-space: normal !important;/);
  assert.match(css, /input\[type="range"\]\[id\^="banner-"\] \{[^}]*min-width: min\(32%, 4rem\); max-width: min\(32%, 10rem\);/);
  assert.match(css, /input\[type="range"\]\[id\^="banner-"\] \+ span,[^{}]*\{[^}]*white-space: nowrap;/);
});

test('effects and the noise gate show their current number after restoration, input and external updates', () => {
  const document = makeDocument();
  const modal = document.body;
  const append = (host, tag, attrs = {}) => {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    return host.appendChild(node);
  };
  const effects = append(modal, 'details', { id: 'visual-effects' });
  const editor = append(effects, 'div', { id: 'effect-speed-editor' });
  const effect = (host, value) => append(append(host, 'label'), 'input', { type: 'range', class: 'rgb-slider', value });
  const rgb = effect(effects, '91');
  const gate = append(append(modal, 'div'), 'input', { type: 'range', 'data-setting': 'noiseSensitivity', value: '36' });
  const voice = append(append(modal, 'label'), 'input', { id: 'voice-master-volume', type: 'range' });
  let rebuilt, gateChanged;
  class MutationObserver {
    constructor(callback) { rebuilt = callback; }
    observe(node, options) {
      assert.equal(node, editor);
      assert.equal(options.childList, true);
    }
  }
  const app = vm.runInNewContext(pages.replace('export default {', '({').replace(/};\s*$/, '})'), { MutationObserver });
  app.callSettings = { subscribe(key, callback) { assert.equal(key, 'noiseSensitivity'); gateChanged = callback; } };
  app._spRangeReadouts(modal);
  assert.match(pages, /this\._spRangeReadouts\(modal\)/);
  assert.equal(rgb.parentElement.dataset.habitatRangeValue, '91');
  assert.equal(gate.parentElement.dataset.habitatRangeValue, '36');
  assert.equal(voice.parentElement.dataset.habitatRangeValue, undefined, 'the native percent/dB readout owns this value');
  const speed = effect(editor, '150');
  rebuilt();
  assert.equal(speed.parentElement.dataset.habitatRangeValue, '150');
  speed.value = '195';
  effects.dispatch('input', { target: speed });
  assert.equal(speed.parentElement.dataset.habitatRangeValue, '195');
  rgb.value = '87';
  effects.dispatch('toggle');
  assert.equal(rgb.parentElement.dataset.habitatRangeValue, '87');
  gateChanged(0);
  assert.equal(gate.parentElement.dataset.habitatRangeValue, '0');
});

test('missing effects controls leave the independent noise gate readout active', () => {
  const app = vm.runInNewContext(pages.replace('export default {', '({').replace(/};\s*$/, '})'));
  for (const effectsPresent of [false, true]) {
    const doc = makeDocument();
    const gate = doc.body.appendChild(doc.createElement('input'));
    gate.setAttribute('data-setting', 'noiseSensitivity');
    gate.value = '17';
    if (effectsPresent) doc.body.appendChild(doc.createElement('details')).id = 'visual-effects';
    let changed;
    app.callSettings = { subscribe(key, listener) { changed = listener; } };
    app._spRangeReadouts(doc.body);
    assert.equal(doc.body.dataset.habitatRangeValue, '17');
    changed(33);
    assert.equal(doc.body.dataset.habitatRangeValue, '33');
  }
});
