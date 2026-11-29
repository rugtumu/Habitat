'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const theme = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');
const messages = fs.readFileSync(path.join(__dirname, '../public/js/modules/app-messages.js'), 'utf8');

test('channel and DM author headers hide the membership chip and retain identity badges on their text baseline', () => {
  const base = fs.readFileSync(path.join(__dirname, '../public/css/style-messages.css'), 'utf8');
  assert.match(messages, /class="user-role-badge msg-role-badge"/);
  for (const identity of ['bot-badge', 'discord-badge', 'persona-msg-badge', 'guest-msg-badge']) {
    assert.ok(messages.includes('class="' + identity + '"'), identity);
  }
  assert.match(base, /\.message-header \{ display: flex; align-items: baseline;/);
  assert.match(theme, /:is\(#messages, #dm-pip-messages\) \.message-header > \.msg-role-badge \{ display: none; \}/);
  assert.match(theme, /\.message-header > :is\(\.role-icon, \.bot-badge, \.discord-badge\) \{ margin-inline: 0;/);
  assert.match(theme, /\.message-header > \.role-icon \{ align-self: center;/);
});

test('promoting a follow-up restores its BOT or Discord identity from the original message', async () => {
  const { stampGroupSource } = await import('../public/js/modules/message-grouping.js');
  const app = vm.runInNewContext(messages.replace('export default {', '({').replace(/};\s*$/, '})'), {
    t: key => key, localStorage: { getItem: () => null },
  });
  Object.assign(app, {
    _memberById: () => null, _getUserColor: () => 'teal', _nicknames: {}, serverSettings: {},
    _escapeHtml: s => s, _getNickname: (_id, name) => name, _birthdayMarkHtml: () => '',
    _avatarWithBorder: html => html, _timeAttr: () => '', _formatTime: () => '12:00',
  });
  for (const [source, badge, type] of [
    [{ is_webhook: true }, 'BOT', 'webhook-message'],
    [{ is_webhook: true, imported_from: 'discord' }, 'DISCORD', 'imported-message'],
    [{}, '', ''],
  ]) {
    const row = makeDocument().createElement('li');
    Object.assign(row.dataset, { userId: '1', msgId: '4', username: 'Jordan' });
    row.matches = () => false;
    stampGroupSource(row, source);
    app._promoteCompactToFull(row);
    assert.deepEqual([...row.innerHTML.matchAll(/class="(?:bot|discord)-badge">(\w+)</g)].map(m => m[1]), badge ? [badge] : []);
    if (type) assert.ok(row.classList.contains(type));
  }
});

test('plain and framed avatars meet the capital line of the author, including below reply excerpts', () => {
  assert.match(theme, /\.message-author \{ font-size: var\(--hb-text-md\);[^}]*line-height: 1\.375;/);
  assert.match(theme, /#messages \.message-row \{\s*--hb-author-inset: calc\(\(1\.375 - \.7\) \* var\(--hb-text-md\) \/ 2\);/);
  assert.match(theme, /#messages \.message-row > :is\(\.message-avatar, \.pfp-host\) \{ margin-block-start: var\(--hb-author-inset\);/);
  assert.match(theme, /#messages \.message-row:has\(> \.message-body > \.reply-banner\) > :is\(\.message-avatar, \.pfp-host\) \{\s*margin-block-start: calc\(1\.375rem \+ \.125rem \+ var\(--hb-author-inset, \.125rem\)\);/);
});

test('a follow-up clock uses the first message line baseline at the chosen text size in both feeds', () => {
  const pip = fs.readFileSync(path.join(__dirname, '../public/css/style-sidebar.css'), 'utf8');
  assert.match(theme, /#messages > \.message-compact \{[^}]*padding-block: var\(--msg-pad-y\)/);
  assert.match(theme, /#messages > \.message-compact \.compact-time \{[^}]*top: var\(--msg-pad-y\)/);
  assert.match(pip, /\.dm-pip-messages \.message-compact \{\s*padding: 0\.125rem/);
  assert.match(theme, /#dm-pip-messages > \.message-compact \.compact-time \{ top: \.125rem/);
  assert.match(theme, /:is\(#messages, #dm-pip-messages\) > \.message-compact \.compact-time \{ font: 500 var\(--hb-text-xs\)\/1\.375 var\(--font-main\)/);
  assert.match(theme, /\.compact-time::before \{\s*content: ''; --hb-clock-strut: calc\(var\(--hb-msg-text\) \* var\(--msg-text-scale, 1\)\); font-size: var\(--hb-clock-strut\)/);
});

test('a compact first DM locates its clock below a variable-height introduction and date', () => {
  assert.match(theme, /\.message-compact:has\(> \.habitat-day-divider, > \[data-habitat-intro="dm"\]\) \{\s*display: block/);
  assert.match(theme, /\.message-compact:has\(> \[data-habitat-intro="dm"\]\) > \.compact-time \{ top: auto/);
  assert.match(messages, /<span class="compact-time">[^<]+<\/span>\s*<div class="message-body">/);
});

test('a reply is a keyboard-activatable jump with the original speaker and a safe excerpt', async t => {
  const content = (await import('../public/js/modules/app-message-content.js')).default;
  const storage = Object.getOwnPropertyDescriptor(global, 'localStorage');
  Object.defineProperty(global, 'localStorage', { configurable: true, value: { getItem: () => null } });
  t.after(() => storage ? Object.defineProperty(global, 'localStorage', storage) : delete global.localStorage);
  global.t = (key, params) => params ? `${params.count} pictures` : key;
  t.after(() => { delete global.t; });
  const app = {
    ...content,
    _isImageUrl: line => line.endsWith('.png'),
    _getUserColor: () => 'teal',
    _getNickname: (_id, name) => name,
    _escapeHtml: text => text.replaceAll('<', '&lt;'),
  };
  const reply = text => app._renderReplyBanner({ id: 92, user_id: 14, username: 'Jordan', content: text });
  const media = reply('/uploads/a.png\n/uploads/b.png\n[file:notes.pdf](/uploads/c.pdf|4 KB)');
  assert.match(media, /<button type="button" class="reply-banner" data-reply-msg-id="92">/);
  assert.match(media, /class="reply-author" style="color:teal">Jordan</);
  assert.match(media, /class="reply-preview">2 pictures notes\.pdf<\/span>\s*<\/button>/);
  const encrypted = reply('e2e-file:{"name":"map.pdf","url":"/uploads/private"}');
  assert.match(encrypted, /class="reply-preview">map\.pdf</);
  const text = reply('A member wrote 📎 <here> ||a secret||.');
  assert.match(text, /📎 &lt;here> ▒▒▒\./);
  assert.doesNotMatch(text, /a secret/);
});

test('thread replies put the clipped excerpt above the author with a connector sized to the thread avatar', () => {
  assert.match(theme, /#thread-messages > \.thread-message > \.thread-msg-row > \.thread-msg-body:has\(> \.reply-banner\) \{ display: flex; flex-direction: column/);
  assert.match(theme, /#thread-messages \.reply-banner \{ order: -1; --msg-avatar: var\(--thread-face\); --msg-gap: var\(--thread-gap\)/);
  assert.match(theme, /#thread-messages \.reply-banner::before,\s*#messages \.reply-banner::before \{[^}]*border-start-start-radius:/);
  assert.match(theme, /#thread-messages > \.thread-message > \.thread-msg-row:has\([^}]+\.pfp-host\),[^}]*margin-block-start:/);
  assert.match(theme, /#dm-pip-messages \.reply-banner \{ flex-wrap: nowrap/);
  assert.match(theme, /:is\(#thread-messages, #dm-pip-messages\) \.reply-preview,[^}]*text-overflow: ellipsis; white-space: nowrap/);
});

test('welcome, pin and moderation notices paint drawn icons in the avatar column', () => {
  assert.match(theme, /#messages > :is\(\.system-message:not\(\.e2e-notice\), \.welcome-message\) \{[^}]*color: var\(--text-muted\)/);
  assert.match(theme, /\.welcome-message\)::before \{[^}]*width: var\(--msg-avatar\)[^}]*mask: var\(--hb-notice-icon, var\(--hb-icon-info\)\) center \/ 1rem/);
  assert.match(theme, /\.welcome-message::before \{ --hb-notice-icon: var\(--hb-icon-chevron-right\)/);
  assert.match(theme, /\.system-message > \.system-mark \{[^}]*width: var\(--msg-avatar\)[^}]*font-size: 0;[^}]*mask: var\(--hb-mark-image, var\(--hb-icon-shield\)\) center \/ 1rem/);
  assert.match(theme, /\[data-habitat-mark="pin"\] \{ --hb-mark-image: var\(--hb-icon-pin\)/);
});
