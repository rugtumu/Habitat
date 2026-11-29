'use strict';

// Habitat fork: where popovers, the Settings header and small controls sit,
// checked against the Grafit sheet. The plugin's own measurements are covered
// in habitatLayout.test.js.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const body = selector => {
  const start = theme.indexOf(selector + ' {');
  assert.notEqual(start, -1, selector);
  return theme.slice(start + selector.length + 2, theme.indexOf('}', start));
};

test('a member’s Settings header keeps Expand and Close at its end without the tab bar', () => {
  const hidden = '.settings-tab-admin:is([hidden], [style*="display: none"], [style*="display:none"])';
  assert.ok(theme.includes(`#settings-modal #settings-tab-bar:has(${hidden}) { display: none; }`));
  // The title takes the free space that the hidden tab bar used to take.
  assert.match(body(`#settings-modal .settings-header:has(> #settings-tab-bar ${hidden}) > h3`), /margin-inline-end: auto;/);
});

test('the language picker fits its Settings row on a phone', () => {
  const base = read('public/css/style-presence-connections.css');
  assert.match(base, /\.lang-picker \{ position: relative; min-width: 11\.875rem; \}/);
  assert.match(body('#settings-modal .sp-body .select-row > .lang-picker'), /min-width: 0;/);
});

test('Pins may reach over the sidebar to stay under its button', () => {
  for (const end of ['var(--hb-reading-end, .375rem)', 'anchor(end, var(--hb-reading-end, .375rem))']) {
    assert.ok(theme.includes(`inset-inline-end: clamp(.375rem, ${end}, max(.375rem, calc(100% + var(--hb-reading-room, 0rem) - 26.375rem)));`), end);
  }
});

test('anchored Threads clears the measured header and the touch phone sheet clears the keyboard', () => {
  const card = body('#threads-list-modal > .media-gallery-modal');
  assert.match(card, /--hb-threads-top: calc\(3\.25rem \+ var\(--safe-top, env\(safe-area-inset-top, 0rem\)\)\);/);
  assert.match(card, /inset-block-start: max\(var\(--hb-threads-top\), calc\(anchor\(bottom, 0rem\) \+ \.25rem\)\);/);
  assert.doesNotMatch(card, /3\.25rem \+ env\(/);
  const touch = theme.slice(theme.indexOf('/* Use the visible viewport'));
  assert.match(touch, /#threads-list-modal > \.media-gallery-modal \{[^}]*position: fixed; inset: auto 0 var\(--hb-phone-covered-bottom[^}]*max-height: calc\(var\(--hb-phone-visible-height/);
  // Pins share the header edge because they sit inside the conversation below it.
  const header = theme.slice(theme.indexOf('@media (max-width: 768px) {\n  html[data-habitat-layout] [data-haven-region="channel-header"]'));
  assert.match(header, /min-height: calc\(3rem \+ var\(--safe-top, env\(safe-area-inset-top\)\)\)/);
});

test('the sidebar switcher opens beneath Find from measured edges', () => {
  const box = body('  #quick-switcher-overlay[data-from-sidebar] > .quick-switcher-box');
  assert.match(box, /inset-block-start: calc\(var\(--hb-switcher-top, 3rem\) \+ \.25rem\);/);
  assert.match(box, /inset-inline-start: clamp\(\.5rem, var\(--hb-switcher-start, 5rem\), max\(\.5rem, calc\(100% - 36\.5rem\)\)\);/);
  // A fixed overlay cannot resolve a sidebar anchor, so no anchor() is left to fall back to 3rem.
  assert.doesNotMatch(box, /anchor\(/);
  assert.doesNotMatch(theme, /anchor-name: --hb-switcher/);
});

test('empty Pins, Threads and switcher cards are as tall as their status line', () => {
  assert.match(body('#message-area > #pinned-panel'), /height: min\(34rem, calc\(100% - \.75rem\)\)/);
  assert.match(body('#message-area > #pinned-panel:has(#pinned-list > .surface-state:only-child)'), /height: auto;/);
  assert.match(body('#threads-list-modal > .media-gallery-modal:has(#threads-list-body > :is(.surface-state, .media-gallery-empty):only-child)'), /height: auto;/);
  assert.match(body('#quick-switcher-overlay > .quick-switcher-box:has(#quick-switcher-results > .qs-empty)'), /height: auto;/);
  // Each empty state is the list's only child, as the renderers write it.
  assert.match(read('public/js/modules/app-channels.js'), /\|\| `<div class="surface-state qs-empty" role="status">/);
});

test('Edit Channel states read in sentence case in every catalog', () => {
  const expected = { de: ['Ein', 'Aus'], en: ['On', 'Off'], es: ['Activado', 'Desactivado'], fr: ['On', 'Off'],
    pl: ['Wł.', 'Wył.'], pt: ['Ativado', 'Desativado'], ru: ['Вкл', 'Выкл'], tr: ['Açık', 'Kapalı'], uk: ['Увімк.', 'Вимк.'] };
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales'))) {
    const { on, off } = JSON.parse(read('public/locales/' + file)).channel_functions;
    const lang = file.replace('.json', '');
    if (expected[lang]) assert.deepEqual([on, off], expected[lang], lang);
    for (const label of [on, off]) assert.doesNotMatch(label, /^\p{Lu}{2,}\.?$/u, lang);
  }
});

test('a search group heading’s tooltip names the channel, not its code', () => {
  const search = read('public/js/modules/app-search.js');
  assert.match(search, /class="search-result-channel" title="#\$\{this\._escapeHtml\(r\.channel_name \|\| r\.channel_code\)\}"/);
});
