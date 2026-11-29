'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const labels = require('../public/locales/en.json').app.profile;

const cases = [
  { id: 1, online: true, status: 'invisible', expected: 'invisible' },
  { id: 2, online: true, status: 'online', expected: 'online' },
  { id: 3, online: true, status: 'away', expected: 'away' },
  { id: 4, online: true, status: 'dnd', expected: 'dnd' },
  { id: 5, online: false, status: 'away', expected: 'offline' },
  { id: 6, online: false, status: 'dnd', expected: 'offline' },
  { id: 7, online: true, status: 'invisible', expected: 'offline' },
  { id: 8, online: false, status: 'offline', expected: 'offline' }
].map(u => ({ ...u, username: 'member' + u.id, displayName: 'Member ' + u.id, roles: [] }));

// Staff are sent the real status, so a connected invisible member reads as Invisible to them.
const staffView = u => (u.status === 'invisible' && u.online ? { ...u, expected: 'invisible' } : u);

async function directory(ids) {
  global.t = key => key.startsWith('app.profile.') ? labels[key.split('.').pop()] : key;
  global.document = { getElementById: id => ids[id] };
  const modules = await Promise.all(['app-users', 'app-utilities', 'app-context', 'app-members-admin', 'app-autocomplete']
    .map(name => import('../public/js/modules/' + name + '.js')));
  return Object.assign({}, ...modules.map(m => m.default), {
    user: { id: 1 }, userStatus: 'invisible', socket: { connected: true },
    currentChannel: 'main', channelMembers: cases, _lastOnlineUsers: cases, _nicknames: {},
    _escapeHtml: String, _getNickname: (_, name) => name, _roleNameHtml: (_, name) => name,
    _safeColor: (_, fallback) => fallback, _bindMemberListActions() {}
  });
}

test('All Members shows staff an invisible member as Invisible while the online overlay groups them under Offline', async () => {
  const members = {}, overlay = {}, filter = {};
  const app = await directory({ 'all-members-list': members, 'online-overlay-list': overlay,
    'all-members-filter': filter, 'all-members-search': { value: '' }, 'all-members-count': {} });
  app._allMembersData = cases;
  app._renderAllMembers(cases);
  const memberRows = members.innerHTML.split('<div class="aml-member-row">').slice(1);
  assert.equal(memberRows.length, cases.length);
  for (const [index, row] of memberRows.entries()) {
    const { expected } = staffView(cases[index]);
    assert.match(row, new RegExp(`class="aml-status-dot aml-${expected}" role="img" aria-label="${labels[expected]}"`));
  }
  app._renderOnlineOverlay();
  for (const { username, expected } of cases) {
    const between = overlay.innerHTML.split('>' + username + '</span>')[1];
    assert.ok(between.startsWith(`\n    <span class="online-overlay-status-dot ${expected}" role="img" aria-label="${labels[expected]}"`));
    const offline = ['offline', 'invisible'].includes(expected);
    assert.equal(overlay.innerHTML.split('online-overlay-group offline')[1].includes('>' + username + '</span>'), offline);
  }
  for (const mode of ['offline', 'online']) {
    filter.value = mode;
    app._filterAllMembers();
    for (const { expected, displayName } of cases.map(staffView)) {
      assert.equal(members.innerHTML.includes('title="' + displayName + '"'),
        (mode === 'offline') === (expected === 'offline'));
    }
  }
});

test('mention suggestions update member badges while a role retains its own colour', async () => {
  const dots = [];
  const menu = {
    style: {},
    set innerHTML(html) {
      this.html = html;
      for (const hit of html.matchAll(/data-mention-presence="(\d+)" role="img"/g)) {
        dots.push({ dataset: { mentionPresence: hit[1] }, setAttribute(key, value) { this[key] = value; } });
      }
    },
    querySelectorAll: selector => selector === '[data-mention-presence]' ? dots : []
  };
  const app = await directory({ 'mention-dropdown': menu });
  app.user.isAdmin = true;
  app.mentionQuery = '';
  app._mentionableRoles = [{ name: 'Maintainers', color: '#123456' }];
  app._showMentionDropdown();
  assert.match(menu.html, /data-role="1"><span class="mention-role-dot" style="background:#123456"/);
  assert.equal(dots.length, cases.length);
  for (const [index, dot] of dots.entries()) {
    const state = cases[index].expected;
    assert.equal(dot.className, 'mention-presence-dot ' + state);
    assert.equal(dot['aria-label'], labels[state]);
  }
  app._onlineByChannel = new Map([['main', []]]);
  app._refreshMentionPresence();
  assert.equal(dots[1].className, 'mention-presence-dot offline');
  assert.equal(dots[1]['aria-label'], labels.offline);
});
