'use strict';

/**
 * Hide media (Settings > Chat & media): pictures and videos wait behind a
 * click-to-show tag, and the tooltip that replaced the browser's stays inside
 * the window.
 *
 *   node --test test/hideMedia.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { makeDocument } = require('./fakeDom');

const ROOT = path.join(__dirname, '..');
const MODULES = ['app-utilities.js', 'app-message-content.js', 'app-context.js', 'app-media.js'].map(name => ({
  name,
  source: fs.readFileSync(path.join(ROOT, 'public/js/modules', name), 'utf8'),
}));

function fakeElement() {
  let text = '';
  return {
    set textContent(v) { text = String(v); },
    get textContent() { return text; },
    get innerHTML() { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
  };
}

function loadApp(stored = {}) {
  const sandbox = {
    document: { documentElement: { lang: 'en-US' }, querySelectorAll: () => [], createElement: () => fakeElement() },
    navigator: { languages: ['en-US'] },
    location: { href: 'https://haven.example/app', origin: 'https://haven.example' },
    window: { location: { origin: 'https://haven.example' } },
    localStorage: { getItem: (k) => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = v; } },
    setInterval: () => 0, clearInterval: () => {},
    Intl, Date, Number, Math, JSON, String, Array, Object, RegExp, Error, URL, Set, Map,
    t: (key) => key,
    console,
  };
  const methods = {};
  for (const mod of MODULES) {
    const context = vm.createContext({ module: { exports: {} }, exports: {}, ...sandbox });
    vm.runInContext(mod.source.replace(/^﻿/, '').replace(/^export default/m, 'module.exports ='), context, { filename: mod.name });
    Object.assign(methods, context.module.exports);
  }
  const app = Object.create(methods);
  app.user = { id: 1, username: 'tester' };
  app.channels = [];
  app.channelMembers = [];
  app._nicknames = {};
  app._lazySrcAttr = (a) => a;
  app._imgSrcAttr = (u) => `src="${u}"`;
  app._mediaControlsHtml = () => '<span class="media-controls"></span>';
  return app;
}

const LINES = {
  upload: '/uploads/1760-abc.png',
  remote: 'https://media.tenor.com/abc/cat.gif',
  video: '[file:clip.mp4](/uploads/1760-abc.mp4|3.1 MB)',
  e2e: 'e2e-img:image/png:/uploads/1760-abc.enc',
};

test('off by default: pictures and videos show as before', () => {
  const app = loadApp();
  assert.match(app._formatContent(LINES.upload), /<img [^>]*class="chat-image"/);
  assert.match(app._formatContent(LINES.video), /<video /);
  assert.match(app._formatContent(LINES.e2e), /data-e2e-src="\/uploads\/1760-abc.enc"/);
  assert.doesNotMatch(app._formatContent(LINES.upload), /hidden-image/);
});

test('on: every kind waits behind the click-to-show tag', () => {
  const app = loadApp({ 'haven-hide-media': 'true' });
  for (const [kind, line] of Object.entries(LINES)) {
    const html = app._formatContent(line);
    assert.match(html, /class="hidden-image"/, kind);
    assert.doesNotMatch(html, /<img |<video /, kind);
  }
});

test('a held video keeps its name and size, and says it is a video', () => {
  const app = loadApp({ 'haven-hide-media': 'true' });
  const html = app._formatContent(LINES.video);
  assert.match(html, /<span class="file-name">clip\.mp4<\/span>/);
  assert.match(html, /\(3\.1 MB\)/);
  assert.match(html, /data-hidden-kind="video"/);
  assert.match(html, /data-hidden-src="\/uploads\/1760-abc\.mp4"/);
  assert.match(html, /app\.messages\.video_hidden/);
  assert.doesNotMatch(html, /media-controls/, 'no player controls without a player');
});

test('an encrypted picture keeps its path and type for when it is shown', () => {
  const app = loadApp({ 'haven-hide-media': 'true' });
  const html = app._formatContent(LINES.e2e);
  assert.match(html, /data-hidden-src="\/uploads\/1760-abc\.enc"/);
  assert.match(html, /data-hidden-kind="image\/png"/);
});

test('pictures sent together are not drawn as a grid while hidden', () => {
  const app = loadApp({ 'haven-hide-media': 'true' });
  app._mediaGridRun = () => { throw new Error('grid should not be asked for'); };
  const html = app._formatContent('look\n/uploads/1.png\n/uploads/2.png');
  assert.equal((html.match(/class="hidden-image"/g) || []).length, 2);
});

test('a revealed picture stays shown when the message is drawn again', () => {
  const app = loadApp({ 'haven-hide-media': 'true' });
  app._revealedMedia = new Set([app._normalizeImgSrc(LINES.upload)]);
  assert.match(app._formatContent(LINES.upload), /<img /);
  assert.match(app._formatContent('/uploads/other.png'), /hidden-image/);
});

test('link cards start folded while hidden, until opened', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-link-previews.js'), 'utf8');
  const context = vm.createContext({ module: { exports: {} }, console, t: (k) => k, URL, URLSearchParams, localStorage: { getItem: () => null, setItem() {} }, document: {} });
  vm.runInContext(src.replace(/^export default/m, 'module.exports ='), context);
  const app = Object.create(context.module.exports);
  app._collapsedEmbeds = new Set();
  let hidden = false;
  app._hideMediaOn = () => hidden;
  assert.equal(app._embedFolded('https://example.com/a'), false);
  hidden = true;
  assert.equal(app._embedFolded('https://example.com/a'), true);
  app._openedEmbeds = new Set(['https://example.com/a']);
  assert.equal(app._embedFolded('https://example.com/a'), false);
});

test('the tooltip stays inside the window', async () => {
  const { placeTooltip } = await import(pathToFileURL(path.join(ROOT, 'public/js/modules/tooltips.js')).href);
  const view = { width: 1000, height: 700 };
  const size = { width: 320, height: 60 };
  assert.deepEqual(placeTooltip({ x: 100, y: 100 }, size, view), { left: 100, top: 118, side: 'below', pointer: true }, 'under the pointer');
  const right = placeTooltip({ x: 990, y: 100 }, size, view);
  assert.equal(right.left + size.width, view.width - 8, 'pulled in from the right edge');
  const low = placeTooltip({ x: 100, y: 690 }, size, view);
  assert.ok(low.top + size.height <= view.height - 8 && low.top < 690, 'above the pointer near the bottom');
  const wide = placeTooltip({ x: 50, y: 50 }, { width: 2000, height: 60 }, view);
  assert.equal(wide.left, 8, 'never off the left edge');
});

test('a server name follows its bubble on the right and clears the viewport edges', async () => {
  const { placeTooltip } = await import(pathToFileURL(path.join(ROOT, 'public/js/modules/tooltips.js')).href);
  const pointer = { x: 24, y: 580 }, size = { width: 152, height: 32 }, view = { width: 800, height: 600 };
  const bubble = { right: 60, top: 56, height: 48 };
  assert.deepEqual(placeTooltip(pointer, size, view, bubble), { left: 68, top: 64, rail: true });
  assert.equal(placeTooltip(pointer, size, view, { ...bubble, top: 565 }).top, 560);
  assert.deepEqual(placeTooltip(pointer, size, view, { ...bubble, right: 790 }), placeTooltip(pointer, size, view));
});

test('the same tooltip waits for hover, opens immediately from keyboard focus and ignores a touch tap', async ctx => {
  const { startTooltips } = await import(pathToFileURL(path.join(ROOT, 'public/js/modules/tooltips.js')).href);
  ctx.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const doc = makeDocument();
  doc.defaultView = {
    Element: doc.body.constructor, innerWidth: 800, innerHeight: 600, addEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
  };
  doc.documentElement = { clientWidth: 800, clientHeight: 600 };
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    el.getBoundingClientRect = () => ({ left: 20, top: 50, right: 100, bottom: 80, width: 80, height: 30 });
    el.getClientRects = () => el.hidden ? [] : [el.getBoundingClientRect()];
    el.isConnected = true;
    el.matches = selector => el._matches(selector);
    el.closest = selector => el.matches(selector) ? el : null;
    el.contains = node => node === el || el.children.some(child => child.contains(node));
    el.toggleAttribute = (attr, on) => on ? el.setAttribute(attr, '') : el.removeAttribute(attr);
    el.style.setProperty = (key, value) => { el.style[key] = value; };
    return el;
  };
  const target = doc.createElement('button');
  // Habitat fork: only an informative hint opens a bubble; a plain name does not.
  target.setAttribute('data-tooltip', '');
  target.title = 'Microphone';
  target.setAttribute('aria-describedby', 'shortcut');
  doc.body.appendChild(target);
  const fire = (type, data = {}) => doc.listeners[type].forEach(fn => fn({ target, ...data }));
  startTooltips(doc);
  fire('pointerover', { pointerType: 'mouse', clientX: 30, clientY: 55 });
  ctx.mock.timers.tick(299);
  assert.equal(doc.getElementById('haven-tooltip'), null);
  ctx.mock.timers.tick(1);
  const tip = doc.getElementById('haven-tooltip');
  assert.equal(tip.hidden, false);
  assert.equal(tip.dataset.side, 'below');
  assert.equal(target.getAttribute('aria-describedby'), 'shortcut haven-tooltip');
  const gap = doc.createElement('div');
  fire('pointerover', { pointerType: 'mouse', target: gap });
  ctx.mock.timers.tick(125);
  fire('pointerover', { pointerType: 'mouse', target: tip });
  ctx.mock.timers.tick(1000);
  assert.equal(tip.hidden, false);
  assert.equal(target.getAttribute('title'), null);
  fire('pointerover', { pointerType: 'mouse', target: gap });
  ctx.mock.timers.tick(300);
  assert.equal(tip.hidden, true);
  assert.equal(target.title, 'Microphone');
  fire('pointerover', { pointerType: 'mouse' });
  ctx.mock.timers.tick(300);
  fire('pointerout', { relatedTarget: null });
  assert.equal(target.title, 'Microphone');
  assert.equal(target.getAttribute('aria-describedby'), 'shortcut');
  fire('pointerover', { pointerType: 'touch' });
  fire('pointerdown', { pointerType: 'touch' });
  fire('focusin');
  ctx.mock.timers.tick(1000);
  assert.equal(tip.hidden, true);
  target.getBoundingClientRect = () => ({ left: 160, right: 600, top: 130, bottom: 162, width: 440, height: 32 });
  fire('pointermove', { pointerType: 'mouse', clientX: 32, clientY: 55 });
  fire('keydown', { key: 'Tab' });
  fire('focusin');
  assert.equal(tip.hidden, false);
  assert.equal(tip.style.left, '340px', 'keyboard hint centres on the wide row after a mouse move');
  assert.equal(tip.style.top, '170px');
  assert.equal(tip.style['--hb-tip-arrow'], '40px');
  assert.equal(doc.body.querySelectorAll('.haven-tooltip').length, 1);
  fire('pointerover', { pointerType: 'mouse', target: gap });
  fire('focusin');
  ctx.mock.timers.tick(450);
  assert.equal(tip.hidden, false);
  target.hidden = true;
  ctx.mock.timers.tick(300);
  assert.equal(tip.hidden, true);
  assert.equal(target.getAttribute('aria-describedby'), 'shortcut');
  fire('focusout');
  assert.equal(tip.hidden, true);
  assert.equal(target.title, 'Microphone');
});
