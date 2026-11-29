'use strict';

// Habitat: the round 33 review. A merged call summary is redrawn in place and
// never counted again, old shared search history leaves the browser, search
// marks follow the words the server searches for, and the pin notice copes
// with a page that has no pin panel.
//   node --test test/habitatReview33.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
// Values made in a vm context have their own Array prototype.
const plain = value => JSON.parse(JSON.stringify(value));
const t = (key, vars = {}) => key + (Object.keys(vars).length ? ':' + Object.values(vars).join('|') : '');
const methods = (file, context) => vm.runInNewContext(read(file).replace(/^import .*$/gm, '').replace('export default', 'module.exports ='), {
  module: { exports: {} }, t, console, window: {}, setTimeout, clearTimeout, ...context,
});

test('a merged call summary is redrawn in place without touching any unread count', () => {
  const document = makeDocument();
  document.querySelectorAll ||= selector => document.body.querySelectorAll(selector);
  const list = document.createElement('div');
  document.body.append(list);
  const line = document.createElement('div');
  line.className = 'system-message call-notice';
  line.dataset.type = 'call_summary';
  line.setAttribute('data-msg-id', '41');
  line.textContent = 'old';
  const other = document.createElement('div');
  other.className = 'system-message call-notice';
  other.setAttribute('data-msg-id', '40');
  other.textContent = 'untouched';
  list.append(other, line);
  const calls = methods('public/js/modules/app-calls.js', { document, localStorage: { getItem: () => null } });
  const handlers = new Map();
  const counted = [];
  const app = {
    ...calls, user: { id: 2 }, currentChannel: 'elsewhere', unreadCounts: { dmcode: 1 },
    socket: { on: (name, fn) => handlers.set(name, fn) },
    _getNickname: (id, name) => `nick-${name}`, _showToast() {},
    _updateBadge: code => counted.push(['badge', code]), _updateDmSectionBadge: () => counted.push(['section']),
    _updateTabTitle: () => counted.push(['title']), _updateDesktopBadge: () => counted.push(['desktop']),
  };
  app._setupCallListeners();
  const update = handlers.get('call-summary-updated');
  assert.equal(typeof update, 'function');
  update({ channelCode: 'dmcode', message: { id: 41, user_id: 1, username: 'Ela', type: 'call_summary', content: '{"durationSec":180}' } });
  assert.equal(line.textContent, 'habitat.callSummary:nick-Ela|habitat.callMinutes:3');
  assert.equal(other.textContent, 'untouched');
  assert.deepEqual(app.unreadCounts, { dmcode: 1 }, 'the line was counted once, when it first arrived');
  assert.deepEqual(counted, [], 'the DM badge, section badge, tab title and desktop badge stay as they are');
  // Anything that is not a duration leaves the drawn line alone.
  update({ channelCode: 'dmcode', message: { id: 41, user_id: 1, username: 'Ela', type: 'call_summary', content: 'nope' } });
  update({ channelCode: 'dmcode', message: { id: 41, user_id: 1, username: 'Ela', type: 'user', content: '{"durationSec":5}' } });
  update(null);
  assert.equal(line.textContent, 'habitat.callSummary:nick-Ela|habitat.callMinutes:3');
});

test('the old shared search history moves into the first account once and then leaves the browser', () => {
  const store = new Map([['haven_recent_searches', JSON.stringify(['shared one', 'shared two', 42])]]);
  const localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  const search = methods('public/js/modules/app-search.js', { document: makeDocument(), localStorage });
  const ada = { ...search, user: { id: 7 } };
  assert.deepEqual(plain(ada._searchLoadRecent()), ['shared one', 'shared two']);
  assert.equal(store.has('haven_recent_searches'), false);
  assert.deepEqual(JSON.parse(store.get('habitat_search_history_7')), ['shared one', 'shared two']);
  // A second member on the same browser does not inherit it.
  assert.deepEqual(plain({ ...search, user: { id: 8 } }._searchLoadRecent()), []);
  // An account that already has history keeps its own and the old list is still removed.
  store.set('haven_recent_searches', JSON.stringify(['stale']));
  store.set('habitat_search_history_9', JSON.stringify(['mine']));
  assert.deepEqual(plain({ ...search, user: { id: 9 } }._searchLoadRecent()), ['mine']);
  assert.equal(store.has('haven_recent_searches'), false);
  // A corrupt old list is simply removed.
  store.set('haven_recent_searches', '{not json');
  assert.deepEqual(plain({ ...search, user: { id: 10 } }._searchLoadRecent()), []);
  assert.equal(store.has('haven_recent_searches'), false);
});

const matcherSource = read('public/js/modules/app-search.js');
const matcher = vm.runInNewContext(matcherSource.slice(matcherSource.indexOf('function searchMatchPattern'), matcherSource.indexOf('export default')) + 'searchMatchPattern', { RegExp });
const marks = (text, query, minChars) => plain(text.match(matcher(query, false, minChars)) || []);

test('search marks keep a quoted phrase together and leave out operators, exclusions and single letters', () => {
  assert.deepEqual(marks('an exact phrase, not phrase exact', '"exact phrase"'), ['exact phrase']);
  assert.deepEqual(marks('cats or dogs, or both', 'cats OR dogs'), ['cats', 'dogs']);
  assert.deepEqual(marks('red wine and white wine', 'wine -red'), ['wine', 'wine']);
  assert.deepEqual(marks('a banana', 'a banana'), ['banana']);
  assert.equal(matcher('a -b OR', false), null);
  assert.deepEqual(marks('abc ab', 'ab abc', 3), ['abc'], 'a trigram index cannot match two letters');
  assert.deepEqual(marks('say "hi there" now', '"hi there" from:ada'), ['hi there']);
  assert.deepEqual(marks('lone quote', 'lone"'), ['lone']);
  // Encrypted DMs search the literal text, so their marks stay literal too.
  assert.deepEqual(plain('say "a OR -b"'.match(matcher('"a OR -b"', true))), ['"a OR -b"']);
});

test('a long result previews the words around the first real match', () => {
  const source = matcherSource;
  const at = source.indexOf('if (content && !content.childElementCount && content.textContent.length > 220) {');
  assert.ok(at > 0);
  const body = source.slice(at, source.indexOf('if (highlight) this._searchHighlightTextNodes', at));
  const snippet = new Function('content', 'highlight', body + 'return content.textContent;');
  const filler = 'x'.repeat(300);
  // "a" and "OR" used to mark the opening letters and centre the preview there.
  const text = `a OR ${filler} the exact phrase ${filler}`;
  const shown = snippet({ childElementCount: 0, textContent: text }, matcher('a OR "exact phrase"', false));
  assert.ok(shown.startsWith('…'));
  assert.ok(shown.includes('the exact phrase'));
  assert.equal(shown.indexOf('exact phrase'), 61, 'sixty characters of lead-in, after the ellipsis');
});

test('a pin notice action does nothing harmful when the page has no pin panel', () => {
  const document = makeDocument();
  const list = document.createElement('ul');
  list.id = 'messages';
  document.body.append(list);
  const app = methods('public/js/modules/app-messages.js', { document });
  Object.assign(app, { currentChannel: 'general', _fmtTime: () => '09:14', _scrollToBottom() {} });
  app._appendSystemMessage('Pinned', 'pin');
  const action = list.children[0].querySelector('button');
  assert.doesNotThrow(() => action.dispatch('click'));
});

test('German and Portuguese carry their own group encryption hint', () => {
  for (const locale of ['de', 'pt']) {
    const hint = JSON.parse(read(`public/locales/${locale}.json`)).groups?.e2e_hint;
    assert.equal(typeof hint, 'string', locale);
    assert.match(hint, /Haven/, `${locale}: locale files keep the upstream name`);
  }
});
