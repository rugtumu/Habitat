'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');
const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-messages.js'), 'utf8');
const head = source.slice(source.indexOf('_createMessageEl(msg, prevMsg) {'), source.indexOf('  const isImage = this._isImageUrl(msg.content);'));
const body = head.slice(head.indexOf('{') + 1);
const create = new Function('t', 'document', `return function(msg, prevMsg) {${body} return null; };`);
const doc = makeDocument();
const t = (key, vars = {}) => `${key}${vars.name ? `:${vars.name}` : ''}`;
const draw = (msg, user = { id: 2 }) => create(t, doc).call({
  user, _getNickname: (id, name) => `nick-${name}`, _formatTime: iso => `at ${iso}`,
  _fmtTime: iso => 'clock ' + iso, _groupNoticeText: text => text,
}, msg);
test('a missed call is drawn as a system line with who called and when (#5901)', () => {
  const row = draw({ id: 9, type: 'missed_call', user_id: 1, username: 'Ann', created_at: '2026-11-17T10:00:00Z' });
  assert.equal(row.className, 'system-message missed-call-notice');
  assert.equal(row.dataset.type, 'missed_call');
  assert.equal(row.dataset.msgId, 9);
  assert.equal(row.textContent, 'calls.missed:nick-Ann clock 2026-11-17T10:00:00Z');
  assert.equal(row.children[0].tagName, 'time');
  assert.equal(row.children[0].dateTime, row.dataset.time);
  assert.equal(row.dataset.timeShort, undefined, 'the call already includes its clock');
});
test('welcome and group notices carry one short clock without changing their message text', () => {
  for (const type of ['welcome', 'notice']) {
    const row = draw({ type, content: '<Ann> joined', created_at: '2026-11-17T10:00:00Z' });
    assert.equal(row.textContent, '<Ann> joined');
    assert.equal(row.dataset.timeShort, 'clock 2026-11-17T10:00:00Z');
  }
});
test('the caller sees that nobody answered, and a name is only ever text', () => {
  assert.equal(draw({ id: 9, type: 'missed_call', user_id: 2, username: 'Me', created_at: 'x' }).textContent, 'calls.missed_own clock x');
  assert.equal(draw({ id: 9, type: 'missed_call', user_id: 1, username: '<b>x</b>', created_at: 'x' }).textContent, 'calls.missed:nick-<b>x</b> clock x');
});
test('an ordinary message is left to the normal drawing', () => {
  assert.equal(draw({ id: 9, type: 'user', user_id: 1, username: 'Ann' }), null);
});

test('history places the translated short badge between the read and unread messages and keeps the full spoken label', () => {
  const doc = makeDocument();
  const list = doc.createElement('ul');
  list.id = 'messages';
  list.style.removeProperty = () => {};
  doc.body.appendChild(list);
  doc.createDocumentFragment = () => doc.createElement('fragment');
  const append = list.appendChild.bind(list);
  list.appendChild = fragment => fragment.children.forEach(append);
  list.querySelector = selector => list.children.find(row => selector === `:scope > [data-msg-id="${row.dataset.msgId}"]`);
  const make = doc.createElement;
  let scrolled;
  doc.createElement = tag => {
    const node = make(tag);
    node.scrollIntoView = () => { scrolled = node; };
    return node;
  };
  const api = vm.runInNewContext(source.replace('export default', '(').replace(/};\s*$/, '})'), {
    document: doc, requestAnimationFrame() {}, setTimeout() {},
    t: key => ({ 'settings.admin.badge_new': 'New', 'messages.new_messages': 'New messages' })[key],
  });
  api._renderMessages.call({
    ...api, user: { id: 2 }, _isForumFeed: () => false, _fmtTime: () => '',
    _fetchLinkPreviews() {}, _setupVideos() {}, _decryptE2EImages() {}, _decryptE2EFiles() {},
    _isDmContainer: () => false, _markRead() {},
  }, [8, 9].map(id => ({ id, type: 'welcome', content: 'Hello', created_at: '2026-11-17T10:00:00Z' })), 8);
  const [read, badge, unread] = list.children;
  assert.equal(read.dataset.msgId, 8);
  assert.equal(unread.dataset.msgId, 9);
  assert.equal(scrolled, badge);
  assert.equal(badge.getAttribute('role'), 'separator');
  assert.equal(badge.getAttribute('aria-label'), 'New messages');
  assert.equal(badge.textContent, 'New');
});
