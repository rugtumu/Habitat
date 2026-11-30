'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { makeDocument, parseHtml } = require('./fakeDom');
const en = require('../public/locales/en.json');
const tr = require('../public/locales/tr.json');

async function composer(locale = en) {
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
    el.click = () => el.dispatch('click');
    el.scrollIntoView = options => { el.scrolled = options.block; };
    return el;
  };
  global.document = doc;
  global.t = (key, params = {}) => key.split('.').reduce((value, part) => value[part], locale)
    .replace(/\{\{(\w+)\}\}/g, (_, name) => params[name]);
  const [ac, keys, users] = await Promise.all(['app-autocomplete', 'app-composer', 'app-utilities']
    .map(name => import('../public/js/modules/' + name + '.js')));
  const app = {
    ...ac.default, ...keys.default, ...users.default, currentChannel: 'general',
    _escapeHtml: value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'),
    _channelPresence: () => null, _statusDotClass: () => 'offline',
  };
  const field = value => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const input = doc.createElement('textarea');
    host.appendChild(input);
    input.id = 'message-input';
    input.value = value;
    input.selectionStart = value.length;
    return input;
  };
  return { app, doc, field, key: key => app._handleAutocompleteKeydown({ key, preventDefault() {} }) };
}

test('members show a roster photo or an account face, with presence and one initial selection among mixed matches', async () => {
  const { app, doc, field, key } = await composer();
  app.channelMembers = [{ id: 1, username: 'Kay', loginName: 'kaya' }, { id: 2, username: 'Pete' }];
  app._lastOnlineUsers = [{ id: 1, avatar: '/uploads/members/kay.png' }];
  app.user = { isAdmin: true };
  app._mentionableRoles = [{ name: 'Keepers' }];
  const input = field('@');
  app._checkMentionTrigger(input);
  const menu = doc.getElementById('mention-dropdown');
  // As in Discord, members come first and roles and broadcasts follow under Roles.
  assert.deepEqual(menu.querySelectorAll('.emoji-ac-section').map(label => label.textContent), ['Members', 'Roles']);
  assert.deepEqual(menu.querySelectorAll('.mention-item').map(row => row.dataset.username), ['kaya', 'Pete', 'Keepers', 'everyone', 'here']);
  assert.deepEqual(menu.querySelectorAll('.mention-item.active').map(row => row.dataset.username), ['kaya']);
  assert.equal(menu.querySelector('[data-username="Pete"]').querySelector('.mention-item-handle').textContent, '@Pete');
  const kay = menu.querySelector('[data-username="kaya"]');
  assert.equal(kay.querySelector('img').getAttribute('src'), '/uploads/members/kay.png');
  assert.equal(kay.querySelector('[data-mention-presence]').getAttribute('aria-label'), 'Offline');
  assert.equal(kay.querySelector('.mention-item-handle').textContent, '@kaya');
  const pete = menu.querySelector('[data-habitat-avatar-id="2"]');
  assert.ok(pete && !pete.querySelector('img'));
  input.value = '@ke';
  input.selectionStart = 3;
  app._checkMentionTrigger(input);
  assert.deepEqual(menu.querySelectorAll('.mention-item.active').map(row => row.dataset.username), ['Keepers']);
  input.value = '@k';
  input.selectionStart = 2;
  app._checkMentionTrigger(input);
  assert.deepEqual(menu.querySelectorAll('.mention-item.active').map(row => row.dataset.username), ['kaya']);
  // Up from the first row loops to the last, and Down comes back round.
  assert.ok(key('ArrowUp') && key('ArrowDown'));
  assert.equal(menu.querySelector('.mention-item.active').scrolled, 'nearest');
  assert.ok(key('Tab'));
  assert.equal(input.value, '@kaya ');
});

test('channel matches show category context and still insert spaced names on Enter after an edit host disappears', async () => {
  const { app, doc, field, key } = await composer();
  app.channels = [{ name: 'News', code: 'news', notification_type: 'announcement' }, { name: 'New Media', code: 'media', category: 'Design <Team>' },
    { name: 'New Room', code: 'room', text_enabled: 0, media_enabled: 0, is_private: 1 }];
  const edit = field('#new');
  app._checkChannelTrigger(edit);
  edit.parentElement.remove();
  const main = field('#new');
  app._checkChannelTrigger(main);
  const menu = doc.getElementById('channel-dropdown');
  assert.equal(menu.parentElement, main.parentElement);
  assert.equal(menu.children[0].textContent, 'Channels');
  const active = menu.querySelector('.mention-item.active');
  assert.equal(active.querySelector('.ac-channel-icon').textContent, '#');
  assert.equal(active.querySelector('.mention-item-handle').textContent, 'Design <Team>');
  // Rooms, announcements and private channels keep the sidebar's icon for their kind.
  const icon = code => menu.querySelector(`[data-channel-insert="${code}"]`).querySelector('.ac-channel-icon');
  assert.ok(icon('News').hasAttribute('data-announce'));
  assert.ok(icon('New_Room').hasAttribute('data-room') && icon('New_Room').hasAttribute('data-private'));
  assert.ok(key('ArrowUp'));
  assert.equal(menu.querySelector('.mention-item.active').scrolled, 'nearest');
  assert.ok(key('ArrowDown') && key('Enter'));
  assert.equal(main.value, '#New_Media ');
});

test('emoji rows label the query in the current language, keep their category and leave a sticker-only list under Stickers', async () => {
  const { app, doc, field, key } = await composer(tr);
  const input = field(':st');
  Object.assign(app, {
    customEmojis: [{ name: 'starfish', url: '/uploads/starfish.png' }], emojiNames: { '⭐': 'star' },
    emojiCategories: { Symbols: ['⭐'] }, _emojiSearch: () => ['⭐'],
    stickers: [{ name: 'Star', url: '/uploads/star.webp' }],
  });
  app._checkEmojiTrigger(input);
  const menu = doc.getElementById('emoji-dropdown');
  assert.equal(menu.children[0].textContent, tr.habitat.emojiMatching.replace('{{query}}', 'st'));
  // The typed query keeps its own case inside the uppercase heading.
  assert.equal(menu.children[0].querySelector('.ac-query').textContent, ':st');
  assert.deepEqual(menu.querySelectorAll('.mention-item-handle').map(label => label.textContent), [
    tr.emoji.categories.custom, tr.emoji.categories.symbols,
  ]);
  assert.ok(key('ArrowDown') && key('Enter'));
  assert.equal(input.value, '⭐ ');
  input.value = ':st';
  input.selectionStart = 3;
  app.customEmojis = [];
  app._emojiSearch = () => [];
  app._checkEmojiTrigger(input);
  assert.deepEqual(menu.querySelectorAll('.emoji-ac-section').map(label => label.textContent), [tr.emoji.section_sticker]);
  assert.ok(menu.querySelector('.emoji-ac-sticker.active'));
});

test('commands retain their arguments and descriptions and omit the heading when no command is offered', async () => {
  const { app, doc, field, key } = await composer();
  const input = field('/');
  app.slashCommands = [{ cmd: 'ping', desc: 'Check the connection' }, { cmd: 'roll', args: '<dice>', desc: 'Roll dice' }];
  app._checkSlashTrigger(input);
  const menu = doc.getElementById('slash-dropdown');
  assert.equal(menu.children[0].textContent, 'Commands');
  assert.ok(key('ArrowDown'));
  const row = menu.querySelector('.slash-item.active');
  assert.equal(row.querySelector('.slash-args').textContent, '<dice>');
  assert.equal(row.querySelector('.slash-desc').textContent, 'Roll dice');
  assert.ok(key('Tab'));
  assert.equal(input.value, '/roll ');
  app.slashCommands = [{ cmd: 'bot', desc: 'Test', channelCodes: ['elsewhere'] }];
  input.value = '/';
  app._checkSlashTrigger(input);
  assert.equal(menu.style.display, 'none');
});

test('Grafit constrains suggestions to their composer and uses the same surface for hover and keyboard selection', () => {
  const css = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');
  const menus = ':is(#mention-dropdown, #channel-dropdown, #emoji-dropdown, #slash-dropdown)';
  function rule(suffix) {
    const start = css.indexOf(menus + suffix + ' {');
    assert.notEqual(start, -1);
    return css.slice(start, css.indexOf('}', start));
  }
  assert.match(rule(''), /left: 0; right: 0;[\s\S]*max-height: min\(20rem, 40dvh\); overflow: auto/);
  assert.match(rule(' :is(.mention-item, .emoji-ac-item, .slash-item):is(:hover, .active)'), /background: var\(--bg-hover\)/);
  assert.match(rule(' .emoji-ac-section'), /text-transform: uppercase/);
  assert.match(css, /#channel-dropdown \.ac-channel-icon \{ --ac-icon: var\(--hb-icon-hash\)/);
  assert.match(css, /#slash-dropdown \.slash-item::before \{ content: ''; --ac-icon: var\(--hb-icon-bolt\)/);
});
