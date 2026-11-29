'use strict';

// Habitat fork: like Discord, the admin save bar appears only after an edit
// that Save would apply, with Reset beside Save. Profile & account opens with
// the member's own card.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const pages = read('public/js/modules/app-settings-pages.js');
const admin = read('public/js/modules/app-admin.js');
const css = read('themes/habitat-grafit.theme.css');
const html = read('public/app.html');

const fields = [...pages.slice(pages.indexOf('const ADMIN_SAVED_FIELDS'), pages.indexOf('export default')).matchAll(/'([a-z0-9-]+)'/g)].map(m => m[1]);

// A small page: enough elements, events and attributes for the two features.
class El {
  constructor(tag, props = {}) {
    Object.assign(this, { tagName: tag, children: [], parent: null, attrs: {}, listeners: {}, dataset: {}, style: {}, type: '', value: '', checked: false, textContent: '', hidden: false }, props);
    this.classList = { contains: c => (this.className || '').split(' ').includes(c) };
  }
  get isConnected() { let n = this; while (n.parent) n = n.parent; return n === root; }
  get firstElementChild() { return this.children[0]; }
  append(...nodes) { for (const n of nodes) { if (typeof n === 'string') { this.textContent = n; continue; } n.parent = this; this.children.push(n); } }
  prepend(...nodes) { nodes.forEach(n => { n.parent = this; }); this.children.unshift(...nodes); }
  after(node) { const list = this.parent.children; node.parent = this.parent; list.splice(list.indexOf(this) + 1, 0, node); }
  before(node) { const list = this.parent.children; node.parent = this.parent; list.splice(list.indexOf(this), 0, node); }
  dispatchEvent(event) { this.fire(event.type); }
  replaceChildren(...nodes) { this.children = []; this.textContent = ''; this.append(...nodes); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  hasAttribute(k) { return k in this.attrs; }
  toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type, target = this) { fired.push([type, target]); for (let n = this; n; n = n.parent) (n.listeners[type] || []).forEach(fn => fn({ target })); }
  click() { this.fire('click'); }
  focus() { focused = this; this.fire('focusin'); }
  getClientRects() { return [1]; }
  closest(sel) { for (let n = this; n; n = n.parent) if (sel.split(', ').some(s => n.id === s.slice(1))) return n; return null; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    if (sel === 'input[type="checkbox"]') return this.all().filter(n => n.type === 'checkbox');
    const cls = sel.replace(/^\./, '');
    return this.all().filter(n => (sel.startsWith('#') ? n.id === sel.slice(1) : (n.className || '').split(' ').includes(cls)));
  }
}
let root, focused, fired = [];
const documentStub = {
  createElement: tag => new El(tag),
  getElementById: id => [root, ...root.all()].find(n => n.id === id) || null,
};
const load = () => vm.runInNewContext(pages.replace('export default {', '({').replace(/};\s*$/, '})'),
  { document: documentStub, MutationObserver: class { observe() {} }, Event: class { constructor(type) { this.type = type; } }, t: key => key });
const tr = (k, f) => f;

function adminPage() {
  root = new El('div', { id: 'settings-modal', className: 'modal-overlay' });
  const body = new El('div', { id: 'settings-body-admin' });
  const name = new El('input', { id: 'server-name-input', type: 'text', value: 'Habitat' });
  const purge = new El('input', { id: 'allow-self-purge', type: 'checkbox' });
  const invite = new El('input', { id: 'invite-code-input', type: 'text' });
  const themes = new El('div', { id: 'admin-theme-list', dataset: { loaded: '1' } });
  const grafit = new El('input', { type: 'checkbox', checked: true, dataset: { file: 'grafit.css' } });
  themes.append(grafit);
  body.append(name, purge, invite, themes);
  const bar = new El('div', { className: 'admin-save-bar' });
  const save = new El('button', { id: 'admin-save-btn' });
  bar.append(save);
  root.append(body, bar);
  const app = load();
  app._adminSnapshot = { published_themes: '["grafit.css"]' };
  app._spUnsavedBar(root, tr);
  app._spClearUnsaved();
  return { app, bar, name, purge, invite, grafit, note: bar.children[0], reset: bar.children[1], live: root.children.find(n => n.className === 'sp-unsaved-live') };
}

test('every field the admin Save button reads waits behind the unsaved bar, and nothing else does', () => {
  const save = admin.slice(admin.indexOf('\n_saveAdminSettings() {'), admin.indexOf('\n_cancelAdminSettings() {'));
  const read = new Set([...save.matchAll(/getElementById\('([a-z0-9-]+)'\)/g), ...save.matchAll(/\['([a-z0-9-]+)', '[a-z_]+'/g), ...save.matchAll(/\['[a-z_]+', '([a-z0-9-]+)', '\d+'\]/g)].map(m => m[1]));
  for (const id of ['settings-modal', 'admin-theme-list']) read.delete(id);
  read.add('media-group-layout'); // _saveMediaLayoutAdmin
  assert.deepEqual([...new Set(fields)].sort(), [...read].sort());
  for (const id of fields) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(save, /this\._saveMediaLayoutAdmin\?\.\(snap\)/);
  assert.match(save, /this\._saveBlockedNamesIfChanged\?\.\(\)/);
});

test('an edit shows the bar, undoing it hides the bar, and other controls never show it', () => {
  const { bar, name, purge, invite, note } = adminPage();
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  invite.focus(); invite.value = 'abc'; invite.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false, 'an immediate control');
  name.focus(); name.value = 'Habitat 2'; name.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), true);
  assert.equal(note.textContent, 'Careful — you have unsaved changes!');
  name.value = 'Habitat'; name.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  assert.equal(note.textContent, '');
  purge.checked = true; purge.fire('input'); purge.fire('change');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), true, 'a switch');
  purge.checked = false; purge.fire('change');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
});

test('publishing a theme counts against the snapshot, and Reset restores every edited field', () => {
  const { app, bar, name, purge, grafit, reset } = adminPage();
  grafit.checked = false; grafit.fire('change');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), true);
  name.focus(); name.value = 'Other'; name.fire('input');
  purge.checked = true; purge.fire('change');
  reset.click();
  assert.equal(name.value, 'Habitat');
  assert.equal(purge.checked, false);
  assert.equal(grafit.checked, true);
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  assert.equal(focused, name, 'focus stays on the page');
  name.value = 'Again'; name.fire('input');
  app._spClearUnsaved();
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false, 'a fresh snapshot');
});

test('Settings clears the unsaved state with each snapshot and Grafit hides the bar until then', () => {
  assert.match(read('public/js/modules/app-settings.js'), /this\._snapshotAdminSettings\(\);\s*\/\/ Habitat fork:[^\n]*\n\s*this\._spClearUnsaved\?\.\(\);/);
  assert.match(pages, /this\._spUnsavedBar\(modal, tr\)/);
  assert.match(css, /#settings-modal \.admin-save-bar:not\(\[data-habitat-unsaved\]\) \{ display: none; \}/);
  assert.match(css, /#settings-modal \.admin-save-bar\[data-habitat-unsaved\] \{[^}]*flex-direction: row;[^}]*background: var\(--hb-popover-surface\)/);
  assert.match(css, /#settings-modal \.admin-save-bar > \.settings-hint \{ display: none; \}/);
});

test('Profile & account opens with the member card, which leads to Edit profile', () => {
  root = new El('div', { id: 'settings-modal', style: { display: 'flex' } });
  const body = new El('div');
  const intro = new El('header');
  const close = new El('button', { id: 'close-settings-btn' });
  close.addEventListener('click', () => { root.style.display = 'none'; });
  body.append(intro);
  root.append(body, close);
  const app = load();
  let opened = 0;
  Object.assign(app, { user: { id: 7, username: 'erdem', displayName: 'Erdem', avatarShape: 'circle' }, _openRenameModal: () => { opened++; } });
  const side = { intro };
  app._spAccountCard(side, false);
  assert.equal(side.card.hidden, true);
  app._spAccountCard(side, true);
  assert.equal(body.children[1], side.card, 'after the page title');
  assert.equal(side.card.hidden, false);
  const names = side.card.querySelector('.sp-account-names');
  assert.equal(names.firstElementChild.textContent, 'Erdem');
  assert.equal(side.card.querySelector('.sp-account-display').textContent, 'Erdem');
  assert.equal(side.card.querySelector('.sp-account-handle').textContent, 'erdem');
  assert.equal(side.card.querySelector('.sp-account-face').dataset.habitatAvatarId, '7');
  side.card.querySelector('.sp-account-edit').click();
  assert.equal(root.style.display, 'none');
  assert.equal(opened, 1);
  assert.match(pages, /if \(side === 'user'\) this\._spAccountCard\(s, page\[0\] === 'profile'\);/);
  assert.match(css, /#settings-modal\.sp-search \.sp-account-card \{ display: none; \}/);
});

test('the unsaved bar labels ship in every catalog, with Turkish wording', () => {
  for (const file of fs.readdirSync(path.join(__dirname, '..', 'public/locales'))) {
    const { habitat } = JSON.parse(read('public/locales/' + file));
    assert.ok(habitat.settingsUnsaved && habitat.settingsReset, file);
  }
  const { habitat } = JSON.parse(read('public/locales/tr.json'));
  assert.equal(habitat.settingsUnsaved, 'Kaydetmediğin değişiklikler var.');
  assert.equal(habitat.settingsReset, 'Sıfırla');
});

test('published themes saved in another order do not count as an unsaved change', () => {
  // The server stores the list in publish order while the page lists themes alphabetically.
  const { app } = adminPage();
  const light = new El('input', { type: 'checkbox', checked: true, dataset: { file: 'grafit-light.css' } });
  root.all().find(node => node.id === 'admin-theme-list').append(light);
  app._adminSnapshot.published_themes = '["grafit-light.css","grafit.css"]';
  assert.equal(app._spUnsaved(), false, 'same themes, different order');
  light.checked = false;
  assert.equal(app._spUnsaved(), true, 'unpublishing one is still a change');
});

test('an edit without focus first is restored by Reset to the value Settings opened with', () => {
  const { app, bar, name, reset } = adminPage();
  name.value = 'Dragged in'; name.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), true);
  name.value = 'Habitat'; name.fire('input');
  assert.equal(app._spUnsaved(), false, 'undoing it counts as clean');
  name.value = 'Dragged again'; name.fire('input');
  reset.click();
  assert.equal(name.value, 'Habitat');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
});

test('Reset announces through a live region outside the hidden bar and refreshes dependent controls', () => {
  const { bar, name, purge, note, reset, live } = adminPage();
  assert.ok(live, 'the live region sits beside the bar');
  assert.equal(live.attrs['aria-live'], 'polite');
  assert.equal(note.hasAttribute('aria-live'), false, 'the note inside the hidden bar is not the live region');
  name.focus(); name.value = 'Other'; name.fire('input');
  assert.equal(live.textContent, 'Careful — you have unsaved changes!');
  purge.checked = true; purge.fire('change');
  fired = [];
  reset.click();
  for (const field of [name, purge]) {
    assert.deepEqual(fired.filter(([type, target]) => target === field && type !== 'focusin').map(([type]) => type), ['input', 'change'], field.id);
  }
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  assert.equal(live.textContent, '');
});

test('Edit profile asks before closing Settings over unsaved admin edits', async () => {
  const { app, name } = adminPage();
  const intro = new El('header');
  root.children[0].append(intro);
  const close = new El('button', { id: 'close-settings-btn' });
  close.addEventListener('click', () => { root.style.display = 'none'; });
  root.append(close);
  root.style.display = 'flex';
  let opened = 0, answer = false;
  const asked = [];
  Object.assign(app, { user: { id: 7, username: 'erdem' }, _openRenameModal: () => { opened++; },
    _showConfirmModal: async (...args) => { asked.push(args); return answer; } });
  const side = { intro };
  app._spAccountCard(side, true);
  const edit = side.card.querySelector('.sp-account-edit');
  name.focus(); name.value = 'Pending'; name.fire('input');
  await edit.listeners.click[0]();
  assert.equal(asked.length, 1);
  assert.equal(asked[0][2].danger, true, 'Cancel takes focus for a destructive choice');
  assert.equal(root.style.display, 'flex', 'cancelling keeps Settings and the edit');
  assert.equal(name.value, 'Pending');
  answer = true;
  await edit.listeners.click[0]();
  assert.equal(root.style.display, 'none');
  assert.equal(opened, 1);
});
