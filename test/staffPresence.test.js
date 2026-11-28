'use strict';

// Guards two rules that are easy to undo by accident:
//  - The server still distinguishes staff visibility when sending member data.
//    Habitat applies its own display rule to those records.
//  - A closed forum topic takes replies only from moderators and admins.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the All Members payload retains staff visibility of invisible members', () => {
  const admin = read('src/socketHandlers/admin.js');
  assert.match(admin, /const staffSeesInvisible = canSeeAll \|\| userHasPermission\(socket\.user\.id, 'view_audit_log'\);/);
  assert.match(admin, /u\.status === 'invisible' && u\.id !== socket\.user\.id && !staffSeesInvisible/);
});

test('a closed forum topic refuses replies from anyone but moderators and admins', () => {
  const messages = read('src/socketHandlers/messages.js');
  assert.match(messages, /if \(parent\.is_forum && parent\.closed && !socket\.user\.isAdmin &&\s*!userHasPermission\(socket\.user\.id, 'delete_message', channel\.id\)\) \{\s*return socket\.emit\('error-msg', 'This topic is closed'\);/);
});
