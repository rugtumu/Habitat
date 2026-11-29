'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-context.js'), 'utf8');

function browser() {
  const fetched = [], logged = [];
  const toggle = { addEventListener(event, handle) { this[event] = handle; } };
  const status = { dataset: { i18n: 'settings.push_section.checking' } };
  const notification = { permission: 'default' };
  const serviceWorker = {
    addEventListener() {},
    register: async () => ({ pushManager: { getSubscription: async () => null } })
  };
  const context = vm.createContext({
    module: { exports: {} },
    console: { error: (_, error) => logged.push(error), warn() {} },
    t: key => key,
    document: { getElementById: id => ({ 'push-notif-enabled': toggle, 'push-notif-status': status })[id] },
    window: { isSecureContext: true, PushManager: function () {}, Notification: notification, matchMedia: () => ({ matches: false }) },
    Notification: notification,
    navigator: { userAgent: 'Chrome', platform: 'Linux', serviceWorker }
  });
  vm.runInContext(SOURCE.replace(/^export default/m, 'module.exports ='), context, { filename: 'app-context.js' });
  const app = Object.assign(context.module.exports, {
    socket: { on() {} },
    _showPushError() { assert.fail('unavailable push must stay in Settings'); }
  });
  return { app, context, serviceWorker, status, toggle, fetched, logged };
}

async function pushReason(error, tlsIssue) {
  const { app, context, serviceWorker, status, toggle, fetched, logged } = browser();
  serviceWorker.register = async () => { throw error; };
  context.fetch = async url => { fetched.push(url); return { json: async () => ({ tls_issue: tlsIssue }) }; };
  await app._setupPushNotifications();
  assert.equal(toggle.disabled, true);
  assert.equal(status.dataset.i18n, status.textContent);
  assert.deepEqual(logged, [error]);
  return { reason: status.textContent, fetched };
}
const sslError = Object.assign(new Error('Failed to register a ServiceWorker: An SSL certificate error occurred when fetching the script.'), { name: 'SecurityError' });
test('an incomplete certificate chain is named instead of blaming a self-signed certificate', async () => {
  assert.equal((await pushReason(sslError, 'missing_chain')).reason, 'context.push_error.ssl_chain');
  assert.equal((await pushReason(sslError, 'untrusted')).reason, 'context.push_error.ssl_untrusted');
  assert.equal((await pushReason(sslError, 'expired')).reason, 'context.push_error.ssl_expired');
  assert.equal((await pushReason(sslError, 'self_signed')).reason, 'context.push_error.ssl_required');
  assert.equal((await pushReason(sslError, null)).reason, 'context.push_error.ssl_required');
});

test('a script registration error shows a localized Settings note and logs the original error', async () => {
  const r = await pushReason(new TypeError('An unknown error occurred when fetching the script'), 'missing_chain');
  assert.equal(r.reason, 'habitat.push_unavailable');
  assert.deepEqual(r.fetched, []);
});

test('unsupported browsers, insecure pages and previously denied permissions explain the disabled switch in Settings', async () => {
  for (const [configure, key] of [
    [ctx => { ctx.window.isSecureContext = false; }, 'secure'],
    [ctx => { delete ctx.navigator.serviceWorker; }, 'unsupported'],
    [ctx => { delete ctx.window.Notification; }, 'unsupported'],
    [ctx => { delete ctx.window.PushManager; ctx.navigator.userAgent = 'iPhone'; }, 'ios_install'],
    [ctx => { delete ctx.window.PushManager; ctx.navigator.userAgent = 'iPhone'; ctx.navigator.standalone = true; }, 'ios_version'],
    [ctx => { ctx.Notification.permission = 'denied'; }, 'permission_denied']
  ]) {
    const { app, context, status, toggle } = browser();
    configure(context);
    await app._setupPushNotifications();
    assert.equal(toggle.disabled, true);
    assert.equal(status.textContent, 'context.push_error.' + key);
    assert.equal(status.dataset.i18n, status.textContent);
  }
});

test('manual push opt-in requests permission on change and leaves subscription failures in Settings', async () => {
  const { app, context, status, toggle, logged } = browser();
  let prompts = 0;
  const error = new Error('service unavailable');
  context.Notification.requestPermission = async () => { prompts++; return 'granted'; };
  context.fetch = async () => { throw error; };
  await app._setupPushNotifications();
  assert.equal(prompts, 0);
  assert.equal(status.textContent, 'context.push_disabled');
  toggle.checked = true;
  await toggle.change();
  assert.equal(prompts, 1);
  assert.equal(toggle.checked, false);
  assert.equal(status.textContent, 'habitat.push_unavailable');
  assert.deepEqual(logged, [error]);
});

test('an explicit permission refusal keeps the permission help available', async () => {
  const { app, context, toggle, status } = browser();
  context.Notification.requestPermission = async () => 'denied';
  let help;
  app._showPushError = reason => { help = reason; };
  await app._setupPushNotifications();
  toggle.checked = true;
  await toggle.change();
  assert.equal(help, 'context.push_error.permission_denied');
  assert.equal(status.textContent, 'context.push_permission_denied');
  assert.equal(toggle.checked, false);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public/app.html'), 'utf8');
  const card = page.slice(page.indexOf('id="push-error-modal"'), page.indexOf('id="push-error-dismiss-btn"'));
  assert.match(card, /data-i18n="modals.push_error.title"/);
  assert.doesNotMatch(card, /🔕/);
});
