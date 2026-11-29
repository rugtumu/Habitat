'use strict';

// Habitat fork: avatar decorations and profile effects. Only ids listed in
// the two manifests are stored or handed out, null clears, and both reach the
// profile card, the session and the member list so others see a change live.
//
//   node --test test/habitatCosmetics.test.js
//   HAVEN_TEST_POSTGRES_URL=postgres://... node --test test/habitatCosmetics.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { io } = require('socket.io-client');
const { createHarness, wait } = require('./socketServerHarness');
const cosmetics = require('../src/habitatCosmetics');

const ROOT = path.join(__dirname, '..', 'public', 'habitat-cosmetics');
const listed = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).map(item => item.id);

const BAD = [
  'not-listed', '', ' ember-fox', 'Ember-Fox', 'ember-fox.svg', '../ember-fox', '/uploads/x.png',
  'https://evil.example/x.svg', 'ember-fox?x=1', 42, true, {}, [], undefined,
];

test('the whitelist is read from both manifests and refuses everything else', () => {
  const decorations = listed('decorations/manifest.json');
  const effects = listed('effects/manifest.json');
  assert.equal(decorations.length, 24);
  assert.equal(effects.length, 20);
  assert.deepEqual([...cosmetics.DECORATIONS], decorations);
  assert.deepEqual([...cosmetics.PROFILE_EFFECTS], effects);
  for (const id of decorations) {
    assert.equal(cosmetics.cleanDecoration(id), id);
    assert.ok(fs.existsSync(path.join(ROOT, 'decorations', id + '.svg')), id + ' animated file');
    assert.ok(fs.existsSync(path.join(ROOT, 'decorations', id + '.static.svg')), id + ' still file');
  }
  for (const id of effects) {
    assert.equal(cosmetics.cleanProfileEffect(id), id);
    assert.ok(fs.existsSync(path.join(ROOT, 'effects', id + '.svg')), id + ' animated file');
    assert.ok(fs.existsSync(path.join(ROOT, 'effects', id + '.static.svg')), id + ' still file');
  }
  assert.equal(cosmetics.cleanDecoration(null), null);
  assert.equal(cosmetics.cleanProfileEffect(null), null);
  for (const bad of BAD) {
    assert.equal(cosmetics.cleanDecoration(bad), undefined, 'decoration ' + JSON.stringify(bad));
    assert.equal(cosmetics.cleanProfileEffect(bad), undefined, 'effect ' + JSON.stringify(bad));
  }
  // A decoration id is not an effect id and the other way round.
  assert.equal(cosmetics.cleanProfileEffect(decorations[0]), undefined);
  assert.equal(cosmetics.cleanDecoration(effects[0]), undefined);
  // A stored value that is no longer listed is shown as none.
  assert.equal(cosmetics.shownDecoration('retired-one'), null);
  assert.equal(cosmetics.shownProfileEffect(decorations[0]), null);
});

test('the PostgreSQL baseline and the SQLite migration both carry the two columns', () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'src/db/postgres/001-schema.sql'), 'utf8');
  const users = schema.slice(schema.indexOf('CREATE TABLE "users"'), schema.indexOf(');', schema.indexOf('CREATE TABLE "users"')));
  assert.match(users, /"decoration" TEXT DEFAULT NULL/);
  assert.match(users, /"profile_effect" TEXT DEFAULT NULL/);
  const sqlite = fs.readFileSync(path.join(__dirname, '..', 'src/database.js'), 'utf8');
  assert.match(sqlite, /addColumn\('users', 'decoration', "TEXT DEFAULT NULL"\)/);
  assert.match(sqlite, /addColumn\('users', 'profile_effect', "TEXT DEFAULT NULL"\)/);
});

// ── SQLite: the running server ───────────────────────────────────────────
const h = createHarness(3561, 'habitat-cosmetics');
test.before(() => h.start());
test.after(() => h.stop());

function setCosmetic(sock, event, id) {
  const reply = event === 'set-decoration' ? 'decoration-updated' : 'profile-effect-updated';
  const saved = h.next(sock, reply);
  const refused = h.next(sock, 'error-msg');
  sock.emit(event, { id });
  return Promise.race([saved.then(d => d && { saved: d.id }), refused.then(e => e && { error: e })]);
}

async function card(sock, userId) {
  const got = h.next(sock, 'user-profile', p => p.id === userId);
  sock.emit('get-user-profile', { userId });
  return got;
}

async function sessionInfo(token) {
  const s = io('http://localhost:3561', { auth: { token }, transports: ['websocket'], forceNew: true });
  const info = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 5000);
    s.once('session-info', d => { clearTimeout(timer); resolve(d); });
  });
  s.disconnect();
  return info;
}

// The first account is the server's admin, who can create channels.
let admin = null;
const adminAccount = async () => (admin ||= await h.register('admin'));

test('SQLite: a listed decoration and effect are saved, shown and cleared; anything else is refused', async () => {
  const me = await adminAccount();
  const other = await h.register('looker');
  const sock = await h.connect(me.token);
  const viewer = await h.connect(other.token);

  let shown = await card(viewer, me.id);
  assert.equal(shown.decoration, null);
  assert.equal(shown.profileEffect, null);

  assert.deepEqual(await setCosmetic(sock, 'set-decoration', 'ember-fox'), { saved: 'ember-fox' });
  assert.deepEqual(await setCosmetic(sock, 'set-profile-effect', 'bakir-ocak'), { saved: 'bakir-ocak' });
  shown = await card(viewer, me.id);
  assert.equal(shown.decoration, 'ember-fox');
  assert.equal(shown.profileEffect, 'bakir-ocak');
  const info = await sessionInfo(me.token);
  assert.equal(info.decoration, 'ember-fox');
  assert.equal(info.profileEffect, 'bakir-ocak');

  for (const bad of BAD) {
    assert.deepEqual(await setCosmetic(sock, 'set-decoration', bad), { error: 'Invalid decoration' }, JSON.stringify(bad));
    assert.deepEqual(await setCosmetic(sock, 'set-profile-effect', bad), { error: 'Invalid profile effect' }, JSON.stringify(bad));
  }
  shown = await card(viewer, me.id);
  assert.equal(shown.decoration, 'ember-fox', 'a refused change leaves the saved one');
  assert.equal(shown.profileEffect, 'bakir-ocak');

  assert.deepEqual(await h.ask(viewer, 'get-user-cosmetics', { ids: [me.id, other.id, 999999, -1, 'x'] }), {
    users: [{ id: me.id, decoration: 'ember-fox', profileEffect: 'bakir-ocak' }, { id: other.id, decoration: null, profileEffect: null }]
      .sort((a, b) => a.id - b.id),
  });

  assert.deepEqual(await setCosmetic(sock, 'set-decoration', null), { saved: null });
  assert.deepEqual(await setCosmetic(sock, 'set-profile-effect', null), { saved: null });
  shown = await card(viewer, me.id);
  assert.equal(shown.decoration, null);
  assert.equal(shown.profileEffect, null);
});

test('SQLite: the member list carries the change to others in the channel', async () => {
  const M = await h.connect((await adminAccount()).token);
  const made = h.next(M, 'channels-list');
  M.emit('create-channel', { name: 'cosmetics' });
  const code = (await made).find(c => c.name === 'cosmetics').code;
  const ann = await h.register('ann');
  const bob = await h.register('bob');
  const A = await h.connect(ann.token);
  const B = await h.connect(bob.token);
  for (const s of [A, B]) { s.emit('join-channel', { code }); await wait(100); s.emit('enter-channel', { code }); }
  await wait(800);
  const lists = [];
  B.on('online-users', d => { if (d.channelCode === code) lists.push(d.users); });
  B.on('online-users-delta', d => { if (d.channelCode === code) lists.push(d.upsert || []); });
  assert.deepEqual(await setCosmetic(A, 'set-decoration', 'sakura-bough'), { saved: 'sakura-bough' });
  for (let i = 0; i < 30 && !lists.flat().some(u => u.id === ann.id && u.decoration === 'sakura-bough'); i++) await wait(100);
  assert.ok(lists.flat().some(u => u.id === ann.id && u.decoration === 'sakura-bough'), 'bob sees ann\'s decoration live');
});

test('SQLite: a stored id that is not listed is never handed out', async () => {
  const me = await h.register('stale');
  const sock = await h.connect(me.token);
  const db = new Database(path.join(h.dataDir, 'haven.db'));
  try {
    db.prepare('UPDATE users SET decoration = ?, profile_effect = ? WHERE id = ?').run('../../etc/passwd', 'retired', me.id);
  } finally {
    db.close();
  }
  const shown = await card(sock, me.id);
  assert.equal(shown.decoration, null);
  assert.equal(shown.profileEffect, null);
  const info = await sessionInfo(me.token);
  assert.equal(info.decoration, null);
  assert.equal(info.profileEffect, null);
  const asked = await h.ask(sock, 'get-user-cosmetics', { ids: [me.id] });
  assert.deepEqual(asked, { users: [{ id: me.id, decoration: null, profileEffect: null }] });
});

// ── PostgreSQL: the same reads and writes on the baseline schema ─────────
test('PostgreSQL: the columns store, read back and clear through userProfiles', {
  skip: !process.env.HAVEN_TEST_POSTGRES_URL,
}, async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-pg-cosmetics-'));
  const { Client } = require('../src/db/pgAddon').loadPg();
  const client = new Client({ connectionString: process.env.HAVEN_TEST_POSTGRES_URL });
  await client.connect();
  const schema = 'haven_cosmetics_' + crypto.randomBytes(8).toString('hex');
  await client.query(`CREATE SCHEMA "${schema}"`);
  const url = new URL(process.env.HAVEN_TEST_POSTGRES_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  const { PostgresDatabase } = require('../src/db/postgres');
  const db = new PostgresDatabase({ url: url.href });
  t.after(async () => {
    await db.close();
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
    fs.rmSync(data, { recursive: true, force: true });
  });
  const { initializePostgres } = require('../src/db/postgres/schema');
  await initializePostgres(db);
  const profile = require('../src/db/userProfiles');
  const user = await db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?) RETURNING id').get('cosmo', 'fixture');
  await profile.setDecoration(db, user.id, 'ember-fox');
  await profile.setProfileEffect(db, user.id, 'bakir-ocak');
  let card = profile.profileCard(await profile.readProfile(db, user.id), user.id, false);
  assert.equal(card.decoration, 'ember-fox');
  assert.equal(card.profileEffect, 'bakir-ocak');
  assert.deepEqual(await profile.cosmeticsFor(db, [user.id]), [{ id: user.id, decoration: 'ember-fox', profile_effect: 'bakir-ocak' }]);
  await profile.setDecoration(db, user.id, null);
  await profile.setProfileEffect(db, user.id, null);
  card = profile.profileCard(await profile.readProfile(db, user.id), user.id, false);
  assert.equal(card.decoration, null);
  assert.equal(card.profileEffect, null);
});
