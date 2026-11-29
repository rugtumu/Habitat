'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('a role switched off for the member list does not get its own group', () => {
  // The owner did not want Admin as a separate heading; its holders fall to the next separate role or to Online.
  const list = { innerHTML: '', querySelectorAll: () => [] };
  const context = vm.createContext({ module: { exports: {} }, document: { getElementById: id => id === 'online-users' ? list : null }, t: k => k, console });
  const methods = vm.runInContext(read('public/js/modules/app-users.js').replace('export default', 'module.exports ='), context);
  const app = { ...methods, _statusDotClass: () => 'online', _renderUserItem: u => `<${u.username}>`, _escapeHtml: s => s, _refreshOpenProfileCard() {} };
  const admin = { id: 1, name: 'Admin', level: 100 };
  const mod = { id: 2, name: 'Mod', level: 50 };
  app._renderOnlineUsers([
    { id: 1, username: 'umut', role: admin, listRole: null },
    { id: 2, username: 'erdem', role: admin, listRole: mod },
    { id: 3, username: 'ayse', role: mod, listRole: mod },
  ]);
  assert.doesNotMatch(list.innerHTML, /Admin/);
  assert.match(list.innerHTML, /Mod — 2<\/h6><ayse><erdem>/);
  assert.match(list.innerHTML, /app\.profile\.online — 1<\/h6><umut>/);
  app._renderOnlineUsers([{ id: 4, username: 'old', role: admin }]);
  assert.match(list.innerHTML, /Admin — 1/, 'an older server without listRole keeps grouping by the name role');
});

test('the server stores the switch per role and sends the highest separate role with each member', () => {
  assert.match(read('src/database.js'), /addColumn\('roles', 'list_separately', 'INTEGER NOT NULL DEFAULT 1'\)/);
  assert.match(read('src/socketHandlers/roles.js'), /updates\.push\('list_separately = \?'\)/);
  const index = read('src/socketHandlers/index.js');
  assert.match(index, /\.find\(r => !r\.transparent && r\.list_separately !== 0\)/);
  assert.equal((index.match(/listRole: listRoleOf\(/g) || []).length, 2, 'both member list modes carry it');
  assert.match(read('public/js/modules/app-roles.js'), /listSeparately: document\.getElementById\('role-edit-list-separately'\)/);
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales'))) {
    const form = JSON.parse(read('public/locales/' + file)).settings.admin.role_form;
    assert.ok(form.list_separately && form.list_separately_hint, file);
  }
});
