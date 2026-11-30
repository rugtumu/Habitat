'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function manager(stored = {}) {
  const store = new Map(Object.entries(stored));
  const context = vm.createContext({
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    window: { app: { customSounds: [{ name: 'ping-up', url: '/uploads/a.mp3' }, { name: 'bye', url: '/uploads/b.mp3' }] } },
    document: { getElementById: () => null }, CSS: { escape: s => s }, console,
  });
  vm.runInContext(read('public/js/notifications.js') + '\nthis.NotificationManager = NotificationManager;', context);
  return new context.NotificationManager();
}

test('the server\'s default message sounds apply until a member picks their own', () => {
  // The owner set Discord-like sounds for everyone on their server; a member's own choice in Settings still wins.
  const settings = { default_sound_message: 'custom:ping-up', default_sound_leave: 'custom:bye' };
  const fresh = manager();
  fresh.applyServerDefaults(settings);
  assert.equal(fresh.sounds.message, 'custom:ping-up');
  assert.equal(fresh.sounds.mention, 'bell', 'an unset default keeps Haven\'s own sound');
  assert.equal(fresh.sounds.leave, 'drop', 'someone leaving the channel is not a call sound');

  const picky = manager({ haven_notif_msg_sound: 'chime' });
  picky.applyServerDefaults(settings);
  assert.equal(picky.sounds.message, 'chime');
  picky.setSound('mention', 'ping');
  picky.applyServerDefaults({ default_sound_mention: 'custom:ping-up' });
  assert.equal(picky.sounds.mention, 'ping', 'a pick made after the defaults arrived is kept too');

  fresh.applyServerDefaults({});
  assert.equal(fresh.sounds.message, 'ping', 'clearing the default restores Haven\'s sound');
});

test('a call\'s join and leave cues use separate sounds for other people and for yourself', () => {
  // Haven plays one cue for both; Discord tells "someone joined" apart from "you connected".
  const n = manager();
  const played = [];
  n._playFile = url => played.push(url.slice(9));
  n.voice_join = () => played.push('synth-join');
  n.voice_leave = () => played.push('synth-leave');
  n.playDirect('voice_leave');
  n.applyServerDefaults({ default_sound_join: 'custom:ping-up', default_sound_disconnect: 'custom:bye' });
  n.playDirect('voice_join', { other: true });
  n.playDirect('voice_join');
  n.playDirect('voice_leave', { other: true });
  n.playDirect('voice_leave');
  assert.deepEqual(played, ['synth-leave', 'a.mp3', 'synth-join', 'synth-leave', 'b.mp3']);
  const controls = read('public/js/modules/app-voice-controls.js');
  assert.match(controls, /playDirect\('voice_join', \{ other: userId !== this\.user\?\.id \}\)/);
  assert.match(controls, /playDirect\('voice_leave', \{ other: userId !== this\.user\?\.id \}\)/);
});

test('the server stores only uploaded sound names, and an incoming call loops the call sound', () => {
  const admin = read('src/socketHandlers/admin.js');
  assert.match(admin, /'default_sound_message', 'default_sound_mention', 'default_sound_join', 'default_sound_leave', 'default_sound_connect', 'default_sound_disconnect', 'default_sound_call'/);
  assert.match(admin, /key\.startsWith\('default_sound_'\) && value && !\/\^custom:/);
  const calls = read('public/js/modules/app-calls.js');
  assert.match(calls, /tone\.audio\.loop = true;/);
  assert.match(calls, /tone\.audio\?\.pause\(\);/);
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales'))) {
    const labels = JSON.parse(read('public/locales/' + file)).habitat.defaultSounds;
    assert.ok(labels && labels.title && labels.join && labels.connect && labels.call && labels.builtin, file);
  }
});
