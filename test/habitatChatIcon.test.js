'use strict';

// Round 36: Messages and every message action draw the filled chat bubble.
// The house-shaped bubble (`habitat`) is the brand logo only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const start = theme.indexOf('/* HABITAT-ICONS:START');
const end = theme.indexOf('/* HABITAT-ICONS:END */');
const outside = theme.slice(0, start) + theme.slice(end);
const after = theme.slice(end);

test('Messages on the rail and the drawer tab uses the chat icon, after the generated block', () => {
  assert.ok(start > 0 && end > start);
  assert.ok(after.includes('[data-habitat-tabs] [aria-controls="dm-pane"] > [data-habitat-mark] { --hb-mark-image: var(--hb-icon-chat); }'));
  assert.ok(after.includes('[data-habitat-tabs] [aria-controls="dm-pane"][aria-selected="true"] > [data-habitat-mark] { --hb-mark-image: var(--hb-icon-chat-on); }'));
  assert.ok(after.includes('[data-habitat-inbox] > svg { background: currentColor; mask: var(--hb-icon-chat-on) center / contain no-repeat; }'));
  assert.match(outside, /\[data-habitat-tabs\] \[data-habitat-mark="envelope"\] \{ --hb-mark-image: var\(--hb-icon-chat\); \}/);
});

test('outside the generated block the house bubble never stands for Messages', () => {
  assert.doesNotMatch(outside, /var\(--hb-icon-habitat(-on|-sm)?\b/);
});

test('message actions on profiles, member rows and member menus use the chat bubble', () => {
  assert.ok(after.includes(':is(.profile-dm-btn, .aml-btn-dm, .user-dm-btn) [data-habitat-mark="forum"],\n.user-context-menu [data-habitat-mark="forum"] { --hb-mark-image: var(--hb-icon-chat); }'));
  assert.ok(after.includes(':is(.profile-dm-btn, .aml-btn-dm, .user-dm-btn, .user-context-menu) .haven-glyph.fa-comment::before { --hb-icon: var(--hb-icon-chat); }'));
});

test('the rail Messages button draws a plain bubble at 1.5rem, with no dots or house', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  const inbox = plugin.split("'data-habitat-inbox': ''")[1].split('placeInbox')[0];
  const d = inbox.match(/this\._icon\('([^']+)'\)/)[1];
  assert.doesNotMatch(d, /h\.01/, 'no typing dots');
  assert.doesNotMatch(d, /^M11\.1 3\.7/, 'not the house outline');
  assert.match(CSS, /html\[data-habitat-layout\] \[data-habitat-inbox\] > svg \{ width: 1\.5rem; height: 1\.5rem; \}/);
  assert.equal((CSS.match(/!important/g) || []).length, 8);
});

test('header icons are 1.5rem and search-field buttons keep the 1.25rem list size', () => {
  assert.match(theme, /--hb-header-control: 2rem; --hb-header-mark: 1\.5rem;/);
  assert.match(theme, /#search-container > button\) > :is\(svg, \[data-habitat-mark\]\) \{ width: var\(--hb-header-mark\); height: var\(--hb-header-mark\); \}/);
  assert.match(theme, /\.channel-header #search-container \{ --hb-header-mark: var\(--hb-control-mark\); \}/);
  assert.match(theme, /\.channel-topic-toggle\)::before \{\s*content: ''; width: var\(--hb-header-mark\); height: var\(--hb-header-mark\);/);
});

test('visible inline icons in the page use filled shapes or 2-unit strokes', () => {
  const html = read('public/app.html');
  for (const id of ['mobile-menu-btn', 'jump-to-bottom', 'lightbox-prev', 'lightbox-next', 'lightbox-zoom-in', 'lightbox-zoom-out', 'thread-jump-latest']) {
    const button = html.split('id="' + id + '"')[1].split('</button>')[0];
    assert.doesNotMatch(button, /stroke-width="2\.5"/, id);
  }
  for (const id of ['dm-pip-send', 'thread-send-btn', 'search-filter-btn', 'tag-add-btn', 'right-btn-invite-popout', 'open-settings-btn', 'sd-send']) {
    const button = html.split('id="' + id + '"')[1].split('</button>')[0];
    assert.match(button, /<svg[^>]*fill="currentColor"/, id + ' is a filled silhouette');
    assert.doesNotMatch(button, /<svg[^>]*stroke=/, id);
  }
  assert.doesNotMatch(html, /viewBox="0 0 32 32"/);
});
