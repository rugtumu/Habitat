'use strict';
// Habitat: a line the server wrote under a member's name (a call summary,
// missed call, welcome or group notice) cannot be rewritten by that member
// on the Postgres preview either. The SQLite path is covered end to end in
// habitatVoiceRejoinOwner.integration.test.js.
//   node --test test/habitatSystemLineEdit.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// The handler's imports reach the auth module, which wants a secret and a
// data folder; neither is used here. Some of those modules keep timers
// running, so the process is ended once the tests are done.
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'habitat-system-line-edit-'));
process.env.HAVEN_DATA_DIR = DATA;
process.env.JWT_SECRET = 'habitat-system-line-edit-secret';
delete process.env.HAVEN_DATABASE_URL;
test.after(() => {
  fs.rmSync(DATA, { recursive: true, force: true });
  setImmediate(() => process.exit(0));
});
const { createPostgresMessageActions } = require('../src/socketHandlers/postgresMessageActions');

function fakeDb(message) {
  const writes = [];
  const channel = { id: 7, code: 'cccccccc', name: 'general', is_dm: 0, is_group: 0, is_forum: 0 };
  const tx = {
    kind: 'postgres',
    prepare(sql) {
      return {
        get: async () => {
          if (/FROM channels c/.test(sql)) return channel;
          if (/FROM channel_members/.test(sql)) return { 1: 1 };
          if (/FROM messages m/.test(sql)) return message;
          if (/server_settings/.test(sql)) return null;
          return null;
        },
        all: async () => [],
        run: async (...args) => { writes.push({ sql, args }); return { changes: 1 }; },
      };
    },
  };
  return { writes, db: { kind: 'postgres', withTransaction: fn => fn(tx), prepare: tx.prepare } };
}

const socket = { user: { id: 1, username: 'una', isAdmin: true }, connected: true, emit() {}, join() {} };
const io = { sockets: { adapter: { rooms: new Map() }, sockets: new Map() }, to: () => ({ emit() {} }) };

for (const type of ['call_summary', 'missed_call', 'welcome', 'notice']) {
  test(`the author of a ${type} line cannot edit it`, async () => {
    const { db, writes } = fakeDb({ id: 5, user_id: 1, content: '{"durationSec":60}', is_archived: 0, type });
    const actions = createPostgresMessageActions(io, db, async () => []);
    await assert.rejects(
      actions.edit(socket, { messageId: 5, channelCode: 'cccccccc', content: '{"durationSec":360000}' }),
      { message: 'This message cannot be edited' },
    );
    assert.equal(writes.filter(w => /UPDATE messages/.test(w.sql)).length, 0);
  });
}

test('an ordinary message of someone else still gets the usual refusal', async () => {
  const { db } = fakeDb({ id: 5, user_id: 2, content: 'hi', is_archived: 0, type: 'user' });
  const actions = createPostgresMessageActions(io, db, async () => []);
  await assert.rejects(
    actions.edit(socket, { messageId: 5, channelCode: 'cccccccc', content: 'changed' }),
    { message: 'You can only edit your own messages' },
  );
});
