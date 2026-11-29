'use strict';

// Habitat's badges: a compact icon row on the profile card, translated
// seeded badges, the admin card grid and the member's own show switches.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const catalog = lang => JSON.parse(read(`public/locales/${lang}.json`));
const translator = data => (key, params = {}) => {
  const value = key.split('.').reduce((v, part) => v?.[part], data);
  return typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (_, name) => params[name]) : key;
};

function page() {
  const doc = makeDocument();
  const create = doc.createElement;
  function build(node) {
    if ('text' in node) return doc.createTextNode(node.text);
    const el = doc.createElement(node.tag);
    for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, value);
    el.append(...node.children.map(build));
    return el;
  }
  doc.createElement = tag => {
    const el = create(tag);
    Object.defineProperty(el, 'innerHTML', { set(html) { el.replaceChildren(...parseHtml(html).map(build)); } });
    return el;
  };
  doc.body = doc.createElement('body');
  doc.querySelectorAll = s => doc.body.querySelectorAll(s);
  doc.querySelector = s => doc.body.querySelector(s);
  return doc;
}

function badgesApp(lang = 'en') {
  const doc = page();
  const source = read('public/js/modules/app-badges.js');
  const app = vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
    { document: doc, t: translator(catalog(lang)), setTimeout() {}, clearTimeout() {} });
  app._escapeHtml = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  return { app, doc };
}

const seeded = { id: 1, name: 'One month', description: 'Has been a member for a month', kind: 'account_age', threshold: 30, iconType: 'builtin', icon: 'sprout' };

test('seeded tenure badges read in the member language and typed names stay as typed', () => {
  const { app } = badgesApp('tr');
  assert.equal(app._badgeName(seeded), '1 ay');
  assert.equal(app._badgeDescription(seeded), 'Sunucuda 1 aydır üye');
  assert.equal(app._badgeName({ ...seeded, name: 'Six months', threshold: 180 }), '6 ay');
  assert.equal(app._badgeName({ ...seeded, name: 'One year', threshold: 365 }), '1 yıl');
  // A renamed badge, or a hand-given one that happens to share the name, is the admin's text.
  assert.equal(app._badgeName({ ...seeded, name: 'Bir ay' }), 'Bir ay');
  assert.equal(app._badgeName({ ...seeded, kind: 'manual' }), 'One month');
  assert.equal(app._badgeDescription({ ...seeded, description: 'Kendi açıklamam' }), 'Kendi açıklamam');
  assert.equal(badgesApp('en').app._badgeName(seeded), 'One month');
});

test('the profile row is small labelled icons with a name and how in the tooltip, never text pills', () => {
  const { app, doc } = badgesApp('tr');
  doc.body.innerHTML = app._badgeRowHtml({ id: 2, badges: [
    seeded,
    { id: 4, name: 'Founder', description: '', kind: 'manual', iconType: 'emoji', icon: '★' },
    { id: 5, name: 'Secret', kind: 'manual', iconType: 'emoji', icon: '☆', hidden: true },
  ] });
  const row = doc.querySelector('.profile-badges');
  assert.equal(row.getAttribute('role'), 'group');
  assert.equal(row.getAttribute('aria-label'), 'Rozetler');
  const icons = row.querySelectorAll('.profile-badge');
  assert.deepEqual(icons.map(el => el.getAttribute('aria-label')), ['1 ay', 'Founder']);
  assert.equal(icons[0].getAttribute('title'), '1 ay\nSunucuda 1 aydır üye');
  assert.equal(icons[1].getAttribute('title'), 'Founder\nElle verilir.');
  assert.ok(icons.every(el => el.getAttribute('tabindex') === '0' && el.getAttribute('role') === 'img'));
  assert.equal(doc.querySelector('.profile-popup-section-label'), null);
  assert.equal(app._badgeRowHtml({ badges: [{ ...seeded, hidden: true }] }), '');
  assert.match(read('public/css/style-badges.css'), /\.profile-badge \.badge-icon \{ width: 1\.25rem; height: 1\.25rem; \}/);
});

test('the layout puts the badge pill on the avatar line before the quiet actions and restores it', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  const method = plugin.slice(plugin.indexOf('  _profileBadges(card) {'), plugin.indexOf('  _buildVoicePeople() {'));
  assert.match(method, /quick\.prepend\(badges\)/);
  assert.match(plugin, /this\._profileBadges\(card\);\s*if \(userId === app\.user\?\.id\) return;\s*this\._profileActions\(card, userId\);/);
  assert.match(plugin, /querySelector\('\[data-habitat-profile-quick\]'\) \|\| document\.createElement\('div'\)/);
  assert.match(plugin, /if \(badgeRow\) card\.querySelector\('#profile-popup-status-slot'\)\?\.before\(badgeRow\);/);
  // A hover preview keeps the pill and hides only the buttons.
  assert.match(layout, /\.profile-popup-hover \[data-habitat-profile-quick\] > \.profile-popup-action-btn,/);
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-habitat-profile-quick\] > \.profile-badges \{[^}]*min-width: 0;[^}]*background: var\(--bg-tertiary\);/);
});

test('the admin page is a card grid with counts, auto switches and an overflow menu', () => {
  const { app, doc } = badgesApp('tr');
  doc.body.innerHTML = '<div id="badge-admin-list"></div>';
  doc.getElementById = id => doc.body.querySelector('#' + id);
  app._badgeAdmin = { canEditAll: true, roles: [], badges: [
    { ...seeded, enabled: true, holders: 0 },
    { id: 6, name: 'Helper', description: 'Answers questions', kind: 'manual', iconType: 'builtin', icon: 'heart', enabled: true, holders: 3 },
  ] };
  app._renderBadgeAdmin();
  const cards = doc.querySelectorAll('.badge-card');
  assert.equal(cards.length, 2);
  const [earned, manual] = cards;
  assert.equal(earned.querySelector('.badge-card-name').textContent, '1 ay');
  assert.equal(earned.querySelector('.badge-card-how').textContent, 'Sunucuda 1 ay boyunca üye kalanlar kazanır.');
  assert.equal(earned.querySelector('.badge-card-count').textContent, 'Otomatik');
  assert.ok(earned.querySelector('input.badge-admin-enabled[type="checkbox"]'));
  assert.equal(manual.querySelector('.badge-card-count').textContent, '3 kişide');
  assert.equal(manual.querySelector('.badge-card-how').textContent, 'Answers questions');
  assert.equal(manual.querySelector('.badge-admin-enabled'), null);
  for (const card of cards) {
    const more = card.querySelector('.badge-card-more');
    assert.equal(more.getAttribute('aria-haspopup'), 'menu');
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    assert.equal(card.querySelector('.badge-card-open').getAttribute('aria-haspopup'), 'dialog');
  }
  const html = read('public/app.html');
  assert.match(html, /class="btn-sm btn-accent" id="badge-new-btn"[^>]*>.*data-i18n="habitat\.badges\.create">Create badge</);
  assert.equal(catalog('tr').habitat.badges.create, 'Rozet oluştur');
  assert.equal(catalog('tr').habitat.badges.with_role, 'Rolle birlikte verilsin');
  // Deleting starts on Cancel: Haven's confirmation does that for danger.
  assert.match(read('public/js/modules/app-badges.js'), /_showConfirmModal\([\s\S]{0,200}danger: true/);
});

test('members see their badges in Profile & account with one show switch each', () => {
  const { app, doc } = badgesApp('tr');
  doc.body.innerHTML = '<div id="my-badges-list"></div>';
  doc.getElementById = id => doc.body.querySelector('#' + id);
  app._myBadges = [{ ...seeded, hidden: false }, { id: 9, name: 'Founder', kind: 'manual', iconType: 'emoji', icon: '★', hidden: true }];
  app._renderMyBadges();
  const boxes = doc.querySelectorAll('.my-badge-shown');
  assert.deepEqual(boxes.map(b => b.hasAttribute('checked')), [true, false]);
  assert.equal(boxes[0].getAttribute('aria-label'), '1 ay profilimde görünsün');
  assert.ok(doc.querySelectorAll('.my-badge')[1].classList.contains('is-hidden'));
  app._myBadges = [];
  app._renderMyBadges();
  assert.equal(doc.querySelector('#my-badges-list').textContent.trim(), 'Henüz rozetin yok.');
  assert.match(read('public/js/modules/app-settings-pages.js'), /'Profile & account', \['section-my-badges', /);
});

test('every catalog carries the badge labels; Turkish has its own words', () => {
  const english = catalog('en').habitat.badges;
  const keys = obj => Object.entries(obj).flatMap(([k, v]) => typeof v === 'object' ? keys(v).map(x => `${k}.${x}`) : [k]);
  const dir = path.join(__dirname, '..', 'public/locales');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 13);
  for (const file of files) {
    const labels = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).habitat.badges;
    assert.deepEqual(keys(labels).sort(), keys(english).sort(), file);
  }
  const tr = catalog('tr').habitat.badges.seeded;
  assert.deepEqual([tr.one_month.name, tr.six_months.name, tr.one_year.name], ['1 ay', '6 ay', '1 yıl']);
  assert.equal(tr.one_year.description, 'Sunucuda 1 yıldır üye');
  // The client's seeded list matches what the server seeds.
  const { DEFAULT_BADGES } = require('../src/badges');
  const client = read('public/js/modules/app-badges.js');
  for (const b of DEFAULT_BADGES) assert.ok(client.includes(`name: '${b.name}', description: '${b.description}', kind: '${b.kind}'`), b.name);
});
