'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function manager(kind) {
  const document = makeDocument();
  const validation = [];
  const globals = {
    document, module: {}, t: (key, args) => args?.max ? key + ' ' + args.max : key,
    HabitatForm: { invalid: (field, key) => validation.push([field.id, key]), clear() {} },
  };
  const source = kind === 'sound' ? 'sounds' : 'emoji-stickers';
  vm.runInNewContext(read('public/js/modules/app-' + source + '.js').replace('export default', 'module.exports ='), globals);
  const app = globals.module.exports;
  function add(id, tag = 'div') {
    const el = document.createElement(tag);
    el.id = id;
    document.body.append(el);
    return el;
  }
  return { app, add, globals, validation, document };
}

for (const kind of ['emoji', 'sticker']) {
  test(kind + ' upload validates the selected fields before sending, using the configured limit', async () => {
    const { app, add, validation } = manager(kind);
    const open = add('open-' + kind + '-manager-btn', 'button');
    add(kind + '-modal');
    const hint = add(kind + '-file-limit');
    const name = add(kind + '-name-input', 'input');
    const file = add(kind + '-file-input', 'input');
    const bulk = add(kind + '-bulk-input', 'input');
    const submit = add(kind + '-upload-btn', 'button');
    app.serverSettings = { ['max_' + kind + '_kb']: '384' };
    Object.assign(app, { _setupEmojiCropperEvents() {}, async _loadStandardEmojis() {}, _loadEmojiKeywords() {},
      _loadCustomEmojis() {}, _loadStickers() {} });
    if (kind === 'emoji') app._setupEmojiManagement();
    else app._setupStickerManagement();
    open.dispatch('click');
    assert.equal(hint.textContent, 'habitat.library.limit 384');
    file.files = [];
    await submit.listeners.click[0]();
    assert.equal(validation.at(-1)[0], file.id);
    file.files = [{ size: 384 * 1024 + 1 }];
    name.value = 'two words';
    await submit.listeners.click[0]();
    assert.deepEqual(validation.at(-1), [name.id, 'habitat.library.shortcode']);
    name.value = 'bell';
    await submit.listeners.click[0]();
    assert.match(validation.at(-1)[1], /too_large 384/);
    bulk.files = Array(51).fill(file.files[0]);
    await bulk.listeners.change[0]();
    assert.deepEqual(validation.at(-1), [bulk.id, 'habitat.library.batch']);
  });
}

test('a newer sticker library wins over an older read and a failed read offers its own retry', async () => {
  const { app, add, globals } = manager('sticker');
  const list = add('stickers-list');
  globals.HabitatSurface = { deadline: () => ({ clear() {} }), line: (key, retry) => {
    const node = globals.document.createElement('p');
    node.textContent = key;
    node.retry = retry;
    return node;
  } };
  let resolveFirst;
  globals.fetch = () => new Promise(resolve => { resolveFirst = resolve; });
  const pending = app._loadStickers();
  globals.fetch = async () => ({ ok: false });
  await app._loadStickers();
  resolveFirst({ ok: true, json: async () => ({ stickers: [] }) });
  await pending;
  assert.equal(list.firstChild.textContent, 'surface.stickers_failed');
  globals.fetch = async () => ({ ok: true, json: async () => ({ stickers: [{ name: 'hello', pack_name: '__proto__', url: '/a' }] }) });
  app._escapeHtml = value => value;
  await list.firstChild.retry();
  assert.match(list.innerHTML, /library-pack-name">__proto__</);
  assert.match(list.innerHTML, /:hello:/);
  assert.match(list.innerHTML, /data-habitat-mark="trash"/);
});

test('the manager previews a sound locally in a call at its configured volume', () => {
  const { app, globals } = manager('sound');
  let previews = 0;
  let roomPlays = 0;
  globals.Audio = class {
    constructor(url) { assert.equal(url, '/bell'); }
    play() { assert.equal(this.volume, .125); previews++; return Promise.resolve(); }
  };
  Object.assign(app, { _soundboardLevel: () => .5, notifications: { volume: .5 },
    voice: { inVoice: true, playSoundToVC() { roomPlays++; return true; } } });
  app._playSoundFile('/bell', true);
  assert.deepEqual([previews, roomPlays], [1, 0]);
  app._playSoundFile('/bell');
  assert.deepEqual([previews, roomPlays], [1, 1]);
});

test('all manager file inputs have labels and requirements in every catalog', () => {
  const html = read('public/app.html');
  for (const kind of ['emoji', 'sticker', 'sound']) {
    assert.match(html, new RegExp('<label><span data-i18n="habitat.library.file">File</span><input type="file" aria-describedby="' + kind + '-requirements" id="' + kind + '-file-input"'));
  }
  const keys = [...new Set([...html.matchAll(/data-i18n(?:-aria-label)?="habitat\.library\.(\w+)"/g)].map(m => m[1]))];
  const en = JSON.parse(read('public/locales/en.json')).habitat.library;
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales')).filter(name => name.endsWith('.json'))) {
    const strings = JSON.parse(read('public/locales/' + file)).habitat.library;
    for (const key of [...keys, 'limit', 'batch']) {
      assert.ok(strings[key], file + ' ' + key);
      if (file !== 'tr.json') assert.equal(strings[key], en[key]);
    }
    assert.match(strings.limit, /{{max}}/);
  }
});

test('a missing sound name or oversized sound is reported at its upload field', async () => {
  const { app, add, globals, document, validation } = manager('sound');
  const submit = add('sound-upload-btn', 'button');
  const file = add('sound-file-input', 'input');
  const name = add('sound-name-input', 'input');
  globals.window = {};
  globals.localStorage = { getItem() { return null; }, removeItem() {} };
  document.querySelectorAll = () => [];
  Object.assign(app, { serverSettings: { max_sound_kb: 768 }, _loadUserSoundPrefs() {}, _loadCustomSounds() {} });
  app._setupSoundManagement();
  file.files = [{ size: 768 * 1024 + 1 }];
  await submit.listeners.click[0]();
  assert.deepEqual(validation.pop(), [name.id, 'media_runtime.sound.enter_name']);
  name.value = 'Door chime';
  await submit.listeners.click[0]();
  assert.deepEqual(validation.pop(), [file.id, 'media_runtime.sound.too_large 768 KB']);
});

test('sound rename keeps a rejected draft editable and Escape restores the name and focus', async () => {
  const { app, add, globals, validation, document } = manager('sound');
  const list = add('custom-sounds-list');
  const row = document.createElement('div');
  const name = document.createElement('span');
  name.className = 'custom-sound-name';
  name.textContent = 'Bell';
  const rename = document.createElement('button');
  rename.className = 'sound-rename-btn';
  rename.dataset.name = 'Bell';
  rename.closest = () => row;
  list.append(row);
  row.append(name, rename);
  name.replaceWith = el => {
    row.insertBefore(el, name);
    row.removeChild(name);
    el.isConnected = true;
    el.replaceWith = original => { row.insertBefore(original, el); el.remove(); };
  };
  globals.fetch = async () => ({ ok: false, json: async () => ({ error: 'Name already taken' }) });
  app._escapeHtml = v => v;
  app._renderSoundList([{ name: 'Bell', url: '/bell' }]);
  rename.dispatch('click');
  const input = row.querySelector('input');
  input.value = 'Door';
  await input.listeners.blur[0]();
  assert.deepEqual(validation.pop(), [input.id, 'Name already taken']);
  assert.equal(input.readOnly, false);
  input.dispatch('keydown', { key: 'Escape' });
  assert.equal(row.querySelector('.custom-sound-name'), name);
  assert.equal(document.activeElement, rename);
});
