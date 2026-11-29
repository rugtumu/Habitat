'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

function storage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
  };
}

// Each page has its own socket and unread counts. Reloads and account changes
// share only the local storage, just as two sign-ins on one browser would.
function page(localStorage, userId = 7, { totals = false } = {}) {
  const document = makeDocument();
  for (const id of ['channel-list', 'dm-list', 'dm-unread-badge']) {
    const node = document.createElement('div');
    node.id = id;
    Object.defineProperty(node, 'innerHTML', { set() { node.replaceChildren(); } });
    document.body.appendChild(node);
  }
  const list = document.getElementById('dm-list');
  document.querySelector = selector => list.children.find(row => selector === `.channel-item[data-code="${row.dataset.code}"]`);
  // The fixture supports simple selectors. DM badges have neither of the
  // optional bubble and thread classes excluded by the incremental updater.
  const create = document.createElement;
  document.createElement = tag => {
    const el = create(tag);
    const query = el.querySelector.bind(el);
    el.querySelector = s => query(s.startsWith('.channel-badge:not(') ? '.channel-badge' : s);
    return el;
  };
  const window = { location: { search: '' } };
  const globals = { document, localStorage, t: key => key, URLSearchParams, window, setTimeout() {}, clearTimeout() {} };
  const app = {};
  for (const file of ['app-channels.js', 'app-channel-context.js', 'app-channel-unread.js', 'app-socket-channels.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../public/js/modules', file), 'utf8');
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'), globals, { filename: file }));
  }
  const events = new Map();
  Object.assign(app, {
    user: { id: userId, username: 'sam' }, channels: [], unreadCounts: {}, _dmPublicKeys: { 5: {} },
    socket: { emit() {}, on: (name, action) => events.set(name, action) },
    _collectChannelCodeRotations: () => [], _persistChannelCodeMap() {}, _dmSnapshotState() {}, _restoreConversation() {},
    _applyPersonalChannelOrder: rows => rows, _applyPersonalCategoryOrder: rows => rows,
    _orderDms: rows => rows, _splitPinnedDms: rows => ({ pinned: [], rest: rows }), _dmSortMode: () => 'alpha',
    _getNickname: (_, name) => name, _groupName: () => 'Friends', _escapeHtml: name => name, _hasPerm: () => false,
    _setupChannelDragDrop() {}, _setupDmDragDrop() {}, _setupPersonalChannelOrder() {}, _decorateArrangeMode() {},
    _updateNestedIndicators() {}, _updateChannelVoiceIndicators() {}, _updateTabTitle() {}, _updateDesktopBadge() {},
    _decryptMessages() {},
  });
  if (totals) {
    const unread = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-channel-unread.js'), 'utf8')
      .replace('export default {', '({').replace(/};\s*$/, '})'), globals);
    Object.assign(app, { _updateTabTitle: unread._updateTabTitle, _updateDesktopBadge: unread._updateDesktopBadge });
  }
  app._listenChannelsAndMessages();
  return {
    app, document, window,
    snapshot(latestMessageId, unreadCount, isGroup = false, code = 'dm') {
      events.get('channels-list')([{ id: 12, code, is_dm: 1, is_group: Number(isGroup),
        dm_target: isGroup ? null : { id: 5, username: 'Ada' }, latestMessageId, unreadCount }]);
    },
    deliver(id, senderId = 5, silent = true) {
      return events.get('new-message')({ channelCode: 'dm', message: { id, user_id: senderId, content: 'Hello', silent } });
    },
    history(id) {
      return events.get('message-history')({ channelCode: 'dm', messages: [{ id }] });
    },
    close() {
      app._setHiddenChannels([...app._getHiddenChannels(), 'dm']);
      app._renderChannels();
    },
    expect(visible, count) {
      const rows = list.querySelectorAll('.dm-item');
      assert.equal(rows.length, visible ? 1 : 0, 'DM rows in the sidebar');
      if (visible) assert.equal(rows[0].querySelector('.channel-badge')?.textContent ?? '', count ? String(count) : '', 'row badge');
      const badge = document.getElementById('dm-unread-badge');
      assert.equal(badge.style.display === 'none' ? '' : badge.textContent, count ? String(count) : '', 'Messages count');
    },
  };
}

test('reloading a closed unread DM requires a newer unread message and a second close records the new boundary', () => {
  const local = storage();
  let client = page(local);
  client.snapshot(40, 3);
  client.expect(true, 3);
  client.close();
  client.expect(false, 0);
  for (const id of [39, 40]) {
    client = page(local);
    client.snapshot(id, 3);
    client.expect(false, 0);
  }
  client = page(local);
  client.snapshot(41, 4);
  client.expect(true, 4);
  client.app.currentChannel = 'dm';
  client.app._coupledToBottom = true;
  client.app._clearSeenUnread();
  client.expect(true, 0);
  client = page(local);
  client.snapshot(41, 0);
  client.expect(true, 0);
  client.close();
  client = page(local);
  client.snapshot(41, 4);
  client.expect(false, 0);
  client.snapshot(42, 1);
  client.expect(true, 1);
});

test('a missed group DM during reconnect replaces the cached zero with its server count', () => {
  const client = page(storage());
  client.snapshot(40, 2, true);
  client.app._applyChannelRead('dm', 40);
  client.expect(true, 0);
  client.close();
  client.snapshot(42, 2, true);
  client.expect(true, 2);
});

test('an older snapshot between a live reveal and a second close cannot lower the close boundary', async () => {
  const local = storage();
  const client = page(local);
  client.snapshot(40, 0);
  client.close();
  await client.deliver(41);
  client.expect(true, 1);
  client.snapshot(40, 0);
  client.close();
  const next = page(local);
  next.snapshot(41, 1);
  next.expect(false, 0);
  next.snapshot(42, 2);
  next.expect(true, 2);
});

test('a muted closed DM stays out of the list and counts on live delivery and reload', async () => {
  const local = storage();
  local.setItem('haven_muted_channels', '["dm"]');
  let client = page(local);
  client.snapshot(0, 0);
  client.close();
  await client.deliver(10);
  client.expect(false, 0);
  client = page(local);
  client.snapshot(11, 2);
  client.expect(false, 0);
  local.setItem('haven_muted_channels', '[]');
  client.snapshot(11, 2);
  client.expect(false, 0);
  await client.deliver(12);
  client.expect(true, 1);
});

test('a message read on another device and the member’s own echo keep a closed DM closed', async () => {
  const client = page(storage());
  client.snapshot(40, 0);
  client.close();
  client.snapshot(41, 0);
  client.expect(false, 0);
  await client.deliver(42, client.app.user.id);
  client.expect(false, 0);
  await client.deliver(43);
  client.expect(true, 1);
});

test('a replayed live message cannot reopen a DM closed while decryption was pending', async () => {
  const local = storage();
  const client = page(local);
  client.snapshot(40, 0);
  client.close();
  await client.deliver(40);
  client.expect(false, 0);
  let finish;
  client.app._decryptMessages = () => new Promise(resolve => { finish = resolve; });
  const delivery = client.deliver(41);
  assert.equal(client.app._getHiddenChannels().includes('dm'), false, 'the new DM is visible while the message decrypts');
  client.close();
  finish();
  await delivery;
  client.expect(false, 0);
  const next = page(local);
  next.snapshot(41, 1);
  next.expect(false, 0);
  await next.deliver(42);
  next.expect(true, 2);
});

test('a delayed replay of a read message adds no unread to the next live DM', async () => {
  const client = page(storage());
  const notified = [];
  client.app.notifications = { play() {} };
  client.app._notifyBlockedByMutes = () => false;
  client.app._fireNativeNotification = message => notified.push(message.id);
  client.snapshot(40, 0);
  client.close();
  await client.deliver(40, 5, false);
  client.expect(false, 0);
  await client.deliver(41, 5, false);
  client.expect(true, 1);
  assert.deepEqual(notified, [41]);
});

test('two accounts in the same group DM each keep their own close decision', () => {
  const local = storage();
  const first = page(local, 7);
  first.snapshot(80, 1, true);
  first.close();
  const second = page(local, 8);
  second.snapshot(80, 0, true);
  second.expect(true, 0);
  second.snapshot(84, 2, true);
  second.close();
  const returning = page(local, 7);
  returning.snapshot(84, 2, true);
  returning.expect(true, 2);
  second.snapshot(84, 2, true);
  second.expect(false, 0);
});

test('the latest message in the open history sets the close boundary through a DM code rotation', () => {
  const local = storage();
  const first = page(local);
  first.snapshot(40, 0);
  first.app.currentChannel = 'dm';
  first.app._newestMsgId = 45;
  first.close();
  const returning = page(local);
  returning.snapshot(45, 5, false, 'rotated');
  returning.expect(false, 0);
  returning.snapshot(46, 6, false, 'rotated');
  returning.expect(true, 6);
});

test('closing a row after reading its pop-out remembers what the history request returned', async () => {
  const local = storage();
  const client = page(local);
  client.snapshot(40, 0);
  client.app._activeDMPip = 'dm';
  await client.history(45);
  client.app._activeDMPip = null;
  client.close();
  const next = page(local);
  next.snapshot(45, 2);
  next.expect(false, 0);
  next.snapshot(46, 3);
  next.expect(true, 3);
});

test('a legacy hidden DM uses the first snapshot as its close boundary and preserves hidden channels', () => {
  const local = storage();
  local.setItem('haven_hidden_channels', '["dm","room"]');
  let client = page(local);
  client.snapshot(40, 3);
  client.expect(false, 0);
  client = page(local);
  client.snapshot(40, 3);
  client.expect(false, 0);
  client.snapshot(41, 4);
  client.expect(true, 4);
  assert.ok(client.app._getHiddenChannels().includes('room'));
});

test('a closed unread DM leaves the tab title and desktop badge until a newer message reopens it', async () => {
  const local = storage();
  let client = page(local, 7, { totals: true });
  const badge = [];
  client.window.havenDesktop = { setUnreadBadge: lit => badge.push(lit) };
  client.snapshot(40, 3);
  assert.equal(client.document.title, '(3) Habitat');
  assert.equal(badge.at(-1), true);
  client.close();
  assert.equal(client.document.title, 'Habitat', 'closing refreshes the totals');
  assert.equal(badge.at(-1), false);
  // The server still counts the DM as unread; the boundary keeps it closed across a reload.
  client = page(local, 7, { totals: true });
  client.snapshot(40, 3);
  assert.equal(client.app.unreadCounts.dm, 3);
  assert.equal(client.document.title, 'Habitat');
  await client.deliver(41);
  client.expect(true, 4);
  client.app._updateTabTitle();
  assert.equal(client.document.title, '(4) Habitat', 'a reopened DM counts again');
});

test('the channel list restore row counts hidden channels only, never closed DMs', () => {
  // A closed DM comes back through the conversation search, as in Discord, not through a channel-list row.
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/js/modules/app-channels.js'), 'utf8');
  assert.match(src, /\.filter\(code => this\.channels\.some\(c => c\.code === code && !c\.is_dm && code !== this\.currentChannel\)\)/);
});
