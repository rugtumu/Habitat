'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const defaults = ['react', 'reply', 'edit', 'quote', 'thread', 'copy-link', 'pin', 'archive', 'nsfw', 'delete'];
const legacy = ['react', 'reply', 'quote', 'thread', 'copy-link', 'pin', 'archive', 'nsfw', 'edit', 'delete'];
const orderKey = 'haven-toolbar-order';
const slotsKey = 'haven-toolbar-visible-slots';

const read = file => fs.readFileSync(path.join(__dirname, '../public/js/modules', file), 'utf8');

test('the picker and renderer take their order from one preference reader', () => {
  const appearance = read('app-appearance.js');
  const messages = read('app-messages.js');
  for (const source of [appearance, messages]) assert.match(source, /this\._toolbarPreferences\(\)/);
  const orderLiteral = JSON.stringify(defaults);
  const arrays = (appearance + messages).match(/\[(?:'[\w-]+'(?:,\s*)?)+\]/g);
  assert.equal(arrays.filter(a => JSON.stringify(JSON.parse(a.replaceAll("'", '"'))) === orderLiteral).length, 1);
});

function setup(order, slots, translate = key => key) {
  const stored = new Map();
  const writes = [];
  if (order) stored.set(orderKey, JSON.stringify(order));
  if (slots) stored.set(slotsKey, slots);
  const document = makeDocument();
  document.documentElement = document.createElement('html');
  document.querySelectorAll = selector => document.body.querySelectorAll(selector);
  for (const id of ['toolbar-icon-picker', 'toolbar-visible-slots', 'toolbar-order-list', 'toolbar-order-reset-btn']) {
    const node = document.createElement('div');
    node.id = id;
    document.body.appendChild(node);
  }
  const localStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem(key, value) { writes.push(key); stored.set(key, value); },
  };
  const app = {};
  for (const file of ['app-appearance.js', 'app-messages.js', 'app-message-nsfw.js', 'app-message-highlights.js']) {
    const source = read(file);
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
      { localStorage, document, window: {}, t: translate }));
  }
  app._setupToolbarIconPicker();
  return { app, stored, writes, document };
}

test('opening the picker resolves saved preferences without writing either key', () => {
  const custom = [...defaults].reverse();
  for (const [order, slots, expected] of [
    [undefined, undefined, defaults], [legacy, undefined, defaults], [legacy, '3', defaults],
    [legacy, '4', legacy], [custom, '3', custom],
  ]) {
    const { app, document, writes } = setup(order, slots);
    assert.deepEqual([...app._toolbarPreferences().order], expected);
    const rows = document.getElementById('toolbar-order-list').children;
    assert.deepEqual(rows.map(row => row.innerHTML.match(/data-key="([^"]+)"/)[1]), expected);
    assert.deepEqual(writes, []);
  }
});

test('changing slots preserves the displayed migrated order, and reorder and reset persist', () => {
  const { app, document, stored } = setup(legacy, '3');
  const slider = document.getElementById('toolbar-visible-slots');
  slider.value = '5';
  slider.dispatch('change');
  assert.equal(stored.get(slotsKey), '5');
  assert.deepEqual([...app._toolbarPreferences().order], defaults);
  const list = document.getElementById('toolbar-order-list');
  list.dispatch('click', { target: { closest: () => ({ dataset: { key: 'edit', dir: 'up' } }) } });
  assert.deepEqual(JSON.parse(stored.get(orderKey)).slice(0, 3), ['react', 'edit', 'reply']);
  document.getElementById('toolbar-order-reset-btn').dispatch('click');
  assert.deepEqual(JSON.parse(stored.get(orderKey)), defaults);
  assert.equal(stored.get(slotsKey), '5', 'the existing reset button resets the order');
});

test('explicitly saving three slots preserves the legacy order in the picker and renderer', () => {
  const { app, document } = setup(legacy, '4');
  const slider = document.getElementById('toolbar-visible-slots');
  slider.value = '3';
  // The fixture keeps children when innerHTML is cleared, so inspect the latest redraw.
  slider.dispatch('change');
  const rows = document.getElementById('toolbar-order-list').children.slice(-defaults.length);
  assert.deepEqual(rows.map(row => row.innerHTML.match(/data-key="([^"]+)"/)[1]), legacy);
  assert.deepEqual([...app._toolbarPreferences().order], legacy);
});

test('moving Edit back to its old position is an explicit choice even with three slots', () => {
  const { app, document, writes } = setup(legacy, '3');
  const list = document.getElementById('toolbar-order-list');
  for (let position = defaults.indexOf('edit'); position < legacy.indexOf('edit'); position++) {
    list.dispatch('click', { target: { closest: () => ({ dataset: { key: 'edit', dir: 'down' } }) } });
  }
  assert.deepEqual([...app._toolbarPreferences().order], legacy);
  assert.equal(writes.filter(key => key === 'haven-toolbar-migrated').length, 1);
});

test('message markup and picker share the order, reserving unavailable default slots only', () => {
  const custom = ['edit', 'quote', 'reply', 'react', ...defaults.slice(4)];
  for (const [order, author, visible, overflow] of [
    [legacy, 2, ['react', 'reply'], ['quote', 'thread']],
    [undefined, 1, ['react', 'reply', 'edit'], ['quote', 'thread', 'nsfw', 'delete']],
    [custom, 2, ['quote', 'reply', 'react'], ['thread']],
  ]) {
    const { app } = setup(order, '3');
    Object.assign(app, {
      user: { id: 1 }, _isImageUrl: () => false, _highlightGroups: () => true, _groupsWithPrevious: () => true,
      _renderReactions: () => '', _renderAttachmentTags: () => '', _selfDestructHtml: () => '', _silentTagHtml: () => '',
      _hasPerm: () => false, _canModerate: () => false, _stampGroupSource() {}, _fmtTime: () => '',
      _formatContent: () => '', _roleMenuText: () => '', _messageNsfwToolbarHtml: () => '<button data-action="nsfw"></button>',
    });
    const msg = app._createMessageEl({ user_id: author, username: 'member', content: 'hello' }, {});
    const toolbar = parseHtml(msg.innerHTML).find(node => node.attrs?.class === 'msg-toolbar');
    const [group, more] = toolbar.children;
    const keys = nodes => nodes.map(n => n.attrs['data-action']);
    assert.deepEqual(keys(group.children.filter(n => n.attrs.class !== 'msg-shift-delete')), visible);
    assert.equal(more.children[0].attrs.class, 'msg-toolbar-more-btn');
    assert.deepEqual(keys(more.children[1].children), overflow);
  }
});

// The old pair emitter and its drawings, shared by the full and compact row templates.
function referenceIcons() {
  const iconPair = (emoji, monoSvg) => `<span class="tb-icon tb-icon-emoji" aria-hidden="true">${emoji}</span><span class="tb-icon tb-icon-mono" aria-hidden="true">${monoSvg}</span>`;
  return {
    'react': iconPair('😀', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-width="1.8"></circle><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8" stroke-width="1.8" stroke-linecap="round"></path><circle cx="9.2" cy="10.2" r="1" fill="currentColor" stroke="none"></circle><circle cx="14.8" cy="10.2" r="1" fill="currentColor" stroke="none"></circle></svg>'),
    'reply': iconPair('↩️', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8L4 12L10 16" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><path d="M20 12H5" stroke-width="1.8" stroke-linecap="round"></path></svg>'),
    'quote': iconPair('💬', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7H5v6h4l-2 4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><path d="M19 7h-4v6h4l-2 4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>'),
    'thread': iconPair('🧵', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9h8" stroke-width="1.8" stroke-linecap="round"></path><path d="M8 13h6" stroke-width="1.8" stroke-linecap="round"></path><path d="M6 6h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8l-4 3v-3H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" stroke-width="1.8" stroke-linejoin="round"></path></svg>'),
    'pin': iconPair('📌', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8l-2 5v4l2 2H8l2-2V9L8 4z" stroke-width="1.8" stroke-linejoin="round"></path><path d="M12 15v5" stroke-width="1.8" stroke-linecap="round"></path></svg>'),
    'archive': iconPair('🛡️', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16v11H4z" stroke-width="1.8" stroke-linejoin="round"></path><path d="M9 11h6" stroke-width="1.8" stroke-linecap="round"></path><path d="M3 7l2-3h14l2 3" stroke-width="1.8" stroke-linejoin="round"></path></svg>'),
    'edit': iconPair('✏️', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4.5-1 9-9-3.5-3.5-9 9L4 20z" stroke-width="1.8" stroke-linejoin="round"></path><path d="M13.5 6.5l3.5 3.5" stroke-width="1.8" stroke-linecap="round"></path></svg>'),
    'delete': iconPair('🗑️', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14" stroke-width="1.8" stroke-linecap="round"></path><path d="M9 7V5h6v2" stroke-width="1.8" stroke-linecap="round"></path><path d="M7 7l1 12h8l1-12" stroke-width="1.8" stroke-linejoin="round"></path></svg>'),
    'copy-link': iconPair('🔗', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>'),
    'more': iconPair('⋯', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none"></circle></svg>'),
    'nsfw': iconPair('🔞', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" stroke-width="1.8" stroke-linejoin="round"></path><circle cx="12" cy="12" r="2.5" stroke-width="1.8"></circle><path d="M4 4l16 16" stroke-width="1.8" stroke-linecap="round"></path></svg>'),
  };
}

test('full and compact markup equals the visible part of the old toolbar across roles and message states', () => {
  for (const lang of ['en', 'de', 'ja']) {
    const strings = require('../public/locales/' + lang + '.json');
    const { app, document } = setup(null, '3', key => key.split('.').reduce((v, k) => v?.[k], strings) || key);
    const create = document.createElement;
    document.createElement = name => {
      const el = create(name);
      el.style.setProperty = () => {};
      return el;
    };
    document.documentElement.style.setProperty = () => {};
    Object.assign(app, { user: { id: 1 }, _nicknames: {}, serverSettings: {}, _isImageUrl: () => false,
      _highlightGroups: () => true, _groupsWithPrevious: () => true, _canShareChannelLink: () => true,
      _renderReactions: () => '', _selfDestructHtml: () => '', _silentTagHtml: () => '', _fmtTime: () => '',
      _stampGroupSource() {}, _formatContent: () => '', _roleMenuText: () => '', _getUserColor: () => '',
      _escapeHtml: String, _memberById: () => null, _getNickname: (_, name) => name,
      _birthdayMarkHtml: () => '', _avatarWithBorder: html => html, _timeAttr: () => '', _formatTime: () => '',
      _safeColor: () => '', _hasPerm: () => false, _canModerate: () => false });
    const original = Object.create(app);
    original._messageToolbarIcons = referenceIcons;
    for (const mode of [undefined, 'mono', 'emoji', 'color']) {
      document.documentElement.dataset.toolbaricons = mode;
      const invisible = ['emoji', 'color'].includes(mode)
        ? /<span class="tb-icon tb-icon-mono"[^>]*>.*?<\/svg><\/span>/gs
        : /<span class="tb-icon tb-icon-emoji"[^>]*>[^<]*<\/span>/g;
      for (const isAdmin of [false, true]) for (const user_id of [1, 2]) {
        app.user.isAdmin = isAdmin;
        for (const prev of [null, {}]) for (let state = 0; state < 16; state++) {
          const msg = { id: 3, username: 'owner', user_id, content: 'hello', pinned: !!(state & 1),
            is_archived: !!(state & 2), nsfw: !!(state & 4), highlight: (state & 8) ? { role: 'Staff' } : null };
          // The fixture records innerHTML; the real highlight method adds its independent row mark.
          const old = original._createMessageEl(msg, prev);
          const row = app._createMessageEl(msg, prev);
          assert.equal(row.innerHTML, old.innerHTML.replace(invisible, ''));
          assert.equal(row.dataset.highlighted, old.dataset.highlighted);
          assert.equal(row.dataset.nsfw, old.dataset.nsfw);
          if (isAdmin) {
            assert.ok(row.innerHTML.includes('data-action="' + (msg.pinned ? 'unpin' : 'pin') + '"'));
            assert.ok(row.innerHTML.includes('data-action="' + (msg.is_archived ? 'unarchive' : 'archive') + '"'));
          }
        }
      }
    }
  }
});

test('icon picker changes mounted main and DM buttons, including state aliases and a swapped glyph', () => {
  const { app, document } = setup();
  const mounted = ['pin', 'unpin', 'archive', 'unarchive', 'unnsfw', 'nsfw', 'delete', null].map(action => {
    const icon = { outerHTML: '<span class="tb-icon tb-icon-emoji"><i class="haven-glyph"></i></span>' };
    return { dataset: { action }, icon, querySelector: () => icon };
  });
  document.querySelectorAll = selector => {
    assert.equal(selector, '.msg-toolbar button');
    return mounted;
  };
  const picker = document.getElementById('toolbar-icon-picker');
  for (const mode of ['emoji', 'mono']) {
    picker.dispatch('click', { target: { closest: () => ({ dataset: { toolbaricons: mode } }) } });
    const icons = app._messageToolbarIcons();
    assert.deepEqual(mounted.map(btn => btn.icon.outerHTML),
      ['pin', 'pin', 'archive', 'archive', 'nsfw', 'nsfw', 'delete', 'more'].map(key => icons[key]));
  }
});
