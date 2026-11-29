'use strict';

// Habitat draws every avatar as a circle. Haven still stores a shape per
// account, so each place that builds an avatar must ignore it, and Edit
// Profile must not offer a picker.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const SHAPES = ['rounded', 'squircle', 'hex', 'hexagon', 'diamond', 'square', 'shield'];

// The shared fake DOM, with innerHTML parsed into elements.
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
  doc.querySelector = s => doc.body.querySelector(s);
  return doc;
}

function load(doc, name) {
  const source = read('public/js/modules/app-' + name + '.js').replace(/^import .*;$/mg, '');
  const app = vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
    { document: doc, t: key => key, setTimeout() {}, clearTimeout() {}, localStorage: { getItem: () => null, setItem() {} } });
  app._escapeHtml = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  return app;
}

test('Edit Profile has no shape picker and its buttons cannot change the shape', () => {
  const html = read('public/app.html');
  assert.doesNotMatch(html, /avatar-shape-picker|avatar-shape-btn|shape_title/);
  const editor = read('public/js/modules/app-avatar-editor.js');
  assert.doesNotMatch(editor, /_pendingAvatarShape = shapeBtn\.dataset\.shape/);
  assert.doesNotMatch(read('themes/habitat-grafit.theme.css'), /avatar-shape-picker/);
});

test('no avatar builder takes its class from the saved shape', () => {
  const builders = ['people', 'settings-pages', 'pip-panels', 'avatar-editor', 'messages', 'users',
    'members-admin', 'forum', 'threads', 'role-assign', 'roles'];
  for (const name of builders) {
    const source = read('public/js/modules/app-' + name + '.js');
    assert.doesNotMatch(source, /'avatar-' \+|avatar-\$\{(?!'circle')/, name);
    assert.doesNotMatch(source, /avatarShape === 'square'|avatar_shape \?/, name);
  }
  const plugin = read('plugins/HabitatLayout.plugin.js');
  assert.doesNotMatch(plugin, /avatarShape/);
  assert.doesNotMatch(plugin, /'avatar-' \+/);
});

test('message, member, profile, account and thread avatars are circles whatever shape was saved', () => {
  const doc = page();
  const threads = load(doc, 'threads');
  for (const shape of [...SHAPES, 'circle', undefined]) assert.equal(threads._threadAvatarShape(shape), ' avatar-circle');

  const people = load(doc, 'people');
  doc.body.innerHTML = '<span id="user-bar-face"></span>';
  Object.assign(people, { user: { id: 3, username: 'kim', avatarShape: 'diamond' }, _getUserColor: () => '#123' });
  try { people._renderUserBarAvatar(); } catch { /* later painting needs more of the app; the class is set first */ }
  assert.equal(doc.getElementById('user-bar-face').className, 'user-bar-face avatar-circle');

  const editor = load(doc, 'avatar-editor');
  doc.body.innerHTML = '<div><div id="avatar-upload-preview"></div><span class="profile-popup-avatar-ring avatar-hex"></span></div>';
  Object.assign(editor, { user: { avatarShape: 'hex' }, _pendingAvatarShape: 'shield' });
  editor._applyAvatarPreviewShape();
  const preview = doc.getElementById('avatar-upload-preview');
  assert.equal(preview.classList.contains('avatar-circle'), true);
  assert.equal(preview.classList.contains('avatar-shield'), false);
  assert.equal(doc.querySelector('.profile-popup-avatar-ring').className, 'profile-popup-avatar-ring avatar-circle');
});

test('the layout draws circle faces and the theme keeps no shape outlines', () => {
  const HabitatLayout = require('../plugins/HabitatLayout.plugin.js');
  const doc = page();
  global.document = doc;
  try {
    const layout = Object.create(HabitatLayout.prototype);
    layout._built = [];
    const face = doc.createElement('span');
    const art = layout._avatarArt(face, '12');
    assert.equal(art.getAttribute('class'), 'avatar-circle');
    assert.equal(face.getAttribute('data-habitat-avatar-id'), '12');
  } finally { delete global.document; }

  const strip = css => css.replace(/\/\* HABITAT-ICONS:START[\s\S]*?\/\* HABITAT-ICONS:END \*\//g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const sheets = [['Grafit', read('themes/habitat-grafit.theme.css')], ['Grafit light', read('themes/habitat-grafit-light.theme.css')],
    ['layout', HabitatLayout.CSS]];
  for (const [name, css] of sheets) {
    for (const shape of SHAPES) assert.doesNotMatch(strip(css), new RegExp('\\.avatar-' + shape + '\\b'), name + ' ' + shape);
    // The presence mark sits on the circle's edge, (1 + 1/√2) / 2 along the diagonal.
    for (const [, value] of strip(css).matchAll(/--hb-presence-center:\s*([^;]+);/g)) assert.equal(value.trim(), '85.3553%', name);
  }
  assert.match(HabitatLayout.CSS, /left: var\(--hb-presence-center, 85\.3553%\); top: var\(--hb-presence-center, 85\.3553%\)/);
  // The speaking ring is the circle's own shadow.
  const grafit = strip(read('themes/habitat-grafit.theme.css'));
  assert.match(grafit, /\.channel-voice-user\.talking \[data-habitat-face\]::before \{\s*box-shadow: 0 0 0 \.125rem var\(--success\);/);
  assert.doesNotMatch(grafit, /\.talking \[data-habitat-face\]:has/);
});
