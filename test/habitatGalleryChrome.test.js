'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const gallery = read('public/js/modules/app-media-gallery.js');
const markup = read('public/app.html');
const theme = read('themes/habitat-grafit.theme.css');
const types = [...markup.matchAll(/class="media-tab(?: active)?" data-tab="(\w+)"/g)].map(match => match[1]);

function fixture(dir = 'ltr') {
  const document = makeDocument();
  document.documentElement = { dir };
  function element(id, parent = document.body, tag = 'div') {
    const el = document.createElement(tag);
    el.id = id;
    parent.appendChild(el);
    return el;
  }
  const modal = element('media-gallery-modal');
  const heading = element('', modal, 'h3');
  heading.setAttribute('data-i18n', 'media_gallery.title');
  const body = element('media-gallery-body', modal);
  const opener = element('gallery-toggle-btn', document.body, 'button');
  const tabs = types.map(type => {
    const tab = element('', modal, 'button');
    tab.dataset.tab = type;
    element('', tab, 'span').setAttribute('data-i18n', 'media_gallery.' + type);
    element('media-count-' + type, tab, 'span');
    tab.click = () => tab.dispatch('click');
    return tab;
  });
  document.querySelectorAll = selector => selector === '#media-gallery-modal .media-tab' ? tabs : [];
  const app = vm.runInNewContext(gallery.replace('export default', 'globalThis.gallery ='), { document, clearTimeout, t: key => key });
  const renderTab = app._renderMediaGalleryTab.bind(app);
  const draws = [];
  Object.assign(app, {
    currentChannel: 'town', _requestChannelList() {}, _applyMediaTileSize() {}, _refreshMediaGalleryToolbar() {},
    _renderMediaGalleryTab(tab) { draws.push([tab, this._mediaGallerySelected.size]); },
  });
  app._bindMediaGallery();
  opener.dispatch('click');
  return { tabs, body, app, draws, document, opener, renderTab };
}

test('gallery tab changes clear the preceding selection before rendering and name the displayed panel', () => {
  const { tabs, body, app, draws, opener } = fixture();
  const check = active => {
    assert.deepEqual(tabs.filter(t => t.tabIndex === 0), [active]);
    assert.deepEqual(tabs.filter(t => t.getAttribute('aria-selected') === 'true'), [active]);
    assert.deepEqual(tabs.filter(t => t.classList.contains('active')), [active]);
    assert.equal(active.getAttribute('aria-controls'), body.id);
    assert.equal(body.getAttribute('aria-labelledby'), active.id);
    assert.equal(body.getAttribute('role'), 'tabpanel');
    assert.equal(body.dataset.tab, active.dataset.tab);
    assert.equal(active.getAttribute('aria-labelledby'), active.children.map(n => n.id).join(' '));
  };
  check(tabs[0]);
  app._mediaGalleryData = {};
  app._mediaGallerySelected = new Map([['shared upload', true]]);
  tabs[3].click();
  check(tabs[3]);
  assert.deepEqual(draws, [['files', 0]]);
  app._mediaGallerySelected.set('previous channel file', true);
  app._mediaGallerySelectMode = true;
  app._mediaTagFilter = ['invoices'];
  app.currentChannel = 'next town';
  app._requestChannelList = () => {
    assert.equal(app._mediaGallerySelected.size, 0);
    assert.equal(app._mediaGallerySelectMode, false);
    assert.equal(app._mediaTagFilter.length, 0);
  };
  opener.dispatch('click');
  check(tabs[0]);
});

test('gallery tab arrows wrap in reading order and Home and End activate the edge tabs', () => {
  for (const dir of ['ltr', 'rtl']) {
    const { tabs, document, body } = fixture(dir);
    const step = (from, key, to) => {
      assert.ok(tabs[from].dispatch('keydown', { key }).defaultPrevented);
      assert.equal(document.activeElement, tabs[to]);
      assert.equal(body.dataset.tab, tabs[to].dataset.tab);
    };
    step(0, dir === 'ltr' ? 'ArrowLeft' : 'ArrowRight', 4);
    step(4, dir === 'ltr' ? 'ArrowRight' : 'ArrowLeft', 0);
    step(0, 'End', 4);
    step(4, 'Home', 0);
    assert.equal(tabs[0].dispatch('keydown', { key: 'Tab' }).defaultPrevented, false);
  }
});

test('the gallery is named by its heading and its Jump buttons by the message action', () => {
  const { document, body, app, renderTab } = fixture();
  const modal = document.getElementById('media-gallery-modal');
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(document.getElementById(modal.getAttribute('aria-labelledby')).getAttribute('data-i18n'), 'media_gallery.title');
  for (const tab of types) {
    app._mediaGalleryData = { [tab]: [{ message_id: 7, url: '/uploads/record' }] };
    renderTab(tab);
    const markup = body.innerHTML.match(/<button[^>]*data-action="jump"[^>]*>/)[0];
    assert.equal(parseHtml(markup)[0].attrs['aria-label'], 'app.actions.jump_to_message');
  }
});

test('each media type uses a Grafit drawing and cards fit the panel at narrow widths', () => {
  assert.deepEqual(types, ['photos', 'videos', 'audios', 'files', 'links']);
  for (const [index, icon] of ['image', 'camera', 'music', 'paperclip', 'link'].entries()) {
    assert.ok(theme.includes(`[data-tab="${types[index]}"] { --gallery-icon: var(--hb-icon-${icon})`));
  }
  assert.match(theme, /#media-gallery-modal :is\(\.media-tab,[^)]+\) > \.haven-glyph \{ display: none/);
  assert.match(theme, /#media-gallery-body \.media-list \{[^}]*grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 18rem\), 1fr\)\)/);
  assert.match(theme, /@media \(hover: hover\) and \(pointer: fine\) \{\s*#media-gallery-body \.media-list-item:not\(:hover, :focus-within\) \.media-list-jump \{ opacity: 0/);
});
