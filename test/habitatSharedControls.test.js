'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const small = 'var(--hb-control-mark-sm)';
const regular = 'var(--hb-control-mark)';
const mark = 'var(--hb-button-mark)';

const rules = new Map();
const normalize = value => value.trim().replace(/\s+/g, ' ');
for (const [, selector, block] of theme.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const key = normalize(selector);
  const declarations = rules.get(key) || new Map();
  for (const [, name, value] of block.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)) {
    declarations.set(name, value.trim());
  }
  rules.set(key, declarations);
}

function expectRule(selector, expected) {
  const rule = rules.get(normalize(selector));
  assert.ok(rule, selector);
  for (const [property, value] of Object.entries(expected)) {
    assert.equal(rule.get(property), value, selector + ' ' + property);
  }
}

test('icon buttons, labelled small buttons and sidebar row actions size the drawing independently of its renderer', () => {
  expectRule(':root', { '--hb-control-mark-sm': '1rem', '--hb-control-mark': '1.25rem' });
  const app = ':where([data-haven-page="app"]) ';
  expectRule(app + '.icon-btn', { '--hb-button-box': '2rem', '--hb-button-mark': regular });
  expectRule(app + '.icon-btn.small', { '--hb-button-box': '1.5rem', '--hb-button-mark': small });
  expectRule('[data-habitat-row-action]', { width: '1.5rem', height: '1.5rem', '--hb-button-mark': small, gap: '0' });
  expectRule('[data-haven-page="app"] .icon-btn:where(:not(.thread-mentions-pill, '
    + '    [data-habitat-menu] *, [data-habitat-channel-menu] *, [data-habitat-tabs] *))',
    { width: 'var(--hb-button-box)', height: 'var(--hb-button-box)', gap: '0', padding: '0' });
  expectRule(app + '.btn-sm:where(:not([hidden]):has(> :is([data-habitat-mark], .haven-glyph, svg)))',
    { '--hb-button-mark': regular, display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', gap: '.5rem' });
  expectRule('[data-haven-page="app"] :is(.icon-btn, .btn-sm) > :is(.haven-glyph, svg)',
    { width: mark, height: mark, margin: '0', flex: 'none' });
  expectRule('[data-haven-page="app"] :is(.icon-btn, .btn-sm) > .haven-glyph', { 'font-size': mark, 'line-height': '1' });
  expectRule('[data-haven-page="app"] :is(.icon-btn, .btn-sm) > .haven-glyph::before',
    { display: 'block', width: '100%', height: '100%' });
  expectRule('[data-haven-page="app"] span[data-habitat-mark]', {
    width: 'var(--hb-button-mark, 1.125rem)', height: 'var(--hb-button-mark, 1.125rem)', 'font-size': '0',
  });
  expectRule(':root[data-large-targets="on"] .icon-btn.small', { '--hb-button-mark': regular });
  assert.match(theme, /@media \(pointer: coarse\)\s*\{\s*\[data-haven-page="app"\] \.icon-btn\.small \{ --hb-button-mark: var\(--hb-control-mark\)/);
  assert.doesNotMatch(theme, /\[data-habitat-dm-action\] > span \{[^}]*width:/);
});

test('camera, screen share and music headers keep the same two drawings and translated button names', () => {
  const html = read('public/app.html');
  for (const [id, mark] of [
    ['webcam-collapse-btn', 'minus'], ['webcam-close-btn', 'close'], ['screen-share-minimize', 'minus'],
    ['screen-share-close', 'close'], ['music-close-btn', 'minus'], ['music-stop-btn', 'close'],
  ]) {
    const button = html.match(new RegExp('<button id="' + id + '"[^>]*>[\\s\\S]*?</button>'))?.[0];
    assert.ok(button, id);
    assert.match(button, /class="icon-btn small"/);
    assert.match(button, /data-i18n-title="([^"]+)"[^>]*data-i18n-aria-label="\1"/);
    assert.ok(button.includes('<span data-habitat-mark="' + mark + '" aria-hidden="true">'), id);
  }
});

test('media and sound controls centre the mask even when the fallback text still occupies a layout item', () => {
  const centered = { 'align-items': 'center', 'justify-content': 'center', gap: '0' };
  expectRule('#media-gallery-modal .media-tab', { gap: '0' });
  expectRule('#media-gallery-modal .media-tab > :is([data-i18n], .media-tab-count)', { 'margin-inline-start': '.25rem' });
  expectRule('#media-gallery-modal :is(.media-tab, .media-list-icon, .media-grid-play, [data-action="jump"])::before',
    { width: regular, height: regular, flex: 'none' });
  expectRule('#media-gallery-body :is(.media-list-icon, .media-grid-play, [data-action="jump"])',
    { display: 'inline-flex', ...centered });
  expectRule('[data-haven-page="app"] #sound-modal .soundboard-btn .sb-hide-btn',
    { width: '1.5rem', height: '1.5rem', display: 'inline-flex', ...centered });
  expectRule('[data-haven-page="app"] #sound-modal .soundboard-btn .sb-hide-btn::before', { width: small, height: small });
  expectRule('#sound-modal .custom-sound-item .btn-xs', { '--hb-button-mark': regular });
  expectRule(':is(#custom-emojis-list, #stickers-list, #custom-sounds-list) .custom-sound-item .btn-xs',
    { display: 'grid', 'place-items': 'center', padding: '0' });
  expectRule('#music-queue-modal .music-queue-remove-btn', { '--hb-button-mark': regular, ...centered });
  expectRule('.image-lightbox .lightbox-bar button',
    { '--hb-button-mark': regular, width: '2.5rem', height: '2.5rem', display: 'inline-flex', ...centered });
  expectRule('.image-lightbox .lightbox-zoom-btn > svg', { width: regular, height: regular });
});

test('image and video toolbar drawings preserve translated names and all three actions', () => {
  const document = makeDocument();
  const media = vm.runInNewContext(read('public/js/modules/app-media.js').replace('export default', 'globalThis.media ='),
    { document, t: key => key });
  for (const id of ['image-lightbox', 'video-lightbox']) {
    const overlay = document.createElement('div');
    overlay.id = id;
    const clicked = [];
    const marks = ['external', 'download', 'close'];
    const labels = ['media_runtime.image.open_new_tab', 'platform.e2e.download_file', 'modals.common.close'];
    const bar = media._lightboxBar(overlay, ...marks.map(mark => () => clicked.push(mark)));
    assert.equal(bar.firstChild.id, id + '-name');
    const buttons = bar.querySelectorAll('button');
    assert.equal(buttons.length, 3);
    for (const [index, button] of buttons.entries()) {
      assert.equal(button.title, labels[index]);
      assert.equal(button.getAttribute('aria-label'), labels[index]);
      assert.equal(button.children.length, 1);
      assert.equal(button.firstChild.getAttribute('aria-hidden'), 'true');
      assert.equal(button.firstChild.getAttribute('data-habitat-mark'), marks[index]);
      button.dispatch('click');
    }
    assert.deepEqual(clicked, marks);
  }
});
