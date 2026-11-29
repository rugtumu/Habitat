'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function harness(moduleName) {
  const doc = makeDocument();
  const context = {
    document: doc, module: {}, localStorage: new Map(), console,
    t: (key, args) => key === 'habitat.queuePosition' ? `Position ${args.current} of ${args.total}` : args?.name ? key + ' ' + args.name : key,
    AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
  };
  context.localStorage.setItem = context.localStorage.set;
  context.localStorage.getItem = context.localStorage.get;
  vm.runInNewContext(read('public/js/modules/app-' + moduleName + '.js')
    .replace('export default', 'module.exports ='), context);
  function append(id, tag = 'div') {
    const el = doc.createElement(tag);
    el.id = id;
    doc.body.append(el);
    el.contains = node => node === el || el.querySelectorAll('*').includes(node);
    Object.defineProperty(el, 'innerHTML', {
      set(html) {
        function build(node) {
          if (node.text !== undefined) return doc.createTextNode(node.text);
          const child = doc.createElement(node.tag);
          for (const [key, value] of Object.entries(node.attrs)) child.setAttribute(key, value);
          child.append(...node.children.map(build));
          return child;
        }
        el.replaceChildren(...parseHtml(html).map(build));
      },
    });
    return el;
  }
  return { app: context.module.exports, append, doc, context };
}

test('favorites precede the saved order, survive search, and have a separate native control', () => {
  const { app, append, context } = harness('sounds');
  const grid = append('soundboard-grid');
  const search = append('soundboard-search', 'input');
  Object.assign(app, {
    customSounds: ['C', 'Bee', 'Sea', 'Secret'].map(name => ({ name, url: '/' + name })),
    _soundPrefs: { Sea: { customOrder: 0 }, Secret: { hidden: true } }, _soundHotkeys: {},
    _favoriteSounds: new Set(['Bee']), _favoriteSoundsKey: 'user1', _playingSounds: new Map(),
    _escapeHtml: s => s, _playSoundFile: (...args) => { app.lastPlayed = args; },
  });
  const names = () => grid.querySelectorAll('.soundboard-btn').map(tile => tile.dataset.name);
  app._renderSoundboard();
  assert.deepEqual(names(), ['Bee', 'Sea', 'C']);
  const tile = grid.querySelectorAll('.soundboard-btn')[1];
  assert.deepEqual(tile.querySelectorAll('button').map(b => b.className), ['sb-play', 'sb-favorite', 'sb-preview', 'sb-hide-btn', 'sb-hotkey-set']);
  assert.ok(tile.querySelectorAll('button').every(b => !b.querySelector('button')));
  assert.equal(tile.querySelector('.sb-play').getAttribute('title'), 'Sea');
  assert.match(tile.querySelector('.sb-play').getAttribute('aria-description'), /soundMove/);
  tile.querySelector('.sb-play').dispatch('click');
  assert.deepEqual(app.lastPlayed, ['/Sea']);
  tile.querySelector('.sb-preview').onclick();
  assert.deepEqual(app.lastPlayed, ['/Sea', true]);
  tile.querySelector('.sb-favorite').onclick();
  assert.deepEqual(names(), ['Sea', 'Bee', 'C']);
  assert.deepEqual(JSON.parse(context.localStorage.get('user1')), ['Bee', 'Sea']);
  const dock = append('sb-sidebar-grid');
  app._renderSoundboardSidebar();
  assert.deepEqual(dock.querySelectorAll('.soundboard-btn').map(row => row.dataset.name), names());
  assert.equal(dock.querySelector('.sb-favorite').getAttribute('aria-pressed'), 'true');
  search.value = 'ee';
  app._renderSoundboard();
  assert.deepEqual(names(), ['Bee']);
  search.value = 'missing';
  app._renderSoundboard();
  assert.equal(grid.querySelector('[role="status"]').textContent, 'media_runtime.sound.no_matches');
});

test('the stage search stays independent and counts matches in the three sound groups', () => {
  const { app, append } = harness('sounds');
  const modal = append('soundboard-grid');
  const stage = append('sb-call-grid');
  append('soundboard-search', 'input').value = 'Door';
  append('sb-call-search', 'input').value = '';
  Object.assign(app, { customSounds: ['Bell', 'Door', 'Clap'].map(name => ({ name, url: '/' + name, builtin: name === 'Clap' })),
    _soundPrefs: {}, _soundHotkeys: {}, _playingSounds: new Map(), _favoriteSounds: new Set(['Bell']),
    _escapeHtml: s => s, voice: { inVoice: true, currentChannel: 'quiet' }, channels: [{ code: 'quiet', soundboard_enabled: 0 }] });
  app._renderSoundboard();
  assert.deepEqual(modal.querySelectorAll('h4').map(el => el.textContent), ['habitat.serverSounds 1']);
  assert.deepEqual(stage.querySelectorAll('h4').map(el => el.textContent),
    ['emoji.categories.favorites 1', 'habitat.serverSounds 1', 'modals.sound_manager.group_builtin 1']);
  assert.ok(stage.querySelector('.sb-play').hasAttribute('disabled'));
  assert.ok(!stage.querySelector('.sb-preview').hasAttribute('disabled'));
});

test('Alt and an arrow reorder the focused tile only within its favorites group', async () => {
  const { app, append } = harness('sounds');
  const grid = append('soundboard-grid');
  Object.assign(app, { customSounds: ['a', 'b', 'c'].map(name => ({ name, url: '/' + name })),
    _soundPrefs: {}, _soundHotkeys: {}, _playingSounds: new Map(), _favoriteSounds: new Set(['a']),
    _escapeHtml: s => s, _saveUserSoundPrefs: async () => {} });
  app._renderSoundboard();
  const play = grid.querySelectorAll('.sb-play')[1];
  const move = key => play.listeners.keydown[0]({ key, altKey: true, preventDefault() {} });
  await move('ArrowUp');
  assert.deepEqual(Object.keys(app._soundPrefs), []);
  await move('ArrowDown');
  assert.deepEqual(grid.querySelectorAll('.soundboard-btn').map(tile => tile.dataset.name), ['a', 'c', 'b']);
});

test('overlapping sound sources clear the playing tile only when the final clip ends', () => {
  const { app, doc, append } = harness('sounds');
  const tile = append('tile');
  tile.className = 'soundboard-btn';
  tile.setAttribute('data-url', '/a');
  tile.setAttribute('data-name', 'A');
  const play = doc.createElement('button');
  play.className = 'sb-play';
  tile.append(play);
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector);
  const clips = [];
  Object.assign(app, { notifications: { volume: 1 }, _playingSounds: new Map(), _soundboardLevel: () => 1,
    voice: { inVoice: true, playSoundToVC(url, vol, level, playing) { clips.push(playing); return true; } } });
  app._playSoundFile('/a');
  app._playSoundFile('/a');
  clips.forEach(onPlay => onPlay(1));
  clips[0](-1);
  assert.equal(tile.classList.contains('sb-playing'), true);
  assert.match(play.getAttribute('aria-label'), /soundPlaying A/);
  clips[1](-1);
  assert.equal(tile.classList.contains('sb-playing'), false);
  assert.equal(play.getAttribute('aria-label'), 'habitat.playSound A');
});

test('sound read failures keep Retry in the panel and a successful retry clears the error', async () => {
  const { app, append, context } = harness('sounds');
  const list = append('custom-sounds-list');
  context.fetch = async () => ({ ok: false, status: 503 });
  context.console = { warn() {} };
  app._updateSoundSelects = () => {};
  await app._loadCustomSounds();
  assert.equal(list.querySelector('[role="status"]').textContent, 'habitat.soundsFailed');
  assert.ok(list.querySelector('button'));
  context.fetch = async () => ({ ok: true, json: async () => ({ sounds: [] }) });
  await list.querySelector('button').onclick();
  assert.equal(list.querySelector('button'), null);
  assert.equal(list.textContent, 'modals.sound_manager.no_custom_sounds');
});

test('leaving listening preserves the latest room track and sync updates for a local rejoin', () => {
  const { app, append } = harness('music');
  const button = append('music-membership', 'button');
  Object.assign(app, {
    voice: { inVoice: true, currentChannel: 'room' }, currentChannel: 'room',
    _listeningTrack: { channelCode: 'room', title: 'First' },
    _stopMusicTimeTracking() {}, _stopMusicFilePlayer() {}, _removeMusicIndicator() {}, _syncMusicMediaKeys() {},
    _getMusicEmbed: () => 'embed',
  });
  app._syncMusicMembership();
  assert.equal(button.textContent, 'habitat.leaveListening');
  button.onclick();
  assert.equal(button.textContent, 'habitat.joinListening');
  app._handleMusicShared({ title: 'Second', channelCode: 'room' });
  app._handleMusicControl({ action: 'pause', syncState: { isPlaying: false } });
  app._handleMusicSeek({ syncState: { isPlaying: false, positionSeconds: 45 } });
  let resumed;
  app._handleMusicShared = data => { resumed = data; };
  button.onclick();
  assert.equal(resumed.title, 'Second');
  assert.equal(resumed.syncState.positionSeconds, 45);
  assert.equal(resumed.syncState.isPlaying, false);
  app._hideMusicPanel();
  assert.equal(button.hidden, true);
  assert.equal(app._listeningTrack, null);
});

test('queue position keys reuse the permission-gated room reorder event', () => {
  const { app, append } = harness('music');
  const body = append('music-queue-body');
  const summary = append('music-queue-summary');
  const table = append('table');
  const wrap = append('wrap');
  body.closest = () => table;
  table.closest = () => wrap;
  const sent = [];
  Object.assign(app, { _musicQueue: ['a', 'b', 'c'].map(id => ({ id, title: id, artist: 'Quartet', duration: '3:45', url: 'https://youtu.be/abcdefghijk' })), _escapeHtml: s => s,
    user: { isAdmin: true }, voice: { currentChannel: 'room' }, socket: { emit: (...args) => sent.push(args) } });
  app._renderMusicQueueModal();
  assert.equal(summary.textContent, '3');
  assert.equal(body.querySelector('.music-queue-art').querySelector('img').getAttribute('src'), 'https://i.ytimg.com/vi/abcdefghijk/default.jpg');
  assert.equal(body.querySelector('.music-queue-requestor').textContent, 'Quartet');
  assert.equal(body.querySelector('.music-queue-duration').textContent, '3:45');
  const grip = body.querySelector('[role="slider"]');
  assert.equal(grip.getAttribute('aria-valuetext'), 'Position 1 of 3');
  grip.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(sent.length, 0);
  grip.dispatch('keydown', { key: 'End' });
  assert.equal(sent[0][0], 'music-queue-reorder');
  assert.deepEqual(Array.from(sent[0][1].entryIds), ['b', 'c', 'a']);
  app.user.isAdmin = false;
  app._hasPerm = () => false;
  app._renderMusicQueueModal();
  assert.equal(body.querySelector('[role="slider"]'), null);
});

test('both palettes share three modal columns at desktop widths and three columns in the stage picker', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import[^;]+habitat-grafit\.theme\.css/);
  const grid = css.match(/\.sb-pills \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, ([.\d]+)rem\), 1fr\)\); gap: ([.\d]+)rem/);
  assert.ok(grid);
  assert.match(css, /#sb-call-grid \.sb-pills \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 768px\) \{\s*#sb-call-picker \{\s*inset: auto 0 0/);
  for (const [width, expected] of [[1440, 3], [800, 3], [430, 2], [390, 2], [375, 2]]) {
    const content = Math.min(width, 640) - (width > 768 ? 48 : 32) - 2;
    const gap = Number(grid[2]) * 16;
    assert.equal(Math.floor((content + gap) / (Number(grid[1]) * 16 + gap)), expected);
  }
});

test('the call picker traverses short rows and returns focus to More on Escape', () => {
  const { doc, append } = harness('sounds');
  const button = append('more', 'button');
  button.isConnected = true;
  const window = { t: key => key, addEventListener() {}, removeEventListener() {}, app: { _renderSoundboard() {} } };
  const context = { document: doc, window, module: {}, ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ direction: 'ltr' }) };
  vm.runInNewContext(read('plugins/HabitatLayout.plugin.js'), context);
  const layout = new context.module.exports();
  layout._text = key => key;
  layout._phone = { matches: true };
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    if (tag === 'dialog') {
      el.showModal = () => { el.open = true; };
      el.close = () => { el.open = false; el.dispatch('close'); };
    }
    return el;
  };
  layout._openCallSoundboard(button);
  const picker = doc.getElementById('sb-call-picker');
  assert.equal(doc.activeElement, picker);
  const grid = doc.getElementById('sb-call-grid');
  const plays = [[0, 0], [50, 0], [0, 60]].map(([left, top]) => {
    const play = doc.createElement('button');
    play.getBoundingClientRect = () => ({ left, top });
    grid.append(play);
    return play;
  });
  grid.querySelectorAll = selector => selector === '.sb-play:enabled' ? plays : [];
  const key = value => picker.dispatch('keydown', { key: value, target: doc.activeElement });
  key('ArrowDown');
  assert.equal(doc.activeElement, plays[0]);
  key('ArrowRight');
  assert.equal(doc.activeElement, plays[1]);
  key('ArrowDown');
  assert.equal(doc.activeElement, plays[2]);
  key('Escape');
  assert.equal(doc.activeElement, button);
  assert.equal(doc.getElementById('sb-call-picker'), null);
});
