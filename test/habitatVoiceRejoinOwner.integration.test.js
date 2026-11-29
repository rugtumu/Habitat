'use strict';

// Habitat: a member's call belongs to the client that joined it last. A
// client that rejoins after being replaced on another device is told so,
// instead of silently taking the slot back and leaving a ghost behind.
// An answered DM call also leaves its summary in the history.
//   node --test test/habitatVoiceRejoinOwner.integration.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, wait } = require('./socketServerHarness');

const h = createHarness(3652, 'habitat-voice-rejoin-owner');
let admin, bob, watcher, room;

test.before(async () => {
  await h.start();
  admin = await h.register('admin');
  bob = await h.register('bob');
  watcher = await h.connect(admin.token);
  const created = h.next(watcher, 'channels-list', chs => Array.isArray(chs) && chs.some(c => c.name === 'lobi'));
  watcher.emit('create-channel', { name: 'lobi' });
  room = (await created).find(c => c.name === 'lobi');
  watcher.emit('join-channel', { code: room.code });
  await wait(300);
});
test.after(() => h.stop());

const roster = async () => {
  const update = h.next(watcher, 'voice-users-update', d => d.channelCode === room.code);
  watcher.emit('request-voice-users', { code: room.code });
  return ((await update)?.users || []).map(u => u.id);
};
async function join(sock, tab) {
  const joined = h.next(sock, 'voice-existing-users', d => d.channelCode === room.code);
  sock.emit('voice-join', { code: room.code, ...(tab ? { tab } : {}) });
  assert.ok(await joined, 'joined');
}
async function leave(sock) {
  sock.emit('voice-leave', { code: room.code });
  await wait(300);
}

test('a rejoin from a client replaced on another device is refused and told, and the newer call keeps its slot', { timeout: 20000 }, async () => {
  const X = await h.connect(admin.token);
  const A = await h.connect(admin.token);
  await join(X, 'tabx');
  const kicked = h.next(X, 'voice-kicked', d => d.channelCode === room.code);
  await join(A, 'taba');
  assert.ok(await kicked, 'the join replaces X and tells it, as before');

  const refused = h.next(X, 'voice-kicked', d => d.channelCode === room.code);
  const stolen = h.next(A, 'voice-kicked', () => true, 1000);
  const rebound = h.next(X, 'voice-existing-users', () => true, 1000);
  X.emit('voice-rejoin', { code: room.code, tab: 'tabx' });
  assert.equal((await refused)?.reason, 'Joined from another client');
  assert.equal(await stolen, null, 'A keeps the call');
  assert.equal(await rebound, null);
  await leave(X); // what the told client does next
  assert.deepEqual(await roster(), [admin.id], 'its leave does not remove the newer call');

  await leave(A);
  assert.deepEqual(await roster(), [], 'Disconnect on the newer client really leaves');
  X.close(); A.close();
});

test('the original ghost: a client that dropped while another joined cannot take the call back on reconnect', { timeout: 20000 }, async () => {
  const X = await h.connect(admin.token, { reconnection: false });
  await join(X, 'tabx');
  X.disconnect();
  await wait(200);
  const A = await h.connect(admin.token);
  await join(A, 'taba');

  const back = await h.connect(admin.token);
  const refused = h.next(back, 'voice-kicked', d => d.channelCode === room.code);
  back.emit('voice-rejoin', { code: room.code, tab: 'tabx' });
  assert.ok(await refused);
  assert.deepEqual(await roster(), [admin.id]);
  await leave(A);
  await wait(300);
  assert.deepEqual(await roster(), [], 'no ghost after the newer client leaves');
  back.close(); A.close();
});

test('the same client reconnecting still gets its own call back without being kicked', { timeout: 20000 }, async () => {
  const X = await h.connect(admin.token, { reconnection: false });
  await join(X, 'tabx');
  X.disconnect();
  await wait(200);
  const back = await h.connect(admin.token);
  const kicked = h.next(back, 'voice-kicked', () => true, 1000);
  const rebound = h.next(back, 'voice-existing-users', d => d.channelCode === room.code);
  back.emit('voice-rejoin', { code: room.code, tab: 'tabx' });
  assert.ok(await rebound);
  assert.equal(await kicked, null);
  assert.deepEqual(await roster(), [admin.id]);
  await leave(back);
  back.close();
});

test('a client that sends no tab still takes the slot on rejoin, but the replaced client is now told', { timeout: 20000 }, async () => {
  const X = await h.connect(admin.token);
  const A = await h.connect(admin.token);
  await join(X);
  await join(A);
  const told = h.next(A, 'voice-kicked', d => d.channelCode === room.code);
  const rebound = h.next(X, 'voice-existing-users', d => d.channelCode === room.code);
  X.emit('voice-rejoin', { code: room.code });
  assert.ok(await rebound);
  assert.equal((await told)?.reason, 'Joined from another client');
  await leave(X);
  assert.deepEqual(await roster(), []);
  X.close(); A.close();
});

test('an answered DM call is in the history after a reload as a silent system call summary its caller cannot rewrite', { timeout: 30000 }, async () => {
  const A = await h.connect(admin.token);
  const B = await h.connect(bob.token);
  const opened = h.next(A, 'dm-opened');
  A.emit('start-dm', { targetUserId: bob.id });
  const dm = await opened;
  assert.ok(dm?.code);
  await wait(300);
  for (const s of [A, B]) s.emit('get-channels');
  await wait(300);
  const joinDm = async (s) => {
    const ok = h.next(s, 'voice-existing-users', d => d.channelCode === dm.code);
    s.emit('voice-join', { code: dm.code });
    assert.ok(await ok);
  };
  await joinDm(A);
  await joinDm(B);
  const state = h.next(B, 'dm-call-state');
  B.emit('get-channels');
  const call = (await state)?.calls?.find(c => c.code === dm.code);
  assert.ok(call?.answeredAt > 0 && call.now >= call.answeredAt, 'the call state says when it was answered');
  await wait(5300); // shorter calls leave no line
  B.emit('voice-leave', { code: dm.code });
  A.emit('voice-leave', { code: dm.code });
  await wait(400);

  const fresh = await h.connect(bob.token);
  const history = h.next(fresh, 'message-history', d => d.channelCode === dm.code);
  fresh.emit('get-messages', { code: dm.code });
  const rows = ((await history)?.messages || []).filter(m => m.type === 'call_summary');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, admin.id);
  assert.equal(rows[0].system, true);
  assert.ok(JSON.parse(rows[0].content).durationSec >= 5);
  assert.equal(rows[0].silent, true, 'as silent as the live line was');

  const refused = h.next(A, 'error-msg');
  const edited = h.next(A, 'message-edited', () => true, 1000);
  A.emit('edit-message', { messageId: rows[0].id, channelCode: dm.code, content: '{"durationSec":360000}' });
  assert.equal(await refused, 'This message cannot be edited');
  assert.equal(await edited, null);
  const again = h.next(fresh, 'message-history', d => d.channelCode === dm.code);
  fresh.emit('get-messages', { code: dm.code });
  const kept = ((await again)?.messages || []).find(m => m.id === rows[0].id);
  assert.deepEqual([kept.content, kept.edited_at], [rows[0].content, null]);
  A.close(); B.close(); fresh.close();
});
