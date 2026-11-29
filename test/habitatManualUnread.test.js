'use strict';

// Mark as unread keeps a reminder in this tab. These cover where that reminder
// ends (the pop-out), what still reaches the server while it is active, and how
// a reload adds the server's newer count to it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

function storage(seed = {}) {
  const entries = new Map(Object.entries(seed));
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
  };
}

function page(sessionStorage) {
  const document = makeDocument();
  for (const id of ['channel-list', 'dm-list', 'dm-unread-badge']) {
    const node = document.createElement('div');
    node.id = id;
    Object.defineProperty(node, 'innerHTML', { set() { node.replaceChildren(); } });
    document.body.appendChild(node);
  }
  const list = document.getElementById('dm-list');
  document.querySelector = selector => list.children.find(row => selector === `.channel-item[data-code="${row.dataset.code}"]`);
  const create = document.createElement;
  document.createElement = tag => {
    const el = create(tag);
    const query = el.querySelector.bind(el);
    el.querySelector = s => query(s.startsWith('.channel-badge:not(') ? '.channel-badge' : s);
    return el;
  };
  const window = { location: { search: '' } };
  const globals = { document, localStorage: storage(), sessionStorage, t: key => key, URLSearchParams, window,
    setTimeout() {}, clearTimeout() {}, console };
  const app = {};
  const files = ['app-channels.js', 'app-channel-context.js', 'app-channel-unread.js', 'app-socket-channels.js',
    'app-message-actions.js', 'app-pip-panels.js'];
  for (const file of files) {
    const source = fs.readFileSync(path.join(__dirname, '../public/js/modules', file), 'utf8')
      .replace(/^import .*;$/gm, '');
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'), globals, { filename: file }));
  }
  const events = new Map();
  const sent = [];
  Object.assign(app, {
    user: { id: 7, username: 'sam' }, channels: [], unreadCounts: {}, _dmPublicKeys: { 5: {} },
    socket: { emit: (...args) => sent.push(args), on: (name, action) => events.set(name, action) },
    _collectChannelCodeRotations: () => [], _persistChannelCodeMap() {}, _dmSnapshotState() {}, _restoreConversation() {},
    _applyPersonalChannelOrder: rows => rows, _applyPersonalCategoryOrder: rows => rows,
    _orderDms: rows => rows, _splitPinnedDms: rows => ({ pinned: [], rest: rows }), _dmSortMode: () => 'alpha',
    _getNickname: (_, name) => name, _groupName: () => 'Friends', _escapeHtml: name => name, _hasPerm: () => false,
    _setupChannelDragDrop() {}, _setupDmDragDrop() {}, _setupPersonalChannelOrder() {}, _decorateArrangeMode() {},
    _updateNestedIndicators() {}, _updateChannelVoiceIndicators() {}, _updateTabTitle() {}, _updateDesktopBadge() {},
    _decryptMessages() {}, switchChannel() {},
  });
  app._listenChannelsAndMessages();
  return {
    app, sent,
    snapshot(latestMessageId, unreadCount) {
      events.get('channels-list')([{ id: 12, code: 'dm', is_dm: 1, is_group: 0,
        dm_target: { id: 5, username: 'Ada' }, latestMessageId, unreadCount }]);
    },
    deliver(id) {
      return events.get('new-message')({ channelCode: 'dm', message: { id, user_id: 5, content: 'Hello', silent: true } });
    },
    badge: () => list.querySelector('.dm-item')?.querySelector('.channel-badge')?.textContent ?? '',
  };
}

const reminder = (count = 3) => storage({ habitat_unread_from_7: JSON.stringify({ dm: { first: 30, count } }) });

test('a restored reminder adds the newer server count instead of taking the larger one', () => {
  const client = page(reminder(3));
  client.snapshot(45, 5);
  assert.equal(client.app.unreadCounts.dm, 8);
  assert.equal(client.badge(), '8');
  // Later snapshots in the same page do not add the reminder again.
  client.snapshot(45, 5);
  assert.equal(client.app.unreadCounts.dm, 8);
});

test('reading a marked DM in the pop-out ends the reminder, on opening and for each live message', async () => {
  const client = page(reminder(3));
  client.snapshot(45, 0);
  assert.equal(client.badge(), '3');
  client.app.currentChannel = 'room';
  client.app._openDMPiP('dm');
  assert.equal(client.app._manualUnreadPositions().dm, undefined);
  assert.equal(client.app.unreadCounts.dm, 0);
  assert.equal(client.badge(), '');

  const live = page(reminder(3));
  live.snapshot(45, 0);
  Object.assign(live.app, { currentChannel: 'room', _activeDMPip: 'dm', notifications: { play() {} },
    _notifyBlockedByMutes: () => true, _mentionsMyRole: () => false, _appendDMPiPMessage() {} });
  await live.deliver(46);
  assert.equal(live.app._manualUnreadPositions().dm, undefined);
  assert.equal(live.app.unreadCounts.dm, 0);
  assert.equal(live.badge(), '');
  assert.ok(live.sent.some(([event, data]) => event === 'mark-read' && data.code === 'dm' && data.messageId === 46));
});

test('arrivals on top of an active reminder are acknowledged once while the reminder stays', () => {
  const client = page(reminder(3));
  client.snapshot(45, 0);
  Object.assign(client.app, { currentChannel: 'dm', _coupledToBottom: true });
  client.app.channels[0].latestMessageId = 47;
  client.app.unreadCounts.dm = 5;
  client.app._clearSeenUnread();
  assert.deepEqual(JSON.parse(JSON.stringify(client.sent.filter(([event]) => event === 'mark-read'))),
    [['mark-read', { code: 'dm', messageId: 47 }]]);
  assert.equal(client.app.unreadCounts.dm, 3, 'the reminder keeps its own count');
  assert.equal(client.app._manualUnreadPositions().dm.count, 3);
  client.app._clearSeenUnread();
  assert.equal(client.sent.filter(([event]) => event === 'mark-read').length, 1, 'clicks do not acknowledge it again');
});
