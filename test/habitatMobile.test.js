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
  const rail = theme.match(/--hb-dark-rail:\s*(#[a-f0-9]+);/)[1];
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
  assert.match(touch, /html\[data-habitat-layout="compact"\] #message-area \{ --hb-jump-height: 2\.5rem; \}/);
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
  // The slide is switched on only after the drawers rest closed (_settleDrawers).
  assert.match(phone, /#app-body\[data-habitat-drawer-motion\] :is\([^{}]+\) \{\s*transition: translate/);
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

test('the phone header centres 24px drawings and 20px search-field drawings in 44px targets', () => {
  const phone = media(theme, '(max-width: 768px)');
  const targets = phone.match(/([^{}]+)\{\s*min-width: 2\.75rem; min-height: 2\.75rem; padding: 0; gap: 0;/)[1];
  for (const name of ['#mobile-menu-btn', '[data-habitat-room-members]', '[data-habitat-channel-tools] > summary',
    '[data-habitat-dm-action="call"]', '[data-habitat-call-view]', '#search-filter-btn', '#search-close-btn']) {
    assert.ok(targets.includes(name), name);
  }
  const drawings = phone.match(/([^{}]+#search-close-btn::before) \{\s*width: 1\.25rem; height: 1\.25rem;/)[1];
  for (const name of ['[data-habitat-show-results]', '[data-habitat-clear-search]', '#search-filter-btn']) assert.ok(drawings.includes(name), name);
  const header = phone.match(/([^{}]+) \{\s*width: var\(--hb-header-mark\); height: var\(--hb-header-mark\);/)[1];
  for (const name of ['#mobile-menu-btn', '#mobile-users-btn', '[data-habitat-room-members]']) assert.ok(header.includes(name), name);
  assert.match(phone, /#search-close-btn::before \{[^}]*mask: var\(--hb-icon-close\)/);
  assert.match(phone, /#search-close-btn > :is\(\.haven-glyph, \.glyph-icon\) \{ display: none;/);
});

test('phone drawer tabs align wrapped labels below a 24px icon and anchor both Messages counts to its top corner', () => {
  const phone = media(theme, '(max-width: 768px)');
  const button = phone.match(/\[data-habitat-tabs\] button \{([^}]+)\}/)[1];
  assert.match(button, /grid-template: 1\.5rem auto \/ minmax\(0, 1fr\); grid-auto-rows: 0/);
  assert.match(button, /align-content: start; gap: 0; margin: 0; padding: \.5rem 0 \.25rem/);
  assert.match(phone, /#mentions-btn::before, \[data-habitat-tabs\] \[data-habitat-mark\],[^{}]*#user-bar-face[^{}]*\{ grid-area: 1 \/ 1;/);
  assert.match(phone, /\[data-habitat-tabs\] button > \[data-i18n\] \{\s*grid-area: 2 \/ 1; margin-top: \.25rem;/);
  assert.match(phone, /\[data-habitat-inbox\] > svg \{\s*width: 1\.5rem; height: 1\.5rem;/);
  assert.match(phone, /\[data-habitat-tabs\] \{[^}]*--hb-phone-badge-center-y: 1\.25rem/);
  assert.match(phone, /min-width: 1\.25rem; height: 1\.25rem; padding: 0 \.25rem;/);
  assert.match(phone, /:is\(\[data-habitat-tabs\], \[data-habitat-inbox\]\) :is\(#mentions-btn-count, \[data-habitat-count\]:not\(:empty\)\) \{[^}]*inset: calc\(var\(--hb-phone-badge-center-y, 50%\) - \.75rem\) auto auto calc\(50% \+ \.75rem\);\s*translate: -50% -25%/);
});

test('touch outside the Habitat phone drawer keeps room options and the DM overflow slot', () => {
  const css = media(theme, '(hover: none)');
  assert.match(css, /#channel-list \.channel-more-btn \{[^}]*width: 2rem; height: 2rem;[^}]*opacity: 1; pointer-events: auto;/);
  assert.match(css, /\.dm-item:has\(> \.channel-more-btn\) \{[^}]*padding-inline-end: 3rem;/);
  const button = css.match(/\.dm-item > \.channel-more-btn \{([^}]+)}/)[1];
  for (const rule of ['position: absolute', 'inset-inline-end: 0', 'width: 2.75rem', 'min-height: 2.75rem',
    'max-width: none', 'opacity: 1', 'pointer-events: auto']) assert.ok(button.includes(rule), rule);
});

test('the phone drawer gives names the overflow space and keeps native actions available on keyboard focus', () => {
  const css = media(theme, '(max-width: 768px)');
  const clipped = css.match(/\[data-haven-region="navigation-sidebar"\]\s+:is\(([^{}]+?)\):not\(:focus-visible\) \{([^}]+)\}/);
  for (const action of ['.channel-more-btn', '[data-habitat-dm-close]', '[data-habitat-row-action]:not([data-habitat-row-action="plus"])']) {
    assert.ok(clipped[1].includes(action));
  }
  assert.match(clipped[2], /position: absolute; clip-path: inset\(50%\); pointer-events: none/);
  const heading = css.match(/:is\(#channels-toggle, #dm-toggle-header\)\s+:is\(([^)]+)\):not\(:focus-visible\) \{([^}]+)\}/);
  for (const id of ['arrange-channels-btn', 'organize-channels-btn', 'sub-channel-panel-btn', 'dm-sort-btn', 'organize-dms-btn']) {
    assert.ok(heading[1].includes('#' + id), id);
  }
  assert.match(heading[2], /position: absolute !important; clip-path: inset\(50%\)/);
  assert.match(css, /#dm-list \.dm-item:has\(> \.channel-more-btn\) \{\s*--hb-channel-end: .5rem; padding-inline-end: var\(--hb-channel-end\)/);
  assert.match(css, /\.channel-more-btn:focus-visible \{\s*position: static;[^}]*opacity: 1; pointer-events: auto/);
});

test('touch fields have a zoom-safe floor and drafts keep the message text scale', () => {
  const css = media(theme, '(pointer: coarse)');
  assert.match(css, /input:not\(\[type="checkbox"\], \[type="radio"\], \[type="range"\]\), select, textarea\) \{\s*--hb-touch-field-size: max\(1rem, 16px\);\s*font-size: var\(--hb-touch-field-size\) !important/);
  assert.match(css, /#totp-verify-code \{ --hb-touch-field-size: max\(1.125rem, 16px\)/);
  assert.match(css, /#message-input, #thread-input, #dm-pip-input,[^{}]+\{\s*--hb-touch-field-size: max\(1rem, 16px, calc\(1rem \* var\(--msg-text-scale, 1\)\)\)/);
});

test('coarse navigation rows and pin actions reserve 44px targets', () => {
  const css = media(theme, '(pointer: coarse)');
  assert.match(css, /#channels-pane #channel-list \{ --hb-channel-height: inherit/);
  const rows = css.match(/html \[data-haven-page="app"\] :is\(([^)]+)\) \{ min-height: 2.75rem/)[1];
  for (const row of ['#channel-list .category-label', '#channels-toggle', '#dm-toggle-header', '#dm-list .dm-category-header',
    '#channel-list .channel-voice-user', '#dm-list .dm-item']) assert.ok(rows.includes(row), row);
  assert.match(css, /\.pinned-item-actions > button\) \{\s*min-width: 2.75rem;\s*min-height: 2.75rem/);
});

test('touch phone pickers occupy the bottom of the viewport and reserve their height below the composer', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /\[data-habitat-sheet\]\s*\{[^}]*position: fixed !important; inset: auto 0 0 !important; width: 100% !important;/);
  assert.match(css, /\[data-habitat-sheet\]:is\(#emoji-picker, #gif-picker\)\s*\{[^}]*height: min\(50dvh, 24rem\)/);
  assert.match(css, /#message-area\[data-habitat-picker-open\][^}]*padding-block-end: var\(--hb-picker-height\)/);
  assert.match(css, /\[data-habitat-sheet\]:not\(\.has-profile-theme\)::before,[^{]+\.has-profile-theme\[data-habitat-sheet\]::after\s*\{[^}]*width: 2.5rem; height: var\(--hb-sheet-handle-height\);/);
  assert.match(css, /border-radius: var\(--hb-radius-xl\); border-end-start-radius: 0; border-end-end-radius: 0/);
  assert.match(theme, /--hb-radius-xl: 1.25rem;/);
  assert.match(theme, /--hb-sheet-handle-height: .3125rem;/);
  assert.match(theme, /#music-queue-modal\) > \.modal::before \{[^}]*height: var\(--hb-sheet-handle-height\)/);
  assert.match(css, /#message-context-menu\[data-habitat-sheet\] \[data-habitat-quick-react\] button \{ min-height: 3rem;/);
  assert.match(css, /padding: calc\(\.5rem \+ var\(--hb-sheet-handle-height\) \+ 1rem\)/);
  assert.match(css, /#messages \{ --hb-touch-action-space: 0rem; \}/);
  assert.match(css, /\.msg-dots-btn:not\(:focus-visible\)[^}]*clip-path: inset\(50%\)/);
});

test('touch action sheets reserve the same leading column for flex icons, grid icons and presence', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /min-height: 3rem; padding-inline: \.5rem; gap: 1rem; font-size: 1rem/);
  assert.match(css, /\[data-habitat-sheet\]\[data-habitat-menu\] button\[data-habitat-label\]:not\(\[hidden\]\) \{\s*grid-template-columns: 1\.25rem minmax\(0, 1fr\)/);
  assert.match(css, /\.ctx-icon, \.haven-glyph, \.server-icon-text, \.tb-icon, svg, \[data-habitat-mark\], \[data-habitat-icon\]\) \{\s*flex: 0 0 1\.25rem; width: 1\.25rem; height: 1\.25rem/);
  assert.match(css, /#user-status-dot \{ justify-self: center; \}/);
  assert.match(css, /inset: \.5rem auto auto 50%; translate: -50% 0/);
  assert.match(css, /\.cfn-label > \[data-i18n\] \{ margin-inline-start: 1rem; font-size: 1rem/);
});

test('sort choices and status activities share the touch sheet label column', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /#dm-sort-menu\[data-habitat-sheet\] \.dm-sort-check \{\s*order: -1; flex: 0 0 1\.25rem;[^}]*mask: var\(--hb-icon-check\)/);
  const upstream = read('public/css/style-presence-connections.css');
  assert.match(upstream, /\.dm-sort-check \{ visibility: hidden; \}/);
  assert.match(upstream, /\[aria-checked="true"\] \.dm-sort-check \{ visibility: visible; \}/);
  assert.match(css, /#status-picker\[data-habitat-sheet\] \.status-activity-toggle \{[^}]*grid-template-columns: 1\.25rem minmax\(0, 1fr\) auto; gap: 1rem;[^}]*min-height: 3rem; padding-inline: \.5rem/);
  for (const [activity, mark] of [['music', 'music'], ['game', 'gamepad']]) {
    assert.ok(read('public/js/modules/app-status.js').includes('id="status-' + activity + '-activity"'));
    assert.ok(css.includes('label:has(> #status-' + activity + '-activity) { --hb-sheet-mark: var(--hb-icon-' + mark + '); }'));
  }
});

test('the phone account and rail sheets draw each action once before its label', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  for (const [button, mark] of [['add-server-btn', 'plus'], ['manage-servers-btn', 'gear'], ['sync-servers-btn', 'refresh'],
    ['voice-mute-btn', 'mic'], ['voice-mute-btn.muted', 'mic-off'], ['voice-deafen-btn', 'headphones'], ['voice-deafen-btn.muted', 'headphones-off']]) {
    assert.ok(css.includes('#' + button + ' { --hb-sheet-mark: var(--hb-icon-' + mark + '); }'), button);
  }
  const audio = '#habitat-menu-account[data-habitat-sheet] :is(#voice-mute-btn, #voice-deafen-btn)';
  assert.ok(css.includes(audio + ' {\n    gap: 0; font-size: 0;'));
  assert.ok(css.includes(audio + ' > * { display: none; }'));
  assert.ok(css.includes(audio + '::after {\n    content: attr(data-habitat-label); margin-inline-start: 1rem; font-size: 1rem;'));
  assert.match(css, /\[data-habitat-menu="rail"\] \.server-icon-text > \* \{ display: none; \}/);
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

test('phone channel actions use one centred mark per control and keep the pin and thread indicators', () => {
  const css = media(theme, '(max-width: 768px)');
  for (const mark of ['search', 'pin', 'thread', 'folder', 'call', 'check', 'bell-off', 'link', 'edit', 'refresh', 'clipboard', 'gear', 'move', 'bell', 'key', 'warning', 'plus']) {
    assert.ok(css.includes('--hb-sheet-icon: var(--hb-icon-' + mark + ')'), mark);
  }
  assert.match(css, /button:not\(\[hidden\], \.channel-topic-toggle\) \{[^}]*gap: 0; min-height: 3rem;[^}]*padding-inline: calc\(\.5rem \+ 1\.25rem \+ 1rem\) \.5rem; font-size: 0/);
  assert.match(css, /button:not\(\.channel-topic-toggle\)::before \{[^}]*width: 1\.25rem; height: 1\.25rem;[^}]*mask: var\(--hb-sheet-icon\)/);
  assert.match(css, /button > :is\(\.haven-glyph, \.glyph-icon, \[data-habitat-mark\]\),[^{}]*\{ display: none;/);
  assert.match(css, /\[data-habitat-quick-label\]::before \{[^}]*width: 2\.75rem; height: 2\.75rem;[^}]*border-radius: 50%/);
  assert.match(css, /\[data-habitat-quick-tools\] > button::before \{[^}]*inset-inline-start: calc\(50% - \.625rem\); top: \.75rem/);
  assert.match(css, /#pinned-toggle-btn\.has-pins::after \{[^}]*content: '';[^}]*inset-inline-end:/);
  assert.match(css, /#threads-toggle-btn \.threads-btn-badge \{[^}]*inset-inline-end:/);
  assert.match(css, /#e2e-reset-btn:is\(:hover, :focus-visible\) \{ background: var\(--hb-menu-danger\); color: var\(--hb-on-media\)/);
  assert.match(css, /\[data-habitat-channel-menu\] :is\(#channel-topic-bar, #channel-topic-bar\.collapsed\) \{[^}]*background: transparent !important;[^}]*text-shadow: none;/);
});

test('every locale has the phone channel sheet group and short pin caption', () => {
  const files = fs.readdirSync(path.join(ROOT, 'public/locales')).filter(name => name.endsWith('.json'));
  assert.equal(files.length, 13);
  for (const file of files) {
    const { habitat, media_gallery, thread_list } = JSON.parse(read('public/locales/' + file));
    const turkish = file === 'tr.json';
    assert.equal(habitat.channelSettings, turkish ? 'Kanal ayarları' : 'Channel settings');
    assert.equal(habitat.sheetPins, turkish ? 'Sabitler' : 'Pins');
    assert.equal(habitat.noDM, turkish ? 'Henüz özel sohbetin yok.' : 'You have no direct conversations yet.');
    assert.equal(habitat.newConversation, turkish ? 'Yeni özel mesaj' : 'New direct message');
    assert.ok(media_gallery.files && thread_list.title);
  }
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
  const compact = media(layout, '(max-width: 900px)');
  assert.match(compact, /\[data-habitat-member-heading\]:has\(> \[data-habitat-room-members\]\) \{\s*display: flex; align-items: center;[^}]*position: sticky;/);
  assert.match(compact, /\[data-habitat-member-heading\] > \.panel-title \{ flex: 1 1 auto; margin-block: 0;/);
  assert.match(layout, /\[data-habitat-room-members\]:has\(~ #search-panel\[data-search-view="mentions"\]\[style\*="flex"\]\) \{\s*display: none;/);
  const compactTheme = media(theme, '(max-width: 900px)');
  assert.match(compactTheme, /\[data-habitat-member-heading\]:has\(> \[data-habitat-room-members\]\) \.title-emoji \{ display: none;/);
  assert.match(compactTheme, /\[data-habitat-member-heading\] \[data-habitat-room-members\] > \[data-habitat-mark\] \{ width: 1\.25rem; height: 1\.25rem;/);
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

test('sidebar headings expose only their translated title and sort buttons have their own names', () => {
  const html = read('public/app.html');
  assert.match(html, /class="logo-sm" hidden aria-hidden="true"><\/span>/);
  for (const [id, title, key] of [
    ['channels-toggle', 'channels-heading-label', 'channels.arrange.button'],
    ['dm-toggle-header', 'dm-heading-label', 'channels.dm_sort'],
  ]) {
    const heading = html.match(new RegExp('<h5 [^>]*id="' + id + '"[^>]*>[\\s\\S]*?</h5>'))[0];
    assert.ok(heading.includes('aria-labelledby="' + title + '"'));
    assert.ok(heading.includes('id="' + title + '" class="section-label-text"'));
    assert.ok(heading.includes('data-i18n-aria-label="' + key + '"'));
    assert.match(heading, /<svg aria-hidden="true"[^>]+><path/);
    assert.doesNotMatch(heading, /⇅/);
  }
  assert.match(html, /id="manage-servers-add-btn"><span data-habitat-mark="plus" aria-hidden="true"><\/span><span data-i18n="app.sidebar.add_server"/);
});

test('the phone dialog grid, sheet controls and jump reserve fit the phone layout', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const block = css.slice(css.indexOf('/* The keyboard can cover fixed surfaces'), css.indexOf("/* A call's closing line"));
  assert.match(block, /@media \(max-width: 768px\)/);
  assert.match(block, /#habitat-channel-settings\.modal-overlay > \[role="dialog"\][^}]*grid-template: auto fit-content\(32%\) minmax\(0, 1fr\) \/ minmax\(0, 1fr\)/);
  assert.match(block, /dialog\[data-habitat-personal\]\[open\][^}]*--hb-phone-covered-bottom[^}]*--hb-phone-visible-height/);
  assert.match(block, /dialog\[data-habitat-personal\]::before, [^{]+\.call-ring::before[^}]*--hb-sheet-handle-height/);
  assert.match(block, /\[data-habitat-dm-media\]:not\(:fullscreen, :-webkit-full-screen\)[^}]*--hb-stage-bottom: 2\.75rem/);
  assert.match(block, /\[data-habitat-dm-call-resize\] \{[^}]*height: 2\.75rem/);
  assert.match(block, /\[data-voice-only\]\) > #typing-indicator \{ display: none/);
  assert.match(block, /#message-area \{ --hb-jump-height: 2\.75rem/);
  assert.match(block, /height: var\(--hb-picker-height\) !important; --picker-cell: 2\.75rem/);
  assert.match(block, /\.profile-popup\[data-habitat-sheet\]:not\(\.has-profile-theme\) \.profile-dm-btn[^}]*min-height: 2\.75rem/);
});

test('touch phone search fits its header between cutouts and wraps both parts of a suggestion', () => {
  const css = media(read('themes/habitat-grafit.theme.css'), '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /\[data-habitat-header-search\]:has\(#search-container[^{}]+\) \{\s*left: max\(\.5rem, env\(safe-area-inset-left\)\); right: max\(\.5rem, env\(safe-area-inset-right\)\)/);
  assert.match(css, /#search-filter-popover \{[^}]*box-sizing: border-box; width: 100%;[^}]*max-height: min\(20rem, calc\(var\(--hb-phone-visible-height[^}]*env\(safe-area-inset-bottom\)/);
  assert.match(css, /#search-filter-popover :is\(\.sfp-item > span, \.sfp-recent-item\) \{[^}]*white-space: normal; overflow-wrap: anywhere/);
});

test('phone sheets clear the keyboard and small actions retain a full touch target', () => {
  const css = media(read('themes/habitat-grafit.theme.css'), '(max-width: 768px) and (pointer: coarse)');
  assert.match(css, /#habitat-notification-settings\[open\] \{[^}]*--hb-phone-covered-bottom[^}]*--hb-phone-visible-height/);
  assert.match(css, /#habitat-notification-settings\[open\]::before,[^{]*\.media-gallery-modal::before,[^{]*\.quick-switcher-box::before \{[^}]*--hb-sheet-handle-height/);
  assert.match(css, /\[data-habitat-sheet\]:where\([^{}]+\) \{[^}]*--hb-phone-covered-bottom[^}]*--hb-phone-visible-height/);
  for (const selector of ['[data-habitat-header-avatar]', '.dm-pip-header > button', '.settings-close-btn',
    '.system-action-row > button', '.sp-section-links button', '.quick-switcher-item', '.invite-ready', '#rac-save-btn', '[data-habitat-alone] > button']) {
    assert.ok(css.split('}').some(rule => rule.slice(0, rule.indexOf('{')).includes(selector) &&
      rule.includes('min-height: 2.75rem')), selector);
  }
});

test('the switcher and Settings each fit the keyboard viewport and retain a scrollable body', () => {
  const css = media(theme, '(max-width: 768px) and (pointer: coarse)');
  for (const surface of ['#quick-switcher-overlay', 'html[data-habitat-layout="compact"] #settings-modal']) {
    const bounds = css.split(surface + ' {').at(-1).split('}')[0];
    assert.match(bounds, /inset: auto 0 var\(--hb-phone-covered-bottom/);
    assert.match(bounds, /height: var\(--hb-phone-visible-height/);
  }
  assert.match(css, /#quick-switcher-overlay > \.quick-switcher-box \{[^}]*safe-area-inset-right[^}]*safe-area-inset-left[^}]*overflow-y: auto/);
  assert.match(css, /#settings-modal \.modal-settings \{ min-height: 0; height: 100%; max-height: 100%/);
});

test('a deselected touch rail bubble recovers its circle and face while keyboard focus keeps its highlight', () => {
  const css = media(theme, '(max-width: 768px) and (hover: none)');
  const idle = '.server-icon:is([aria-pressed="false"], .remote:not(.active)):not(:active, :focus-visible, :has(:focus-visible))';
  assert.ok(css.includes(idle + ':has(> .server-bubble-face) {\n    border-radius: 50%'));
  assert.ok(css.includes(idle + ' > .server-bubble-face {\n    opacity: 1'));
  assert.ok(css.includes(idle + ' > :is(svg, .server-icon-text) {\n    color: var(--text-primary)'));
});
