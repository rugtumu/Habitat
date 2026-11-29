/**
 * Habitat asks for echo cancellation that also removes other apps' sound
 * (YouTube on laptop speakers) where the browser can, falls back to the
 * ordinary kind, and lets a member keep only the call's audio out instead.
 *
 *   node --test test/habitatEchoCancellation.test.js
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const VOICE_SOURCE = fs.readFileSync(path.join(ROOT, 'public/js/voice.js'), 'utf8');

function makeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

// A getUserMedia that records each request and answers with `respond`.
function makeMediaDevices(respond) {
  const requests = [];
  return {
    requests,
    getUserMedia(constraints) {
      requests.push(structuredClone(constraints));
      return respond(constraints, requests.length);
    },
  };
}

function load({ storage = makeStorage(), mediaDevices = makeMediaDevices(() => Promise.resolve({})) } = {}) {
  const context = vm.createContext({
    module: { exports: {} },
    navigator: { userAgent: '', platform: '', maxTouchPoints: 0, mediaDevices },
    localStorage: storage,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Date,
    structuredClone,
  });
  vm.runInContext(`${VOICE_SOURCE}\nmodule.exports = VoiceManager;`, context, { filename: 'voice.js' });
  const VoiceManager = context.module.exports;
  const voice = Object.create(VoiceManager.prototype);
  return { voice, storage, mediaDevices };
}

const streamWith = (settings) => ({ getAudioTracks: () => [{ getSettings: () => settings }] });
const failure = (name, extra = {}) => Object.assign(new Error(name), { name, ...extra });

test('by default the mic asks the browser to remove everything the computer plays', () => {
  const { voice } = load();
  assert.deepEqual({ ...voice._micConstraints('') }, {
    echoCancellation: 'all', noiseSuppression: true, autoGainControl: true,
  });
  assert.deepEqual({ ...voice._micConstraints('mic-a').deviceId }, { exact: 'mic-a' });
});

test('"Call audio only" keeps the ordinary echo cancellation, and a stray value means the default', () => {
  assert.equal(load({ storage: makeStorage({ haven_echo_cancellation: 'calls' }) }).voice._micConstraints('').echoCancellation, true);
  assert.equal(load({ storage: makeStorage({ haven_echo_cancellation: 'off' }) }).voice._micConstraints('').echoCancellation, 'all');
});

test('noise suppression and gain control stay on in both modes', () => {
  for (const mode of ['all', 'calls']) {
    const c = load({ storage: makeStorage({ haven_echo_cancellation: mode }) }).voice._micConstraints('');
    assert.equal(c.noiseSuppression, true);
    assert.equal(c.autoGainControl, true);
  }
});

test('a browser that refuses "all" still opens the mic with ordinary echo cancellation', async () => {
  for (const refusal of [failure('TypeError'), failure('OverconstrainedError', { constraint: 'echoCancellation' })]) {
    const mediaDevices = makeMediaDevices((c) => (c.audio.echoCancellation === 'all'
      ? Promise.reject(refusal) : Promise.resolve({ ok: true })));
    const { voice } = load({ mediaDevices });
    const stream = await voice._openMic(voice._micConstraints('mic-a'));
    assert.deepEqual({ ...stream }, { ok: true });
    assert.equal(mediaDevices.requests.length, 2);
    assert.equal(mediaDevices.requests[1].audio.echoCancellation, true);
    assert.deepEqual(mediaDevices.requests[1].audio.deviceId, { exact: 'mic-a' }, 'the chosen mic is kept');
    assert.equal(mediaDevices.requests[1].video, false);
  }
});

test('other failures are not retried, so a missing device or a denied permission keeps its own path', async () => {
  for (const err of [failure('NotAllowedError'), failure('NotFoundError'), failure('OverconstrainedError', { constraint: 'deviceId' })]) {
    const mediaDevices = makeMediaDevices(() => Promise.reject(err));
    const { voice } = load({ mediaDevices });
    await assert.rejects(voice._openMic(voice._micConstraints('mic-a')), (e) => e === err);
    assert.equal(mediaDevices.requests.length, 1);
  }
  // "Call audio only" never had "all" to drop.
  const mediaDevices = makeMediaDevices(() => Promise.reject(failure('TypeError')));
  const { voice } = load({ mediaDevices, storage: makeStorage({ haven_echo_cancellation: 'calls' }) });
  await assert.rejects(voice._openMic(voice._micConstraints('')));
  assert.equal(mediaDevices.requests.length, 1);
});

test('the hint fires only when "all" was asked for and the browser applied something else', () => {
  const seen = [];
  const { voice } = load();
  voice.onEchoLimited = (applied) => seen.push(applied);
  voice._noteEchoCancellation(streamWith({ echoCancellation: 'all' }));
  assert.equal(voice.echoCancellationApplied, 'all');
  assert.deepEqual(seen, []);
  voice._noteEchoCancellation(streamWith({ echoCancellation: true }));
  voice._noteEchoCancellation(streamWith({}));
  assert.deepEqual(seen, [true, undefined]);
  assert.equal(voice.echoCancellationApplied, null, 'an unreported value reads as unknown');

  const calls = load({ storage: makeStorage({ haven_echo_cancellation: 'calls' }) }).voice;
  calls.onEchoLimited = () => seen.push('calls');
  calls._noteEchoCancellation(streamWith({ echoCancellation: true }));
  assert.equal(seen.includes('calls'), false, 'a member who chose call audio only is not nagged');
});

test('changing the choice saves it and reopens the mic only during a call', async () => {
  const { voice, storage } = load({ storage: makeStorage({ haven_input_device: 'mic-a' }) });
  const reopened = [];
  voice.switchInputDevice = (id, remember) => { reopened.push([id, remember]); return Promise.resolve(true); };
  voice.inVoice = false;
  assert.equal(await voice.setEchoCancellation('calls'), false);
  assert.equal(storage.data.haven_echo_cancellation, 'calls');
  assert.deepEqual(reopened, []);
  voice.inVoice = true;
  voice.isListenerOnly = false;
  voice.rawStream = {};
  assert.equal(await voice.setEchoCancellation('all'), true);
  assert.equal(storage.data.haven_echo_cancellation, 'all');
  assert.deepEqual(reopened, [['mic-a', false]], 'same mic, and the device choice is not rewritten');
  voice.isListenerOnly = true;
  await voice.setEchoCancellation('calls');
  assert.equal(reopened.length, 1, 'a listener has no mic to reopen');
});

test('join and a mic switch both use the shared constraints and the fallback', () => {
  assert.equal((VOICE_SOURCE.match(/this\._micConstraints\(/g) || []).length, 2);
  assert.ok((VOICE_SOURCE.match(/await this\._openMic\(/g) || []).length >= 3);
  // Screen-share audio keeps its own raw constraints, untouched by the mic choice.
  assert.match(VOICE_SOURCE, /\{ echoCancellation: false, autoGainControl: false, noiseSuppression: false \}/);
});

test('the call settings layer owns the choice: default, validation, live apply', async () => {
  const { createCallSettings, CALL_SETTING_KEYS } = await import(pathToFileURL(path.join(ROOT, 'public/js/modules/call-settings.js')).href);
  assert.equal(CALL_SETTING_KEYS.echoCancellation, 'haven_echo_cancellation');
  const storage = makeStorage();
  const calls = [];
  const voice = { setEchoCancellation: (v) => { calls.push(v); return Promise.resolve(true); } };
  const settings = createCallSettings({ storage, getVoice: () => voice });
  assert.equal(settings.get('echoCancellation'), 'all');
  assert.equal(settings.set('echoCancellation', 'calls'), 'calls');
  assert.equal(storage.data.haven_echo_cancellation, 'calls');
  assert.deepEqual(calls, ['calls']);
  assert.equal(settings.set('echoCancellation', 'loud'), 'calls', 'an unknown value is refused');
  storage.data.haven_echo_cancellation = 'nonsense';
  assert.equal(settings.get('echoCancellation'), 'all');
});

test('every catalog names the choice and the hint; Turkish is translated', () => {
  const keys = ['echo_cancellation', 'echo_all', 'echo_calls', 'echo_cancellation_hint', 'echo_limited_hint'];
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales')).filter((f) => f.endsWith('.json'))) {
    const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales', file), 'utf8'));
    for (const key of keys) assert.ok(catalog.voice_settings[key], `${file} voice_settings.${key}`);
  }
  const tr = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales/tr.json'), 'utf8')).voice_settings;
  assert.equal(tr.echo_cancellation, 'Hoparlörden gelen sesi engelle');
});

test('the app shows the headphones hint once per browser', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-voice-controls.js'), 'utf8');
  assert.match(src, /this\.voice\.onEchoLimited = /);
  assert.match(src, /habitat_echo_hint_shown/);
});
