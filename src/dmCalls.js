'use strict';
const { utcStamp } = require('./socketHandlers/helpers');
const RING_MS = 45000;
const RING_COOLDOWN_MS = 30000;
const RING_WINDOW_MS = 300000;
const RING_WINDOW_MAX = 6;
// Habitat fork: two members joining and leaving over and over must not fill
// a DM with summary lines. A call this short is a misclick, and a call that
// starts this soon after the last one ended continues it.
const SUMMARY_MIN_SEC = 5;
const SUMMARY_MERGE_MS = 60000;
module.exports = function createDmCalls({ io, db, voiceUsers, sendPushNotifications }) {
  const calls = new Map();
  const lastSummary = new Map();
  const ringLog = new Map();
  const mayRing = (userId, code, now) => {
    const recent = (ringLog.get(userId) || []).filter(r => now - r.at < RING_WINDOW_MS);
    ringLog.set(userId, recent);
    if (recent.some(r => r.code === code && now - r.at < RING_COOLDOWN_MS) || recent.length >= RING_WINDOW_MAX) return false;
    recent.push({ code, at: now });
    return true;
  };
  const channelOf = (code) => db.prepare('SELECT id, name, is_dm FROM channels WHERE code = ?').get(code);
  const membersOf = (channelId) => db.prepare('SELECT user_id FROM channel_members WHERE channel_id = ?').all(channelId).map(r => r.user_id);
  const inRoom = (code) => new Set(voiceUsers.get(code)?.keys() || []);
  const emitToUser = (userId, event, data) => {
    for (const [, s] of io.sockets.sockets) if (s.user && s.user.id === userId) s.emit(event, data);
  };
  // Habitat fork: answeredAt and the server's own clock let a reloaded page
  // resume the call timer instead of starting it at zero.
  const describe = (code, call) => ({
    code, callerId: call.callerId, callerName: call.callerName, isGroup: call.isGroup,
    groupName: call.isGroup ? call.name : null, startedAt: call.startedAt, expiresAt: call.startedAt + RING_MS,
    answeredAt: call.answeredAt || null, now: Date.now(),
  });
  // Habitat fork: how long a held-back caller should wait before ringing again.
  const ringWait = (userId, code, now) => {
    const recent = (ringLog.get(userId) || []).filter(r => now - r.at < RING_WINDOW_MS);
    const same = recent.filter(r => r.code === code && now - r.at < RING_COOLDOWN_MS).map(r => r.at + RING_COOLDOWN_MS);
    const full = recent.length >= RING_WINDOW_MAX ? [recent[0].at + RING_WINDOW_MS] : [];
    return Math.max(1, Math.ceil((Math.max(now, ...same, ...full) - now) / 1000));
  };
  function tellCallerIfAlone(code, call, reason) {
    const room = inRoom(code);
    if (room.size === 1 && room.has(call.callerId) && call.ringing.size === 0) {
      emitToUser(call.callerId, 'dm-call-unanswered', { code, reason });
    }
  }
  // Habitat fork: the stored row is silent and carries the time the live line
  // showed, as a reload draws it.
  const callLine = (row, userId, username, content, type) => ({
    id: Number(row.id), user_id: userId, username, content, type, system: true, silent: true, created_at: utcStamp(row.created_at),
  });
  function storeCallLine(code, call, type, content, userId = call.callerId, username = call.callerName) {
    const row = db.prepare('INSERT INTO messages (channel_id, user_id, content, type, silent) VALUES (?, ?, ?, ?, 1) RETURNING id, created_at').get(call.channelId, userId, content, type);
    // Emitted only once the row is stored, never from inside a transaction.
    io.to(`channel:${code}`).emit('new-message', {
      channelCode: code,
      message: { ...callLine(row, userId, username, content, type), reply_to: null, replyContext: null, reactions: [], edited_at: null },
    });
    return Number(row.id);
  }
  function postMissed(code, call) {
    try { storeCallLine(code, call, 'missed_call', `Missed call from ${call.callerName}`); } catch (err) { console.warn('[calls] Could not record a missed call:', err.message); }
  }
  // Habitat fork: an answered call leaves a line too, so its length survives
  // a reload and reaches the member who was away. The content holds only the
  // number; the caller is the row's author and the client draws the words.
  function postSummary(code, call, endedAt) {
    let durationSec = Math.max(0, Math.round((endedAt - call.answeredAt) / 1000));
    if (durationSec < SUMMARY_MIN_SEC) return;
    try {
      // A reconnect folds into the last line while nothing was written after it.
      const last = lastSummary.get(code);
      for (const [k, v] of lastSummary) if (endedAt - v.endedAt > SUMMARY_MERGE_MS) lastSummary.delete(k);
      lastSummary.delete(code);
      const merge = !!last && call.startedAt - last.endedAt <= SUMMARY_MERGE_MS &&
        db.prepare('SELECT MAX(id) AS id FROM messages WHERE channel_id = ?').get(call.channelId)?.id === last.id;
      const author = merge ? last : call;
      if (merge) durationSec += last.durationSec;
      const content = JSON.stringify({ durationSec });
      // Habitat fork: a reconnect rewrites the last line in place. A new row
      // and a delete made every member away from the DM count one more unread
      // line per reconnect, because a deleted message never uncounts.
      const kept = merge
        ? db.prepare("UPDATE messages SET content = ? WHERE id = ? AND type = 'call_summary' RETURNING id, created_at").get(content, last.id)
        : null;
      if (kept) {
        io.to(`channel:${code}`).emit('call-summary-updated', { channelCode: code, message: callLine(kept, author.callerId, author.callerName, content, 'call_summary') });
      }
      const id = kept ? Number(kept.id) : storeCallLine(code, call, 'call_summary', content, author.callerId, author.callerName);
      lastSummary.set(code, { id, durationSec, endedAt, callerId: author.callerId, callerName: author.callerName });
    } catch (err) { console.warn('[calls] Could not record a call summary:', err.message); }
  }
  function ringTimeout(code) {
    const call = calls.get(code);
    if (!call) return;
    if (call.ringing.size && !call.answered) postMissed(code, call);
    for (const userId of call.ringing) emitToUser(userId, 'dm-call-ring-stop', { code, reason: 'missed', callerName: call.callerName });
    call.ringing.clear();
    tellCallerIfAlone(code, call, 'timeout');
  }
  function joined(code, user) {
    if (calls.has(code)) return sync(code);
    const ch = channelOf(code);
    if (!ch || !ch.is_dm) return;
    const room = inRoom(code);
    if (room.size !== 1 || !room.has(user.id)) return;
    const members = membersOf(ch.id);
    if (!members.includes(user.id)) return;
    const now = Date.now();
    const call = {
      channelId: ch.id, name: ch.name, callerId: user.id, callerName: user.displayName || user.username,
      isGroup: members.length > 2, startedAt: now, answered: false, ringing: new Set(mayRing(user.id, code, now) ? members.filter(id => id !== user.id) : []), timer: null,
      answeredAt: 0, pairEndedAt: 0,
    };
    calls.set(code, call);
    // Habitat fork: a held-back ring used to leave the caller hearing a
    // ringback for 45 seconds that nobody else could hear.
    if (call.ringing.size === 0 && members.length > 1) emitToUser(user.id, 'dm-call-ring-held', { code, retryAfter: ringWait(user.id, code, now) });
    if (call.ringing.size === 0) return;
    const ring = describe(code, call);
    for (const userId of call.ringing) emitToUser(userId, 'dm-call-ring', ring);
    call.timer = setTimeout(() => ringTimeout(code), RING_MS);
    try { sendPushNotifications?.(ch.id, code, call.isGroup ? ch.name : call.callerName, user.id, call.callerName, 'Incoming call'); } catch { /* push logs its own failures; it must never stop the in-app ring */ }
  }
  function sync(code) {
    const call = calls.get(code);
    if (!call) return;
    const room = inRoom(code);
    if (room.size === 0) {
      clearTimeout(call.timer);
      if (call.ringing.size && !call.answered) postMissed(code, call);
      if (call.answeredAt) postSummary(code, call, call.pairEndedAt || Date.now());
      for (const userId of call.ringing) emitToUser(userId, 'dm-call-ring-stop', { code, reason: 'ended', callerName: call.callerName });
      calls.delete(code);
      io.to(`channel:${code}`).emit('dm-call-ended', { code });
      return;
    }
    for (const userId of [...call.ringing]) {
      if (!room.has(userId)) continue;
      call.ringing.delete(userId);
      call.answered = true;
      emitToUser(userId, 'dm-call-ring-stop', { code, reason: 'answered' });
    }
    if (call.ringing.size === 0) clearTimeout(call.timer);
    // Habitat fork: the call is answered once two people are in it, and its
    // length runs until fewer than two are left (a quick rejoin continues it).
    const now = Date.now();
    if (room.size > 1) {
      if (!call.answeredAt) call.answeredAt = now;
      call.pairEndedAt = 0;
    } else if (call.answeredAt && !call.pairEndedAt) call.pairEndedAt = now;
  }
  function decline(code, user) {
    const call = calls.get(code);
    if (!call || !call.ringing.has(user.id)) return;
    call.ringing.delete(user.id);
    emitToUser(user.id, 'dm-call-ring-stop', { code, reason: 'declined' });
    io.to(`voice:${code}`).emit('dm-call-declined', { code, userId: user.id, username: user.displayName || user.username });
    if (call.ringing.size === 0) clearTimeout(call.timer);
    tellCallerIfAlone(code, call, 'declined');
  }
  function snapshotFor(socket) {
    const userId = socket.user?.id;
    if (!userId) return;
    const list = [];
    for (const [code, call] of calls) {
      if (!membersOf(call.channelId).includes(userId)) continue;
      list.push({ ...describe(code, call), ringing: call.ringing.has(userId) });
    }
    socket.emit('dm-call-state', { calls: list });
  }
  return { joined, sync, decline, snapshotFor };
};
