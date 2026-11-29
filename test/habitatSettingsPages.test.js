'use strict';

// Habitat fork: Settings is five member pages and four admin pages. Every
// section in the page must be on exactly one of them (a section left out
// would surface as a "More" page), and the page Settings opens on must not
// hold the account sections, which ask the server for sessions, two-factor
// state and recovery codes as soon as they are shown.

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
  return [...map.slice(from, to).matchAll(/\['([a-z]+)', '[^']+', '(settings\.pages\.[a-z_]+)', '([^']+)', \[([^\]]*)\]\]/g)]
    .map((m) => ({ id: m[1], key: m[2], label: m[3], sections: [...m[4].matchAll(/'(section-[a-z0-9-]+)'/g)].map((s) => s[1]) }));
};
const user = pagesOf('user');
const admin = pagesOf('admin');

test('members see five pages and admins four', () => {
  assert.deepEqual(user.map((p) => p.label), ['Interface & accessibility', 'Chat & media', 'Voice & video', 'Notifications', 'Profile & account']);
  assert.deepEqual(admin.map((p) => p.label), ['Server & channels', 'People & safety', 'Content & integrations', 'Operations']);
});

test('every section in the page is on exactly one page', () => {
  const inPage = (cls) => [...html.matchAll(new RegExp('<div class="' + cls + '[^"]*" id="(section-[a-z0-9-]+)"', 'g'))].map((m) => m[1]).sort();
  for (const [pages, cls] of [[user, 'settings-section'], [admin, 'admin-settings']]) {
    const mapped = pages.flatMap((p) => p.sections);
    assert.equal(new Set(mapped).size, mapped.length, 'no section is listed twice');
    assert.deepEqual([...mapped].sort(), inPage(cls));
  }
});

test('each page has an English label and Settings opens away from the account sections', () => {
  for (const page of [...user, ...admin]) {
    const text = page.key.split('.').reduce((node, part) => node && node[part], en);
    assert.equal(text, page.label, page.key);
  }
  const opens = source.match(/this\._spPage = \{ user: '([a-z]+)', admin: '([a-z]+)' \}/);
  assert.ok(opens, 'the opening pages are set');
  const first = user.find((p) => p.id === opens[1]);
  assert.ok(first, 'the member opening page exists');
  for (const lazy of ['section-sessions', 'section-2fa', 'section-recovery']) assert.ok(!first.sections.includes(lazy), lazy);
  assert.ok(admin.some((p) => p.id === opens[2]), 'the admin opening page exists');
});

test('jump links follow the on-screen order within each page', () => {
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
  const phone = css.match(/@media \(max-width: 42rem\) \{\s*#settings-modal \.settings-header[\s\S]*?\n\}/)[0];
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
  assert.match(css, /@media \(max-width: 42rem\)[\s\S]*?\.sp-nav \.sp-list \{ display: none; \}[\s\S]*?\.sp-page-picker \{\s*display: block/);
});
