'use strict';

// Habitat fork: the quick role path. A member menu's Roles list and the
// profile card's + tick a role server-wide in one step, offering only what
// the assignment center would let this member give.
//
//   node --test test/habitatQuickRoles.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const ADMIN_ONLY_PERMS = ['transfer_admin', 'manage_roles', 'manage_server', 'delete_channel', 'view_all_channels'];

function quickRoles(environment) {
  const code = read('public/js/modules/app-habitat-roles.js').replace(/^import .*;$/gm, '')
    .replace('export default {', '({').replace(/};\s*$/, '})');
  return vm.runInNewContext(code, { ADMIN_ONLY_PERMS, Date, ...environment });
}

const roles = [
  { id: 1, name: 'Admin', level: 100, scope: 'server', permissions: ['manage_server'] },
  { id: 2, name: 'Mod', level: 50, scope: 'server', permissions: ['kick_user'] },
  { id: 3, name: 'Yöreselleştirme', level: 10, scope: 'server', color: '#3fa37e', permissions: [] },
  { id: 4, name: 'Channel Mod', level: 40, scope: 'channel', permissions: [] },
  { id: 5, name: 'Pinner', level: 5, scope: 'server', permissions: ['pin_message'] },
  { id: 6, name: 'Member', level: 1, scope: 'server', auto_assign: 1, permissions: [] },
];
const data = (over = {}) => ({
  roles,
  users: [{ id: 7, username: 'deniz', currentRoles: [
    { role_id: 6, channel_id: null }, { role_id: 5, channel_id: 12 },
  ] }],
  callerLevel: 60, callerIsAdmin: false, callerPerms: ['kick_user', 'promote_user'],
  ...over,
});

function app(environment = {}, extra = {}) {
  const document = makeDocument();
  const t = (key, params) => params ? `${key}:${JSON.stringify(params)}` : key;
  const methods = quickRoles({ document, t, ...environment });
  const emits = [];
  const toasts = [];
  let reply = () => ({ success: true });
  Object.assign(methods, {
    user: { id: 1, isAdmin: false },
    _hasPerm: perm => perm === 'promote_user',
    _roleDisplayName: role => role.name === 'Member' ? 'Üye' : role.name,
    _roleFill: role => role.color || '',
    _showToast: (message, type) => toasts.push([message, type]),
    socket: { timeout: () => ({ emit: (event, payload, cb) => { emits.push([event, JSON.parse(JSON.stringify(payload))]); cb(null, reply(event, payload)); } }) },
    ...extra,
  });
  return { app: methods, document, emits, toasts, answer: fn => { reply = fn; } };
}

test('offers only server-wide roles below the actor and without permissions they lack', () => {
  const { app: a } = app();
  const choices = a._quickRoleChoices(data(), 7);
  assert.deepEqual([...choices.map(c => c.id)], [2, 3, 6]);
  assert.deepEqual(choices.map(c => c.label), ['Mod', 'Yöreselleştirme', 'Üye']);
  // Only the server-wide copy counts as held; Pinner in a channel is not offered anyway.
  assert.deepEqual(choices.map(c => c.checked), [false, false, true]);
  // A role at the actor's own level is never offered.
  assert.deepEqual(a._quickRoleChoices(data({ callerLevel: 50 }), 7).map(c => c.id), [3, 6]);
  // Holding the permission makes Pinner grantable; an admin-only one never is.
  assert.deepEqual(a._quickRoleChoices(data({ callerPerms: ['kick_user', 'pin_message'] }), 7).map(c => c.id), [2, 3, 5, 6]);
  assert.deepEqual(a._quickRoleChoices(data({ callerLevel: 200, callerPerms: ['manage_server', 'kick_user'] }), 7).map(c => c.id), [2, 3, 6]);
  // The admin may give every server role.
  assert.deepEqual(a._quickRoleChoices(data({ callerIsAdmin: true }), 7).map(c => c.id), [1, 2, 3, 5, 6]);
  // Someone the center does not list (ranked at or above the actor) gets no picker.
  assert.equal(a._quickRoleChoices(data(), 99), null);
});

test('only members who may assign roles get the quick path', () => {
  const { app: a } = app();
  assert.equal(a._quickRolesAllowed(7), true);
  assert.equal(a._quickRolesAllowed(1), false, 'nobody but the admin changes their own roles');
  a._hasPerm = () => false;
  assert.equal(a._quickRolesAllowed(7), false);
  a.user = { id: 1, isAdmin: true };
  assert.equal(a._quickRolesAllowed(1), true);
});

test('a tick is sent server-wide at once and put back with a toast when refused', () => {
  const { app: a, document, emits, toasts, answer } = app();
  answer(event => event === 'get-role-assignment-data' ? data() : { success: true });
  const host = document.body.appendChild(document.createElement('div'));
  a._renderQuickRolePicker(host, 7);
  const options = host.querySelectorAll('button.habitat-role-option');
  assert.equal(options.length, 3);
  assert.equal(host.querySelector('input.habitat-role-search'), null, 'no search for three roles');
  for (const option of options) {
    assert.equal(option.getAttribute('role'), 'menuitemcheckbox');
    assert.equal(option.tabIndex, -1);
  }
  const localisation = options[1];
  assert.equal(localisation.textContent, 'Yöreselleştirme');
  assert.equal(localisation.getAttribute('aria-checked'), 'false');
  localisation.dispatch('click');
  assert.deepEqual(emits.at(-1), ['assign-role', { userId: 7, roleId: 3, channelId: null }]);
  assert.equal(localisation.getAttribute('aria-checked'), 'true');
  assert.equal(localisation.getAttribute('aria-busy'), null);

  answer(() => ({ error: 'You can only assign roles below your level (60)' }));
  localisation.dispatch('click');
  assert.deepEqual(emits.at(-1), ['revoke-role', { userId: 7, roleId: 3, channelId: null }]);
  assert.equal(localisation.getAttribute('aria-checked'), 'true', 'the refused removal is put back');
  assert.deepEqual(toasts.at(-1), ['You can only assign roles below your level (60)', 'error']);

  // A reply that never comes reverts too.
  a.socket = { timeout: () => ({ emit: (event, payload, cb) => cb(new Error('timeout')) }) };
  options[0].dispatch('click');
  assert.equal(options[0].getAttribute('aria-checked'), 'false');
  assert.deepEqual(toasts.at(-1), ['toasts.role_server_no_response', 'error']);
});

test('more than eight roles start with a search field, and the center stays one link away', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 20 + i, name: i === 4 ? 'Yöreselleştirme' : 'Role ' + i, level: 5, scope: 'server', permissions: [] }));
  const opened = [];
  const { app: a, document, answer } = app({}, {
    _openRoleAssignCenter: id => opened.push(id), _hideUserContextMenu() {},
  });
  answer(() => data({ roles: many }));
  const host = document.body.appendChild(document.createElement('div'));
  a._renderQuickRolePicker(host, 7);
  const field = host.querySelector('input.habitat-role-search');
  assert.ok(field);
  assert.equal(field.getAttribute('aria-label'), 'habitat.quickRoles.search');
  field.value = 'yöre';
  field.dispatch('input');
  const shown = host.querySelectorAll('button.habitat-role-option').filter(o => !o.hidden);
  assert.deepEqual(shown.map(o => o.dataset.roleId), ['24']);
  assert.equal(host.querySelector('p.habitat-role-none').hidden, true);
  field.value = 'zzz';
  field.dispatch('input');
  assert.equal(host.querySelector('p.habitat-role-none').hidden, false);
  // Down leaves the field for the list, as the menu keys skip text fields.
  field.value = '';
  field.dispatch('input');
  field.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(document.activeElement, host.querySelector('button.habitat-role-option'));
  const advanced = host.querySelector('button.habitat-role-advanced');
  assert.equal(advanced.textContent, 'habitat.quickRoles.channelScoped');
  advanced.dispatch('click');
  assert.deepEqual(opened, [7]);
});

test('a refused read shows Retry in the panel instead of waiting', () => {
  const { app: a, document, answer } = app();
  answer(() => ({ error: 'You lack permission to manage roles' }));
  const host = document.body.appendChild(document.createElement('div'));
  a._renderQuickRolePicker(host, 7);
  assert.equal(host.querySelector('p.habitat-role-state').textContent, 'You lack permission to manage roles');
  answer(() => data());
  host.querySelector('button.habitat-role-retry').dispatch('click');
  assert.equal(host.querySelectorAll('button.habitat-role-option').length, 3);
});

test('member menus, voice participants and profile cards are wired to the quick path', () => {
  const context = read('public/js/modules/app-context.js');
  assert.equal((context.match(/this\._addQuickRoleMenu\?\.\(menu, targetUserId, targetName\)/g) || []).length, 2);
  const users = read('public/js/modules/app-users.js');
  assert.match(users, /data-role-id="\$\{Number\(r\.id\)\}"/);
  assert.match(users, /this\._habitatProfileRoles\?\.\(popup, profile\)/);
  assert.match(users, /data-action="roles"/);
  assert.match(users, /this\._openQuickRolePicker\(anchorEl, userId/);
  assert.match(read('public/js/app.js'), /import HabitatRoleMethods from '\.\/modules\/app-habitat-roles\.js\?v=[\d.]+';[\s\S]*HabitatRoleMethods,/);
  const module = read('public/js/modules/app-habitat-roles.js');
  assert.doesNotMatch(module, /innerHTML/, 'role names are written as text');
  assert.doesNotMatch(read('public/css/style-messages.css').split('Habitat fork: quick roles')[1].split('.habitat-role-panel :is(.habitat-role-advanced')[0], /transform|!important/);
});

test('every catalog carries the quick role labels', () => {
  const dir = path.join(root, 'public', 'locales');
  const english = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8')).habitat.quickRoles;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 13);
  for (const file of files) {
    const labels = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).habitat.quickRoles;
    assert.deepEqual(Object.keys(labels), Object.keys(english), file);
    for (const [key, text] of Object.entries(labels)) {
      assert.ok(text.trim(), file + ' ' + key);
      assert.deepEqual(text.match(/\{\{\w+\}\}/g), english[key].match(/\{\{\w+\}\}/g), file + ' ' + key);
    }
  }
  const turkish = JSON.parse(fs.readFileSync(path.join(dir, 'tr.json'), 'utf8')).habitat.quickRoles;
  assert.equal(turkish.menu, 'Roller');
  assert.equal(turkish.channelScoped, 'Kanala özel rol ata…');
});
