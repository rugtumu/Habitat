'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

const theme = fs.readFileSync(path.join(__dirname, '..', 'themes/habitat-grafit.theme.css'), 'utf8');
const body = (css, selector) => {
  const start = css.indexOf(selector + ' {');
  assert.notEqual(start, -1, selector);
  return css.slice(start + selector.length + 2, css.indexOf('}', start));
};

test('the jump bar is a slim tab on the composer and the history ends above it', () => {
  assert.match(body(theme, '#message-area'), /--hb-jump-height: 1\.75rem; --hb-jump-reserve: 0rem; --hb-jump-tuck: var\(--radius\);/);
  const bar = body(theme, '#jump-to-bottom[data-habitat-present]');
  // Its foot tucks under the composer by one radius, which the composer paints over.
  assert.match(bar, /calc\(var\(--hb-below-list, 6rem\) - var\(--hb-jump-reserve\) - var\(--hb-jump-tuck\)\)/);
  assert.match(bar, /height: calc\(var\(--hb-jump-height\) \+ var\(--hb-jump-tuck\)\)/);
  assert.match(bar, /padding: 0 \.5rem var\(--hb-jump-tuck\) \.75rem/);
  // A phone's draft is a free-standing pill, so nothing covers the foot there.
  assert.match(theme, /html\[data-habitat-layout="compact"\] #message-area \{ --hb-jump-tuck: 0rem; \}/);
  // Only the top corners show: the composer covers the bar's foot.
  assert.match(bar, /border-radius: var\(--radius\);/);
  // The list gives up exactly the bar's height while it shows, so no row sits behind it.
  const list = '#message-area:has(> #jump-to-bottom[data-habitat-present].visible) > #messages:not(.forum-view, .forum-gallery, .forum-feed)';
  assert.match(body(theme, list), /margin-block-end: var\(--hb-jump-height\)/);
  const reserve = '#message-area:has(> #messages:not(.forum-view, .forum-gallery, .forum-feed)) > #jump-to-bottom[data-habitat-present].visible';
  assert.match(body(theme, reserve), /--hb-jump-reserve: var\(--hb-jump-height\)/);
  // The labels and the click that jumps to the newest message are Haven's and the plugin's, unchanged.
  assert.match(theme, /#jump-to-bottom\[data-habitat-present\]::before \{ content: attr\(data-habitat-older\)/);
  assert.match(theme, /#jump-to-bottom\[data-habitat-present\]::after \{ content: attr\(data-habitat-present\)/);
});

test('the profile Call button keeps one telephone, the mask, on every card', () => {
  // A member's own theme uses the same rules; only its colours differ.
  assert.doesNotMatch(theme, /\.has-profile-theme[^{]*\[data-habitat-profile-action="call"\]/);
  for (const card of ['']) {
    const mark = body(theme, `[data-haven-page="app"] .profile-popup${card} [data-habitat-profile-action="call"]::before`);
    assert.match(mark, /width: 1\.25rem; height: 1\.25rem;/);
    assert.match(mark, /mask: var\(--hb-icon-call\)/);
    assert.match(body(theme, `[data-haven-page="app"] .profile-popup${card} [data-habitat-profile-action="call"] > .haven-glyph`), /display: none;/);
  }
});

test('the call stage leaves its title to the channel header at every inline width', () => {
  assert.match(layout, /^\[data-habitat-call-stage\]:not\(:fullscreen, :-webkit-full-screen\) \[data-habitat-stage-title\] \{ visibility: hidden; \}$/m);
  assert.doesNotMatch(layout, /@container hb-stage-head/);
  // The title is hidden, not removed: the stage's buttons keep their places and the fullscreen colour still applies.
  assert.match(layout, /\[data-habitat-stage-title\] \{\s*display: flex; flex: 1;/);
  assert.match(layout, /\[data-habitat-call-stage\]:is\(:fullscreen, :-webkit-full-screen\) \[data-habitat-stage-title\] \{ color: var\(--hb-on-media\); \}/);
  assert.equal((layout.match(/!important/g) || []).length, 8);
});
