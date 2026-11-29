'use strict';

// Habitat: the round 35 fixes from the round 34 browser check. The phone
// drawer takes focus from the list's real row stop, the blocked-microphone
// notice has one full stop, Haven's stock roles and bundled plugins read in
// the member's language, a message menu gives focus back to its message, and
// the Inbox keeps mentions:me out of the header search field.
//   node --test test/habitatReview35.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const layout = read('plugins/HabitatLayout.plugin.js');
const catalogs = Object.fromEntries(fs.readdirSync(path.join(__dirname, '..', 'public/locales'))
  .filter(name => name.endsWith('.json')).map(name => [name.slice(0, -5), JSON.parse(read('public/locales/' + name))]));
const lookup = catalog => (key, params = {}) => {
  const value = key.split('.').reduce((v, part) => v?.[part], catalog);
  return typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (_, name) => params[name]) : key;
};

// A module's methods, run with the given globals (the pattern of the other Habitat tests).
function load(name, globals = {}) {
  const source = read('public/js/modules/app-' + name + '.js').replace(/^import .*;$/mg, '');
  return vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
    { setTimeout() {}, clearTimeout() {}, queueMicrotask() {}, ...globals });
}

test('the phone drawer focuses the list row stop, lending the active row tabindex=-1, then a real control', () => {
  const start = layout.indexOf('const syncFocus = () => {');
  const body = layout.slice(start, layout.indexOf('const observer = new MutationObserver(syncFocus);', start));
  assert.ok(start > 0 && body.length > 0);
  // The roving stop (tabindex=0) wins over Haven's unfocusable active row.
  assert.match(body, /const row = rows\('\[role="listitem"\]\[tabindex="0"\]'\)\[0\] \|\| rows\('\[role="listitem"\]\.active'\)\[0\];/);
  assert.match(body, /if \(row && !row\.hasAttribute\('tabindex'\)\) \{\s*row\.tabIndex = -1;\s*row\.addEventListener\('blur'/);
  // Each candidate is tried until focus really moves, ending at the drawer's first control.
  assert.match(body, /target\.focus\(\{ preventScroll: true \}\);\s*if \(document\.activeElement === target\) break;/);
  assert.match(body, /region\.querySelector\('#mobile-sidebar-close'\)/);
  assert.match(body, /\[\.\.\.region\.querySelectorAll\('button, a\[href\], input, \[tabindex="0"\]'\)\]\.find\(el => focusable\(el\)\)/);
  assert.doesNotMatch(body, /'\[role="listitem"\]\.active, \[role="listitem"\]\[tabindex="0"\]'/);
  assert.equal((layout.match(/!important/g) || []).length, 8);
});

test('the blocked-microphone notice joins its two sentences with one full stop in every catalog', () => {
  const source = read('public/js/modules/app-voice.js');
  const line = source.match(/const joined = t\('voice\.joined'\);\s*const notice = ([^;]+);/);
  assert.ok(line, 'the notice is assembled from voice.joined and voice.mic_error');
  assert.doesNotMatch(source, /t\('voice\.joined'\) \+ '\. '/);
  for (const [code, catalog] of Object.entries(catalogs)) {
    const t = lookup(catalog);
    const notice = vm.runInNewContext(`const joined = t('voice.joined'); ${line[1]}`, { t });
    assert.doesNotMatch(notice, /\.\./, code);
    assert.ok(notice.startsWith(t('voice.joined')) && notice.endsWith(t('voice.mic_error')), code);
  }
  const tr = lookup(catalogs.tr);
  assert.equal(vm.runInNewContext(`const joined = t('voice.joined'); ${line[1]}`, { t: tr }),
    'Sesli sohbete katıldın. Mikrofona erişilemedi. Mikrofon iznini kontrol et veya HTTPS kullan.');
});

test('stock roles read translated only while the server identifies them and they keep their stock name', () => {
  const app = load('users', { t: lookup(catalogs.tr) });
  app.serverSettings = { admin_role_id: '12' };
  // Settings > Roles and the role list sent to every member carry scope and auto_assign.
  app._rememberRoleCatalog([
    { id: 12, name: 'Admin', scope: 'server', auto_assign: 0 },
    { id: 1, name: 'Mod', scope: 'server', auto_assign: 0 },
    { id: 2, name: 'Channel Mod', scope: 'channel', auto_assign: 0 },
    { id: 3, name: 'Member', scope: 'server', auto_assign: 1 },
    { id: 9, name: 'Member', scope: 'server', auto_assign: 0 },
    { id: 10, name: 'Gardener', scope: 'server', auto_assign: 0 },
  ]);
  const name = role => app._roleDisplayName(role);
  // Presence and profiles send only id and name for the list group; the catalog supplies the identity.
  assert.equal(name({ id: 12, name: 'Admin' }), 'Yönetici');
  assert.equal(name({ id: 1, name: 'Mod' }), 'Moderatör');
  assert.equal(name({ id: 2, name: 'Channel Mod' }), 'Kanal moderatörü');
  assert.equal(name({ id: 3, name: 'Member' }), 'Üye');
  // A custom role named Member is not the auto-assigned one.
  assert.equal(name({ id: 9, name: 'Member' }), 'Member');
  // Without the server's role list there is no identity, so the name is never guessed.
  assert.equal(load('users', { t: lookup(catalogs.tr) })._roleDisplayName({ id: 3, name: 'Member' }), 'Member');
  // Renamed and custom roles keep the names they were given; the object itself is untouched.
  assert.equal(name({ id: 3, name: 'Üyeler', scope: 'server', auto_assign: 1 }), 'Üyeler');
  assert.equal(name({ id: 10, name: 'Gardener' }), 'Gardener');
  const role = { id: 3, name: 'Member' };
  assert.equal(app._memberDisplayRole(role).name, 'Üye');
  assert.equal(role.name, 'Member');
  assert.equal(app._memberDisplayRole({ id: 10, name: 'Gardener' }).name, 'Gardener');
});

test('every surface that names a role uses the one display name, and the editable field keeps the real one', () => {
  const roles = read('public/js/modules/app-roles.js');
  const manager = read('public/js/modules/app-role-manager.js');
  assert.match(manager, /class="role-name">\$\{this\._escapeHtml\(this\._roleDisplayName\(role\)\)\}/);
  assert.equal(roles.match(/<span class="role-name">\$\{this\._escapeHtml\(\(this\._roleDisplayName\?\.\(r\) \?\? r\.name\)\)\}<\/span>/g).length, 2);
  assert.match(roles, /role="tablist" aria-label="\$\{this\._escapeHtml\(\(this\._roleDisplayName\?\.\(role\) \?\? role\.name\)\)\}"/);
  assert.match(manager, /'role-members-modal-title'\)\.textContent = \(this\._roleDisplayName\?\.\(role\) \?\? role\.name\);/);
  assert.match(roles, /id="role-edit-name" value="\$\{this\._escapeHtml\(role\.name\)\}"/);
  assert.equal(roles.match(/this\._rememberRoleCatalog\?\.\(this\._allRoles\);/g).length, 2);
  const messages = read('public/js/modules/app-messages.js');
  assert.equal(messages.match(/this\._roleNameHtml\(this\._roleOwn\(onlineUser\.role\), this\._roleDisplayName\(onlineUser\.role\)\)/g).length, 2);
  // Mentions: the typed @name still pings, the picker and the rendered mention read the label.
  const utilities = read('public/js/modules/app-utilities.js');
  assert.match(utilities, /this\._rememberRoleCatalog\?\.\(roles\);/);
  assert.match(utilities, /label: String\(this\._roleDisplayName\?\.\(r\) \?\? r\.name\)/);
  const autocomplete = read('public/js/modules/app-autocomplete.js');
  assert.match(autocomplete, /data-username="\$\{this\._escapeHtml\(r\.name\)\}" data-role="1">\$\{dot\}<strong>@\$\{this\._escapeHtml\(r\.label \|\| r\.name\)\}<\/strong>/);
  const content = read('public/js/modules/app-message-content.js');
  assert.match(content, /this\._roleNameHtml\(role, '@' \+ role\.label\)/);
});

test('role and bundled plugin names have a key in all thirteen catalogs, with Turkish translated', () => {
  const bundled = Object.keys(catalogs.en.habitat.extensions);
  assert.equal(Object.keys(catalogs).length, 13);
  for (const [code, catalog] of Object.entries(catalogs)) {
    assert.deepEqual(Object.keys(catalog.habitat.roles), ['mod', 'channelMod', 'member'], code);
    assert.deepEqual(Object.keys(catalog.habitat.extensionNames), bundled, code);
  }
  assert.equal(bundled.length, 10);
  assert.equal(catalogs.tr.habitat.extensionNames.MessageTimestamps, 'Mesaj zamanları');
  assert.equal(catalogs.tr.habitat.roles.member, 'Üye');
  assert.equal(catalogs.en.habitat.extensionNames.ChannelTabsLayout, 'Channel Tabs Layout');
  const loader = read('public/js/plugin-loader.js');
  assert.match(loader, /const nameKey = descriptionKey && descriptionKey\.replace\('habitat\.extensions\.', 'habitat\.extensionNames\.'\);/);
  assert.match(loader, /<div class="plugin-card-name">\$\{escHtml\(name \|\| file\)\}<\/div>/);
  assert.match(loader, /const toggle = namedSwitch\(card, file, name\);/);
});

test('closing a message menu gives focus back to its message before the action runs', () => {
  const tools = read('public/js/modules/app-message-tools.js');
  const hide = tools.slice(tools.indexOf('_hideMessageContextMenu() {'), tools.indexOf('// ── Retroactive tag editor'));
  assert.match(hide, /const restore = existing && opener && \(existing\.contains\(focused\) \|\| !focused \|\| focused === document\.body\);/);
  assert.match(hide, /if \(restore\) this\._focusMenuOpener\?\.\(opener\);/);
  // The click handler hides the menu first, so a confirmation also returns to the message.
  assert.match(tools, /const action = btn\.dataset\.action;\s*this\._hideMessageContextMenu\(\);/);
  const ui = read('public/js/modules/app-ui.js');
  assert.match(ui, /_focusMenuOpener\(opener\) \{ focusRowOpener\(opener\); \},/);

  // focusRowOpener: a More button hidden with its toolbar hands focus to its message.
  const source = ui.slice(ui.indexOf('function focusRowOpener(opener) {'), ui.indexOf('export default {'));
  let active = null;
  const doc = { get activeElement() { return active; }, querySelector: () => null };
  const element = (focusable, extra = {}) => {
    const el = { isConnected: true, attrs: {}, tabIndex: focusable ? 0 : -1, listeners: {},
      hasAttribute(name) { return name in this.attrs; }, removeAttribute(name) { delete this.attrs[name]; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      focus() { if (this.tabIndex >= 0 || 'tabindex' in this.attrs) active = this; }, ...extra };
    return el;
  };
  const row = element(false);
  Object.defineProperty(row, 'tabIndex', { get() { return 'tabindex' in this.attrs ? Number(this.attrs.tabindex) : -1; }, set(v) { this.attrs.tabindex = String(v); } });
  const more = element(true, { focus() { /* visibility: hidden */ }, closest: () => row });
  const focusRowOpener = vm.runInNewContext(source + '; focusRowOpener', { document: doc, CSS: { escape: v => v } });
  focusRowOpener(more);
  assert.equal(active, row);
  assert.equal(row.attrs.tabindex, '-1');
  row.listeners.blur();
  assert.equal(row.hasAttribute('tabindex'), false);
  // A visible More keeps focus.
  active = null;
  const shown = element(true, { closest: () => row });
  focusRowOpener(shown);
  assert.equal(active, shown);
});

test('quick reactions in a touch sheet are named without a title tooltip', () => {
  const context = read('public/js/modules/app-channel-context.js');
  const start = context.indexOf('_focusContextMenu(menu, opener, focusFirst = true) {');
  const body = context.slice(start, context.indexOf("menu.setAttribute('role', 'menu');", start));
  assert.match(body, /globalThis\.matchMedia\?\.\('\(max-width: 768px\) and \(pointer: coarse\)'\)\?\.matches/);
  assert.match(body, /menu\.querySelectorAll\('\[data-habitat-quick-react\] button\[aria-label\]\[title\]'\)\) button\.removeAttribute\('title'\);/);
  // The titles go after the layout builds the strip and before the first item takes focus.
  assert.ok(body.indexOf("dispatchEvent(new CustomEvent('habitat:context-menu'") < body.indexOf("removeAttribute('title')"));
});

test('the Inbox runs mentions:me without writing it into the header search field', async () => {
  const nodes = {
    'search-container': { style: { display: 'flex' } },
    'search-input': { value: 'from:ayse' },
    'mentions-btn': { id: 'mentions-btn' },
  };
  const doc = { getElementById: id => nodes[id] || null };
  const app = load('mentions', { document: doc, localStorage: { setItem() {}, getItem: () => null } });
  const state = {};
  const runs = [];
  Object.assign(app, {
    channels: [{ code: 'general', is_dm: 0 }], currentChannel: 'general',
    _acknowledgeMentions() {},
    _searchSetState(key, patch) { state[key] = { ...state[key], ...patch }; return state[key]; },
    _searchGetState: key => state[key],
    _searchRun(query) { runs.push(query); state.__public__ = { ...state.__public__, open: true, query, inbox: false }; },
    _searchRenderPanel() { runs.push('render:' + state.__public__.inbox); },
  });
  await app._mentionsOpen();
  assert.deepEqual(runs, ['mentions:me', 'render:true']);
  assert.equal(nodes['search-input'].value, '');
  assert.equal(nodes['search-container'].style.display, 'none');
  assert.equal(state.__public__.inbox, true);
  assert.equal(app._mentionsOpener, nodes['mentions-btn']);
});

test('closing the Inbox returns focus to the Mentions button, and reopening its context keeps the field empty', () => {
  let active = null;
  const button = { isConnected: true, getClientRects: () => [{}], closest: () => null, focus() { active = this; } };
  const toggle = { closest: () => null, focus() { active = this; } };
  const nodes = {
    'search-panel': { style: { display: 'flex' }, dataset: { searchView: 'mentions' } },
    'search-container': { style: { display: 'none' } },
    'search-input': { value: '', focus() { active = this; } },
    'search-filter-popover': { style: {} },
    'search-toggle-btn': toggle,
    'app-body': { classList: { contains: () => false } },
  };
  const doc = { getElementById: id => nodes[id] || null, get activeElement() { return active; }, querySelector: () => null };
  const app = load('search', { document: doc, keepInColumn() {} });
  app._searchState = Object.create(null);
  Object.assign(app, { channels: [{ code: 'general', is_dm: 0 }], currentChannel: 'general', _mentionsOpener: button,
    _searchSetLoading() {}, _searchRestoreSidebar() {}, _searchRenderPanel() {}, _sfpSync() {} });
  app._searchSetState('__public__', { open: true, query: 'mentions:me', inbox: true });
  app._searchOnChannelSwitch();
  assert.equal(nodes['search-container'].style.display, 'none');
  assert.equal(nodes['search-input'].value, '');
  app._searchClose();
  assert.equal(active, button);
  // A search (not the Inbox) still returns to the Search button.
  nodes['search-panel'].dataset.searchView = 'public';
  app._searchSetState('__public__', { open: true, query: 'hello' });
  app._searchClose();
  assert.equal(active, toggle);
  // Search pressed over the Inbox starts an empty field instead of closing.
  app._searchSetState('__public__', { open: true, query: 'mentions:me', inbox: true });
  app._searchToggle();
  assert.equal(nodes['search-container'].style.display, 'flex');
  assert.equal(nodes['search-input'].value, '');
  assert.equal(app._searchGetState('__public__').inbox, undefined);
  assert.equal(app._searchGetState('__public__').query, '');
});
