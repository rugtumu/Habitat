'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

function client(names, document, globals = {}) {
  const app = { user: { id: 1, username: 'me' }, _nicknames: {}, channelMembers: [], channels: [] };
  const context = { document, window: {}, localStorage: { getItem: () => null }, t: k => k,
    Date, Intl, console, ...globals };
  for (const name of names) {
    const src = fs.readFileSync(path.join(__dirname, '../public/js/modules', 'app-' + name + '.js'), 'utf8');
    Object.assign(app, vm.runInNewContext(src.replace('export default {', 'const methods = {') + '\nmethods', { ...context }));
  }
  return app;
}

test('late members repair mentions in live history and preserve intervening arrivals, updates and covers', () => {
  const doc = makeDocument();
  const rows = [];
  doc.querySelectorAll = selector => {
    assert.equal(selector, '#messages > [data-raw-content*="@"]');
    return rows.filter(row => row.dataset.rawContent.includes('@'));
  };
  const app = client(['messages', 'message-content', 'utilities', 'context', 'socket-events'], doc);
  const listeners = new Map();
  Object.assign(app, { currentChannel: 'room', socket: { on: (name, fn) => listeners.set(name, fn) },
    _roleMenuText: (_, text) => text, _isDmContainer: () => false,
    _fetchLinkPreviews() {}, _setupVideos() {}, _decryptE2EImages() {}, _decryptE2EFiles() {},
    _escapeHtml: s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    _renderMessages(batch) { rows.length = 0; batch.forEach(m => append(m.id, m.content)); },
    _syncBirthdayMarks() { this.birthdays = true; },
  });
  app._listenFeatureEvents();
  const reply = code => listeners.get('channel-members')({ channelCode: code,
    members: [{ id: 7, username: 'Aylin K', loginName: 'aylin' }] });
  function append(id, raw) {
    const row = doc.createElement('li');
    row.dataset.msgId = String(id);
    row.dataset.rawContent = raw;
    const body = doc.createElement('div');
    body.prepend = () => {};
    body.className = 'message-content';
    body.innerHTML = app._formatContent(raw);
    row.appendChild(body);
    rows.push(row);
    return body;
  }
  const plain = append(11, 'hello');
  const initial = append(12, '@aylin');
  app._lastRenderedMessages = [{ id: 11, content: 'hello' }, { id: 12, content: '@aylin' }];
  const latest = append(13, 'new: **@aylin** and `@aylin`');
  const burned = append(14, '@aylin');
  rows[3].classList.add('message-burned');
  burned.innerHTML = 'burned';
  // A late edit has already updated the source on the live row.
  rows[1].dataset.rawContent = '@aylin edited';
  reply('previous-room');
  assert.equal(initial.innerHTML, '@aylin');
  reply('room');
  assert.deepEqual(rows.map(row => row.dataset.msgId), ['11', '12', '13', '14']);
  assert.equal(plain.innerHTML, 'hello');
  assert.equal(initial.innerHTML, '<span class="mention" data-mention-user="7">@Aylin K</span> edited');
  assert.equal(latest.innerHTML, app._formatContent(rows[2].dataset.rawContent));
  assert.match(latest.innerHTML, /<strong><span class="mention"/);
  assert.equal(burned.innerHTML, 'burned');
  assert.equal(app.birthdays, true);
  app.currentChannel = 'next';
  listeners.get('channel-members')({ channelCode: 'next', members: [{ id: 8, username: 'Different', loginName: 'aylin' }] });
  assert.match(initial.innerHTML, /data-mention-user="8">@Different/);
  app.currentChannel = 'room';
  rows.length = 0;
  app.channelMembers = [];
  const only = append(20, 'plain');
  app._lastRenderedMessages = [{ id: 20, content: 'plain' }];
  reply('room');
  assert.equal(rows[0].firstChild, only, 'a page without mentions is never replayed');
});

test('the feed tracks visible personal mentions on build, edit, purge and late role lookup', async () => {
  const doc = makeDocument();
  doc.documentElement = doc.createElement('html');
  const createElement = doc.createElement;
  doc.createElement = tag => Object.assign(createElement(tag), {
    localName: tag, matches(selectors) { return selectors.split(', ').some(selector => this._matches(selector)); },
  });
  const app = client(['messages', 'message-content', 'utilities', 'context', 'appearance', 'socket-events', 'message-nsfw'], doc,
    { HavenE2E: { isEncrypted: () => false } });
  const events = new Map();
  const role = { id: 4, name: 'Hosts' };
  const rows = [];
  Object.assign(app, { currentChannel: 'room', serverSettings: {}, _mentionableRoles: [role],
    socket: { on: (name, fn) => events.set(name, fn), emit: (_, __, reply) => reply({ roles: [role] }) },
    _escapeHtml: s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    _groupsWithPrevious: () => true, _highlightGroups: () => true, _stampGroupSource() {},
    _silentTagHtml: () => '', _hasPerm: () => false, _canModerate: () => false,
    _roleMenuText: (_, text) => text, _avatarWithBorder: html => html, _birthdayMarkHtml: () => '',
    _lazySrcAttr: src => src,
    _fmtTime: () => '', _fmtDateTime: () => '', _formatTime: () => '', _timeAttr: () => '',
    _getUserColor: () => '', _getNickname: (_, n) => n, _isDmContainer: () => false,
    _fetchLinkPreviews() {}, _setupVideos() {}, _decryptE2EImages() {}, _decryptE2EFiles() {},
  });
  app.user.roles = [role];
  function build(content, prev = null, extra = {}) {
    const row = app._createMessageEl({ id: rows.length + 10, user_id: 2, username: 'Ada', content, ...extra }, prev);
    const body = doc.createElement('div');
    body.className = 'message-content';
    body.prepend = () => {};
    row.appendChild(body);
    rows.push(row);
    return row;
  }
  for (const prev of [null, {}]) {
    for (const content of ['@me', '@Hosts', '@here', '@everyone', '> quoted @me\nhello @Hosts', '@me\n/uploads/p.png']) {
      assert.equal(build(content, prev).dataset.mentionsMe, 'body', content);
    }
    for (const content of ['plain mention-self', '@unknown', '> @everyone\n> @me', '`@me`', '```@here```']) {
      assert.equal(build(content, prev).dataset.mentionsMe, undefined, content);
    }
  }
  const reply = { replyContext: { id: 7, user_id: 1, username: 'me', content: 'earlier' } };
  const replyRow = build('plain', null, reply);
  assert.equal(replyRow.dataset.mentionsMe, 'reply');
  assert.equal(build('plain', null, { ...reply, user_id: 1 }).dataset.mentionsMe, undefined);

  app._listenMessageChanges();
  const edited = build('plain');
  doc.querySelectorAll = () => [replyRow, edited];
  const edit = content => events.get('message-edited')({ channelCode: 'room', messageId: 10, content });
  await edit('@everyone');
  assert.equal(edited.dataset.mentionsMe, 'body');
  await edit('> @everyone');
  assert.equal(edited.dataset.mentionsMe, undefined);
  assert.equal(replyRow.dataset.mentionsMe, 'reply');
  await edit('@me');
  events.get('user-messages-purged')({ channelCode: 'room', userId: 2, placeholder: 'removed' });
  assert.equal(edited.dataset.mentionsMe, undefined);
  assert.equal(replyRow.dataset.mentionsMe, 'reply');
  app._mentionableRoles = [];
  await edit('@Hosts');
  assert.equal(edited.dataset.mentionsMe, undefined);
  app._refreshMentionableRoles();
  assert.equal(edited.dataset.mentionsMe, 'body');
  app.user.roles = [];
  app._refreshMentionableRoles();
  assert.equal(edited.dataset.mentionsMe, undefined);
});

test('a viewed Habitat room receives its roster with the native voice panel hidden', () => {
  const doc = makeDocument();
  doc.documentElement = doc.createElement('html');
  const app = client(['socket-channels'], doc, { localStorage: { getItem: () => 'true' } });
  const events = new Map();
  const drawn = [];
  Object.assign(app, {
    currentChannel: 'room', socket: { on: (name, fn) => events.set(name, fn) }, voiceCounts: {}, voiceChannelUsers: {},
    _renderVoiceUsers: (users, code) => drawn.push([users.length, code]), _updateChannelVoiceIndicators() {}
  });
  app._listenPresenceAndVoice();
  const reply = channelCode => events.get('voice-users-update')({ channelCode, users: [{ id: 2, username: 'A' }] });
  reply('room');
  doc.documentElement.setAttribute('data-habitat-layout', 'compact');
  reply('elsewhere');
  reply('room');
  assert.deepEqual(drawn, [[1, 'room']]);
});

test('voice roster badges keep viewer counts outside the decorative marks', () => {
  const doc = makeDocument();
  const app = client(['users'], doc);
  const me = app.user;
  let roster;
  Object.assign(app, {
    _streamInfo: [{ sharerId: 1, viewers: [me, { id: 2 }] }, { sharerId: 2, viewers: [me] }],
    _syncVoiceRows(_, html) { roster = html; return false; },
    _safeColor: () => '', _memberById: () => null, _birthdayMarkHtml: () => '', _getNickname: (_, n) => n, _escapeHtml: s => s,
  });
  app._renderVoiceUsers([me], 'room');
  assert.match(roster, /class="voice-stream-badge live"[^>]*><span class="voice-live-dot" aria-hidden="true">🔴<\/span> 2<\/span>/);
  assert.match(roster, /class="voice-stream-badge watching"[^>]*><span class="viewer-eye" aria-hidden="true">👁<\/span> 2<\/span>/);
});

test('voice snapshots retain decorated rows, listeners and focus until their output changes', () => {
  const doc = makeDocument();
  function markupHost(selector) {
    const host = doc.createElement('div');
    host.writes = 0;
    Object.defineProperty(host, 'firstElementChild', { get() { return host.children[0] || null; } });
    Object.defineProperty(host, 'innerHTML', { set(html) {
      host.writes++;
      host.replaceChildren();
      for (const m of html.matchAll(/<div class="(?:user-item voice-user-item|channel-voice-user)" data-user-id="(\d+)"/g)) {
        const row = doc.createElement('div');
        row.className = selector;
        row.setAttribute('data-user-id', m[1]);
        host.appendChild(row);
      }
      if (!host.children.length && html) host.appendChild(doc.createElement('p'));
    } });
    return host;
  }
  const stage = markupHost('voice-user-item'), sidebar = markupHost('channel-voice-user');
  stage.id = 'voice-users';
  doc.body.append(stage);
  sidebar.className = 'channel-voice-users';
  const badge = { writes: 0, set innerHTML(value) { this.writes++; } };
  const room = doc.createElement('div');
  room.dataset.code = 'room';
  room.setAttribute('data-habitat-voice-room', '');
  room.toggleAttribute = () => {};
  room.nextElementSibling = sidebar;
  room.querySelector = () => badge;
  doc.querySelectorAll = () => [room];
  const app = client(['users', 'channel-unread'], doc);
  const users = [{ id: 1, username: 'me' }, { id: 7, username: 'aylin' }];
  const talking = new Map();
  Object.assign(app, { voice: { talkingState: talking }, voiceCounts: { room: 2 }, voiceChannelUsers: { room: users },
    _labelChannelRow() {}, _safeColor: () => '', _birthdayMarkHtml: () => '', _memberById: () => null,
    _getNickname: (_, n) => n, _escapeHtml: s => s });
  const render = () => { app._renderVoiceUsers(users, 'room'); app._updateChannelVoiceIndicators(); };
  const directory = doc.createElement('div');
  directory.id = 'habitat-voice-rooms';
  let roomUpdates = 0;
  directory.syncVoiceMarks = () => { roomUpdates++; };
  doc.body.append(directory);
  render();
  const old = [stage, sidebar].map(h => h.children[1]);
  for (const row of old) {
    row.tabIndex = 0;
    row.volume = 65;
    row.appendChild(doc.createElement('img'));
  }
  const listeners = old.map(row => row.listeners.contextmenu.length);
  app._collapsedVoicePeople = new Set(['room']);
  talking.set('self', true);
  talking.set(7, true);
  render();
  assert.equal(roomUpdates, 2, 'the layout receives camera and capacity updates even when the sidebar keeps its rows');
  assert.equal(sidebar.hidden, true);
  assert.equal(room.getAttribute('aria-expanded'), 'false');
  for (const [i, host] of [stage, sidebar].entries()) {
    assert.equal(host.writes, 1);
    assert.equal(host.children[1], old[i]);
    assert.equal(old[i].listeners.contextmenu.length, listeners[i]);
    assert.equal(old[i].tabIndex, 0);
    assert.equal(old[i].volume, 65);
    assert.equal(old[i].firstChild.tagName, 'img');
    assert.ok(host.children.every(row => row.classList.contains('talking')));
  }
  users[1].isMuted = true;
  talking.clear();
  render();
  for (const host of [stage, sidebar]) {
    assert.equal(host.writes, 2);
    assert.ok(host.children.every(row => !row.classList.contains('talking')));
  }
  assert.equal(badge.writes, 1);
  stage.replaceChildren(doc.createElement('p')); // A new request installed a Retry line.
  render();
  assert.equal(stage.writes, 3);
  app._renderVoiceUsers([], 'other');
  app._renderVoiceUsers([], 'other');
  assert.equal(stage.writes, 4);
  assert.equal(app._lastVoiceUsersChannel, 'other');
  assert.deepEqual(app._lastVoiceUsers, []);
});

test('feed and lazy anchors match a full scan after scrolling, prepending and replacing history', () => {
  let scroll = 0, reads = 0;
  const rows = Array.from({ length: 100 }, (_, id) => ({ id, hasAttribute: () => id !== 96,
    getBoundingClientRect() {
      reads++;
      return { top: this.y - scroll, bottom: this.y - scroll + this.height, height: this.height };
    }, height: id === 94 ? 0 : 20 }));
  const box = { id: 'messages', classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 0, height: 160, width: 300 }),
    get firstElementChild() { return rows[0]; }, querySelectorAll: () => rows.filter(r => r.hasAttribute()) };
  function position() {
    rows.forEach((row, i) => Object.assign(row, { y: i * 20, previousElementSibling: rows[i - 1],
      nextElementSibling: rows[i + 1], parentElement: box }));
  }
  position();
  const app = client(['feed-anchor', 'media'], {}, { getComputedStyle: el => ({ position: el.position || 'static' }) });
  app._lazyMedia = { anchors: new Map() };
  let previous;
  for (scroll of [0, 1801, 1830, 1870, 1910, 1950, 1925, 1890, 0]) {
    const expected = rows.find(r => r.hasAttribute() && r.height && r.y + r.height - scroll > 1);
    reads = 0;
    const next = app._firstFeedRow(box, previous, 1);
    app._lazyRecordAnchor(box);
    assert.equal(next.el, expected);
    assert.equal(app._lazyMedia.anchors.get(box).el, expected);
    if (scroll > 1801) assert.ok(reads <= 16, 'local movement, ' + reads + ' rectangle reads');
    previous = next.el;
  }
  rows.shift().parentElement = null;
  position();
  assert.equal(app._firstFeedRow(box, previous, 1).el, rows[0]);
  rows.unshift(previous);
  position();
  assert.equal(app._firstFeedRow(box, rows[1], 1).el, previous);
  rows[0].position = 'sticky';
  app._lazyRecordAnchor(box);
  assert.equal(app._lazyMedia.anchors.get(box).el, rows[1]);
});

test('the clock follows the visible item even when a layout overrides the bar display', () => {
  let visible = false, writes = 0, clockText = '', next = 0;
  const timers = new Map(), listeners = new Map();
  let resize;
  const clock = { parentElement: {}, getClientRects: () => visible ? [{}] : [],
    get textContent() { return clockText; }, set textContent(value) { writes++; clockText = value; } };
  const bar = { style: { display: 'none' }, getBoundingClientRect: () => ({ height: 0 }) };
  const document = { getElementById: id => id === 'status-clock' ? clock : bar,
    documentElement: { style: { setProperty() {}, getPropertyValue: () => '' } },
    addEventListener: (name, fn) => listeners.set(name, fn) };
  const app = client(['context'], document, {
    navigator: { userAgent: 'Browser' },
    ResizeObserver: class { constructor(fn) { resize = fn; } observe() {} },
    setInterval: fn => { timers.set(++next, fn); return next; }, clearInterval: id => timers.delete(id),
  });
  app._userHour12 = () => true;
  app._fmtTime = () => '11:59:00 PM';
  app._startStatusBar();
  assert.equal(timers.size, 0);
  app._updateClock();
  assert.equal(writes, 0);
  visible = true;
  resize();
  assert.equal(timers.size, 1);
  assert.equal(clockText, '11:59:00 PM');
  for (const tick of timers.values()) tick();
  assert.equal(writes, 1);
  document.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(timers.size, 0);
  document.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(timers.size, 1);
  visible = false;
  resize();
  assert.equal(timers.size, 0);
});

test('foreground diagnostics keep severity reports while healthy and background tabs avoid document scans', () => {
  let now = 0, next = 0, scans = 0;
  const warnings = [], frames = new Map(), timers = new Map(), listeners = new Map();
  const document = { hidden: true, addEventListener: (k, fn) => listeners.set(k, fn),
    removeEventListener: k => listeners.delete(k), querySelectorAll: () => { scans++; return []; },
    getElementById: () => null, documentElement: { classList: { contains: () => false }, getAttribute: () => '' } };
  const app = client(['context'], document, { performance: { now: () => now },
    console: { warn: msg => warnings.push(msg), log() {} },
    requestAnimationFrame: fn => { frames.set(++next, fn); return next; }, cancelAnimationFrame: id => frames.delete(id),
    setInterval: fn => { timers.set(++next, fn); return next; }, clearInterval: id => timers.delete(id) });
  app._startPerfDiagnostics();
  assert.equal(frames.size + timers.size, 0);
  document.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(frames.size, 1);
  assert.equal(timers.size, 2);
  function burst(interval) {
    while (frames.size) {
      const [id, frame] = frames.entries().next().value;
      frames.delete(id);
      frame(now += interval);
    }
  }
  for (let i = 0; i < 4; i++) { burst(16); for (const fn of timers.values()) fn(); }
  assert.equal(scans, 0);
  for (let i = 0; i < 7; i++) { burst(200); for (const fn of timers.values()) fn(); }
  assert.match(warnings.at(-1), /CRITICAL.*DOM:0 msgs:0 modals-open:0/);
  assert.ok(scans > 0);
  document.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(frames.size + timers.size, 0);
  app._perfDiag.stop();
  assert.equal(listeners.size, 0);
});

test('server branding only swaps the inherited Haven name on initial load and updates', () => {
  const listeners = new Map();
  const app = client(['socket-events'], makeDocument(), { setInterval() {} });
  Object.assign(app, { socket: { on: (event, handler) => listeners.set(event, handler) },
    _applyServerSettings() {}, _syncGifButton() {}, _renderChannelTemplates() {}, _maybeShowSetupWizard() {} });
  app._listenAdminAndPrefs();
  for (const [saved, effective, expected] of [
    ['', 'Haven', 'Habitat'], ['', 'North Haven', 'North Haven'], ['Haven', 'Haven', 'Haven'],
  ]) {
    const snapshot = { server_name: saved, server_name_effective: effective };
    listeners.get('server-settings')(snapshot);
    assert.equal(app.serverSettings.server_name_effective, expected);
    assert.equal(snapshot.server_name_effective, effective);
    listeners.get('server-setting-changed')({ key: 'server_name_effective', value: effective });
    assert.equal(app.serverSettings.server_name_effective, expected);
  }
});
