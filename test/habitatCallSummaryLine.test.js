'use strict';

// Habitat: an answered DM call is a stored message (type 'call_summary',
// written by src/dmCalls.js), drawn like the missed call line, and group
// encryption leaves it alone because the server, not a member, writes it.
//   node --test test/habitatCallSummaryLine.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const source = read('public/js/modules/app-messages.js');
const head = source.slice(source.indexOf('_createMessageEl(msg, prevMsg) {'), source.indexOf('  const isImage = this._isImageUrl(msg.content);'));
const body = head.slice(head.indexOf('{') + 1);
const create = new Function('t', 'document', `return function(msg, prevMsg) {${body} return null; };`);
const t = (key, vars = {}) => key + (Object.keys(vars).length ? ':' + Object.values(vars).join('|') : '');
const methods = file => vm.runInNewContext(read(file).replace('export default', 'module.exports ='), {
  module: { exports: {} }, t, console, document: {}, window: {}, localStorage: { getItem: () => null }, setTimeout, clearTimeout,
});
const calls = methods('public/js/modules/app-calls.js');
const draw = (msg, user = { id: 2 }) => create(t, { createElement: () => ({ dataset: {}, className: '', textContent: '' }) }).call({
  ...calls, user, _getNickname: (id, name) => `nick-${name}`, _formatTime: iso => `at ${iso}`, _fmtTime: iso => `clock ${iso}`,
}, msg);

test('a stored call summary is drawn as one system line with the caller and the talk time', () => {
  const row = draw({ id: 12, type: 'call_summary', user_id: 1, username: 'Ela', content: '{"durationSec":720}', created_at: '2026-11-29T10:00:00Z' });
  assert.equal(row.className, 'system-message call-notice');
  assert.equal(row.dataset.type, 'call_summary');
  assert.equal(row.dataset.msgId, 12);
  assert.equal(row.dataset.time, '2026-11-29T10:00:00Z');
  assert.equal(row.dataset.timeShort, 'clock 2026-11-29T10:00:00Z');
  assert.equal(row.textContent, 'habitat.callSummary:nick-Ela|habitat.callMinutes:12');
});

test('the caller reads their own line, and the stored name is only ever text', () => {
  assert.equal(draw({ id: 3, type: 'call_summary', user_id: 2, username: 'Me', content: '{"durationSec":30}' }).textContent, 'habitat.callSummaryOwn:habitat.callFewSeconds');
  assert.equal(draw({ id: 4, type: 'call_summary', user_id: 1, username: '<b>x</b>', content: '{"durationSec":3600}' }).textContent, 'habitat.callSummary:nick-<b>x</b>|habitat.callHour');
});

test('a summary whose content is not a duration draws an empty line instead of the raw text', () => {
  for (const content of ['not json', '{"durationSec":"12"}', '{"durationSec":-5}', 'null']) {
    assert.equal(draw({ id: 5, type: 'call_summary', user_id: 1, username: 'Ela', content }).textContent, '');
  }
});

test('group encryption does not replace a missed call or a call summary with "cannot verify"', async () => {
  const groups = methods('public/js/modules/app-groups.js');
  const app = { ...groups, _isGroupEnvelope: () => false, _rememberDmAttachments() {} };
  const messages = [
    { id: 1, type: 'call_summary', user_id: 1, content: '{"durationSec":60}' },
    { id: 2, type: 'missed_call', user_id: 1, content: 'Missed call from Ela' },
    { id: 3, type: 'user', user_id: 1, content: 'plain text from a member' },
  ];
  await app._decryptGroupMessages(messages, { code: 'gggggggg' });
  assert.deepEqual(messages.map(m => m.content), ['{"durationSec":60}', 'Missed call from Ela', 'groups.cannot_verify']);

  const platform = methods('public/js/modules/app-platform.js');
  const locked = [{ type: 'call_summary', user_id: 1, content: '{"durationSec":60}' }, { type: 'user', user_id: 1, content: 'x' }];
  await platform._decryptMessages.call({ channels: [{ code: 'gggggggg', is_dm: 1, is_group: 1 }], e2e: { ready: false } }, locked, 'gggggggg');
  assert.deepEqual(locked.map(m => m.content), ['{"durationSec":60}', 'groups.no_key']);
});
