'use strict';
// Habitat: what the server keeps and says about a DM call once it is
// answered, held back by the ring limit, or reopened after a reload.
//   node --test test/habitatDmCallServer.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const createDmCalls = require('../src/dmCalls');

function setup() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE channels (id INTEGER PRIMARY KEY, name TEXT, code TEXT, is_dm INTEGER DEFAULT 0); CREATE TABLE channel_members (channel_id INTEGER, user_id INTEGER); CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER, user_id INTEGER, content TEXT, type TEXT DEFAULT \'user\', silent INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);');
  const add = (name, code, members) => {
    const id = db.prepare('INSERT INTO channels (name, code, is_dm) VALUES (?, ?, 1)').run(name, code).lastInsertRowid;
    for (const m of members) db.prepare('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?)').run(id, m);
  };
  add('DM', 'bbbbbbbb', [1, 2]);
  add('Other', 'dddddddd', [1, 2]);
  const got = [];
  const sockets = new Map([1, 2].map(id => [`s${id}`, { id: `s${id}`, user: { id, username: `u${id}` }, emit: (ev, data) => got.push({ to: `user${id}`, ev, data }) }]));
  const io = { sockets: { sockets }, to: room => ({ emit: (ev, data) => got.push({ to: room, ev, data }) }) };
  const voiceUsers = new Map();
  const calls = createDmCalls({ io, db, voiceUsers, sendPushNotifications: () => {} });
  const user = id => ({ id, username: `u${id}`, displayName: id === 1 ? 'Una' : 'Bo' });
  const enter = (code, id) => {
    if (!voiceUsers.has(code)) voiceUsers.set(code, new Map());
    voiceUsers.get(code).set(id, { id });
    calls.joined(code, user(id));
  };
  const leave = (code, id) => {
    voiceUsers.get(code)?.delete(id);
    if (voiceUsers.get(code)?.size === 0) voiceUsers.delete(code);
    calls.sync(code);
  };
  const events = (ev, to) => got.filter(g => g.ev === ev && (!to || g.to === to));
  const rows = type => db.prepare('SELECT * FROM messages WHERE type = ? ORDER BY id').all(type);
  const talk = (code, ms) => { enter(code, 1); enter(code, 2); tick(ms); leave(code, 2); leave(code, 1); };
  let tick = () => {};
  return { db, calls, sockets, enter, leave, events, rows, talk, setTick: fn => { tick = fn; } };
}

test('an answered call leaves one call summary with its caller and how long the two talked', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.enter('bbbbbbbb', 1);
  ctx.mock.timers.tick(5000); // ringing does not count
  t.enter('bbbbbbbb', 2);
  ctx.mock.timers.tick(12 * 60 * 1000);
  t.leave('bbbbbbbb', 2);
  ctx.mock.timers.tick(20000); // the caller lingering alone does not count either
  t.leave('bbbbbbbb', 1);
  const [row, ...rest] = t.rows('call_summary');
  assert.equal(rest.length, 0);
  assert.equal(row.user_id, 1);
  assert.equal(row.channel_id, 1);
  assert.deepEqual(JSON.parse(row.content), { durationSec: 720 });
  assert.equal(t.rows('missed_call').length, 0);
  const live = t.events('new-message', 'channel:bbbbbbbb');
  assert.equal(live.length, 1);
  assert.deepEqual(
    [live[0].data.channelCode, live[0].data.message.id, live[0].data.message.type, live[0].data.message.system, live[0].data.message.silent, live[0].data.message.content],
    ['bbbbbbbb', row.id, 'call_summary', true, true, row.content],
  );
});

test('a call nobody answered leaves only the missed call, and a rejoin within the call is one call', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.enter('bbbbbbbb', 1);
  t.leave('bbbbbbbb', 1);
  assert.equal(t.rows('call_summary').length, 0);
  assert.equal(t.rows('missed_call').length, 1);
  ctx.mock.timers.tick(60000);
  t.enter('bbbbbbbb', 1);
  t.enter('bbbbbbbb', 2);
  ctx.mock.timers.tick(60000);
  t.leave('bbbbbbbb', 2);
  ctx.mock.timers.tick(3000);
  t.enter('bbbbbbbb', 2);
  ctx.mock.timers.tick(60000);
  t.leave('bbbbbbbb', 1);
  t.leave('bbbbbbbb', 2);
  const summaries = t.rows('call_summary');
  assert.equal(summaries.length, 1);
  assert.equal(JSON.parse(summaries[0].content).durationSec, 123);
});

test('a caller the ring limit holds back is told, so their ringback can stop', () => {
  const t = setup();
  t.enter('bbbbbbbb', 1);
  assert.equal(t.events('dm-call-ring-held').length, 0, 'the first call rings');
  t.leave('bbbbbbbb', 1);
  t.enter('bbbbbbbb', 1);
  assert.equal(t.events('dm-call-ring', 'user2').length, 1, 'the second ring within 30 s is held');
  const held = t.events('dm-call-ring-held');
  assert.equal(held.length, 1);
  assert.deepEqual([held[0].to, held[0].data.code], ['user1', 'bbbbbbbb']);
  assert.ok(held[0].data.retryAfter > 0 && held[0].data.retryAfter <= 30);
  t.leave('bbbbbbbb', 1);
});

test('the call state after a reload carries when the call was answered, on the server clock', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.enter('bbbbbbbb', 1);
  t.calls.snapshotFor(t.sockets.get('s1'));
  assert.equal(t.events('dm-call-state', 'user1')[0].data.calls[0].answeredAt, null, 'still ringing');
  ctx.mock.timers.tick(4000);
  t.enter('bbbbbbbb', 2);
  ctx.mock.timers.tick(90000);
  t.calls.snapshotFor(t.sockets.get('s2'));
  const [call] = t.events('dm-call-state', 'user2')[0].data.calls;
  assert.deepEqual([call.code, call.answeredAt, call.now, call.ringing], ['bbbbbbbb', 1_004_000, 1_094_000, false]);
  t.leave('bbbbbbbb', 1);
  t.leave('bbbbbbbb', 2);
});

test('a call answered for under five seconds leaves no summary line', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.setTick(ms => ctx.mock.timers.tick(ms));
  t.talk('bbbbbbbb', 4000);
  assert.equal(t.rows('call_summary').length, 0);
  assert.equal(t.rows('missed_call').length, 0, 'it was answered, so it is not missed either');
  assert.equal(t.events('new-message').length, 0);
  ctx.mock.timers.tick(120000);
  t.talk('bbbbbbbb', 5000);
  assert.equal(t.rows('call_summary').length, 1, 'five seconds is a call');
});

test('a quick reconnect updates the last summary in place, so nobody counts a second unread line', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.setTick(ms => ctx.mock.timers.tick(ms));
  t.talk('bbbbbbbb', 120000);
  const [first] = t.rows('call_summary');
  const before = t.events('new-message').length;
  ctx.mock.timers.tick(20000);
  t.talk('bbbbbbbb', 60000);
  const rows = t.rows('call_summary');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, first.id, 'the same row, so a read position past it stays read');
  assert.equal(rows[0].created_at, first.created_at);
  assert.deepEqual(JSON.parse(rows[0].content), { durationSec: 180 });
  assert.equal(t.events('new-message').length, before, 'no new message for clients to count');
  assert.equal(t.events('message-deleted').length, 0);
  const updated = t.events('call-summary-updated', 'channel:bbbbbbbb');
  assert.equal(updated.length, 1);
  assert.deepEqual(updated[0].data, {
    channelCode: 'bbbbbbbb',
    message: { id: first.id, user_id: 1, username: 'Una', content: JSON.stringify({ durationSec: 180 }), type: 'call_summary', system: true, silent: true, created_at: first.created_at.replace(' ', 'T') + 'Z' },
  });
  // A third reconnect still folds into the same line.
  ctx.mock.timers.tick(20000);
  t.talk('bbbbbbbb', 30000);
  assert.deepEqual(t.rows('call_summary').map(r => [r.id, JSON.parse(r.content).durationSec]), [[first.id, 210]]);
});

test('a summary that fails to store tells nobody about it', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.setTick(ms => ctx.mock.timers.tick(ms));
  t.talk('bbbbbbbb', 120000);
  const seen = t.events('new-message').length;
  const prepare = t.db.prepare.bind(t.db);
  t.db.prepare = sql => {
    const stmt = prepare(sql);
    if (!/^(UPDATE|INSERT)/.test(sql)) return stmt;
    return { run: () => { throw new Error('SQLITE_BUSY'); }, get: () => { throw new Error('SQLITE_BUSY'); } };
  };
  const warn = ctx.mock.method(console, 'warn', () => {});
  ctx.mock.timers.tick(20000);
  t.talk('bbbbbbbb', 60000); // would merge
  ctx.mock.timers.tick(120000);
  t.talk('bbbbbbbb', 60000); // would be a new line
  assert.equal(warn.mock.callCount(), 2);
  assert.equal(t.events('new-message').length, seen);
  assert.equal(t.events('call-summary-updated').length, 0);
  assert.equal(t.events('message-deleted').length, 0);
});

test('a summary is kept apart when the next call comes after a minute or after other messages', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.setTick(ms => ctx.mock.timers.tick(ms));
  t.talk('bbbbbbbb', 30000);
  ctx.mock.timers.tick(61000);
  t.talk('bbbbbbbb', 30000);
  assert.equal(t.rows('call_summary').length, 2, 'more than a minute apart');
  ctx.mock.timers.tick(10000);
  t.db.prepare("INSERT INTO messages (channel_id, user_id, content) VALUES (1, 2, 'hi')").run();
  t.talk('bbbbbbbb', 30000);
  assert.equal(t.rows('call_summary').length, 3, 'someone wrote in between');
  ctx.mock.timers.tick(10000);
  t.talk('dddddddd', 30000);
  assert.equal(t.rows('call_summary').length, 4, 'another DM is another conversation');
  assert.equal(t.events('message-deleted').length, 0);
});

test('stored call lines are silent and carry the time the live line showed', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const t = setup();
  t.setTick(ms => ctx.mock.timers.tick(ms));
  t.enter('bbbbbbbb', 1);
  t.leave('bbbbbbbb', 1);
  ctx.mock.timers.tick(120000);
  t.talk('bbbbbbbb', 30000);
  for (const type of ['missed_call', 'call_summary']) {
    const [row] = t.rows(type);
    assert.equal(row.silent, 1, type);
    const live = t.events('new-message').find(e => e.data.message.id === row.id).data.message;
    assert.equal(live.silent, true);
    assert.equal(live.created_at, row.created_at.replace(' ', 'T') + 'Z', type);
  }
});
