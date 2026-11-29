'use strict';

// DM calls should feel like Discord's: a ringback for the caller, a ring for
// the person called, a running time, a closing line, and a band of faces in
// the conversation instead of the voice room's tile grid.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const HabitatLayout = require('../plugins/HabitatLayout.plugin.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// A clock and timers the test moves by hand.
function fakeTimers() {
  let now = 1_000_000;
  let id = 0;
  const pending = new Map();
  const add = (fn, ms, every) => { pending.set(++id, { fn, at: now + ms, every }); return id; };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clear: handle => pending.delete(handle),
    pending,
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [handle, timer] = next;
        now = timer.at;
        if (timer.every) timer.at += timer.every; else pending.delete(handle);
        timer.fn();
      }
      now = end;
    },
  };
}

function loadCalls({ timers = fakeTimers(), events = [], lines = [] } = {}) {
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const list = { lastElementChild: null };
  const document = {
    activeElement: null,
    dispatchEvent: event => { events.push(event); return true; },
    getElementById: id => (id === 'messages' ? list : null),
    querySelector: () => null,
  };
  const t = (key, vars = {}) => key + (Object.keys(vars).length ? ':' + Object.values(vars).join('|') : '');
  const context = vm.createContext({
    module: { exports: {} }, document, CustomEvent, console, t, window: {}, localStorage: { getItem: () => null },
    setTimeout: timers.setTimeout, clearTimeout: timers.clear, setInterval: timers.setInterval, clearInterval: timers.clear,
    Date: { now: timers.now },
  });
  const methods = vm.runInContext(read('public/js/modules/app-calls.js').replace('export default', 'module.exports ='), context);
  const played = [];
  const app = {
    ...methods,
    user: { id: 1, username: 'me', displayName: 'Me' },
    channels: [{ code: 'dm1', is_dm: true, dm_target: { id: 2, username: 'ela' } }],
    voiceCounts: {}, voiceChannelUsers: {}, currentChannel: 'dm1', userStatus: 'online',
    voice: { inVoice: false, currentChannel: null, isDeafened: false },
    notifications: {
      _level: () => 0.5,
      _getCtx: () => ({
        currentTime: 0, destination: {},
        createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
        createOscillator: () => {
          const osc = { frequency: { setValueAtTime: f => played.push(f) }, connect() {}, start() {}, stop() {} };
          return osc;
        },
      }),
    },
    _getNickname: (id, name) => name,
    _appendSystemMessage(text) {
      const line = { text, dataset: {}, classes: [], classList: { add: c => line.classes.push(c) } };
      lines.push(line);
      list.lastElementChild = line;
    },
  };
  return { app, timers, events, lines, played };
}

test('the call clock reads mm:ss under an hour and h:mm:ss after it', () => {
  const { app } = loadCalls();
  assert.equal(app._formatCallDuration(0), '00:00');
  assert.equal(app._formatCallDuration(42_900), '00:42');
  assert.equal(app._formatCallDuration(754_000), '12:34');
  assert.equal(app._formatCallDuration(3_723_000), '1:02:03');
  assert.equal(app._formatCallDuration(-5), '00:00', 'a clock that ran backwards shows zero');
  assert.equal(app._callLength(30_000), 'habitat.callFewSeconds');
  assert.equal(app._callLength(60_000), 'habitat.callMinute');
  assert.equal(app._callLength(12 * 60_000 + 59_000), 'habitat.callMinutes:12');
  assert.equal(app._callLength(60 * 60_000), 'habitat.callHour');
  assert.equal(app._callLength(125 * 60_000), 'habitat.callAnd:habitat.callHours:2|habitat.callMinutes:5');
});

test('a tone starts once, repeats on its own beat and stops on demand or at its deadline', () => {
  const { app, timers, played } = loadCalls();
  assert.equal(app._startCallTone('ringback', 'dm1', 10_000), true);
  assert.equal(played.length, 2, 'two short tones');
  assert.equal(app._startCallTone('ringback', 'dm1', 10_000), false, 'the same call does not restart the tone');
  timers.advance(3000);
  assert.equal(played.length, 4, 'ringback repeats every three seconds');
  assert.equal(app._stopCallTone('ringback', 'other'), false, 'another call cannot stop it');
  assert.equal(app._stopCallTone('ringback', 'dm1'), true);
  assert.equal(app._callToneCode('ringback'), null);
  timers.advance(9000);
  assert.equal(played.length, 4);
  app._startCallTone('incoming', 'dm1', 4500);
  timers.advance(10_000);
  assert.equal(app._callToneCode('incoming'), null, 'the ring stops when the server stops ringing');
  assert.equal(timers.pending.size, 0, 'no timer outlives its tone');
});

test('the ringback is silent when deafened and the ring is silent in Do Not Disturb', () => {
  const { app, played } = loadCalls();
  app.voice.isDeafened = true;
  app._startCallTone('ringback', 'dm1');
  app.userStatus = 'dnd';
  app._startCallTone('incoming', 'dm2');
  assert.equal(played.length, 0);
  app.voice.isDeafened = false;
  app.userStatus = 'online';
  app.notifications._level = () => 0;
  assert.equal(app._playCallTone('ringback'), false, 'a zero notification volume means no ringback');
});

test('the caller hears ringback until someone answers, then the call keeps time and leaves the closing line to the server', () => {
  const { app, timers, events, lines } = loadCalls();
  app.voice.inVoice = true;
  app.voice.currentChannel = 'dm1';
  app.voiceCounts.dm1 = 1;
  app.voiceChannelUsers.dm1 = [{ id: 1, username: 'Me' }];
  app._labelCallButton();
  assert.equal(app._callToneCode('ringback'), 'dm1');
  assert.deepEqual({ ...app._dmCallInfo('dm1') }, { ringing: true, connected: false, elapsed: 0, joined: true, callerId: 1 });
  assert.ok(events.some(event => event.type === 'haven:dm-call-change'));

  timers.advance(5000);
  app.voiceCounts.dm1 = 2;
  app.voiceChannelUsers.dm1.push({ id: 2, username: 'ela' });
  app._syncDmCalls(timers.now());
  assert.equal(app._callToneCode('ringback'), null, 'an answer stops the ringback');
  timers.advance(12 * 60_000);
  assert.equal(app._dmCallInfo('dm1', timers.now()).elapsed, 12 * 60_000);

  // Leaving clears our own count before the server's snapshot returns the partner.
  app.voice.inVoice = false;
  delete app.voiceCounts.dm1;
  app._syncDmCalls(timers.now());
  timers.advance(200);
  app.voiceCounts.dm1 = 1;
  app.voiceChannelUsers.dm1 = [{ id: 2, username: 'ela' }];
  app._syncDmCalls(timers.now());
  assert.equal(lines.length, 0, 'the partner is still in the call');
  timers.advance(60_000);
  delete app.voiceCounts.dm1;
  app._syncDmCalls(timers.now());
  timers.advance(2000);
  // The stored call_summary message arrives as a new message; nothing is
  // drawn here, or the conversation would show the line twice.
  assert.equal(lines.length, 0);
  assert.equal(app._dmCallInfo('dm1'), null);
  assert.equal(events.some(event => event.type === 'haven:dm-call-summary'), false);
});

test('an unanswered call stops the ringback and leaves the line to the server\'s missed call', () => {
  const { app, timers, lines } = loadCalls();
  const handlers = {};
  app.socket = { on: (name, fn) => { handlers[name] = fn; }, emit() {} };
  app._showToast = () => {};
  app._leaveVoice = () => { app.voice.inVoice = false; delete app.voiceCounts.dm1; app._syncDmCalls(timers.now()); };
  app._setupCallListeners();
  app.voice.inVoice = true;
  app.voice.currentChannel = 'dm1';
  app.voiceCounts.dm1 = 1;
  app.voiceChannelUsers.dm1 = [{ id: 1 }];
  app._syncDmCalls(timers.now());
  assert.equal(app._callToneCode('ringback'), 'dm1');
  handlers['dm-call-unanswered']({ code: 'dm1', reason: 'timeout' });
  assert.equal(app._callToneCode('ringback'), null);
  timers.advance(3000);
  assert.equal(lines.length, 0, 'a call nobody answered has no talk time');
});

test('the person called sees who calls, while answering keeps the caller as the one who started it', () => {
  const { app, timers, lines } = loadCalls();
  // Ela calls; the snapshot lists her before we join.
  app.voiceCounts.dm1 = 1;
  app.voiceChannelUsers.dm1 = [{ id: 2, username: 'ela' }];
  app._syncDmCalls(timers.now());
  app.voice.inVoice = true;
  app.voice.currentChannel = 'dm1';
  app.voiceChannelUsers.dm1 = [{ id: 1, username: 'Me' }, { id: 2, username: 'ela' }];
  app._syncDmCalls(timers.now());
  assert.equal(app._callToneCode('ringback'), null, 'answering never plays the caller\'s ringback');
  app.voiceCounts.dm1 = 2;
  app._syncDmCalls(timers.now());
  timers.advance(30_000);
  assert.equal(app._dmCallInfo('dm1', timers.now()).callerId, 2);
  assert.equal(app._dmCallInfo('dm1', timers.now()).elapsed, 30_000);
  app.voiceCounts.dm1 = 0;
  app._syncDmCalls(timers.now());
  timers.advance(2000);
  assert.equal(lines.length, 0);
});

function withListeners(loaded) {
  const { app, timers } = loaded;
  const handlers = {};
  const toasts = [];
  app.socket = { on: (name, fn) => { handlers[name] = fn; }, emit() {} };
  app._showToast = (text, type) => toasts.push([text, type]);
  app._leaveVoice = () => { throw new Error('a held ring keeps the caller in the call'); };
  app._setupCallListeners();
  const alone = () => {
    app.voice.inVoice = true;
    app.voice.currentChannel = 'dm1';
    app.voiceCounts.dm1 = 1;
    app.voiceChannelUsers.dm1 = [{ id: 1 }];
    app._syncDmCalls(timers.now());
  };
  return { ...loaded, handlers, toasts, alone };
}

test('a ring the server held back stops the ringback and asks the caller to wait', () => {
  const t = withListeners(loadCalls());
  t.alone();
  assert.equal(t.app._callToneCode('ringback'), 'dm1');
  t.handlers['dm-call-ring-held']({ code: 'dm1', retryAfter: 20 });
  assert.equal(t.app._callToneCode('ringback'), null);
  assert.deepEqual(t.toasts, [['habitat.callRetryLater', 'info']]);
  t.timers.advance(1000);
  t.app._syncDmCalls(t.timers.now());
  assert.equal(t.app._callToneCode('ringback'), null, 'the next roster does not restart it');
});

test('a held ring that arrives before the roster still keeps the ringback off', () => {
  const t = withListeners(loadCalls());
  t.app.voice.inVoice = true;
  t.app.voice.currentChannel = 'dm1';
  t.handlers['dm-call-ring-held']({ code: 'dm1', retryAfter: 20 });
  t.alone();
  assert.equal(t.app._callToneCode('ringback'), null);
  assert.equal(t.toasts.length, 1);
  t.handlers['dm-call-ring-held']({ code: 'other', retryAfter: 20 });
  assert.equal(t.toasts.length, 1, 'only for the call this tab is in');
});

test('after a reload the call timer continues from when the server saw the call answered', () => {
  const t = withListeners(loadCalls());
  // The server's clock runs 5 minutes behind ours; only the difference counts.
  t.handlers['dm-call-state']({ calls: [{ code: 'dm1', callerId: 2, callerName: 'ela', ringing: false, answeredAt: 600_000, now: 700_000 }] });
  t.app.voiceCounts.dm1 = 2;
  t.app.voiceChannelUsers.dm1 = [{ id: 1 }, { id: 2, username: 'ela' }];
  t.app._syncDmCalls(t.timers.now());
  assert.equal(t.app._dmCallInfo('dm1', t.timers.now()).elapsed, 100_000);
  assert.equal(t.app._dmCallInfo('dm1', t.timers.now()).callerId, 2);
  // A state that lands after the roster corrects a timer already running from zero.
  t.app._dmCallLog.get('dm1').connectedAt = t.timers.now();
  t.handlers['dm-call-state']({ calls: [{ code: 'dm1', callerId: 2, ringing: false, answeredAt: 650_000, now: 700_000 }] });
  assert.equal(t.app._dmCallInfo('dm1', t.timers.now()).elapsed, 50_000);
  // A call still ringing has no answer time and leaves the timer alone.
  t.handlers['dm-call-state']({ calls: [{ code: 'dm1', callerId: 2, ringing: false, answeredAt: null, now: 700_000 }] });
  assert.equal(t.app._dmCallInfo('dm1', t.timers.now()).elapsed, 50_000);
});

test('a DM call is a band of faces, and only pictures turn it into tiles', () => {
  assert.equal(HabitatLayout.dmCallShape(false, [{ row: {} }]), null, 'a voice room keeps its stage');
  assert.equal(HabitatLayout.dmCallShape(true, [{ row: {} }, { row: {} }]), 'faces');
  assert.equal(HabitatLayout.dmCallShape(true, [{ row: {}, camera: {} }, { row: {} }]), 'media');
  assert.equal(HabitatLayout.dmCallShape(true, [{ share: true }, { row: {} }]), 'media');
  const css = HabitatLayout.CSS;
  const faces = css.match(/\[data-habitat-call-stage\]\[data-habitat-dm-call\]:not\(\[data-habitat-dm-media\]\) \{([^}]*)\}/)[1];
  assert.match(faces, /display: flex;/, 'faces sit in a row, not in the grid');
  assert.match(faces, /height: auto;/);
  // The call buttons stay in view: the dock only fades in whole-stage fullscreen, never in the DM band.
  assert.doesNotMatch(css, /\[data-habitat-dm-call\][^{]*\{[^}]*--hb-dock-opacity: 0/, 'the call buttons stay in view');
  assert.match(css, /\[data-habitat-call-stage\]:is\(:fullscreen, :-webkit-full-screen\):not\([^{]*\{\s*--hb-dock-opacity: 0;/);
  assert.match(css, /\[data-habitat-call-stage\]\[data-habitat-dm-media\] \{ height: var\(--hb-dm-call-h/);
  const source = read('plugins/HabitatLayout.plugin.js');
  assert.match(source, /flag\(stage, 'data-habitat-dm-call', !!dm\);/);
  assert.match(source, /if \(all\.length < 2 \|\| dmFlat\) \{ large = \[\]; focusKey = null; \}/, 'a face is never enlarged into the room layout');
  assert.match(source, /all\.length > 1 && !dmFlat\) \{/, 'faces carry no enlarge button');
  assert.equal((css.match(/!important/g) || []).length, 8, 'the stage keeps its four forced rules');
  assert.doesNotMatch(css, /animation:[^;]*infinite/);
});

test('the band clock rings first and then counts the talk time', () => {
  const format = ms => 'T' + ms;
  assert.equal(HabitatLayout.dmCallText(null, 'R', format), '');
  assert.equal(HabitatLayout.dmCallText({ ringing: true, elapsed: 0 }, 'R', format), 'R');
  assert.equal(HabitatLayout.dmCallText({ connected: true, elapsed: 5000 }, 'R', format), 'T5000');
  assert.equal(HabitatLayout.dmCallText({ connected: false, elapsed: 0 }, 'R', format), '');
});

test('the incoming card is keyboard reachable and the copy uses the member\'s language', () => {
  const calls = read('public/js/modules/app-calls.js');
  assert.match(calls, /class="call-ring-decline"[\s\S]*class="call-ring-video"[\s\S]*class="call-ring-accept"/);
  assert.match(calls, /accept\.focus\(\{ preventScroll: true \}\)/, 'Accept takes focus, as in Discord');
  assert.match(calls, /closest\?\.\('input, textarea, select, \[contenteditable="true"\], \[contenteditable=""\]'\)/, 'unless the member is typing');
  assert.match(calls, /event\.key !== 'Escape'/);
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.call-ring \{[^}]*animation: hb-pop var\(--hb-base\)/);
  assert.match(theme, /\.call-ring-face \{[^}]*outline: \.1875rem solid var\(--success\)/, 'a static ring, not a pulse');
  const tr = require('../public/locales/tr.json').habitat;
  assert.equal(tr.callIncoming, 'seni arıyor');
  assert.equal(tr.callSummary, '{{name}} bir arama başlattı ve {{duration}} sürdü.');
  assert.equal(tr.callLive, 'Aramada');
  assert.match(read('plugins/HabitatLayout.plugin.js'), /`\$\{this\._text\('callLive'\)\} · \$\{app\._formatCallDuration\(info\.elapsed\)\}`/, 'the header reads "Aramada · 03:12"');
  for (const file of fs.readdirSync(path.join(__dirname, '../public/locales')).filter(name => name.endsWith('.json'))) {
    const labels = require('../public/locales/' + file).habitat;
    for (const key of ['callSummary', 'callSummaryOwn', 'callMinutes', 'callAnd', 'callRinging']) assert.ok(labels[key], file + ' ' + key);
  }
});

test('DM call faces show the speaking ring without a presence dot, and DM rows list nobody under them', () => {
  const layout = HabitatLayout.CSS;
  assert.match(layout, /\[data-habitat-dm-call\]:not\(\[data-habitat-dm-media\]\) \.voice-user-item \[data-habitat-portrait\] > \.habitat-presence-dot \{ display: none; \}/);
  assert.match(layout, /\[data-habitat-dm-call\]:not\(\[data-habitat-dm-media\]\) \.voice-user-item \[data-habitat-portrait\] > :is\(\[data-habitat-face-art\], \.pfp-border\) \{ mask-image: none; \}/);
  assert.match(read('themes/habitat-grafit.theme.css'), /\.dm-item \+ \.channel-voice-users \{ display: none; \}/);
});
