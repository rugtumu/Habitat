'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { makeDocument } = require('./fakeDom');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// A page with just enough in it for the theme colour to be read off.
function fakePage(backgrounds) {
  const meta = { content: '#1a1a2e', getAttribute() { return this.content; }, setAttribute(name, value) { this.content = value; } };
  const listeners = {};
  const element = (name) => (name in backgrounds ? { name } : null);
  globalThis.document = {
    documentElement: {},
    body: { name: 'body' },
    querySelector(selector) {
      if (selector === 'meta[name="theme-color"]') return meta;
      const region = selector.match(/data-haven-region="([\w-]+)"/)?.[1];
      return region ? element(region) : null;
    },
    addEventListener(type, listener) { listeners[type] = listener; }
  };
  globalThis.window = { addEventListener(type, listener) { listeners[`window:${type}`] = listener; } };
  globalThis.getComputedStyle = (el) => ({ backgroundColor: backgrounds[el.name] ?? 'rgba(0, 0, 0, 0)' });
  globalThis.MutationObserver = class { constructor(callback) { listeners.mutation = callback; } observe() {} };
  return { meta, listeners };
}

async function mobileMethods() {
  return (await import(pathToFileURL(path.join(ROOT, 'public/js/modules/app-mobile.js')).href)).default;
}

// The sync also runs on a few timers (a theme file can finish loading late),
// so each test owns the clock and nothing fires after it ends.
function ownClock(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return () => t.mock.timers.tick(2000);
}

test.afterEach(() => {
  for (const name of ['document', 'window', 'getComputedStyle', 'MutationObserver']) delete globalThis[name];
});

test('the phone browser bar takes the colour of the channel header', async (t) => {
  const settle = ownClock(t);
  const page = fakePage({ 'channel-header': 'rgb(30, 32, 36)', main: 'rgb(1, 2, 3)', body: 'rgb(9, 9, 9)' });
  (await mobileMethods())._setupThemeColorMeta();
  assert.equal(page.meta.content, '#1e2024');
  settle();
  assert.equal(page.meta.content, '#1e2024');
});

test('a theme with a clear header falls back to what shows through it', async (t) => {
  const settle = ownClock(t);
  const page = fakePage({ 'channel-header': 'rgba(0, 0, 0, 0)', main: 'rgba(20, 20, 30, 0.5)', body: 'rgb(26, 26, 46)' });
  (await mobileMethods())._setupThemeColorMeta();
  assert.equal(page.meta.content, '#1a1a2e', 'see-through layers are skipped, the first solid one is used');
  settle();
});

test('switching theme moves the browser bar with it', async (t) => {
  const settle = ownClock(t);
  const backgrounds = { 'channel-header': 'rgb(30, 32, 36)' };
  const page = fakePage(backgrounds);
  (await mobileMethods())._setupThemeColorMeta();
  backgrounds['channel-header'] = 'rgb(255, 255, 255)';
  page.listeners['haven:themes-changed']();
  settle();
  assert.equal(page.meta.content, '#ffffff');
  backgrounds['channel-header'] = 'rgb(0, 0, 0)';
  page.listeners.mutation();
  settle();
  assert.equal(page.meta.content, '#000000');
});

test('the app starts the theme colour sync on every device, not only in the app shell', () => {
  assert.match(read('public/js/app.js'), /this\._setupMobileBridge\(\);\s*\n\s*this\._setupThemeColorMeta\(\);/);
  const source = read('public/js/modules/app-mobile.js');
  const body = source.slice(source.indexOf('_setupThemeColorMeta() {'), source.indexOf('_reportThemeColor() {'));
  assert.doesNotMatch(body, /_isMobileApp/, 'a plain phone browser needs it as much as the shell does');
});

test('Habitat Grafit keeps the phone screens inside the screen', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const phone = (css.match(/@media \(max-width: 480px\) \{[\s\S]*?\n\}\n/g) || []).join('\n');
  assert.match(phone, /\.modal\.modal-settings\s*\{[^}]*min-width:\s*0;/, 'Settings must not keep its 420px minimum on a 375px phone');
  assert.match(css, /\.input-actions-box,[\s\S]*?max-width:\s*calc\(100vw - 2\.5rem\)/, 'the folded tools menu stops at the screen edge');
  const header = (css.match(/@media \(max-width: 768px\) \{[\s\S]*?\n\}\n/g) || []).join('\n');
  assert.match(header, /\.channel-info\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-width:\s*0;/, 'the channel name takes the free space in the header');
  // Text is only dropped where an icon stands in for it.
  assert.match(header, /\.btn-voice > span:has\(> \.haven-glyph\)\s*\{[^}]*font-size:\s*0;/);
  assert.match(header, /body:is\(\.is-ios, \.is-android\) \[data-haven-region="channel-header"\] \{[^}]*min-height: calc\(3rem \+ var\(--safe-top,[^;]+!important;[^}]*padding-top: var\(--safe-top,[^;]+!important;/);
});

const theme = read('themes/habitat-grafit.theme.css');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

test('the installed splash uses the Grafit rail and the Light status bar keeps its measured inset', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  const rail = theme.match(/--hb-rail:\s*(#[a-f0-9]+);/)[1];
  assert.deepEqual([manifest.background_color, manifest.theme_color], [rail, rail]);
  for (const [style, standalone, measured, expected] of [
    ['default', true, 0, 0], ['default', true, 12, 12], ['default', false, 0, 47],
    ['black-translucent', true, 0, 47], ['black-translucent', true, 59, 59],
  ]) {
    const doc = makeDocument();
    const insets = {};
    doc.documentElement = { style: { setProperty(k, v) { insets[k] = v; } } };
    doc.querySelector = () => ({ content: style });
    const create = doc.createElement;
    doc.createElement = tag => Object.assign(create(tag), { offsetHeight: measured });
    const navigator = { userAgent: 'iPhone', standalone };
    const window = { innerWidth: 390, navigator, screen: { height: 844 }, matchMedia: () => ({ matches: false }) };
    const mobile = vm.runInNewContext(read('public/js/modules/app-mobile.js').replace('export default', 'const mobile =') + '\nmobile',
      { document: doc, navigator, window, requestAnimationFrame: fn => fn() });
    mobile._setupIOSKeyboard();
    assert.equal(insets['--safe-top'], expected + 'px');
    assert.equal(insets['--safe-bottom'], Math.max(34, measured) + 'px');
  }
});

test('only the open Habitat phone drawer lends its colour to the browser bar', async t => {
  ownClock(t);
  const page = fakePage({ 'channel-header': 'rgb(255,255,255)', 'server-rail': 'rgb(224,229,228)' });
  const workspace = { classList: { contains: () => open } };
  const query = document.querySelector;
  document.querySelector = selector => selector.includes('"workspace"') ? workspace : query(selector);
  let open = false, layout = 'compact';
  document.documentElement.getAttribute = () => layout;
  const phone = { matches: true, addEventListener(type, fn) { this.resize = fn; } };
  window.matchMedia = () => phone;
  (await mobileMethods())._setupThemeColorMeta();
  assert.equal(page.meta.content, '#ffffff');
  open = true;
  page.listeners.mutation();
  assert.equal(page.meta.content, '#e0e5e4');
  phone.matches = false;
  phone.resize();
  assert.equal(page.meta.content, '#ffffff');
  phone.matches = true;
  layout = null;
  page.listeners.mutation();
  assert.equal(page.meta.content, '#ffffff');
});

function media(css, condition) {
  return css.split('@media ' + condition + ' {').slice(1).map(block => block.split('\n}')[0]).join('\n');
}

test('the phone field shares a pill with emoji and exposes ready and empty Send at the same width', () => {
  const phone = media(theme, '(max-width: 768px)');
  assert.match(phone, /html\[data-habitat-layout="compact"\] #message-input-area \{[^}]*grid-template-columns: max\(2\.75rem, calc\(var\(--msg-gutter\) - \.75rem\)\)[^}]*margin-inline: \.75rem/);
  assert.match(phone, /#message-input-area:not\(:has\(> \[data-blocked\]\)\)::before \{[^}]*grid-column: 2 \/ 4;[^}]*border-radius: var\(--hb-radius-pill\)/);
  assert.match(phone, /#message-input-area > #emoji-btn \{[^}]*grid-column: 3;/);
  assert.match(phone, /#message-input-area > #send-btn \{ grid-column: 4; color: var\(--text-muted\)/);
  assert.match(phone, /#message-input-area:has\(> #message-input:not\(:placeholder-shown\)\) > #send-btn,[^{}]*#image-queue-bar:not\(:empty\) ~ #message-input-area > #send-btn \{\s*background-color: var\(--accent\); color: var\(--accent-text\)/);
  assert.match(phone, /#typing-indicator \{\s*flex-basis: calc\(1\.25rem \+ var\(--hb-safe-bottom\)\); min-height: 1\.25rem/);
  assert.match(phone, /body:is\(\.ios-keyboard-open, \.native-keyboard-open\) #message-area \{\s*--hb-safe-bottom: 0rem/);
  const touch = media(theme, '(max-width: 768px) and (pointer: coarse)');
  assert.match(touch, /#jump-to-bottom\[data-habitat-present\] \{ height: 2\.5rem/);
  assert.match(touch, /\[data-habitat-unread\] button,[^{}]*\.user-search-clear\) \{\s*min-width: 2\.75rem; min-height: 2\.75rem/);
});

test('the phone drawer shows the real server rail in place of the two native copies', () => {
  const phone = media(layout, '(max-width: 768px)');
  assert.match(phone, /html\[data-habitat-layout="compact"\] #mobile-server-dropdown\s*\{ display: none;/);
  const core = media(read('public/css/style-mobile.css'), '(max-width: 768px)');
  assert.match(core, /\.mobile-servers-section\s*\{ display: block;/);
  assert.match(phone, /#mobile-servers-section\s*\{ display: none;/);
  assert.match(phone, /#app-body \[data-haven-region="server-rail"\]\s*\{\s*display: flex; position: fixed;/);
  assert.match(phone, /--hb-phone-drawer: min\(26rem, calc\(100vw - 3\.5rem\)\);/);
  assert.match(phone, /--hb-phone-rail: calc\(4\.5rem \+ env\(safe-area-inset-left/);
  assert.match(phone, /transform: none; transition: translate/);
  assert.match(phone, /#app-body\.mobile-right-open \[data-haven-region="context-sidebar"\] \{ translate: none;/);
  assert.match(phone, /#app-body\[data-habitat-dragging\] #mobile-overlay \{\s*opacity: var\(--hb-drag-ratio\)/);
});

test('the coarse pointer minimum covers both axes of the phone controls', () => {
  const touch = media(theme, '(pointer: coarse)');
  const controls = touch.match(/([^{}]+)\{\s*min-width: 2\.75rem;\s*min-height: 2\.75rem;/)[1];
  for (const selector of ['[data-habitat-add-button]', '.mobile-panel-close', '[data-habitat-room-heading] button',
    '[data-habitat-jump]', '[data-habitat-call-view]', '[data-habitat-room-members]', '.mobile-srv-bubble',
    '[data-habitat-servers-button]', '.mobile-menu-btn', '.mobile-users-btn', '#search-toggle-btn',
    '[data-habitat-channel-tools] summary', '.btn-composer-plus', '.btn-send', '.btn-emoji', '.btn-gif', '.icon-btn', '.msg-toolbar button',
    '.reaction-pick-btn', '.quick-switcher-item']) assert.ok(controls.includes(selector), selector);
  assert.match(touch, /\.mobile-servers-row:not\(\.collapsed\) \{\s*max-height: none;/);
});

test('touch keeps room options in its 32px row and reserves the DM overflow slot', () => {
  const css = media(theme, '(hover: none)');
  assert.match(css, /#channel-list \.channel-more-btn \{[^}]*width: 2rem; height: 2rem;[^}]*opacity: 1; pointer-events: auto;/);
  assert.match(css, /\.dm-item:has\(> \.channel-more-btn\) \{[^}]*padding-inline-end: 3rem;/);
  const button = css.match(/\.dm-item > \.channel-more-btn \{([^}]+)}/)[1];
  for (const rule of ['position: absolute', 'inset-inline-end: 0', 'width: 2.75rem', 'min-height: 2.75rem',
    'max-width: none', 'opacity: 1', 'pointer-events: auto']) assert.ok(button.includes(rule), rule);
});

test('touch phone pickers occupy the bottom of the viewport and reserve their height below the composer', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /\[data-habitat-sheet\]\s*\{[^}]*position: fixed !important; inset: auto 0 0 !important; width: 100% !important;/);
  assert.match(css, /\[data-habitat-sheet\]:is\(#emoji-picker, #gif-picker\)\s*\{[^}]*height: min\(50dvh, 24rem\)/);
  assert.match(css, /#message-area\[data-habitat-picker-open\][^}]*padding-block-end: var\(--hb-picker-height\)/);
  assert.match(css, /\[data-habitat-sheet\]:not\(\.has-profile-theme\)::before,[^{]+\.has-profile-theme\[data-habitat-sheet\]::after\s*\{[^}]*width: 2.25rem; height: .25rem;/);
  assert.match(css, /#messages \{ --hb-touch-action-space: 0rem; \}/);
  assert.match(css, /\.msg-dots-btn:not\(:focus-visible\)[^}]*clip-path: inset\(50%\)/);
});

test('the compact toast placement outranks both native shell selectors', () => {
  const rule = theme.match(/html\[data-habitat-layout="compact"\] body\[data-haven-page="app"\] #toast-container \{([^}]+)}/)[1];
  assert.match(rule, /top: auto;/);
  assert.match(rule, /bottom: calc\([^;]+var\(--hb-toast-clearance[^;]+env\(safe-area-inset-bottom/);
});

test('phone popovers can leave the header and the name ellipsizes at the available width', () => {
  assert.match(media(layout, '(max-width: 480px)'), /\.channel-header \{ overflow: visible;/);
  assert.match(media(theme, '(max-width: 768px)'), /\.channel-info > h3 \{[^}]*max-width: none;[^}]*text-overflow: ellipsis/);
});

test('the channel sheet sizes its translated action labels independently of the Search drawing', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  const sheet = '#habitat-channel-actions-sheet[data-habitat-sheet]';
  assert.ok(css.includes(sheet + ' #search-toggle-btn { font-size: 0; }'));
  assert.ok(css.includes(sheet + ' button::after,\n  ' + sheet + ' #pinned-toggle-btn.has-pins::before {\n    font-size: 1rem;'));
  assert.match(theme, /#search-toggle-btn > \.haven-glyph,[^{]+\{ display: none; \}/);
});

test('the header call button takes its accessible name from the label updated for DMs', () => {
  const html = read('public/app.html');
  const id = html.match(/<button id="voice-join-btn"[^>]+aria-labelledby="([^"]+)"/)[1];
  assert.ok(html.includes('<span id="' + id + '" data-i18n="voice.join">'));
  assert.match(read('public/js/modules/app-calls.js'), /querySelector\('#voice-join-btn span'\)[\s\S]*?label.textContent = ch\?\.is_dm/);
});

test('the compact Members drawer has room for the header toggle and the tablet header owns voice join', () => {
  assert.match(layout, /\[data-habitat-fixed-members="compact"\] > \[data-habitat-room-members\] \{[^}]*min-height: 2\.5rem;/);
  assert.match(layout, /\[data-habitat-fixed-members="compact"\] > \[data-habitat-room-members\] ~ #search-panel \{[^}]*position: static;/,
    'search results take their own row below the toggle');
  assert.match(layout, /#search-panel\[style\*="flex"\] ~ \[data-haven-region="member-list"\] \{\s*display: none;/,
    'the results can use the full remaining drawer height');
  const escape = read('public/js/modules/app-ui.js');
  assert.match(escape, /const panels = \[[\s\S]*?\['\.mobile-right-open \[data-habitat-fixed-members="compact"\]', \(\) => this\._closeMobilePanels\(\)\],/);
  assert.match(media(layout, '(min-width: 769px)'), /#voice-join-mobile \{ display: none;/);
});

test('Haven already fixes the full reaction panel to both phone viewport edges', () => {
  const imports = read('public/css/style.css');
  assert.ok(imports.indexOf('/css/style-admin-panels.css') > imports.indexOf('/css/style-mobile.css'));
  const phone = media(read('public/css/style-admin-panels.css'), '(max-width: 480px)');
  const panel = phone.match(/\.reaction-full-picker \{([^}]+)}/)[1];
  for (const rule of ['position: fixed', 'left: 8px', 'right: 8px', 'width: auto', 'max-width: none']) {
    assert.ok(panel.includes(rule + ' !important'), rule);
  }
  assert.match(read('public/js/modules/app-emoji-picker.js'), /document.body.appendChild\(panel\);\s*panel.style.position = 'fixed'/);
});

test('rotating from phone to tablet dismisses only a drawer that becomes permanent', async () => {
  const doc = makeDocument();
  doc.documentElement = doc.createElement('html');
  const body = doc.createElement('div');
  body.id = 'app-body';
  doc.body.appendChild(body);
  for (const id of ['mobile-menu-btn', 'mobile-users-btn', 'mobile-overlay']) {
    const button = doc.createElement('button');
    button.id = id;
    body.appendChild(button);
  }
  const handlers = {};
  doc.addEventListener = (type, listener) => { handlers[type] = listener; };
  const left = { matches: true, addEventListener(_, fn) { this.changed = fn; } };
  const right = { ...left };
  globalThis.document = doc;
  globalThis.window = {
    innerWidth: 375,
    matchMedia(query) {
      if (query.includes('768px')) return left;
      if (query.includes('900px')) return right;
      return { matches: false };
    }
  };
  const app = { ...await mobileMethods(), switchChannel() {} };
  app._setupMobile();
  const swipe = (start, end) => {
    handlers.touchstart({ touches: [{ clientX: start, clientY: 50 }] });
    handlers.touchend({ changedTouches: [{ clientX: end, clientY: 50 }] });
  };
  const overlay = doc.getElementById('mobile-overlay');
  const members = doc.createElement('button');
  members.setAttribute('data-habitat-room-members', '');
  body.appendChild(members);
  let membersVisible = false;
  members.getClientRects = () => membersVisible ? [{}] : [];
  members.click = () => doc.getElementById('mobile-users-btn').dispatch('click');
  doc.querySelector = selector => body.querySelector(selector);
  globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  doc.documentElement.setAttribute('data-habitat-layout', 'compact');
  doc.documentElement.setAttribute('data-habitat-gestures', '');
  swipe(4, 140);
  assert.equal(overlay.classList.contains('active'), false, 'Habitat handles its own touch sequence exactly once');
  doc.documentElement.removeAttribute('data-habitat-gestures');
  swipe(371, 220);
  assert.equal(body.classList.contains('mobile-right-open'), false, 'a DM has no Members entry');
  membersVisible = true;
  swipe(371, 220);
  assert.ok(body.classList.contains('mobile-right-open'), 'the native phone edge opens the available Members toggle');
  swipe(371, 220);
  assert.ok(body.classList.contains('mobile-right-open'), 'another opening swipe keeps the drawer open');
  app._closeMobilePanels();
  swipe(4, 140);
  assert.ok(overlay.classList.contains('active'));
  left.matches = false;
  window.innerWidth = 800;
  left.changed();
  assert.equal(overlay.classList.contains('active'), false);
  swipe(4, 140);
  assert.equal(overlay.classList.contains('active'), false);
  swipe(797, 620);
  assert.equal(body.classList.contains('mobile-right-open'), false, 'only the Habitat header opens Members on tablets');
  doc.documentElement.removeAttribute('data-habitat-layout');
  swipe(797, 620);
  assert.ok(body.classList.contains('mobile-right-open'));
  assert.ok(overlay.classList.contains('active'));
  right.matches = false;
  right.changed();
  assert.equal(overlay.classList.contains('active'), false);
});

test('tapping channel options is handled before the row can switch conversations', async () => {
  const row = { dataset: { code: 'room' }, closest: () => null };
  const button = { closest: selector => selector === '.channel-more-btn' ? button : row };
  let open;
  const list = { addEventListener(event, handler, capture) {
    assert.equal(event, 'click');
    assert.equal(capture, true);
    open = handler;
  } };
  globalThis.document = { getElementById: id => id === 'channel-list' ? list : null };
  const methods = await import(pathToFileURL(path.join(ROOT, 'public/js/modules/app-channel-context.js')).href);
  const calls = [];
  const app = { ...methods.default, _openChannelCtxMenu: (...args) => calls.push(args) };
  app._initChannelContextMenu();
  let stopped = false;
  const click = target => open({ target, stopPropagation() { stopped = true; } });
  click(row);
  assert.equal(stopped, false);
  click(button);
  assert.ok(stopped);
  assert.deepEqual(calls, [['room', button]]);
});
