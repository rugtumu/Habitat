'use strict';

// Deafen silences every sound a call can make: voices (mixer and element),
// screen audio, the voice bot, your own soundboard clip, notification and
// join/leave cues, and Listen Together. Paths that start after deafening are
// silent too, and undeafen restores each person's own volume and mute.
// Everything is faked: no media stream is ever created.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const VOICE_SOURCE = read('public/js/voice.js');

class FakeAudio {
  constructor(src = '') {
    this.src = src;
    this.id = '';
    this.volume = 1;
    this.muted = false;
    this.paused = true;
    this.readyState = 1;
    this.duration = 5;
    this.dataset = {};
    this.srcObject = null;
  }
  addEventListener() {}
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  remove() { this._doc?.elements.delete(this.id); }
  removeAttribute() {}
  load() {}
}

function fakeDocument() {
  const doc = {
    elements: new Map(),
    getElementById(id) {
      if (id === 'audio-container') {
        return { appendChild(el) { el._doc = doc; doc.elements.set(el.id, el); } };
      }
      return doc.elements.get(id) || null;
    },
    createElement() { return new FakeAudio(); },
    querySelectorAll(selector) {
      const all = [...doc.elements.values()];
      if (selector === '#audio-container audio') return all;
      if (selector.includes('voice-audio-screen-')) return all.filter(el => el.id.startsWith('voice-audio-screen-'));
      if (selector.includes('voice-audio-')) return all.filter(el => el.id.startsWith('voice-audio-'));
      return [];
    },
  };
  return doc;
}

function fakeNode(ctx, kind) {
  const node = { kind, gain: { value: 1 }, connected: [], connect(to) { this.connected.push(to); }, disconnect() {} };
  ctx.nodes.push(node);
  return node;
}

function fakeAudioContext({ mediaSourceFails = false } = {}) {
  const ctx = {
    nodes: [],
    destination: { kind: 'destination' },
    createMediaStreamSource() { if (mediaSourceFails) throw new Error('no Web Audio'); return fakeNode(ctx, 'source'); },
    createGain() { return fakeNode(ctx, 'gain'); },
    createAnalyser() { const a = fakeNode(ctx, 'analyser'); a.frequencyBinCount = 8; return a; },
    createBufferSource() { const b = fakeNode(ctx, 'buffer'); b.start = () => { b.started = true; }; return b; },
    decodeAudioData() { return Promise.resolve({ duration: 1 }); },
  };
  return ctx;
}

function loadVoice({ storage = {}, ios = false, mediaSourceFails = false } = {}) {
  const document = fakeDocument();
  const context = vm.createContext({
    module: { exports: {} },
    navigator: { userAgent: ios ? 'iPhone' : 'Chrome', platform: '', maxTouchPoints: 0 },
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
      setItem(k, v) { storage[k] = String(v); },
      removeItem(k) { delete storage[k]; },
    },
    document,
    Audio: FakeAudio,
    MediaStream: class { constructor(tracks) { this._tracks = tracks; } getAudioTracks() { return this._tracks; } },
    console: { log() {}, warn() {}, error() {} },
    fetch: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }),
    Uint8Array,
    setTimeout,
    clearTimeout,
    Date,
  });
  vm.runInContext(`${VOICE_SOURCE}\nmodule.exports = VoiceManager;`, context, { filename: 'voice.js' });
  const VoiceManager = context.module.exports;
  const ctx = fakeAudioContext({ mediaSourceFails });
  const analysed = [];
  const voice = Object.assign(Object.create(VoiceManager.prototype), {
    socket: { connected: true, emit() {} },
    inVoice: true,
    currentChannel: 'room',
    isMuted: false,
    isDeafened: false,
    audioCtx: ctx,
    _vcDest: { kind: 'vc' },
    _botAudio: null,
    peers: new Map(),
    gainNodes: new Map(),
    screenGainNodes: new Map(),
    analysers: new Map(),
    _ensureAudioCtx() { return ctx; },
    _voiceOut() { return ctx.destination; },
    _startAnalyser(userId) { analysed.push(userId); },
    _stopAnalyser() {},
  });
  return { voice, document, ctx, storage, analysed };
}

const stream = (id = 't') => {
  const track = { id, kind: 'audio' };
  return { getAudioTracks: () => [track] };
};

test('a voice played through the mixer goes to 0 and returns to its own level', () => {
  const { voice, analysed } = loadVoice({ storage: { haven_voice_volumes: JSON.stringify({ 7: 150, 8: 0 }) } });
  voice._playAudio(7, stream('a'));
  voice._playAudio(8, stream('b'));
  assert.equal(voice.gainNodes.get(7).gain.value, 1.5);
  voice.toggleDeafen();
  assert.equal(voice.gainNodes.get(7).gain.value, 0);
  assert.equal(voice.gainNodes.get(8).gain.value, 0);
  voice.toggleDeafen();
  assert.equal(voice.gainNodes.get(7).gain.value, 1.5);
  assert.equal(voice.gainNodes.get(8).gain.value, 0, 'a member muted on purpose stays muted');
  assert.deepEqual(analysed, [7, 8], 'the speaking rings keep their analyser');
});

test('a voice slider moved while deafened stays silent and is what undeafen restores', () => {
  const { voice } = loadVoice();
  voice._playAudio(7, stream());
  voice.toggleDeafen();
  voice.setVolume(7, 0.4);
  assert.equal(voice.gainNodes.get(7).gain.value, 0);
  voice.setVolume('7', 0); // the per-user Mute action
  voice.toggleDeafen();
  assert.equal(voice.gainNodes.get(7).gain.value, 0);
  voice.setVolume(7, 0.4);
  assert.equal(voice.gainNodes.get(7).gain.value, 0.4);
});

test('someone who joins while you are deafened is silent from the first packet', () => {
  const { voice } = loadVoice();
  voice.toggleDeafen();
  voice._playAudio(9, stream());
  assert.equal(voice.gainNodes.get(9).gain.value, 0);
  voice.toggleDeafen();
  assert.equal(voice.gainNodes.get(9).gain.value, 1);
});

test('on iOS the element is muted, since iOS ignores volume, and keeps its volume', () => {
  const { voice, document } = loadVoice({ ios: true, storage: { haven_voice_volumes: JSON.stringify({ 3: 50 }) } });
  voice._playAudio(3, stream('a'));
  const el = document.getElementById('voice-audio-3');
  assert.equal(el.muted, false);
  voice.toggleDeafen();
  assert.equal(el.muted, true);
  assert.equal(el.volume, 0.5);
  voice.setVolume(3, 0.8);
  assert.equal(el.muted, true, 'a slider does not unmute');
  voice.setVoiceMasterVolume(1);
  assert.equal(el.muted, true, 'the master volume does not unmute');
  voice._playAudio(4, stream('late'));
  assert.equal(document.getElementById('voice-audio-4').muted, true, 'a late joiner is muted');
  voice.toggleDeafen();
  assert.equal(el.muted, false);
  assert.equal(el.volume, 0.5, 'the saved volume times the master, as the master set it');
  assert.equal(document.getElementById('voice-audio-4').muted, false);
});

test('the element fallback (no Web Audio) is gated the same way', () => {
  const { voice, document } = loadVoice({ mediaSourceFails: true });
  voice.toggleDeafen();
  voice._playAudio(5, stream());
  const el = document.getElementById('voice-audio-5');
  assert.equal(el.muted, true);
  assert.equal(el.volume, 1);
  voice.toggleDeafen();
  assert.equal(el.muted, false);
});

test('a mixer-played voice element stays muted after undeafen, so it never doubles', () => {
  const { voice, document } = loadVoice();
  voice._playAudio(6, stream());
  voice.toggleDeafen();
  voice.toggleDeafen();
  assert.equal(document.getElementById('voice-audio-6').muted, true);
});

test('screen audio: a share started while deafened, sliders, tile mute and reopening stay silent', () => {
  const { voice, document } = loadVoice({ storage: { haven_stream_volumes: JSON.stringify({ 2: 60 }) } });
  voice.toggleDeafen();
  voice._playScreenAudio(2, stream('screen'));
  const el = document.getElementById('voice-audio-screen-2');
  assert.equal(el.muted, true, 'a share that starts while deafened is silent');
  voice.setStreamVolume(2, 1); // slider, or _showStreamTile restoring the volume
  assert.equal(el.muted, true);
  voice.toggleDeafen();
  assert.equal(el.muted, false);
  assert.equal(el.volume, 1);
  voice.setStreamVolume(2, 0); // the tile's own mute
  voice.toggleDeafen();
  voice.toggleDeafen();
  assert.equal(el.volume, 0, 'a share muted on its tile stays muted');
});

test('screen audio through the Web Audio mixer keeps deafen through sliders and restores the tile level', () => {
  const { voice, document } = loadVoice({ storage: { screen_audio_webaudio: '1' } });
  voice._playScreenAudio(2, stream('screen'));
  const gain = voice.screenGainNodes.get(2);
  voice.toggleDeafen();
  assert.equal(gain.gain.value, 0);
  voice.setStreamVolume(2, 1.5);
  assert.equal(gain.gain.value, 0, 'the slider does not undo deafen');
  voice.toggleDeafen();
  assert.equal(gain.gain.value, 1.5);
  voice.setStreamVolume(2, 0);
  voice.toggleDeafen();
  voice.toggleDeafen();
  assert.equal(gain.gain.value, 0, 'a muted tile stays muted');
  assert.equal(document.getElementById('voice-audio-screen-2').muted, true);
});

test('a reshare that reuses the element is gated afresh', () => {
  const { voice, document } = loadVoice();
  voice._playScreenAudio(2, stream('one'));
  voice.toggleDeafen();
  voice._playScreenAudio(2, stream('two')); // renegotiation or a new track
  const el = document.getElementById('voice-audio-screen-2');
  assert.equal(el.muted, true);
  voice.toggleDeafen();
  assert.equal(el.muted, false);
});

test('relayed (SFU) tracks take the same paths', () => {
  const { voice, document } = loadVoice({ ios: true });
  voice.toggleDeafen();
  voice._onRelayTrack({ userId: 11, source: 'mic', track: { kind: 'audio' } });
  voice._onRelayTrack({ userId: 11, source: 'screen-audio', track: { kind: 'audio' } });
  assert.equal(document.getElementById('voice-audio-11').muted, true);
  assert.equal(document.getElementById('voice-audio-screen-11').muted, true);
});

test('voice bot audio started while deafened is muted; undeafen restores it', () => {
  const { voice } = loadVoice();
  voice.toggleDeafen();
  assert.equal(voice.playBotAudio({ playbackId: 'p', channelCode: 'room', audioUrl: '/a', offsetMs: 0 }), true);
  const audio = voice._botAudio.audio;
  assert.equal(audio.muted, true);
  assert.equal(audio.volume, 0);
  voice.toggleDeafen();
  assert.equal(audio.muted, false);
  assert.equal(audio.volume, 1);
});

test('your own soundboard clip still reaches the call but not your speakers while deafened', async () => {
  const { voice, ctx } = loadVoice();
  voice.toggleDeafen();
  assert.equal(voice.playSoundToVC('/clip', 0.5, 1), true);
  await new Promise(resolve => setImmediate(resolve));
  const gains = ctx.nodes.filter(n => n.kind === 'gain');
  const toCall = gains.find(g => g.connected.includes(voice._vcDest));
  const toSpeakers = gains.find(g => g.connected.includes(ctx.destination));
  assert.ok(toCall.gain.value > 0);
  assert.equal(toSpeakers.gain.value, 0);
});

test('the gate tells the app, so Listen Together follows', () => {
  const { voice } = loadVoice();
  const seen = [];
  voice.onDeafenChange = (d) => seen.push(d);
  voice.toggleDeafen();
  voice.toggleDeafen();
  assert.deepEqual(seen, [true, false]);
});

function loadNotifications(isDeafened) {
  const played = [];
  const context = vm.createContext({
    window: { app: { voice: { isDeafened } } },
    localStorage: { getItem: () => null, setItem() {} },
    speechSynthesis: { cancel() {}, speak() { played.push('tts'); } },
    SpeechSynthesisUtterance: function Utterance(t) { this.text = t; },
    console,
  });
  vm.runInContext(`${read('public/js/notifications.js')}\nthis.NotificationManager = NotificationManager;`, context);
  const n = new context.NotificationManager();
  n._playTone = function () { played.push('tone'); };
  return { n, played };
}

test('deafened hears no notification, join, leave or stream cue, but its own mute and deafen cues', () => {
  const { n, played } = loadNotifications(true);
  n.play('join');
  n.play('leave');
  n.play('mention', { isMention: true });
  n.play('message', { isDm: true });
  n.playDirect('voice_join');
  n.playDirect('voice_leave');
  n.playDirect('stream_start');
  n.speak('hello');
  assert.deepEqual(played, []);
  n.playDirect('deafen_on');
  n.playDirect('mute_off');
  assert.deepEqual(played, ['tone', 'tone']);

  const awake = loadNotifications(false);
  awake.n.playDirect('voice_join');
  awake.n.play('join');
  assert.deepEqual(awake.played, ['tone', 'tone']);
});

function loadMixin(file) {
  const context = vm.createContext({ module: { exports: {} }, console, document: { getElementById: () => null }, t: k => k });
  vm.runInContext(read(file).replace('export default', 'module.exports ='), context, { filename: file });
  return context.module.exports;
}

test('Listen Together: YouTube, file and SoundCloud players are silenced and restored', () => {
  const { _applyMusicDeafen } = loadMixin('public/js/modules/app-voice.js');
  const yt = { muted: false, mute() { this.muted = true; }, unMute() { this.muted = false; }, isMuted() { return this.muted; } };
  const file = new FakeAudio();
  const scCalls = [];
  const sc = { setVolume(v) { scCalls.push(v); } };
  const app = { voice: { isDeafened: true }, _musicYTPlayer: yt, _musicFileAudio: file, _musicSCWidget: sc };
  _applyMusicDeafen.call(app);
  assert.equal(yt.muted, true);
  assert.equal(file.muted, true);
  assert.equal(scCalls.at(-1), 0);
  sc.setVolume(55); // the volume slider while deafened
  assert.equal(scCalls.at(-1), 0);
  app.voice.isDeafened = false;
  _applyMusicDeafen.call(app);
  assert.equal(yt.muted, false);
  assert.equal(file.muted, false);
  assert.equal(scCalls.at(-1), 55);
});

test('Listen Together: a player muted by the member stays muted after undeafen', () => {
  const { _applyMusicDeafen } = loadMixin('public/js/modules/app-voice.js');
  const yt = { muted: true, mute() { this.muted = true; }, unMute() { this.muted = false; }, isMuted() { return this.muted; } };
  const file = new FakeAudio();
  file.muted = true;
  const app = { voice: { isDeafened: true }, _musicYTPlayer: yt, _musicFileAudio: file };
  _applyMusicDeafen.call(app);
  app.voice.isDeafened = false;
  _applyMusicDeafen.call(app);
  assert.equal(yt.muted, true);
  assert.equal(file.muted, true);
});

test('Listen Together: a track that becomes ready while deafened starts silent', () => {
  assert.match(read('public/js/modules/app-music.js'), /_startMusicTimeTracking\(\) \{\n  this\._stopMusicTimeTracking\(\);\n  this\._applyMusicDeafen\?\.\(\);/);
  assert.match(read('public/js/modules/app-voice.js'), /_syncCallSettingsPlayback\?\.\(\);\n  this\._applyMusicDeafen\(\);/);
});

function appWithVoice({ isMuted = false } = {}) {
  const methods = loadMixin('public/js/modules/app-voice.js');
  const emitted = [];
  const voice = {
    isMuted, isDeafened: false, currentChannel: 'room',
    toggleMute() { this.isMuted = !this.isMuted; return this.isMuted; },
    toggleDeafen() { this.isDeafened = !this.isDeafened; return this.isDeafened; },
  };
  const app = Object.assign(Object.create(methods), {
    voice,
    socket: { emit: (e, d) => emitted.push([e, d]) },
    notifications: { playDirect() {} },
    _syncMuteDeafenButtons() {},
    _updateVoiceBar() {},
  });
  return { app, voice, emitted };
}

test('deafen mutes the mic and undeafen restores the mic state from before', () => {
  const open = appWithVoice();
  open.app._toggleDeafen();
  assert.equal(open.voice.isMuted, true);
  open.app._toggleDeafen();
  assert.equal(open.voice.isMuted, false);

  const muted = appWithVoice({ isMuted: true });
  muted.app._toggleDeafen();
  muted.app._toggleDeafen();
  assert.equal(muted.voice.isMuted, true, 'a mic muted before deafening stays muted');
});

test('unmuting while deafened also undeafens, as in Discord', () => {
  const { app, voice } = appWithVoice({ isMuted: true });
  app._toggleDeafen();
  app._mutedByDeafen = false;
  app._toggleMute();
  assert.equal(voice.isMuted, false);
  assert.equal(voice.isDeafened, false);
});

test('DM calls: an incoming ring still sounds while deafened, the caller ringback does not', () => {
  const src = read('public/js/modules/app-calls.js');
  const body = src.slice(src.indexOf('_callToneAllowed(kind) {'), src.indexOf('_playCallTone(kind) {'));
  const allowed = new Function(`return ({ ${body} })._callToneAllowed;`)();
  const app = { notifications: { _getCtx() {}, _level: () => 1 }, voice: { isDeafened: true }, userStatus: 'online' };
  assert.equal(allowed.call(app, 'ringback'), false);
  assert.equal(allowed.call(app, 'incoming'), true);
});

test('a soundboard clip played outside a call is muted while deafened', () => {
  assert.match(read('public/js/modules/app-sounds.js'), /audio\.muted = !!this\.voice\?\.isDeafened;/);
});

test('remote camera and screen videos never play sound themselves', () => {
  const src = read('public/js/modules/app-screen-webcam.js') + read('public/js/modules/app-stream-tiles.js');
  assert.doesNotMatch(src, /\.muted\s*=\s*false/);
});
