'use strict';

// Tooltips are reserved for information not visible otherwise: a title that
// only repeats a control's name becomes its aria-label and opens no bubble.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const { makeDocument } = require('./fakeDom');

const ROOT = path.join(__dirname, '..');
const read = file => readFileSync(path.join(ROOT, file), 'utf8');
const load = () => import(pathToFileURL(path.join(ROOT, 'public/js/modules/tooltips.js')).href);

function element(doc, tag, attrs = {}, text = '') {
  const el = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'class') el.className = value;
    else el.setAttribute(name, value);
  }
  if (text) el.textContent = text;
  el.matches = selector => el._matches(selector);
  return el;
}

test('a title that only names a control is not informative', async () => {
  const { tooltipKind } = await load();
  const doc = makeDocument();
  assert.equal(tooltipKind(element(doc, 'button', { title: 'Pinned messages' }, '📌')), 'name', 'icon button');
  assert.equal(tooltipKind(element(doc, 'button', { title: 'Mute', 'aria-label': 'Mute' })), 'name', 'title repeats aria-label');
  assert.equal(tooltipKind(element(doc, 'button', { title: 'Copy code', 'aria-label': 'Copy' })), 'name', 'a reworded name is still a name');
  assert.equal(tooltipKind(element(doc, 'div', { class: 'channel-item', title: 'general' }, '# general')), 'name', 'channel row');
  assert.equal(tooltipKind(element(doc, 'div', { role: 'button', title: 'Open' })), 'name', 'role button');
  assert.equal(tooltipKind(element(doc, 'span', { title: 'Admin' }, 'Admin')), 'name', 'text that repeats its title shows only when cut off');
});

test('information not visible otherwise keeps its bubble', async () => {
  const { tooltipKind } = await load();
  const doc = makeDocument();
  assert.equal(tooltipKind(element(doc, 'time', { class: 'chat-timestamp', title: 'Sunday, 29 November 2026 at 14:02' }, '14:02')), 'info', 'full date');
  assert.equal(tooltipKind(element(doc, 'button', { class: 'reaction-badge', title: 'Ayşe, Mert reacted' }, '👍 2')), 'info', 'who reacted');
  assert.equal(tooltipKind(element(doc, 'button', { class: 'profile-badge', title: 'Founder — Opened the server', 'aria-label': 'Founder' })), 'info', 'badge description');
  assert.equal(tooltipKind(element(doc, 'div', { class: 'server-icon', 'data-tooltip': '', title: 'Friends' })), 'info', 'rail server name');
  assert.equal(tooltipKind(element(doc, 'button', { title: 'Search messages (Ctrl+F)' })), 'info', 'shortcut hint');
  assert.equal(tooltipKind(element(doc, 'button', { title: 'Your role is below this one', disabled: '', 'aria-label': 'Delete' })), 'info', 'disabled explanation');
  assert.equal(tooltipKind(element(doc, 'span', { class: 'voice-status-icon', title: 'Muted' }, '🎙️')), 'info', 'status mark');
  assert.equal(tooltipKind(element(doc, 'span', { role: 'img', 'aria-label': 'Online', title: 'Online' })), 'info', 'presence dot');
});

test('a set-aside title names the icon control and opens no bubble on hover or focus', async ctx => {
  const { startTooltips, setTitleAside } = await load();
  ctx.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const doc = makeDocument();
  doc.defaultView = { Element: doc.body.constructor, innerWidth: 800, innerHeight: 600, addEventListener() {}, MutationObserver: class { observe() {} disconnect() {} } };
  doc.documentElement = { clientWidth: 800, clientHeight: 600 };
  const icon = element(doc, 'button', { title: 'Pinned messages' }, '📌');
  const named = element(doc, 'button', { title: 'Save changes' }, 'Save');
  for (const el of [icon, named]) {
    el.closest = selector => el.matches(selector) ? el : null;
    doc.body.appendChild(el);
  }
  startTooltips(doc);
  assert.equal(icon.getAttribute('title'), null, 'no native tooltip either');
  assert.equal(icon.getAttribute('aria-label'), 'Pinned messages', 'the title was its only name');
  assert.equal(icon.getAttribute('data-hb-title'), 'Pinned messages');
  assert.equal(named.getAttribute('title'), null);
  assert.equal(named.getAttribute('aria-label'), null, 'visible text stays the name');
  const fire = (type, target, data = {}) => doc.listeners[type].forEach(fn => fn({ target, ...data }));
  fire('pointerover', icon, { pointerType: 'mouse', clientX: 10, clientY: 10 });
  fire('keydown', icon, { key: 'Tab' });
  fire('focusin', named);
  ctx.mock.timers.tick(1000);
  assert.equal(doc.getElementById('haven-tooltip'), null);
  const late = element(doc, 'button', { title: 'Deafen' });
  setTitleAside(late);
  assert.equal(late.getAttribute('aria-label'), 'Deafen');
  assert.equal(late.hasAttribute('title'), false);
});

test('the rule is central, the rail keeps server names, and AGENTS.md says why', () => {
  const tips = read('public/js/modules/tooltips.js');
  assert.match(tips, /attributeFilter: \['title'\]/, 'titles set at runtime are settled too');
  assert.match(tips, /data-hb-title/);
  assert.match(tips, /Object\.defineProperty\(proto, 'title'/, 'Haven reads of el.title still see the name');
  assert.match(read('public/js/modules/app-server-bar.js'), /class="server-icon remote"[^>]*data-tooltip title=/);
  assert.match(read('public/app.html'), /id="home-server"[^>]*data-tooltip title=/);
  assert.match(read('AGENTS.md'), /Tooltips are reserved for information not otherwise visible/);
});
