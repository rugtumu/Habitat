'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public/js/modules', name), 'utf8');
const source = read('app-utilities.js').replace(/^export default/m, 'module.exports =');
function visit(savedPrefs) {
  const clicks = [], calls = [];
  const control = selector => ({ click() { clicks.push(selector); } });
  const context = vm.createContext({
    module: { exports: {} },
    t: key => key === 'modals.recovery_notice.warning' ? '<strong>Heads up:</strong> Keep your codes safe.' : key,
    document: { getElementById: control, querySelector: control },
    setTimeout: callback => callback()
  });
  vm.runInContext(source, context);
  let answer;
  const app = Object.assign(context.module.exports, {
    _userPrefs: { ...savedPrefs },
    socket: {
      emit(event, { key, value }) {
        assert.equal(event, 'set-preference');
        savedPrefs[key] = value;
      }
    },
    _showConfirmModal(title, body, actions) {
      calls.push({ title, body, actions });
      return new Promise(resolve => { answer = resolve; });
    }
  });
  return { app, clicks, calls, answer: choice => answer(choice) };
}

test('showing recovery records the account preference before dismissal, including across reloads', async () => {
  const saved = {};
  const first = visit(saved);
  const pending = first.app._showRecoveryNotice();
  assert.deepEqual(saved, { recovery_notice_seen: 'true' });
  assert.equal(first.calls[0].title, 'modals.recovery_notice.title');
  assert.match(first.calls[0].body, /habitat\.recovery_notice_body\n\nHeads up:/);
  assert.equal(first.calls[0].actions.cancelLabel, 'modals.common.dismiss');

  await first.app._showRecoveryNotice();
  assert.equal(first.calls.length, 1);
  const reload = visit(saved);
  await reload.app._showRecoveryNotice();
  assert.equal(reload.calls.length, 0);

  first.answer(false);
  await pending;
  assert.deepEqual(first.clicks, []);
});

test('another account can open Profile & account directly from its recovery notice', async () => {
  const second = visit({});
  const pending = second.app._showRecoveryNotice();
  assert.equal(second.calls[0].actions.confirmLabel, 'modals.recovery_notice.go_btn');
  second.answer(true);
  await pending;
  assert.deepEqual(second.clicks, ['open-settings-btn', '.settings-nav-item[data-target="section-recovery"]']);
  assert.match(read('app-settings-pages.js'), /\['profile', [^\n]*'section-recovery'/);
});
