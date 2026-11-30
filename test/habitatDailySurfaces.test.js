'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { makeDocument, parseHtml } = require('./fakeDom');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const english = JSON.parse(read('public/locales/en.json'));
const t = key => key.split('.').reduce((v, part) => v?.[part], english) ?? key;

function page() {
  const doc = makeDocument();
  const create = doc.createElement;
  function build(node) {
    if ('text' in node) return doc.createTextNode(node.text);
    const el = doc.createElement(node.tag);
    for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, value);
    el.append(...node.children.map(build));
    return el;
  }
  doc.createElement = tag => {
    const el = create(tag);
    Object.defineProperty(el, 'innerHTML', { set(html) { el.replaceChildren(...parseHtml(html).map(build)); } });
    el.getClientRects = () => el.hidden || el.style.display === 'none' ? [] : [{}];
    el.click = () => el.dispatch('click');
    el.matches = selector => selector.split(',').some(part => el._matches(part.trim()));
    el.closest = selector => {
      for (let node = el; node; node = node.parentElement) {
        if (selector.split(',').some(part => node._matches(part.trim()))) return node;
      }
      return null;
    };
    el.scrollIntoView = options => { el.scrolled = options.block; };
    el.style.setProperty = (key, value) => { el.style[key] = value; };
    el.style.removeProperty = key => { delete el.style[key]; };
    el.dispatchEvent = ev => el.dispatch(ev.type);
    el.contains = node => node === el || el.children.some(child => child.contains(node));
    return el;
  };
  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.querySelectorAll = s => doc.body.querySelectorAll(s);
  doc.querySelector = s => doc.body.querySelector(s);
  return doc;
}

function load(doc, files, globals = {}) {
  const app = {};
  for (const name of files) {
    const source = read('public/js/modules/app-' + name + '.js').replace(/^import .*;$/mg, '');
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
      { document: doc, t, setTimeout() {}, clearTimeout() {}, Event, CustomEvent, ...globals }));
  }
  app._escapeHtml = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  return app;
}

test('the main typing line speaks once per change of typers', () => {
  const doc = page();
  const markup = read('public/app.html').match(/<div[^>]+id="typing-indicator"[^>]*><\/div>/)[0];
  doc.body.innerHTML = markup;
  const line = doc.getElementById('typing-indicator');
  assert.equal(line.getAttribute('aria-live'), 'polite');
  const writes = [];
  let value = '';
  Object.defineProperty(line, 'textContent', { get: () => value, set: text => { writes.push(text); value = text; } });
  const app = load(doc, ['typing'], { t: (_, { name }) => name + ' is typing' });
  Object.assign(app, { _typers: new Map(), currentChannel: 'room', _getNickname: (_, name) => name });
  app._typingAdd('room', 4, 'Ayşe');
  app._typingAdd('room', 4, 'Ayşe');
  app._typingAdd('elsewhere', 7, 'Ali');
  app._typers.delete('room');
  app._typingRender();
  assert.deepEqual(writes, ['Ayşe is typing', '']);
});

test('the DM header lock clears a previous partner key warning on entering a group', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="e2e-menu-btn" class="e2e-changed"></button>';
  const app = load(doc, ['platform']);
  app.channels = [{ code: 'group', is_group: true, is_dm: true }];
  app.currentChannel = 'group';
  app._dmPublicKeys = {};
  app._updateE2EIndicator();
  const button = doc.getElementById('e2e-menu-btn');
  assert.equal(button.classList.contains('e2e-changed'), false);
  assert.equal(button.title, t('groups.e2e_hint'));
});

test('DM privacy preserves both dismissals and shows the open conversation’s encryption state on demand', () => {
  const doc = page();
  const saved = new Map();
  const localStorage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  const app = load(doc, ['platform', 'message-content'], {
    localStorage, window: { crypto: { subtle: {} } }, HavenE2E: {}, t: (key, vars) => t(key).replace('{{name}}', vars?.name),
  });
  Object.assign(app, {
    currentChannel: 'main', _activeDMPip: 'pip', user: { id: 1 }, e2e: { ready: true },
    channels: [{ code: 'main', is_dm: true, dm_target: { id: 2, username: 'Ela' } },
      { code: 'pip', is_dm: true, dm_target: { id: 3, username: 'Mete' } }],
    _dmPublicKeys: { 2: { x: 'main', y: 'key' } }, _e2eNoKey: new Set(),
  });
  doc.body.innerHTML = '<ul id="messages"></ul><div id="dm-pip-messages"></div>';
  const show = id => {
    const list = doc.getElementById(id);
    list.prepend = node => list.replaceChildren(node, ...list.children);
    app._maybeShowDmSafetyNotice(list);
    app._maybeShowDmSafetyNotice(list);
    assert.equal(list.children.length, 1);
    return list.firstChild;
  };
  const main = show('messages'), pip = show('dm-pip-messages');
  const summary = pip.firstChild;
  assert.equal(summary.tagName, 'summary');
  assert.equal(main.firstChild.title, t('platform.e2e.status_on'));
  assert.equal(summary.title, t('platform.e2e.waiting_for_key'));
  // Haven holds the title during hover. An unchanged state must leave that ownership alone.
  summary.removeAttribute('title');
  summary.dispatch('pointerover');
  assert.equal(summary.getAttribute('title'), null);
  app._e2eNoKey.add(3);
  summary.dispatch('focus');
  assert.match(summary.title, /Mete/);
  assert.equal(pip.dataset.mark, 'unlock');
  app._e2ePinSet(3, { x: 'first', y: 'key' });
  app._dmPublicKeys[3] = { x: 'new', y: 'key' };
  pip.dispatch('toggle');
  assert.equal(pip.dataset.mark, 'warning');
  assert.equal(pip.children[1].textContent, t('platform.e2e.status_changed').replace('{{name}}', 'Mete'));
  assert.equal(main.dataset.mark, 'lock');
  const row = doc.createElement('li');
  row.setAttribute('data-msg-id', '1');
  doc.getElementById('messages').appendChild(row);
  row.appendChild(main);
  for (const type of ['click', 'dblclick', 'contextmenu', 'touchstart']) {
    let handled = false;
    main.dispatch(type, { stopPropagation() { handled = true; } });
    assert.equal(handled, true, type + ' stays in the disclosure');
  }
  for (const kind of ['gps', 'safety']) {
    const selector = '.dm-safety-notice[data-kind="' + kind + '"]';
    assert.equal(doc.querySelectorAll(selector).length, 2);
    assert.equal(pip.querySelector(selector).querySelector('.dm-safety-text').textContent, t('dm_runtime.' + kind + '_notice'));
    pip.querySelector(selector).querySelector('button').click();
    assert.equal(doc.activeElement, summary);
    assert.equal(saved.get('haven_dm_' + kind + '_dismissed'), '1');
    assert.equal(doc.querySelectorAll(selector).length, 0);
  }
  doc.getElementById('dm-pip-messages').replaceChildren();
  app.channels[1].is_group = true;
  const group = show('dm-pip-messages');
  assert.equal(group.firstChild.title, t('groups.e2e_hint'));
  assert.equal(group.querySelector('.dm-safety-notice'), null);
});

test('the navigation, members and soundboard landmarks have localized names', () => {
  const html = read('public/app.html');
  assert.match(html, /<aside[^>]+role="navigation"[^>]+aria-labelledby="channel-list"[^>]+data-haven-region="navigation-sidebar"/);
  assert.match(html, /id="channel-list"[^>]*data-i18n-aria-label="app.sidebar.channels"/);
  assert.match(html, /id="dm-list"[^>]*data-i18n-aria-label="app.sidebar.direct_messages"/);
  assert.match(html, /<aside[^>]+aria-labelledby="online-users"[^>]+data-haven-region="context-sidebar"/);
  assert.match(html, /id="online-users"[^>]*data-i18n-aria-label="settings.nav.members"/);
  assert.match(html, /<aside[^>]+data-i18n-aria-label="voice.panel.soundboard"[^>]+data-haven-region="soundboard"/);
});

test('channel creation omits Forum and keeps saved non-forum presets addressable', async () => {
  for (const file of ['public/app.html', 'public/theme-preview.html']) {
    assert.doesNotMatch(read(file), /id="new-channel-forum"|value="b:forum"|data-i18n="app.sidebar.forum_channel"/);
  }
  const doc = page();
  doc.body.innerHTML = '<select id="new-channel-template"></select>';
  const app = load(doc, ['role-tools']);
  const savedForum = { name: 'Old forum', fields: { isForum: true } };
  app.serverSettings = { channel_templates: JSON.stringify([savedForum, { name: 'Quiet', fields: { slowMode: 60 } }]) };
  app._renderChannelTemplates();
  const picker = doc.getElementById('new-channel-template');
  assert.ok(picker.options.some(option => option.value === 'b:voice_room'));
  assert.ok(picker.options.some(option => option.value === 's:1' && option.textContent.includes('Quiet')));
  assert.ok(picker.options.every(option => !option.textContent.toLowerCase().includes('forum')));
  app._showConfirmModal = async () => true;
  app.socket = new EventEmitter();
  await app._deleteChannelTemplate('s:1');
  assert.deepEqual(JSON.parse(app.serverSettings.channel_templates), [savedForum]);
});

test('a tap in the phone drawer selects and joins a voice room in either sidebar location', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="app-body"><div id="channel-list"><section data-habitat-voice-section><div data-habitat-rooms></div></section></div></div>'
    + '<button id="mobile-menu-btn"></button><button id="mobile-users-btn"></button><div id="mobile-overlay"></div>'
    + '<div id="messages"></div><input id="message-input">';
  const app = load(doc, ['channels', 'channel-personal-order', 'mobile'], {
    localStorage: { getItem: key => key === 'haven_muted_channels' ? '["filed"]' : null }, window: { matchMedia: () => ({ matches: true, addEventListener() {} }) },
  });
  const joined = [];
  const room = { voice_enabled: 1, text_enabled: 0, media_enabled: 0 };
  Object.assign(app, {
    user: { id: 1 }, channels: [
      { ...room, id: 1, code: 'filed', name: 'Studio', category: 'Music' },
      { ...room, id: 2, code: 'loose', name: 'Lobby' },
    ], unreadCounts: {}, _getHiddenChannels: () => [], _hasPerm: p => p === 'use_voice',
    _applyPersonalChannelOrder: items => items, _applyPersonalCategoryOrder: items => items,
    _updateChannelVoiceIndicators() {}, _setupChannelDragDrop() {}, _setupDmDragDrop() {},
    _setupPersonalChannelOrder() {}, _decorateArrangeMode() {}, _updateNestedIndicators() {},
    switchChannel(code) { this.currentChannel = code; }, _joinVoice() { joined.push(this.currentChannel); },
  });
  app._setupMobile();
  app._renderChannels();
  const list = doc.getElementById('channel-list');
  const rooms = list.querySelector('[data-habitat-rooms]');
  for (const [code, parent] of [['filed', list], ['loose', rooms]]) {
    const row = list.querySelectorAll('.channel-item').find(item => item.dataset.code === code);
    assert.equal(row.parentElement, parent);
    assert.equal(row.dataset.habitatRoomRow, '');
    const name = row.querySelector('button.channel-name');
    assert.equal(name.getAttribute('tabindex'), '-1');
    doc.getElementById('mobile-menu-btn').click();
    assert.ok(doc.getElementById('app-body').classList.contains('mobile-sidebar-open'));
    row.dispatch('click', { target: name });
    assert.equal(app.currentChannel, code);
    assert.equal(doc.getElementById('app-body').classList.contains('mobile-sidebar-open'), false);
    assert.equal(doc.getElementById('mobile-overlay').classList.contains('active'), false);
  }
  assert.deepEqual(joined, ['filed', 'loose']);
  list.setAttribute('data-habitat-hide-muted', '');
  app._renderChannels();
  assert.deepEqual(list.querySelectorAll('.channel-item').map(row => row.dataset.code), ['loose']);
  list.removeAttribute('data-habitat-hide-muted');
  // Disengaging removes the directory before Haven redraws the native channel list.
  list.querySelector('[data-habitat-voice-section]').remove();
  app._renderChannels();
  for (const row of list.querySelectorAll('.channel-item')) {
    assert.equal(row.parentElement, list);
    assert.equal(row.dataset.habitatRoomRow, undefined);
    assert.ok(row.querySelector('span.channel-name'));
  }
  assert.equal(list.querySelectorAll('.channel-item').length, 2);
});

test('Hide muted keeps the open muted channel in the sidebar so it stays selected', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-list" data-habitat-hide-muted></div>';
  const app = load(doc, ['channels', 'channel-personal-order'], {
    localStorage: { getItem: key => key === 'haven_muted_channels' ? '["open","quiet","child"]' : null },
  });
  Object.assign(app, {
    user: { id: 1 }, channels: [
      { id: 1, code: 'open', name: 'Open' }, { id: 2, code: 'quiet', name: 'Quiet' },
      { id: 3, code: 'loud', name: 'Loud' }, { id: 4, code: 'child', name: 'Child', parent_channel_id: 2 },
    ], unreadCounts: {}, currentChannel: 'open', _getHiddenChannels: () => [], _hasPerm: () => false,
    _applyPersonalChannelOrder: items => items, _applyPersonalCategoryOrder: items => items,
    _updateChannelVoiceIndicators() {}, _setupChannelDragDrop() {}, _setupDmDragDrop() {},
    _setupPersonalChannelOrder() {}, _decorateArrangeMode() {}, _updateNestedIndicators() {},
  });
  const codes = () => doc.getElementById('channel-list').querySelectorAll('.channel-item').map(row => row.dataset.code).sort();
  app._renderChannels();
  assert.deepEqual(codes(), ['loud', 'open']);
  app.currentChannel = 'child';
  app._renderChannels();
  assert.deepEqual(codes(), ['child', 'loud', 'quiet'], 'the open sub-channel keeps its parent');
});

function categorySidebar() {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-list"><section data-habitat-voice-section><div data-habitat-rooms></div></section></div>';
  const app = load(doc, ['channels', 'channel-personal-order'], { localStorage: { getItem: () => null } });
  Object.assign(app, {
    user: { id: 1 }, channels: [], unreadCounts: {}, _getHiddenChannels: () => [], _hasPerm: () => false,
    _updateChannelVoiceIndicators() {}, _setupChannelDragDrop() {}, _setupDmDragDrop() {},
    _setupPersonalChannelOrder() {}, _decorateArrangeMode() {}, _updateNestedIndicators() {},
  });
  return { doc, app, list: doc.getElementById('channel-list') };
}

test('the empty channel list waits for the handshake and counts server rooms independently of DMs', () => {
  const { app, list } = categorySidebar();
  const states = [];
  list.querySelector('[data-habitat-voice-section]').showEmptyServer = value => states.push(!!value);
  app._renderChannels();
  app._channelsListGotResponse = true;
  app.channels = [{ id: 1, code: 'dm', is_dm: 1 }];
  app._renderChannels();
  app.channels.push({ id: 2, code: 'room', name: 'Room', voice_enabled: 1, text_enabled: 0, media_enabled: 0 });
  app._renderChannels();
  assert.deepEqual(states, [false, true, false]);
});

test('category rows put text before voice in stable server order and preserve the personal arrangement', () => {
  const { app, list } = categorySidebar();
  app.channels = [
    { code: 'temp', category: 'Music', is_temp_voice: 1 },
    { code: 'score', category: 'music' },
    { code: 'booth', category: 'Music', text_enabled: 0, media_enabled: 0 },
    { code: 'stage', category: 'Music' },
    { code: 'side', parent_channel_id: 2 },
    { code: 'talk', category: 'Games', is_temp_voice: 1 },
    { code: 'play', category: 'Games' },
  ].map((channel, i) => Object.freeze({ ...channel, name: channel.code, id: i + 1, position: i }));
  const order = () => {
    app._renderChannels();
    return list.querySelectorAll('.channel-item').map(row => row.dataset.code);
  };
  const server = ['talk', 'play', 'temp', 'score', 'side', 'booth', 'stage'];
  assert.deepEqual(order(), ['play', 'talk', 'score', 'side', 'stage', 'temp', 'booth']);
  app._arranging = true;
  assert.deepEqual(order(), server);
  app._arranging = false;
  app._userPrefs = { channel_order: JSON.stringify({ cats: ['music', 'games'], ch: { music: ['booth', 'stage'] } }) };
  assert.deepEqual(order(), ['booth', 'stage', 'temp', 'score', 'side', 'talk', 'play']);
  delete app._userPrefs.channel_order;
  list.querySelector('[data-habitat-voice-section]').remove();
  assert.deepEqual(order(), server);
});

test('the native temporary channel action follows permission changes and creates a temp-only voice room', async () => {
  const { app, list } = categorySidebar();
  list.querySelector('[data-habitat-voice-section]').remove();
  let permitted = false;
  app._hasPerm = key => permitted && key === 'create_temp_channel';
  app._renderChannels();
  assert.equal(list.querySelector('.temp-channel-create-btn'), null);
  permitted = true;
  app._renderChannels();
  const granted = list.querySelector('.temp-channel-create-btn');
  assert.ok(granted);
  const created = [];
  app._showPromptModal = async () => ' Practice ';
  app.socket = { emit: (event, data) => created.push([event, data.name]) };
  granted.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(created, [['create-temp-channel', 'Practice']]);
  permitted = false;
  app._renderChannels();
  assert.equal(list.querySelector('.temp-channel-create-btn'), null);
});

test('Channel Functions only offers the forum switch on an existing forum', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-functions-panel"><div class="cfn-row" data-fn="forum"><span class="cfn-badge"></span></div>'
    + '<div class="cfn-row" data-fn="forum-tags"></div><div class="cfn-row" data-fn="save-template"></div></div>';
  const app = load(doc, ['channel-context', 'role-tools']);
  app.user = { isAdmin: true };
  for (const isForum of [0, 1, 0]) {
    app._updateChannelFunctionsPanel({ code: 'room', is_forum: isForum });
    assert.equal(doc.querySelector('[data-fn="forum"]').style.display, isForum ? '' : 'none');
    assert.equal(doc.querySelector('[data-fn="forum-tags"]').style.display, isForum ? '' : 'none');
    assert.equal(doc.querySelector('[data-fn="save-template"]').style.display, isForum ? 'none' : '');
  }
});

test('Server Templates block new forums and conversions, allow existing forums, and recheck before applying', async () => {
  const doc = page();
  doc.body.innerHTML = '<div id="template-preview"></div><button id="template-apply-btn"></button><input id="template-file" type="file">'
    + '<select id="template-mode"><option value="merge">Merge</option><option value="replace">Replace</option></select>'
    + '<input id="template-opt-posts"><input id="template-opt-webhooks"><input id="template-opt-join">';
  let created = [], updated = [], applied = 0;
  const fetch = async url => {
    const data = url.endsWith('/upload') ? { id: 'file' } : { created: { channels: created }, updated: { channels: updated } };
    if (url.endsWith('/apply')) applied++;
    return { ok: true, json: async () => data };
  };
  const app = load(doc, ['templates'], { FormData, fetch, localStorage: { getItem: () => '' } });
  app.channels = [{ id: 1, name: 'Group' }, { id: 2, name: 'Ideas', parent_channel_id: 1, is_forum: 1 }, { id: 3, name: 'Ideas' }];
  app._templateReportHtml = () => '<div>Preview</div>';
  app._showConfirmModal = async () => true;
  app._showToast = () => {};
  app._setupServerTemplates();
  const button = doc.getElementById('template-apply-btn');
  const mode = doc.getElementById('template-mode');
  const upload = channels => doc.getElementById('template-file').listeners.change[0]({
    target: { files: [new File([JSON.stringify({ channels })], 'server.json')] },
  });
  const confirm = () => button.listeners.click[0]();
  created = ['Ideas'];
  await upload([{ ref: 'ideas', name: '  Ideas  ', forum: true }]);
  assert.ok(button.disabled);
  assert.ok(doc.getElementById('template-preview').textContent.includes(t('habitat.noForumImport')));
  await confirm();
  assert.equal(applied, 0);
  created = [];
  await mode.listeners.change[0](); // Merge leaves the existing text channel alone.
  assert.equal(button.disabled, false);
  mode.value = 'replace';
  updated = ['Ideas'];
  await mode.listeners.change[0]();
  assert.ok(button.disabled);
  await upload([{ ref: 'group', name: 'Group' }, { ref: 'ideas', parent: 'group', name: 'Ideas', forum: true }]);
  assert.equal(button.disabled, false);
  created = ['Ideas']; // The existing forum disappeared after the preview.
  updated = [];
  await confirm();
  assert.equal(applied, 0);
  assert.ok(button.disabled);
  await upload([{ ref: 'ideas', name: 'Ideas' }]);
  await confirm();
  assert.equal(applied, 1);
});

test('an existing forum renders its topics and a member can open one and submit a new post', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="messages"></div>';
  const messages = doc.getElementById('messages');
  messages.style.removeProperty = key => delete messages.style[key];
  const app = load(doc, ['forum', 'messages', 'drafts']);
  Object.assign(app, {
    channels: [{ code: 'ideas', is_forum: 1 }], currentChannel: 'ideas', user: { id: 2 },
    socket: new EventEmitter(), _isImageUrl: () => false, _maskSpoilers: text => text,
    _fmtDateTime: date => date.toISOString(), _openThread(id) { this.opened = id; },
  });
  app._renderMessages([{ id: 8, user_id: 1, username: 'Dana', created_at: new Date().toISOString(), title: 'A question', content: 'Any ideas?' }]);
  const card = messages.querySelector('.forum-topic');
  assert.equal(card.querySelector('.forum-topic-title').textContent, 'A question');
  assert.equal(card.querySelector('.forum-topic-snippet').textContent, 'Any ideas?');
  card.click();
  assert.equal(app.opened, 8);
  doc.getElementById('forum-new-post').click();
  doc.getElementById('forum-post-title').value = 'A suggestion';
  doc.getElementById('forum-post-body').value = 'Try this.';
  let post;
  app.socket.once('send-message', payload => { post = payload; });
  doc.getElementById('forum-post-go').click();
  assert.equal(post.code, 'ideas');
  assert.equal(post.title, 'A suggestion');
  assert.equal(post.content, 'Try this.');
});

test('forum cards show last activity, excerpt and status without opening the thread', () => {
  const doc = page();
  const app = load(doc, ['forum'], { t: (key, vars) => t(key).replace('{{count}}', vars?.count) });
  const last = '2026-01-04T12:00:00.000Z';
  Object.assign(app, { _forumPrefs: () => ({ sort: 'created' }), _forumThumbOf: () => null, _forumAvatarHtml: () => '',
    _isImageUrl: () => false, _maskSpoilers: value => value, _fmtDateTime: date => date.toISOString(), _forumAgo: () => '2h' });
  const card = app._createForumTopicEl({ id: 8, user_id: 2, username: 'Ada', title: 'Trail notes', content: 'Meet at dawn.',
    pinned: true, is_archived: true, closed: true, tags: ['Trail'], created_at: '2026-01-01', thread: { lastReplyAt: last, count: 3, unread: true } });
  assert.ok(card.querySelector('button.forum-topic-title'));
  assert.ok(card.querySelector('.forum-unread-dot'));
  assert.equal(card.querySelector('.forum-topic-author').textContent, 'Ada');
  assert.equal(card.querySelector('.forum-topic-when').getAttribute('title'), last);
  assert.equal(card.querySelector('.forum-topic-replies').textContent, '3 replies');
  assert.deepEqual(card.querySelectorAll('.forum-tag').map(el => el.textContent),
    [t('app.messages.protected'), t('forum.closed'), t('forum.pinned'), 'Trail']);
});

test('closing a forum post focuses its replacement title after the unread card redraws', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="forum-topics"><div class="forum-topic" data-msg-id="8"><button class="forum-topic-title"></button></div></div>';
  const first = doc.querySelector('.forum-topic-title');
  const app = load(doc, ['threads']);
  app._threadOpener = first;
  doc.getElementById('forum-topics').innerHTML = '<div class="forum-topic" data-msg-id="8"><button class="forum-topic-title"></button></div>';
  app._focusSurfaceOpener = node => node.focus();
  app._closeThread();
  assert.equal(doc.activeElement, doc.querySelector('.forum-topic-title'));
});

test('thread reply actions follow channel defaults, author permissions and personal slot order', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="thread-messages"></div>';
  const saved = new Map();
  const app = load(doc, ['threads', 'appearance'], { localStorage: { getItem: key => saved.get(key) ?? null } });
  Object.assign(app, { user: { id: 1 }, _getUserColor: () => 'jade', _chatNameRole: () => null,
    _renderReactions: () => '', _canModerate: () => false, _stampGroupSource() {}, _fetchLinkPreviews() {},
    _roleNameHtml: (_, name) => name, _timeAttr: () => '', _formatTime: () => '', _formatContent: value => value,
    _isDmContainer: () => false });
  const feed = doc.getElementById('thread-messages');
  function actions(userId) {
    feed.replaceChildren();
    app._appendThreadMessage({ id: 4, user_id: userId, username: 'Ada', content: 'Hello' });
    const keys = selector => feed.querySelector(selector)?.querySelectorAll('button').map(b => b.getAttribute('data-thread-action')) || [];
    return [keys('.msg-toolbar-group'), keys('.thread-msg-overflow')];
  }
  assert.deepEqual(actions(2), [['react', 'reply'], ['quote']]);
  assert.deepEqual(actions(1), [['react', 'reply', 'edit'], ['quote', 'nsfw', 'delete']]);
  saved.set('haven-toolbar-order', JSON.stringify(['edit', 'quote', 'reply', 'react']));
  saved.set('haven-toolbar-visible-slots', '2');
  assert.deepEqual(actions(2), [['quote', 'reply'], ['react']]);
});

test('the Messages picker starts one direct conversation, invites a group, and keeps the original group-only flow', async () => {
  const doc = page();
  const HabitatSurface = vm.runInNewContext(read('public/js/surface-state.js') + '\nHabitatSurface', { document: doc, t });
  const app = load(doc, ['groups'], { HabitatSurface });
  const sent = [];
  const members = [{ id: 4, username: 'Ada' }, { id: 5, username: 'Lee' }];
  let readMembers = done => done(null, { members });
  app._getNickname = (_, name) => name;
  app.channels = [{ code: 'home' }];
  app.socket = {
    emit: (event, data) => sent.push([event, JSON.parse(JSON.stringify(data))]),
    timeout(ms) {
      assert.equal(ms, 4000);
      return { emit(name, data, done) {
        assert.equal(name, 'get-all-members');
        assert.equal(data.channelCode, 'home');
        readMembers(done);
      } };
    },
  };
  const opener = doc.createElement('button');
  doc.body.appendChild(opener);
  const open = async options => {
    await app._openGroupPicker(options);
    return doc.getElementById('group-picker-modal');
  };
  const select = (modal, number) => {
    const box = modal.querySelectorAll('input[type="checkbox"]')[number];
    box.checked = true;
    box.dispatch('change');
  };
  let modal = await open({ directLabel: 'New direct message', query: 'Ad', opener });
  assert.equal(modal.querySelector('.gp-search').value, 'Ad');
  assert.equal(modal.querySelectorAll('.gp-row').length, 1);
  assert.equal(doc.activeElement, modal.querySelector('.gp-search'));
  select(modal, 0);
  assert.equal(modal.querySelector('.gp-go').disabled, false);
  assert.equal(modal.querySelector('.gp-name').style.display, 'none');
  modal.querySelector('.gp-go').click();
  assert.deepEqual(sent.pop(), ['start-dm', { targetUserId: 4 }]);
  modal = await open({ directLabel: 'New direct message', opener });
  select(modal, 0); select(modal, 1);
  assert.equal(modal.querySelector('.gp-name').style.display, '');
  modal.querySelector('.gp-name').value = 'Team';
  modal.querySelector('.gp-go').click();
  assert.deepEqual(sent.pop(), ['start-group-dm', { userIds: [4, 5], name: 'Team' }]);
  modal = await open({});
  select(modal, 0);
  assert.equal(modal.querySelector('.gp-go').disabled, true);
  assert.equal(doc.activeElement, modal.querySelector('.gp-name'));
  modal.querySelector('.gp-cancel').click();
  modal = await open({ directLabel: 'New direct message', opener });
  modal.dispatch('keydown', { key: 'Escape' });
  assert.equal(doc.getElementById('group-picker-modal'), null);
  assert.equal(doc.activeElement, opener);
  assert.equal(sent.length, 0);

  // An empty cache, a timed-out read, a retry and a replacement must remain distinguishable.
  const replies = [];
  readMembers = done => replies.push(done);
  modal = await open({ directLabel: 'New direct message', opener });
  assert.equal(modal.querySelector('.gp-status').textContent, t('thread_list.loading'));
  assert.equal(modal.querySelector('.gp-list').textContent, '');
  replies.shift()(new Error('Timed out'));
  assert.match(modal.querySelector('[role="alert"]').textContent, /member list/);
  const retry = modal.querySelector('.gp-status').querySelector('button');
  assert.equal(retry.textContent, t('history.retry'));
  retry.click();
  const staleReply = replies.shift();
  app._onlineByChannel = new Map([['home', [members[0]]]]);
  modal = await open({ directLabel: 'New direct message', opener });
  assert.equal(doc.body.querySelectorAll('#group-picker-modal').length, 1);
  assert.equal(modal.querySelectorAll('.gp-row').length, 1);
  select(modal, 0);
  staleReply(null, { members });
  assert.equal(modal.querySelectorAll('.gp-row').length, 1);
  replies.shift()(null, { error: 'Permission denied' });
  assert.ok(modal.querySelector('[role="alert"]'));
  assert.equal(modal.querySelector('.gp-go').disabled, false, 'cached selections remain usable');
  modal.querySelector('.gp-status').querySelector('button').click();
  replies.shift()(null, { members });
  assert.equal(modal.querySelectorAll('.gp-row').length, 2);
  assert.equal(modal.querySelector('.gp-row').querySelector('input').checked, true);
  assert.ok(modal.querySelector('.gp-status').hidden);
  modal.querySelector('.gp-go').click();
  assert.deepEqual(sent.pop(), ['start-dm', { targetUserId: 4 }]);
  app.channels.push({ code: 'friends', is_dm: 1, is_group: 1, group_members: [{ id: 5 }] });
  modal = await open({ code: 'friends' });
  select(modal, 0);
  modal.querySelector('.gp-go').click();
  assert.deepEqual(sent.pop(), ['invite-group-dm', { code: 'friends', userIds: [4] }]);
  replies.shift()(null, { members });
  assert.equal(doc.getElementById('group-picker-modal'), null);
});

test('restoring hidden channels keeps keyboard focus in the dialog and returns to the rebuilt sidebar', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-list"><button class="hidden-channels-bar"></button></div>' +
    '<div id="hidden-channels-modal"><h3><span data-i18n="modals.hidden_channels.title"></span></h3>' +
    '<button id="hidden-channels-close-btn"></button><div id="hidden-channels-content"></div></div>';
  const modal = doc.getElementById('hidden-channels-modal'), close = doc.getElementById('hidden-channels-close-btn');
  const heading = modal.querySelector('h3').firstChild;
  const query = modal.querySelector.bind(modal);
  modal.querySelector = selector => selector === 'h3 [data-i18n]' ? heading : query(selector);
  const app = load(doc, ['channel-context']);
  app.channels = [{ code: 'one', name: 'First' }, { code: 'two', name: 'Second' }];
  app._getHiddenChannels = () => app.channels.map(ch => ch.code);
  app._unhideChannel = code => { app.channels = app.channels.filter(ch => ch.code !== code); };
  app._openHiddenChannelsModal();
  assert.equal(doc.activeElement, close);
  assert.equal(modal.getAttribute('aria-labelledby'), heading.id);
  const last = modal.querySelectorAll('button').at(-1);
  assert.match(last.getAttribute('aria-label'), /Second/);
  assert.ok(modal.dispatch('keydown', { key: 'Tab', target: close, shiftKey: true }).defaultPrevented);
  assert.equal(doc.activeElement, last);
  last.click();
  assert.match(doc.activeElement.getAttribute('aria-label'), /First/);
  modal.dispatch('modal-dismiss');
  assert.equal(doc.activeElement, doc.querySelector('.hidden-channels-bar'));
  assert.equal(modal.listeners.keydown.length, 0);
  app._openHiddenChannelsModal();
  doc.querySelector('.hidden-channels-bar').remove();
  close.click();
  assert.equal(doc.activeElement, doc.getElementById('channel-list'));
});

test('a locally closed DM survives list redraws and reopens from search, a pop-out or new activity', async () => {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-list"></div><div id="dm-pane"><div id="dm-list"></div></div><span id="dm-unread-badge"></span>';
  const saved = new Map();
  const localStorage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
  // Closing a DM refreshes the tab title and the desktop badge, which reads window.havenDesktop.
  const app = load(doc, ['channels', 'channel-context', 'channel-unread', 'dm-pins', 'pip-panels'],
    { localStorage, sessionStorage: { getItem: () => null }, window: {} });
  Object.assign(app, {
    user: { id: 1 }, currentChannel: 'dm', channels: [{ code: 'dm', id: 12, is_dm: 1, dm_target: { id: 4, username: 'Ada' } }],
    unreadCounts: { dm: 2 }, _orderDms: dms => dms, _getNickname: (_, name) => name, _hasPerm: () => false,
    _applyPersonalChannelOrder: a => a, _applyPersonalCategoryOrder: a => a,
    _updateChannelVoiceIndicators() {}, _setupChannelDragDrop() {}, _setupDmDragDrop() {},
    _setupPersonalChannelOrder() {}, _decorateArrangeMode() {}, _updateNestedIndicators() {},
  });
  const hidden = () => {
    app._setHiddenChannels(['dm']);
    app._renderChannels();
    assert.equal(doc.querySelector('.dm-item'), null);
    assert.equal(doc.getElementById('dm-pane').style.display, 'none');
    app._updateDmSectionBadge();
    assert.equal(doc.getElementById('dm-unread-badge').style.display, 'none');
  };
  hidden();
  doc.body.appendChild(doc.createElement('div')).id = 'hidden-channels-content';
  app._renderHiddenChannelsModal();
  assert.match(doc.getElementById('hidden-channels-content').textContent, /Ada/);
  app._rememberConversation(app.channels[0]);
  doc.visibilityState = 'visible';
  app.currentChannel = null;
  app._restoreConversation();
  assert.equal(doc.querySelector('.dm-item'), null);
  assert.equal(saved.has('habitat_last_conversation_1'), false);
  app.currentChannel = 'dm';
  app._openQuickSwitcher();
  const input = doc.getElementById('quick-switcher-input');
  input.value = 'Ada'; input.dispatch('input');
  assert.equal(doc.querySelector('.qs-name').textContent, 'Ada');
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(doc.querySelector('.dm-item').dataset.code, 'dm');
  assert.equal(doc.getElementById('dm-unread-badge').textContent, '2');
  hidden();
  app._openDMPiP('dm');
  assert.equal(doc.querySelector('.dm-item').dataset.code, 'dm');
  hidden();
  const sock = load(doc, ['socket-channels'], { localStorage });
  const handlers = {};
  app.socket = { on: (event, fn) => { handlers[event] = fn; } };
  sock._listenChannelsAndMessages.call(app);
  // Hold the decrypt promise to inspect the sidebar before the normal message-rendering path resumes.
  app._dmPublicKeys = { 4: {} };
  app._decryptMessages = () => new Promise(() => {});
  handlers['new-message']({ channelCode: 'dm', message: { id: 10, user_id: 4 } });
  assert.equal(doc.querySelector('.dm-item').dataset.code, 'dm');
  assert.equal(app.currentChannel, 'dm');
  assert.equal(app.channels.length, 1);
});

test('the attachment preview names the queued picture and keeps spoiler and removal on the original file', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="image-queue-bar"></div>';
  const app = load(doc, ['attachments', 'ui'], { URL: { createObjectURL: () => 'blob:picture' } });
  app._eyeIcon = () => '';
  const file = { name: 'drawing <final>.png', type: 'image/png', size: 2048, _tags: ['art'] };
  app._imageQueue = [file];
  app._activeAttachment = file;
  app._renderImageQueue();
  const bar = doc.getElementById('image-queue-bar');
  const card = bar.children[0];
  assert.equal(card.title, file.name);
  assert.equal(card.querySelector('.file-queue-chip-size').textContent, '2.0 KB');
  assert.equal(card.querySelector('img').alt, file.name);
  assert.ok(card.classList.contains('is-active') && card.classList.contains('has-tags'));
  const spoiler = card.querySelector('.image-queue-spoiler');
  spoiler.click();
  assert.equal(file._spoiler, true);
  assert.equal(spoiler.getAttribute('aria-pressed'), 'true');
  card.querySelector('.image-queue-remove').click();
  assert.equal(app._imageQueue.length, 0);
  assert.equal(bar.style.display, 'none');
});

test('a failed transfer keeps its original bytes and destination until Retry or Remove', async () => {
  const doc = page();
  doc.body.innerHTML = '<div id="upload-progress-bar"><div><i id="upload-progress-fill"></i></div></div>';
  const bar = doc.getElementById('upload-progress-bar');
  bar.before = row => doc.body.insertBefore(row, bar);
  const requests = [];
  class Request extends EventTarget {
    upload = new EventTarget();
    open(method, url) { this.url = url; }
    setRequestHeader() {}
    send(body) { this.body = body; requests.push(this); }
  }
  const app = load(doc, ['ui'], { XMLHttpRequest: Request, Blob });
  app.channels = [{ code: 'first', name: 'tasarım' }];
  const file = { name: 'draft <1>.png' };
  const bytes = new FormData();
  bytes.append('file', new Blob(['ciphertext']), 'e2e-image.enc');
  const transfer = () => app._uploadWithProgress('/api/upload-file', bytes, file, 'first');
  const fail = async req => {
    req.dispatchEvent(new Event('error'));
    await new Promise(resolve => setImmediate(resolve));
    return doc.querySelector('.habitat-upload-error');
  };
  const original = transfer();
  app.currentChannel = 'other';
  const failed = await fail(requests[0]);
  assert.ok(failed.textContent.includes('#tasarım · draft <1>.png'));
  const reason = failed.querySelector('[role="alert"]');
  assert.ok(reason.id);
  assert.ok(failed.querySelectorAll('button').every(b => b.getAttribute('aria-describedby') === reason.id));
  assert.equal(app._activeUploads.size, 0);
  failed.querySelector('button').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body, bytes);
  assert.equal(requests[1].url, requests[0].url);
  const progress = Object.assign(new Event('progress'), { lengthComputable: true, loaded: 3, total: 4 });
  requests[1].upload.dispatchEvent(progress);
  const meter = doc.getElementById('upload-progress-fill').parentElement;
  assert.equal(meter.getAttribute('aria-valuenow'), '75');
  assert.equal(meter.getAttribute('aria-label'), file.name);
  assert.equal(bar.dataset.filename, file.name);
  Object.assign(requests[1], { status: 200, responseText: '{"url":"/uploads/ok"}' });
  requests[1].dispatchEvent(new Event('load'));
  assert.equal((await original).url, '/uploads/ok');
  const removed = transfer();
  (await fail(requests[2])).querySelectorAll('button')[1].click();
  await assert.rejects(removed, err => err.aborted);
  assert.equal(requests.length, 3);
  assert.equal(doc.querySelector('.habitat-upload-error'), null);
  assert.equal(app._uploadRetryDismissals.size, 0);
});

test('only a file drag over an eligible channel displays its destination and queues on drop', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="upload-btn"></button><input id="file-input"><textarea id="message-input"></textarea><div id="message-area"><i></i></div>';
  const area = doc.getElementById('message-area');
  const app = load(doc, ['ui']);
  app.channels = [{ code: 'a', name: 'tasarım' }];
  app.currentChannel = 'a';
  const queued = [];
  app._queueComposerFiles = files => queued.push(files);
  app._setupImageUpload();
  const drag = types => area.dispatch('dragover', { dataTransfer: { types } });
  drag(['text/plain']);
  assert.equal(area.classList.contains('drag-over'), false);
  drag(['Files']);
  assert.equal(area.dataset.dropLabel, 'Upload files');
  assert.equal(area.dataset.dropTarget, '#tasarım');
  area.dispatch('dragleave', { relatedTarget: area.firstChild });
  assert.equal(area.classList.contains('drag-over'), true);
  area.dispatch('drop', { dataTransfer: { files: ['sample.png'] } });
  assert.equal(area.classList.contains('drag-over'), false);
  assert.deepEqual(queued, [['sample.png']]);
  app.channels[0].media_enabled = 0;
  drag(['Files']);
  assert.equal(area.classList.contains('drag-over'), false);
});

test('photo navigation follows gallery order and captions follow the displayed item', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="image-lightbox"><img id="lightbox-img"><span id="image-lightbox-name"></span></div>' +
    '<button id="lightbox-prev"></button><button id="lightbox-next"></button>';
  const app = load(doc, ['media']);
  const items = ['z', 'a'].map(name => {
    const tile = doc.createElement('div');
    tile.dataset.action = 'lightbox';
    tile.setAttribute('aria-label', name + '.png');
    tile.innerHTML = '<img><span class="media-grid-date">2026 · 2 MB</span>';
    const img = tile.querySelector('img');
    img.src = '/uploads/' + name;
    img.closest = selector => selector === '[data-action="lightbox"]' ? tile : null;
    return img;
  });
  app._lightboxOpener = { closest: () => ({ querySelectorAll: () => items }) };
  app._lightboxIndex = 0;
  app._lightboxNavigate(1);
  const label = doc.getElementById('image-lightbox-name');
  assert.equal(label.title, 'a.png');
  assert.equal(label.querySelector('small').textContent, '2026 · 2 MB');
  assert.equal(doc.getElementById('lightbox-img').src, '/uploads/a');
  assert.ok(doc.getElementById('lightbox-next').disabled);
  app._lightboxNavigate(-1);
  assert.equal(label.title, 'z.png');
  assert.ok(doc.getElementById('lightbox-prev').disabled);
});

test('video gallery keys and swipes update the original link, filename and end stops', () => {
  const doc = page();
  doc.baseURI = 'https://habitat.test/';
  doc.body.innerHTML = '<button id="lightbox-prev"></button><button id="lightbox-next"></button>' +
    '<div class="media-gallery-grid"><div data-action="video-lightbox" data-url="/one" aria-label="One"></div>' +
    '<div data-action="video-lightbox" data-url="/two" aria-label="Two"></div></div>';
  const opened = [];
  const app = load(doc, ['media', 'media-gallery', 'image-zoom'], { URL, window: { open: url => opened.push(url) } });
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    Object.defineProperties(el, {
      firstElementChild: { get: () => el.children[0] },
      lastElementChild: { get: () => el.children.at(-1) },
    });
    return el;
  };
  const opener = doc.querySelector('[data-action="video-lightbox"]');
  app._openVideoLightbox('/one', 'One', opener);
  const viewer = doc.getElementById('video-lightbox');
  viewer.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(viewer.querySelector('video').src, 'https://habitat.test/two');
  assert.equal(viewer.querySelector('.lightbox-name').textContent, 'Two');
  assert.ok(viewer.lastElementChild.disabled);
  viewer.querySelector('.lightbox-bar').querySelector('button').click();
  assert.deepEqual(opened, ['https://habitat.test/two']);
  viewer.dispatch('touchstart', { touches: [{ clientX: 90, clientY: 180 }] });
  viewer.dispatch('touchend', { changedTouches: [{ clientX: 200, clientY: 190 }] });
  assert.equal(viewer.querySelector('.lightbox-name').textContent, 'One');
  assert.equal(viewer.lastElementChild.disabled, false);
  for (const [dir, lang] of [['rtl', 'en'], ['', 'fa']]) {
    Object.assign(doc.documentElement, { dir, lang });
    viewer.dispatch('keydown', { key: 'ArrowLeft' });
    assert.equal(viewer.querySelector('.lightbox-name').textContent, 'Two');
    viewer.dispatch('keydown', { key: 'ArrowRight' });
    assert.equal(viewer.querySelector('.lightbox-name').textContent, 'One');
  }
});

test('Manage Servers identifies the home server even with no remote entries', () => {
  const doc = page();
  doc.body.innerHTML = '<span id="sidebar-brand-name" data-original-text="Studio">Studio</span><div id="manage-servers-list"></div>';
  const app = load(doc, ['server-bar'], { window: { location: { origin: 'https://home.test' } } });
  app.serverManager = { otherServers: () => [] };
  app._renderManageServersList();
  const home = doc.querySelector('.manage-server-home');
  assert.equal(home.querySelector('.manage-server-name').textContent, 'Studio');
  assert.equal(home.querySelector('.manage-server-url').textContent, 'https://home.test');
  assert.equal(home.querySelector('.manage-server-status').textContent, t('app.sidebar.this_server'));
  assert.equal(home.querySelector('button'), null);
  assert.equal(home.hasAttribute('data-url'), false);
});

test('a remote server keeps a named Visit or Remove button focused across a health refresh', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="server-list"></div>';
  const url = 'https://example.test';
  const window = { location: { origin: 'https://home.test' } };
  const app = load(doc, ['server-bar'], { window });
  Object.assign(app, {
    serverManager: { railServers: () => [{ name: 'Studio', url, status: { online: true } }], iconFor: () => null },
    _setupServerBarDrag() {}, _renderMobileSidebarServers() {},
  });
  app._renderServerBar();
  for (const [selector, label] of [['.server-visit', 'Studio'], ['.server-remove', t('servers.remove')]]) {
    const before = doc.querySelector(selector);
    assert.equal(before.getAttribute('aria-label'), label);
    before.focus();
    app._renderServerBar();
    assert.equal(doc.activeElement, doc.querySelector(selector));
    assert.notEqual(doc.activeElement, before);
  }
});

test('server swatches and initials survive list reorder, rename and a failed picture', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="server-list"></div>';
  const servers = [{ name: 'North Studio', url: 'https://north.test' }, { name: '𐐀lpha', url: 'https://a.test' }];
  const app = load(doc, ['server-bar'], { window: { location: { origin: 'https://home.test' } } });
  Object.assign(app, {
    serverManager: { railServers: () => servers, iconFor: () => '/picture.png' },
    _setupServerBarDrag() {}, _renderMobileSidebarServers() {},
  });
  app._renderServerBar();
  const north = doc.querySelector('.remote');
  assert.equal(north.title, 'North Studio');
  assert.equal(north.querySelector('.server-icon-text').textContent, 'NS');
  assert.equal(north.querySelector('.server-status-dot'), null);
  const picture = north.querySelector('img');
  picture.nextElementSibling = north.querySelector('.server-icon-text');
  picture.dispatch('error');
  assert.equal(north.querySelector('.server-icon-text').style.display, '');
  servers[0].name = 'New Name';
  servers.reverse();
  app._renderServerBar();
  const [other, renamed] = doc.querySelectorAll('.remote');
  assert.equal(other.querySelector('.server-icon-text').textContent, '𐐀');
  assert.equal(renamed.dataset.serverTone, north.dataset.serverTone);
  assert.equal(renamed.querySelector('.server-icon-text').textContent, 'NN');
});

test('an invite keeps its destination and code, and an invalid address stays in the form', async () => {
  const doc = page();
  doc.body.innerHTML = read('public/app.html').split('id="add-server-modal"')[1].split('<!-- Timezone')[0];
  doc.body.setAttribute('id', 'add-server-modal');
  doc.getElementById = id => id === 'add-server-modal' ? doc.body : doc.body.querySelector('#' + id);
  const opened = [];
  const app = load(doc, ['ui', 'server-bar'], { URL, window: { open: (...args) => opened.push(args) } });
  const address = doc.getElementById('server-url-input');
  const code = doc.getElementById('server-invite-input');
  for (const invalid of ['', 'ftp://example.test', 'https://a b', 'https://user:pass@example.test']) {
    address.value = invalid;
    await app._addServer();
    assert.equal(doc.activeElement, address);
    assert.equal(address.getAttribute('aria-invalid'), 'true');
    assert.ok(doc.getElementById('server-field-error').textContent);
    assert.equal(opened.length, 0);
  }
  app._serverFieldError();
  assert.equal(address.getAttribute('aria-invalid'), null);
  for (const [input, invite, expected] of [
    ['localhost:3100/community/', 'hello world', 'https://localhost:3100/community/?invite=hello+world'],
    ['https://hub.test/?invite=staff', '', 'https://hub.test/?invite=staff'],
    ['http://hub.test/invite/staff', '', 'http://hub.test/invite/staff'],
  ]) {
    address.value = input;
    code.value = invite;
    await app._addServer();
    assert.deepEqual(opened.pop(), [expected, '_blank', 'noopener']);
  }
  address.value = 'hub.test';
  assert.equal(app._serverDestination().invite, false);
});

test('invite, server and audio dialogs wrap Tab and return to the launcher on Escape', () => {
  const markup = read('public/app.html');
  for (const id of ['invite-links', 'add-server', 'manage-servers', 'server-sync', 'music', 'music-queue', 'sound']) {
    const doc = page();
    doc.body.innerHTML = '<button id="launch"></button>';
    const modal = doc.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = id + '-modal';
    doc.body.appendChild(modal);
    const opener = doc.getElementById('launch');
    const app = load(doc, ['ui']);
    const heading = doc.createElement('h3');
    heading.tabIndex = -1;
    const first = doc.createElement('button'), last = doc.createElement('button');
    first.tabIndex = last.tabIndex = 0;
    const disabled = doc.createElement('button');
    disabled.tabIndex = 0;
    disabled.disabled = true;
    modal.append(heading, first, last, disabled);
    app._bindEscapeShortcuts();
    app._openSurfaceDialog(modal, opener);
    heading.focus();
    const key = (key, shiftKey) => doc.listeners.keydown[0]({
      key, shiftKey, target: doc.activeElement, preventDefault() {}, stopImmediatePropagation() {},
    });
    key('Tab', true);
    assert.equal(doc.activeElement, last, id);
    key('Tab', false);
    assert.equal(doc.activeElement, first, id);
    key('Tab', true);
    assert.equal(doc.activeElement, last, id);
    key('Escape', false);
    assert.equal(modal.style.display, 'none', id);
    assert.equal(doc.activeElement, opener, id);
  }
  assert.match(markup, /id="invite-links-modal" role="dialog" aria-modal="true" aria-labelledby="invite-links-heading"/);
  assert.match(markup, /<h3 id="invite-links-heading" tabindex="-1">/);
});

test('sync opens once while pending and offers an in-dialog retry after failure', async () => {
  const doc = page();
  const html = read('public/app.html');
  const rail = html.match(/<nav class="server-bar"[\s\S]*?<\/nav>/)[0];
  const add = html.match(/<div class="modal-overlay" id="add-server-modal"[\s\S]*?<!-- Timezone/)[0];
  const sync = html.match(/<div class="modal-overlay" id="server-sync-modal"[\s\S]*?<!-- Channel context menu/)[0];
  doc.body.innerHTML = rail + add.split('<!-- Timezone')[0] + sync.split('<!-- Channel context')[0];
  const app = load(doc, ['ui', 'server-bar'], {
    window: { addEventListener() {} }, sessionStorage: { getItem() { return null; } }, setInterval() {},
  });
  let attempts = 0;
  let complete;
  Object.assign(app, {
    serverManager: {
      startPolling() {}, servers: [], reconcileWithDesktop() {},
      checkAll() { attempts++; return new Promise((resolve, reject) => { complete = { resolve, reject }; }); },
    },
    _renderServerBar() {}, _pushServerListToServer() {},
  });
  app._setupServerBar();
  const run = doc.getElementById('sync-servers-btn');
  const retry = doc.getElementById('server-sync-retry');
  const result = doc.getElementById('server-sync-result');
  run.click();
  run.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(result.textContent, t('habitat.syncingServers'));
  complete.reject(new Error('offline'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.textContent, t('servers.sync_failed'));
  assert.equal(retry.hidden, false);
  retry.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  complete.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.textContent, t('servers.sync_up_to_date'));
  assert.ok(retry.hidden);
  doc.getElementById('server-sync-close').click();
  assert.equal(doc.activeElement, run);
});

test('switcher groups searchable plain names, skips hidden rows and moves selection past headings', () => {
  const doc = page();
  const app = load(doc, ['channels']);
  const rooms = [
    { code: 'dm', is_dm: 1, dm_target: { id: 5, username: 'kim' }, unreadCount: 104 },
    { code: 'voice', voice_enabled: 1, text_enabled: 0, media_enabled: 0, unreadCount: 4 },
    { code: 'text', unreadCount: 5 }, { code: 'temp', is_temp_voice: 1 },
    { code: 'disabled', is_temp_voice: 1, voice_enabled: 0, unreadCount: 9 },
    { code: 'group', is_dm: 1, is_group: 1 }, { code: 'hidden', id: 99 },
    { code: 'orphan', parent_channel_id: 99 }, { code: 'nsfw', is_nsfw: 1 },
    { code: 'active', is_nsfw: 1 }, { code: 'sub', parent_channel_id: 3 },
  ];
  Object.assign(app, {
    channels: rooms.map((ch, i) => ({ id: i + 1, name: ch.code, ...ch })),
    currentChannel: 'active', _getHiddenChannels: () => ['hidden', 'active'], _hideNsfw: () => true,
    unreadCounts: { disabled: 0 }, _mentionCountFor: code => code === 'voice' ? 2 : 0,
    _groupName: () => 'Friends', _getNickname: () => 'Kimi', switchChannel(code) { this.picked = code; },
  });
  app._openQuickSwitcher();
  const results = doc.getElementById('quick-switcher-results');
  const input = doc.getElementById('quick-switcher-input');
  const rows = () => results.querySelectorAll('.quick-switcher-item');
  const byCode = code => rows().find(el => el.dataset.code === code);
  assert.deepEqual(results.querySelectorAll('.qs-group').map(el => el.textContent), ['Channels', 'Voice rooms', 'Direct messages']);
  assert.deepEqual(rows().map(el => el.dataset.kind), ['text', 'text', 'text', 'text', 'voice', 'voice', 'dm', 'dm']);
  for (const code of ['hidden', 'orphan', 'nsfw']) assert.equal(byCode(code), undefined);
  assert.ok(byCode('active') && byCode('sub'));
  assert.equal(byCode('dm').querySelector('.qs-badge').textContent, '99+');
  assert.equal(byCode('dm').querySelector('.qs-name').textContent, 'Kimi');
  assert.equal(byCode('group').querySelector('.qs-icon').dataset.habitatMark, 'members');
  assert.equal(byCode('voice').querySelector('.qs-badge').textContent, '2');
  assert.equal(byCode('temp').querySelector('.qs-icon').dataset.habitatMark, 'voice');
  assert.ok(byCode('text').querySelector('.qs-unread'));
  assert.equal(byCode('disabled').querySelector('.qs-unread'), null);
  for (const value of ['#missing', '@missing', '👥', 'missing']) {
    input.value = value;
    input.dispatch('input');
    assert.equal(rows().length, 0);
    assert.equal(results.children.length, 1);
    assert.equal(results.querySelector('[role="status"]').textContent, 'No conversations match');
    input.dispatch('keydown', { key: 'Enter' });
    assert.equal(app.picked, undefined);
  }
  input.value = 'friends'; input.dispatch('input');
  assert.equal(rows()[0].dataset.code, 'group');
  input.value = ''; input.dispatch('input');
  for (let i = 1; i < rows().length; i++) input.dispatch('keydown', { key: 'ArrowDown' });
  const last = rows().at(-1);
  assert.equal(last.scrolled, 'nearest');
  assert.deepEqual(results.querySelectorAll('.selected'), [last]);
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(app.picked, last.dataset.code);
  assert.equal(doc.getElementById('quick-switcher-overlay'), null);
});

test('switcher searches by kind or unread state, preserves literal names and labels duplicate destinations', () => {
  const doc = page();
  const app = load(doc, ['channels']);
  Object.assign(app, {
    channels: [
      { code: 'first', name: 'Lounge', category: 'Design <Lab>' },
      { code: 'second', name: 'Lounge', category: 'Events' },
      { code: 'voice', name: 'Lounge', is_temp_voice: 1 },
      { code: 'dm', is_dm: 1, dm_target: { id: 2, username: 'lriver' } },
      { code: 'literal', name: '!News' },
    ],
    serverSettings: { server_name_effective: 'Studio' }, _getHiddenChannels: () => [],
    unreadCounts: { dm: 1, second: 2 }, _getNickname: () => 'Lou',
  });
  app._openQuickSwitcher();
  const input = doc.getElementById('quick-switcher-input');
  const results = doc.getElementById('quick-switcher-results');
  const matches = query => {
    input.value = query;
    input.dispatch('input');
    return results.querySelectorAll('[role="option"]');
  };
  assert.equal(input.placeholder, t('habitat.switcherPrompt'));
  assert.equal(doc.getElementById(input.getAttribute('aria-describedby')).textContent, t('habitat.switcherTip'));
  const texts = matches('#lounge');
  assert.deepEqual(texts.map(row => row.querySelector('.qs-context').textContent), ['Design <Lab>', 'Events']);
  assert.deepEqual(texts.map(row => row.querySelector('.qs-icon').dataset.habitatMark), ['hash', 'hash']);
  for (const [query, codes] of [
    ['@', ['dm']], ['@Lou', ['dm']], ['@LRiver', ['dm']], ['#', ['first', 'second', 'literal']],
    ['! lounge', ['voice']], ['!News', ['literal']], ['*', ['second', 'dm']], ['* lounge', ['second']],
  ]) {
    const rows = matches(query);
    assert.deepEqual(rows.map(row => row.dataset.code), codes);
    assert.equal(input.getAttribute('aria-activedescendant'), rows[0].id);
    assert.equal(rows[0].getAttribute('aria-selected'), 'true');
  }
  assert.equal(matches('@')[0].querySelector('.qs-context'), null);
  assert.equal(matches('@')[0].querySelector('.qs-face').dataset.habitatAvatarId, '2');
  const choices = matches('#');
  input.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(input.getAttribute('aria-activedescendant'), choices[1].id);
  assert.deepEqual(choices.map(row => row.getAttribute('aria-selected')), ['false', 'true', 'false']);
  choices[2].dispatch('pointermove', { pointerType: 'mouse' });
  assert.equal(input.getAttribute('aria-activedescendant'), choices[2].id);
  assert.deepEqual(choices.map(row => row.getAttribute('aria-selected')), ['false', 'false', 'true']);
  assert.deepEqual(matches('@Nobody'), []);
  assert.equal(input.hasAttribute('aria-activedescendant'), false);
});

test('switcher contains Tab with the optional DM action and returns focus on Escape or scrim dismissal', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="opener"></button>';
  const app = load(doc, ['channels', 'ui']);
  Object.assign(app, { channels: [], _getHiddenChannels: () => [] });
  const opener = doc.getElementById('opener');
  opener.focus();
  app._openQuickSwitcher();
  doc.getElementById('quick-switcher-input').focus();
  app._openQuickSwitcher();
  const overlay = doc.getElementById('quick-switcher-overlay');
  const input = doc.getElementById('quick-switcher-input');
  const tab = (target, shiftKey) => overlay.dispatch('keydown', { key: 'Tab', target, shiftKey });
  assert.ok(tab(input, false).defaultPrevented);
  assert.equal(doc.activeElement, input);
  const action = doc.querySelector('.quick-switcher-box').appendChild(doc.createElement('button'));
  assert.ok(tab(input, true).defaultPrevented);
  assert.equal(doc.activeElement, action);
  assert.ok(tab(action, false).defaultPrevented);
  assert.equal(doc.activeElement, input);
  assert.equal(tab(input, false).defaultPrevented, false);
  app._bindEscapeShortcuts();
  doc.listeners.keydown[0]({ key: 'Escape', target: input, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(doc.activeElement, opener);
  app._openQuickSwitcher();
  doc.getElementById('quick-switcher-input').focus();
  doc.getElementById('quick-switcher-overlay').click();
  assert.equal(doc.activeElement, opener);
  assert.equal(doc.getElementById('quick-switcher-overlay'), null);
});

test('the centered Grafit switcher caps the viewport, keeps results scrollable and uses the shared active surface', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const base = read('public/css/style-gallery-ferry-forums.css');
  assert.match(theme, /#quick-switcher-overlay \{ align-items: center;/);
  assert.match(theme, /#quick-switcher-overlay > \.quick-switcher-box \{[^}]*width: min\(36rem, 100%\); max-height: calc\(100dvh - 2rem\)/);
  assert.match(base, /#quick-switcher-results \{[^}]*overflow-y: auto;/);
  assert.match(theme, /#quick-switcher-results \{[^}]*flex: 1 1 auto; min-height: 0; max-height: none;/);
  assert.match(theme, /\.quick-switcher-item\.selected \{ background: var\(--bg-active\)/);
  assert.match(theme, /\.qs-context \{[^}]*margin-inline-start: auto;[^}]*color: var\(--text-muted\)/);
});

test('a long channel list leaves room for each switcher section', () => {
  const doc = page();
  const app = load(doc, ['channels']);
  const channels = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, code: 'c' + i, name: 'room' + i }));
  channels.push({ id: 30, code: 'dm', is_dm: 1, dm_target: { id: 2, username: 'ada' } });
  Object.assign(app, { channels, _getHiddenChannels: () => [], unreadCounts: {}, _getNickname: () => 'Ada' });
  app._openQuickSwitcher();
  const results = doc.getElementById('quick-switcher-results');
  const kinds = results.querySelectorAll('.quick-switcher-item').map(row => row.dataset.kind);
  assert.equal(kinds.filter(kind => kind === 'text').length, 6);
  assert.deepEqual(kinds.filter(kind => kind === 'dm'), ['dm']);
});

test('one Escape dismisses one surface in order and settles just the selected dialog', async () => {
  const doc = page();
  doc.body.innerHTML = '<div id="settings" class="modal-overlay"></div><div id="image-lightbox"></div>';
  const app = load(doc, ['ui', 'utilities', 'media']);
  app._hideImageContextMenu = () => {};
  const settings = doc.getElementById('settings');
  const lightbox = doc.getElementById('image-lightbox');
  let dismissals = 0, reads = 0;
  settings.addEventListener('modal-dismiss', () => {
    assert.equal(settings.style.display, 'none');
    dismissals++;
  });
  app._markAllRead = () => reads++;
  app.socket = { connected: true };
  let laterHandlers = 0;
  app._bindEscapeShortcuts();
  doc.addEventListener('keydown', () => laterHandlers++);
  const escape = (mods = {}) => {
    const e = { key: 'Escape', target: doc.activeElement || doc.body, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...mods };
    for (const fn of doc.listeners.keydown) { fn(e); if (e.stopped) break; }
    return e;
  };
  const answer = app._showConfirmModal('Confirm', 'Continue?');
  const switcher = doc.createElement('div');
  switcher.id = 'quick-switcher-overlay';
  doc.body.appendChild(switcher);
  assert.ok(escape({ shiftKey: true }).prevented);
  assert.equal(reads, 1);
  assert.equal(switcher.parentNode, doc.body);
  escape();
  assert.equal(switcher.parentNode, null);
  assert.notEqual(lightbox.style.display, 'none');
  escape();
  assert.equal(lightbox.style.display, 'none');
  assert.ok(doc.getElementById('confirm-modal-ok'));
  escape();
  assert.equal(await answer, false);
  assert.equal(doc.getElementById('confirm-modal-ok'), null);
  for (const promise of [() => app._askChoice('Choose', '', [{ id: 'x', label: 'X' }]),
    () => app._showPromptModal('Name', '')]) {
    const pending = promise(); escape(); assert.equal(await pending, null);
  }
  assert.equal(dismissals, 0);
  escape();
  assert.equal(dismissals, 1);
  assert.equal(laterHandlers, 0);
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) escape({ shiftKey: true, [mod]: true });
  assert.equal(laterHandlers, 3);
  assert.equal(reads, 1);
  assert.doesNotThrow(() => escape());
});

test('Escape in an open Settings select closes only its picker', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="settings-modal" class="modal-overlay"><select id="category-layout-select"></select></div>';
  const app = load(doc, ['ui', 'utilities', 'media']);
  const settings = doc.getElementById('settings-modal');
  const select = doc.getElementById('category-layout-select');
  let open = true;
  // A customizable select matches :open while its picker shows. The browser closes the picker itself.
  const matches = select.matches;
  select.matches = selector => selector === ':open' ? open : matches(selector);
  app._bindEscapeShortcuts();
  const escape = () => {
    const e = { key: 'Escape', target: select, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; } };
    for (const fn of doc.listeners.keydown) { fn(e); if (e.stopped) break; }
    return e;
  };
  const first = escape();
  assert.equal(first.prevented, undefined, 'the picker keeps its own Escape');
  assert.notEqual(settings.style.display, 'none');
  open = false;
  escape();
  assert.equal(settings.style.display, 'none', 'the next Escape closes Settings');
});

test('Escape steps through context, reaction, theme, search and thread before jumping', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="message-area"></div><div id="thread-panel"></div><div id="search-container"></div>' +
    '<div id="theme-popup"></div><div class="reaction-picker"></div><div class="reaction-full-picker"></div>' +
    '<div id="channel-ctx-menu" class="channel-ctx-menu"></div>';
  const app = load(doc, ['ui', 'channel-context', 'search', 'emoji-picker']);
  Object.assign(app, {
    currentChannel: 'a', _ctxMenuEl: doc.getElementById('channel-ctx-menu'), _searchSeq: 3,
    _searchState: { __public__: { open: true } }, _closeThread() { doc.getElementById('thread-panel').remove(); },
    _jumpToLatest() { this.jumped = true; },
  });
  app._bindEscapeShortcuts();
  const key = () => doc.listeners.keydown[0]({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
  key(); assert.equal(app._ctxMenuEl.style.display, 'none');
  assert.ok(doc.querySelector('.reaction-full-picker'));
  key(); assert.equal(doc.querySelector('.reaction-full-picker'), null);
  assert.ok(doc.querySelector('.reaction-picker'));
  key(); assert.equal(doc.querySelector('.reaction-picker'), null);
  assert.notEqual(doc.getElementById('theme-popup').style.display, 'none');
  key(); assert.equal(doc.getElementById('theme-popup').style.display, 'none');
  assert.ok(app._searchState.__public__.open);
  key(); assert.equal(app._searchState.__public__, undefined);
  assert.equal(app._searchSeq, 4, 'late results from the closed search will be ignored');
  assert.equal(doc.getElementById('search-container').style.display, 'none');
  assert.ok(doc.getElementById('thread-panel'));
  key(); assert.equal(doc.getElementById('thread-panel'), null); assert.equal(app.jumped, undefined);
  key(); assert.equal(app.jumped, true);
});

// Crossing the desktop breakpoint replaces the layout's menu button while Haven keeps the dialog.
function replaceServerMenuButton(doc) {
  const old = doc.querySelector('[aria-controls="server-menu"]');
  const next = doc.createElement('button');
  next.setAttribute('aria-controls', 'server-menu');
  old.parentNode.appendChild(next);
  old.remove();
  return next;
}

test('Themes restores the current server menu opener on Escape and Close', () => {
  const doc = page();
  doc.body.innerHTML = '<button aria-controls="server-menu">Server</button><div data-habitat-menu id="server-menu"><button id="theme-popup-toggle">Themes</button></div>'
    + '<div id="theme-popup"><input id="theme-search"><button id="theme-popup-close">Close</button></div>'
    + '<button id="sidebar-toggle-btn"></button><aside id="right-sidebar"></aside><button id="logout-btn"></button>';
  const app = load(doc, ['ui'], { window: { addEventListener() {} }, localStorage: { getItem: () => null }, CSS: { escape: String } });
  app._bindAppChrome();
  const menu = doc.getElementById('server-menu');
  const popup = doc.getElementById('theme-popup');
  popup.style.display = 'none';
  for (const close of [() => pressKey(doc, 'Escape'), () => doc.getElementById('theme-popup-close').click()]) {
    menu.hidden = false;
    const themes = doc.getElementById('theme-popup-toggle');
    themes.focus();
    themes.click();
    menu.hidden = true;
    assert.equal(popup.style.display, 'flex');
    doc.getElementById('theme-search').focus();
    const trigger = replaceServerMenuButton(doc);
    close();
    assert.equal(popup.style.display, 'none');
    assert.equal(doc.activeElement, trigger);
  }
});

test('Settings Escape returns to the account gear or the server menu that forwarded its click', () => {
  const doc = page();
  doc.body.innerHTML = '<button aria-controls="server-menu">Server</button><div id="server-menu" data-habitat-menu><button id="admin-settings">Server settings</button></div>'
    + '<button id="open-settings-btn"></button><div class="modal-overlay" id="settings-modal"><button id="close-settings-btn"></button></div>'
    + '<button id="change-password-btn"></button><button id="delete-account-btn"></button>';
  const app = load(doc, ['ui', 'settings'], { window: {}, CSS: { escape: String } });
  Object.assign(app, { _snapshotAdminSettings() {}, _syncSettingsNav() {} });
  app._bindSettings();
  app._bindEscapeShortcuts();
  const modal = doc.getElementById('settings-modal'), menu = doc.getElementById('server-menu');
  const gear = doc.getElementById('open-settings-btn'), forwarded = doc.getElementById('admin-settings');
  forwarded.addEventListener('click', () => gear.click());
  for (const opener of [gear, forwarded]) {
    menu.hidden = opener === gear;
    opener.focus();
    opener.click();
    menu.hidden = true;
    assert.equal(modal.style.display, 'flex');
    doc.getElementById('close-settings-btn').focus();
    const trigger = replaceServerMenuButton(doc);
    pressKey(doc, 'Escape');
    assert.equal(modal.style.display, 'none');
    assert.equal(doc.activeElement, opener === gear ? gear : trigger);
  }
  const sidebar = doc.createElement('aside');
  sidebar.setAttribute('data-haven-region', 'navigation-sidebar');
  doc.body.appendChild(sidebar);
  sidebar.appendChild(gear);
  const drawer = doc.createElement('button');
  drawer.id = 'mobile-menu-btn';
  doc.body.appendChild(drawer);
  assert.equal(app._surfaceTrigger(gear), drawer, 'a closed phone drawer leaves the header menu button visible');
});

test('Escape on a member profile restores the row and leaves a draft focused for a hover preview', () => {
  const doc = page();
  doc.body.innerHTML = '<div class="user-item" data-user-id="7" role="listitem" tabindex="0"><button class="user-item-name" tabindex="-1">Deniz</button></div><textarea></textarea>';
  const app = load(doc, ['ui', 'users'], { clearInterval });
  app._bindEscapeShortcuts();
  const row = doc.querySelector('.user-item'), draft = doc.querySelector('textarea');
  row.isConnected = true;
  app._profilePopupAnchor = row;
  for (const hover of [false, true]) {
    app._isHoverPopup = hover;
    const card = doc.createElement('div');
    card.id = 'profile-popup';
    card.className = 'profile-popup';
    card.innerHTML = '<button class="profile-popup-close">Close</button>';
    doc.body.appendChild(card);
    (hover ? draft : row.querySelector('.user-item-name')).focus();
    pressKey(doc, 'Escape');
    assert.equal(doc.getElementById('profile-popup'), null);
    assert.equal(doc.activeElement, hover ? draft : row);
  }
});

test('the thread mention row keeps its bell, count and localized action when the tooltip takes the title', () => {
  const doc = page();
  doc.body.innerHTML = read('public/app.html').match(/<button id="thread-mentions-pill"[^>]*>[\s\S]*?<\/button>/)[0];
  const button = doc.getElementById('thread-mentions-pill');
  const count = doc.getElementById('thread-mentions-pill-count');
  const app = load(doc, ['threads'], { t: (key, { count }) => key + ' ' + count });
  assert.equal(button.firstChild.getAttribute('data-habitat-mark'), 'bell');
  assert.equal(button.firstChild.getAttribute('aria-hidden'), 'true');
  app.currentChannel = 'room';
  app._threadMentions = { room: Array(12) };
  app._updateThreadMentionsPill();
  assert.equal(count.textContent, '12');
  assert.equal(button.style.display, '');
  assert.equal(button.getAttribute('aria-label'), 'thread_runtime.mention_other 12');
  button.removeAttribute('title');
  assert.match(read('plugins/HabitatLayout.plugin.js'), /'data-i18n': 'header.thread_mentions', 'data-habitat-mentions-label'/);
  assert.match(read('themes/habitat-grafit.theme.css'), /#habitat-channel-actions-sheet #thread-mentions-pill::after \{ content: none;/);
  app._threadMentions.room = [];
  app._updateThreadMentionsPill();
  assert.equal(button.style.display, 'none');
});

test('the history banner counts the incoming messages below its NEW divider', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="messages"></div>';
  const feed = doc.getElementById('messages');
  doc.createDocumentFragment = () => doc.createElement('fragment');
  const append = feed.appendChild.bind(feed);
  feed.appendChild = fragment => fragment.children.forEach(append);
  const insert = feed.insertBefore.bind(feed);
  feed.insertBefore = (node, ref) => node.tagName === 'fragment'
    ? node.children.forEach(row => insert(row, ref)) : insert(node, ref);
  feed.getBoundingClientRect = () => ({ top: 0, bottom: 400 });
  const find = feed.querySelector.bind(feed);
  feed.querySelector = selector => find(selector.replace(':scope > ', ''));
  feed.style.removeProperty = key => delete feed.style[key];
  const app = load(doc, ['messages'], { requestAnimationFrame() {}, MutationObserver: class { observe() {} } });
  Object.assign(app, {
    user: { id: 7 }, _isForumFeed: () => false, _isDmContainer: () => false,
    _createMessageEl(msg) {
      const row = doc.createElement('div');
      row.setAttribute('data-msg-id', msg.id);
      return row;
    },
    _fetchLinkPreviews() {}, _setupVideos() {}, _decryptE2EImages() {}, _decryptE2EFiles() {},
    _scrollToBottom() {}, _markRead() {},
  });
  const history = [{ id: 11, user_id: 8 }, { id: 12, user_id: 7 }, { id: 13, type: 'notice' },
    { id: 14, user_id: '7' }, { id: 15, user_id: null }, { id: 16, user_id: 8 }];
  function result() {
    const divider = doc.getElementById('new-messages-divider');
    return [feed.dataset.openingUnread, divider && Number(feed.children[feed.children.indexOf(divider) + 1].dataset.msgId)];
  }
  function render(marker, snapshot, complete = true) {
    if (snapshot == null) delete feed.dataset.openingUnread;
    else feed.dataset.openingUnread = String(snapshot);
    app._noMoreHistory = complete;
    app._openingUnreads = null;
    app._renderMessages(history, marker);
    return result();
  }
  assert.deepEqual(render(15, 4), ['1', 16], 'a newer read receipt supersedes a stale sidebar count');
  assert.deepEqual(render(11, 0), ['2', 15], 'skip self and membership notices, count a relayed message');
  assert.deepEqual(render(0, 0), ['3', 11], 'the entire conversation can be unread');
  assert.deepEqual(render(16, 4), ['0', null], 'caught up');
  assert.deepEqual(render(2, 103, false), ['103', null], 'older unread messages are outside this page');
  app._renderMessages(history, 16);
  app._prependMessages([{ id: 5, user_id: 7 }, { id: 6, user_id: 8 }]);
  assert.deepEqual(result(), ['103', null], 'the original marker still predates both loaded pages');
  app._prependMessages([{ id: 2, user_id: 8 }, { id: 3, user_id: 7 }, { id: 4, type: 'notice' }]);
  assert.deepEqual(result(), ['4', 6], 'crossing the original marker finds the first incoming row on the previous page');
  app._renderMessages(history, 16);
  assert.deepEqual(result(), ['4', null], 'refreshing at the live end keeps the opening total and the divider offscreen');
  app._prependMessages([{ id: 5, user_id: 7 }, { id: 6, user_id: 8 }]);
  assert.deepEqual(result(), ['4', 6], 'returning to the boundary restores one divider without double-counting');
  assert.deepEqual(render(undefined, 4), ['0', null], 'a jump to a search result has no read boundary');
  assert.deepEqual(render(11, null), [undefined, 15], 'a dismissed or muted banner stays closed');
  // The server's read position can be newer than the message explicitly marked for later.
  const storage = new Map();
  const sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  Object.assign(app, load(doc, ['message-actions', 'channels'], { sessionStorage }), {
    currentChannel: 'room', unreadCounts: {}, _updateBadge() {},
  });
  app._markMessageUnread(feed.querySelector('[data-msg-id="12"]'));
  assert.deepEqual(result(), ['5', 12], 'include the selected own message and skip the divider');
  assert.equal(app.unreadCounts.room, 5);
  const reload = load(doc, ['message-actions'], { sessionStorage });
  reload.user = { id: 8 };
  assert.equal(reload._manualUnreadPositions().room, undefined);
  reload.user = app.user;
  const mark = reload._manualUnreadPositions().room;
  assert.deepEqual([mark.first, mark.count], [12, 5]);
  app._openingManualUnread = mark;
  const requests = [];
  app.socket = { emit: (...args) => requests.push(args) };
  app._requestOpeningHistory('room');
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [['get-messages', { code: 'room', around: 12 }]]);
  assert.deepEqual(render(undefined, 5), ['5', 12]);
  assert.equal(app.unreadCounts.room, 0);
  assert.equal(app._manualUnreadPositions().room, undefined);
});

test('bulk read waits for success then clears and persists all mention indicators', () => {
  const doc = page(), saved = new Map();
  doc.body.innerHTML = '<ul id="messages" data-opening-unread="2"></ul>';
  const localStorage = { setItem: (k, v) => saved.set(k, v), getItem: k => saved.get(k) };
  const app = load(doc, ['channel-context', 'mentions', 'threads'], { localStorage });
  let redraws = 0, reply;
  const events = [];
  Object.assign(app, {
    channels: [{ code: 'a', unreadCount: 2, latestMessageId: 23 }], unreadCounts: { a: 2, dm: 3 },
    _channelMentionIds: { a: new Set([22]) }, _unseenMentions: [{ c: 'a', id: 22 }],
    _threadMentions: { a: [{ parentId: 4 }] }, forumUnread: { f: 1 },
    _showToast() {}, _updateTabTitle() {}, _updateDesktopBadge() {}, _renderChannels() { redraws++; },
    socket: { emit(event, data, cb) { events.push(event); if (cb) reply = cb; } },
  });
  app._markAllRead(); reply({ error: 'offline' });
  assert.equal(doc.getElementById('messages').getAttribute('data-opening-unread'), '2');
  assert.equal(app._unseenMentions.length, 1); assert.equal(redraws, 0);
  app._markAllRead(); reply({ ok: true });
  assert.equal(doc.getElementById('messages').getAttribute('data-opening-unread'), null);
  assert.deepEqual(Object.keys(app._channelMentionIds), []);
  assert.equal(app._unseenMentions.length, 0); assert.deepEqual(Object.keys(app._threadMentions), []);
  assert.equal(saved.get('haven_unseen_mentions'), '[]');
  assert.equal(saved.get('haven_mentions_seen_upto'), '23');
  assert.equal(saved.get('haven_thread_mentions'), '{}');
  assert.deepEqual(app.unreadCounts, { a: 0, dm: 0 });
  assert.equal(app.channels[0].unreadCount, 0); assert.equal(redraws, 1);
  assert.deepEqual(events, ['mark-all-read', 'mark-all-read', 'mark-forum-read']);
});

test('toast routing, deadlines, overlapping pause reasons and newest-only dedupe', () => {
  const doc = page();
  const timers = new Map();
  let now = 0, seq = 0;
  const app = load(doc, ['utilities'], {
    Date: { now: () => now },
    setTimeout(fn, ms) { timers.set(++seq, { due: now + ms, fn }); return seq; },
    clearTimeout(id) { timers.delete(id); },
  });
  const tick = ms => {
    now += ms;
    for (const [id, timer] of timers) if (timer.due <= now) { timers.delete(id); timer.fn(); }
  };
  app._showToast('no container');
  const markup = read('public/app.html').match(/<div id="toast-container">.*?<\/div><\/div>/s)[0];
  doc.body.innerHTML = markup;
  const wrapper = doc.getElementById('toast-container');
  const [status, alert] = wrapper.children;
  assert.equal(wrapper.getAttribute('role'), null);
  assert.deepEqual(wrapper.children.map(el => el.getAttribute('role')), ['status', 'alert']);
  for (const [type, duration] of [['success', 2500], ['info', 4000], ['warning', 6000], ['error', 7000]]) {
    app._showToast('notice', type);
    const region = type === 'error' ? alert : status;
    assert.equal(region.querySelector('button'), null);
    assert.equal(region.children[0].textContent, 'notice');
    assert.equal(wrapper.querySelector('.toast').style['--toast-exit-delay'], duration - 250 + 'ms');
    tick(duration - 1); assert.equal(region.children.length, 1);
    tick(1); assert.equal(region.children.length, 0);
  }
  app._showToast('legacy', 'error', 6000);
  const error = wrapper.querySelector('.toast');
  assert.equal(error.querySelector('.toast-action-btn'), null);
  assert.equal(error.querySelector('.toast-dismiss').getAttribute('aria-label'), t('modals.common.dismiss'));
  tick(1000); error.dispatch('mouseenter'); tick(6500);
  error.dispatch('focusin'); error.dispatch('mouseleave');
  assert.equal(error.style.animationPlayState, 'running, paused');
  assert.equal(alert.children.length, 1);
  error.dispatch('focusout', { relatedTarget: null }); tick(4999);
  assert.equal(alert.children.length, 1); tick(1); assert.equal(alert.children.length, 0);
  let clicked;
  const action = onClick => ({ label: 'Reply', onClick });
  app._showToast('call', 'info', action(() => { clicked = 'old'; }), 1000);
  const call = wrapper.querySelector('.toast'), btn = call.querySelector('.toast-action-btn');
  assert.equal(call.children.at(-1).className, 'toast-dismiss');
  assert.equal(call.style['--toast-exit-delay'], '7750ms');
  const exit = { animationName: 'toastOut', currentTime: 5000 };
  call.isConnected = true;
  call.getAnimations = () => [exit];
  tick(5000); call.dispatch('focusin');
  app._showToast('call', 'info', action(() => { clicked = 'new'; }));
  assert.equal(status.children.length, 1); assert.equal(call.querySelector('button'), btn);
  assert.equal(exit.currentTime, 0);
  tick(9000); assert.equal(status.children.length, 1);
  call.dispatch('focusout', { relatedTarget: btn }); tick(9000);
  assert.equal(call.style.animationPlayState, 'running, paused');
  call.dispatch('focusout', { relatedTarget: null }); tick(7999);
  assert.equal(status.children.length, 1);
  btn.dispatch('click'); assert.equal(clicked, 'new'); assert.equal(status.children.length, 0);
  app._showToast('same', 'info'); app._showToast('same', 'error'); app._showToast('same', 'info');
  assert.equal(status.children.length, 2); assert.equal(alert.children.length, 1);
  tick(3000); app._showToast('same', 'info'); tick(1000); assert.equal(status.children.length, 1);
  tick(3000); assert.equal(status.children.length, 0);
  let acted = false;
  app._showToast('dismiss only', 'success', action(() => { acted = true; }));
  wrapper.querySelector('.toast').querySelector('.toast-dismiss').click();
  assert.equal(acted, false);
  assert.equal(status.children.length, 0);
  app._showToast('short', 'info');
  const short = wrapper.querySelector('.toast');
  const composer = doc.createElement('textarea');
  composer.id = 'message-input';
  doc.body.appendChild(composer);
  short.querySelector('.toast-dismiss').focus();
  short.dispatch('focusin'); tick(5000);
  assert.equal(status.children.length, 1, 'focus on a plain notice pauses its deadline');
  short.querySelector('.toast-dismiss').click();
  assert.equal(status.children.length, 0);
  assert.equal(app._activeToasts.length, 0);
  assert.equal(doc.activeElement, composer);
});

test('Grafit keeps private text upright with a lock and caps the opaque phone banner in layout CSS', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.channel-item\.private-channel \.channel-name\s*\{[^}]*opacity: 1;[^}]*font-style: normal;/);
  assert.match(theme, /\.private-channel:not\(\.sub-channel-item, \.dm-item\) > \.channel-hash \{[^}]*mask: var\(--hb-icon-hash-locked\)/);
  assert.match(theme, /\.private-channel\[data-habitat-voice-room\][^{]*\.channel-hash \{\s*mask-image: var\(--hb-icon-voice-locked\)/);
  assert.match(theme, /\.channel-hash > \.haven-glyph \{ display: none;/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*[^{}]*\.toast-action-btn \{ min-height: 2\.75rem;/);
  assert.match(layout, /@media \(max-width: 768px\) \{\s*\/\*[^*]*\*\/\s*html\[data-habitat-layout\] \.main\.has-banner:not\(\.banner-mode-shaded\):not\(\.banner-mode-minimal\):not\(\.banner-mode-transparent\) > #server-banner-display \{\s*max-height: 3rem;\s*\}/);
});

test('Escape leaves self-clearing fields alone and Shift+Escape is not fired by typing, repeats or offline', () => {
  const ui = read('public/js/modules/app-ui.js');
  const handler = ui.slice(ui.indexOf('_bindEscapeShortcuts() {'), ui.indexOf('_bindAppChrome() {'));
  const shift = handler.slice(handler.indexOf('if (e.shiftKey)'), handler.indexOf('this._markAllRead()'));
  assert.match(shift, /e\.repeat/);
  assert.match(shift, /closest\?\.\('input, textarea, select, \[contenteditable\]'\)/);
  assert.match(shift, /!this\.socket\?\.connected/);
  const own = handler.indexOf("field?.id === 'settings-search' || field?.id === 'user-search'");
  assert.ok(own > 0, 'the two search fields keep Escape while they hold text');
  assert.ok(handler.indexOf('.bitrate-value, .cfn-input-wrap') > own);
  assert.ok(own < handler.indexOf('if (dismiss(leading, e)) return;'), 'the fields are asked before any surface is closed');
});

test('the open search filters are not clipped by the fixed header', () => {
  const css = read('public/css/style-tags-uploads-search.css');
  assert.match(css, /html\[data-habitat-layout\] \.channel-header:has\(#search-filter-popover\[style\*="flex"\]\) \{ overflow: visible; z-index: 65; \}/);
});

function menuGroups(menu, name = el => el.dataset.action) {
  const groups = [[]];
  for (const el of menu.children) {
    if (el.tagName === 'hr' || el.classList.contains('user-ctx-divider')) groups.push([]);
    else if (el.tagName === 'button') groups.at(-1).push(name(el));
    else if (el.classList.contains('user-ctx-submenu-wrapper')) groups.at(-1).push(name(el.querySelector('button')));
  }
  return groups.map(group => group.join(' '));
}

// These inventories come from the pre-redesign menu builders at HEAD, including alternate states.
test('channel and DM groups retain every original action in source and keyboard order', () => {
  const html = read('public/app.html');
  for (const [id, expected] of [
    ['channel-ctx-menu', ['mark-read mark-all-read mute copy-channel-link join-voice leave-voice',
      'hide-channel rename-channel create-sub-channel organize move-to-parent promote-channel',
      'add-members channel-type channel-functions channel-roles webhooks merge-channel leave-channel delete']],
    ['dm-ctx-menu', ['dm-mark-read mark-all-read dm-mute', 'dm-pin',
      'dm-group-add dm-group-leave dm-group-delete dm-group-delete-all dm-delete']],
  ]) {
    const doc = page();
    const source = html.slice(html.indexOf('<div id="' + id + '"'));
    doc.body.innerHTML = source.slice(0, source.indexOf('\n  </div>') + 9);
    assert.deepEqual(menuGroups(doc.body.children[0]), expected, id);
  }
});

test('the message popup groups permitted actions and renders the inverse of each active toggle', () => {
  const doc = page();
  const app = load(doc, ['message-tools', 'message-nsfw']);
  const msg = doc.createElement('div');
  Object.assign(msg.dataset, { msgId: '12', userId: '1' });
  msg.innerHTML = '<div class="role-menu-widget"></div>';
  Object.assign(app, { user: { isAdmin: true, id: 1 }, _canShareChannelLink: () => true,
    _getMessageAttachments: () => ['file'], _canHighlightMessages: () => true, _fitCtxMenu() {}, _focusContextMenu() {} });
  const link = { href: 'https://example.org', closest() { return this; } };
  const open = () => {
    app._showMessageContextMenu({ target: link, clientX: 0, clientY: 0 }, msg);
    return doc.getElementById('message-context-menu');
  };
  assert.deepEqual(menuGroups(open()), ['copy-href reply quote react edit copy-link',
    'pin thread edit-tags select-messages', 'archive edit-role-menu nsfw highlight-on delete']);
  Object.assign(msg.dataset, { pinned: '1', archived: '1', highlighted: '1', nsfw: '1' });
  const menu = open();
  assert.deepEqual(menuGroups(menu), ['copy-href reply quote react copy-link',
    'unpin thread edit-tags select-messages', 'unarchive edit-role-menu unnsfw highlight-off']);
  assert.deepEqual(menu.querySelectorAll('[aria-checked="true"]').map(el => el.dataset.action), ['unpin', 'unarchive', 'unnsfw', 'highlight-off']);
});

test('member right-click and the gear build the same groups, including the self and group-owner actions', () => {
  const doc = page();
  const app = load(doc, ['context', 'users', 'groups'], { t: key => key });
  const anchor = { closest: () => null, getBoundingClientRect: () => ({ left: 0, bottom: 0 }) };
  Object.assign(app, { user: { isAdmin: true, id: 1 }, currentChannel: 'g',
    channels: [{ name: 'General' }, { code: 'g', is_group: 1, is_dm: 1, created_by: 1, group_members: [{ id: 2 }] }],
    serverSettings: { admin_password_reset_enabled: 'true' }, _canManageBadges: () => true, _hasPerm: () => true,
    _closeProfilePopup() {}, _placeUserContextMenu(menu) { this.groups = menuGroups(menu, btn => btn.textContent.match(/[a-z][\w.]+/)[0]); } });
  const input = doc.createElement('textarea');
  input.id = 'message-input';
  doc.body.appendChild(input);
  app._addQuickRoleMenu = menu => app._memberSubmenu(menu, 'habitat.quickRoles.menu', doc.createElement('div'));
  const place = app._placeUserContextMenu;
  app._placeUserContextMenu = function(menu) {
    place.call(this, menu);
    this.mod = menu.querySelector('[aria-label="habitat.memberMenu.moderation"]')?.children.map(btn => btn.textContent);
  };
  const expected = ['context.view_profile habitat.memberMenu.mention users.direct_message habitat.memberMenu.call mod_cases.add_note',
    'mute.mute_member users.set_nickname', 'habitat.quickRoles.menu habitat.memberMenu.badges', 'habitat.memberMenu.moderation',
    'context.invite_to_channel users.gear_menu.add_to_channel'];
  app._showUserContextMenu({ target: anchor }, 2, 'Member');
  assert.deepEqual(app.groups, expected);
  assert.deepEqual(app.mod, ['habitat.memberMenu.timeout', 'habitat.memberMenu.removeTimeout', 'users.gear_menu.kick',
    'users.gear_menu.ban', 'mod_cases.warn', 'mod_cases.history', 'users.gear_menu.reset_password', '🚪 groups.remove_member', 'users.gear_menu.delete_user']);
  app._openUserMenuFromButton(anchor, 2, 'Member');
  assert.deepEqual(app.groups, expected);
  app._openUserMenuFromButton(anchor, 1, 'Self');
  assert.deepEqual(app.groups, ['context.view_profile', 'habitat.quickRoles.menu habitat.memberMenu.badges']);
});

test('context keys wrap past hidden items, match the next label and restore the opener on Escape', () => {
  const doc = page();
  const app = load(doc, ['channel-context', 'ui']);
  doc.body.innerHTML = '<button id="opener"></button><div class="channel-ctx-menu" id="dm-ctx-menu">' +
    '<button>✅ Mark read</button><hr class="channel-ctx-sep"><button>Mute</button><button>Pin</button><button>Delete</button></div>';
  const menu = doc.getElementById('dm-ctx-menu'), opener = doc.getElementById('opener');
  const buttons = menu.querySelectorAll('button');
  buttons[2].style.display = 'none';
  for (const el of menu.children) el.matches = selector => selector.split(', ').some(part => el._matches(part));
  let clicks = 0;
  for (const btn of buttons) {
    btn.closest = () => null;
    btn.click = () => clicks++;
    btn.insertBefore = (node, before) => btn.childNodes.splice(btn.childNodes.indexOf(before), 0, node);
  }
  opener.isConnected = true;
  app._dmCtxMenuEl = menu;
  app._focusContextMenu(menu, opener);
  app._bindEscapeShortcuts();
  assert.equal(doc.activeElement, buttons[0]);
  for (const [key, index] of [['m', 1], ['M', 0], ['ArrowUp', 3], ['Home', 0], ['End', 3], ['ArrowDown', 0]]) {
    menu.onkeydown({ key, target: doc.activeElement, preventDefault() {}, stopPropagation() {} });
    assert.equal(doc.activeElement, buttons[index], key);
  }
  for (const key of ['Enter', ' ']) menu.onkeydown({ key, target: doc.activeElement, preventDefault() {}, stopPropagation() {} });
  assert.equal(clicks, 2);
  doc.listeners.keydown[0]({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(menu.style.display, 'none');
  assert.equal(doc.activeElement, opener);
});

test('Haven includes layout-provided message reactions in the same focus and keyboard pass', () => {
  const doc = page();
  doc.documentElement.setAttribute('data-habitat-layout', 'desktop');
  doc.body.innerHTML = '<button id="opener"></button><div id="message-context-menu"><button>Reply</button></div>';
  const menu = doc.getElementById('message-context-menu'), opener = doc.getElementById('opener');
  const reply = menu.querySelector('button');
  const strip = doc.createElement('div'), more = doc.createElement('button');
  strip.setAttribute('data-habitat-quick-react', '');
  const quick = doc.createElement('button');
  strip.append(quick, more);
  quick.setAttribute('aria-checked', 'false');
  menu.addEventListener('habitat:context-menu', () => {
    assert.equal(menu._anchorEl, opener);
    menu.replaceChildren(strip, reply);
  });
  const app = load(doc, ['channel-context'], { getComputedStyle: () => ({ direction: 'ltr' }) });
  app._focusContextMenu(menu, opener);
  assert.equal(quick.getAttribute('role'), 'menuitemcheckbox');
  assert.equal(quick.tabIndex, -1);
  assert.equal(doc.activeElement, quick);
  for (const [key, target] of [['ArrowLeft', more], ['ArrowRight', quick], ['ArrowRight', more]]) {
    menu.onkeydown({ key, target: doc.activeElement, preventDefault() {}, stopPropagation() {} });
    assert.equal(doc.activeElement, target);
  }
  menu.onkeydown({ key: 'ArrowDown', target: more, preventDefault() {}, stopPropagation() {} });
  assert.equal(doc.activeElement, reply);
});

test('the reaction strip reads its direction from the computed style, not :dir()', () => {
  const doc = page();
  doc.documentElement.setAttribute('data-habitat-layout', 'desktop');
  doc.body.innerHTML = '<button id="opener"></button><div id="message-context-menu"><button>Reply</button></div>';
  const menu = doc.getElementById('message-context-menu'), opener = doc.getElementById('opener');
  const reply = menu.querySelector('button');
  const strip = doc.createElement('div'), first = doc.createElement('button'), second = doc.createElement('button');
  strip.setAttribute('data-habitat-quick-react', '');
  strip.append(first, second);
  // Engines without :dir() throw on it.
  const matches = strip.matches.bind(strip);
  strip.matches = selector => {
    if (selector.includes(':dir(')) throw new SyntaxError('unsupported selector');
    return matches(selector);
  };
  menu.addEventListener('habitat:context-menu', () => menu.replaceChildren(strip, reply));
  let direction = 'rtl';
  const app = load(doc, ['channel-context'], { getComputedStyle: node => ({ direction: node === strip ? direction : 'ltr' }) });
  app._focusContextMenu(menu, opener);
  assert.equal(doc.activeElement, first);
  const press = key => menu.onkeydown({ key, target: doc.activeElement, preventDefault() {}, stopPropagation() {} });
  press('ArrowLeft');
  assert.equal(doc.activeElement, second, 'Left moves forward in a right-to-left strip');
  press('ArrowRight');
  assert.equal(doc.activeElement, first);
  direction = 'ltr';
  press('ArrowRight');
  assert.equal(doc.activeElement, second);
});

test('a category opens its existing short-name action with menu keys and returns Escape to the category', () => {
  const doc = page();
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    el.matches = selector => selector.split(', ').some(part => el._matches(part));
    el.insertBefore = (node, before) => el.childNodes.splice(el.childNodes.indexOf(before), 0, node);
    return el;
  };
  const app = load(doc, ['channel-categories', 'channel-context', 'ui'], { window: { innerWidth: 800, innerHeight: 600 } });
  doc.body.innerHTML = '<h5 class="category-label" tabindex="0"><span class="cat-name"></span></h5>';
  const label = doc.querySelector('.category-label');
  label.isConnected = true;
  label.getBoundingClientRect = () => ({ left: 8, right: 200, top: 100, bottom: 132 });
  const edits = [];
  Object.assign(app, { user: { isAdmin: true }, _editCategoryShortName: cat => edits.push(cat) });
  app._decorateCategoryLabel(label, 'Garden', false);
  app._bindEscapeShortcuts();
  const open = () => {
    label.dispatch('contextmenu', { clientX: 48, clientY: 120 });
    return doc.getElementById('category-context-menu');
  };
  const menu = open(), action = menu.querySelector('button');
  assert.equal(doc.activeElement, action);
  menu.onkeydown({ key: 'End', target: action, preventDefault() {}, stopPropagation() {} });
  doc.listeners.keydown[0]({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(doc.activeElement, label);
  assert.equal(doc.getElementById('category-context-menu'), null);
  const reopened = open();
  reopened.onkeydown({ key: 'Enter', target: doc.activeElement, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(edits, ['Garden']);
  assert.equal(doc.listeners.pointerdown.length, 0);
});

for (const [lang, enter, leave, side, left] of [
  ['en', 'ArrowRight', 'ArrowLeft', 'right', '480px'],
  ['fa', 'ArrowLeft', 'ArrowRight', 'left', '120px'],
]) {
  test(`the ${lang} member flyout opens on the reading side and returns focus with the opposite arrow`, () => {
    const doc = page();
    doc.documentElement = { lang };
    const app = load(doc, ['channel-context'], { window: { innerWidth: 800, innerHeight: 600 } });
    doc.body.innerHTML = '<div class="user-context-menu"><button>Profile</button><div class="user-ctx-submenu-wrapper">' +
      '<button aria-haspopup="menu" aria-expanded="false">Invite</button><div class="user-ctx-submenu">' +
      '<button>Garden</button><button>Library</button></div></div></div>';
    const root = doc.querySelector('.user-context-menu'), panel = doc.querySelector('.user-ctx-submenu');
    const [profile, trigger, garden, library] = root.querySelectorAll('button');
    trigger.nextElementSibling = panel;
    trigger.getBoundingClientRect = () => ({ left: 320, right: 480, top: 550 });
    Object.assign(panel, { offsetWidth: 200, offsetHeight: 120 });
    trigger.click = () => app._toggleContextSubmenu(panel, trigger, trigger.getAttribute('aria-expanded') !== 'true');
    app._focusContextMenu(root, null);
    assert.equal(doc.activeElement, profile);
    menuKey(root, 'End');
    assert.ok(!menuKey(root, leave).defaultPrevented);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    menuKey(root, enter);
    assert.equal(doc.activeElement, garden);
    assert.deepEqual([panel.dataset.side, panel.style.left, panel.style.top], [side, left, '472px']);
    menuKey(root, 'ArrowUp');
    assert.equal(doc.activeElement, library);
    menuKey(root, 'ArrowDown');
    assert.equal(doc.activeElement, garden);
    menuKey(root, leave);
    assert.equal(doc.activeElement, trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  });
}

function menuKey(control, key, extra = {}) {
  const event = { key, target: control.ownerDocument.activeElement, ...extra,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  control.onkeydown(event);
  return event;
}

test('the status picker keeps a native Tab stop for each choice, the custom field and both switches', () => {
  const doc = page();
  doc.body.innerHTML = '<div class="user-bar"><div class="user-names"></div></div>';
  const app = load(doc, ['users', 'status', 'channel-context'], { window: { innerWidth: 800, innerHeight: 600 } });
  app.socket = { connected: true, on() {} };
  app._setupStatusPicker();
  const opener = doc.getElementById('user-status-btn');
  opener.getBoundingClientRect = () => ({ left: 20, top: 550, bottom: 580 });
  const picker = doc.getElementById('status-picker');
  const input = doc.getElementById('status-text-input');
  doc.getElementById('user-bar-status-text').click();
  assert.equal(doc.activeElement, input);
  const stops = picker.querySelectorAll('button, input').filter(el => !el.disabled && el.getClientRects().length);
  assert.deepEqual(stops.map(el => el.dataset.status || el.id || el.className), [
    'status-option status-set-custom', 'status-text-input', 'online', 'away', 'dnd', 'invisible',
    'status-music-activity', 'status-game-activity',
  ]);
  for (const stop of stops) {
    assert.equal(stop.tabIndex ?? Number(stop.getAttribute('tabindex')), 0);
    stop.focus();
    for (const shiftKey of [false, true]) assert.ok(!menuKey(picker, 'Tab', { shiftKey }).defaultPrevented);
  }
  input.focus();
  assert.ok(!menuKey(picker, 'ArrowLeft').defaultPrevented);
  opener.click();
  opener.click();
  assert.equal(doc.activeElement, stops[0]);
  menuKey(picker, 'ArrowUp');
  assert.equal(doc.activeElement.dataset.status, 'invisible');
  menuKey(picker, 'ArrowDown');
  assert.equal(doc.activeElement, stops[0]);
  input.value = 'Back soon';
  stops[0].click();
  assert.equal(doc.activeElement, input);
  assert.equal(input.value, 'Back soon');
  const idle = picker.querySelector('[data-status="away"]');
  assert.equal(idle.textContent.trim(), t('app.profile.away'));
  assert.equal(doc.getElementById(input.getAttribute('aria-labelledby')).textContent, t('app.profile.set_status'));
  for (const option of picker.querySelectorAll('[data-status]')) {
    const dot = option.querySelector('.habitat-presence-dot');
    assert.equal(dot.getAttribute('aria-hidden'), 'true');
    if (option.dataset.status !== 'online') assert.ok(dot.classList.contains(option.dataset.status));
  }
  for (const [state, hint] of [['dnd', 'statusDndHint'], ['invisible', 'statusInvisibleHint']]) {
    const option = picker.querySelector(`[data-status="${state}"]`);
    assert.equal(doc.getElementById(option.getAttribute('aria-labelledby')).textContent, t('app.profile.' + state));
    const description = option.querySelector('small');
    assert.equal(description.id, option.getAttribute('aria-describedby'));
    assert.equal(description.textContent, t('habitat.' + hint));
  }
  const sent = [];
  app.socket.emit = (type, data) => sent.push([type, data.status, data.statusText]);
  idle.click();
  assert.deepEqual(sent, [['set-status', 'away', 'Back soon']]);
  app.socket.connected = false;
  app._showToast = () => {};
  app._savePresence('dnd', 'Working offline');
  opener.click();
  assert.equal(input.value, 'Working offline');
  idle.click();
  assert.equal(app._pendingStatus.statusText, 'Working offline');
  assert.equal(app._pendingStatus.status, 'away');
  assert.equal(sent.length, 1);
});

test('the main toolbar opens the message context menu at More by pointer and keyboard', () => {
  const doc = page();
  doc.documentElement.setAttribute('data-habitat-layout', 'desktop');
  doc.body.innerHTML = '<div id="messages"><div data-msg-id="17"><button class="msg-toolbar-more-btn"></button></div></div>';
  const feed = doc.getElementById('messages'), row = feed.children[0], more = row.children[0];
  more.getBoundingClientRect = () => ({ left: 120, bottom: 240 });
  const app = load(doc, ['message-actions'], { window: { addEventListener() {} } });
  const opened = [];
  app._showMessageContextMenu = (event, message) => opened.push([event.target, event.clientX, event.clientY, message]);
  app._bindMessageActions();
  feed.dispatch('click', { target: more });
  feed.dispatch('keydown', { key: 'ArrowDown', target: more });
  assert.deepEqual(opened, [[more, 120, 240, row], [more, 120, 240, row]]);
});

test('hovering More preserves the draft focus, and both toolbars reopen by keyboard after Escape', () => {
  const doc = page(), window = { addEventListener() {} };
  const app = load(doc, ['message-actions', 'channel-context', 'ui'], { window });
  doc.body.innerHTML = '<textarea id="message-input"></textarea><div id="messages"></div><div id="thread-messages"></div>';
  app._bindMessageActions();
  app._bindEscapeShortcuts();
  const draft = doc.getElementById('message-input');
  for (const [list, prefix] of [['messages', 'msg-toolbar'], ['thread-messages', 'thread-msg']]) {
    const container = doc.getElementById(list);
    container.innerHTML = '<div class="' + prefix + '-more"><button class="' + prefix + '-more-btn"></button>' +
      '<div class="' + prefix + '-overflow"><button title="Quote"></button><button title="Pin"></button></div></div>';
    const wrapper = container.children[0], [more, menu] = wrapper.children, [quote, pin] = menu.children;
    more.isConnected = true;
    container.getBoundingClientRect = () => ({ top: 0, bottom: 800 });
    wrapper.getBoundingClientRect = () => ({ top: 350, bottom: 382 });
    draft.focus();
    container.dispatch('mouseover', { target: more, relatedTarget: draft });
    assert.equal(doc.activeElement, draft);
    assert.equal(quote.getAttribute('aria-label'), 'Quote');
    more.focus();
    menuKey(more, 'ArrowUp');
    assert.equal(doc.activeElement, pin);
    menuKey(menu, 'ArrowDown');
    assert.equal(doc.activeElement, quote);
    pressKey(doc, 'Escape');
    assert.equal(menu.style.display, 'none');
    assert.equal(doc.activeElement, more);
    container.dispatch('focusin', { target: more, relatedTarget: quote });
    assert.equal(menu.style.display, 'none');
    menuKey(more, 'Enter');
    assert.equal(menu.style.display, '');
    assert.equal(doc.activeElement, quote);
    menuKey(menu, 'End');
    assert.equal(doc.activeElement, pin);
    let clicks = 0;
    pin.addEventListener('click', () => clicks++);
    menuKey(menu, 'Enter');
    assert.equal(clicks, 1);
  }
});

test('the phone server menu navigates actual links and leaves modified and native activation to the browser', () => {
  const doc = page(), window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const app = load(doc, ['mobile', 'channel-context', 'ui'], { window, navigator: { maxTouchPoints: 0 } });
  doc.body.innerHTML = '<div id="app-body"></div><div id="mobile-overlay"></div><button id="mobile-menu-btn"></button>' +
    '<button id="mobile-users-btn"></button><button id="mobile-server-btn"></button><div class="mobile-server-menu" id="mobile-server-menu">' +
    '<div id="mobile-server-list"></div><button id="mobile-server-add-btn"></button></div>';
  app.switchChannel = () => {};
  app.serverManager = { getAll: () => [{ name: 'Library', url: 'https://library.test', status: {} }], iconFor: () => null };
  app._setupMobile();
  app._bindEscapeShortcuts();
  const opener = doc.getElementById('mobile-server-btn'), menu = doc.getElementById('mobile-server-menu');
  opener.isConnected = true;
  opener.click();
  const link = menu.querySelector('a[href]');
  assert.equal(doc.activeElement, link);
  assert.equal(link.getAttribute('target'), '_blank');
  let clicks = 0;
  link.addEventListener('click', () => clicks++);
  for (const mod of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    assert.ok(!menuKey(menu, 'Enter', mod).defaultPrevented);
  }
  assert.equal(clicks, 0);
  menuKey(menu, 'End');
  assert.equal(doc.activeElement.id, 'mobile-server-add-btn');
  menuKey(menu, 'Home');
  assert.equal(doc.activeElement, link);
  pressKey(doc, 'Escape');
  assert.equal(menu.classList.contains('open'), false);
  assert.equal(doc.activeElement, opener);
});

test('skin-tone keys move through the horizontal menu, and Escape preserves the emoji search', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="emoji-picker"></div><textarea id="message-input"></textarea>';
  const app = load(doc, ['emoji-picker', 'channel-context', 'ui'], { window: { innerWidth: 1000 } });
  app._skinTone = 'default';
  app.emojiCategories = { Smileys: ['😀'] };
  app._toggleEmojiPicker();
  app._bindEscapeShortcuts();
  const picker = doc.getElementById('emoji-picker'), skin = picker.querySelector('.emoji-skin-btn');
  const menu = picker.querySelector('.emoji-skin-menu'), search = picker.querySelector('.emoji-search-input');
  search.value = 'grin';
  skin.isConnected = true;
  skin.click();
  assert.equal(doc.activeElement, menu.children[0]);
  menuKey(menu, 'ArrowLeft');
  assert.equal(doc.activeElement, menu.children.at(-1));
  menuKey(menu, 'ArrowRight');
  assert.equal(doc.activeElement, menu.children[0]);
  pressKey(doc, 'Escape');
  assert.equal(menu.style.display, 'none');
  assert.equal(doc.activeElement, skin);
  assert.equal(search.value, 'grin');
  assert.equal(picker.style.display, 'flex');
});

test('background DM profile replies only open a popup for an explicit request on this connection', () => {
  const app = load(page(), ['socket-events']);
  const events = new Map(), opened = [];
  let outgoing;
  app.socket = { id: 'first', on: (key, fn) => events.set(key, fn), onAnyOutgoing: fn => { outgoing = fn; } };
  app._showProfilePopup = profile => opened.push(profile.id);
  app._listenMessageChanges();
  const reply = id => events.get('user-profile')({ id });
  outgoing('get-user-profile', { userId: 7, habitatDock: true });
  reply(7);
  outgoing('get-user-profile', { userId: 7 });
  outgoing('get-user-profile', { userId: 7, habitatDock: true });
  reply(8);
  reply(7);
  reply(7);
  outgoing('get-user-profile', { userId: 9 });
  app.socket.id = 'second';
  reply(9);
  assert.deepEqual(opened, [7]);
});

test('a profile request that gets no reply stops waiting, so a later DM panel read opens nothing', () => {
  const timers = [];
  const app = load(page(), ['socket-events'], {
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].live = false; },
  });
  const events = new Map(), opened = [];
  let outgoing;
  app.socket = { id: 'first', on: (key, fn) => events.set(key, fn), onAnyOutgoing: fn => { outgoing = fn; } };
  app._showProfilePopup = profile => opened.push(profile.id);
  app._listenMessageChanges();
  const reply = id => events.get('user-profile')({ id });
  const expire = () => { for (const timer of timers.splice(0)) if (timer.live) timer.fn(); };
  // The server sends nothing when it finds no profile row.
  outgoing('get-user-profile', { userId: 7 });
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms > 0);
  expire();
  outgoing('get-user-profile', { userId: 7, habitatDock: true });
  reply(7);
  assert.deepEqual(opened, []);
  // A reply in time still opens it, and a newer request replaces the older deadline.
  outgoing('get-user-profile', { userId: 5 });
  outgoing('get-user-profile', { userId: 7 });
  assert.equal(timers.filter(timer => timer.live).length, 1);
  reply(7);
  assert.deepEqual(opened, [7]);
  assert.equal(timers.filter(timer => timer.live).length, 0, 'the deadline is cancelled by the reply');
});

test('only the open profile and requesting connection can turn a DM reply into a call', async () => {
  const doc = page();
  doc.documentElement = { hasAttribute: () => true };
  doc.body.innerHTML = '<div id="profile-popup" data-habitat-avatar-id="9"><button data-habitat-profile-action="call" data-call-socket="tab"></button></div>';
  const card = doc.getElementById('profile-popup');
  const app = load(doc, ['socket-events', 'calls']);
  const events = new Map(), calls = [];
  Object.assign(app, { socket: { id: 'tab', on: (key, fn) => events.set(key, fn) }, channels: [],
    _renderChannels() {}, _fetchDMPartnerKey() {}, _dmOpensInMain: () => true,
    switchChannel(code) { this.currentChannel = code; }, _joinVoice(code) { calls.push(code); },
    _closeProfilePopup() { card.remove(); } });
  app._listenFeatureEvents();
  const opened = (id, incoming = false) => events.get('dm-opened')({ code: 'dm-' + id, is_dm: 1, dm_target: { id } }, incoming);
  opened(9, true);
  opened(8);
  app.socket.id = 'reconnected';
  opened(9);
  assert.deepEqual(calls, []);
  app.socket.id = 'tab';
  opened(9);
  await Promise.resolve();
  assert.deepEqual(calls, ['dm-9']);
  opened(9);
  await Promise.resolve();
  assert.deepEqual(calls, ['dm-9']);
});

test('a confirmed video call starts the camera only in its own joined DM with streaming enabled', async () => {
  const doc = page();
  doc.body.innerHTML = '<button id="voice-cam-btn"></button>';
  const camera = doc.getElementById('voice-cam-btn');
  const app = load(doc, ['calls']);
  let starts = 0;
  Object.assign(app, { switchChannel(code) { this.currentChannel = code; }, _joinVoice() {},
    voice: { inVoice: true, currentChannel: 'dm' }, _toggleWebcam() { starts++; } });
  camera.disabled = false;
  await app._acceptCall('dm');
  app.voice.currentChannel = 'other';
  await app._acceptCall('dm', true);
  app.voice.currentChannel = 'dm';
  camera.disabled = true;
  await app._acceptCall('dm', true);
  camera.disabled = false;
  app.voice.isWebcamActive = true;
  await app._acceptCall('dm', true);
  assert.equal(starts, 0);
  app.voice.isWebcamActive = false;
  await app._acceptCall('dm', true);
  assert.equal(starts, 1);
});

test('a timeout does not block direct messages and an early unmute lifts the block', () => {
  const channels = read('public/js/modules/app-channels.js');
  assert.match(channels, /const timedOut = timeout\?\.style\.display === 'flex' && !channel\?\.is_dm;/);
  const events = read('public/js/modules/app-socket-events.js');
  const unmuted = events.slice(events.indexOf("this.socket.on('unmuted'"), events.indexOf("this.socket.on('ban-list'"));
  assert.match(unmuted, /clearTimeout\(this\._timeoutNoticeTimer\)/);
  assert.match(unmuted, /bar\.style\.display = 'none'/);
  assert.match(unmuted, /_updateComposerVisibility/);
});

test('a link preview is not sized from the lazy loader\'s blank image', () => {
  const previews = read('public/js/modules/app-link-previews.js');
  const decoded = previews.slice(previews.indexOf('const decoded = () => {'), previews.indexOf("image.addEventListener('load', decoded)"));
  assert.ok(decoded.indexOf('this._lazyBlank?.()') > 0 && decoded.indexOf('this._lazyBlank?.()') < decoded.indexOf('sizeImage('));
});

test('calling from a profile card asks first and does not stay armed', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  const call = plugin.slice(plugin.indexOf("const requestCall ="), plugin.indexOf("const noteLabel"));
  assert.ok(call.indexOf('_showConfirmModal') > 0 && call.indexOf('_showConfirmModal') < call.indexOf("emit('start-dm'"));
  assert.match(call, /removeAttribute\('data-call-socket'\)/);
});

// Run the document capture listener before the focused control. Buttons receive
// their native Enter click only if the keydown has not already been handled.
function pressKey(doc, key) {
  const target = doc.activeElement;
  const event = { key, target, preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() { this.stopped = true; } };
  for (const handler of doc.listeners.keydown || []) {
    handler(event);
    if (event.stopped) return;
  }
  const result = target.dispatch('keydown', { key });
  if (key === 'Enter' && !result.defaultPrevented && target.tagName === 'button') target.click();
}

test('the prompt selects its default after opening, accepts typed text and cancels on Escape', async () => {
  const doc = page();
  const app = load(doc, ['ui', 'utilities'], { setTimeout });
  doc.body.innerHTML = '<button id="rename">Rename</button>';
  const opener = doc.getElementById('rename');
  opener.focus();
  app._bindEscapeShortcuts();
  for (const key of ['Enter', 'Escape']) {
    const answer = app._showPromptModal('Name', '', 'Old name');
    const input = doc.getElementById('prompt-modal-input');
    let selected;
    input.select = () => { selected = input.value; };
    assert.equal(doc.activeElement, opener);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(doc.activeElement, input);
    assert.equal(selected, 'Old name');
    input.value = 'New name';
    pressKey(doc, key);
    assert.equal(await answer, key === 'Enter' ? 'New name' : null);
    assert.equal(doc.activeElement, opener);
  }
});

test('only a destructive confirm defaults to Cancel and opening Enter cannot answer a dialog', async () => {
  const doc = page();
  const app = load(doc, ['ui', 'utilities'], { setTimeout });
  doc.body.innerHTML = '<input id="opener">';
  const opener = doc.getElementById('opener');
  const dialogs = [
    [() => app._confirm('Pin?'), 'Confirm', true],
    [() => app._confirm('Unpin?', { danger: true }), 'Cancel', false],
    [() => app._alert('Hello'), 'OK', 'ok'],
    [() => app._askChoice('Choose', '', [{ id: 'remove', danger: true, label: 'Remove' }, { id: 'cancel', label: 'Cancel' }]),
      'Cancel', 'cancel'],
  ];
  for (const [open, label, expected] of dialogs) {
    opener.focus();
    const answer = open();
    const modal = doc.querySelector('.modal');
    assert.equal(doc.activeElement, opener);
    if (expected === 'ok') {
      assert.equal(modal.querySelector('h3'), null);
      assert.ok(modal.getAttribute('aria-label'));
    } else {
      assert.ok(modal.querySelector('h3'));
    }
    if (expected === false) assert.ok(modal.querySelector('.btn-danger-fill'));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(doc.activeElement.textContent, label);
    pressKey(doc, 'Enter');
    assert.equal(await answer, expected);
    assert.equal(doc.activeElement, opener);
  }
});

test('prompt and choice footers preserve reading order and a held opening Enter is consumed', async () => {
  const doc = page();
  const app = load(doc, ['ui', 'utilities'], { setTimeout });
  const opener = doc.createElement('button');
  doc.body.appendChild(opener);
  opener.focus();
  const dialogs = [
    [() => app._showPromptModal('Name', '', 'Ada'), ['Cancel', 'OK'], 'prompt-modal-input', 'Ada'],
    [() => app._confirm('Continue?'), ['Cancel', 'Confirm'], 'confirm-modal-ok', true],
    [() => app._confirm('Delete?', { danger: true }), ['Cancel', 'Delete'], 'confirm-modal-cancel', false],
    [() => app._askChoice('Choose', '', [{ id: 'keep', label: 'Keep', accent: true }, { id: 'cancel', label: 'Cancel' }]),
      ['Cancel', 'Keep'], '', 'keep'],
    [() => app._askChoice('Choose', '', [{ id: 'remove', label: 'Remove', danger: true }, { id: 'cancel', label: 'Cancel' }]),
      ['Cancel', 'Remove'], '', 'cancel'],
  ];
  for (const [open, labels, focusId, expected] of dialogs) {
    const pending = open();
    const overlay = doc.querySelector('.modal-overlay');
    assert.deepEqual(overlay.querySelector('.modal-actions').children.map(button => button.textContent), labels);
    assert.equal(doc.activeElement, opener);
    await new Promise(resolve => setTimeout(resolve, 0));
    if (focusId) assert.equal(doc.activeElement.id, focusId);
    else assert.equal(doc.activeElement.textContent.toLowerCase(), expected);
    const repeated = overlay.dispatch('keydown', { target: doc.activeElement, key: 'Enter', repeat: true,
      stopImmediatePropagation() { this.stopped = true; } });
    assert.ok(repeated.defaultPrevented && repeated.stopped);
    assert.equal(doc.querySelector('.modal-overlay'), overlay);
    pressKey(doc, 'Enter');
    assert.equal(await pending, expected);
    assert.equal(doc.activeElement, opener);
  }
});

test('a link warning replaces a pending download warning, defaults to Cancel and opens only on confirmation', async () => {
  const doc = page();
  const visits = [];
  const app = load(doc, ['ui', 'utilities'], { setTimeout, window: { open: (...args) => visits.push(args) } });
  const url = 'https://example.test/path';
  const download = app._showRiskyDownloadWarning('setup.exe', 'exe', '/file');
  assert.ok(doc.querySelector('.btn-danger-fill'));
  const visit = app._showExternalLinkWarning('Example', url);
  await download;
  assert.equal(doc.querySelectorAll('.risky-download-overlay').length, 1);
  assert.ok(doc.querySelector('.risky-download-overlay').querySelector('p').textContent.includes(url));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(doc.activeElement.id, 'confirm-modal-cancel');
  pressKey(doc, 'Enter');
  await visit;
  assert.deepEqual(visits, []);
  const accepted = app._showExternalLinkWarning('Example', url);
  doc.getElementById('confirm-modal-ok').click();
  await accepted;
  assert.deepEqual(visits, [[url, '_blank', 'noopener,noreferrer']]);
});

test('Escape preserves a thread draft and closes an empty floating thread only from inside', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="opener">Thread</button><textarea id="message-input"></textarea>' +
    '<div id="thread-panel"><textarea id="thread-input"></textarea></div>';
  const app = load(doc, ['ui', 'threads']);
  const opener = doc.getElementById('opener');
  const input = doc.getElementById('thread-input');
  const panel = doc.getElementById('thread-panel');
  const composer = doc.getElementById('message-input');
  let clears = 0;
  Object.assign(app, { _threadOpener: opener, _clearThreadReply() { clears++; } });
  input.value = 'unfinished reply';
  app._bindEscapeShortcuts();
  for (const pip of [false, true]) {
    panel.classList.toggle('pip', pip);
    input.focus();
    pressKey(doc, 'Escape');
    assert.notEqual(panel.style.display, 'none');
    assert.equal(doc.activeElement, input);
    assert.equal(input.value, 'unfinished reply');
    assert.equal(clears, 0);
  }
  input.value = '';
  composer.focus();
  pressKey(doc, 'Escape');
  assert.notEqual(panel.style.display, 'none');
  assert.equal(doc.activeElement, composer);
  input.focus();
  pressKey(doc, 'Escape');
  assert.equal(panel.style.display, 'none');
  assert.equal(clears, 1);
  assert.equal(doc.activeElement, opener);
});

test('a nested alert dismisses to the parent confirmation on backdrop or Escape', async () => {
  const doc = page();
  doc.body.innerHTML = '<button id="open">Open</button>';
  const app = load(doc, ['ui', 'utilities'], { setTimeout });
  app._bindEscapeShortcuts();
  const opener = doc.getElementById('open');
  opener.focus();
  const confirm = app._confirm('Pin?');
  await new Promise(resolve => setTimeout(resolve, 0));
  const ok = doc.activeElement;
  for (const method of ['backdrop', 'Escape']) {
    const alert = app._alert('Notice');
    await new Promise(resolve => setTimeout(resolve, 0));
    const overlay = doc.querySelectorAll('.modal-overlay').at(-1);
    assert.equal(doc.activeElement.textContent, 'OK');
    const alertOk = doc.activeElement;
    assert.ok(overlay.dispatch('keydown', { key: 'Tab', target: alertOk }).defaultPrevented);
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'Close');
    assert.ok(overlay.dispatch('keydown', { key: 'Tab', target: doc.activeElement, shiftKey: true }).defaultPrevented);
    assert.equal(doc.activeElement, alertOk);
    overlay.dispatch('click', { target: overlay.querySelector('p') });
    assert.equal(doc.querySelectorAll('.modal-overlay').length, 2);
    if (method === 'backdrop') overlay.click();
    else pressKey(doc, 'Escape');
    assert.equal(await alert, null);
    assert.equal(doc.activeElement, ok);
    assert.equal(doc.querySelectorAll('.modal-overlay').length, 1);
  }
  pressKey(doc, 'Enter');
  assert.equal(await confirm, true);
  assert.equal(doc.activeElement, opener);
});

test('Escape and pointer confirmation above a profile leave its call button available', async () => {
  const doc = page();
  doc.body.innerHTML = '<div class="profile-popup"><button id="call">Call</button></div>';
  const app = load(doc, ['ui', 'utilities'], { setTimeout });
  let closes = 0;
  app._closeProfilePopup = () => { closes++; };
  app._bindEscapeShortcuts();
  const call = doc.getElementById('call');
  call.focus();
  const confirmed = app._showConfirmModal('Call?', '');
  await new Promise(resolve => setTimeout(resolve, 0));
  pressKey(doc, 'Escape');
  assert.equal(await confirmed, false);
  assert.equal(closes, 0);
  assert.equal(doc.activeElement, call);
  const clicked = app._showConfirmModal('Call?', '');
  await new Promise(resolve => setTimeout(resolve, 0));
  const overlay = doc.querySelector('.modal-overlay'), ok = doc.activeElement;
  const profileLayer = read('public/css/style-messages.css').match(/\.profile-popup\s*\{[^}]*?z-index:\s*(\d+)/)[1];
  assert.ok(Number(overlay.style.zIndex) > Number(profileLayer));
  ok.click();
  // Dispatch the rest of the browser click path after the button has removed its overlay.
  let bubbled = true;
  overlay.dispatch('click', { target: ok, stopPropagation() { bubbled = false; } });
  assert.equal(bubbled, false);
  assert.equal(await clicked, true);
  assert.equal(doc.activeElement, call);
  pressKey(doc, 'Escape');
  assert.equal(closes, 1);
});

test('a modal with its own close button gets one adjacent expand control and retains its dismissal handler', () => {
  const doc = page();
  doc.body.innerHTML = '<div class="modal-overlay"><div class="modal"><div class="modal-header">' +
    '<h3>Title</h3><button class="modal-close">×</button></div></div></div>';
  const ownClose = doc.querySelector('.modal-close');
  const header = ownClose.parentElement;
  header.insertBefore = (node, before) => {
    const index = header.childNodes.indexOf(before);
    assert.ok(index >= 0);
    header.childNodes.splice(index, 0, node);
    node.parentNode = header;
  };
  let count = 0;
  ownClose.addEventListener('click', () => { count++; });
  const app = load(doc, ['media'], { MutationObserver: class { observe() {} } });
  app._setupModalExpand();
  app._injectModalControls();
  assert.deepEqual(header.children.map(el => el.tagName), ['h3', 'button', 'button']);
  assert.equal(header.children[2], ownClose);
  assert.equal(ownClose.getAttribute('aria-label'), 'Close');
  assert.ok(header.children[1].classList.contains('modal-expand-btn'));
  assert.equal(doc.querySelector('.modal-controls'), null);
  header.children[1].click();
  assert.ok(doc.querySelector('.modal').classList.contains('modal-maximized'));
  ownClose.click();
  assert.equal(count, 1);
});

test('lightbox, thread and static modal restore a visible opener and leave unrelated focus alone', () => {
  const doc = page();
  doc.body.innerHTML = '<textarea id="message-input"></textarea><button id="in-thread">Picture</button>' +
    '<div id="image-lightbox"></div><div id="thread-panel"></div><div class="modal-overlay" id="media-gallery-modal"></div>';
  let notify;
  class MutationObserver {
    constructor(callback) { notify = callback; }
    observe() {}
  }
  const app = load(doc, ['ui', 'media', 'threads'], { MutationObserver });
  app._hideImageContextMenu = app._clearThreadReply = () => {};
  app._setupModalExpand();
  const opener = doc.getElementById('in-thread'), overlay = doc.getElementById('media-gallery-modal');
  for (const close of [
    () => { app._lightboxOpener = doc.activeElement; doc.body.focus(); app._closeLightbox(); },
    () => { app._threadOpener = doc.activeElement; doc.body.focus(); app._closeThread(); },
    () => {
      overlay.style.display = 'flex'; notify([{ target: overlay }]);
      overlay.style.display = 'none'; doc.body.focus(); notify([{ target: overlay }]);
    },
  ]) {
    opener.hidden = false;
    opener.focus();
    close();
    assert.equal(doc.activeElement, opener);
    opener.hidden = true;
    close();
    assert.equal(doc.activeElement, doc.body);
    close();
    assert.equal(doc.activeElement, doc.body);
  }
});

test('the header and floating pins keep their title, Jump and authorized Unpin across refreshes', async () => {
  const doc = page();
  doc.body.innerHTML = '<button id="pinned-toggle-btn"></button><button id="pinned-close"></button>' +
    '<div id="pinned-panel"><span id="pinned-count">Pinned Messages</span><div id="pinned-list"></div></div>' +
    '<div id="pins-pip-panel"><div id="pins-pip-list"></div></div><input id="search-input">' +
    '<button id="search-toggle-btn"></button><button id="search-close-btn"></button>';
  const app = load(doc, ['message-tools', 'ui', 'socket-events']);
  const socket = new EventEmitter(), jumps = [], unpins = [];
  const panel = doc.getElementById('pinned-panel'), list = doc.getElementById('pinned-list');
  const pip = doc.getElementById('pins-pip-panel'), pipList = doc.getElementById('pins-pip-list');
  const count = doc.getElementById('pinned-count');
  let allowed = false, confirm = false, refreshes = 0;
  Object.assign(app, { socket, currentChannel: 'room', _hasPerm: () => allowed, _getNickname: (_, name) => name,
    _getUserColor: () => 'inherit', _formatTime: () => 'noon', _formatContent: value => value,
    _requestPins: () => refreshes++, _jumpToMessage: id => jumps.push(id), _showConfirmModal: () => confirm,
    _appendSystemMessage() {}, _searchInit() {} });
  socket.on('unpin-message', data => unpins.push(data.messageId));
  app._bindSearchAndPins();
  app._listenMessageChanges();
  const pin = { id: 16, username: 'Ada', content: 'Notes', pinned_by: 'Ada' };
  panel.style.display = 'block';
  pip.style.display = 'flex';
  app._renderPinnedPanel([pin]);
  assert.equal(count.textContent, 'Pinned Messages');
  assert.equal(count.dataset.count, '1');
  for (const host of [list, pipList]) {
    assert.equal(host.querySelector('article').hasAttribute('tabindex'), false);
    assert.equal(host.querySelector('.pinned-jump-btn').textContent, 'Jump');
    assert.equal(host.querySelector('.pinned-unpin-btn'), null);
  }
  list.querySelector('article').dispatch('click', { target: list.querySelector('.pinned-jump-btn') });
  assert.equal(panel.style.display, 'none');
  pipList.dispatch('click', { target: pipList.querySelector('.pinned-jump-btn') });
  assert.deepEqual(jumps, [16, 16]);
  assert.equal(pip.style.display, 'flex');
  panel.style.display = 'block';
  allowed = true;
  app._renderPinnedPanel([pin]);
  for (const host of [list, pipList]) {
    const button = host.querySelector('.pinned-unpin-btn');
    assert.equal(button.getAttribute('aria-label'), t('msg_toolbar.unpin'));
    assert.ok(button.querySelector('[data-habitat-mark="close"]'));
    for (confirm of [false, true]) {
      if (host === list) button.click();
      else host.dispatch('click', { target: button });
      await Promise.resolve();
    }
  }
  assert.deepEqual(unpins, [16, 16]);
  assert.deepEqual(jumps, [16, 16]);
  pip.style.display = 'none';
  socket.emit('message-pinned', { channelCode: 'elsewhere', messageId: 18 });
  socket.emit('message-pinned', { channelCode: 'room', messageId: 17 });
  assert.equal(refreshes, 1);
  const query = doc.querySelector;
  doc.querySelector = selector => selector.startsWith('#pinned-panel .pinned-item') ? list.querySelector('article')
    : selector.startsWith('#pins-pip-list .pinned-item') ? pipList.querySelector('article') : query(selector);
  socket.emit('message-unpinned', { channelCode: 'room', messageId: 16 });
  assert.equal(count.dataset.count, '0');
  assert.equal(count.textContent, 'Pinned Messages');
  assert.ok(list.querySelector('.surface-state'));
  assert.ok(pipList.querySelector('.surface-state'));
});

test('thread list names, previews and groups follow the channel data without reading any thread', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="threads-list-body"></div><span id="threads-list-count"></span>' +
    '<select id="threads-list-sort"></select><input id="threads-list-unread-only">';
  const app = load(doc, ['media-gallery']);
  const last = { dataset: { username: 'Jo', time: 'noon', rawContent: 'Latest reply' } };
  doc.querySelectorAll = selector => selector === '#thread-messages .thread-message' ? [last] : doc.body.querySelectorAll(selector);
  let forum = false;
  Object.assign(app, { currentChannel: 'room', _isForumChannel: () => forum, _activeThreadParent: 23,
    _threadRootPreview: content => content, _formatTime: value => value, _threadNewCount: id => id === 24 ? 1 : 0,
    _threadListData: [23, 24, 25].map(id => ({ id, content: 'Root ' + id, username: 'Ada', reply_count: 1, last_reply_at: 'noon' })),
    _forumTopics: new Map([[23, { title: 'A question', closed: false }], [24, { title: 'An answer', closed: true }]]) });
  const body = doc.getElementById('threads-list-body');
  app._renderThreadList();
  assert.deepEqual(body.querySelectorAll('h4').map(el => el.textContent), ['Active threads']);
  assert.deepEqual(body.querySelectorAll('.thread-list-name').map(el => el.textContent), ['Root 23', 'Root 24', 'Root 25']);
  assert.deepEqual(body.querySelectorAll('.thread-list-preview').map(el => el.textContent), ['Jo · Latest reply', 'Ada', 'Ada']);
  assert.equal(body.querySelector('.thread-list-replies').textContent, '1 reply');
  assert.equal(body.querySelector('.thread-list-when').textContent, 'noon');
  last.dataset.nsfw = '1';
  app._renderThreadList();
  assert.doesNotMatch(body.textContent, /Latest reply/);
  last.dataset.time = 'earlier';
  forum = true;
  app._renderThreadList();
  assert.deepEqual(body.querySelectorAll('h4').map(el => el.textContent), ['Active threads', t('forum.closed'), 'Other threads']);
  assert.deepEqual(body.querySelectorAll('.thread-list-name').map(el => el.textContent), ['A question', 'An answer', 'Root 25']);
  assert.equal(body.querySelector('.thread-list-preview').textContent, 'Ada · Root 23');
  app._renderThreadList('Root 25');
  assert.equal(body.querySelector('h4'), null);
  assert.equal(body.querySelector('.thread-list-name').textContent, 'Root 25');
  doc.getElementById('threads-list-unread-only').checked = true;
  app._renderThreadList('ANSWER');
  assert.deepEqual(body.querySelectorAll('.thread-list-name').map(el => el.textContent), ['An answer']);
  assert.equal(doc.getElementById('threads-list-count').textContent, '1 / 3');
});

test('choosing a Pins view moves focus and floating restores its regular size after fullscreen', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="pinned-panel"><details class="pinned-views" open><summary>Pins</summary>' +
    '<button id="pinned-fullscreen-btn"></button><button id="pinned-popup-btn"></button></details></div>' +
    '<div id="pins-pip-panel"><button id="pins-pip-close"></button></div><input id="search-input">' +
    ['pinned-toggle-btn', 'pinned-close', 'search-toggle-btn', 'search-close-btn'].map(id => '<button id="' + id + '"></button>').join('');
  const app = load(doc, ['ui']);
  const floating = doc.getElementById('pins-pip-panel');
  const panel = doc.getElementById('pinned-panel');
  Object.assign(app, { currentChannel: 'room', _searchInit() {}, _requestPins() {},
    _openPinsPiP() { floating.style.display = 'flex'; } });
  app._bindSearchAndPins();
  for (const id of ['pinned-fullscreen-btn', 'pinned-popup-btn']) {
    doc.getElementById('pinned-toggle-btn').click();
    assert.equal(panel.querySelector('details').hasAttribute('open'), false);
    panel.querySelector('details').setAttribute('open', '');
    doc.getElementById(id).click();
    assert.equal(panel.style.display, 'none');
    assert.equal(floating.style.display, 'flex');
    assert.equal(floating.classList.contains('pins-pip-maximized'), id === 'pinned-fullscreen-btn');
    assert.equal(doc.activeElement, doc.getElementById('pins-pip-close'));
  }
});

test('dismissal returns focus only for open pins, and a message edit gets Escape first', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="pinned-toggle-btn"></button><button id="pinned-close"></button>' +
    '<div id="pinned-panel"></div><div id="pins-pip-panel"></div><button id="pins-pip-close"></button>' +
    '<button id="search-toggle-btn"></button><button id="search-close-btn"></button><input id="search-input">' +
    '<div class="message"><div class="message-content">Before</div></div>';
  const app = load(doc, ['ui', 'message-tools', 'message-content'], { AbortController });
  app._searchInit = app._hideMentionDropdown = app._hideEmojiDropdown = () => {};
  app._handleMarkdownShortcuts = app._composerListKey = () => false;
  app._bindSearchAndPins();
  app._bindEscapeShortcuts();
  const panel = doc.getElementById('pins-pip-panel'), dock = doc.getElementById('pinned-panel');
  const close = doc.getElementById('pins-pip-close'), toggle = doc.getElementById('pinned-toggle-btn');
  doc.body.focus();
  panel.style.display = 'none';
  close.click();
  assert.equal(doc.activeElement, doc.body);
  panel.style.display = 'flex';
  app._closePinsPiP(); // Channel switch and pop-in use this path.
  assert.equal(panel.style.display, 'none');
  assert.equal(doc.activeElement, doc.body);
  panel.style.display = 'flex';
  close.click();
  assert.equal(doc.activeElement, toggle);
  for (const pins of [panel, dock]) {
    panel.style.display = dock.style.display = 'none';
    pins.style.display = 'flex';
    const message = doc.querySelector('.message');
    app._startEditMessage(message, 7);
    assert.ok(message.classList.contains('editing'));
    pressKey(doc, 'Escape');
    assert.ok(!message.classList.contains('editing'));
    assert.equal(pins.style.display, 'flex');
    doc.body.focus();
    pressKey(doc, 'Escape');
    assert.equal(pins.style.display, 'none');
    assert.equal(doc.activeElement, toggle);
  }
  const menu = doc.createElement('details'), summary = doc.createElement('summary');
  doc.body.appendChild(menu);
  menu.append(summary, toggle);
  panel.style.display = 'flex';
  close.click();
  assert.equal(doc.activeElement, summary);
});

test('clicking an emoji category then pressing ArrowRight and Enter inserts the highlighted emoji once', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="emoji-picker"></div><textarea id="message-input"></textarea>';
  const app = load(doc, ['emoji-picker'], { window: { innerWidth: 1000 } });
  app._skinTone = 'default';
  app.emojiCategories = { Smileys: ['😀'], Animals: ['🐶', '🐱'] };
  const picker = doc.getElementById('emoji-picker'), input = doc.getElementById('message-input');
  input.selectionStart = input.selectionEnd = 0;
  app._toggleEmojiPicker();
  const grid = picker.querySelector('.emoji-grid');
  const all = picker.querySelectorAll.bind(picker);
  picker.querySelectorAll = selector => selector === '.emoji-grid .emoji-item' ? grid.querySelectorAll('.emoji-item') : all(selector);
  const tab = picker.querySelectorAll('.emoji-tab').at(-1);
  tab.focus();
  tab.click();
  for (const key of ['ArrowRight', 'Enter']) {
    const event = picker.dispatch('keydown', { key, target: doc.activeElement });
    assert.ok(event.defaultPrevented);
  }
  assert.equal(input.value, '🐱');
  assert.equal(picker.style.display, 'none');
});

test('the one expression button opens Emoji first, recalls the last tab and preserves the opener across catalog refreshes', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="emoji-btn"></button><button id="gif-btn"></button><button id="reply-close-btn"></button>'
    + '<textarea id="message-input"></textarea><div id="emoji-picker"></div><div id="gif-picker"></div>';
  const app = load(doc, ['composer', 'emoji-picker'], { window: { innerWidth: 1000 } });
  Object.assign(app, { _skinTone: 'default', emojiCategories: { Smileys: ['😀'] }, _emojiPickerContext: 'thread' });
  const emoji = doc.getElementById('emoji-btn');
  const picker = doc.getElementById('emoji-picker');
  const gifs = doc.getElementById('gif-picker');
  const gifCalls = [];
  app._toggleGifPicker = (target, opener) => {
    gifCalls.push([target, opener]);
    // As Haven's own: a floating emoji picker closes before GIFs open.
    if (picker.style.display === 'flex') app._toggleEmojiPicker();
    gifs.style.display = 'flex';
    gifs._opener = opener;
    app._gifTarget = target;
    app._composerGifLast = opener === emoji;
  };
  app._closeGifPicker = () => { gifs.style.display = 'none'; };
  app._bindComposerPickers();
  emoji.click();
  assert.equal(app._emojiPickerContext, 'main');
  assert.ok(picker.querySelector('.emoji-grid'), 'Emoji is the first tab');
  assert.equal(picker._opener, emoji);
  for (const listener of doc.listeners.click) listener({ target: emoji });
  assert.equal(picker.style.display, 'flex', 'the opening click also reaches the document');
  picker.querySelectorAll('.emoji-section-tab').find(tab => tab.dataset.expression === 'sticker').click();
  assert.ok(picker.querySelector('.sticker-grid'));
  assert.equal(picker._opener, emoji, 'a section tab preserves the actual opener');
  assert.equal(doc.activeElement, picker.querySelector('.emoji-search-input'));
  picker._catalogRefresh('Stickers');
  assert.equal(picker._opener, emoji);
  emoji.click();
  assert.equal(picker.style.display, 'none', 'the button closes its picker');
  emoji.click();
  assert.ok(picker.querySelector('.sticker-grid'), 'and reopens the last tab');
  picker.querySelectorAll('.emoji-section-tab').find(tab => tab.dataset.expression === 'gif').click();
  assert.deepEqual(gifCalls.at(-1), ['main', emoji]);
  emoji.click();
  assert.equal(gifs.style.display, 'none', 'the same button closes GIFs');
  emoji.click();
  assert.equal(gifs.style.display, 'flex', 'and reopens GIFs when they were used last');
  emoji.click();
  // A channel without GIFs falls back to the other tabs.
  doc.getElementById('gif-btn').style.display = 'none';
  emoji.click();
  assert.equal(gifs.style.display, 'none');
  assert.equal(picker.style.display, 'flex');
  assert.equal(picker.querySelectorAll('.emoji-section-tab').some(tab => tab.dataset.expression === 'gif'), false);
});

test('touch phone pickers leave search and the keyboard to an explicit tap', () => {
  for (const [width, coarse, layout, grafit, sheet] of [[390, true, 'compact', true, true], [800, true, 'compact', true, false],
    [375, false, 'compact', true, false], [375, true, '', true, false], [375, true, 'compact', false, false]]) {
    const doc = page();
    doc.body.innerHTML = '<textarea id="message-input"></textarea><div id="emoji-picker"></div>' +
      '<div id="gif-picker"><input id="gif-search-input"></div>';
    doc.documentElement.setAttribute('data-habitat-layout', layout);
    const window = { innerWidth: width };
    const getComputedStyle = () => ({ getPropertyValue(key) {
      return key === '--hb-phone-sheets' && width <= 768 && coarse && layout === 'compact' && grafit ? '1' : '';
    } });
    const app = load(doc, ['emoji-picker', 'gif-picker'], { window, getComputedStyle, requestAnimationFrame() {} });
    Object.assign(app, { _skinTone: 'default', emojiCategories: { Smileys: ['😀'] }, _getEmojiFavorites: () => [],
      _findNamedEmoji: () => null, _switchGifTab() {} });
    const draft = doc.getElementById('message-input');
    draft.value = 'unfinished';
    for (const [open, panel, search] of [
      [() => app._toggleEmojiPicker(), '#emoji-picker', '.emoji-search-input'],
      [() => app._toggleGifPicker('main'), '#gif-picker', '#gif-search-input'],
      [() => app._showFullReactionPicker(null, 42, null), '.reaction-full-picker', '.reaction-full-search-input'],
    ]) {
      draft.focus();
      open();
      const surface = doc.querySelector(panel);
      assert.equal(doc.activeElement, sheet ? surface : surface.querySelector(search));
      surface.querySelector(search).focus();
      assert.equal(doc.activeElement, surface.querySelector(search));
      assert.equal(draft.value, 'unfinished');
      if (panel === '#emoji-picker') {
        surface._catalogRefresh('StandardEmojis');
        assert.equal(doc.activeElement, surface.querySelector(search), 'refresh preserves an explicit search');
        draft.selectionStart = draft.selectionEnd = draft.value.length;
        surface.querySelector('.emoji-item').click();
        assert.equal(draft.value, 'unfinished😀');
        assert.equal(doc.activeElement, sheet ? surface : draft);
        draft.value = 'unfinished';
      }
    }
  }
});

test('quick-edit and full reaction searches keep their categories and select the filtered emoji', () => {
  for (const favorites of [false, true]) {
    const doc = page();
    const app = load(doc, ['emoji-picker'], { setTimeout: fn => { fn(); } });
    const selected = [];
    Object.assign(app, {
      _skinTone: 'default', emojiCategories: { Smileys: ['😀'], Animals: ['🐱'] }, emojiNames: { '😀': 'grin', '🐱': 'cat' },
      _findNamedEmoji: () => null, _getEmojiFavorites: () => ['🐱'],
      _emojiSearchScore(emoji, query) { return this.emojiNames[emoji].includes(query) ? 1 : -1; },
    });
    const { searchInput, browser } = app._reactionBrowser(favorites, emoji => selected.push(emoji));
    assert.equal(browser.querySelectorAll('.emoji-tab').length, favorites ? 3 : 2);
    searchInput.value = 'cat';
    searchInput.dispatch('input');
    assert.equal(browser.querySelectorAll('.emoji-tab').length, 1);
    assert.equal(browser.querySelector('.reaction-full-category').textContent, t('emoji.categories.animals'));
    browser.querySelector('.reaction-full-btn').click();
    assert.deepEqual(selected, ['🐱']);
  }
});

test('the alternate sign-in controls still open the linked-server form and admin recovery', () => {
  const doc = page();
  const html = read('public/index.html');
  doc.body.innerHTML = html.slice(html.indexOf('<div class="auth-tabs">'), html.indexOf('<div class="auth-lang-bar">'));
  const auth = read('public/js/auth.js');
  // Exercise the real local UI bindings without starting a login request or identity-provider handoff.
  const start = auth.indexOf("  const tabs = document.querySelectorAll('.auth-tab')");
  const end = auth.indexOf("  document.addEventListener('click', async (e) => {", auth.indexOf('// ── Admin Recovery', start));
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(auth.slice(start, end), { document: doc, _pendingInvite: '', eulaNotice: doc.getElementById('eula-notice') });
  for (const [target, field] of [['register', 'reg-username'], ['login', 'login-username']]) {
    doc.querySelector('[data-auth-switch="' + target + '"]').dispatch('click');
    assert.equal(doc.activeElement.id, field);
    assert.equal(doc.getElementById(target + '-form').style.display, 'flex');
    assert.equal(doc.querySelector('[data-tab="' + target + '"]').getAttribute('aria-pressed'), 'true');
  }
  const details = doc.querySelector('.auth-other');
  details.open = true;
  details.querySelector('[data-tab="sso"]').dispatch('click');
  assert.equal(doc.getElementById('sso-form').style.display, 'flex');
  assert.equal(doc.activeElement.id, 'sso-server-url');
  doc.querySelector('[data-tab="login"]').dispatch('click');
  details.open = true;
  details.querySelector('#admin-recover-show').dispatch('click');
  assert.equal(doc.getElementById('login-form').style.display, 'flex');
  assert.equal(doc.getElementById('admin-recover-section').style.display, '');
  assert.equal(doc.activeElement.id, 'login-username');
});

test('a touch release leaves the invite target available for click and only a mouse collapses on leave', () => {
  const doc = page();
  const app = load(doc, ['context', 'channel-context', 'ui'], { window: { innerWidth: 375, innerHeight: 660 } });
  const sent = [];
  Object.assign(app, { user: { id: 1, isAdmin: true }, channels: [{ name: 'General', id: 8 }],
    _hasPerm: () => true, _canManageBadges: () => false, _addGroupMemberActions() {}, _closeProfilePopup() {},
    _placeUserContextMenu(menu) { doc.body.appendChild(menu); },
    socket: { emit: (event, data) => sent.push([event, data.targetUserId, data.channelId]) } });
  app._showUserContextMenu({ target: { closest: () => null } }, 2);
  const wrap = doc.querySelectorAll('.user-ctx-submenu-wrapper').at(-1);
  const trigger = wrap.querySelector('button');
  const panel = wrap.querySelector('.user-ctx-submenu');
  trigger.getBoundingClientRect = () => ({ left: 180, right: 364, top: 530 });
  Object.assign(panel, { offsetWidth: 200, offsetHeight: 240 });
  wrap.dispatch('pointerenter', { pointerType: 'mouse' });
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.deepEqual([panel.dataset.side, panel.style.left, panel.style.top], ['left', '8px', '412px']);
  trigger.dispatch('click', { pointerType: 'mouse', detail: 1 });
  assert.equal(trigger.getAttribute('aria-expanded'), 'true', 'clicking after mouse hover keeps it open');
  trigger.dispatch('click', { detail: 0 });
  assert.equal(trigger.getAttribute('aria-expanded'), 'false', 'keyboard click toggles');
  trigger.dispatch('click', { pointerType: 'touch', detail: 1 });
  assert.equal(trigger.getAttribute('aria-expanded'), 'true', 'touch click toggles');
  wrap.dispatch('pointerleave', { pointerType: 'mouse' });
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  trigger.dispatch('click');
  for (const pointerType of ['touch', 'pen']) {
    wrap.dispatch('pointerleave', { pointerType });
    assert.equal(panel.style.display, 'block');
  }
  panel.querySelector('button').dispatch('click');
  assert.deepEqual(sent, [['invite-to-channel', 2, 8]]);
  assert.equal(doc.getElementById('user-context-menu'), null);
});

test('a channel menu separates its own read and voice actions from server and membership actions', () => {
  const doc = page();
  doc.documentElement.setAttribute('data-habitat-layout', 'desktop');
  const actions = ['mark-read', 'mark-all-read', 'join-voice', 'leave-voice', 'leave-channel'];
  doc.body.innerHTML = '<div id="channel-ctx-menu">' + actions.map(key => '<button data-action="' + key + '"></button>').join('') + '</div>';
  const app = load(doc, ['channel-context'], { requestAnimationFrame() {}, localStorage: { getItem: () => null } });
  Object.assign(app, { user: {}, channels: [{ code: 'text' }, { code: 'voice' }], unreadCounts: {}, forumUnread: {},
    _hasPerm: () => true, _canModerate: () => false, _isVoiceOnlyChannel: code => code === 'voice', _focusContextMenu() {} });
  app._initChannelContextMenu();
  const open = code => app._openChannelCtxMenu(code, { getBoundingClientRect: () => ({ left: 0, bottom: 10 }) });
  const [read, bulk, join, disconnect, leave] = app._ctxMenuEl.children;
  open('text');
  assert.equal(read.style.display, '');
  assert.equal(read.disabled, true);
  for (const action of [bulk, join, disconnect, leave]) assert.equal(action.style.display, 'none');
  app.forumUnread.text = 1;
  open('text');
  assert.equal(read.disabled, false);
  open('voice');
  assert.equal(join.style.display, '');
  assert.equal(leave.style.display, '');
  app.voice = { inVoice: true, currentChannel: 'voice' };
  open('voice');
  assert.equal(join.style.display, 'none');
  assert.equal(disconnect.style.display, '');
  open('text');
  assert.equal(disconnect.style.display, 'none');
});

test('the channel menu distinguishes invite and removal rights, including inherited privacy', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="channel-ctx-menu"><button data-action="add-members"></button></div>';
  const app = load(doc, ['channel-context', 'channel-add-members'], { requestAnimationFrame() {}, localStorage: { getItem: () => null } });
  const room = { id: 1, code: 'room' }, parent = { id: 2, code: 'parent', is_private: 1, created_by: 5 };
  const grants = new Set();
  Object.assign(app, { user: { id: 3 }, channels: [room, parent], _hasPerm: () => false,
    _hasGlobalPerm: key => grants.has(key), _canModerate: () => false, _focusContextMenu() {} });
  app._initChannelContextMenu();
  const members = app._ctxMenuEl.querySelector('button');
  const check = (canInvite, visible) => {
    app._openChannelCtxMenu(room.code, { getBoundingClientRect: () => ({ left: 10, top: 20, bottom: 40 }) });
    assert.deepEqual([members.dataset.canInvite, members.style.display], [String(canInvite), visible ? '' : 'none']);
  };
  check(false, false);
  grants.add('kick_user');
  check(false, true);
  grants.clear();
  grants.add('invite_users');
  check(true, true);
  room.is_private = 1;
  check(false, false);
  grants.add('kick_user');
  room.canInvitePrivate = false;
  check(false, false);
  room.canInvitePrivate = true;
  check(true, true);
  delete room.canInvitePrivate;
  room.is_private = 0;
  room.parent_channel_id = parent.id;
  check(false, true);
  grants.delete('kick_user');
  check(false, false);
  parent.created_by = app.user.id;
  check(true, true);
});

test('Channel Functions opens beside its row, stays inside the viewport and reopens collapsed', () => {
  const doc = page();
  doc.body.innerHTML = '<button id="copy-code-btn"></button><div id="channel-ctx-menu" class="channel-ctx-menu">' +
    '<button data-action="channel-functions"><span class="cfn-arrow"></span></button><div id="channel-functions-panel"></div></div>';
  const app = load(doc, ['channel-context', 'channel-menu'], { window: { innerHeight: 900, innerWidth: 800 },
    requestAnimationFrame: fn => fn(), localStorage: { getItem: () => null } });
  Object.assign(app, { user: { isAdmin: true }, channels: [{ code: 'a' }], _bindChannelForms() {},
    _initDmSortMenu() {}, _initDmContextMenu() {}, _focusContextMenu() {}, _updateChannelFunctionsPanel() {} });
  app._bindChannelMenu();
  const menu = app._ctxMenuEl, panel = doc.getElementById('channel-functions-panel');
  const trigger = menu.querySelector('button'), arrow = trigger.querySelector('.cfn-arrow');
  trigger.getBoundingClientRect = () => ({ left: 28, right: 262, top: 700 });
  Object.assign(panel, { offsetWidth: 200, offsetHeight: 400 });
  const anchor = { getBoundingClientRect: () => ({ left: 20, top: 540, bottom: 556 }) };
  menu.offsetWidth = 250;
  let closedHeight = 250;
  Object.defineProperty(menu, 'offsetHeight', { get() {
    return Math.min(parseFloat(menu.style.maxHeight) || Infinity, panel.style.display === 'block' ? 510 : closedHeight);
  } });
  app._openChannelCtxMenu('a', anchor);
  assert.equal(menu.style.top, '560px');
  trigger.dispatch('click');
  trigger.dispatch('pointerleave', { pointerType: 'touch' });
  assert.equal(panel.style.display, 'block');
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(arrow.textContent, '▶');
  assert.equal(menu.style.top, '560px');
  assert.deepEqual([panel.dataset.side, panel.style.left, panel.style.top], ['right', '262px', '492px']);
  // The flyout meets the menu's outer edge, not the row inside its padding, so it never covers the parent.
  trigger.dispatch('click');
  menu.getBoundingClientRect = () => ({ left: 19, right: 271, top: 560 });
  trigger.dispatch('click');
  assert.deepEqual([panel.dataset.side, panel.style.left, panel.style.top], ['right', '271px', '492px']);
  delete menu.getBoundingClientRect;
  app._closeChannelCtxMenu();
  closedHeight = 420;
  app._openChannelCtxMenu('a', anchor);
  assert.equal(menu.style.maxHeight, '');
  assert.equal(menu.style.top, '116px', 'opening a tall menu can still flip above');
  assert.equal(panel.style.display, 'none');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(arrow.textContent, '▶');
  doc.documentElement = { lang: 'fa' };
  trigger.dispatch('click');
  assert.deepEqual([panel.dataset.side, panel.style.left], ['right', '262px'], 'the left edge forces the Persian flyout right');
  trigger.dispatch('click');
  trigger.getBoundingClientRect = () => ({ left: 320, right: 554, top: 40 });
  trigger.dispatch('click');
  assert.deepEqual([panel.dataset.side, panel.style.left], ['left', '120px'], 'Persian uses the left when both sides fit');
  app._openChannelCtxMenu('a', anchor, { clientX: 138, clientY: 202 });
  assert.deepEqual([menu.style.left, menu.style.top], ['138px', '202px'], 'a right-click opens at the pointer');
  app._openChannelCtxMenu('a', anchor, { clientX: 780, clientY: 880 });
  assert.deepEqual([menu.style.left, menu.style.top], ['542px', '456px'], 'the same menu fits the right and lower edges');
});

test('a profile keeps its coordinates after presence replaces its anchor', () => {
  const doc = page();
  const app = load(doc, ['users'], { window: { innerWidth: 1100, innerHeight: 700 } });
  const card = doc.createElement('div');
  Object.assign(card, { offsetWidth: 280, offsetHeight: 340 });
  app._profilePopupAnchor = { isConnected: true,
    getBoundingClientRect: () => ({ left: 620, right: 710, top: 240, bottom: 268 }) };
  app._positionProfilePopup(card);
  assert.deepEqual([card.style.left, card.style.top], ['718px', '240px']);
  const sidebar = { getBoundingClientRect: () => ({ left: 860, right: 1100 }) };
  app._profilePopupAnchor = { isConnected: true, closest: selector => selector === '[data-habitat-fixed-members]' && sidebar,
    getBoundingClientRect: () => ({ left: 884, right: 1068, top: 240 }) };
  app._positionProfilePopup(card);
  assert.equal(860 - parseFloat(card.style.left) - card.offsetWidth, 8);
  app._profilePopupAnchor = { isConnected: false, getBoundingClientRect: () => assert.fail('detached row measured') };
  card.offsetHeight = 380;
  app._positionProfilePopup(card);
  assert.deepEqual([card.style.left, card.style.top], ['572px', '240px']);
  card.offsetHeight = 560;
  card.offsetWidth = 680;
  app._positionProfilePopup(card);
  assert.deepEqual([card.style.left, card.style.top], ['412px', '132px']);
  const fresh = doc.createElement('div');
  app._positionProfilePopup(fresh);
  assert.equal(fresh.style.left, '50%');
  app._profilePopupAnchor = { isConnected: true, getBoundingClientRect: () => ({ left: 80, right: 100, top: 50, bottom: 70 }) };
  app._positionProfilePopup(fresh);
  assert.equal(fresh.style.left, '108px');
  assert.equal(fresh.style.transform, '');
});

test('the member row marks birthdays only on the day and omits game scores', () => {
  const doc = page();
  const app = load(doc, ['users', 'birthdays'], { localStorage: { getItem: () => null } });
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, serverSettings: {}, _hasPerm: () => false,
    _canModerate: () => false, _sidebarActivityHtml: () => '', _pfpBorderMarker: () => '', _getUserColor: () => '',
    _getNickname: (id, name) => name, _nowZonedParts: () => ({ year: 2026, monthIndex: 10, day: 28 }) });
  for (const [birthday, count] of [['11-28', 1], ['11-29', 0], [null, 0]]) {
    doc.body.innerHTML = app._renderUserItem({ id: 2, username: 'Kim', highScore: 42, birthday });
    assert.equal(doc.querySelectorAll('.birthday-mark').length, count);
    assert.equal(doc.querySelector('.user-item-name').textContent, 'Kim');
    assert.equal(doc.querySelector('.user-score-badge'), null);
  }
});

test('a custom status gets the member row’s one text line and clearing it reveals activity', () => {
  const doc = page();
  const app = load(doc, ['users', 'utilities'], { localStorage: { getItem: () => null } });
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, serverSettings: {}, _hasPerm: () => false,
    _birthdayMarkHtml: () => '', _canModerate: () => false, _getNickname: (_, name) => name,
    _pfpBorderMarker: () => '', _sidebarActivityHtml: () => '<span class="user-activity">Music</span>' });
  const member = { id: 2, username: 'Ada', statusText: '🍃 Reading' };
  doc.body.innerHTML = app._renderUserItem(member);
  assert.equal(doc.querySelector('.user-item-sub').textContent, member.statusText);
  doc.body.innerHTML = app._renderUserItem({ ...member, statusText: '' });
  assert.equal(doc.querySelector('.user-item-sub').textContent, 'Music');
});

test('a member profile shows assigned badges even when the server also supplies a game score', () => {
  const doc = page();
  const app = load(doc, ['users', 'utilities', 'birthdays', 'badges'], { clearInterval });
  const member = { id: 2, username: 'Kim', displayName: 'Kim', highScore: 4321,
    badges: [{ id: 7, kind: 'manual', name: 'Founder', icon: '★' }] };
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, _canModerate: () => false, _hasPerm: () => false,
    _memberById: () => member, _pfpBorderMarker: () => '', _applyProfileTheme() {} });
  app._showProfilePopup(member);
  const card = doc.getElementById('profile-popup');
  assert.equal(card.querySelector('.profile-badge').getAttribute('aria-label'), 'Founder');
  assert.equal(card.querySelector('.user-score-badge'), null);
  assert.doesNotMatch(card.textContent, /4321|🚢/);
});

function memberCardFixture(catalog = english, globals = {}) {
  const doc = page();
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    el.style.removeProperty = key => { delete el.style[key]; };
    return el;
  };
  const translate = (key, params = {}) => key.split('.').reduce((v, part) => v?.[part], catalog)
    .replace(/\{\{(\w+)\}\}/g, (_, name) => params[name]);
  const app = load(doc, ['users', 'utilities', 'birthdays', 'badges', 'profile-theme'], { clearInterval, t: translate, ...globals });
  const sent = [];
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, _canModerate: () => false, _hasPerm: () => false,
    _pfpBorderMarker: () => '', _fmtDate: () => 'Nov 26, 2026', _showToast() {},
    socket: { emit: (event, data) => sent.push([event, data.targetUserId]) } });
  const member = { id: 7, username: 'deniz', displayName: 'Deniz', bio: 'Hello!', pronouns: 'they/them',
    createdAt: '2026-11-26', roles: [{ name: 'Gardener', color: '#609050' }],
    badges: [{ id: 3, name: 'Founder', kind: 'manual', iconType: 'builtin', icon: 'star' }] };
  const open = (overrides = {}) => {
    app._showProfilePopup({ ...member, ...overrides });
    return doc.getElementById('profile-popup');
  };
  return { app, doc, open, sent };
}

test('a default profile puts identity and badges before its details, with the member actions last', () => {
  const { open } = memberCardFixture();
  const card = open();
  const body = card.querySelector('.profile-popup-body');
  const details = body.querySelector('.profile-popup-details');
  const actions = body.querySelector('.profile-popup-actions');
  assert.deepEqual(body.children.filter(el => el.matches('.profile-popup-names, .profile-badges, .profile-popup-details, .profile-popup-actions')),
    [body.querySelector('.profile-popup-names'), body.querySelector('.profile-badges'), details, actions]);
  assert.equal(body.children.at(-1), actions);
  assert.equal(body.querySelector('.profile-popup-username').textContent, '@deniz · they/them');
  assert.deepEqual(details.querySelectorAll('.profile-popup-section-label, .profile-popup-bio, .profile-popup-join-date, .profile-popup-roles')
    .map(el => el.textContent.trim()), ['About Me', 'Hello!', 'Member Since', 'Nov 26, 2026', 'Roles', 'Gardener']);
  assert.equal(actions.querySelector('.profile-gear-btn'), null);
  const empty = open({ bio: '', roles: [], createdAt: null, badges: [], pronouns: '' });
  assert.equal(empty.querySelector('.profile-popup-details').textContent.trim(), '');
  assert.equal(empty.querySelector('.profile-badges'), null);
  assert.equal(empty.querySelector('.profile-popup-username').textContent, '@deniz');
});

test('only the identified, unrenamed Admin role gets a translated name in the roster and chips', () => {
  const catalog = JSON.parse(read('public/locales/tr.json'));
  const { app, doc, open } = memberCardFixture(catalog);
  app.serverSettings = { admin_role_id: '12' };
  const roles = [{ id: 12, name: 'Admin' }, { id: 18, name: 'Admin' }, { id: 3, name: 'Member' }];
  const chips = open({ roles }).querySelectorAll('.profile-popup-role');
  assert.deepEqual(chips.map(chip => chip.textContent), ['Yönetici', 'Admin', 'Member']);
  assert.equal(app._memberDisplayRole({ id: 12, name: 'Steward' }).name, 'Steward');
  assert.equal(roles[0].name, 'Admin');
  doc.body.innerHTML = '<div id="online-users"></div>';
  app._renderUserItem = () => '';
  app._renderOnlineUsers(roles.map((role, id) => ({ id, role, username: 'member' + id })));
  assert.deepEqual(doc.querySelectorAll('.user-group-label').map(el => el.textContent).sort(),
    ['Admin — 1', 'Member — 1', 'Yönetici — 1']);
});

test('a profile names its DM recipient in the chosen language and keeps moderation and self actions', () => {
  const turkish = JSON.parse(read('public/locales/tr.json'));
  for (const [catalog, expected] of [[english, 'Message @Deniz <em>&</em>'], [turkish, '@Deniz <em>&</em> ile mesajlaş']]) {
    const { app, doc, open, sent } = memberCardFixture(catalog);
    app._hasPerm = perm => perm === 'ban_user';
    const card = open({ username: 'Deniz <em>&</em>', pronouns: '<em>they</em>' });
    const dm = card.querySelector('.profile-dm-btn');
    assert.equal(card.querySelector('em'), null);
    assert.equal(card.querySelector('.profile-popup-username').textContent, '@Deniz <em>&</em> · <em>they</em>');
    assert.equal(dm.textContent, expected);
    assert.equal(dm.querySelector('[data-habitat-mark="forum"]').getAttribute('aria-hidden'), 'true');
    assert.equal(card.querySelector('.profile-popup-actions').children.at(-1), dm);
    const gear = card.querySelector('.profile-gear-btn');
    let moderated;
    app._openUserMenuFromButton = (button, id) => { moderated = [button, id]; };
    gear.click();
    assert.deepEqual(moderated, [gear, 7]);
    dm.click();
    assert.deepEqual(sent, [['start-dm', 7]]);
    assert.equal(doc.getElementById('profile-popup'), null);
    const self = open({ id: 1 });
    assert.ok(self.querySelector('#profile-popup-edit-btn'));
    assert.equal(self.querySelector('.profile-gear-btn'), null);
    assert.equal(self.querySelector('.profile-dm-btn').title, catalog.users.notes_to_self);
    self.querySelector('.profile-dm-btn').click();
    assert.deepEqual(sent.at(-1), ['start-dm', 1]);
  }
});

test('the default card draws a round avatar whatever shape was saved and keeps a role icon beside its colour', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const { open } = memberCardFixture();
  const role = { name: 'Garden', color: '#336633', color2: '#99cc99', icon: '/uploads/leaf.png' };
  for (const shape of ['circle', 'rounded', 'squircle', 'hex', 'diamond', 'square']) {
    const card = open({ avatarShape: shape, roles: [role] });
    const ring = card.querySelector('.profile-popup-avatar-ring');
    assert.equal(ring.getAttribute('aria-hidden'), 'true');
    assert.equal(ring.className, 'profile-popup-avatar-ring avatar-circle', shape);
    assert.ok(card.querySelector('.profile-popup-avatar').classList.contains('avatar-circle'), shape);
    const chip = card.querySelector('.profile-popup-role');
    assert.equal(chip.querySelector('.role-icon').getAttribute('src'), role.icon);
    assert.match(chip.querySelector('.profile-role-dot').getAttribute('style'), /linear-gradient\(90deg, #336633, #99cc99\)/);
  }
  // A themed card has the same ring and role dot; only the stylesheet hides the ring over the fade.
  const custom = open({ profileTheme: { top: '#334422', bottom: '#546633' }, roles: [role] });
  assert.equal(custom.querySelector('.profile-popup-avatar-ring').className, 'profile-popup-avatar-ring avatar-circle');
  assert.ok(custom.querySelector('.profile-popup-role').querySelector('.profile-role-dot'));
  assert.match(theme, /\.profile-popup:not\(\.has-profile-theme\) \.profile-popup-avatar-ring \{[^}]*inset: -\.3125rem;[^}]*background: var\(--hb-popover-surface\)/);
  assert.match(theme, /\.profile-popup\.has-profile-theme \.profile-popup-avatar-ring \{ display: none; \}/);
});

test('hover profiles omit controls until promoted, and member themes share the default body', () => {
  const { app, open, sent } = memberCardFixture();
  for (const theme of [null, { top: '#425578', bottom: '#562066' }]) {
    app._isHoverPopup = true;
    app._hoverTarget = {};
    const card = open({ profileTheme: theme, bio: 'long bio '.repeat(11) });
    assert.ok(card.classList.contains('profile-popup-hover'));
    if (theme) {
      const body = card.querySelector('.profile-popup-body');
      assert.equal(card.style['--profile-theme-top'], theme.top);
      assert.equal(card.style['--profile-theme-bottom'], theme.bottom);
      const details = card.querySelector('.profile-popup-details');
      assert.equal(details.parentElement, body);
      assert.deepEqual(details.children.filter(el => el.matches('.profile-popup-roles, .profile-popup-join-date'))
        .map(el => el.className), ['profile-popup-join-date', 'profile-popup-roles']);
      assert.equal(body.children.filter(el => el.matches('.profile-badges')).length, 1);
    }
    const dm = card.querySelector('.profile-dm-btn');
    app._promoteHoverPopup(card);
    assert.equal(card.classList.contains('profile-popup-hover'), false);
    assert.equal(card.querySelector('.profile-dm-btn'), dm);
    dm.click();
  }
  assert.deepEqual(sent, [['start-dm', 7], ['start-dm', 7]]);
  assert.match(read('public/css/style-messages.css'), /\.profile-popup-hover \.profile-popup-actions\s*\{\s*display: none/);
  assert.match(layout, /\.profile-popup-hover \[data-habitat-voice-tools\],\s*\.profile-popup-hover \[data-habitat-profile-note\]\s*\{\s*display: none/);
  assert.match(read('themes/habitat-grafit.theme.css'), /\.profile-popup-hover \.profile-bio-toggle\s*\{\s*display: none/);
});

test('member rows, opening and live profile cards, and DM pop-outs agree on visible presence', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="online-users"></div><span id="dm-pip-avatar-wrap" aria-hidden="true"></span>';
  const app = load(doc, ['users', 'utilities', 'birthdays', 'badges', 'pip-panels', 'status', 'socket-channels'], {
    localStorage: { getItem: () => null }, clearInterval() {},
  });
  const handlers = new Map();
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, serverSettings: {}, currentChannel: 'main',
    _onlineByChannel: new Map(), socket: { connected: true, on: (event, fn) => handlers.set(event, fn) },
    _hasPerm: () => false, _canModerate: () => false, _pfpBorderMarker: () => '',
    _applyProfileTheme: card => card.classList.add('has-profile-theme'),
  });
  const expectDot = (selector, state) => {
    const dot = doc.querySelector(selector);
    assert.equal(dot.className.split(/\s+/).at(-1), state, selector);
    assert.equal(dot.getAttribute('role'), 'img', selector);
    assert.equal(dot.getAttribute('aria-label'), t('app.profile.' + state), selector);
    assert.equal(dot.title, dot.getAttribute('aria-label'), selector);
    assert.equal(dot.closest('[aria-hidden="true"]'), null, selector);
  };
  const dm = { code: 'dm', dm_target: { id: 2, username: 'Kim' } };
  const cardDot = '.profile-popup-status-dot';
  const pipDot = '.dm-pip-status-dot';
  app._listenPresenceAndVoice();
  for (const [status, online, state, id = 2] of [
    ['online', true, 'online'], ['away', true, 'away'], ['dnd', true, 'dnd'],
    ['invisible', true, 'offline'], ['invisible', true, 'invisible', 1],
    ['online', false, 'offline'], ['away', false, 'offline'], ['dnd', false, 'offline'],
    ['invisible', false, 'offline', 1], ['offline', false, 'offline'],
  ]) {
    const member = { id, username: 'Kim', displayName: 'Kim', status, online };
    app.userStatus = status;
    app.socket.connected = online;
    app._renderOnlineUsers([member]);
    expectDot('.user-status-dot', state);
    assert.equal(doc.querySelector('.user-item').getAttribute('aria-label'), 'Kim, ' + t('app.profile.' + state));
    app._showProfilePopup(member);
    expectDot(cardDot, state);
    app._refreshOpenProfileCard({ ...member, online: true, status: 'online' });
    app._refreshOpenProfileCard(member);
    expectDot(cardDot, state);
    app._onlineByChannel.set('dm', [member]);
    app._refreshDMPipHeader({ ...dm, is_self_dm: id === 1 }, 'Kim');
    expectDot(pipDot, state);
  }
  const member = { id: 2, username: 'Kim', displayName: 'Kim', online: true, status: 'away' };
  app._showProfilePopup(member);
  const broadcast = users => handlers.get('online-users')({ users, channelCode: 'dm', visibilityMode: 'online' });
  broadcast([member]);
  expectDot(cardDot, 'away');
  handlers.get('online-users-delta')({ remove: [2], channelCode: 'dm', visibilityMode: 'online' });
  expectDot(cardDot, 'offline');
  app._lastOnlineUsers = [member];
  app._refreshDMPipHeader(dm, 'Kim');
  expectDot(pipDot, 'offline');
  app._refreshDMPipHeader({ ...dm, is_group: true }, 'Group');
  assert.equal(doc.querySelector(pipDot), null);
  app.userStatus = 'dnd';
  app.socket.connected = true;
  app._showProfilePopup({ ...member, id: 1, status: 'dnd', statusText: 'At work' });
  app._updateStatusPickerUI();
  expectDot(cardDot, 'dnd');
  app.socket.connected = false;
  app._updateStatusPickerUI();
  expectDot(cardDot, 'offline');
  assert.equal(doc.querySelector('.profile-popup-status-text').textContent, 'At work');

  const changes = [];
  doc.dispatchEvent = event => changes.push([event.type, event.detail.userId]);
  app.userStatusText = 'Taking a break';
  app._updateStatusPickerUI();
  assert.deepEqual(changes, [['haven:presence-change', 1]]);
  assert.equal(app._dmPartnerPresence({ is_self_dm: true }).statusText, 'Taking a break');
  assert.equal(doc.querySelector('.profile-popup-status-text').textContent, 'Taking a break');
  app._updateStatusPickerUI();
  assert.equal(changes.length, 1, 'unchanged status text does not repaint DM surfaces');
});

test('a saved avatar shape, animated photos and fitted frames leave the member dot outside a round artwork', async () => {
  const doc = page();
  const app = load(doc, ['users', 'avatar-editor', 'appearance', 'utilities'], { localStorage: { getItem: () => null } });
  Object.assign(app, { user: { id: 1 }, _nicknames: {}, serverSettings: {}, _hasPerm: () => false,
    _canModerate: () => false, _birthdayMarkHtml: () => '', _getNickname: (_, name) => name,
    _viewerAnimPref: () => 'hover', _frozenFrame: async () => 'data:image/png;base64,AA==' });
  for (const avatarShape of ['circle', 'rounded', 'squircle', 'hex', 'diamond', 'square']) {
    for (const avatar of [null, '/uploads/still.jpg', '/uploads/animated.gif']) {
      for (const border of [null, '/uploads/frame.gif']) {
        const user = { id: 9, username: 'Kim', avatarShape, avatar, border, animateProfile: 'trigger',
          borderTransform: [{ type: 'rotate', deg: 20 }] };
        doc.body.innerHTML = app._renderUserItem(user);
        const wrapper = doc.querySelector('.user-avatar-wrapper');
        const dot = wrapper.querySelector('.user-status-dot');
        assert.equal(dot.parentElement, wrapper);
        assert.equal(wrapper.children.at(-1), dot);
        assert.equal(wrapper.querySelector('[class*="avatar-"]:is(.avatar-rounded, .avatar-squircle, .avatar-hex, .avatar-diamond, .avatar-square)'), null);
        assert.ok(wrapper.querySelector('.user-item-avatar').classList.contains('avatar-circle'), avatarShape);
        if (avatar) {
          const photo = wrapper.querySelector('img');
          assert.equal(photo.dataset.animate, 'trigger');
          if (avatar.endsWith('.gif')) {
            app._freezePfpImg(photo);
            await Promise.resolve();
            assert.match(photo.src, /^data:image\/png/);
            assert.equal(photo.parentElement, wrapper);
            assert.equal(dot.parentElement, wrapper);
          }
        }
        const frame = wrapper.querySelector('.pfp-border');
        assert.equal(Boolean(frame), Boolean(border));
        if (frame) {
          app._foldPfpBorder(frame);
          assert.equal(frame.parentElement, wrapper);
          assert.equal(frame.querySelector('.pfp-border-img').dataset.animate, 'trigger');
          assert.equal(frame.querySelector('.user-status-dot'), null);
        }
      }
    }
  }
});

test('the roster groups visible channel roles by level and counts only matching members', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="user-search-wrap"></div><div id="online-users"></div>';
  const app = load(doc, ['users', 'utilities'], { localStorage: { getItem: () => null } });
  Object.assign(app, { user: { id: 8 }, _nicknames: {}, serverSettings: {}, _getNickname: (_, name) => name,
    _birthdayMarkHtml: () => '', _pfpBorderMarker: () => '', _canModerate: () => false, _hasPerm: () => false });
  const mod = { id: 7, name: 'Mod <team>', level: 5, color: '#669955' };
  const helper = { id: 1, name: 'Helpers', level: 10, color: '#884433' };
  const hidden = { id: 9, name: 'Private', level: 99, transparent: 1, color: '#339955' };
  const people = [
    { id: 1, username: 'Zara', role: mod },
    { id: 2, username: 'Adam', role: { ...mod, level: 50 } },
    { id: 3, username: 'Sam', role: helper, statusText: 'On duty' },
    { id: 4, username: 'Lana', role: hidden },
    { id: 5, username: 'Finn', role: null },
    { id: 6, username: 'Bart', role: mod, online: false },
    { id: 8, username: 'Ada', status: 'invisible', online: true, role: helper },
  ];
  const roster = doc.getElementById('online-users');
  const entries = () => roster.children.map(el => el.dataset.userId || el.textContent);
  app._renderOnlineUsers(people);
  assert.deepEqual(entries(), ['Mod <team> — 2', '2', '1', 'Helpers — 1', '3', 'Online — 2', '5', '4', 'Offline — 2', '8', '6']);
  assert.equal(roster.querySelector('[data-user-id="1"]').querySelector('.user-item-name').getAttribute('style'), 'color:#669955');
  assert.equal(roster.querySelector('[data-user-id="4"]').querySelector('.user-role-badge'), null);
  assert.equal(roster.querySelector('.user-status-text').textContent, 'On duty');
  assert.match(roster.querySelector('[data-user-id="8"]').getAttribute('aria-label'), /Invisible/);
  assert.equal(app._lastOnlineUsers[6].online, true);

  // A broadcast that draws the same list keeps the rows, their listeners and keyboard stop.
  const first = roster.querySelector('[data-user-id="1"]');
  app._renderOnlineUsers(people.map(person => ({ ...person })));
  assert.equal(roster.querySelector('[data-user-id="1"]'), first);
  app._renderOnlineUsers(people.map(person => person.id === 1 ? { ...person, statusText: 'Away' } : person));
  assert.notEqual(roster.querySelector('[data-user-id="1"]'), first);
  assert.equal(roster.querySelector('[data-user-id="1"]').querySelector('.user-status-text').textContent, 'Away');
  // Something else wrote the list (a loading or failed state): the next roster draws again.
  roster.innerHTML = '<p class="surface-state">Loading</p>';
  app._renderOnlineUsers(people.map(person => person.id === 1 ? { ...person, statusText: 'Away' } : person));
  assert.ok(roster.querySelector('[data-user-id="1"]'));
  app._renderOnlineUsers(people);

  app._userFilter = ' AD ';
  app._renderOnlineUsers(people);
  assert.deepEqual(entries(), ['Mod <team> — 1', '2', 'Offline — 1', '8']);
  app._userFilter = 'no such person';
  app._renderOnlineUsers(people);
  assert.equal(roster.querySelector('.user-group-label'), null);
  assert.equal(roster.querySelector('[role="status"]').textContent, t('users.no_search_matches'));
  assert.equal(doc.getElementById('user-search-wrap').style.display, '');
});

test('the note prompt enforces its requested limit on the editor itself', async () => {
  const doc = page();
  const app = load(doc, ['utilities']);
  const answer = app._showPromptModal('Note', 'This note is kept in this browser only.', '', { maxLength: 500 });
  assert.equal(doc.getElementById('prompt-modal-input').maxLength, 500);
  doc.getElementById('prompt-modal-cancel').dispatch('click');
  assert.equal(await answer, null);
});

test('a thread owns its reply across switches, closes, sends and parent deletion', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="thread-panel"><span id="thread-panel-title"></span><span id="thread-parent-preview"></span>' +
    '<div id="thread-messages"></div><textarea id="thread-input"></textarea></div>';
  let expireThread;
  const app = load(doc, ['threads', 'socket-events', 'ui'], { localStorage: { getItem: () => null },
    setTimeout(fn, ms) { if (ms === 15000) expireThread = fn; },
  });
  const socket = new EventEmitter();
  Object.assign(app, { socket, _autoEmoteWords: text => text });
  app._listenMessageChanges();
  app._bindEscapeShortcuts();
  const input = doc.getElementById('thread-input');
  const notices = [];
  app._showToast = (...args) => notices.push(args);
  const composer = doc.createElement('textarea'), opener = doc.createElement('button');
  composer.id = 'message-input';
  doc.body.append(composer, opener);
  const open = id => app._openThread(id);
  const del = messageId => socket.emit('message-deleted', { messageId, channelCode: 'elsewhere' });
  open(1);
  input.value = '  unfinished reply\n';
  expireThread();
  const feed = doc.getElementById('thread-messages');
  assert.equal(feed.getAttribute('aria-busy'), 'false');
  assert.ok(feed.hasAttribute('data-failed'));
  open('1');
  assert.equal(feed.getAttribute('aria-busy'), 'true');
  assert.ok(!feed.hasAttribute('data-failed'));
  assert.equal(input.value, '  unfinished reply\n');
  open(2);
  assert.equal(input.value, '');
  pressKey(doc, 'Escape');
  assert.equal(app._activeThreadParent, null, 'another thread’s draft cannot hold this thread open');
  open(1);
  pressKey(doc, 'Escape');
  assert.equal(app._activeThreadParent, 1);
  assert.equal(input.value, '  unfinished reply\n');
  app._closeThread({ restoreFocus: false }); // switchChannel uses this path.
  open(2);
  input.value = 'second draft';
  open('1');
  assert.equal(input.value, '  unfinished reply\n');
  let sent;
  socket.once('send-thread-message', data => { sent = data; });
  app._sendThreadMessage();
  assert.equal(sent.content, 'unfinished reply');
  open(2);
  assert.equal(input.value, 'second draft');
  open(1);
  assert.equal(input.value, '', 'sending a restored draft consumes it');
  del('2');
  assert.equal(notices.length, 1, 'a cached unsent reply also gets a notice');
  open(2);
  assert.equal(input.value, '', 'deletion clears an inactive draft');
  input.value = 'about to be deleted';
  app._threadOpener = opener;
  composer.focus();
  del(2);
  assert.equal(doc.activeElement, composer);
  assert.equal(notices.length, 2);
  assert.deepEqual(notices[1], [notices[0][0], 'info']);
  assert.match(notices[1][0], /unsent.*parent message was deleted/i);
  assert.equal(app._activeThreadParent, null);
  open('2');
  assert.equal(input.value, '', 'closing a deleted parent does not recache it');

  app._threadOpener = opener;
  input.focus();
  del(2);
  assert.equal(doc.activeElement, opener);
  assert.equal(notices.length, 2, 'no discarded reply means no notice');
  const row = doc.createElement('li');
  row.setAttribute('data-msg-id', '3');
  doc.body.appendChild(row);
  row.appendChild(opener);
  opener.focus();
  open(3);
  del(3);
  assert.equal(doc.activeElement, composer, 'the deleted parent cannot serve as the opener');

  for (let id = 10; id < 43; id++) {
    open(id);
    input.value = String(id);
  }
  app._closeThread();
  open(10);
  assert.equal(input.value, '', 'oldest of 33 drafts was evicted');
  open(11);
  assert.equal(input.value, '11');
  open(42);
  assert.equal(input.value, '42');
});

function profileEditor(globals = {}) {
  const doc = page();
  doc.body.innerHTML = '<div id="rename-modal"><input id="rename-input"><textarea id="edit-profile-bio"></textarea>' +
    '<input id="edit-profile-birthday"><input id="edit-profile-birthday-hidden"><input id="edit-profile-birthday-hide-year">' +
    '<div id="user-profile-groups-manager"></div><button id="save-rename-btn"></button></div>';
  const field = id => doc.getElementById(id);
  for (const id of ['rename-input', 'edit-profile-bio', 'edit-profile-birthday']) {
    field(id).after = el => field(id).parentElement.appendChild(el);
  }
  for (const id of ['current-user', 'admin-controls', 'admin-mod-panel']) {
    const el = doc.createElement('div'); el.id = id; doc.body.appendChild(el);
  }
  const timers = new Map();
  const context = { document: doc, t, setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  const HabitatForm = vm.runInNewContext(read('public/js/form-state.js') + '\nHabitatForm', context);
  const app = load(doc, ['people', 'socket-channels', 'socket-events', 'server-notices', 'avatar-editor'], {
    HabitatForm, localStorage: { setItem() {} },
    t: (key, params) => t(key).replace(/\{\{(\w+)\}\}/g, (_, name) => params?.[name] ?? ''), ...globals
  });
  const socket = new EventEmitter();
  socket.connected = true;
  const sent = [], notices = [];
  const theme = { top: '#abcdef', bottom: '#124578' };
  Object.assign(app, {
    socket, user: { username: 'Ada', bio: 'from second session', roles: [{ id: 5, level: 0 }], profileTheme: theme },
    _pendingBannerColor: null, _pendingProfileTheme: { bottom: theme.bottom, top: theme.top },
    _showToast: (...args) => notices.push(args), _renderUserBarAvatar() {}, _commitBorderDraft() {},
    _commitBannerPicture() { sent.push('avatar settings'); }, _renderUserProfileGroupsList() {},
    _hasGlobalPerm: () => false, _hasAnyAdminSettingsAccess: () => false, _safeHexColor: c => c,
    _cleanProfileTheme: v => v, _revertPendingChannelToggle() {}, _restoreRefusedDraft() {},
  });
  app._listenMessageChanges();
  app._listenPresenceAndVoice();
  for (const event of ['rename-user', 'set-bio', 'set-birthday', 'set-banner-color', 'set-profile-theme']) {
    socket.on(event, () => sent.push(event));
  }
  field('rename-input').value = 'Ada';
  field('edit-profile-bio').value = ' from second session ';
  Object.assign(field('edit-profile-birthday'), { value: '', validity: { valid: true } });
  field('edit-profile-birthday-hidden').checked = false;
  field('edit-profile-birthday-hide-year').checked = true;
  const groups = field('user-profile-groups-manager');
  groups.querySelectorAll = () => [{ dataset: { role: '5' } }];
  const modal = field('rename-modal'), button = field('save-rename-btn');
  modal.style.display = 'flex';
  return { app, field, socket, notices, sent, timers, groups, modal, button };
}

test('profile save skips known values and waits for each changed field and group receipt', async () => {
  const { app, field, socket, notices, sent, timers, groups, modal, button } = profileEditor();
  await app._saveRename();
  assert.deepEqual(sent.splice(0), ['avatar settings'], 'no socket writes for known values');
  assert.deepEqual(notices, []);

  modal.style.display = 'flex';
  field('rename-input').value = 'Ada Lovelace';
  field('edit-profile-birthday-hidden').checked = true;
  field('edit-profile-bio').value = 'changed bio';
  app._pendingBannerColor = '#123456';
  app._pendingProfileTheme = null;
  groups.querySelectorAll = () => [];
  let ack;
  socket.timeout = ms => ({ emitWithAck: event => {
    assert.equal(ms, 10000);
    sent.push(event);
    return new Promise(resolve => { ack = resolve; });
  } });
  const save = app._saveRename();
  assert.deepEqual(sent, ['rename-user', 'set-bio', 'set-birthday', 'set-banner-color', 'set-profile-theme', 'update-groups', 'avatar settings']);
  assert.deepEqual([...timers.values()], Array(5).fill(8000));
  for (const [, receipt, data] of [
    ['rename-user', 'renamed', { user: { displayName: 'Ada Lovelace' } }],
    ['set-bio', 'bio-updated', { bio: 'changed bio' }],
    ['set-birthday', 'birthday-updated', { birthdayHidden: true }],
    ['set-banner-color', 'banner-color-updated', { color: '#123456' }],
    ['set-profile-theme', 'profile-theme-updated', { theme: null }],
  ]) {
    assert.equal(button.disabled, true);
    socket.emit(receipt, data);
    await new Promise(setImmediate);
  }
  assert.equal(button.disabled, true);
  ack({ groups: [] });
  await save;
  assert.equal(sent.at(-1), 'avatar settings');
  assert.equal(modal.style.display, 'none');
  assert.equal(button.getAttribute('aria-busy'), null);
  assert.deepEqual(notices, []);
  assert.equal(timers.size, 0);
  assert.equal(socket.listenerCount('disconnect'), 0);
  assert.equal(socket.listenerCount('error-msg'), 1);
});

test('profile receipts can finish during avatar upload and the avatar event waits for its URL', async () => {
  let finishUpload;
  const { app, socket, field, button, modal } = profileEditor({
    FormData,
    fetch(url) {
      assert.equal(url, '/api/upload-avatar');
      return new Promise(resolve => { finishUpload = resolve; });
    },
  });
  const urls = [];
  socket.on('set-avatar', data => urls.push(data.url));
  app._pendingAvatarFile = new Blob(['picture']);
  app._pendingAvatarColor = async () => null;
  app._resetAvatarEditState = () => {};
  field('edit-profile-bio').value = 'Updated bio';
  const save = app._saveRename();
  await new Promise(setImmediate);
  assert.equal(typeof finishUpload, 'function');
  socket.emit('bio-updated', { bio: 'Updated bio' });
  assert.equal(button.disabled, true);
  assert.deepEqual(urls, []);
  finishUpload({ ok: true, json: async () => ({ url: '/uploads/avatar.jpg' }) });
  await save;
  assert.deepEqual(urls, ['/uploads/avatar.jpg']);
  assert.equal(modal.style.display, 'none');
});

test('a first birthday without a receipt stays editable and out of the saved user', async () => {
  const writes = [];
  const { app, field, timers, notices, modal } = profileEditor({
    localStorage: { setItem: (...args) => writes.push(args) },
  });
  field('edit-profile-birthday').value = '2000-11-28';
  const save = app._saveRename();
  for (const expire of [...timers.keys()]) expire();
  await save;
  assert.equal(app.user.birthday, undefined);
  assert.equal(field('edit-profile-birthday').value, '2000-11-28');
  assert.equal(modal.style.display, 'flex');
  assert.deepEqual(notices, [[t('surface.profile_unconfirmed'), 'error']]);
  assert.ok(!writes.some(([key]) => key === 'haven_user'));
});

test('silent privacy toggles on a known birthday finish once', async () => {
  const { app, field, timers, sent, notices, modal } = profileEditor();
  app.user.birthday = '2000-11-28';
  field('edit-profile-birthday-hidden').checked = true;
  field('edit-profile-birthday-hide-year').checked = false;
  const save = app._saveRename();
  for (const expire of [...timers.keys()]) expire();
  await save;
  assert.equal(app.user.birthday, '2000-11-28');
  assert.equal(app.user.birthdayHidden, true);
  assert.equal(app.user.birthdayHideYear, false);
  assert.equal(modal.style.display, 'none');
  modal.style.display = 'flex';
  await app._saveRename();
  assert.equal(sent.filter(event => event === 'set-birthday').length, 1);
  assert.deepEqual(notices, []);
});

test('one deadline settles five silent fields while a refused birthday stays an error', async () => {
  const { app, field, socket, timers, notices, modal } = profileEditor();
  field('rename-input').value = 'Changed';
  field('edit-profile-bio').value = 'Updated';
  field('edit-profile-birthday').value = '2000-11-28';
  app._pendingBannerColor = '#123456';
  app._pendingProfileTheme = null;
  const save = app._saveRename();
  assert.equal(timers.size, 5);
  socket.emit('error-msg', 'Your birthday can only be set once.');
  for (const expire of [...timers.keys()]) expire();
  await save;
  assert.equal(modal.style.display, 'flex');
  assert.equal(field('edit-profile-birthday-error').textContent, 'Your birthday can only be set once.');
  assert.equal(app.user.birthday, undefined);
  assert.deepEqual(notices, [[t('surface.profile_unconfirmed'), 'error']]);
});

test('a late bio receipt allows saving the opening text again', async () => {
  const { app, field, socket, timers, sent } = profileEditor();
  const bio = field('edit-profile-bio');
  const opening = app.user.bio;
  app._bioOpened = opening; // Opening snapshot used by clients before this fix.
  bio.value = 'Later';
  let save = app._saveRename();
  for (const expire of [...timers.keys()]) expire();
  await save;
  socket.emit('bio-updated', { bio: 'Later' });
  bio.value = opening;
  save = app._saveRename();
  assert.equal(sent.filter(event => event === 'set-bio').length, 2);
  socket.emit('bio-updated', { bio: opening });
  await save;
  assert.equal(app.user.bio, opening);
});

test('server refusals preserve the name and bio and unrelated errors keep their ordinary notices', async () => {
  const { app, field, socket, notices, modal, groups } = profileEditor();
  const name = field('rename-input'), bio = field('edit-profile-bio');
  name.value = 'New Name';
  bio.value = 'a refused bio';
  groups.querySelectorAll = () => [];
  socket.timeout = () => ({ emitWithAck: async () => ({ error: 'Group refused.' }) });
  const save = app._saveRename();
  socket.emit('error-msg', 'Slow mode: wait 5s before sending another message');
  socket.emit('automod-refused', { surface: 'message' });
  socket.emit('error-msg', 'Chat verdict');
  assert.equal(app._profileRenameExpected, name.value);
  socket.emit('error-msg', 'That display name is already taken on this server');
  socket.emit('error-msg', 'A second unrelated error');
  await new Promise(setImmediate);
  assert.equal(app._profileRenameExpected, null);
  socket.emit('automod-refused', { surface: 'profile' });
  socket.emit('error-msg', 'Profile verdict');
  await save;
  assert.equal(name.value, 'New Name');
  assert.equal(bio.value, 'a refused bio');
  assert.equal(modal.style.display, 'flex');
  assert.equal(name.getAttribute('aria-invalid'), 'true');
  assert.equal(bio.getAttribute('aria-invalid'), 'true');
  assert.equal(field('rename-input-error').textContent, 'That display name is already taken on this server');
  assert.equal(field('edit-profile-bio-error').textContent, 'Profile verdict');
  assert.deepEqual(notices, ['Slow mode: wait 5s before sending another message', "Your message couldn't be sent: Chat verdict",
    'A second unrelated error', 'Group refused.'].map(message => [message, 'error']));
});

test('a shared profile verdict follows the missing receipt when both text fields are pending', async () => {
  const { app, socket, field } = profileEditor();
  field('rename-input').value = 'Accepted Name';
  field('edit-profile-bio').value = 'refused bio';
  const saving = app._saveRename();
  socket.emit('automod-refused', { surface: 'profile' });
  socket.emit('error-msg', 'Profile verdict');
  socket.emit('renamed', { user: { displayName: 'Accepted Name' } });
  await saving;
  assert.equal(field('edit-profile-bio-error').textContent, 'Profile verdict');
  assert.equal(field('rename-input-error'), null);
});

test('untagged preview automod is a bio refusal and a shared flood warning is a general error', async () => {
  const { app, field, socket, notices, modal } = profileEditor();
  field('edit-profile-bio').value = 'changed bio';
  const verdict = "Links to example.test aren't allowed here (blocked).";
  let save = app._saveRename();
  socket.emit('error-msg', verdict);
  await save;
  assert.equal(field('edit-profile-bio-error').textContent, verdict);
  assert.equal(modal.style.display, 'flex');
  assert.deepEqual(notices, []);
  save = app._saveRename();
  socket.emit('error-msg', 'Slow down: too many requests');
  await save;
  assert.deepEqual(notices, [['Slow down: too many requests', 'error']]);
});

test('an unanswered rename releases its marker and a later rename is announced', async () => {
  const { app, field, socket, timers, notices, modal, button } = profileEditor();
  field('rename-input').value = 'Later';
  const save = app._saveRename();
  socket.emit('renamed', { user: { displayName: 'Other' } });
  assert.equal(app._profileRenameExpected, 'Later');
  assert.equal(timers.size, 1, 'another rename cannot confirm this one');
  for (const expire of [...timers.keys()]) expire();
  await save;
  assert.equal(modal.style.display, 'flex');
  assert.equal(button.getAttribute('aria-busy'), null);
  assert.equal(app._profileRenameExpected, null);
  assert.match(notices.at(-1)[0], /did not confirm/);
  socket.emit('renamed', { user: { displayName: 'Later' } });
  assert.equal(notices.at(-1)[1], 'success');
  assert.equal(app.user.displayName, 'Later');
});

test('a disconnected rename clears its marker and a missing group acknowledgement keeps the editor open', async () => {
  const { app, field, socket, notices, modal, groups } = profileEditor();
  field('rename-input').value = 'Later';
  const save = app._saveRename();
  socket.connected = false;
  socket.emit('disconnect');
  await save;
  assert.equal(app._profileRenameExpected, null);
  assert.deepEqual(notices.pop(), [t('auth.errors.connection_error'), 'error']);
  socket.connected = true;
  field('rename-input').value = 'Ada';
  groups.querySelectorAll = () => [];
  socket.timeout = () => ({ emitWithAck: async () => { throw new Error('timeout'); } });
  await app._saveRename();
  assert.equal(modal.style.display, 'flex');
  assert.deepEqual(notices, [[t('toasts.role_server_no_response'), 'error']]);
});

test('cleanup waits for an affirmative destructive confirmation before sending the request', async () => {
  const doc = page(), fields = new Map();
  doc.getElementById = id => {
    if (!fields.has(id)) fields.set(id, doc.createElement('button'));
    return fields.get(id);
  };
  const app = load(doc, ['admin-controls']);
  const socket = new EventEmitter();
  let calls = 0, answer;
  socket.on('run-cleanup-now', () => calls++);
  Object.assign(app, { socket, _setupTransferAdminRow() {}, _showToast() {},
    _confirm(message, options) {
      assert.equal(message, t('habitat.cleanupConfirm'));
      assert.equal(options.danger, true);
      return new Promise(resolve => { answer = resolve; });
    },
  });
  app._bindAdminControls();
  for (const choice of [false, true]) {
    doc.getElementById('run-cleanup-now-btn').click();
    assert.equal(calls, 0);
    answer(choice);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, Number(choice));
  }
});

test('Invite prepares one bounded link, reconciles retries and keeps the manager read-only on open', async () => {
  const doc = page(), fields = new Map(), saved = new Map(), requests = [];
  doc.getElementById = id => {
    if (!fields.has(id)) fields.set(id, Object.assign(doc.createElement('div'), { id }));
    return fields.get(id);
  };
  let finish;
  const HabitatForm = { socketRequest(socket, event, payload, receipt, options) {
    assert.equal(event, 'create-invite-code');
    requests.push(payload);
    assert.ok(options.accept({ type: 'success', message: 'Invite link created: ' + payload.code }));
    return new Promise(resolve => { finish = resolve; });
  } };
  const globals = { HabitatForm, crypto: require('node:crypto').webcrypto,
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    HabitatSurface: { wait() {}, line: () => doc.createElement('button') } };
  const app = load(doc, ['ui', 'admin-controls'], globals);
  const inviteModal = doc.getElementById('invite-links-modal');
  const listen = inviteModal.addEventListener.bind(inviteModal);
  inviteModal.addEventListener = (type, handler, options) => {
    if (!options?.once) return listen(type, handler);
    const once = event => {
      inviteModal.removeEventListener(type, once);
      handler(event);
    };
    listen(type, once);
  };
  app._bindMemberSearch();
  Object.assign(app, { user: { id: 7, isAdmin: true }, socket: new EventEmitter(), _setupTransferAdminRow() {},
    channels: [{ id: 1 }, { id: 2, is_private: true }, { id: 3, is_dm: true }, { id: 4, parent_channel_id: 1 }],
    _shareOrigin: () => 'https://chat.example', _shareOriginAt: 1, _escapeHtml: String,
    _fmtDateTime: (value, opts) => { expiryFormats.push(opts); return String(value); } });
  const expiryFormats = [];
  app._bindAdminControls();
  const launcher = doc.createElement('button');
  launcher.focus();
  app._openInviteLinksModal();
  assert.equal(doc.activeElement, doc.getElementById('invite-links-heading'));
  app.socket.emit('invite-codes-list', []);
  assert.equal(requests.length, 0);
  app._openInviteLinksModal(true);
  app.socket.emit('invite-codes-list', []);
  app.socket.emit('invite-codes-list', []);
  assert.equal(requests.length, 1);
  const { code, channels, maxUses, expiresInHours } = requests[0];
  assert.deepEqual([...channels], [1]);
  assert.equal(maxUses, 1);
  assert.equal(expiresInHours, 168);
  finish({ status: 'unconfirmed' });
  await Promise.resolve();
  app._openInviteLinksModal(true);
  const row = { code, created_by: 7, id: 10, enabled: true, expires_at: 'December 20', max_uses: 1, channels: [1] };
  app.socket.emit('invite-codes-list', [row]);
  const host = doc.getElementById('invite-codes-list');
  assert.equal(host.querySelector('input').getAttribute('value'), 'https://chat.example/?invite=' + code);
  assert.equal(host.querySelector('input').getAttribute('aria-label'), t('habitat.inviteLink'));
  assert.ok(host.querySelector('[data-act="copy"]'));
  assert.ok(host.querySelector('[data-act="edit"]'));
  // Copy link is the primary action and takes focus once. The expiry reads to the minute.
  assert.equal(doc.activeElement, host.querySelector('[data-act="copy"]'));
  assert.equal(JSON.stringify(expiryFormats.at(-1)), JSON.stringify({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const edit = host.querySelector('[data-act="edit"]');
  edit.focus();
  app.socket.emit('invite-codes-list', [row]);
  assert.equal(doc.activeElement, host.querySelector('[data-act="edit"]'), 'address refresh preserves the focused action');
  assert.equal(requests.length, 1);
  app._openInviteLinksModal(true);
  app.socket.emit('invite-codes-list', [{ ...row, use_count: 1 }]);
  assert.equal(requests.length, 2);
  assert.notEqual(requests[1].code, code);
  doc.getElementById('invite-links-modal').style.display = 'none';
  finish({ status: 'received' });
  await Promise.resolve();
  app.socket.emit('invite-codes-list', []);
  assert.equal(requests.length, 2);
  doc.getElementById('close-invite-links-btn').click();
  assert.equal(doc.activeElement, launcher);
  const serverInvite = doc.getElementById('right-btn-invite-popout');
  serverInvite.click();
  assert.equal(doc.activeElement, doc.getElementById('invite-links-heading'));
  doc.getElementById('invite-links-modal').click();
  assert.equal(doc.activeElement, serverInvite);
});

test('Invite replaces its own spent link, recovers a lost receipt in one Retry and explains the link cap', async () => {
  const doc = page(), fields = new Map(), saved = new Map(), log = [];
  doc.getElementById = id => {
    if (!fields.has(id)) fields.set(id, Object.assign(doc.createElement('div'), { id }));
    return fields.get(id);
  };
  let finish;
  const HabitatForm = { socketRequest(socket, event, payload) {
    log.push([event, payload.code]);
    return new Promise(resolve => { finish = resolve; });
  } };
  const HabitatSurface = { wait() {}, line(key, retry) {
    const node = doc.createElement('div');
    node.setAttribute('data-key', key);
    node.textContent = t(key);
    if (retry) node.appendChild(Object.assign(doc.createElement('button'), { textContent: 'Retry' }));
    return node;
  } };
  const app = load(doc, ['ui', 'admin-controls'], { HabitatForm, HabitatSurface, crypto: require('node:crypto').webcrypto,
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } });
  const socket = new EventEmitter();
  const emit = socket.emit.bind(socket);
  socket.emit = (event, data) => { if (event !== 'invite-codes-list') log.push([event, data?.id]); return emit(event, data); };
  Object.assign(app, { user: { id: 7 }, socket, _setupTransferAdminRow() {}, _hasGlobalPerm: perm => perm === 'invite_users',
    _hasPerm: () => false, channels: [{ id: 1 }], _shareOrigin: () => 'https://chat.example', _shareOriginAt: 1,
    _escapeHtml: String, _fmtDateTime: String });
  app._bindAdminControls();
  const host = doc.getElementById('invite-codes-list');
  const modal = doc.getElementById('invite-links-modal');
  const settle = () => new Promise(resolve => setImmediate(resolve));

  app._openInviteLinksModal(true);
  socket.emit('invite-codes-list', []);
  const code = log.find(([event]) => event === 'create-invite-code')[1];
  // The first receipt was lost and Retry's resend is refused because the server already stored it.
  log.length = 0;
  finish({ status: 'refused', message: 'That code is already in use. Pick another.' });
  await settle();
  assert.deepEqual(log, [['get-invite-codes', undefined]], 'the refusal reads the list again');
  const row = { id: 10, code, created_by: 7, enabled: true, expires_at: 'December 20', max_uses: 1, channels: [1] };
  socket.emit('invite-codes-list', [row]);
  assert.equal(host.querySelector('input').getAttribute('value'), 'https://chat.example/?invite=' + code);

  // A spent quick link is removed before its replacement, so it never counts toward the cap.
  app._openInviteLinksModal(true);
  log.length = 0;
  socket.emit('invite-codes-list', [{ ...row, use_count: 1 }, { ...row, id: 11, code: 'team', label: 'Team', use_count: 1 }]);
  assert.deepEqual(log.slice(0, 2).map(([event, id]) => event === 'delete-invite-code' ? [event, id] : event),
    [['delete-invite-code', 10], 'create-invite-code']);
  assert.equal(log.filter(([event]) => event === 'delete-invite-code').length, 1, 'a labelled link is the member’s own');
  assert.notEqual(log[1][1], code);

  // The server's cap is explained with a way to clear old links, not a Retry that cannot succeed.
  finish({ status: 'refused', message: 'You already have 25 invite links. Delete one before making another.' });
  await settle();
  const line = host.firstChild;
  assert.equal(line.getAttribute('data-key'), 'surface.invite_limit');
  assert.ok(!line.querySelectorAll('button').some(button => button.textContent === 'Retry'));
  assert.equal(line.querySelector('button'), null);
  const manage = host.querySelector('button');
  assert.equal(manage.textContent, t('settings.admin.invite_links_manage'));
  let opened = 0;
  doc.getElementById('invite-manage-links').click = () => opened++;
  manage.click();
  assert.equal(opened, 1);
  assert.equal(modal.dataset.quickInvite, 'true');
});

test('invite creation stays busy across unrelated errors and releases on timeout, refusal, receipt or disconnect', async () => {
  const doc = page(), fields = new Map();
  doc.getElementById = id => {
    if (!fields.has(id)) fields.set(id, Object.assign(doc.createElement('input'), { id, value: '', validity: { valid: true } }));
    return fields.get(id);
  };
  let expire;
  const timers = { setTimeout(fn, ms) { assert.equal(ms, 8000); expire = fn; }, clearTimeout() { expire = null; } };
  const HabitatForm = vm.runInNewContext(read('public/js/form-state.js') + '\nHabitatForm', { document: doc, ...timers });
  const app = load(doc, ['admin-controls'], { HabitatForm });
  const socket = app.socket = new EventEmitter();
  socket.connected = true;
  app._setupTransferAdminRow = () => {};
  const notices = [];
  app._showToast = (...args) => notices.push(args);
  app._bindAdminControls();
  const label = doc.getElementById('invite-new-label'), button = doc.getElementById('invite-create-btn');
  label.value = 'Team';
  const create = () => button.listeners.click[0]({ currentTarget: button });
  let sends = 0;
  socket.on('create-invite-code', () => sends++);
  let saving = create();
  socket.emit('error-msg', 'Slow mode: wait 5s before sending another message');
  await create();
  assert.equal(sends, 1);
  assert.equal(button.disabled, true);
  expire();
  await saving;
  assert.equal(button.getAttribute('aria-busy'), null);
  assert.equal(label.value, 'Team');
  assert.equal(notices.length, 1);
  assert.match(notices[0][0], /invite may not have been created/i);
  assert.equal(notices.pop()[1], 'info');
  saving = create();
  socket.emit('error-msg', "You don't have permission to manage invite links");
  await saving;
  assert.equal(expire, null);
  assert.equal(label.value, 'Team');
  doc.getElementById('invite-new-slug').value = 'abc';
  saving = create();
  socket.emit('toast', { type: 'success', message: 'Something else' });
  socket.emit('toast', { type: 'success', message: 'Invite link created: other' });
  await Promise.resolve();
  assert.equal(button.disabled, true);
  socket.emit('toast', { type: 'success', message: 'Invite link created: abc' });
  await saving;
  assert.equal(label.value, '');
  assert.deepEqual(notices, []);
  label.value = 'Offline';
  saving = create();
  socket.connected = false;
  socket.emit('disconnect');
  await saving;
  assert.deepEqual(notices, [[t('auth.errors.connection_error'), 'error']]);
  assert.equal(button.getAttribute('aria-busy'), null);
  assert.equal(label.value, 'Offline');
});

test('replacing the server mute menu repeatedly leaves one outside-click listener and Escape releases it', () => {
  const doc = page();
  const make = doc.createElement;
  doc.createElement = tag => {
    const el = make(tag);
    el.getBoundingClientRect = () => ({ right: 80, bottom: 100 });
    return el;
  };
  const app = load(doc, ['server-mute', 'ui'], { window: {}, location: { origin: 'https://example.test' } });
  app._serverMuteMode = () => 'off';
  app._bindEscapeShortcuts();
  for (let i = 0; i < 4; i++) {
    app._showServerMuteMenu({ clientX: 10, clientY: 10 }, { own: true });
    assert.equal(doc.listeners.click.length, 1);
  }
  pressKey(doc, 'Escape');
  assert.equal(doc.getElementById('server-mute-menu'), null);
  assert.equal(doc.listeners.click.length, 0);
});

test('opening and typing into search keeps results hidden until submission', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="search-container"><input id="search-input"></div>' +
    '<div id="search-panel"><div id="search-panel-list"></div><div id="search-panel-count"></div></div>' +
    ['search-toggle-btn', 'search-close-btn', 'pinned-toggle-btn', 'pinned-close'].map(id => '<button id="' + id + '"></button>').join('');
  const scheduled = [], requests = [];
  const app = load(doc, ['search', 'ui'], { setTimeout: fn => scheduled.push(fn) });
  Object.assign(app, { currentChannel: 'a', _searchSaveRecent() {}, socket: { emit: (...args) => requests.push(args) } });
  app._bindSearchAndPins();
  doc.getElementById('search-toggle-btn').click();
  const panel = doc.getElementById('search-panel'), input = doc.getElementById('search-input');
  input.value = 'lounge';
  input.dispatch('input');
  input.dispatch('keydown', { key: 'Enter', isComposing: true });
  assert.equal(panel.style.display, 'none');
  assert.deepEqual(scheduled, []);
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(panel.style.display, 'flex');
  assert.equal(requests[0][1].query, 'lounge');
});

test('clearing an open search invalidates its request and one header click closes the input', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="search-container"><input id="search-input"></div><div id="search-panel"></div>' +
    ['search-toggle-btn', 'search-close-btn', 'pinned-toggle-btn', 'pinned-close'].map(id => '<button id="' + id + '"></button>').join('');
  const app = load(doc, ['search', 'ui']);
  app._bindSearchAndPins();
  const field = doc.getElementById('search-input');
  const toggle = doc.getElementById('search-toggle-btn');
  toggle.click();
  app._searchSetState('__public__', { query: 'previous', pending: true, results: [{ id: 12 }] });
  const token = app._searchNextToken();
  field.value = '';
  field.dispatch('input');
  assert.ok(app._searchSeq > token);
  assert.equal(app._searchGetState('__public__').results.length, 0);
  assert.equal(doc.getElementById('search-container').style.display, 'flex');
  toggle.click();
  assert.equal(doc.getElementById('search-container').style.display, 'none');
  assert.equal(doc.activeElement, toggle);
});

test('pagination and throttling leave the same result and its controls above the status', () => {
  const doc = page();
  const html = read('public/app.html');
  doc.body.innerHTML = html.slice(html.indexOf('<div id="search-panel"'), html.indexOf('</div>', html.indexOf('id="search-page-next"')) + 6) + '</div>';
  const HabitatSurface = vm.runInNewContext(read('public/js/surface-state.js') + '\nHabitatSurface', { document: doc, t });
  const app = load(doc, ['search'], { HabitatSurface });
  const ids = id => doc.getElementById(id);
  const result = id => ({ id, username: 'Ada', content: 'photo' });
  Object.assign(app, { _searchState: {}, socket: { emit() {} }, _getNickname: (_, name) => name,
    _getUserColor: () => '', _timeAttr: () => '', _formatTime: () => '', _formatContent: s => s,
    _searchHighlightTextNodes() {}, _searchDeferEmbeds() {}, _setupVideos() {} });
  app._searchReceiveResults('__public__', { page: 1, total: 45, query: 'photo', results: [result(12)] });
  const list = ids('search-panel-list'), row = list.firstChild, loading = ids('search-panel-loading');
  assert.equal(row.dataset.msgId, '12');
  app._searchGoToPage(1);
  assert.equal(list.firstChild, row);
  assert.equal(loading.style.display, 'flex');
  assert.ok(list.parentElement.children.indexOf(list) < list.parentElement.children.indexOf(loading));
  app._searchOnThrottled();
  assert.equal(list.firstChild, row);
  assert.match(list.children[1].textContent, /searching too quickly/i);
  list.children[1].querySelector('button').click();
  assert.deepEqual(list.children, [row]);
  app._searchReceiveResults('__public__', { page: 2, total: 45, query: 'photo', results: [result(50)] });
  assert.equal(list.firstChild.dataset.msgId, '50');
  assert.equal(loading.style.display, 'none');
});

test('search groups a page by channel code and leaves DM matches local; the Inbox keeps mention order and its server name', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="search-panel"><div id="search-panel-count"></div><div id="search-panel-list"></div></div>';
  const app = load(doc, ['search'], { localStorage: { getItem: () => null }, t: (key, params) => t(key).replace('{{n}}', params?.n) });
  const ids = id => doc.getElementById(id);
  const panel = ids('search-panel'), list = ids('search-panel-list');
  const results = [[12, 'A'], [15, 'B'], [11, 'A']].map(([id, channel_code]) => ({
    id, user_id: 9, channel_code, channel_name: 'lounge', username: 'Ada', content: 'hi'
  }));
  const jumps = [];
  Object.assign(app, { currentChannel: 'A', channels: [{ code: 'dm', is_dm: true }], serverSettings: { server_name_effective: 'Home' },
    _searchState: {}, _getNickname: (_, name) => name, _getUserColor: () => '', _timeAttr: () => '', _formatTime: () => '',
    _formatContent: s => s, _searchHighlightTextNodes() {}, _searchDeferEmbeds() {}, _setupVideos() {},
    _jumpToMessage: id => jumps.push(id), socket: { emit() {} } });
  app._memberById = () => ({ avatar: '/ada.png', role: { color: '#ad314a' } });
  app._safeColor = color => color;
  app._roleNameHtml = (_, name) => name;
  const rowIds = () => list.querySelectorAll('.search-result-item').map(row => row.dataset.msgId);
  app._searchReceiveResults('__public__', { total: 3, query: 'hi', results });
  assert.equal(panel.dataset.searchView, 'public');
  assert.equal(ids('search-panel-count').textContent, '3 Results');
  // Two channels share a name: grouping follows the code, while each heading's tooltip names the channel.
  assert.deepEqual(list.querySelectorAll('h3').map(h => h.title), ['#lounge', '#lounge']);
  assert.deepEqual(rowIds(), ['12', '11', '15']);
  const row = list.querySelector('.search-result-item');
  assert.equal(row.querySelector('.search-result-face').querySelector('img').getAttribute('src'), '/ada.png');
  assert.match(row.querySelector('.search-result-author').getAttribute('style'), /#ad314a/);
  assert.ok(row.querySelector('.search-result-byline').querySelector('.search-result-time'));
  const jump = row.querySelector('button');
  assert.equal(jump.textContent, t('habitat.searchJump'));
  row.listeners.click[0]({ target: jump });
  assert.deepEqual(jumps, [12]);
  app._searchRun('mentions:me');
  assert.equal(panel.dataset.searchView, 'public', 'a typed mentions filter keeps the search sort switch');
  app._searchSetState('__public__', { inbox: true });
  app._searchRenderPanel();
  assert.equal(panel.dataset.searchView, 'mentions');
  assert.equal(list.children.length, 0, 'a pending Inbox cannot display an unrelated search');
  app._searchReceiveResults('__public__', { total: 3, query: 'mentions:me', results });
  assert.deepEqual(rowIds(), ['12', '15', '11']);
  assert.deepEqual(list.querySelectorAll('small').map(el => el.textContent), ['Home', 'Home', 'Home']);
  assert.match(ids('search-panel-count').textContent, /Inbox.*Mentions · 3/);
  app._searchJumpTo('A', 11);
  assert.equal(panel.style.display, 'none');
  assert.deepEqual(jumps, [12, 11]);
  app.currentChannel = 'dm';
  app._searchReceiveResults('dm:dm', { query: 'hi', results: [{ id: 16, content: 'hi', username: 'Ada' }], isDM: true });
  assert.equal(panel.dataset.searchView, 'dm');
  assert.equal(list.querySelector('h3'), null);
  assert.deepEqual(rowIds(), ['16']);
});

test('typing a filter keeps the caret in the query and completing it preserves the remaining terms', () => {
  const doc = page();
  const html = read('public/app.html');
  doc.body.innerHTML = html.slice(html.indexOf('<input type="text" id="search-input"'), html.indexOf('<!-- Update available banner'));
  const storage = new Map();
  const queries = [];
  const app = load(doc, ['search'], { keepInColumn() {}, localStorage: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
  } });
  Object.assign(app, { user: { id: 7 }, _searchState: {}, _searchRun: query => queries.push(query) });
  const input = doc.getElementById('search-input');
  const pop = doc.getElementById('search-filter-popover');
  input.setRangeText = (text, start, end) => { input.value = input.value.slice(0, start) + text + input.value.slice(end); };
  for (const control of pop.querySelectorAll('button, input')) {
    control.getClientRects = () => {
      for (let node = control; node; node = node.parentElement) {
        if (node.hidden || node.style.display === 'none') return [];
      }
      return [{}];
    };
  }
  app._searchFilterInit();
  const type = (value, caret = value.length) => {
    input.focus();
    input.value = value;
    input.selectionStart = caret;
    input.dispatch('input');
  };
  input.value = '';
  input.dispatch('focus');
  assert.equal(pop.style.display, 'flex');
  type('fr');
  const visibleKeys = () => pop.querySelectorAll('[data-sfp-filter]').filter(chip => !chip.hidden).map(chip => chip.dataset.sfpFilter);
  assert.deepEqual(visibleKeys(), ['from']);
  type('cat has:im later', 'cat has:im'.length);
  const choice = pop.querySelector('.sfp-item');
  assert.equal(choice.dataset.token, 'has:image');
  assert.equal(doc.activeElement, input);
  input.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(doc.activeElement?.dataset.token, 'has:image');
  choice.click();
  assert.deepEqual(queries, ['cat has:image later']);
  type('');
  assert.equal(pop.querySelector('.sfp-recent-item').dataset.q, queries[0]);
  assert.equal(visibleKeys().length, 8);
  pop.querySelector('.sfp-remove').click();
  assert.equal(pop.querySelector('.sfp-recent-item'), null);
  assert.deepEqual([...app._searchLoadRecent()], []);
  app.user.id++;
  type('');
  assert.equal(pop.querySelector('.sfp-recent-item'), null);
  app._lastOnlineUsers = [{ username: 'Ada', avatar: '/ada.png' }, { username: 'Ada Lovelace' }];
  app._getNickname = (_, name) => name;
  type('from:@Ad');
  assert.deepEqual(pop.querySelectorAll('.sfp-item').map(row => row.dataset.token), ['from:Ada']);
  assert.equal(pop.querySelector('.sfp-avatar').querySelector('img').getAttribute('src'), '/ada.png');
  app.channels = [{ name: 'Garden', code: 'AB3' }, { name: 'Ada', code: 'AB4', is_dm: true }];
  type('in:#ab');
  assert.deepEqual(pop.querySelectorAll('.sfp-item').map(row => row.dataset.token), ['in:#AB3']);
  assert.match(pop.querySelector('.sfp-channel-icon').getAttribute('style'), /--hb-icon-hash/);
  type('has:embed');
  assert.equal(pop.querySelector('.sfp-item'), null);
  type('during:2026-11-29');
  assert.equal(doc.getElementById('sfp-date-input').value, '2026-11-29');
  type('on:');
  assert.equal(pop.style.display, 'none');
  app.channels = [{ code: 'private', is_dm: true }];
  app.currentChannel = 'private';
  type('has:im');
  assert.equal(pop.style.display, 'none');
  app._searchSaveRecent('private query');
  assert.equal(storage.size, 1);
});

test('search highlights separate public terms and keeps filter-shaped text literal in DMs', () => {
  const source = read('public/js/modules/app-search.js');
  const matcher = vm.runInNewContext(source.slice(source.indexOf('function searchMatchPattern'), source.indexOf('export default')) + 'searchMatchPattern', { RegExp });
  const query = 'rain from:ada tag:"field work" has:image C++ mentions:me';
  assert.deepEqual('C++ in the rain near Ada'.match(matcher(query, false)), ['C++', 'rain']);
  assert.equal(matcher('during:2026-11-29 pinned:true', false), null);
  assert.deepEqual('ask mentions:someone'.match(matcher('mentions:someone', false)), ['mentions:someone']);
  assert.deepEqual('say has:image please'.match(matcher('has:image please', true)), ['has:image please']);
});

test('moved search sort buttons query and page with the original filters', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="search-filter-popover"></div><div id="search-panel"><div id="sfp-sort">' +
    '<button class="sfp-sort-btn" data-sort="newest"></button><button class="sfp-sort-btn" data-sort="oldest"></button>' +
    '<button class="sfp-sort-btn" data-sort="relevant"></button></div></div>';
  const requests = [];
  const app = load(doc, ['search']);
  Object.assign(app, { currentChannel: 'Home', _searchState: {}, _searchRenderPanel() {}, socket: { emit: (_, data) => requests.push(data) } });
  const query = 'cat in:#cats has:image';
  app._searchReceiveResults('__public__', { query, total: 42, page: 1, filters: { has: 'image', in: 'cats' } });
  app._searchFilterInit();
  const buttons = doc.getElementById('sfp-sort').children;
  for (const button of [buttons[1], buttons[2], buttons[0]]) {
    button.click();
    assert.equal(requests.at(-1).page, 1);
    assert.equal(requests.at(-1).sort, button.dataset.sort);
    assert.equal(requests.at(-1).query, query);
    assert.deepEqual(buttons.map(b => b.getAttribute('aria-pressed')), buttons.map(b => String(b === button)));
  }
  app._searchGoToPage(1);
  assert.equal(requests.at(-1).query, query);
  assert.equal(requests.at(-1).page, 2);
});

test('open search chrome refreshes on a language change and a superseded cross-channel Jump stays cancelled', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="search-panel"></div>';
  const panel = doc.getElementById('search-panel');
  let resume, renders = 0;
  const visits = [];
  const app = load(doc, ['search'], { setTimeout: fn => { resume = fn; } });
  Object.assign(app, { currentChannel: 'A', switchChannel: code => { app.currentChannel = code; },
    _searchRenderPanel: () => renders++, _jumpToMessage: id => visits.push(id) });
  app._searchInit();
  const localeChanged = doc.listeners['haven:localechange'][0];
  panel.style.display = 'none';
  localeChanged();
  panel.style.display = 'flex';
  localeChanged();
  assert.equal(renders, 1);
  app._searchJumpTo('B', 19);
  app.switchChannel('C');
  resume();
  assert.deepEqual(visits, []);
  app._searchJumpTo('B', 19);
  resume();
  assert.deepEqual(visits, [19]);
});

test('opening Mentions from a compact DM lands in the public results drawer, then Escape releases it', async () => {
  const doc = page();
  doc.body.innerHTML = '<div id="app-body"></div><aside id="right-sidebar" data-habitat-fixed-members="compact"></aside>' +
    '<input id="search-input"><div id="search-container"></div><div id="search-panel"></div><button id="search-panel-close"></button>' +
    '<button id="search-toggle-btn"></button><button id="mobile-users-btn"></button>';
  const id = key => doc.getElementById(key);
  const app = load(doc, ['search', 'mentions'], { queueMicrotask });
  const visits = [];
  Object.assign(app, { channels: [{ code: 'dm', is_dm: true }, { code: 'rooms' }], currentChannel: 'dm', _searchState: {},
    _acknowledgeMentions() {}, switchChannel: async code => { app.currentChannel = code; visits.push(code); },
    _closeMobilePanels() { id('app-body').classList.remove('mobile-right-open'); },
    socket: { emit: (event, request) => visits.push([event, request.code, request.query, request.sort]) } });
  id('mobile-users-btn').addEventListener('click', () => id('app-body').classList.add('mobile-right-open'));
  await app._mentionsOpen();
  assert.deepEqual(visits, ['rooms', ['search-messages', 'rooms', 'mentions:me', 'newest']]);
  assert.equal(doc.activeElement, id('search-panel-close'));
  assert.equal(id('app-body').classList.contains('mobile-right-open'), true);
  app._searchClose();
  assert.equal(id('app-body').classList.contains('mobile-right-open'), false);
  assert.equal(id('search-panel').style.display, 'none');
});

test('staff see a connected invisible member as Invisible in All Members', () => {
  const src = read('public/js/modules/app-members-admin.js');
  assert.match(src, /_staffPresence\(m\) \{\s*const state = this\._statusDotClass\(m\);\s*return m\.status === 'invisible' && m\.online !== false && state === 'offline' \? 'invisible' : state;/);
  assert.match(src, /const presence = m\.banned \? 'offline' : this\._staffPresence\(m\);/);
});

test('a voice-only channel shows no composer, while read-only and timed-out channels keep their note', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/js/modules/app-channels.js'), 'utf8');
  assert.match(src, /toggleAttribute\('data-voice-only', !!\(_textOff && _mediaOff && !_isReadOnly && !timedOut\)\)/);
  const theme = require('fs').readFileSync(require('path').join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');
  assert.match(theme, /#message-input-area:has\(> #composer-unavailable\[data-voice-only\]\) \{ display: none !important; \}/);
});

test('Escape folds the open Pins views before it closes the panel, which reopens folded', () => {
  const doc = page();
  doc.body.innerHTML = '<div id="pinned-panel"><details class="pinned-views"><summary>Pins</summary>' +
    '<button id="pinned-fullscreen-btn"></button></details><button id="pinned-close"></button></div>' +
    '<input id="search-input">' +
    ['pinned-toggle-btn', 'search-toggle-btn', 'search-close-btn'].map(id => '<button id="' + id + '"></button>').join('');
  const app = load(doc, ['ui']);
  Object.assign(app, { currentChannel: 'room', _searchInit() {}, _requestPins() {}, _focusPinsToggle() {} });
  app._bindSearchAndPins();
  app._bindEscapeShortcuts();
  const panel = doc.getElementById('pinned-panel'), views = panel.querySelector('details');
  doc.getElementById('pinned-toggle-btn').click();
  assert.equal(panel.style.display, 'block');
  views.setAttribute('open', '');
  doc.getElementById('pinned-fullscreen-btn').focus();
  pressKey(doc, 'Escape');
  assert.equal(views.hasAttribute('open'), false);
  assert.equal(panel.style.display, 'block');
  assert.equal(doc.activeElement, views.querySelector('summary'));
  pressKey(doc, 'Escape');
  assert.equal(panel.style.display, 'none');
  panel.style.display = 'block';
  views.setAttribute('open', '');
  doc.getElementById('pinned-close').click();
  assert.equal(views.hasAttribute('open'), false);
});

test('a member profile theme keeps the default card structure and changes only its colours', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const { app, open } = memberCardFixture();
  // The structure a member sees: every element's tag, classes and Habitat marks, in order, without inline colours.
  const shape = node => [node.tagName, (node.getAttribute('class') || '').replace(/\s*has-profile-theme/, ''),
    node.getAttribute('data-habitat-mark') || '', node.getAttribute('data-dm-uid') || '', ...node.children.map(shape)];
  const themeColours = { top: '#5a47c9', bottom: '#2f5a1e' };
  for (const userId of [7, 1]) {
    const plain = open({ id: userId });
    const plainShape = JSON.stringify(shape(plain));
    const plainDm = plain.querySelector('.profile-dm-btn').textContent;
    const themed = open({ id: userId, profileTheme: themeColours });
    assert.ok(themed.classList.contains('has-profile-theme'));
    assert.equal(JSON.stringify(shape(themed)), plainShape, 'card ' + userId);
    // The inner panel holds About, Member since and Roles; Message names its recipient on one full-width button.
    const details = themed.querySelector('.profile-popup-details');
    assert.ok(details);
    for (const part of ['.profile-popup-bio', '.profile-popup-join-date', '.profile-popup-roles']) {
      assert.ok(details.querySelector(part), part);
    }
    assert.equal(themed.querySelector('.profile-popup-divider'), null);
    assert.equal(themed.querySelector('.profile-dm-btn').textContent, plainDm);
  }
  // Someone else's themed card names the recipient instead of Haven's "Send Message".
  assert.match(open({ profileTheme: themeColours }).querySelector('.profile-dm-btn').textContent, /deniz/);
  // Without a banner colour the cover takes the theme's top, drawn with the default rings.
  const banner = open({ profileTheme: themeColours }).querySelector('.profile-popup-banner');
  assert.equal(banner.style['--profile-banner'], undefined);
  assert.equal(open({ profileTheme: themeColours, bannerColor: '#aa3366' }).querySelector('.profile-popup-banner').style['--profile-banner'], '#aa3366');
  assert.match(theme, /--cover: var\(--profile-banner, var\(--profile-theme-top, var\(--hb-profile-banner\)\)\);\s*background-image:\s*repeating-radial-gradient/);
  // The quiet actions (Call, Video, More) and the note are added to every card.
  assert.match(read('plugins/HabitatLayout.plugin.js'), /\n {6}this\._profileActions\(card, userId\);/);
  for (const [, selector, body] of theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/has-profile-theme/.test(selector) && /profile-quick|profile-popup-details|profile-popup-actions|profile-dm-btn/.test(selector)) {
      assert.doesNotMatch(body, /display: none/, selector);
    }
  }
  // Panels and buttons take the theme's own tint, so each only deepens the glass under the text.
  assert.match(theme, /\.profile-popup\.has-profile-theme\[data-ink\] \{\s*--bg-active: var\(--bg-tertiary\);\s*--bg-input: var\(--bg-tertiary\);/);
  assert.match(theme, /\.profile-popup\.has-profile-theme:not\(:has\(#profile-popup-edit-btn\)\) \.profile-dm-btn,[^{]*#profile-popup-edit-btn \{\s*color: var\(--text-primary\); background: var\(--bg-hover\);/);
  const haven = read('public/css/style-messages.css');
  const tint = name => Number(haven.match(new RegExp('--' + name + ': rgba\\(var\\(--profile-theme-tint\\), ([.\\d]+)\\)'))[1]);
  // 4.5:1 for the card's ink over the fade, its glass and the strongest button tint, at every point and for several themes.
  const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const contrast = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
  const over = (c, top, alpha) => c.map((v, k) => v * (1 - alpha) + top[k] * alpha);
  for (const [top, bottom] of [['#5a47c9', '#2f5a1e'], ['#f4f1a0', '#ffffff'], ['#000000', '#1b1b1b'], ['#7a7a7a', '#808080'], ['#ff2266', '#22ffee']]) {
    const { ink, alpha } = app._profileThemeGlass(top, bottom, false);
    const text = ink === 'light' ? [1, 1, 1] : [0, 0, 0];
    const shade = ink === 'light' ? [0, 0, 0] : [1, 1, 1];
    for (let i = 0; i <= 32; i++) {
      for (const colour of app._profileThemeColorsAt(top, bottom, i / 32, false)) {
        const glass = over(colour, shade, alpha);
        for (const surface of [0, tint('bg-tertiary'), tint('bg-secondary'), tint('bg-hover')]) {
          assert.ok(contrast(text, over(glass, shade, surface)) >= 4.5, `${top} ${bottom} ${i} ${surface}`);
        }
      }
    }
  }
});

test('the badge submenu reads on demand, retries refused reads and sends manual badge changes for its member', async () => {
  const doc = page();
  const app = load(doc, ['context', 'channel-context'], { window: { innerWidth: 800, innerHeight: 800 } });
  const calls = [];
  app.socket = { timeout(ms) {
    assert.equal(ms, 10000);
    return { emit(event, payload, reply) { calls.push({ event, payload, reply }); } };
  } };
  const notices = [];
  app._showToast = message => notices.push(message);
  const menu = doc.createElement('div');
  doc.body.appendChild(menu);
  app._addMemberBadgeMenu(menu, 42);
  const trigger = menu.querySelector('button');
  trigger.getBoundingClientRect = () => ({ left: 0, right: 120, top: 0 });
  assert.equal(calls.length, 0);
  trigger.click();
  assert.deepEqual(calls.map(c => c.event), ['get-badges', 'get-member-badges']);
  assert.equal(calls[1].payload.userId, 42);
  const catalog = { ok: true, badges: [{ id: 2, kind: 'manual' }, { id: 3, kind: 'role' }] };
  calls[0].reply(null, catalog);
  calls[1].reply(null, { error: 'Rank too high' });
  await new Promise(setImmediate);
  assert.equal(menu.querySelector('.surface-state').textContent, 'Rank too high');
  menu.querySelector('.habitat-role-retry').click();
  calls[2].reply(null, catalog);
  calls[3].reply(null, { ok: true, badges: [{ id: 2, name: '<Badge>', enabled: true, held: false },
    { id: 3, name: 'Automatic', enabled: true, held: true }] });
  await new Promise(setImmediate);
  const boxes = menu.querySelectorAll('[role="menuitemcheckbox"]');
  assert.equal(boxes.length, 1);
  const box = boxes[0];
  assert.equal(box.textContent, '<Badge>');
  box.click();
  box.click();
  assert.equal(calls.length, 5);
  assert.deepEqual([calls[4].event, calls[4].payload.badgeId, calls[4].payload.userId], ['grant-badge', 2, 42]);
  calls[4].reply(null, { ok: true, held: true });
  assert.equal(box.getAttribute('aria-checked'), 'true');
  box.click();
  assert.equal(calls[5].event, 'revoke-badge');
  calls[5].reply(null, { error: 'Permission changed' });
  assert.deepEqual(notices, ['Permission changed']);
  assert.equal(box.getAttribute('aria-checked'), 'true');
  box.click();
  calls[6].reply(null, { ok: true, held: false });
  assert.equal(box.getAttribute('aria-checked'), 'false');
});

test('member menus keep badge, ban, voice and debug actions behind their own gates', () => {
  const doc = page();
  const flags = {};
  const app = load(doc, ['context'], { t: key => key, window: flags });
  const perms = new Set();
  Object.assign(app, { user: { id: 1 }, channels: [], _canModerate: () => false,
    _hasPerm: p => perms.has(p), _canManageBadges: () => perms.has('manage_badges'),
    _closeProfilePopup() {}, _addGroupMemberActions() {}, _placeUserContextMenu(menu) { this.menu = menu; } });
  const open = () => {
    app._showUserContextMenu({ target: doc.body }, 5, 'Ada');
    return app.menu.textContent;
  };
  assert.doesNotMatch(open(), /memberMenu\.(badges|moderation|copyId|call)/);
  perms.add('manage_badges');
  assert.match(open(), /memberMenu\.badges/);
  assert.doesNotMatch(app.menu.textContent, /memberMenu\.moderation/);
  perms.add('ban_user');
  open();
  const panel = app.menu.querySelector('[aria-label="habitat.memberMenu.moderation"]');
  assert.deepEqual(panel.children.map(b => b.textContent), ['users.gear_menu.ban', 'mod_cases.warn', 'mod_cases.history']);
  assert.ok(panel.children[0].classList.contains('user-ctx-danger'));
  perms.add('use_voice');
  assert.match(open(), /memberMenu\.call/);
  app.user.isGuest = true;
  assert.doesNotMatch(open(), /memberMenu\.call/);
  flags.HAVEN_DEBUG_VOICE = true;
  assert.match(open(), /memberMenu\.copyId$/);
});

test('switcher opens on recent visits, bolds matched letters, wraps the arrows and shows its prefixes as keys', () => {
  const doc = page();
  const saved = new Map([['habitat_recent_conversations_7', JSON.stringify([3, 1, 99])]]);
  const localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) };
  const app = load(doc, ['channels'], { localStorage });
  Object.assign(app, {
    user: { id: 7 }, currentChannel: 'design', _getHiddenChannels: () => [], unreadCounts: {}, _getNickname: () => 'Ada',
    channels: [{ id: 1, code: 'general', name: 'general' }, { id: 2, code: 'design', name: 'design' },
      { id: 3, code: 'dm', is_dm: 1, dm_target: { id: 2, username: 'ada' } }],
    switchChannel(code) { this.picked = code; },
  });
  app._openQuickSwitcher();
  const input = doc.getElementById('quick-switcher-input');
  const results = doc.getElementById('quick-switcher-results');
  const rows = () => results.querySelectorAll('.quick-switcher-item');
  // The current channel and unknown ids stay out of Recently visited, and a recent row is not repeated below.
  assert.deepEqual(results.querySelectorAll('.qs-group').map(el => el.textContent), [t('habitat.switcherRecent'), 'Channels']);
  assert.deepEqual(rows().map(row => row.dataset.code), ['dm', 'general', 'design']);
  assert.equal(rows()[0].querySelector('.qs-face').dataset.habitatAvatarId, '2');
  input.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(input.getAttribute('aria-activedescendant'), rows()[2].id);
  input.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(input.getAttribute('aria-activedescendant'), rows()[0].id);
  input.value = '#gen';
  input.dispatch('input');
  assert.deepEqual(rows().map(row => row.dataset.code), ['general']);
  assert.equal(rows()[0].querySelector('.qs-name').textContent, 'general');
  assert.equal(rows()[0].querySelector('strong').textContent, 'gen');
  const tip = doc.getElementById('quick-switcher-tip');
  assert.equal(tip.textContent, t('habitat.switcherTip'));
  assert.deepEqual(tip.querySelectorAll('kbd').map(key => key.textContent), ['#', '@']);
  app._rememberConversation({ id: 2 });
  assert.deepEqual(JSON.parse(saved.get('habitat_recent_conversations_7')), [2, 3, 1, 99]);
});

test('Invite people sends each DM friend a single-use link, says when the link expires and confirms Copy in place', async () => {
  const doc = page(), fields = new Map(), saved = new Map(), requests = [], sent = [];
  doc.getElementById = id => {
    if (!fields.has(id)) fields.set(id, Object.assign(doc.createElement('div'), { id }));
    return fields.get(id);
  };
  const HabitatForm = { busy() {}, socketRequest(socket, event, payload, receipt, options) {
    assert.equal(event, 'create-invite-code');
    assert.ok(options.accept({ type: 'success', message: 'Invite link created: ' + payload.code }));
    requests.push(payload);
    return Promise.resolve({ status: payload.label ? 'received' : 'pending' });
  } };
  let copied;
  const app = load(doc, ['ui', 'admin-controls'], { HabitatForm, crypto: require('node:crypto').webcrypto,
    navigator: { clipboard: { writeText: value => { copied = value; return Promise.resolve(); } } },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    HabitatSurface: { wait() {}, line: () => doc.createElement('button') } });
  const socket = new EventEmitter();
  const emit = socket.emit.bind(socket);
  socket.emit = (event, data) => { if (event === 'send-message') sent.push(data); return emit(event, data); };
  Object.assign(app, { user: { id: 7, isAdmin: true }, socket, _setupTransferAdminRow() {}, currentChannel: 'general',
    channels: [{ id: 1, code: 'general', name: 'general' }, { id: 5, code: 'dm-ada', is_dm: 1, dm_target: { id: 2, username: 'ada' } },
      { id: 6, code: 'group', is_dm: 1, is_group: 1 }, { id: 8, code: 'self', is_dm: 1, is_self_dm: 1, dm_target: { id: 7, username: 'me' } }],
    _shareOrigin: () => 'https://chat.example', _shareOriginAt: 1, _escapeHtml: String, _fmtDateTime: String,
    _getNickname: (id, name) => name === 'ada' ? 'Ada' : name, _dmSendGate: () => Promise.resolve({ partner: null }), _showToast() {} });
  app._bindAdminControls();
  app._openInviteLinksModal(true);
  socket.emit('invite-codes-list', []);
  const section = doc.getElementById('invite-friends');
  const list = doc.getElementById('invite-friends-list');
  assert.equal(section.hidden, false);
  assert.equal(list.children.length, 1, 'only one-to-one conversations with someone else');
  const invite = list.querySelector('button');
  assert.equal(invite.textContent, t('habitat.inviteSend'));
  invite.click();
  await new Promise(resolve => setImmediate(resolve));
  const friendLink = requests.find(payload => payload.label === '@ada');
  assert.deepEqual([friendLink.maxUses, friendLink.expiresInHours, [...friendLink.channels]], [1, 168, [1]]);
  assert.equal(JSON.stringify(sent), JSON.stringify([{ code: 'dm-ada', content: 'https://chat.example/?invite=' + friendLink.code }]));
  assert.equal(invite.textContent, t('habitat.inviteSent'));
  assert.equal(invite.disabled, true);

  const search = doc.getElementById('invite-friends-search');
  search.value = 'nobody';
  search.dispatch('input');
  assert.equal(list.querySelector('.surface-state').textContent, t('habitat.inviteNoFriends'));

  const quick = requests.find(payload => !payload.label);
  const expires = new Date(Date.now() + 7 * 86400000 - 60000).toISOString().slice(0, 19).replace('T', ' ');
  socket.emit('invite-codes-list', [{ code: quick.code, created_by: 7, id: 10, enabled: true, expires_at: expires, max_uses: 1, channels: [1] }]);
  const host = doc.getElementById('invite-codes-list');
  assert.equal(host.querySelector('h4').textContent, t('habitat.inviteOrLink'));
  // The line counts whole days (the test catalog leaves {{days}} unfilled) and keeps the exact moment as its tooltip.
  const expiry = host.querySelector('[data-tooltip]');
  assert.equal(expiry.textContent, t('habitat.inviteExpiresDays'));
  assert.equal(expiry.getAttribute('data-tooltip'), expires);
  assert.equal(host.querySelector('[data-act="edit"]').textContent, t('habitat.inviteEdit'));
  const copy = host.querySelector('[data-act="copy"]');
  assert.equal(copy.textContent, t('habitat.inviteCopy'));
  host.listeners.click[0]({ target: copy });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copied, 'https://chat.example/?invite=' + quick.code);
  assert.equal(copy.textContent, t('habitat.inviteCopied'));
});
