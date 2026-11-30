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
  appendMarkup(document, footer, '<div id="role-save-bar"></div><button id="save-role-btn">Save</button>');
  footer.replaceChild = (next, prev) => { prev.remove(); footer.appendChild(next); };
  const app = methods('roles', { document, t: key => key, ALL_PERMS: ['kick_user'], ADMIN_ONLY_PERMS: [], PERM_LABELS: {} });
  Object.assign(app, {
    _allRoles: [{ id: 1, level: 5, name: 'Helpers' }], _selectedRoleId: 1, user: { effectiveLevel: 2 },
    _escapeHtml: String, _roleGradientFieldsHtml: () => '', _wireRoleGradientFields: () => () => ({}), _rolePermissionGroups: () => [{ key: 'moderate', perms: ['kick_user'] }], _rolePositionLabel: () => 'Role position: 1 of 1',
    _canControlRolePerm: () => false
  });
  app._renderRoleDetail();
  const get = id => document.getElementById(id);
  const display = get('role-display-tab');
  const perms = get('role-perms-tab');
  assert.equal(display.getAttribute('aria-selected'), 'true');
  const bar = get('role-save-bar');
  assert.equal(bar.hidden, true);
  get('role-perm-search').value = 'search only';
  panel.oninput();
  assert.equal(bar.hidden, true);
  get('role-edit-name').value = 'Unsubmitted';
  panel.oninput();
  assert.equal(bar.hidden, false);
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
  get('role-edit-name').value = 'Helpers';
  panel.oninput();
  assert.equal(bar.hidden, true);
  assert.equal(panel.querySelectorAll('[data-swatch]').length, 20);
});

test('leaving or switching an edited role keeps the draft until reset, then Back focuses its row', () => {
  const document = makeDocument();
  document.documentElement = document.body;
  const app = Object.assign(methods('roles', { document }), methods('role-manager', { document }));
  appendMarkup(document, document.body, '<section id="role-modal"><div id="role-save-bar"></div></section>' +
    '<div id="settings-body-admin"><input id="role-list-search"><div id="roles-list-preview">' +
    '<div data-role-id="7"><button id="selected-row">Helpers</button></div></div></div>');
  const get = id => document.getElementById(id);
  app._selectedRoleId = 7;
  app._roleDirty = true;
  get('role-modal').hidden = false;
  let shakes = 0;
  get('role-save-bar').getAnimations = () => [];
  get('role-save-bar').animate = (frames, duration) => {
    assert.ok(duration <= 250 && frames.every(frame => Object.keys(frame).join() === 'translate'));
    shakes++;
  };
  assert.equal(app._leaveRoleEditor(true), false);
  app._openRoleEditor(8);
  assert.equal(shakes, 2);
  assert.equal(app._selectedRoleId, 7);
  assert.equal(app._roleDirty, true);
  assert.equal(get('role-modal').hidden, false);
  document.body.classList.add('reduce-motion');
  assert.equal(app._leaveRoleEditor(true), false);
  assert.equal(shakes, 2);
  app._roleDirty = false;
  assert.equal(app._leaveRoleEditor(true), true);
  assert.equal(get('role-modal').hidden, true);
  assert.equal(document.activeElement, get('selected-row'));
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

test('role picker keeps selections across searches and retries only failed server-wide assignments', async () => {
  const document = makeDocument();
  const start = html.indexOf('<div class="modal-overlay" id="role-members-modal"');
  appendMarkup(document, document.body, html.slice(start, html.indexOf('<!-- Assign Role Modal', start)));
  appendMarkup(document, document.body, '<button id="role-members-add"></button>');
  const get = id => document.getElementById(id);
  const sent = [];
  let refreshed = 0;
  const app = methods('role-manager', { document, t: key => key, requestAnimationFrame: fn => fn() });
  Object.assign(app, {
    _escapeHtml: String, user: { id: 3 }, _onlineByChannel: new Map([['room', [{ id: 1, status: 'away' }]]]),
    _ownPresence: () => ({ status: 'online' }), _statusDotClass: u => u.status, _getUserColor: () => '#aaa', _showToast() {}, _refreshRoleRoster() { refreshed++; },
    socket: { timeout(ms) {
      assert.equal(ms, 10000);
      return { emit(event, payload, cb) {
        sent.push({ event, ...payload });
        cb(null, sent.length === 2 ? { error: 'Try again' } : { success: true });
      } };
    } },
    _roleRoster: { users: [
      { id: 1, displayName: 'Anna', username: 'a', currentRoles: [{ role_id: 4, channel_id: 8 }] },
      { id: 2, displayName: 'Bella', username: 'b', currentRoles: [] },
      { id: 3, displayName: 'Chris', username: 'c', currentRoles: [{ role_id: 4, channel_id: null }] }
    ] }
  });
  app._openRoleMembersModal({ id: 4, name: 'Helpers' });
  const search = get('role-members-search'), list = get('role-members-list'), add = get('role-members-add-btn');
  assert.equal(document.activeElement, search);
  assert.equal(add.disabled, true);
  assert.match(list.innerHTML, /data-habitat-avatar-id="1"/);
  assert.match(list.innerHTML, /user-status-dot away/);
  assert.match(list.innerHTML, /Anna/);
  assert.doesNotMatch(list.innerHTML, /Chris/);
  list.onchange({ target: { value: '1', checked: true } });
  search.value = 'Bella';
  search.oninput();
  assert.doesNotMatch(list.innerHTML, /Anna/);
  list.onchange({ target: { value: '2', checked: true } });
  await add.onclick();
  assert.equal(get('role-members-modal').style.display, 'flex');
  await add.onclick();
  assert.deepEqual(sent, [1, 2, 2].map(userId => ({ event: 'assign-role', roleId: 4, userId, channelId: null })));
  assert.equal(document.activeElement, get('role-members-add'));
  assert.equal(refreshed, 2);
});

test('list pins the automatic server role below groups and counts only assignments without a channel', () => {
  const document = makeDocument();
  appendMarkup(document, document.body, '<input id="role-list-search"><div id="roles-list-preview"></div>');
  const list = document.getElementById('roles-list-preview');
  list.contains = () => false;
  const app = methods('role-manager', { document, t: (key, vars) => vars ? String(vars.count) : key });
  Object.assign(app, {
    user: { isAdmin: true }, _renderChannelCreatorRoleSelect() {}, _escapeHtml: String,
    _roleFill: () => '#ffffff', _roleDisplayName: role => role.name === 'Member' ? 'Üye' : role.name,
    _allRoles: [{ id: 1, name: 'Member', level: 1, scope: 'server', auto_assign: 1 }, { id: 2, name: 'Group', level: 0 }],
    _roleRoster: { users: [{ currentRoles: [{ role_id: 1, channel_id: null }, { role_id: 1, channel_id: 8 }] }] }
  });
  app._renderRolesPreview();
  assert.match(list.innerHTML, /Group[\s\S]+data-default="true"[\s\S]+Üye[\s\S]+aria-label="1"/);
  document.getElementById('role-list-search').value = 'ü';
  app._renderRolesPreview();
  assert.doesNotMatch(list.innerHTML, /Group/);
  assert.match(list.innerHTML, /Üye/);
});

test('the owner sees members without shared rooms and delegates use only their assignment roster', async () => {
  const document = makeDocument();
  appendMarkup(document, document.body, '<div id="role-roster-status"></div>');
  const events = [];
  const roster = { roles: [], users: [{ id: 1, displayName: 'Alex', currentRoles: [{ role_id: 3, channel_id: 7 }] }] };
  const directory = { users: [{ id: 1, displayName: 'Alex', roleIds: [] }, { id: 2, displayName: 'Lee', roleIds: [4] }] };
  const app = methods('role-manager', { document, HabitatSurface: { line: () => document.createElement('p') } });
  Object.assign(app, {
    user: { isAdmin: true }, _rememberRoleCatalog() {}, _renderRolesPreview() {}, _renderHeldMembers() {},
    socket: { timeout() { return { async emitWithAck(event) {
      events.push(event);
      return structuredClone(event === 'get-role-assignment-data' ? roster : directory);
    } }; } }
  });
  await app._refreshRoleRoster();
  assert.deepEqual(events, ['get-role-assignment-data', 'get-perm-panel']);
  assert.deepEqual(JSON.parse(JSON.stringify(app._roleRoster.users.map(u => u.currentRoles))), [
    [{ role_id: 3, channel_id: 7 }], [{ role_id: 4, channel_id: null }]
  ]);
  app.user.isAdmin = false;
  events.length = 0;
  await app._refreshRoleRoster();
  assert.deepEqual(events, ['get-role-assignment-data']);
  assert.equal(app._roleRoster.users.length, 1);
});

const hierarchy = [
  { id: 4, name: 'Admin', level: 99, scope: 'server' },
  { id: 1, name: 'Mod', level: 50, scope: 'server' },
  { id: 2, name: 'Channel Mod', level: 25, scope: 'channel' },
  { id: 5, name: 'Helper', level: 3 },
  { id: 6, name: 'Guest', level: 2 },
  { id: 3, name: 'Member', level: 1, scope: 'server', auto_assign: 1 },
  { id: 7, name: 'Team', level: 0 }
];

test('hierarchy moves use a gap, keep stock order and respect the highest held role', () => {
  const app = Object.assign(methods('role-manager', {}), { user: { effectiveLevel: 50 } });
  const move = (id, target, after) => app._planRolePosition(hierarchy, id, target, after);
  const changes = move(6, 2, false);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].roleId, 6);
  assert.equal(changes[0].level, 37);
  assert.equal(move(6, 1, false), null);
  assert.equal(move(1, 6, true), null);
  assert.equal(move(3, 6, false), null);
  const sameName = { id: 12, name: 'Member', scope: 'server', level: 4 };
  assert.equal(app._planRolePosition([sameName, ...hierarchy], 3, 6, false), null);
  assert.ok(app._planRolePosition([sameName, ...hierarchy], 12, 5, true));
  assert.equal(move(7, 6, false), null);
  app.user.isAdmin = true;
  assert.equal(move(2, 1, false), null);
  assert.equal(move(4, 2, true), null);
  app.serverSettings = { admin_role_id: '4' };
  assert.equal(move(6, 4, false), null);
});

test('creating above Member redistributes crowded roles and skips groups and protected ranks', async () => {
  const roles = hierarchy.map(r => ({ ...r }));
  const events = [];
  const app = Object.assign(methods('role-manager', {}), {
    user: { effectiveLevel: 25 },
    socket: { timeout: () => ({ emitWithAck: async (event, payload) => {
      events.push(event);
      if (event === 'get-roles') return { roles };
      if (event === 'create-role') {
        roles.push({ id: 8, ...payload });
        return { roleId: 8 };
      }
      const role = roles.find(r => r.id === payload.roleId);
      assert.ok(role.level > 0 && role.level < 25);
      role.level = payload.level;
      return { success: true };
    } }) }, _loadRoles() {}, _showToast: assert.fail
  });
  let created;
  await app._createPositionedRole({ name: 'New' }, res => { created = res.roleId; });
  assert.equal(created, 8);
  assert.equal(events[0], 'get-roles');
  assert.equal(events.at(-1), 'create-role');
  assert.ok(events.includes('update-role'));
  assert.deepEqual(roles.sort((a, b) => b.level - a.level).map(r => r.id), [4, 1, 2, 5, 6, 8, 3, 7]);
  assert.equal(new Set(roles.map(r => r.level)).size, roles.length);
  app.user.effectiveLevel = 2;
  assert.equal(app._planRolePosition(hierarchy, null, null, false), null);
});

test('keyboard and pointer reorder the same rows and Member only accepts drops', () => {
  const document = makeDocument();
  appendMarkup(document, document.body, '<input id="role-list-search"><div id="roles-list-preview"></div>' +
    '<section id="role-modal"><div id="role-list-sidebar"></div></section>');
  const lists = ['roles-list-preview', 'role-list-sidebar'].map(id => document.getElementById(id));
  for (const list of lists) {
    Object.defineProperty(list, 'innerHTML', { set(value) { appendMarkup(document, list, value); } });
    list.contains = () => false;
  }
  const moves = [];
  const app = Object.assign(methods('role-manager', { document, t: key => key }), {
    _allRoles: hierarchy, user: { isAdmin: true }, _roleDisplayName: r => r.name,
    _escapeHtml: String, _roleFill: () => '#aaa', _renderChannelCreatorRoleSelect() {},
    _writeRolePosition: (...args) => moves.push(args)
  });
  app._renderRolesPreview();
  const order = list => list.querySelectorAll('[data-role-id]').map(row => row.dataset.roleId);
  assert.deepEqual(order(lists[0]), order(lists[1]));
  for (const list of lists) {
    moves.length = 0;
    const row = id => list.querySelector('[data-role-id="' + id + '"]');
    row(5).querySelector('button').onkeydown({ key: 'ArrowDown', altKey: true, preventDefault() {} });
    row(6).querySelector('button').onkeydown({ key: 'ArrowUp', altKey: true, preventDefault() {} });
    assert.equal(row(3).querySelector('[draggable]'), null);
    row(5).querySelector('[draggable]').ondragstart({ dataTransfer: { setData() {} } });
    row(3).getBoundingClientRect = () => ({ top: 10 });
    row(3).offsetHeight = 20;
    row(3).ondrop({ clientY: 12, preventDefault() {} });
    assert.deepEqual(moves, [[5, 6, true], [6, 5, false], [5, 3, false]]);
  }
});
