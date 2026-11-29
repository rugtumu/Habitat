'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('public/app.html');

function appendMarkup(document, host, markup) {
  function append(parent, node) {
    if (node.text !== undefined) return parent.appendChild(document.createTextNode(node.text));
    const el = document.createElement(node.tag);
    for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, value);
    parent.appendChild(el);
    node.children.forEach(child => append(el, child));
  }
  parseHtml(markup).forEach(node => append(host, node));
}

function methods(name, environment) {
  const code = read('public/js/modules/app-' + name + '.js').replace(/^import .*;$/gm, '')
    .replace('export default {', '({').replace(/};\s*$/, '})');
  return vm.runInNewContext(code, environment);
}

test('switching role sections keeps the draft and keyboard focus, including on read-only roles', () => {
  const document = makeDocument();
  const [panel, footer] = ['role-detail-panel', 'footer'].map(id => {
    const el = document.body.appendChild(document.createElement('div'));
    el.id = id;
    return el;
  });
  Object.defineProperty(panel, 'innerHTML', { set(markup) { appendMarkup(document, panel, markup); } });
  appendMarkup(document, footer, '<button id="save-role-btn">Save</button>');
  footer.replaceChild = (next, prev) => { prev.remove(); footer.appendChild(next); };
  const app = methods('roles', { document, t: key => key, ALL_PERMS: ['kick_user'], ADMIN_ONLY_PERMS: [], PERM_LABELS: {} });
  Object.assign(app, {
    _allRoles: [{ id: 1, level: 5, name: 'Helpers' }], _selectedRoleId: 1, user: { effectiveLevel: 2 },
    _escapeHtml: String, _roleGradientFieldsHtml: () => '', _wireRoleGradientFields() {}, _updateRoleLevelPermsVis() {},
    _canControlRolePerm: () => false
  });
  app._renderRoleDetail();
  const get = id => document.getElementById(id);
  const display = get('role-display-tab');
  const perms = get('role-perms-tab');
  assert.equal(display.getAttribute('aria-selected'), 'true');
  get('role-edit-name').value = 'Unsubmitted';
  display.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(document.activeElement, perms);
  assert.equal(get('role-display-pane').hidden, true);
  assert.equal(get('role-perms-pane').hidden, false);
  assert.equal(perms.disabled, false);
  assert.equal(get('role-members-btn').disabled, false);
  assert.equal(panel.querySelector('.role-perm-checkbox').disabled, true);
  perms.dispatch('keydown', { key: 'Home' });
  assert.equal(document.activeElement, display);
  assert.equal(get('role-edit-name').value, 'Unsubmitted');
});

test('every grant has a description in the role editor and member override list in all catalogs', () => {
  const catalog = read('public/js/modules/perm-catalog.js').split('export const ALL_PERMS = [')[1].split('];')[0];
  const permissions = [...catalog.replace(/\/\/.*$/gm, '').matchAll(/'([a-z_]+)'/g)].map(match => match[1]).sort();
  for (const name of fs.readdirSync(path.join(root, 'public/locales')).filter(name => name.endsWith('.json'))) {
    const copy = JSON.parse(read('public/locales/' + name)).habitat;
    assert.deepEqual(Object.keys(copy.permissionHints).sort(), permissions, name);
    assert.ok(Object.values(copy.permissionHints).every(text => text.length > 10));
    assert.ok(copy.banHistory && copy.roleDisplay);
  }
  for (const name of ['roles', 'perm-matrix']) assert.match(read('public/js/modules/app-' + name + '.js'), /class="role-perm-hint".*habitat\.permissionHints/);
});

test('moderation starts on Cancel, validates custom minutes and restores the opener on every exit', () => {
  const document = makeDocument();
  appendMarkup(document, document.body,
    html.slice(html.indexOf('<div class="modal-overlay" id="admin-action-modal"'), html.indexOf('<!-- Settings Popout')));
  const get = id => document.getElementById(id);
  const opener = document.body.appendChild(document.createElement('button'));
  const deferred = [];
  const env = { document, t: key => key, requestAnimationFrame: cb => deferred.push(cb) };
  const sent = [];
  const app = Object.assign(methods('members-admin', env), methods('admin-controls', env),
    { user: { isAdmin: true }, socket: { emit: (...args) => sent.push(args) } });
  app._bindAdminModeration();
  const cancel = get('cancel-admin-action-btn');
  const minutes = get('admin-action-duration');
  for (const action of ['kick', 'ban', 'mute', 'delete-user']) {
    opener.focus();
    app._showAdminActionModal(action, 3, 'Member');
    assert.equal(document.activeElement, opener);
    deferred.shift()();
    assert.equal(document.activeElement, cancel);
    if (action === 'mute') {
      minutes.reportValidity = () => false;
      get('confirm-admin-action-btn').dispatch('click');
      assert.equal(sent.length, 0);
      minutes.value = '75';
      minutes.reportValidity = () => true;
      get('confirm-admin-action-btn').dispatch('click');
      assert.equal(sent[0][0], 'mute-user');
      assert.equal(sent[0][1].duration, 75);
    } else if (action === 'ban') {
      assert.equal(get('admin-action-desc').textContent, 'habitat.banHistory');
      get('admin-action-modal').dispatch('modal-dismiss');
    } else cancel.dispatch('click');
    assert.equal(document.activeElement, opener);
    assert.equal(app.adminActionTarget, null);
  }
});

test('case and audit rows use existing Grafit marks and keep the case read retryable', () => {
  const cases = read('public/js/modules/app-mod-cases.js');
  const audit = read('public/js/modules/app-moderation.js');
  const theme = read('themes/habitat-grafit.theme.css');
  for (const source of [cases.match(/const TYPE_ICON = (.*);/)[1], audit.split('const ICONS = ')[1].split('const actionLabel')[0]]) {
    for (const [, mark] of source.matchAll(/(?:[:,] )'([a-z-]+)'/g)) assert.ok(theme.includes('[data-habitat-mark="' + mark + '"]'), mark);
  }
  assert.match(cases, /timeout\(10000\)\.emit\('get-mod-history'/);
  assert.match(cases, /pending\.parentElement !== listEl/);
  assert.match(cases, /HabitatSurface\.line\(res\?\.error \|\| 'mod_cases.failed', render\)/);
  assert.match(cases, /danger: true, confirmLabel: t\('mod_cases.revoke'\)/);
});

test('warning a member waits for explicit confirmation and preserves reason and severity', () => {
  const document = makeDocument();
  const opener = document.body.appendChild(document.createElement('button'));
  opener.focus();
  const create = document.createElement;
  document.createElement = tag => {
    const el = create(tag);
    Object.defineProperty(el, 'innerHTML', { set(markup) { appendMarkup(document, el, markup); } });
    Object.defineProperty(el, 'isConnected', { get() { return !!el.parentNode; } });
    return el;
  };
  const deferred = [];
  const app = methods('mod-cases', { document, t: key => key, requestAnimationFrame: cb => deferred.push(cb) });
  const sent = [];
  app._escapeHtml = String;
  app._showToast = () => {};
  app.socket = { emit(event, data, done) { sent.push([event, data]); done({ ok: true, points: 3 }); } };
  app._openWarnDialog(42, 'Ada');
  deferred.shift()();
  const dialog = document.body.querySelector('[role="dialog"]');
  // Warn is a prompt: focus starts in the required reason field.
  assert.equal(document.activeElement, dialog.querySelector('textarea'));
  const warn = dialog.querySelector('[data-act="warn"]');
  warn.dispatch('click');
  assert.equal(sent.length, 0);
  assert.equal(document.activeElement, dialog.querySelector('textarea'));
  dialog.querySelector('textarea').value = '  Repeated personal attacks  ';
  dialog.querySelector('select').value = '3';
  warn.dispatch('click');
  assert.equal(sent[0][0], 'warn-user');
  assert.equal(sent[0][1].userId, 42);
  assert.equal(sent[0][1].reason, 'Repeated personal attacks');
  assert.equal(sent[0][1].severity, 3);
  assert.equal(dialog.isConnected, false);
});
