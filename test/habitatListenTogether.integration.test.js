'use strict';

// Listen Together survives the only person in a call reloading the page.
//   node --test test/habitatListenTogether.integration.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, wait } = require('./socketServerHarness');

const h = createHarness(3497, 'habitat-listen-together');

test.before(() => h.start());
test.after(() => h.stop());

test('a track shared by someone alone in a call is still there when they rejoin', { timeout: 30000 }, async () => {
  // Reloading leaves the call for a moment; the emptied room used to drop its track and queue at once.
  const admin = await h.register('admin');
  const A = await h.connect(admin.token);
  const created = h.next(A, 'channels-list', chs => Array.isArray(chs) && chs.some(c => c.name === 'lounge'));
  A.emit('create-channel', { name: 'lounge' });
  const room = (await created).find(c => c.name === 'lounge');
  A.emit('join-channel', { code: room.code });
  await wait(300);

  const joined = h.next(A, 'voice-existing-users', d => d && d.channelCode === room.code);
  A.emit('voice-join', { code: room.code });
  assert.ok(await joined);
  const shared = h.next(A, 'music-shared', d => d && d.channelCode === room.code);
  A.emit('music-share', { code: room.code, url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk', title: 'Long mix' });
  assert.equal((await shared)?.title, 'Long mix');

  A.emit('voice-leave', { code: room.code });
  await wait(500);
  const back = h.next(A, 'music-shared', d => d && d.channelCode === room.code);
  A.emit('voice-join', { code: room.code });
  const again = await back;
  assert.equal(again?.title, 'Long mix', 'the rejoining member gets the track back');
  assert.ok(again.syncState, 'with a position to resume from');
  A.disconnect();
});
