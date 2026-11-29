'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/app.html').split('<!-- Rename / Profile Modal -->')[1].split('<!-- Banner crop:')[0];
const css = read('themes/habitat-grafit.theme.css');

function editor() {
  const doc = makeDocument();
  function build(node) {
    if ('text' in node) return doc.createTextNode(node.text);
    const el = doc.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs)) el.setAttribute(name, value);
    el.append(...node.children.map(build));
    return el;
  }
  doc.body.append(...parseHtml(html).map(build));
  for (const id of ['rename-btn', 'messages', 'online-users']) {
    const el = doc.createElement('div');
    el.id = id;
    doc.body.append(el);
  }
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector);
  const get = id => doc.getElementById(id);
  const app = {};
  const t = key => key;
  for (const module of ['people', 'profile-theme', 'avatar-editor', 'banner-editor', 'users']) {
    const source = read('public/js/modules/app-' + module + '.js');
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
      { document: doc, t, HabitatForm: { clear() {} }, localStorage: { getItem() {} } }));
  }
  Object.assign(app, {
    user: { id: 7, username: 'film', displayName: 'Film Room', bio: 'saved', avatarShape: 'circle' },
    userStatus: 'invisible', socket: { connected: true }, _getUserColor: () => '#abcdef',
    _syncBirthdayEditor() {}, _loadRoles() {}, _updateAvatarPreview() {}, _resetAvatarEditState() {},
    _resetBannerEditState() {}, _safeHexColor: value => value,
    _escapeHtml: text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;'),
  });
  const card = get('profile-editor-card'), face = card.querySelector('.profile-editor-face');
  for (const el of [card, get('profile-theme-preview'), get('banner-color-preview')]) {
    el.style.setProperty = (key, value) => { el.style[key] = value; };
    el.style.removeProperty = key => { delete el.style[key]; };
  }
  face.insertAdjacentHTML = (_, markup) => face.append(...parseHtml(markup).map(build));
  app._bindPeople();
  return { get, app, card, face, doc };
}

test('the resizable profile editor puts all fields beside the preview when they fit', () => {
  const { get, card } = editor();
  const layout = get('rename-modal').querySelector('.profile-editor-body');
  const fields = layout.querySelector('.profile-editor-fields');
  for (const id of ['rename-input', 'edit-profile-bio', 'avatar-file-input', 'banner-file-input',
    'edit-profile-birthday', 'border-file-input', 'profile-theme-top', 'animate-profile-select', 'personas-list']) {
    assert.ok(fields.querySelector('#' + id), id);
  }
  assert.equal(fields.querySelector('#save-rename-btn'), null, 'footer stays beneath both columns');
  assert.ok(card.querySelector('#avatar-upload-preview'));
  assert.ok(card.querySelector('#banner-color-preview'));
  assert.equal(layout.querySelectorAll('#avatar-upload-preview').length, 1);
  assert.match(css, /#rename-modal > \.modal \{[^}]*container: profile-editor \/ inline-size/);
  assert.match(css, /@container profile-editor \(min-width: 38rem\)[^}]*grid-template-areas: "fields preview"/);
  assert.match(css, /#rename-modal :is\(\.settings-section-subtitle, \.form-group > label:not\(\.toggle-row\)\) \{[^}]*font: var\(--hb-caps-font\)[^}]*text-transform: uppercase/);
  assert.match(css, /#rename-modal :is\(#rename-input, #edit-profile-bio, #edit-profile-birthday, #animate-profile-select\) \{[^}]*background: var\(--bg-input\)/);
  assert.match(css, /#rename-modal #profile-theme-preview \{[^}]*flex-direction: row[^}]*aspect-ratio: auto/);
});

test('opening and typing preview the draft as text and reopening discards the cancelled draft', () => {
  const { get, app, card } = editor();
  app._openRenameModal();
  const display = card.querySelector('.profile-popup-displayname'), bio = card.querySelector('.profile-popup-bio');
  assert.equal(display.textContent, 'Film Room');
  assert.equal(card.querySelector('.profile-popup-username').textContent, '@film');
  assert.equal(bio.textContent, 'saved');
  get('rename-input').value = 'Ada';
  get('rename-input').dispatch('input');
  assert.equal(display.textContent, 'Ada');
  get('edit-profile-bio').value = '<img>\nDetails';
  get('edit-profile-bio').dispatch('input');
  assert.equal(bio.textContent, '<img>\nDetails');
  assert.equal(bio.children.length, 0);
  get('edit-profile-bio').value = '';
  get('edit-profile-bio').dispatch('input');
  assert.equal(bio.textContent, '');
  get('rename-input').value = '';
  get('rename-input').dispatch('input');
  assert.equal(display.textContent, 'film');
  app._openRenameModal();
  assert.equal(bio.textContent, 'saved');
  assert.equal(display.textContent, 'Film Room');
});

test('native picture editors paint the staged color, banner image and avatar shape in the card', async () => {
  const { get, app, card } = editor();
  const banner = card.querySelector('#banner-color-preview');
  banner.prepend = child => banner.append(child);
  app._pendingBannerColor = '#186d58';
  await app._refreshBannerColorPreview();
  assert.equal(banner.style['--profile-banner'], '#186d58');
  app.user.banner = '/uploads/saved.webp';
  app._pendingBannerPreviewUrl = 'blob:new-crop';
  app._renderBannerEditor();
  assert.equal(banner.querySelector('img').src, 'blob:new-crop');
  app._pendingBannerRemoved = true;
  app._renderBannerEditor();
  assert.equal(banner.querySelector('img'), null);
  app._pendingAvatarShape = 'squircle';
  app._applyAvatarPreviewShape();
  assert.equal(card.querySelector('#avatar-upload-preview').classList.contains('avatar-squircle'), true);
  const ring = card.querySelector('.profile-popup-avatar-ring');
  assert.equal(ring.className, 'profile-popup-avatar-ring avatar-squircle');
  app._pendingAvatarShape = 'diamond';
  app._applyAvatarPreviewShape();
  assert.equal(ring.className, 'profile-popup-avatar-ring avatar-diamond');
  assert.equal(ring.getAttribute('aria-hidden'), 'true');
  assert.equal(get('banner-color-input').value, '#186d58');
});

test('the card previews the enabled theme, presence and staged frame independently of the color swatches', () => {
  const { get, app, card, face, doc } = editor();
  app.user.profileTheme = { top: '#abcdef', bottom: '#123456' };
  app.user.border = '/avatar-frame.png';
  app._openRenameModal();
  assert.equal(card.classList.contains('has-profile-theme'), true);
  assert.equal(card.style['--profile-theme-top'], '#abcdef');
  assert.equal(face.querySelector('.profile-popup-status-dot').getAttribute('aria-label'), 'app.profile.invisible');
  assert.equal(face.querySelector('.pfp-border').dataset.border, '/avatar-frame.png');
  get('profile-theme-off-btn').dispatch('click');
  assert.equal(card.classList.contains('has-profile-theme'), false);
  assert.equal(get('profile-theme-preview').classList.contains('theme-off'), true);
  app._setupPfpBorderObserver = app._setupPfpAnimationTriggers = () => {};
  app._setupAvatarUpload();
  app._editTarget = 'border';
  app._borderDraft = { type: 'opacity', value: .5 };
  const done = { closest: selector => selector === '#border-crop-done-btn' };
  for (const listener of doc.listeners.click) listener({ target: done, preventDefault() {} });
  assert.deepEqual(JSON.parse(face.querySelector('.pfp-border').dataset.bt), [{ type: 'opacity', value: .5 }]);
  app._pendingBorderPreviewUrl = '/new-frame.png';
  app._borderOps = [{ type: 'rotate', deg: 90 }];
  app._markAvatarUnsaved();
  const frame = face.querySelector('.pfp-border');
  assert.equal(frame.dataset.border, '/new-frame.png');
  assert.deepEqual(JSON.parse(frame.dataset.bt), app._borderOps);
  app._markAvatarUnsaved();
  assert.equal(face.querySelector('.pfp-border'), frame);
  app._pendingBorderRemoved = true;
  app._markAvatarUnsaved();
  assert.equal(face.querySelector('.pfp-border'), null);
});
