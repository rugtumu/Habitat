// Habitat fork: Haven sends English prose for these receipts, without locale keys.
const fixedToasts = new Map([
  ['Defaults for new members saved', 'defaults_saved'],
  ['Defaults for new members cleared', 'defaults_cleared'],
  ['Sent to everyone. Settings people picked themselves stay as they are', 'defaults_sent'],
  ['Category removed', 'category_removed'],
  ['Fetching playlist…', 'playlist_fetching'],
  ['🛡️ Channel exempt from auto-cleanup', 'cleanup_exempt'],
  ['Cleanup protection removed', 'cleanup_restored'],
  ['👋 New-member welcome messages will post in this channel', 'welcome_on'],
  ['Welcome messages disabled for this channel', 'welcome_off'],
  ['Slow mode disabled', 'slow_mode_off'],
  ['Default role set', 'role_set'],
  ['Default role cleared', 'role_cleared'],
  ['👥 Voice user limit removed', 'voice_limit_off'],
  ['🎙️ Voice bitrate set to auto', 'bitrate_auto'],
  ['⏱️ Self-destruct timer removed', 'timer_removed'],
  ['🔔 Channel notifications reset to default', 'notifications_reset'],
  ['📢 Channel set to announcement mode', 'announcement_on'],
  ['💤 AFK sub-channel disabled', 'afk_disabled'],
  ['Invite link updated', 'invite_updated'],
]);
const channelSettings = new Map(Object.entries({
  'Screen sharing': 'streams', 'Music sharing': 'music', 'Media uploads': 'media',
  'Voice chat': 'voice', 'Text chat': 'text', 'Read-only mode': 'read_only', Soundboard: 'soundboard',
  'Forum mode': 'forum', Private: 'private', NSFW: 'nsfw', Reactions: 'reactions',
  'Blog mode': 'forum_blog', 'Comments on pictures only': 'forum_blog_pics_only',
}));
const numericToasts = [
  [/^Slow mode set to (\d+)s$/, 'slow_mode'],
  [/^👥 Voice limit set to (\d+)$/, 'voice_limit'],
  [/^🎙️ Voice bitrate set to (\d+) kbps$/, 'bitrate'],
  [/^⏱️ Channel will clear messages every (\d+)h$/, 'clear_every'],
  [/^⏱️ Channel will self-destruct in (\d+)h$/, 'delete_after'],
  [/^💤 Idle people leave voice after (\d+) min$/, 'idle_leave'],
  [/^💤 AFK sub-channel set \((\d+)min timeout\)$/, 'afk_timeout'],
];

function noticeText(key, params) {
  return t(`habitat.server_notice.${key}`, params);
}

function refusalReason(message) {
  const wait = /^New accounts can't post links yet\. Try again in about (\d+) hours?\.$/.exec(message);
  if (wait) return noticeText(wait[1] === '1' ? 'link_wait_one' : 'link_wait_other', { n: wait[1] });
  const word = /^That message has a word this server does not allow \((.+)\)\.$/.exec(message);
  if (word) return noticeText('blocked_word', { group: word[1] });
  if (message === 'That link looks deliberately disguised, so it was blocked.') return t('automod.block.obfuscated');
  const masked = /^That link is labelled as one site but points to (\S+), so it was blocked\.$/.exec(message);
  if (masked) return t('automod.block.masked', { host: masked[1] });
  const link = /^Links to (\S+) aren't allowed here \((.+)\)\.$/.exec(message);
  if (link) {
    const reasons = new Map([
      ['unparseable host', 'unparseable_host'], ['domain is blocklisted', 'blocklisted'],
      ['loopback address', 'loopback'], ['links to a raw IP address are not allowed', 'raw_ip'],
      ['internationalized domain that looks like a lookalike', 'lookalike'],
      ['domain is not on the allowlist', 'not_allowed'],
    ]);
    return t('automod.block.link', { host: link[1], reason: reasons.has(link[2]) ? t(`automod.reason.${reasons.get(link[2])}`) : link[2] });
  }
  return message;
}

export default {
  _serverToastText(message) {
    if (fixedToasts.has(message)) return noticeText(fixedToasts.get(message));
    const category = /^Category set to "(.+)"$/s.exec(message);
    if (category) return noticeText('category_set', { name: category[1] });
    const toggle = /^(.+) (enabled|disabled) for this channel$/.exec(message);
    if (toggle && channelSettings.has(toggle[1])) {
      const setting = t(`channel_functions.${channelSettings.get(toggle[1])}`);
      return noticeText(toggle[2] === 'enabled' ? 'setting_on' : 'setting_off', { setting });
    }
    for (const [pattern, key] of numericToasts) {
      const match = pattern.exec(message);
      if (match) return noticeText(key, { n: match[1] });
    }
    return message;
  },

  _clearRefusedSend(inputId) {
    const notice = document.getElementById(inputId + '-refused');
    if (notice) notice.hidden = true;
  },

  // Habitat fork: the refusal belongs to the sending composer. The history list counts only its own rows.
  _showRefusedSend(draft, message) {
    const text = noticeText('send_refused', { reason: refusalReason(message) });
    const inputId = draft && 'title' in draft ? 'forum-post-body' : draft?.inputId || 'message-input';
    const open = inputId === 'thread-input' ? this._activeThreadParent
      : inputId === 'dm-pip-input' ? this._activeDMPip : this.currentChannel;
    const input = document.getElementById(inputId);
    const area = input?.closest('.message-input-area, .thread-input-area, .dm-pip-input-area, .forum-field');
    if (!area || !open || draft?.code !== open || Date.now() - draft.at > 15000) {
      this._showToast(text, 'error');
      return;
    }
    let notice = document.getElementById(inputId + '-refused');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = inputId + '-refused';
      notice.className = 'system-message habitat-send-refused';
      notice.setAttribute('role', 'alert');
      area.parentNode.insertBefore(notice, area);
      (input.closest('.forum-post-modal') || input).addEventListener('input', () => { notice.hidden = true; });
    }
    notice.hidden = false;
    notice.textContent = text;
  },
};
