'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const theme = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');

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
