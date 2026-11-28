'use strict';

/**
 * Regression tests for composer visibility in media-only and live-updated channels.
 *
 * In a media-only channel (text off, media on), the text input is hidden but the
 * send button must stay visible so attached files can be posted (#5880).
 * Live channel updates received over socket must re-evaluate composer child elements
 * (input, send button, emoji/gif/poll buttons, upload button, dividers) using the
 * shared visibility logic.
 *
 *   node --test test/mediaOnlyComposer.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CHANNELS_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'js', 'modules', 'app-channels.js'),
  'utf8',
);
const SOCKET_CHANNELS_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'js', 'modules', 'app-socket-channels.js'),
  'utf8',
);
const STATUS_CSS = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'css', 'style-status-effects.css'),
  'utf8',
);

function makeElement(id) {
  const classes = new Set();
  return {
    id,
    style: { display: '' },
    classList: {
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : !!force;
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains(name) {
        return classes.has(name);
      },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
    },
  };
}

function makeApp(user = { isAdmin: false }, translate = (key) => key) {
  const elements = {
    'message-input-area': makeElement('message-input-area'),
    'message-input': makeElement('message-input'),
    'send-btn': makeElement('send-btn'),
    'emoji-btn': makeElement('emoji-btn'),
    'gif-btn': makeElement('gif-btn'),
    'poll-btn': makeElement('poll-btn'),
    'time-btn': makeElement('time-btn'),
    'time-divider': makeElement('time-divider'),
    'upload-btn': makeElement('upload-btn'),
  };
  const dividers = [makeElement('div0'), makeElement('div1'), makeElement('div2')];

  const document = {
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    querySelectorAll: (sel) => (sel === '.input-actions-box .input-actions-divider' ? dividers : []),
  };

  const context = vm.createContext({
    module: { exports: {} },
    console,
    t: translate,
    document,
    localStorage: {},
    window: { innerWidth: 1280 },
  });
  vm.runInContext(CHANNELS_SRC.replace(/^export default/m, 'module.exports ='), context);

  const app = Object.create(context.module.exports);
  app.user = user;
  app._updateReadOnlyNote = () => {};
  app._applyReactionLock = () => {};
  return { app, elements, dividers };
}

test('keeps send button visible and hides text elements in a media-only channel', () => {
  const { app, elements, dividers } = makeApp();
  assert.equal(typeof app._updateComposerVisibility, 'function', '_updateComposerVisibility should be defined');
  app._updateComposerVisibility({
    code: 'mediaonly',
    text_enabled: 0,
    media_enabled: 1,
    read_only: 0,
  });

  assert.equal(elements['message-input-area'].style.display, '');
  assert.equal(elements['message-input-area'].classList.contains('media-only'), true);
  assert.equal(elements['send-btn'].style.display, '');
  assert.equal(elements['upload-btn'].style.display, '');
  assert.equal(elements['message-input'].style.display, 'none');
  assert.equal(elements['emoji-btn'].style.display, 'none');
  assert.equal(elements['gif-btn'].style.display, 'none');
  assert.equal(elements['poll-btn'].style.display, 'none');
  assert.equal(elements['time-btn'].style.display, 'none');
  assert.equal(dividers[0].style.display, 'none');
  assert.equal(dividers[1].style.display, 'none');
  assert.equal(dividers[2].style.display, 'none');
});

test('hides composer area and send button when both text and media are disabled', () => {
  const { app, elements } = makeApp();
  assert.equal(typeof app._updateComposerVisibility, 'function', '_updateComposerVisibility should be defined');
  app._updateComposerVisibility({
    code: 'voiceonly',
    text_enabled: 0,
    media_enabled: 0,
    read_only: 0,
  });

  assert.equal(elements['message-input-area'].style.display, 'none');
  assert.equal(elements['send-btn'].style.display, 'none');
  assert.equal(elements['upload-btn'].style.display, 'none');
  assert.equal(elements['message-input'].style.display, 'none');
});

test('restores text input, send button, and action buttons for a standard channel', () => {
  const { app, elements, dividers } = makeApp();
  assert.equal(typeof app._updateComposerVisibility, 'function', '_updateComposerVisibility should be defined');
  app._updateComposerVisibility({ code: 'mediaonly', text_enabled: 0, media_enabled: 1, read_only: 0 });
  app._updateComposerVisibility({ code: 'general00', text_enabled: 1, media_enabled: 1, read_only: 0 });

  assert.equal(elements['message-input-area'].style.display, '');
  assert.equal(elements['message-input-area'].classList.contains('media-only'), false);
  assert.equal(elements['message-input'].style.display, '');
  assert.equal(elements['send-btn'].style.display, '');
  assert.equal(elements['upload-btn'].style.display, '');
  assert.equal(elements['emoji-btn'].style.display, '');
  assert.equal(elements['gif-btn'].style.display, '');
  assert.equal(elements['poll-btn'].style.display, '');
  assert.equal(dividers[0].style.display, '');
});

test('socket channel updates delegate to _updateComposerVisibility', () => {
  assert.match(
    SOCKET_CHANNELS_SRC,
    /this\._updateComposerVisibility(?:\?\.)?\s*\(\s*curCh\s*\)/,
    'app-socket-channels.js should call _updateComposerVisibility(curCh) on channel updates',
  );
});

test('the composer names channels, renamed rooms, DM recipients and groups, and preserves the forum action', () => {
  const strings = require('../public/locales/en.json').app.messages;
  const translate = (key, args) => strings[key.split('.').at(-1)].replace('{{name}}', () => args?.name);
  const { app, elements } = makeApp(undefined, translate);
  const field = elements['message-input'];
  const room = { code: 'abc', name: 'games' };
  app._updateComposerVisibility(room);
  assert.equal(field.placeholder, 'Message #games');
  room.name = 'replays';
  app._updateComposerVisibility(room);
  assert.equal(field.placeholder, 'Message #replays');
  app._getNickname = () => 'Ela';
  app._groupName = () => 'Playtest';
  app._updateComposerVisibility({ is_dm: true, dm_target: { id: 2, username: 'ela' } });
  assert.equal(field.placeholder, 'Message @Ela');
  app._updateComposerVisibility({ is_dm: true, is_group: true });
  assert.equal(field.placeholder, 'Message @Playtest');
  app._updateComposerVisibility({ ...room, is_forum: true });
  assert.equal(field.placeholder, strings.placeholder_forum);
});

test('hide-send-btn CSS preference preserves send button in media-only channels', () => {
  assert.match(
    STATUS_CSS,
    /\[data-hide-send-btn\]\s+#message-input-area:not\(\.media-only\)\s+#send-btn\s*\{\s*display:\s*none\s*!important;\s*\}/,
  );
});

test('restricted fields explain the active reason without replacing an unsent draft', () => {
  const { app, elements } = makeApp();
  const attrs = new Set();
  const placeholder = elements['composer-unavailable'] = {
    setAttribute(name, value) { this[name] = value; },
    toggleAttribute(name, on) { if (on) attrs.add(name); else attrs.delete(name); },
  };
  elements['message-input'].value = 'my draft';
  const channel = { text_enabled: 1, media_enabled: 1, read_only: 1 };
  app._updateComposerVisibility(channel);
  assert.equal(placeholder.placeholder, 'channel_functions.read_only');
  assert.ok(attrs.has('data-blocked'));
  const timeout = elements['timeout-notice'] = { style: { display: 'flex' }, textContent: 'Timeout' };
  app._updateComposerVisibility(channel);
  assert.equal(placeholder.placeholder, 'Timeout');
  timeout.style.display = 'none';
  channel.canOverrideReadOnly = true;
  app._updateComposerVisibility(channel);
  assert.equal(placeholder.placeholder, '');
  assert.equal(attrs.size, 0);
  channel.text_enabled = 0;
  app._updateComposerVisibility(channel);
  assert.equal(placeholder.placeholder, 'channel.errors.text_disabled');
  assert.ok(attrs.has('data-reason'));
  assert.ok(!attrs.has('data-blocked'));
  assert.equal(elements['message-input'].value, 'my draft');
});
