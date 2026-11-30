// Habitat fork: DM calls sound and read like Discord's. The caller hears a
// ringback until someone answers, the person called hears a brighter ring,
// and the conversation keeps a timer. The closing line for each answered
// call is a message the server stores (type 'call_summary').
// Each pattern is [frequency in Hz, start, length] in seconds, repeated every `every` ms.
const CALL_TONES = Object.freeze({
  ringback: Object.freeze({ every: 3000, gain: 0.22, wave: 'sine', notes: Object.freeze([[587, 0, 0.36], [740, 0.46, 0.5]]) }),
  incoming: Object.freeze({ every: 2000, gain: 0.3, wave: 'triangle', notes: Object.freeze([[784, 0, 0.14], [988, 0.17, 0.14], [1175, 0.34, 0.32]]) }),
});
// The server stops ringing after 45 seconds (RING_MS in src/dmCalls.js).
const RINGBACK_MS = 45000;
// A count that drops to zero and comes straight back is one call, not two:
// leaving clears our own count before the server's next snapshot arrives.
const CALL_END_GRACE_MS = 1500;
// A held ring can reach us just before the roster that starts the ringback.
const HELD_RING_MS = 5000;

export default {
_setupCallListeners() {
  this._callRings = new Map();
  this.socket.on('dm-call-ring', (c) => this._ringIncomingCall(c));
  this.socket.on('dm-call-ring-stop', (d) => this._endIncomingCall(d.code, d.reason, d.callerName));
  this.socket.on('dm-call-ended', (d) => this._endIncomingCall(d.code, 'ended'));
  this.socket.on('dm-call-declined', (d) => d.userId !== this.user?.id && this._showToast(t('calls.declined', { name: this._getNickname(d.userId, d.username) }), 'info'));
  this.socket.on('dm-call-unanswered', (d) => {
    // Habitat fork: nobody is ringing any more, so the ringback stops even if the member stays in the call.
    const placed = this._dmCallLog?.get(d.code);
    if (placed) placed.unanswered = true;
    this._stopCallTone('ringback', d.code);
    if (!this.voice?.inVoice || this.voice.currentChannel !== d.code) return;
    this._showToast(t(d.reason === 'declined' ? 'calls.declined_all' : 'calls.no_answer'), 'info');
    this._leaveVoice();
  });
  // Habitat fork: the server held this ring back (its repeat-call limit), so
  // nobody hears it. Stop the ringback and say why; the caller may stay.
  this.socket.on('dm-call-ring-held', (d) => {
    if (!d?.code || !this.voice?.inVoice || this.voice.currentChannel !== d.code) return;
    this._heldRing = { code: d.code, at: Date.now() };
    const placed = this._dmCallLog?.get(d.code);
    if (placed) placed.unanswered = true;
    this._stopCallTone('ringback', d.code);
    this._showToast(t('habitat.callRetryLater'), 'info');
  });
  this.socket.on('call-summary-updated', (d) => this._updateCallSummary(d));
  this.socket.on('dm-call-state', (d) => {
    this._resumeCallTimers(d.calls || []);
    (d.calls || []).filter(c => c.ringing && c.expiresAt > Date.now()).forEach(c => this._ringIncomingCall(c));
  });
},

// Habitat fork: a quick reconnect rewrites the last summary in place
// (src/dmCalls.js). Only the drawn words change: the line was counted unread
// once, when it first arrived, and is not counted again.
_updateCallSummary(data) {
  const msg = data?.message;
  if (!msg || msg.type !== 'call_summary' || !Number.isInteger(msg.id)) return;
  let seconds = null;
  try { seconds = JSON.parse(msg.content)?.durationSec; } catch { /* not a duration: keep the drawn line */ }
  if (!Number.isFinite(seconds) || seconds < 0) return;
  const text = this._callSummaryText({ callerId: msg.user_id, callerName: msg.real_username || msg.username }, seconds * 1000);
  document.querySelectorAll(`.call-notice[data-msg-id="${msg.id}"]`).forEach(line => { line.textContent = text; });
},

// Habitat fork: a reload used to restart the call timer at zero. The server
// says when the call was answered by its own clock and what that clock reads
// now, so only the difference is used and a skewed device clock does not matter.
_resumeCallTimers(list) {
  const answered = this._dmCallAnswered || (this._dmCallAnswered = new Map());
  let changed = false;
  for (const c of list) {
    if (!c?.code || !Number.isFinite(c.answeredAt) || !Number.isFinite(c.now)) continue;
    const at = Date.now() - Math.max(0, c.now - c.answeredAt);
    answered.set(c.code, at);
    const call = this._dmCallLog?.get(c.code);
    if (call?.connectedAt && call.connectedAt !== at) { call.connectedAt = at; changed = true; }
  }
  if (changed && typeof CustomEvent === 'function') document.dispatchEvent?.(new CustomEvent('haven:dm-call-change'));
},
_callTitle(c) {
  return c.isGroup ? (c.groupName || t('calls.group')) : this._getNickname(c.callerId, c.callerName);
},
_callNotify(title, body, code) {
  if (document.hasFocus()) return;
  try {
    window.havenDesktop?.notify ? window.havenDesktop.notify(title, body, { channelCode: code, silent: true })
      : (window.Notification?.permission === 'granted' && new Notification(title, { body, tag: `haven-call-${code}` }));
  } catch (err) { console.warn('[Calls] could not show the call notification', err); }
},
_ringIncomingCall(c) {
  if (!c?.code || this._callRings.has(c.code) || (this.voice?.inVoice && this.voice.currentChannel === c.code)) return;
  // Habitat fork: a call put away with Escape does not come back with the reconnect snapshot.
  if (this._ignoredCalls?.has(`${c.code}:${c.startedAt}`)) return;
  // Calls are DMs, which still come through a muted server; a caller you
  // muted for yourself, or a muted conversation, rings quietly.
  let muted = this._mutedUserIds?.().has(Number(c.callerId)) || false;
  try { muted = muted || JSON.parse(localStorage.getItem('haven_muted_channels') || '[]').includes(c.code); } catch { /* corrupt mute list: only a muted caller counts */ }
  const caller = this._getNickname(c.callerId, c.callerName);
  // Habitat fork: a centred card with the caller's face, and round Decline,
  // video and Accept buttons. The labels stay in the buttons for screen
  // readers and for Haven's own pill styling.
  const el = document.createElement('div');
  el.className = 'call-ring';
  el.dataset.callCode = c.code;
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'false');
  el.innerHTML = '<div class="call-ring-face" aria-hidden="true"></div><div class="call-ring-text"><div class="call-ring-title"></div><div class="call-ring-sub"></div></div>'
    + '<div class="call-ring-actions"><button type="button" class="call-ring-decline"><span class="call-ring-icon" data-habitat-mark="hangup" aria-hidden="true">✕</span><span class="call-ring-label"></span></button>'
    + '<button type="button" class="call-ring-video"><span class="call-ring-icon" data-habitat-mark="camera" aria-hidden="true">📹</span><span class="call-ring-label"></span></button>'
    + '<button type="button" class="call-ring-accept"><span class="call-ring-icon" data-habitat-mark="call" aria-hidden="true">📞</span><span class="call-ring-label"></span></button></div>';
  const title = el.querySelector('.call-ring-title');
  const sub = el.querySelector('.call-ring-sub');
  title.textContent = this._callTitle(c);
  sub.textContent = c.isGroup ? t('calls.incoming_group', { name: caller }) : t('habitat.callIncoming');
  title.id = `call-ring-title-${c.code}`;
  sub.id = `call-ring-sub-${c.code}`;
  el.setAttribute('aria-labelledby', title.id);
  el.setAttribute('aria-describedby', sub.id);
  this._paintCallFace(el.querySelector('.call-ring-face'), c);
  const accept = el.querySelector('.call-ring-accept');
  const video = el.querySelector('.call-ring-video');
  const decline = el.querySelector('.call-ring-decline');
  for (const [button, label] of [[accept, t('calls.accept')], [video, t('habitat.callAcceptVideo')], [decline, t('calls.decline')]]) {
    button.querySelector('.call-ring-label').textContent = label;
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  accept.addEventListener('click', () => this._acceptCall(c.code));
  video.addEventListener('click', () => this._acceptCall(c.code, true));
  decline.addEventListener('click', () => this._declineCall(c.code));
  // Escape puts the card away without telling the caller, like ignoring a
  // phone; the ring times out on the server and leaves the missed-call line.
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    (this._ignoredCalls || (this._ignoredCalls = new Set())).add(`${c.code}:${c.startedAt}`);
    this._endIncomingCall(c.code, 'ignored');
  });
  let stack = document.getElementById('call-ring-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'call-ring-stack';
    document.body.appendChild(stack);
  }
  stack.appendChild(el);
  // Focus goes to Accept, as in Discord, unless the member is typing: a
  // keystroke meant for the draft must not answer a call.
  const typing = document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
  const returnFocus = typing ? null : document.activeElement;
  if (!typing) setTimeout(() => { if (el.isConnected) accept.focus({ preventScroll: true }); }, 0);
  const remaining = Math.max(1000, (c.expiresAt || Date.now() + RINGBACK_MS) - Date.now());
  const loud = !muted;
  if (loud) this._startCallTone('incoming', c.code, remaining);
  const timer = setTimeout(() => this._endIncomingCall(c.code, 'missed', c.callerName), remaining);
  this._callRings.set(c.code, { el, loud, timer, call: c, returnFocus });
  this._callNotify(this._callTitle(c), c.isGroup ? t('calls.incoming_group', { name: caller }) : t('calls.notify_body', { name: caller }), c.code);
},
_endIncomingCall(code, reason, callerName) {
  const r = this._callRings?.get(code);
  if (!r) return;
  clearTimeout(r.timer);
  const hadFocus = r.el.contains?.(document.activeElement);
  r.el.remove();
  this._callRings.delete(code);
  // Habitat fork: the ring belongs to its call; another call still ringing keeps the sound.
  if (this._stopCallTone('incoming', code)) {
    const next = [...this._callRings.values()].find(ring => ring.loud);
    if (next) this._startCallTone('incoming', next.call.code, Math.max(1000, (next.call.expiresAt || 0) - Date.now()));
  }
  if (hadFocus && r.returnFocus?.isConnected && reason !== 'answered') r.returnFocus.focus?.({ preventScroll: true });
  if (reason !== 'missed') return;
  const name = this._getNickname(r.call.callerId, callerName || r.call.callerName);
  this._showToast(t('calls.missed', { name }), 'info', { label: t('calls.call_back'), onClick: () => this._acceptCall(code) }, 8000);
  this._callNotify(t('calls.missed_title'), t('calls.missed', { name }), code);
},
async _acceptCall(code, video = false) {
  this._endIncomingCall(code, 'answered');
  this._closeDMPiP?.();
  await this.switchChannel(code);
  // Habitat fork: key lookup may finish after the caller has navigated to another room.
  if (this.currentChannel !== code) return;
  await this._joinVoice(code);
  // Habitat fork: open the camera only for an explicit video call that joined its intended room.
  if (video && this.currentChannel === code && this.voice?.inVoice && this.voice.currentChannel === code &&
      !this.voice.isWebcamActive && document.getElementById('voice-cam-btn')?.disabled === false) await this._toggleWebcam();
},
_declineCall(code) {
  this.socket.emit('dm-call-decline', { code });
  this._endIncomingCall(code, 'declined');
},
_labelCallButton() {
  // Habitat fork: Haven relabels the call button on every voice count change,
  // which is exactly when a DM call can start, connect or end.
  this._syncDmCalls?.();
  const label = document.querySelector('#voice-join-btn span');
  if (!label) return;
  const ch = this.channels?.find(c => c.code === this.currentChannel);
  label.textContent = ch?.is_dm ? t((this.voiceCounts?.[ch.code] || 0) > 0 ? 'calls.join' : 'calls.start') : t('voice.join');
},

// ── Habitat fork: call face, tones, timer and closing line ──

_paintCallFace(host, c) {
  if (!host) return;
  const ch = this.channels?.find(channel => channel.code === c.code);
  const target = !c.isGroup && ch?.dm_target && String(ch.dm_target.id) === String(c.callerId) ? ch.dm_target : null;
  const name = this._callTitle(c) || '?';
  host.textContent = '';
  if (target?.avatar) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = target.avatar;
    host.appendChild(img);
  } else host.textContent = Array.from(name)[0] || '?';
  if (target?.avatarShape) host.dataset.shape = target.avatarShape;
},

// 0:42 → "00:42", 754 s → "12:34", over an hour → "1:02:03".
_formatCallDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  const pad = n => String(n).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
},

// How long a call lasted, in words for the closing line.
_callLength(ms) {
  const minutes = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
  if (minutes < 1) return t('habitat.callFewSeconds');
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const minuteWords = n => n === 1 ? t('habitat.callMinute') : t('habitat.callMinutes', { n });
  if (!hours) return minuteWords(minutes);
  const hourWords = hours === 1 ? t('habitat.callHour') : t('habitat.callHours', { n: hours });
  return rest ? t('habitat.callAnd', { a: hourWords, b: minuteWords(rest) }) : hourWords;
},

_callSummaryText(call, ms) {
  const duration = this._callLength(ms);
  if (call.callerId != null && String(call.callerId) === String(this.user?.id)) return t('habitat.callSummaryOwn', { duration });
  return t('habitat.callSummary', { name: this._getNickname(call.callerId, call.callerName) || call.callerName || '', duration });
},

_callToneAllowed(kind) {
  const n = this.notifications;
  if (!n?._getCtx || !(n._level?.() > 0)) return false;
  // The caller's own ringback follows the speakers they hear the call on.
  if (kind === 'ringback') return !this.voice?.isDeafened;
  return this.userStatus !== 'dnd';
},

_playCallTone(kind) {
  const pattern = CALL_TONES[kind];
  if (!pattern || !this._callToneAllowed(kind)) return false;
  try {
    const n = this.notifications;
    const ctx = n._getCtx();
    const level = n._level();
    const peak = Math.max(0.0002, level * level * pattern.gain);
    const start = ctx.currentTime + 0.02;
    for (const [frequency, at, length] of pattern.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = pattern.wave;
      osc.frequency.setValueAtTime(frequency, start + at);
      // A short rise and fall: a tone that starts or stops at full level clicks.
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(peak, start + at + 0.03);
      gain.gain.setValueAtTime(peak, start + at + length - 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start + at);
      osc.stop(start + at + length + 0.02);
    }
    return true;
  } catch (err) {
    console.warn('[Calls] could not play the call tone', err);
    return false;
  }
},

// One ringback and one incoming ring at most. Starting the same tone for
// the same call again changes nothing; a tone stops by itself at `maxMs`.
_startCallTone(kind, code, maxMs = RINGBACK_MS) {
  if (!CALL_TONES[kind]) return false;
  const tones = this._callTones || (this._callTones = {});
  if (tones[kind]?.code === code) return false;
  this._stopCallTone(kind);
  const tone = { code, interval: null, deadline: null, audio: null };
  tones[kind] = tone;
  // Habitat fork: an incoming call rings with the server's call sound, looped, when one is set.
  const custom = kind === 'incoming' && this._callToneAllowed(kind) && this.notifications._customUrl?.(this.notifications.serverSounds?.call);
  if (custom) {
    const level = this.notifications._level();
    tone.audio = new Audio(custom);
    tone.audio.loop = true;
    tone.audio.volume = Math.max(0, Math.min(1, level * level));
    tone.audio.play().catch(() => { /* autoplay blocked until the next click; the ring card still shows */ });
  } else {
    this._playCallTone(kind);
    tone.interval = setInterval(() => this._playCallTone(kind), CALL_TONES[kind].every);
  }
  tone.deadline = setTimeout(() => this._stopCallTone(kind, code), Math.max(0, maxMs));
  return true;
},

_stopCallTone(kind, code) {
  const tone = this._callTones?.[kind];
  if (!tone || (code !== undefined && tone.code !== code)) return false;
  clearInterval(tone.interval);
  clearTimeout(tone.deadline);
  tone.audio?.pause();
  this._callTones[kind] = null;
  return true;
},

_callToneCode(kind) {
  return this._callTones?.[kind]?.code ?? null;
},

// Follows every DM's call from the voice counts Haven already keeps: who
// placed it, when a second person arrived, and when it ended. The ringback
// plays while the member placed the call and is still alone in it.
_syncDmCalls(now = Date.now()) {
  const calls = this._dmCallLog || (this._dmCallLog = new Map());
  const voice = this.voice;
  let changed = false;
  for (const ch of this.channels || []) {
    if (!ch?.is_dm) continue;
    const code = ch.code;
    const count = this.voiceCounts?.[code] || 0;
    const joined = !!(voice?.inVoice && voice.currentChannel === code);
    let call = calls.get(code);
    if (count > 0 && !call) {
      const ring = this._callRings?.get(code)?.call;
      const people = this.voiceChannelUsers?.[code] || [];
      const first = people.find(u => String(u?.id) !== String(this.user?.id)) || people[0];
      // Answering seeds our own entry before the server's snapshot lists the caller.
      const placedByMe = joined && count === 1 && people.every(u => String(u?.id) === String(this.user?.id));
      const held = this._heldRing?.code === code && now - this._heldRing.at < HELD_RING_MS;
      call = {
        since: now, connectedAt: count > 1 ? (this._dmCallAnswered?.get(code) ?? now) : 0, pairEndedAt: 0, emptyAt: 0, placedByMe, unanswered: held, ringing: false,
        callerId: placedByMe ? this.user?.id : (ring?.callerId ?? first?.id ?? null),
        callerName: placedByMe ? (this.user?.displayName || this.user?.username || '') : (ring?.callerName ?? first?.username ?? ''),
      };
      calls.set(code, call);
      changed = true;
    }
    if (!call) continue;
    if (count === 0) {
      this._stopCallTone('ringback', code);
      if (!call.emptyAt) {
        call.emptyAt = now;
        if (!call.pairEndedAt && call.connectedAt) call.pairEndedAt = now;
        setTimeout(() => this._syncDmCalls(), CALL_END_GRACE_MS + 50);
        changed = true;
      } else if (now - call.emptyAt >= CALL_END_GRACE_MS) {
        calls.delete(code);
        this._dmCallAnswered?.delete(code);
        changed = true;
      }
      continue;
    }
    if (call.emptyAt) { call.emptyAt = 0; changed = true; }
    if (count > 1) {
      if (!call.connectedAt) { call.connectedAt = this._dmCallAnswered?.get(code) ?? now; changed = true; }
      if (call.pairEndedAt) { call.pairEndedAt = 0; changed = true; }
    } else if (call.connectedAt && !call.pairEndedAt) {
      call.pairEndedAt = now;
      changed = true;
    }
    const ringing = joined && call.placedByMe && !call.connectedAt && !call.unanswered && now - call.since < RINGBACK_MS;
    if (ringing) this._startCallTone('ringback', code, RINGBACK_MS - (now - call.since));
    else this._stopCallTone('ringback', code);
    if (ringing !== call.ringing) { call.ringing = ringing; changed = true; }
  }
  // A ringback with no call behind it (the DM closed, the list reloaded) stops too.
  const ringback = this._callToneCode('ringback');
  if (ringback && !calls.get(ringback)?.ringing) this._stopCallTone('ringback', ringback);
  if (changed && typeof CustomEvent === 'function') document.dispatchEvent?.(new CustomEvent('haven:dm-call-change'));
  return changed;
},

// What the layout needs to draw a DM call: null when there is none.
_dmCallInfo(code, now = Date.now()) {
  const call = this._dmCallLog?.get(code);
  if (!call || call.emptyAt) return null;
  const end = call.pairEndedAt || now;
  return {
    ringing: !!call.ringing, connected: !!call.connectedAt && !call.pairEndedAt,
    elapsed: call.connectedAt ? end - call.connectedAt : 0,
    joined: !!(this.voice?.inVoice && this.voice.currentChannel === code), callerId: call.callerId,
  };
},
};
