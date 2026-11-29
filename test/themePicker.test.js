'use strict';

// The theme picker gallery: preview colours from the server, the picker's
// own logic (search, sections, who sees what) and who may publish.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');

const { parseThemeMetadata, readThemeMetadataSnapshot, themeSwatch } = require('../src/themeMetadata');
const registerAdmin = require('../src/socketHandlers/admin');
const Gallery = require('../public/js/theme-gallery');
const { makeDocument } = require('./fakeDom');

const ROOT = path.join(__dirname, '..');

test('a palette theme carries its preview colours', () => {
  const meta = parseThemeMetadata(`/** @name Neon */
:root { --bg-primary: #03070d; --bg-secondary:#06101a; --accent-hover: #fff; --accent: rgb(0, 229, 255); --text-primary: #e8fbff; }`);
  assert.deepEqual(meta.swatch, { bg: '#03070d', panel: '#06101a', accent: 'rgb(0, 229, 255)', text: '#e8fbff' });
});

test('preview colours take only plain colour values', () => {
  assert.equal(themeSwatch(':root { --bg-primary: var(--x); }'), null);
  assert.equal(themeSwatch(':root { --bg-primary: url(https://example.test/a.png); }'), null);
  assert.deepEqual(
    themeSwatch(':root { --bg-primary: #000; --accent: expression(alert(1)); --text-primary: #fff" onload="x; }'),
    { bg: '#000' },
  );
  // A token whose name only ends in --bg-primary is not the palette's own.
  assert.equal(themeSwatch(':root { --braid-bg-primary: #123456; }'), null);
  assert.equal(themeSwatch(null), null);
});

test('every bundled theme has preview colours', () => {
  for (const theme of readThemeMetadataSnapshot(path.join(ROOT, 'themes'))) {
    assert.ok(theme.swatch?.bg && theme.swatch?.accent, `${theme.file} has no preview colours`);
  }
});

// ── Picker logic (public/js/theme-gallery.js) ──────────────────────────

const BUILTINS = [
  { id: 'haven', name: 'Haven' },
  { id: 'matrix', name: 'Matrix' },
  { id: 'daylight', name: 'Daylight', keywords: 'Light' },
];
const THEMES = [
  { file: 'glassy-neon.theme.css', name: 'Glassy Neon', author: 'Amnibro', description: 'Frosted holo-glass panels', palette: true, published: true, compatible: true },
  { file: 'braid.theme.css', name: 'Braid', author: 'Amnibro', description: 'Mint on slate', palette: true, published: false, compatible: true },
  { file: 'halloween.theme.css', name: 'Halloween', author: 'Amnibro', section: 'Seasonal', palette: true, published: true, compatible: true },
  { file: 'christmas.theme.css', name: 'Christmas', author: 'Amnibro', section: 'Seasonal', palette: true, published: false, compatible: true },
  { file: 'retro.theme.css', name: 'Retro Pack', author: 'Someone', section: 'Retro', palette: true, published: true, compatible: true },
  { file: 'future.theme.css', name: 'Future', palette: true, published: true, compatible: false },
  { file: 'fonts.theme.css', name: 'Big Fonts', palette: false, published: false, compatible: true },
];
const shape = sections => sections.map(s => `${s.key}:${s.entries.map(e => e.name).join(',')}`);

test('members see the built-in themes and the published ones, grouped in order', () => {
  const sections = Gallery.buildSections({ builtins: BUILTINS, themes: THEMES, isAdmin: false, activeTheme: 'haven' });
  assert.deepEqual(shape(sections), [
    'community:Glassy Neon',
    'named:Retro:Retro Pack',
    'seasonal:Halloween',
    'builtin:Haven,Matrix,Daylight',
  ]);
  assert.equal(sections[1].name, 'Retro');
});

test('admins also see every compatible unpublished theme, in its own section', () => {
  const sections = Gallery.buildSections({ builtins: BUILTINS, themes: THEMES, isAdmin: true, activeTheme: 'haven' });
  assert.deepEqual(shape(sections), [
    'community:Glassy Neon',
    'named:Retro:Retro Pack',
    'seasonal:Halloween',
    'available:Big Fonts,Braid,Christmas',
    'builtin:Haven,Matrix,Daylight',
  ]);
  // An incompatible file is never offered, published or not.
  assert.ok(!sections.flatMap(s => s.entries).some(e => e.file === 'future.theme.css'));
});

test('a member keeps their own pick in view after it is unpublished', () => {
  const sections = Gallery.buildSections({ builtins: [], themes: THEMES, isAdmin: false, activeTheme: 'file:braid.theme.css' });
  assert.deepEqual(shape(sections), ['community:Braid,Glassy Neon', 'named:Retro:Retro Pack', 'seasonal:Halloween']);
  // The other unpublished themes stay hidden from members.
  assert.ok(!shape(sections).join().includes('Christmas'));
});

test('search matches name, author, description and section, ignoring case and accents', () => {
  const names = query => Gallery.buildSections({ builtins: BUILTINS, themes: THEMES, isAdmin: true, query })
    .flatMap(s => s.entries.map(e => e.name));
  assert.deepEqual(names('NEON'), ['Glassy Neon']);
  assert.deepEqual(names('amnibro seasonal'), ['Halloween', 'Christmas']);
  assert.deepEqual(names('holo glass'), ['Glassy Neon']);
  assert.deepEqual(names('retro'), ['Retro Pack']);
  assert.deepEqual(names('light'), ['Daylight']);
  assert.deepEqual(names('mátrix'), ['Matrix']);
  assert.deepEqual(names('nothing like this'), []);
  // Sections report how many they hold in all, for the "2/28" count.
  const builtin = Gallery.buildSections({ builtins: BUILTINS, query: 'a' }).find(s => s.key === 'builtin');
  assert.equal(builtin.total, 3);
});

test('a theme that only adds CSS is pressed while on; a full theme while selected', () => {
  const [fonts] = Gallery.buildSections({ themes: [{ ...THEMES[6], enabled: true }], isAdmin: true })[0].entries;
  assert.equal(fonts.overlay, true);
  assert.equal(Gallery.isPressed(fonts, 'matrix'), true);
  const [neon] = Gallery.buildSections({ themes: [THEMES[0]] })[0].entries;
  assert.equal(neon.overlay, false);
  assert.equal(Gallery.isPressed(neon, 'file:glassy-neon.theme.css'), true);
  assert.equal(Gallery.isPressed(neon, 'matrix'), false);
  assert.equal(Gallery.isPressed({ kind: 'builtin', id: 'haven' }, ''), true);
});

test('publishing and taking back one theme changes only that entry', () => {
  assert.deepEqual(Gallery.nextPublishedList(['a.theme.css'], 'b.theme.css', true), ['a.theme.css', 'b.theme.css']);
  assert.deepEqual(Gallery.nextPublishedList(['a.theme.css', 'b.theme.css'], 'a.theme.css', false), ['b.theme.css']);
  assert.deepEqual(Gallery.nextPublishedList(['a.theme.css', 'a.theme.css'], 'a.theme.css', true), ['a.theme.css']);
  assert.deepEqual(Gallery.parsePublished('["a.theme.css", 3]'), ['a.theme.css']);
  assert.deepEqual(Gallery.parsePublished('not json'), []);
  assert.deepEqual(Gallery.parsePublished('{"a":1}'), []);
});

test('arrow keys move by card and by row, across sections', () => {
  // Two columns; a section of three cards, then a section of two lower down.
  const box = (col, top) => ({ left: col * 100, top, width: 90, height: 50 });
  const boxes = [box(0, 0), box(1, 0), box(0, 60), box(0, 150), box(1, 150)];
  assert.equal(Gallery.moveIndex(boxes, 0, 'ArrowRight'), 1);
  assert.equal(Gallery.moveIndex(boxes, 1, 'ArrowDown'), 2); // closest across in the next row
  assert.equal(Gallery.moveIndex(boxes, 2, 'ArrowDown'), 3); // into the next section
  assert.equal(Gallery.moveIndex(boxes, 4, 'ArrowUp'), 2);
  assert.equal(Gallery.moveIndex(boxes, 4, 'ArrowDown'), 4); // nowhere further down
  assert.equal(Gallery.moveIndex(boxes, 0, 'ArrowLeft'), 0);
  assert.equal(Gallery.moveIndex(boxes, 2, 'End'), 4);
  assert.equal(Gallery.moveIndex(boxes, 3, 'Home'), 0);
  assert.equal(Gallery.moveIndex([], 0, 'ArrowDown'), -1);
});

// ── Who may publish (src/socketHandlers/admin.js) ──────────────────────

function publishHarness({ isAdmin = false, manageServer = false } = {}) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE server_settings (key TEXT PRIMARY KEY, value TEXT)');
  const handlers = new Map();
  const outgoing = [];
  const broadcasts = [];
  const socket = {
    user: { id: 7, isAdmin },
    on(event, handler) { handlers.set(event, handler); },
    emit(event, payload) { outgoing.push({ event, payload }); },
  };
  const io = {
    sockets: { sockets: new Map() },
    of() { return { sockets: new Map() }; },
    except() { return { emit(event, payload) { broadcasts.push({ event, payload }); } }; },
    to() { return { emit() {} }; },
  };
  registerAdmin(socket, {
    io,
    db,
    state: { channelUsers: new Map() },
    userHasPermission: (_id, perm) => manageServer && perm === 'manage_server',
    getUserEffectiveLevel: () => (isAdmin ? 100 : 1),
    getUserPermissions: () => [],
    getUserRoles: () => [],
    getUserHighestRole: () => null,
    emitOnlineUsers() {},
    broadcastChannelLists() {},
    generateUniqueSharedCode: () => '12345678',
    logAudit() {},
    fireWebhookEvent() {},
    onReferrerPolicyChange() {},
    automod: { invalidate() {}, settings: () => ({}) },
    getIdleOnlineUsers: () => [],
    getUploadUsage: () => ({ byUser: new Map() }),
    revokeBotVoiceAccess() {},
  });
  const stored = () => db.prepare("SELECT value FROM server_settings WHERE key = 'published_themes'").get()?.value;
  const publish = value => handlers.get('update-server-setting')({ key: 'published_themes', value });
  return { db, publish, outgoing, broadcasts, stored };
}

test('a member without Manage Server cannot publish a theme', t => {
  const h = publishHarness();
  t.after(() => h.db.close());
  h.publish('["braid.theme.css"]');
  assert.equal(h.stored(), undefined);
  assert.match(h.outgoing.at(-1).payload, /Only admins/);
  assert.equal(h.broadcasts.length, 0);
});

test('Manage Server can publish and take back a theme, and everyone is told', t => {
  const h = publishHarness({ manageServer: true });
  t.after(() => h.db.close());
  h.publish('["braid.theme.css"]');
  assert.equal(h.stored(), '["braid.theme.css"]');
  assert.deepEqual(
    h.broadcasts.find(b => b.event === 'server-setting-changed')?.payload,
    { key: 'published_themes', value: '["braid.theme.css"]' },
  );
  h.publish('[]');
  assert.equal(h.stored(), '[]');
});

test('the admin can publish bundled themes', t => {
  const h = publishHarness({ isAdmin: true });
  t.after(() => h.db.close());
  h.publish('["glassy-neon.theme.css","halloween.theme.css"]');
  assert.equal(h.stored(), '["glassy-neon.theme.css","halloween.theme.css"]');
});

// ── Wiring ─────────────────────────────────────────────────────────────

test('the app page loads the picker and keeps the theme-picker region', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/app.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  assert.match(html, /id="theme-selector"[^>]*data-haven-region="theme-picker"/);
  assert.ok(html.indexOf('/js/theme-gallery.js') < html.indexOf('/js/app.js'), 'the picker logic loads before the app');
  assert.match(appJs, /import ThemePickerMethods from '\.\/modules\/app-theme-picker\.js/);
  assert.match(appJs, /this\._setupThemes\(\);\s*this\._setupThemePicker\(\);/);
  assert.match(css, /@import url\('\/css\/style-theme-picker\.css/);
  // Layout stays in Settings, Layout; the theme menu has no layout picker.
  const popup = html.slice(html.indexOf('id="theme-popup"'), html.indexOf('<!-- Bottom bar -->'));
  assert.doesNotMatch(popup, /layout-picker|layout-select/);
});

test('a theme file card stays readable when the file names only some colours', () => {
  const { colorSchemeFor } = require('../public/js/theme-compat');
  assert.deepEqual(Gallery.cardColors({ bg: '#f7f7f8' }, colorSchemeFor),
    { bg: '#f7f7f8', panel: '#f7f7f8', text: '#16181d' }, 'light card, dark ink');
  assert.deepEqual(Gallery.cardColors({ bg: '#000', panel: '#111418' }, colorSchemeFor),
    { bg: '#000', panel: '#111418', text: '#f2f3f5' }, 'dark card, light ink');
  const full = { bg: '#fff', panel: '#eee', accent: '#00875a', text: '#09090b' };
  assert.deepEqual(Gallery.cardColors(full, colorSchemeFor), full, 'a full swatch is left alone');
  assert.deepEqual(Gallery.cardColors(null, colorSchemeFor), {}, 'no swatch: the card keeps the page colours');
  const picker = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-theme-picker.js'), 'utf8');
  assert.match(picker, /HavenThemeGallery\.cardColors\(entry\.swatch, window\.HavenThemeCompat\?\.colorSchemeFor\)/);
});

test('the picker features the permitted Grafit swatches and keeps search, selection and publishing on the same cards', () => {
  const doc = makeDocument();
  const create = doc.createElement;
  doc.createElement = tag => {
    const node = create(tag);
    node.style.setProperty = (key, value) => { node.style[key] = value; };
    node.style.removeProperty = key => { delete node.style[key]; };
    return node;
  };
  doc.createDocumentFragment = () => create('fragment');
  function add(parent, tag, id) {
    const node = doc.createElement(tag);
    node.id = id;
    parent.append(node);
    return node;
  }
  const root = add(doc.body, 'div', 'theme-selector');
  const builtin = add(root, 'button', 'preset');
  builtin.className = 'theme-btn';
  builtin.setAttribute('data-theme', 'haven');
  builtin.title = 'Haven';
  const sections = add(root, 'div', 'theme-gallery-sections');
  const ancestor = (node, selector) => {
    while (node && !node._matches(selector)) node = node.parentElement;
    return node;
  };
  sections.contains = node => !!ancestor(node, '#theme-gallery-sections');
  const replace = sections.replaceChildren.bind(sections);
  sections.replaceChildren = fragment => replace(...fragment.children);
  const search = add(root, 'input', 'theme-search');
  const publish = add(root, 'button', 'theme-publish-mode');
  const empty = add(root, 'p', 'theme-gallery-empty');
  const dark = 'habitat-grafit.theme.css', light = 'habitat-grafit-light.theme.css';
  const records = new Map([light, dark].map(file => {
    const meta = parseThemeMetadata(fs.readFileSync(path.join(ROOT, 'themes', file), 'utf8'));
    return [file, { meta: { ...meta, published: file === dark }, compatible: true }];
  }));
  records.set('winter.theme.css', { meta: { section: 'Seasonal', name: 'Winter', published: true } });
  records.set('future.theme.css', { meta: { name: 'Future', published: true }, compatible: false });
  const picks = [];
  const window = { HavenThemeGallery: Gallery, HavenPluginLoader: { loadedThemes: records, selectFileTheme: f => picks.push(f) } };
  const tr = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales/tr.json'), 'utf8'));
  const t = key => key.split('.').reduce((val, part) => val?.[part], tr) ?? key;
  let active = 'file:' + dark;
  const storage = { getItem: key => key === 'haven_theme' ? active : '[]' };
  const source = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-theme-picker.js'), 'utf8');
  const app = Function('document', 'window', 'localStorage', 't', 'MutationObserver', source.replace('export default', 'return'))(
    doc, window, storage, t, class { observe() {} });
  app.user = { isAdmin: false };
  app._setupThemePicker();

  const cards = () => sections.querySelectorAll('.tp-card');
  const names = () => cards().map(card => card.querySelector('.tp-name').textContent);
  assert.deepEqual(names(), ['Habitat Grafit', 'Winter', 'Haven']);
  assert.equal(cards()[0].getAttribute('aria-pressed'), 'true', 'restored palette is checked on first draw');
  assert.equal(cards()[0].style['--tp-sw-bg'], '#24282b');
  assert.equal(cards()[0].querySelector('.theme-icon').dataset.habitatMark, 'moon');
  assert.equal(cards()[0].querySelector('.tp-check').dataset.habitatMark, 'check');
  assert.equal(publish.hidden, true);
  assert.equal(sections.children[0].dataset.section, 'grafit');
  assert.deepEqual(sections.children[1].querySelectorAll('.tp-section').map(s => s.dataset.section), ['seasonal', 'builtin']);
  assert.equal(sections.children[1].querySelector('.tp-other-title').textContent, 'Diğer temalar');
  const upstream = sections.querySelector('.tp-other-groups');
  const disclosure = sections.querySelector('.tp-other-title');
  assert.equal(upstream.hidden, true);
  disclosure.dispatch('click');
  assert.equal(upstream.hidden, false);
  assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
  disclosure.dispatch('click');
  search.value = 'Winter';
  app._renderThemePicker();
  assert.equal(sections.querySelector('.tp-other-groups').hidden, false, 'search reveals an upstream match');
  search.value = '';
  app._themeCollapsed.add('grafit');
  app._renderThemePicker();
  assert.equal(sections.children[0].querySelector('.tp-grid').hidden, true);
  search.value = 'daytime';
  app._renderThemePicker();
  assert.equal(empty.hidden, false, 'unpublished palettes do not leak through search');
  active = 'file:' + light;
  app._renderThemePicker();
  assert.deepEqual(names(), ['Habitat Grafit Light'], 'a member keeps their current, unpublished theme');
  assert.equal(sections.children[0].querySelector('.tp-grid').hidden, false, 'search reveals a match in a collapsed section');
  app._themeCollapsed.clear();
  assert.equal(cards()[0].style['--tp-sw-bg'], '#ffffff');
  assert.equal(cards()[0].querySelector('.theme-icon').dataset.habitatMark, 'sun');
  assert.equal(sections.querySelector('.tp-other'), null, 'a Grafit-only search has no spare group heading');

  active = 'file:' + dark;
  app.user.isAdmin = true;
  app._renderThemePicker();
  assert.equal(publish.hidden, false);
  assert.equal(empty.hidden, false, 'unpublished previews wait for publish mode');
  publish.dispatch('click');
  assert.deepEqual(names(), ['Habitat Grafit Light']);
  assert.equal(sections.querySelector('.tp-count').textContent, '1/2');
  search.value = '';
  app._renderThemePicker();
  assert.deepEqual(names(), ['Habitat Grafit', 'Habitat Grafit Light', 'Winter', 'Haven']);
  const header = sections.querySelector('.tp-section-toggle');
  header.closest = selector => ancestor(header, selector);
  header.focus();
  app._renderThemePicker();
  assert.notEqual(doc.activeElement, header);
  assert.equal(doc.activeElement, sections.querySelector('.tp-section-toggle'));
  doc.activeElement.blur();
  const lightCard = cards()[1];
  assert.equal(lightCard.getAttribute('aria-pressed'), 'false', 'a previously filtered card loses its old check');
  lightCard.dispatch('click');
  assert.deepEqual(picks, [light]);
  const toggle = lightCard.parentElement.querySelector('input');
  assert.equal(toggle.checked, false);
  let changed;
  app._setThemePublished = (file, checked) => { changed = { file, checked }; };
  toggle.checked = true;
  toggle.dispatch('change');
  assert.deepEqual(changed, { file: light, checked: true });
  publish.dispatch('click');
  assert.deepEqual(names(), ['Habitat Grafit', 'Winter', 'Haven']);
});

test('Grafit cards wrap their names with a taller preview above a common label surface in both palettes', () => {
  const css = fs.readFileSync(path.join(ROOT, 'themes/habitat-grafit.theme.css'), 'utf8');
  assert.match(css, /#theme-selector :is\(\.tp-name, \.tp-author, \.tp-publish-text\) \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /#theme-selector \[data-section="grafit"\] \.tp-grid \{[^}]*repeat\(auto-fit, minmax\(min\(100%, 6rem\), 1fr\)\)/);
  assert.match(css, /#theme-selector \[data-section="grafit"\] \.tp-preview \{ height: 3rem;/);
  assert.match(css, /#theme-selector \.tp-label \{[^}]*background: var\(--tp-label-surface\);[^}]*color: var\(--tp-label-ink\);/);
  assert.match(css, /#theme-selector :is\(\.tp-search, \.tp-publish-mode\) \{ min-height: 2\.5rem;/);
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales')).filter(f => f.endsWith('.json'))) {
    const { habitat } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales', file), 'utf8'));
    assert.equal(habitat.grafitThemes, 'Grafit', file);
    assert.equal(habitat.otherThemes, file === 'tr.json' ? 'Diğer temalar' : 'Other themes', file);
  }
});
