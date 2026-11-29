'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const load = (file, globals) => {
  const context = vm.createContext({ module: { exports: {} }, ...globals });
  return vm.runInContext(read(file).replace('export default', 'module.exports ='), context);
};

test('during a call the tab icon carries your mute or deafen state, and the title stays plain', () => {
  // Members check their own state from another tab; the owner wanted the icon, not words, in the tab.
  const doc = { title: '', getElementById: () => null };
  const methods = load('public/js/modules/app-channel-unread.js', {
    document: doc, localStorage: { getItem: () => null }, t: key => key, window: {}, console,
  });
  const states = [];
  let themeIcons = true;
  const app = { ...methods, channels: [], unreadCounts: {}, serverSettings: {}, _closedDmCodes: () => new Set(),
    _applyCallFavicon: state => { states.push(state); return themeIcons; },
    voice: { inVoice: true, isMuted: true, isDeafened: false } };
  app._updateTabTitle();
  assert.equal(doc.title, 'Habitat');
  app.voice.isDeafened = true;
  app._updateTabTitle();
  app.voice.inVoice = false;
  app._updateTabTitle();
  assert.deepEqual(states, ['muted', 'deafened', ''], 'deafen names the stronger state; a pre-call preference is not a call state');
  themeIcons = false;
  app.voice.inVoice = true;
  app._updateTabTitle();
  assert.equal(doc.title, '🔇 Habitat', 'without the theme icons a plain mark stands in, still without words');
  const branding = read('public/js/modules/app-branding.js');
  assert.match(branding, /'--hb-icon-voice-off' : '--hb-icon-mic-off'/);
  assert.match(read('public/js/modules/app-voice.js'), /_updateVoiceBar\(\) \{\n[^\n]*\n\s*this\._updateTabTitle\?\.\(\);/);
});

test('hiding your own shared screen detaches its preview, and showing it reattaches the live stream', () => {
  // A hidden <video> keeps drawing its stream; the sharer hides the preview to save their own machine.
  const live = { active: true };
  const video = { srcObject: live, play: () => Promise.resolve() };
  const tile = { id: 'screen-tile-7', style: {}, dataset: {}, classList: { contains: c => c === 'screen-share-tile' }, querySelector: s => s === 'video' ? video : null };
  const methods = load('public/js/modules/app-stream-tiles.js', {
    document: { getElementById: id => id === tile.id ? tile : null, querySelector: () => null }, t: k => k, window: {}, console, clearTimeout,
  });
  const app = { ...methods, user: { id: 7 }, voice: { inVoice: true, setStreamVolume() {} }, socket: { emit() { throw new Error('own share must not unwatch'); } },
    _stopStreamStallWatchdog() {}, _updateHiddenStreamsBar() {}, _updateScreenShareVisibility() {}, _startScreenPlaybackRecovery() {} };
  app._hideStreamTile(tile, 7, 'You', true);
  assert.equal(video.srcObject, null);
  app._showStreamTile(tile.id, 7);
  assert.equal(video.srcObject, live);
  app._hideStreamTile(tile, 7, 'You', false);
  live.active = false;
  app._showStreamTile(tile.id, 7);
  assert.equal(video.srcObject, null, 'a share that ended while hidden is not brought back');
});

test('private text channels and voice rooms keep their kind icon with a corner lock', () => {
  // A plain lock hid whether a private channel was for text or for voice.
  const theme = read('themes/habitat-grafit.theme.css');
  const { lockedSvg } = require('../scripts/habitat-icons.js');
  assert.match(lockedSvg('hash'), /mask='url\(#cut\)'/);
  assert.match(theme, /\.private-channel:not\(\.sub-channel-item, \.dm-item\) > \.channel-hash \{[^}]*var\(--hb-icon-hash-locked\)/);
  assert.match(theme, /\.private-channel\[data-habitat-voice-room\]:not\(\.sub-channel-item, \.dm-item\) > \.channel-hash \{[^}]*var\(--hb-icon-voice-locked\)/);
  assert.match(theme, /--hb-icon-voice-locked: url\(/);
});
