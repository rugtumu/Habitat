'use strict';

// The Sound Manager's window, its Manage list, the upload and edit dialog and
// the event sounds tab (the soundboard grid has its own tests).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { FakeElement, makeDocument, parseHtml } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/app.html');
const css = read('themes/habitat-grafit.theme.css');

// The module walks up to its row; the shared stand-in DOM has no closest().
FakeElement.prototype.closest = function (selector) {
  for (let node = this; node && node.nodeType === 1; node = node.parentNode) {
    if (selector.split(',').some(s => node._matches(s.trim()))) return node;
  }
  return null;
};

function harness() {
  const doc = makeDocument();
  const calls = [];
  const context = {
    document: doc, module: {}, console, window: {}, setTimeout: fn => fn(), clearTimeout() {}, AbortController,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    t: (key, args) => args ? key + ' ' + Object.values(args).join(' ') : key,
    HabitatForm: { invalid: (field, message) => calls.push(['invalid', field.id, message]), clear() {} },
    fetch: async (url, init = {}) => { calls.push([init.method || 'GET', url, init.body]); return { ok: true, json: async () => ({}) }; },
  };
  vm.runInNewContext(read('public/js/modules/app-sounds.js').replace('export default', 'module.exports ='), context);
  const app = context.module.exports;
  Object.assign(app, {
    token: 'x', _soundHotkeys: {}, _soundPrefs: {}, _playingSounds: new Map(), _favoriteSounds: new Set(),
    _escapeHtml: v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    _showToast: (...args) => calls.push(['toast', ...args]),
    _openSurfaceDialog: modal => { modal.style.display = 'flex'; },
    _closeSurfaceDialog: modal => { modal.style.display = 'none'; calls.push(['closed', modal.id]); },
    _loadCustomSounds: () => calls.push(['reload']),
    _renderSoundboard() {}, _renderSoundboardSidebar() {},
  });
  function build(node) {
    if (node.text !== undefined) return doc.createTextNode(node.text);
    const el = doc.createElement(node.tag);
    for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, value);
    if (node.attrs.style?.includes('display:none')) el.style.display = 'none';
    el.append(...node.children.map(build));
    return el;
  }
  function mount(markup) {
    const nodes = parseHtml(markup).map(build);
    doc.body.append(...nodes);
    return nodes[0];
  }
  // innerHTML on the list draws through the same parser.
  function liveHtml(el) {
    Object.defineProperty(el, 'innerHTML', { set(markup) { el.replaceChildren(...parseHtml(markup).map(build)); } });
    el.contains = node => node === el || el.querySelectorAll('*').includes(node);
    return el;
  }
  return { app, doc, calls, context, mount, liveHtml };
}

function windowMarkup(id) {
  const start = html.lastIndexOf('<div', html.indexOf('id="' + id + '"'));
  let depth = 0;
  for (const match of html.slice(start).matchAll(/<!--[^]*?-->|<div\b[^>]*>|<\/div>/g)) {
    if (match[0].startsWith('<!--')) continue;
    depth += match[0] === '</div>' ? -1 : 1;
    if (!depth) return html.slice(start, start + match.index + match[0].length);
  }
  throw new Error('Unclosed ' + id);
}

test('the window has a plain title, underline tabs and no footer Close or fullscreen', () => {
  const modal = windowMarkup('sound-modal');
  assert.match(modal, /<h3 id="sound-modal-heading"[^>]*><span data-habitat-mark="voice"[^>]*>[^<]+<\/span> <span data-i18n="modals.sound_manager.soundboard_tab">/);
  assert.doesNotMatch(modal, /close-sound-modal-btn|modal-actions/);
  const tabs = [...modal.matchAll(/<button class="sound-tab[^"]*"[^>]*>([^<]*)<\/button>/g)];
  assert.equal(tabs.length, 3);
  for (const [tag, label] of tabs) {
    assert.match(tag, /role="tab"/);
    assert.match(tag, /aria-controls="sound-tab-\w+"/);
    assert.ok(label.trim() && !/\p{Extended_Pictographic}/u.test(label), 'plain label');
  }
  assert.match(modal, /class="sound-modal-tabs" role="tablist"/);
  for (const panel of ['soundboard', 'assign', 'manage']) {
    assert.match(modal, new RegExp('id="sound-tab-' + panel + '" role="tabpanel" aria-labelledby="sound-tab-btn-' + panel + '"'));
  }
  assert.match(css, /:is\(#sound-modal, #sound-edit-modal\) \.modal-controls > button:has\(\[data-habitat-mark="expand"\]\) \{ display: none; \}/);
  assert.match(css, /#sound-modal \.sound-tab\.active::after \{ background: var\(--accent\); \}/);
  assert.match(css, /#sound-modal\.modal-overlay > \.modal \{\s*height: calc\(100dvh - max\(\.5rem, env\(safe-area-inset-top\)\)\); max-height: none;/);
  assert.match(modal, /class="modal modal-flex" style="width:40rem"/);
});

test('tabs keep one selected tab in the Tab order and arrows skip a hidden Manage tab', () => {
  const { app, doc, mount } = harness();
  mount(windowMarkup('sound-modal'));
  app._measureSoundDurations = () => {};
  const tabs = doc.body.querySelectorAll('.sound-tab');
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector);
  Object.assign(app, { _loadUserSoundPrefs() {}, serverSettings: {} });
  app._setupSoundManagement();
  app._selectSoundTab('assign');
  assert.deepEqual(tabs.map(tab => [tab.getAttribute('aria-selected'), tab.tabIndex]), [['false', -1], ['true', 0], ['false', -1]]);
  assert.ok(doc.getElementById('sound-tab-assign').classList.contains('active'));
  assert.ok(!doc.getElementById('sound-tab-soundboard').classList.contains('active'));
  tabs[1].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(doc.activeElement, tabs[0], 'Manage is hidden, so Right wraps to the first tab');
  tabs[0].dispatch('keydown', { key: 'End' });
  assert.equal(doc.activeElement, tabs[1]);
});

test('Manage lists each sound with its length, level, preview, own switch and an actions menu', async () => {
  const { app, doc, calls, mount, liveHtml } = harness();
  mount('<p id="sound-manage-count"></p>');
  const list = liveHtml(mount('<div id="custom-sounds-list"></div>'));
  app._soundDurations = new Map([['/a.mp3', 3.4], ['/b.mp3', 75]]);
  app._soundPrefs = { Boom: { hidden: true } };
  const sounds = [{ name: 'Boom', url: '/a.mp3', volume: 60 }, { name: 'AOL', url: '/b.mp3', builtin: true }];
  app.customSounds = sounds;
  app._renderSoundList(sounds);
  assert.equal(doc.getElementById('sound-manage-count').textContent, 'habitat.soundManager.count 2');
  const headings = list.querySelectorAll('h4').map(h => h.textContent.trim());
  assert.deepEqual(headings, ['habitat.soundManager.serverGroup 1', 'habitat.soundManager.builtinGroup 1']);
  const [boom, aol] = list.querySelectorAll('.sound-row');
  assert.equal(boom.querySelector('.sound-row-meta').textContent,
    '0:03 · habitat.soundManager.volumeValue 60 · habitat.soundManager.hiddenForYou');
  assert.equal(aol.querySelector('.sound-row-meta').textContent, '1:15');
  for (const row of [boom, aol]) {
    assert.ok(row.querySelector('.sound-preview-btn').getAttribute('aria-label'));
    assert.equal(row.querySelector('.sound-shown-switch').getAttribute('role'), 'switch');
    assert.equal(row.querySelector('.sound-more-btn').getAttribute('aria-haspopup'), 'menu');
  }
  assert.ok(boom.classList.contains('is-hidden'));
  assert.equal(boom.querySelector('.sound-shown-switch').getAttribute('checked'), null);
  const toggle = aol.querySelector('.sound-shown-switch');
  toggle.checked = false;
  await toggle.listeners.change[0]();
  assert.equal(JSON.stringify(app._soundPrefs.AOL), '{"hidden":true}');
  assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', '/api/user-sound-prefs']);
});

test('deleting a sound asks a destructive question first and sends nothing when cancelled', async () => {
  const { app, calls } = harness();
  const asked = [];
  app._confirm = async (message, opts) => { asked.push([message, opts.danger, opts.confirmLabel]); return false; };
  await app._deleteSound({ name: 'Boom', url: '/a' }, null);
  assert.deepEqual(asked, [['habitat.soundManager.deleteConfirm Boom', true, 'modals.sound_manager.delete_btn']]);
  assert.equal(calls.length, 0);
  app._confirm = async () => true;
  app._soundHotkeys = { B: 'Boom' };
  await app._deleteSound({ name: 'Boom', url: '/a' }, null);
  assert.deepEqual(calls[0].slice(0, 2), ['DELETE', '/api/sounds/Boom']);
  assert.deepEqual(app._soundHotkeys, {});
  // Destructive confirmations focus Cancel.
  assert.match(read('public/js/modules/app-utilities.js'), /setTimeout\(\(\) => \(danger \|\| transferWarning \? cancel : ok\)\.focus\(\), 0\)/);
});

test('editing keeps a rejected name in the dialog and saves a changed level for the new name', async () => {
  const { app, doc, calls, context, mount } = harness();
  mount(windowMarkup('sound-edit-modal'));
  const modal = doc.getElementById('sound-edit-modal');
  const name = doc.getElementById('sound-name-input');
  const volume = doc.getElementById('sound-volume-input');
  const sound = { name: 'Bell', url: '/bell.mp3', volume: 80 };
  app.customSounds = [sound];
  app._openSoundEditor(sound, null);
  assert.equal(modal.dataset.mode, 'edit');
  assert.equal(doc.getElementById('sound-file-field').hidden, true);
  assert.equal(name.value, 'Bell');
  assert.equal(volume.value, '80');
  assert.equal(doc.getElementById('sound-volume-output').textContent, '80%');
  assert.equal(doc.activeElement, name);
  context.fetch = async (url, init) => { calls.push([init.method, url, init.body]); return { ok: false, json: async () => ({ error: 'Name already taken' }) }; };
  name.value = 'Door';
  await app._saveSoundEdit();
  assert.deepEqual(calls.pop(), ['invalid', 'sound-name-input', 'Name already taken']);
  assert.equal(modal.style.display, 'flex');
  context.fetch = async (url, init) => { calls.push([init.method, url, init.body]); return { ok: true, json: async () => ({}) }; };
  volume.value = '40';
  await app._saveSoundEdit();
  const sent = calls.filter(c => ['PATCH', 'PUT'].includes(c[0])).slice(-2);
  assert.deepEqual(sent.map(c => c.slice(0, 2)), [['PATCH', '/api/sounds/Bell'], ['PUT', '/api/sounds/Door/volume']]);
  assert.equal(sent[1][2], '{"volume":40}');
  assert.ok(calls.some(c => c[0] === 'closed' && c[1] === 'sound-edit-modal'));
});

test('a built-in sound keeps its name in the dialog and upload starts on the file field', () => {
  const { app, doc, mount } = harness();
  mount(windowMarkup('sound-edit-modal'));
  app.serverSettings = { max_sound_kb: 512 };
  app._openSoundEditor({ name: 'AOL', url: '/aol.mp3', builtin: true }, null);
  assert.equal(doc.getElementById('sound-name-input').readOnly, true);
  assert.equal(doc.activeElement, doc.getElementById('sound-volume-input'));
  app._openSoundEditor(null, null);
  assert.equal(doc.getElementById('sound-edit-modal').dataset.mode, 'upload');
  assert.equal(doc.getElementById('sound-file-field').hidden, false);
  assert.equal(doc.getElementById('sound-name-input').readOnly, false);
  assert.equal(doc.getElementById('sound-file-limit').textContent, 'habitat.library.limit 512');
  assert.equal(doc.activeElement, doc.getElementById('sound-file-input'));
  assert.match(windowMarkup('sound-edit-modal'), /accept="audio\/mpeg,audio\/ogg,audio\/wav,audio\/webm"/);
});

test('event sounds offer Default and None, store the default tone, and preview each event', () => {
  const { app, doc, mount } = harness();
  mount(windowMarkup('sound-modal'));
  const played = [];
  const saved = [];
  app.customSounds = [{ name: 'Boom', url: '/a' }, { name: 'AOL', url: '/b', builtin: true }];
  app.notifications = { sounds: { message: 'ping', reply: 'custom:Boom', leave: 'none' },
    setSound: (event, value) => saved.push([event, value]), play: (event, opts) => played.push([event, opts.preview]) };
  app._renderAssignTab();
  const rows = doc.body.querySelectorAll('.sound-event-row');
  assert.deepEqual(rows.map(row => row.querySelector('.sound-event-preview').dataset.event), ['message', 'sent', 'mention', 'reply', 'join', 'leave']);
  assert.deepEqual(doc.getElementById('sound-tab-assign').querySelectorAll('h4.sound-section-heading').map(h => h.getAttribute('data-i18n')),
    ['habitat.soundManager.messagesGroup', 'habitat.soundManager.mentionsGroup', 'habitat.soundManager.membersGroup']);
  const message = doc.getElementById('assign-msg-sound');
  assert.deepEqual(message.children.slice(0, 2).map(o => [o.value, o.textContent]),
    [['default', 'habitat.soundManager.defaultSound Ping'], ['none', 'media_runtime.none']]);
  assert.equal(message.value, 'default');
  // The stand-in select reads only top-level options; the saved choice is in an option group.
  assert.equal(doc.getElementById('assign-reply-sound')._value, 'custom:Boom');
  assert.ok(doc.getElementById('assign-reply-sound').querySelectorAll('option').some(o => o.value === 'custom:Boom'));
  assert.equal(doc.getElementById('assign-leave-sound').value, 'none');
  assert.equal(rows[5].querySelector('.sound-event-preview').disabled, true);
  const sent = doc.getElementById('assign-sent-sound');
  sent.value = 'default';
  sent.onchange();
  assert.deepEqual(saved.pop(), ['sent', 'swoosh']);
  rows[3].querySelector('.sound-event-preview').onclick();
  assert.deepEqual(played.pop(), ['reply', true]);
  app._renderAssignTab();
  sent.onchange();
  assert.equal(saved.length, 1, 'a redraw replaces the handler instead of adding one');
});

test('the new labels exist in every catalog, in Turkish for Habitat and English elsewhere', () => {
  const keys = [...new Set([...html.matchAll(/habitat\.soundManager\.(\w+)/g), ...read('public/js/modules/app-sounds.js').matchAll(/habitat\.soundManager\.(\w+)/g)].map(m => m[1]))];
  const en = JSON.parse(read('public/locales/en.json')).habitat.soundManager;
  const tr = JSON.parse(read('public/locales/tr.json')).habitat.soundManager;
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales')).filter(name => name.endsWith('.json'))) {
    const strings = JSON.parse(read('public/locales/' + file)).habitat.soundManager;
    for (const key of keys) {
      assert.ok(strings[key], file + ' ' + key);
      if (file !== 'tr.json') assert.equal(strings[key], en[key]);
    }
  }
  assert.equal(tr.upload, 'Ses yükle');
  assert.equal(JSON.parse(read('public/locales/tr.json')).modals.sound_manager.soundboard_tab, 'Ses panosu');
});
