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
