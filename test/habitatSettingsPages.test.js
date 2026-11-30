'use strict';

// Habitat fork: Settings is five member pages and four admin pages. Every
// section in the page must be on exactly one of them (a section left out
// would surface as a "More" page), except the retired toggle-style picker.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const source = read('public/js/modules/app-settings-pages.js');
const html = read('public/app.html');
const en = JSON.parse(read('public/locales/en.json'));

const map = source.slice(source.indexOf('const SETTINGS_PAGES'), source.indexOf('export default'));
const pagesOf = (side) => {
  const from = map.indexOf(side + ': [');
  const to = side === 'user' ? map.indexOf('admin: [') : map.length;
  return [...map.slice(from, to).matchAll(/\['([a-z]+)', '[^']*', '(settings\.pages\.[a-z_]+)', '([^']+)', \[([^\]]*)\]\]/g)]
    .map((m) => ({ id: m[1], key: m[2], label: m[3], sections: [...m[4].matchAll(/'(section-[a-z0-9-]+)'/g)].map((s) => s[1]) }));
};
const user = pagesOf('user');
const admin = pagesOf('admin');

test('members see five pages and admins four', () => {
  assert.deepEqual(user.map((p) => p.label), ['Profile & account', 'Interface & accessibility', 'Chat & media', 'Voice & video', 'Notifications']);
  assert.deepEqual(admin.map((p) => p.label), ['Server & channels', 'People & safety', 'Content & integrations', 'Operations']);
});

test('every section in the page is on exactly one page', () => {
  const inPage = (cls) => [...html.matchAll(new RegExp('<div class="' + cls + '[^"]*" id="(section-[a-z0-9-]+)"', 'g'))].map((m) => m[1]).sort();
  for (const [pages, cls] of [[user, 'settings-section'], [admin, 'admin-settings']]) {
    const mapped = pages.flatMap((p) => p.sections);
    assert.equal(new Set(mapped).size, mapped.length, 'no section is listed twice');
    assert.deepEqual([...mapped].sort(), inPage(cls).filter(id => id !== 'section-toggle-style'));
  }
});

test('each page has an English label and Settings opens on Account', () => {
  for (const page of [...user, ...admin]) {
    const text = page.key.split('.').reduce((node, part) => node && node[part], en);
    assert.equal(text, page.label, page.key);
  }
  const opens = source.match(/this\._spPage = \{ user: '([a-z]+)', admin: '([a-z]+)' \}/);
  assert.ok(opens, 'the opening pages are set');
  const first = user.find((p) => p.id === opens[1]);
  assert.ok(first, 'the member opening page exists');
  assert.equal(first.id, 'profile');
  assert.match(read('public/js/modules/app-settings.js'), /this\._showSettingsPage\('user', 'profile'\)/);
  assert.ok(admin.some((p) => p.id === opens[2]), 'the admin opening page exists');
});

test('sections follow the on-screen order within each page', () => {
  for (const page of [...user, ...admin]) {
    const rendered = [...html.matchAll(/<div class="(?:settings-section|admin-settings)" id="([^"]+)"/g)]
      .map(match => match[1]).filter(id => page.sections.includes(id));
    assert.deepEqual(rendered, page.sections, page.label);
  }
});

test('People & safety describes the four existing modal buttons in the selected language', () => {
  const { makeDocument, parseHtml } = require('./fakeDom');
  const vm = require('node:vm');
  const document = makeDocument();
  const build = node => {
    if (!node.tag) return document.createTextNode(node.text);
    const el = document.createElement(node.tag);
    for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, value);
    el.append(...node.children.map(build));
    return el;
  };
  const markup = html.split('id="section-members"')[1].match(/<div class="settings-btn-grid">[\s\S]*?<\/div>/)[0];
  const group = document.body.appendChild(build(parseHtml(markup)[0]));
  const actions = ['bans', 'ip-bans', 'deleted-users', 'all-members'];
  const opened = [];
  const buttons = [...group.children];
  buttons.forEach(button => button.addEventListener('click', () => opened.push(button.id)));
  assert.deepEqual(buttons.map(button => button.id), actions.map(action => 'view-' + action + '-btn'));
  const methods = vm.runInNewContext(source.replace('export default {', 'var methods = {') + '\nmethods', { document });
  const turkish = JSON.parse(read('public/locales/tr.json')).habitat;
  const catalogs = fs.readdirSync(path.join(ROOT, 'public/locales')).filter(f => f.endsWith('.json') && f !== 'tr.json')
    .map(file => [file, JSON.parse(read('public/locales/' + file)).habitat]);
  methods._spMemberActions((key, fallback) => {
    const label = key.split('.')[1];
    assert.equal(fallback, en.habitat[label]);
    assert.ok(turkish[label] && turkish[label] !== fallback);
    for (const [file, catalog] of catalogs) assert.equal(catalog[label], fallback, file);
    return turkish[label];
  });
  for (const button of group.children) {
    const [mark, title, hint] = button.children;
    assert.equal(mark.getAttribute('aria-hidden'), 'true');
    assert.equal(button.getAttribute('aria-labelledby'), title.id);
    assert.equal(button.getAttribute('aria-describedby'), hint.id);
    assert.equal(hint.textContent, turkish[hint.dataset.i18n.split('.')[1]]);
    assert.equal(hint.hidden, true, 'other themes keep their compact buttons');
    button.dispatch('click');
  }
  assert.deepEqual(opened, buttons.map(button => button.id));
  assert.match(source, /this\._spMemberActions\(tr\)/);
});

test('Grafit member action rows wrap both text lines between aligned drawn icons', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(css, /#settings-modal #section-members > \.settings-btn-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  const row = css.match(/#section-members \.settings-btn-grid > button \{([^}]+)\}/)[1];
  for (const declaration of ['display: grid', 'grid-template-columns: 1.25rem minmax(0, 1fr) 1.25rem',
    'grid-template-areas: "icon title arrow" "icon hint arrow"', 'align-items: center',
    'text-align: start', 'white-space: normal', 'overflow-wrap: anywhere']) assert.ok(row.includes(declaration), declaration);
  assert.match(css, /#section-members \.settings-btn-grid button > small \{[^}]*grid-area: hint;[^}]*display: block;/);
  for (const [selector, area] of [['[data-habitat-mark]', 'icon'], ['> button::after', 'arrow']]) {
    const rule = css.split('#section-members .settings-btn-grid ' + selector + ' {')[1].split('}')[0];
    for (const declaration of ['grid-area: ' + area, 'width: 1.25rem', 'height: 1.25rem']) assert.ok(rule.includes(declaration));
  }
  assert.match(css, /#section-members [^{}]*:dir\(rtl\)::after \{ mask-image: var\(--hb-icon-chevron-left\)/);
});

test('each new privacy section has the matching legacy navigation, page, and English heading', () => {
  for (const [pages, page, id, side, key, titleKey, title] of [
    [user, 'chat', 'section-content-privacy', 'user', 'content_privacy', 'content_privacy.title', 'Content & privacy'],
    [admin, 'network', 'section-privacy', 'admin-group', 'privacy', 'admin.privacy_title', 'Privacy & delivery'],
  ]) {
    const nav = html.split('class="settings-nav-' + side + '"')[1].split('\n          </div>')[0];
    const navClass = pages === admin ? 'settings-nav-item settings-nav-admin' : 'settings-nav-item';
    assert.match(nav, new RegExp('class="' + navClass + '" data-target="' + id + '"[^>]*>[^<]*<span data-i18n="settings.nav.' + key + '"'));
    assert.ok(pages.find(p => p.id === page).sections.includes(id));
    assert.equal(en.settings.nav[key], title);
    assert.equal(titleKey.split('.').reduce((node, part) => node[part], en.settings), title);
    assert.ok(html.includes('data-i18n="settings.' + titleKey + '"'));
  }
  assert.match(read('public/js/modules/app-admin.js'), /'section-privacy':\s*\[\]/);
});

test('each moved control has one home and its original ID-based consumer', () => {
  const sections = [...html.matchAll(/^([ ]*)<div class="(?:settings-section|admin-settings)" id="(section-[\w-]+)"[^>]*>([\s\S]*?)^\1<\/div>/gm)];
  for (const [home, module, ids] of [
    ['content-privacy', 'context', ['hide-nsfw-channels', 'blur-nsfw-topics']],
    ['call-settings', 'context', ['auto-accept-streams', 'hide-voice-panel', 'sidebar-voice-controls', 'notif-voice-action-cues-enabled']],
    ['call-settings', 'media', ['pref-voice-mute-on-join', 'pref-voice-listener-only']],
    ['update-preferences', 'admin', ['update-channel-early']],
    ['channel-types', 'admin', ['category-layout-tabs', 'hide-disabled-badges']],
    ['connectivity', 'moderation', ['voice-force-relay']],
    ['privacy', 'admin', ['referrer-policy-select']],
    ['privacy', 'moderation', ['media-proxy-enabled', 'media-cache-stats', 'fcm-enabled', 'fcm-hide-content']],
  ]) {
    const consumer = read('public/js/modules/app-' + module + '.js');
    for (const id of ids) {
      const attr = 'id="' + id + '"';
      assert.equal(html.split(attr).length, 2, id);
      assert.deepEqual(sections.filter(m => m[3].includes(attr)).map(m => m[2]), ['section-' + home], id);
      assert.match(consumer, new RegExp("(?:getElementById|on|bool)\\('" + id + "'"), id);
    }
  }
  const section = id => sections.find(m => m[2] === 'section-' + id)[3];
  assert.doesNotMatch(html, /section-score-badges|hide-other-scores|hide-own-score/);
  assert.ok(section('members').includes('id="allow-self-purge"'));
  assert.ok(section('sounds').includes('id="notif-server-mute-mode"'));
});

test('cancelling an edit restores the early release and channel appearance switches', () => {
  const vm = require('node:vm');
  const controls = Object.fromEntries(['update-channel-early', 'category-layout-tabs', 'hide-disabled-badges']
    .map(id => [id, { checked: false }]));
  const modal = { style: {} };
  const document = { getElementById: id => id === 'settings-modal' ? modal : controls[id] };
  const methods = vm.runInNewContext(read('public/js/modules/app-admin.js').replace('export default {', '({').replace(/};\s*$/, '})'), { document });
  const app = { ...methods, _hasPerm: () => false, serverSettings: { update_channel_early: 'true', category_layout: 'tabs', hide_disabled_channel_badges: 'true' } };
  app._snapshotAdminSettings();
  app._cancelAdminSettings();
  for (const [id, control] of Object.entries(controls)) assert.equal(control.checked, true, id);
  assert.equal(modal.style.display, 'none');
});

test('Settings navigation inherits the selected and hover surfaces used by channel rows in either palette', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const light = read('themes/habitat-grafit-light.theme.css');
  assert.match(light, /@import[^;]+habitat-grafit\.theme\.css/);
  for (const sheet of [css, light]) {
    for (const [, declarations] of sheet.matchAll(/#settings-modal\s*\{([^{}]*)\}/g)) {
      assert.doesNotMatch(declarations, /--bg-(active|hover)\s*:/);
    }
  }
  for (const [channelState, settingsState, token] of [
    [':hover', ':is(.settings-tab, .sp-cat):hover', '--bg-hover'],
    ['.active', '.sp-cat.active', '--bg-active'],
    ['.active', '.settings-tab.active', '--bg-active'],
  ]) {
    for (const selector of ['#channel-list .channel-item[data-code]' + channelState, settingsState]) {
      assert.ok(css.split(selector + ' {')[1]?.split('}')[0].includes('background: var(' + token + ')'), selector);
    }
  }
  assert.match(css, /#settings-modal\.sp-search \.sp-cat:hover,\s*#settings-modal :is\(\.settings-tab, \.sp-cat\):hover/);
});

test('compact Settings aligns its header with the navigation and uses 40px navigation fields', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const phone = css.match(/@media \(max-width: 42rem\), \(max-width: 768px\) \{\s*#settings-modal \.settings-header[\s\S]*?\n\}/)[0];
  assert.match(css, /#settings-modal \.settings-search \{\s*min-height: 2\.5rem/);
  assert.match(phone, /\.sp-page-picker \{[^}]*min-height: 2\.5rem/);
  for (const selector of ['.settings-header', '.settings-nav.sp-nav']) {
    assert.ok(phone.split(selector + ' {')[1].split('}')[0].includes('padding: .5rem 1rem'), selector);
  }
  assert.match(phone, /\.sp-body \{ padding-inline: 1rem/);
  assert.match(css, /#settings-modal \{[^}]*--page-inset: clamp\(1rem, 3\.5vw, 3rem\)/);
  assert.match(css, /#settings-modal \.settings-header \{\s*padding: 1rem;\s*padding-inline-end: var\(--page-inset\)/);
  assert.match(css, /#settings-modal \.sp-body \{\s*padding: \.25rem var\(--page-inset\)/);
});

test('Grafit Settings fills the desktop and keeps its close shortcut beside the reading column', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const desktop = css.match(/@media \(min-width: 901px\) \{\s*#settings-modal \{[\s\S]*?\n\}/)?.[0];
  assert.ok(desktop);
  const frame = desktop.match(/\.modal-settings \{([^}]+)\}/)[1];
  for (const declaration of ['width: 100%', 'height: 100dvh', 'min-width: 100%', 'min-height: 100dvh', 'max-height: 100dvh', 'box-shadow: none',
    'border-radius: 0', '--nav-width: 13.5rem', '--hb-settings-content: 46rem',
    'grid-template-columns: var(--nav-end) minmax(0, 1fr)']) assert.ok(frame.includes(declaration), declaration);
  assert.match(desktop, /\.settings-body \{[^}]*padding: 2\.5rem /);
  assert.match(desktop, /\.admin-save-bar\[data-habitat-unsaved\] \{[^}]*width: min\(calc\(100% - var\(--page-inset\) - var\(--close-clearance\)\), var\(--hb-settings-content\)\)/);
  assert.match(desktop, /\.sp-single > #admin-mod-panel > \.admin-settings\[id\]:not\(\.sp-off\) \{\s*padding-top: 0 !important/);
  assert.match(desktop, /\.settings-close-btn \{[^}]*inset-inline-start:[^;]*var\(--hb-settings-content\)[^}]*border-radius: 50%/);
  assert.match(desktop, /\.settings-close-btn \{[^}]*top: 2\.5rem;/);
  assert.match(desktop, /\.sp-page-intro:not\(\[hidden\]\) \{ padding-top: 0;/);
  assert.match(desktop, /\.settings-close-btn::after \{[^}]*content: "ESC"/);
  assert.match(html, /<button[^>]*id="close-settings-btn"[^>]*aria-keyshortcuts="Escape"/);
  assert.match(read('public/js/modules/app-settings.js'), /getElementById\('close-settings-btn'\)\.addEventListener\('click', \(\) => \{\s*this\._cancelAdminSettings\(\)/);
  assert.match(css, /@media \(max-width: 42rem\), \(max-width: 768px\)[\s\S]*?\.sp-nav \.sp-list \{ display: none; \}[\s\S]*?\.sp-page-picker \{\s*display: block/);
});

test('destructive commands have one home at the end of their permitted admin page', () => {
  const gates = read('public/js/modules/app-admin.js');
  for (const [page, section, permission, controls] of [
    ['people', 'section-people-danger', '', ['reset-roles-btn', 'transfer-admin-member', 'transfer-admin-btn']],
    ['network', 'section-operations-danger', 'manage_server', ['backup-restore-file', 'backup-restore-btn', 'restore-progress', 'run-cleanup-now-btn', 'server-shutdown-btn']],
  ]) {
    assert.equal(admin.find(p => p.id === page).sections.at(-1), section);
    assert.ok(gates.includes("'" + section + "': [" + (permission ? "'" + permission + "'" : "") + "]"));
    const body = html.split('id="' + section + '">')[1].split('\n        </div>')[0];
    assert.match(body, /<h5[^>]*><span data-i18n="habitat.adminDanger"/);
    const card = body.split('<div class="admin-danger-card">')[1];
    for (const id of controls) {
      assert.ok(card.includes('id="' + id + '"'), id);
      assert.equal(html.split('id="' + id + '"').length, 2, id);
    }
  }
  assert.match(html, /data-admin-only hidden>\s*<button[^>]*id="server-shutdown-btn"/);
  assert.match(html, /data-admin-only hidden>\s*<small[^>]*backup_restore_label/);
  assert.match(gates, /action.hidden = !isAdmin/);
  assert.match(read('themes/habitat-grafit.theme.css'), /#section-operations-danger \.restore-progress-fill \{ transition: none; animation: none; \}/);
  assert.match(read('public/js/modules/app-members-admin.js'), /row.style.display = this.user\?\.isAdmin \? '' : 'none'/);
});

test('media size and message limits sit under distinct, translated form headings', () => {
  const uploads = html.split('id="section-uploads"')[1].split('id="section-tags-admin"')[0];
  const [messages, media] = uploads.split('data-i18n="habitat.adminMessages"')[1].split('data-i18n="habitat.adminMedia"');
  for (const id of ['max-message-chars', 'max-poll-options', 'max-attachments']) assert.ok(messages.includes('id="' + id + '"'));
  for (const id of ['max-sound-kb', 'max-emoji-kb', 'max-banner-mb']) assert.ok(media.includes('id="' + id + '"'));
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales')).filter(f => f.endsWith('.json'))) {
    const labels = JSON.parse(read('public/locales/' + file)).habitat;
    for (const key of ['adminDanger', 'adminMessages', 'adminMedia', 'adminLogin', 'adminCleanupHint', 'adminBackupHint']) {
      assert.ok(labels[key], file + ' ' + key);
      if (file === 'tr.json') assert.notEqual(labels[key], en.habitat[key]);
      else assert.equal(labels[key], en.habitat[key]);
    }
  }
});

test('bot, role and moderation lists share row height and keep native actions', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const rule = css.match(/:is\(#roles-list-preview, #webhooks-list\) \.role-preview-item,([^{]+)\{([^}]+)\}/);
  for (const list of ['role-list-sidebar', 'bot-list-sidebar', 'bans-modal', 'ip-bans-modal', 'webhook-list']) assert.ok(rule[1].includes('#' + list));
  assert.match(rule[2], /min-height: 3rem/);
  assert.match(read('public/js/modules/app-bots.js'), /<button type="button" class="role-sidebar-item[^>]+data-bot-id=/);
  const hooks = read('public/js/modules/app-channel-organize.js');
  assert.match(hooks, /class="webhook-item ban-item"[\s\S]*?class="ban-actions"[\s\S]*?webhook-toggle-btn[\s\S]*?webhook-delete-btn[^>]+aria-label=/);
  assert.match(css, /#invite-codes-list \.invite-code-card[^{}]+\{\s*justify-content: flex-end/);
});

test('refreshing permissions updates both danger jump links, sections and admin-only operations', () => {
  const sections = ['section-people-danger', 'section-operations-danger'].map(id => ({ id, style: {} }));
  const nav = sections.map(({ id }) => ({ dataset: { target: id }, style: {} }));
  const adminActions = [{ hidden: true }, { hidden: true }];
  const nodes = {
    '#admin-mod-panel .admin-settings': sections,
    '.settings-nav-item.settings-nav-admin': nav,
    '#section-operations-danger [data-admin-only]': adminActions,
  };
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: selector => nodes[selector] || [],
  };
  const adminJs = read('public/js/modules/app-admin.js').replace('export default {', 'var admin = {');
  const methods = require('node:vm').runInNewContext(adminJs + '\nadmin', { document });
  for (const [isAdmin, permission, visible] of [
    [true, null, [true, true]],
    [false, 'manage_server', [false, true]],
    [false, 'manage_roles', [false, false]],
    [true, null, [true, true]],
  ]) {
    methods._syncSettingsNav.call({ user: { isAdmin }, _hasPerm: p => p === permission });
    assert.deepEqual(sections.map(s => !s.hidden && s.style.display !== 'none'), visible);
    assert.deepEqual(nav.map(n => n.style.display !== 'none'), visible);
    assert.ok(adminActions.every(action => action.hidden === !isAdmin));
  }
});

test('member Settings uses headings, a phone category list and a single-column density picker', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(source, /side === 'admin' \? sections : \[\]/);
  assert.match(css, /#settings-tab-bar:has\(\.settings-tab-admin[^}]+display: none/);
  const phone = css.slice(css.indexOf('@media (max-width: 42rem), (max-width: 768px) {\n  #settings-modal .settings-header')).split('\n}')[0];
  assert.match(phone, /\.settings-nav-user \.sp-page-picker \{ display: none/);
  assert.match(phone, /:not\(\.sp-search, \[data-member-page\]\) \.settings-nav-user \.sp-list \{\s*display: flex/);
  assert.match(phone, /#density-picker \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(source, /list.querySelector\('\.active'\)\?\.focus\(\)/);
  assert.match(css, /#settings-modal #settings-body-user select \{ font-size: var\(--hb-text-md\)/);
  assert.match(css, /select::picker-icon \{[^}]+mask: var\(--hb-icon-chevron-down\)/);
  assert.equal(en.settings.layout.density.title, 'Layout density');
  assert.equal(en.settings.layout.channel_scrolling.title, 'Channel scrolling');
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales'))) {
    assert.doesNotMatch(JSON.parse(read('public/locales/' + file)).modals.wizard.tip, /⚙/);
  }
});

test('connections offer setup to admins and preserve unlink for an existing member connection', () => {
  const host = { querySelectorAll: () => [] };
  const document = { getElementById: id => id === 'connections-list' && host };
  const app = Function('document', 'location', 't', read('public/js/modules/app-users.js').replace('export default', 'return'))(
    document, { origin: 'https://example.test' }, key => key);
  app.user = { username: 'Mira' };
  app._escapeHtml = value => value;
  app._renderConnections();
  assert.equal(host.innerHTML, '');
  app._connections = { connections: [{ provider: 'steam' }], available: { lastfm: true } };
  app._renderConnections();
  assert.match(host.innerHTML, /connection-username-toggle" data-provider="lastfm"/);
  assert.match(host.innerHTML, /connection-unlink" data-provider="steam"/);
  assert.doesNotMatch(host.innerHTML, /spotify|connection-advanced/);
  app.user.isAdmin = true;
  app._renderConnections();
  assert.match(host.innerHTML, /connection-setup" data-provider="spotify"/);
  assert.match(host.innerHTML, /connection-advanced/);
});

test('connections ask again with a deadline and Retry until the server answers', () => {
  const host = { querySelectorAll: () => [] };
  const document = { getElementById: id => id === 'connections-list' && host };
  const waits = [];
  const HabitatSurface = { wait: (...args) => waits.push(args) };
  const app = Function('document', 'location', 't', 'HabitatSurface', read('public/js/modules/app-users.js').replace('export default', 'return'))(
    document, { origin: 'https://example.test' }, key => key, HabitatSurface);
  const sent = [];
  app.socket = { connected: true, emit: name => sent.push(name) };
  app._requestConnections();
  assert.deepEqual(sent, ['get-connections']);
  assert.equal(waits.length, 1);
  const [list, failure, retry, socket] = waits[0];
  assert.equal(list, host);
  assert.equal(failure, 'surface.connections_failed');
  assert.equal(socket, app.socket);
  retry();
  assert.deepEqual(sent, ['get-connections', 'get-connections']);
  // Once the list is known, a later request refreshes it without replacing the rows.
  app._connections = { connections: [], available: {} };
  app._requestConnections();
  assert.equal(waits.length, 2);
  assert.equal(sent.length, 3);
  // Profile & account and every reconnection ask again; the first request can be lost.
  assert.match(source, /page\[0\] === 'profile'\) this\._requestConnections\?\.\(\)/);
  const context = read('public/js/modules/app-context.js');
  assert.match(context, /this\.socket\?\.on\?\.\('connect', \(\) => this\._requestConnections\(\)\)/);
  assert.doesNotMatch(context, /emit\('get-connections'\)/);
  for (const locale of ['en', 'tr']) {
    assert.ok(JSON.parse(read(`public/locales/${locale}.json`)).surface.connections_failed, locale);
  }
});

test('opening and closing Settings moves the bound gallery and colour editor together', () => {
  const { makeDocument } = require('./fakeDom');
  const document = makeDocument();
  const add = (id, parent = document.body) => {
    const element = document.createElement('div');
    element.id = id;
    parent.append(element);
    return element;
  };
  document.documentElement = document.createElement('html');
  document.documentElement.dataset.toggleStyle = 'box';
  const modal = add('settings-modal');
  modal.style.display = 'none';
  const nav = add('settings-nav', modal);
  add('old-style-link', nav).setAttribute('data-target', 'section-toggle-style');
  add('section-toggle-style', modal);
  const appearance = add('section-appearance', modal);
  const popup = add('theme-popup');
  const header = add('popup-header', popup);
  const gallery = add('theme-selector', popup);
  const editor = add('custom-theme-editor', popup);
  document.querySelectorAll = () => [];
  let visibilityChanged;
  const app = Function('document', 'MutationObserver', source.replace('export default', 'return'))(
    document, class { constructor(callback) { visibilityChanged = callback; } observe() {} });
  app._setupSettingsPages();
  assert.equal(document.documentElement.dataset.toggleStyle, 'switch');
  assert.equal(document.getElementById('section-toggle-style'), null);
  assert.equal(document.getElementById('old-style-link'), null);
  for (let visit = 0; visit < 2; visit++) {
    modal.style.display = 'flex';
    visibilityChanged();
    assert.deepEqual(appearance.children, [gallery, editor]);
    modal.setAttribute('data-member-page', '');
    modal.style.display = 'none';
    visibilityChanged();
    assert.deepEqual(popup.children, [header, gallery, editor]);
    assert.equal(modal.hasAttribute('data-member-page'), false);
  }
});

test('Settings uses Grafit disclosure marks, single-choice rings and a full-width shortcut row', () => {
  const styles = read('themes/habitat-grafit.theme.css').split('/* Settings disclosures, navigation and extension choices */')[1].split('/* Pointer hover')[0];
  assert.equal((html.match(/<details class="toolbar-order-wrap"/g) || []).length, 3);
  assert.match(styles, /\.settings-developer\) > summary \{[^}]*display: flex;[^}]*list-style: none;/);
  assert.match(styles, /summary::-webkit-details-marker/);
  assert.match(styles, /\[open\] > summary::after \{ mask-image: var\(--hb-icon-chevron-down\)/);
  assert.match(styles, /input\[type="radio"\] \{\s*appearance: none/);
  assert.match(styles, /input:checked \{[^}]*var\(--accent\) content-box/);
  assert.match(styles, /forced-colors: active[^}]*appearance: auto/);
  assert.match(styles, /shortcutsTitle"\] \{[^}]*width: 100%; min-height: 3rem/);
  assert.match(styles, /settings-subsection > \.settings-group-label \{[^}]*var\(--hb-caps-font\)/);
  assert.match(styles, /\.toggle-row, h5, h6\) span\[data-habitat-mark\]:has\(\+ \[data-habitat-prefix\]\) \{ display: none/);
  assert.match(source, /logout\.addEventListener\('click', \(\) => document\.getElementById\('logout-btn'\)\?\.click\(\)\);\s*list\.append\(logout\)/);
});

test('each shipped plugin has a localized description for its Operations card', () => {
  const shipped = fs.readdirSync(path.join(ROOT, 'plugins')).filter(file => file.endsWith('.plugin.js'))
    .map(file => file.slice(0, -'.plugin.js'.length)).sort();
  assert.deepEqual(Object.keys(en.habitat.extensions).sort(), shipped);
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales'))) {
    const labels = JSON.parse(read('public/locales/' + file)).habitat.extensions;
    for (const key of shipped) {
      assert.ok(labels[key], key);
      if (file === 'tr.json') assert.notEqual(labels[key], en.habitat.extensions[key]);
      else assert.equal(labels[key], en.habitat.extensions[key]);
    }
  }
});

test('branding help and the empty field identify the inherited name without saving it', () => {
  const input = { dataset: {}, value: '', placeholder: 'HAVEN', closest: () => null };
  const hint = { remove() {} };
  const document = { getElementById: id => ({ 'server-name-input': input, 'env-hint-server_name': hint })[id] };
  const admin = Function('document', 't', read('public/js/modules/app-admin.js').replace('export default', 'return'))(
    document, (key, params) => [key, params.var, params.value].filter(Boolean).join(' '));
  admin.serverSettings = {};
  for (const [name, expected] of [['Haven', 'Habitat'], ['North Haven', 'North Haven']]) {
    admin.serverEnvSettings = { server_name: { var: 'SERVER_NAME', value: name } };
    admin._applyEnvSettingHints();
    assert.equal(input.placeholder, expected);
    assert.equal(hint.textContent, 'settings.admin.env_in_use SERVER_NAME ' + expected);
    assert.equal(input.value, '');
    assert.equal(admin.serverEnvSettings.server_name.value, name);
  }
  admin.serverSettings.server_name = 'Haven';
  admin._applyEnvSettingHints();
  assert.equal(hint.textContent, 'settings.admin.env_overridden SERVER_NAME');
  assert.equal(input.placeholder, 'Habitat');
});

test('the retired box switches are ignored before first paint and are not offered as a member default', () => {
  const init = read('public/js/theme-init.js');
  assert.doesNotMatch(init, /haven-toggle-style/);
  assert.match(init, /setAttribute\('data-toggle-style', 'switch'\);/);
  // Run the first-paint script with an old box choice saved on this device.
  const attrs = {};
  const target = { addEventListener() {} };
  const documentElement = { setAttribute: (name, value) => { attrs[name] = value; }, removeAttribute() {}, classList: { add() {}, remove() {}, toggle() {} },
    style: { setProperty() {} }, dataset: {} };
  const document = { documentElement, addEventListener() {}, querySelector: () => null, getElementById: () => null, head: { appendChild() {} },
    createElement: () => ({ setAttribute() {}, style: {} }), scrollingElement: null };
  const localStorage = { getItem: key => (key === 'haven-toggle-style' ? 'box' : null), setItem() {}, removeItem() {} };
  try {
    Function('window', 'document', 'localStorage', 'navigator', 'matchMedia', init)(
      Object.assign(target, { matchMedia: () => ({ matches: false, addEventListener() {} }), location: { pathname: '/app' } }),
      document, localStorage, { userAgent: '' }, () => ({ matches: false, addEventListener() {} }));
  } catch { /* Later startup work needs a real page; the switch style is set before it. */ }
  assert.equal(attrs['data-toggle-style'], 'switch');
  assert.doesNotMatch(read('public/js/modules/app-member-defaults.js'), /key: 'toggle_style'|toggle-style-picker/);
});

test('the overview combines draft names with committed media and the server banner crop', () => {
  const banner = { style: {}, getAttribute() { return this.src; }, removeAttribute() { delete this.src; } };
  const fields = {
    'overview-header-name': {}, 'overview-header-banner': banner,
    'server-name-input': { value: '  New name  ' },
    'banner-default-height-slider': { value: '160' }, 'banner-default-offset-slider': { value: '70' },
  };
  const initials = {};
  const document = { getElementById: id => fields[id], querySelector: () => initials };
  const branding = Function('document', read('public/js/modules/app-branding.js').replace('export default', 'return'))(document);
  branding._serverInitials = name => name[0];
  branding.serverSettings = { server_name: 'Old name', server_banner: '/uploads/banner.png' };
  branding.serverEnvSettings = { server_name: { value: 'Inherited' } };
  branding._syncOverviewHeader();
  assert.equal(fields['overview-header-name'].textContent, 'New name');
  assert.equal(initials.textContent, 'N');
  assert.equal(banner.src, '/uploads/banner.png');
  assert.equal(banner.style.objectPosition, 'center 70%');
  assert.equal(banner.hidden, false);
  fields['server-name-input'].value = '';
  branding.serverSettings.server_banner = '';
  branding._syncOverviewHeader();
  assert.equal(fields['overview-header-name'].textContent, 'Inherited');
  assert.equal(banner.hidden, true);
  assert.equal(banner.src, undefined);
  assert.equal(branding.serverSettings.server_name, 'Old name');
});

test('Change opens the image picker and only a file selection commits the original upload', async () => {
  for (const kind of ['icon', 'banner']) {
    const element = () => ({
      addEventListener(type, listener) { this[type] = listener; },
    });
    const change = element(), remove = element(), picker = element();
    let opened = 0;
    Object.assign(picker, { hidden: true, files: [], click() { opened++; } });
    const fields = {
      ['server-' + kind + '-file']: picker,
      ['server-' + kind + '-upload-btn']: change,
      ['server-' + kind + '-remove-btn']: remove,
    };
    const requests = [], updates = [];
    const url = '/uploads/test.png';
    const fetch = async (path, options) => {
      requests.push([path, options.body.get('image').name]);
      return { json: async () => ({ url }) };
    };
    const branding = Function('document', 'fetch', 't',
      read('public/js/modules/app-branding.js').replace('export default', 'return'))(
        { getElementById: id => fields[id] }, fetch, key => key);
    Object.assign(branding, { _bannerCopy: async () => null, _showToast() {},
      socket: { emit(event, payload) { updates.push([event, payload]); } } });
    branding._initServerBranding();
    change.click();
    assert.equal(opened, 1);
    await picker.change();
    assert.equal(requests.length, 0);
    picker.files = [new File(['image'], 'test.png', { type: 'image/png' })];
    await picker.change();
    remove.click();
    assert.deepEqual(requests, [['/api/upload-server-' + kind, 'test.png']]);
    assert.deepEqual(updates, [url, ''].map(value => ['update-server-setting', { key: 'server_' + kind, value }]));
  }
});
