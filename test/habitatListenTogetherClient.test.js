'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Listen Together brings back a minimized player before it offers to share another song', () => {
  // Haven's "music playing" button has no slot in the Habitat header, so a minimized player had no way back.
  const panel = { style: { display: 'none' } };
  const context = vm.createContext({ module: { exports: {} }, document: { getElementById: id => id === 'music-panel' ? panel : null }, t: k => k, console });
  const methods = vm.runInContext(read('public/js/modules/app-music.js').replace('export default', 'module.exports ='), context);
  const app = { ...methods, _musicActive: true, _musicPip: null, _removeMusicIndicator() {} };
  assert.equal(app._revealMusicPlayer(), true);
  assert.equal(panel.style.display, 'flex');
  assert.equal(app._revealMusicPlayer(), false, 'a visible player leaves the button to open the share dialog');
  panel.style.display = 'none';
  app._musicActive = false;
  assert.equal(app._revealMusicPlayer(), false, 'nothing playing: share dialog');
  assert.match(read('public/js/modules/app-voice-controls.js'), /if \(!this\._revealMusicPlayer\?\.\(\)\) this\._openMusicModal\(e\.isTrusted \? e\.currentTarget : document\.activeElement\);/);
});

test('moving to another voice room closes the old room\'s player', () => {
  // The new room sends its own track on join; the old one kept playing for the person who moved.
  const voice = read('public/js/modules/app-voice.js');
  const join = voice.slice(voice.indexOf('async _joinVoice('), voice.indexOf('success = await this.voice.join(joinedCode);'));
  assert.match(join, /if \(this\.voice\?\.inVoice && this\.voice\.currentChannel !== joinedCode\) this\._hideMusicPanel\?\.\(\);/);
});

function methods(file, globals) {
  return vm.runInNewContext(read('public/js/modules/' + file).replace('export default', 'module.exports ='),
    { module: {}, console, t: key => key, ...globals });
}

test('the player stays mounted outside both switchable conversation surfaces', () => {
  const { parseHtml } = require('./fakeDom');
  function parentOf(nodes, id, parent = null) {
    for (const node of nodes) {
      if (node.attrs?.id === id) return parent;
      const found = parentOf(node.children || [], id, node);
      if (found) return found;
    }
  }
  const tree = parseHtml(read('public/app.html'));
  const shell = parentOf(tree, 'message-area');
  assert.ok(shell);
  assert.equal(parentOf(tree, 'no-channel-msg'), shell);
  assert.equal(parentOf(tree, 'music-panel'), shell);
});

test('F5 offers the previous listening room even when the last conversation was different', () => {
  const values = new Map();
  const button = { hidden: true };
  const globals = {
    document: { getElementById: () => button },
    performance: { getEntriesByType: () => [{ type: 'reload' }] },
    sessionStorage: { setItem: (k, v) => values.set(k, v), getItem: k => values.get(k), removeItem: k => values.delete(k) }
  };
  const account = { user: { id: 17 }, channels: [{ id: 3, code: 'room', name: 'Lounge' }] };
  const before = { ...methods('app-music.js', globals), ...account, _musicActive: true };
  before._rememberListeningRoom('room');
  const joins = [];
  const after = { ...methods('app-music.js', globals), ...account, currentChannel: 'text', _joinVoice: code => joins.push(code) };
  after._restoreListeningRoom();
  assert.equal(button.hidden, false);
  button.onclick();
  assert.deepEqual(joins, ['room']);
  assert.equal(after.currentChannel, 'text');
  assert.equal(values.size, 0);
});

test('both same-socket and grace-period rejoins deliver the track and queue, including a missed stop', () => {
  const register = require('../src/socketHandlers/voice');
  const code = 'abcd1234';
  for (const grace of [false, true]) {
    const sent = new Map();
    const handlers = new Map();
    const socket = { id: 'new', user: { id: 1, isAdmin: true }, join() {},
      on: (name, fn) => handlers.set(name, fn), emit: (name, value) => sent.set(name, value) };
    const io = { to() { return this; }, emit() {} };
    const state = {
      voiceUsers: new Map([[code, new Map([[1, { id: 1, socketId: grace ? 'old' : 'new', tab: 'same' }]])]]),
      activeMusic: new Map([[code, { id: 'track', title: 'First' }]]),
      pendingVoiceLeave: new Map(), voiceLastActivity: new Map(), activeScreenSharers: new Map()
    };
    if (grace) state.pendingVoiceLeave.set('1:' + code, {});
    register(socket, { io, state, db: { prepare: () => ({ get: () => ({ id: 1 }) }) },
      broadcastVoiceUsers() {}, getMusicQueuePayload: () => ({ channelCode: code, queue: ['Second'] }),
      getActiveMusicSyncState: () => ({ positionSeconds: 45, isPlaying: true }) });
    handlers.get('voice-rejoin')({ code, tab: 'same', musicState: true });
    assert.equal(sent.get('music-shared').syncState.positionSeconds, 45);
    assert.equal(sent.get('music-shared').snapshot, true);
    assert.deepEqual(sent.get('music-queue-update').queue, ['Second']);
    state.activeMusic.clear();
    handlers.get('voice-rejoin')({ code, tab: 'same', musicState: true });
    assert.equal(sent.get('music-queue-update').activeTrackId, null);
  }
});

test('a remote share starts while hidden and the next track uses the same YouTube frame', () => {
  const nodes = new Map();
  const cover = { querySelector() {}, append() {} };
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { style: {}, dataset: {}, setAttribute() {}, querySelector: () => cover });
    return nodes.get(id);
  };
  const document = { visibilityState: 'hidden', hidden: true, getElementById: node, createElement: () => ({}) };
  const globals = { document, location: { origin: 'https://example.test' }, localStorage: { getItem: () => null } };
  const calls = [];
  let ready;
  const yt = { setVolume() {}, seekTo() {}, playVideo: () => calls.push('play'), loadVideoById: opt => calls.push(opt.videoId) };
  const YT = { Player: function (_frame, options) { ready = () => options.events.onReady({ target: yt }); return yt; } };
  const app = { ...methods('app-music.js', { ...globals, YT, window: { YT } }),
    voice: { inVoice: true, currentChannel: 'room' }, currentChannel: 'text',
    _isMusicFileUrl: () => false, _musicApiPlayer() { return this._musicYTPlayer; },
    _stopMusicFilePlayer() {}, _syncMusicMembership() {}, _removeMusicIndicator() {}, _setMusicActivityHint() {},
    _startMusicTimeTracking() {}, _syncMusicMediaKeys() {}, _applyMusicControlPermissions() {}, _showToast() {} };
  const share = id => ({ channelCode: 'room', trackId: id, url: 'https://youtu.be/' + id,
    syncState: { isPlaying: true, positionSeconds: 0 } });
  app._handleMusicShared(share('abcdefghijk'));
  const markup = node('music-embed-container').innerHTML;
  assert.match(markup, /loading="eager"/);
  ready();
  assert.deepEqual(calls, ['play']);
  app.currentChannel = 'room';
  app._handleMusicShared({ ...share('abcdefghijk'), snapshot: true });
  app.currentChannel = 'text';
  app._handleMusicShared(share('12345678901'));
  assert.equal(calls.at(-1), '12345678901');
  assert.equal(node('music-embed-container').innerHTML, markup);
  assert.equal(node('music-panel').style.display, 'flex');
  assert.equal(app.currentChannel, 'text');
});

test('the voice reconciler leaves the connected bar alone while browsing another joinable channel', () => {
  const nodes = { 'voice-join-btn': { style: { display: 'inline-flex' } }, 'voice-bar': { style: { display: 'flex' } } };
  const app = { ...methods('app-voice.js', { document: { getElementById: id => nodes[id] } }),
    currentChannel: 'text', voice: { inVoice: true, currentChannel: 'room', reassertSessionIfLive: () => false },
    _voiceJoinAvailable: () => true, _updateVoiceButtons: () => assert.fail('consistent chrome was repainted') };
  app._reconcileVoiceUi();
  app.currentChannel = 'room';
  nodes['voice-join-btn'].style.display = 'none';
  app._reconcileVoiceUi();
});

test('a delayed YouTube API callback attaches only the latest frame while hidden', () => {
  const nodes = new Map([['music-volume-slider', { value: '65' }]]);
  const document = { hidden: true, createElement: () => ({}), getElementById: id => nodes.get(id),
    head: { appendChild: script => nodes.set(script.id, script) } };
  const window = {};
  const calls = [];
  const app = { ...methods('app-music.js', { document, window }), _createYTPlayer: (...args) => calls.push(args) };
  const old = { isConnected: true };
  const current = { isConnected: true };
  app._initYouTubePlayer(old, 70);
  old.isConnected = false;
  app._initYouTubePlayer(current, 65);
  window.onYouTubeIframeAPIReady();
  assert.deepEqual(calls, [[current, 65]]);
});
