/**
 * Visual audit 2, S2: one tab holds an account's call.
 *
 * The server rebinds a member's voice slot to whichever socket last sent
 * voice-rejoin and does not tell the tab it replaced. A second tab of the
 * same account that still believed it was in the call took the slot back
 * after the first tab pressed Disconnect, so everyone else kept seeing a
 * member who had left. A tab that starts a call now ends the account's
 * other calls in this browser.
 *
 *   node --test test/habitatVoiceOwner.test.js
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const VOICE_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public/js/voice.js'), 'utf8');

const track = kind => {
  const t = { kind, readyState: 'live', enabled: true, stop: () => { t.readyState = 'ended'; }, addEventListener() {} };
  return t;
};
const stream = tracks => ({ getTracks: () => tracks, getAudioTracks: () => tracks.filter(t => t.kind === 'audio'), getVideoTracks: () => [] });
const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setTargetAtTime() {} }, frequencyBinCount: 8, getByteFrequencyData() {} });

// One browser: every BroadcastChannel of the same name hears the others, not itself.
function browser() {
  const channels = new Set();
  class FakeBroadcastChannel {
    constructor(name) { this.name = name; this.onmessage = null; channels.add(this); }
    postMessage(data) {
      for (const other of channels) {
        if (other !== this && other.name === this.name) other.onmessage?.({ data: structuredClone(data) });
      }
    }
    close() { channels.delete(this); }
  }
  return FakeBroadcastChannel;
}

const made = [];
test.afterEach(() => made.splice(0).forEach(v => v.leave()));

function tab(BroadcastChannel, userId) {
  class AudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = node(); }
    addEventListener() {}
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createMediaStreamSource() { return node(); }
    createAnalyser() { return node(); }
    createGain() { return node(); }
    createMediaStreamDestination() { return Object.assign(node(), { stream: stream([track('audio')]) }); }
  }
  const mics = [];
  const context = vm.createContext({
    module: { exports: {} },
    navigator: { userAgent: '', platform: '', maxTouchPoints: 0, mediaDevices: {
      getUserMedia: async () => { const t = track('audio'); mics.push(t); return stream([t]); },
      enumerateDevices: async () => [], addEventListener() {}
    } },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    window: { AudioContext, addEventListener() {} },
    BroadcastChannel,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    console: { log() {}, warn() {}, error() {} },
    AudioContext,
    MediaStream: function MediaStream(t) { return stream(t || []); },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Promise, structuredClone
  });
  vm.runInContext(`${VOICE_SOURCE}\nmodule.exports = VoiceManager;`, context, { filename: 'voice.js' });
  const sent = [];
  const voice = new context.module.exports({ connected: true, on() {}, emit: (event, data) => sent.push([event, data]) });
  voice.localUserId = userId;
  voice._fetchIceServers = async () => {};
  voice._ensureStunProbed = () => {};
  voice._initRNNoise = async () => {};
  voice.getRelayClientInfo = () => ({});
  const kicked = [];
  voice.onVoiceKicked = (code, reason) => kicked.push([code, reason]);
  made.push(voice);
  return { voice, sent, kicked, mics };
}

test('joining a call in one tab ends the same account\'s call in another tab', async () => {
  const BroadcastChannel = browser();
  const stale = tab(BroadcastChannel, 1);
  const active = tab(BroadcastChannel, 1);
  await stale.voice.join('aaaaaaaa');
  assert.equal(stale.voice.inVoice, true);

  await active.voice.join('aaaaaaaa');
  assert.equal(active.voice.inVoice, true);
  assert.equal(stale.voice.inVoice, false, 'the older tab no longer believes it is in the call');
  assert.equal(stale.voice.currentChannel, null);
  assert.equal(stale.mics.filter(t => t.readyState === 'live').length, 0, 'and its microphone is released');
  assert.deepEqual(stale.kicked, [['aaaaaaaa', null]], 'its interface is told, as for a join from another client');
  // With nothing to repair, the older tab has no reason to send voice-rejoin later.
  assert.equal(stale.voice.reassertSessionIfLive(), false);
  assert.equal(active.kicked.length, 0, 'the tab that joined keeps its call');
});

test('an interrupted call waiting to resume is dropped when another tab starts one', async () => {
  const BroadcastChannel = browser();
  const stale = tab(BroadcastChannel, 1);
  const active = tab(BroadcastChannel, 1);
  await stale.voice.join('aaaaaaaa');
  stale.voice._softLeave();
  assert.equal(stale.voice._softLeftChannel, 'aaaaaaaa');

  await active.voice.join('bbbbbbbb');
  assert.equal(stale.voice._softLeftChannel, null, 'the reconnect handler has nothing to resume');
  assert.deepEqual(stale.kicked, [['aaaaaaaa', null]]);
});

test('another account, or a tab not in a call, is left alone', async () => {
  const BroadcastChannel = browser();
  const other = tab(BroadcastChannel, 2);
  const idle = tab(BroadcastChannel, 1);
  const active = tab(BroadcastChannel, 1);
  await other.voice.join('aaaaaaaa');
  await active.voice.join('aaaaaaaa');
  assert.equal(other.voice.inVoice, true);
  assert.equal(other.kicked.length, 0);
  assert.equal(idle.kicked.length, 0);
  assert.equal(idle.sent.length, 0, 'an idle tab sends nothing to the server');
});

test('without BroadcastChannel a tab still joins on its own', async () => {
  const solo = tab(undefined, 1);
  assert.equal(await solo.voice.join('aaaaaaaa'), true);
  assert.equal(solo.voice.inVoice, true);
});

test('every join and rejoin names its tab in a form the server accepts, so other devices can be told apart', () => {
  const one = tab(browser(), 1);
  const two = tab(browser(), 1);
  delete one.voice.getRelayClientInfo;
  delete two.voice.getRelayClientInfo;
  const info = one.voice.getRelayClientInfo();
  assert.equal(info.tab, one.voice._voiceTab);
  assert.match(info.tab, /^[a-z0-9]{1,32}$/i, 'the pattern voiceTabOf in src/socketHandlers/voice.js accepts');
  assert.notEqual(two.voice.getRelayClientInfo().tab, info.tab);
});
