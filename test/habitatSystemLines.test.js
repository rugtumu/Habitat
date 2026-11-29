'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('pin and protection actions live in their notice and use the original conversation', () => {
  const document = makeDocument();
  const locale = JSON.parse(read('public/locales/tr.json'));
  const t = key => key.split('.').reduce((obj, part) => obj[part], locale);
  const app = vm.runInNewContext(read('public/js/modules/app-messages.js').replace('export default', 'result ='), { document, t });
  const node = (tag, id) => {
    const el = document.createElement(tag);
    el.id = id;
    document.body.append(el);
    return el;
  };
  const list = node('ul', 'messages');
  const panel = node('div', 'pinned-panel');
  const close = node('button', 'pinned-close');
  node('button', 'pinned-toggle-btn').click = () => { panel.style.display = panel.style.display === 'block' ? 'none' : 'block'; };
  app.currentChannel = 'general';
  app._fmtTime = () => '09:14';
  const jumps = [];
  app._jumpToMessage = id => jumps.push(id);
  app._appendSystemMessage('<Ela> pinned a message', 'pin');
  const pin = list.children[0];
  assert.equal(pin.dataset.msgId, undefined);
  assert.equal(pin.dataset.timeShort, '09:14');
  assert.equal(pin.children[0].dataset.habitatMark, 'pin');
  assert.equal(pin.children[0].getAttribute('aria-hidden'), 'true');
  const action = pin.querySelector('button');
  assert.equal(action.textContent, 'Sabitlenmiş mesajları gör');
  for (let i = 0; i < 2; i++) {
    action.dispatch('click');
    assert.equal(panel.style.display, 'block');
    assert.equal(document.activeElement, close);
  }
  app._appendSystemMessage('Protected', 'shield', 42);
  const jump = list.children[1].querySelector('button');
  jump.dispatch('click');
  app.currentChannel = 'elsewhere';
  jump.dispatch('click');
  assert.deepEqual(jumps, [42]);
  app._appendSystemMessage('Joined', 'members');
  assert.equal(list.children[2].children[0].dataset.habitatMark, 'members');
  assert.equal(list.children[2].querySelector('button'), null);
  assert.equal(list.children.length, 3);
});

test('key changes keep the localized warning, timestamp and literal member name', () => {
  const document = makeDocument();
  const list = document.createElement('ul');
  list.id = 'messages';
  document.body.append(list);
  const app = vm.runInNewContext(read('public/js/modules/app-platform.js').replace('export default', 'result ='), { document });
  app._appendE2ENotice('🔄 <Ela> changed keys (09:14)');
  assert.equal(list.children[0].textContent, '<Ela> changed keys (09:14)');
  assert.equal(list.children[0].children.length, 0);
});

test('both palettes share system line geometry, masks, time and localized pin actions', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import[^;]*habitat-grafit.theme.css/);
  assert.match(css, /#messages > \.system-message\.e2e-notice,[^{]+\{[^}]*padding-inline: var\(--hb-text-column\) var\(--hb-feed-inset\)/);
  assert.match(css, /#dm-pip-messages > :is\(\.system-message, \.welcome-message\) \{[^}]*--hb-text-column: \.375rem/);
  for (const icon of ['lock', 'members', 'call', 'hangup']) assert.match(css, new RegExp('--hb-notice-icon: var\\(--hb-icon-' + icon + '-sm\\)'));
  assert.match(css, /\.missed-call-notice > time \{[^}]*font-size: var\(--hb-text-xs\)/);
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales'))) {
    assert.equal(JSON.parse(read('public/locales/' + file)).habitat.viewPinnedMessages, file === 'tr.json' ? 'Sabitlenmiş mesajları gör' : 'View pinned messages');
  }
});
