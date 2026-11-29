'use strict';

// Habitat: the round 33 browser check. Closing the tablet DM profile drawer
// and the channel notification dialog returns focus to a real control, the
// search picker's back arrow is a touch target, the tablet header keeps its
// title readable while search is open, and framed fields draw one focus ring.
//   node --test test/habitatReview34Focus.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const layout = read('plugins/HabitatLayout.plugin.js');
const theme = read('themes/habitat-grafit.theme.css');

test('the tablet DM profile drawer notes focus before hiding the profile, then returns it to the toggle', () => {
  const sync = layout.slice(layout.indexOf('const syncPressed = () => {'), layout.indexOf('this._syncDmPanel = syncPressed;'));
  assert.ok(sync.length > 0);
  const noted = sync.indexOf('const focusedInside = sidebar.contains(document.activeElement);');
  const hidden = sync.indexOf('panel.hidden = !id;');
  assert.ok(noted > 0 && noted < hidden, 'focus is read while the profile still holds it');
  assert.match(sync, /const focused = document\.activeElement === button \|\| \(!open && focusedInside\);/);
  assert.match(sync, /button\.focus\(\{ preventScroll: true \}\)/);
});

test('closing channel notifications makes a pointer-opened row focusable before focusing it', () => {
  const start = layout.indexOf('_openNotificationSettings(code, opener) {');
  const body = layout.slice(start, layout.indexOf('this._closeNotifications = close;', start));
  assert.match(body, /if \(target && target\.tabIndex < 0 && !target\.hasAttribute\('tabindex'\)\) \{\s*target\.tabIndex = -1;\s*target\.addEventListener\('blur', \(\) => target\.removeAttribute\('tabindex'\), \{ once: true \}\);\s*\}\s*target\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(layout, /const opener = menu\._anchorEl;\s*window\.app\._closeChannelCtxMenu\(\);\s*if \(code\) this\._openNotificationSettings\(code, opener\);/);
});

test('the search picker back arrow and the phone notification Close are 2.75rem touch targets', () => {
  const coarse = theme.slice(theme.indexOf('@media (pointer: coarse) {\n  #search-filter-popover'));
  assert.match(coarse.slice(0, 400), /#search-filter-popover #sfp-back \{[^}]*min-width: 2\.75rem; min-height: 2\.75rem;/);
  assert.match(theme, /@media \(max-width: 768px\) and \(pointer: coarse\) \{\s*#habitat-notification-settings \{[^}]+\}\s*#habitat-notification-settings footer \{[^}]+\}\s*#habitat-notification-settings footer button \{ min-height: 2\.75rem; \}/);
});

test('at tablet widths the open search field shrinks before the conversation title', () => {
  const band = theme.split('@media (min-width: 769px) and (max-width: 1100px) {').at(-1).split('@media')[0];
  const at = band.indexOf('.channel-header:has(#search-container[style*="flex"]) > .channel-info { min-width: 8rem; }');
  assert.ok(at > 0, 'the title keeps 8rem while search is open');
  assert.match(band, /\[data-habitat-header-search\]:has\(#search-container\[style\*="flex"\]\) \{ min-width: 7rem; \}/);
  assert.match(band, /\.viewing-dm \[data-habitat-header-search\]:has\(#search-container\[style\*="flex"\]\) \{ flex: 0 1 14rem; \}/);
  // The DM rule it overrides comes first, so this one wins at equal specificity.
  assert.ok(band.indexOf('flex: none; width: 14rem; max-width: none;') < at);
});

test('fields inside a framed pill draw one focus frame', () => {
  const inset = theme.indexOf('html[data-haven-theme-api="1"] :is(#quick-switcher-input,');
  const single = theme.indexOf('html[data-haven-theme-api="1"] :is([data-habitat-header-search] #search-input, .habitat-status-field input,');
  assert.ok(inset > 0 && single > inset, 'the exception follows the shared inset ring');
  const rule = theme.slice(single, theme.indexOf('}', single));
  assert.match(rule, /#thread-panel \.thread-input-area > #thread-input\):focus-visible \{\s*outline-color: transparent !important;/);
  // Each pill shows focus on its own edge.
  assert.match(theme, /\.habitat-status-field:focus-within \{ border-color: var\(--accent\); \}/);
  assert.match(theme, /#thread-panel \.thread-input-area:focus-within \{ outline: \.125rem solid var\(--hb-field-focus\)/);
  assert.match(theme, /\[data-habitat-header-search\] #search-container:focus-within \{ --hb-field-edge: var\(--hb-field-focus\); \}/);
});
