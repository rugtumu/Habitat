// Typing helpers in the message box: markdown shortcuts and link pasting,
// and the @mention, #channel, :emoji: and /command dropdowns.

export default {

// ═══════════════════════════════════════════════════════
// markdown keyboard shortcut helper functions
// ═══════════════════════════════════════════════════════

_wrapSelectedText(inputEl, before, after, forEachLine = false) {
  const input = inputEl || document.getElementById('message-input');

  const start = input.selectionStart;
  const end = input.selectionEnd;
  if (start === end) return false;

  const selectedText = input.value.substring(start, end);
  const replacement = forEachLine ? selectedText.split('\n').map(line => line ? `${before}${line}${after}` : line).join('\n') : `${before}${selectedText}${after}`;

  input.setRangeText(replacement, start, end);
  input.setSelectionRange(start, start + replacement.length);
  // setRangeText does not fire 'input', and the composers rely on it for
  // auto-resize, the draft, and the typing indicator.
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
},

_handleMarkdownLinkPaste(inputEl, event) {
  const input = inputEl || document.getElementById('message-input');
  const url = event.clipboardData.getData('text/plain').trim();

  // Only handle pasted URLs.
  if (!/^https?:\/\/\S+$/i.test(url)) return false;
  return this._wrapSelectedText(input, '[', `](${url})`);
},

_handleMarkdownShortcuts(inputEl, event) {
  const input = inputEl || document.getElementById('message-input');

  const modifier = event.ctrlKey || event.metaKey;
  // AltGr reports as Ctrl+Alt on Windows, and those combos type characters.
  if (!modifier || event.altKey) return false;
  const key = this._shortcutKey(event);

  // Italic (Ctrl/Cmd + I). Shift+I is left to the browser (DevTools).
  if (key === 'i' && !event.shiftKey) {
    return this._wrapSelectedText(input, '*', `*`, true);
  }

  // Underline (Ctrl/Cmd + U).
  if (key === 'u' && !event.shiftKey) {
    return this._wrapSelectedText(input, '__', `__`, true);
  }

  // Bold (Ctrl/Cmd + B). Shift+B is the bookmarks bar in Chrome.
  if (key === 'b' && !event.shiftKey) {
    return this._wrapSelectedText(input, '**', `**`, true);
  }

  // Code (Ctrl/Cmd + Shift + C)
  if (event.shiftKey && key === 'c') {
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (start === end) return false;

    const selectedText = input.value.substring(start, end);
    if (selectedText.includes('\n')) {
      return this._wrapSelectedText(input, '```\n', '\n```');
    }
    return this._wrapSelectedText(input, '`', '`');
  }

  // Strikethrough (Ctrl/Cmd + Shift + X)
  if (event.shiftKey && key === 'x') {
    return this._wrapSelectedText(input, '~~', `~~`, true);
  }

  // Spoiler (Ctrl/Cmd + Shift + P)
  if (event.shiftKey && key === 'p') {
    return this._wrapSelectedText(input, '||', `||`);
  }

  // Text color (Ctrl/Cmd + Shift + F) (F for font, since c for code is already taken)
  if (event.shiftKey && key === 'f') {
    const colorPrefix = 'c#(51,153,255)'
    if (!this._wrapSelectedText(input, colorPrefix, '#c')) return false;

    // Move cursor to just before ")" so the user can edit the color
    const cursorPos = input.selectionStart + (colorPrefix.length - 1);
    input.setSelectionRange(cursorPos, cursorPos);
    return true;
  }
  return false;
},

// ═══════════════════════════════════════════════════════
// @MENTION AUTOCOMPLETE
// ═══════════════════════════════════════════════════════

// Habitat fork: each list follows its composer. An inline edit can remove the shared list when it closes.
_autocompletePopup(id, input) {
  let menu = document.getElementById(id);
  if (!menu) {
    menu = document.createElement('div');
    menu.id = id;
    menu.className = id === 'channel-dropdown' ? 'mention-dropdown' : id;
    menu.style.display = 'none';
  }
  const host = input?.parentElement;
  if (host && menu.parentElement !== host) host.appendChild(menu);
  return menu;
},

// Habitat fork: headings identify the results without joining the selectable rows.
// A query inside the label keeps the case it was typed in, as in Discord.
_autocompleteHeading(label, query) {
  if (query == null || !label.includes(query)) return `<div class="emoji-ac-section">${this._escapeHtml(label)}</div>`;
  const at = label.indexOf(query);
  return `<div class="emoji-ac-section">${this._escapeHtml(label.slice(0, at))}<span class="ac-query">${this._escapeHtml(query)}</span>${this._escapeHtml(label.slice(at + query.length))}</div>`;
},

_checkMentionTrigger(inputEl) {
  const input = inputEl || document.getElementById('message-input');
  this._mentionInput = input;
  const cursor = input.selectionStart;
  const text = input.value.substring(0, cursor);

  // Look backwards from cursor for an '@' that starts a word.
  // Allow spaces in the query so we can match names like "John Doe". (#5273)
  const match = text.match(/@([^@\n]{0,30})$/);
  if (match) {
    this.mentionStart = cursor - match[0].length;
    this.mentionQuery = match[1].toLowerCase();
    this._showMentionDropdown();
  } else {
    this._hideMentionDropdown();
  }
},

_showMentionDropdown() {
  const dropdown = this._autocompletePopup('mention-dropdown', this._mentionInput);
  const query = this.mentionQuery;

  // channelMembers is written in exactly one place (the 'channel-members'
  // socket handler), and that handler drops the payload if it arrives while
  // currentChannel has moved on. Any path that leaves it empty (a dropped
  // payload, a switchChannel that threw before its emit, a server-side
  // membership miss) used to surface as "@ silently does nothing", which is
  // impossible to diagnose from the user's side. Re-request instead, throttled
  // so a channel that genuinely has no other members doesn't spam the socket.
  if (!Array.isArray(this.channelMembers) || this.channelMembers.length === 0) {
    const now = Date.now();
    if (this.currentChannel && this.socket?.connected && now - (this._lastMemberRefetch || 0) > 3000) {
      this._lastMemberRefetch = now;
      console.warn('[Haven] @mention: channelMembers empty, re-requesting for', this.currentChannel);
      try { this.socket.emit('get-channel-members', { code: this.currentChannel }); } catch (err) { console.warn('[Mentions] could not re-request channel members', err); }
    }
  }

  // Any part of a name matches, so "dan" finds TheDannister and "tanee"
  // finds LADY TANEE. Names that start with the letters come first, then
  // names where a word starts with them, then the rest. (#5674)
  const mentionRank = (m) => {
    const names = [
      (m.username || '').toLowerCase(),
      (m.loginName || '').toLowerCase(),
      (m.id && this._nicknames && this._nicknames[m.id] || '').toLowerCase(),
    ].filter(Boolean);
    let best = -1;
    for (const n of names) {
      const at = n.indexOf(query);
      if (at < 0) continue;
      const rank = at === 0 ? 0 : (/[\s._-]/.test(n[at - 1]) ? 1 : 2);
      if (best < 0 || rank < best) best = rank;
    }
    return best;
  };
  const filtered = (this.channelMembers || [])
    .map((m, i) => ({ m, i, rank: mentionRank(m) }))
    .filter(x => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .slice(0, 8)
    .map(x => x.m);

  // Offer @everyone / @here as mention options when the query matches and
  // the user has the mention_everyone permission (admins implicitly have it).
  const canMentionEveryone = this.user && (this.user.isAdmin || this._hasPerm?.('mention_everyone'));
  const everyoneOptions = [];
  if (canMentionEveryone) {
    if ('everyone'.startsWith(query)) everyoneOptions.push({ name: 'everyone', label: '@everyone', desc: t('settings.admin.mention_everyone_desc') });
    if ('here'.startsWith(query)) everyoneOptions.push({ name: 'here', label: '@here', desc: t('settings.admin.mention_here_desc') });
  }
  // Roles sit behind the same permission, since a role ping fans out the same way. (#5579)
  const roleOptions = canMentionEveryone
    // Habitat fork: a stock role is also found by its translated name; the real name is still inserted.
    ? (this._mentionableRoles || []).filter(r => r && r.name && [r.name, r.label || r.name].some(n => n.toLowerCase().includes(query))).slice(0, 5)
    : [];

  if (filtered.length === 0 && everyoneOptions.length === 0 && roleOptions.length === 0) {
    dropdown.style.display = 'none';
    return;
  }

  // Insert by loginName (stable, immune to display-name renames). Show the
  // viewer's personal nickname (if set) or the display name in the dropdown
  // for recognizability, with the @loginName suffix when it differs so
  // people know what'll actually be inserted. (#5290)
  // Habitat fork: members come first and roles follow under their own heading,
  // as in Discord; the first row of the whole list is the selected one.
  const everyoneItems = everyoneOptions.map((opt, i) => {
    const active = (i === 0 && filtered.length === 0 && roleOptions.length === 0) ? ' active' : '';
    return `<div class="mention-item${active}" data-username="${opt.name}" data-everyone="1"><strong>${opt.label}</strong> <span class="mention-item-handle">${this._escapeHtml(opt.desc)}</span></div>`;
  }).join('');

  const roleItems = roleOptions.map((r, i) => {
    const active = (i === 0 && filtered.length === 0) ? ' active' : '';
    const dot = `<span class="mention-role-dot"${r.color ? ` style="background:${this._escapeHtml(r.color)}"` : ''}></span>`;
    return `<div class="mention-item${active}" data-username="${this._escapeHtml(r.name)}" data-role="1">${dot}<strong>@${this._escapeHtml(r.label || r.name)}</strong> <span class="mention-item-handle">${this._escapeHtml(t('settings.admin.mention_role_desc'))}</span></div>`;
  }).join('');

  const memberItems = filtered.map((m, i) => {
    const isFirstMember = i === 0;
    const nick = m.id && this._nicknames ? this._nicknames[m.id] : '';
    const display = nick || m.username || m.loginName || '';
    const login = m.loginName || m.username || '';
    // Habitat fork: the handle that will be inserted always sits at the end of the row.
    const suffix = login ? ` <span class="mention-item-handle">@${this._escapeHtml(login)}</span>` : '';
    // Habitat fork: the roster supplies the photo, while the directory supplies the account art and stable handle.
    const id = this._escapeHtml(String(m.id));
    const avatar = this._memberById(m.id)?.avatar;
    const photo = avatar?.startsWith('/uploads/') ? `<img class="persona-dd-avatar" src="${this._escapeHtml(avatar)}" alt="">` : '';
    return `<div class="mention-item${isFirstMember ? ' active' : ''}" data-username="${this._escapeHtml(login)}"><span class="mention-face" data-habitat-avatar-id="${id}">${photo}<span data-mention-presence="${id}" role="img"></span></span><strong>${this._escapeHtml(display)}</strong>${suffix}</div>`;
  }).join('');

  const roleHeading = roleItems || everyoneItems ? this._autocompleteHeading(t('habitat.acRoles')) : '';
  dropdown.innerHTML = (memberItems ? this._autocompleteHeading(t('settings.nav.members')) : '') + memberItems + roleHeading + roleItems + everyoneItems;

  dropdown.style.display = 'block';
  this._refreshMentionPresence();

  dropdown.querySelectorAll('.mention-item').forEach(item => {
    item.addEventListener('click', () => {
      this._insertMention(item.dataset.username);
    });
  });
},

// Habitat fork: update only the badges so a roster reply preserves the highlighted suggestion.
_refreshMentionPresence() {
  const dropdown = document.getElementById('mention-dropdown');
  if (!dropdown || dropdown.style.display !== 'block') return;
  for (const dot of dropdown.querySelectorAll('[data-mention-presence]')) {
    const state = this._statusDotClass(this._channelPresence(dot.dataset.mentionPresence, this.currentChannel));
    dot.className = 'mention-presence-dot ' + state;
    dot.title = t(`app.profile.${state}`);
    dot.setAttribute('aria-label', dot.title);
  }
},

_hideMentionDropdown() {
  const dropdown = document.getElementById('mention-dropdown');
  if (dropdown) dropdown.style.display = 'none';
  this.mentionStart = -1;
  this.mentionQuery = '';
},

_navigateMentionDropdown(direction) {
  const dropdown = document.getElementById('mention-dropdown');
  const items = dropdown.querySelectorAll('.mention-item');
  if (items.length === 0) return;

  let activeIdx = -1;
  items.forEach((item, i) => { if (item.classList.contains('active')) activeIdx = i; });

  items.forEach(item => item.classList.remove('active'));
  let next = activeIdx + direction;
  if (next < 0) next = items.length - 1;
  if (next >= items.length) next = 0;
  items[next].classList.add('active');
  // Habitat fork: keep the selected row visible above a phone keyboard.
  items[next].scrollIntoView({ block: 'nearest' });
},

_insertMention(username) {
  const input = this._mentionInput || document.getElementById('message-input');
  const before = input.value.substring(0, this.mentionStart);
  const after = input.value.substring(input.selectionStart);
  input.value = before + '@' + username + ' ' + after;
  input.selectionStart = input.selectionEnd = this.mentionStart + username.length + 2;
  input.focus();
  this._hideMentionDropdown();
},

// ═══════════════════════════════════════════════════════
// #CHANNEL AUTOCOMPLETE
// ═══════════════════════════════════════════════════════

_checkChannelTrigger(inputEl) {
  const input = inputEl || document.getElementById('message-input');
  this._channelAcInput = input;
  const cursor = input.selectionStart;
  const text = input.value.substring(0, cursor);
  // Match a # that follows a non-word, non-# boundary, plus up to 50 trailing
  // chars allowed in channel-link names (letters, numbers, emoji, _ and -).
  // Spaces aren't allowed in the trigger query; channels with spaces are
  // resolved with underscores at insert time so the autolink regex picks
  // them up.
  const match = text.match(/(?:^|[^\w#&])#([\p{L}\p{N}\p{Emoji_Presentation}_-]{0,50})$/u);
  if (match && Array.isArray(this.channels) && this.channels.length) {
    // Anchor start at the '#' itself
    this.channelAcStart = cursor - match[1].length - 1;
    this.channelAcQuery = match[1].toLowerCase();
    this._showChannelDropdown();
  } else {
    this._hideChannelDropdown();
  }
},

_showChannelDropdown() {
  const dropdown = this._autocompletePopup('channel-dropdown', this._channelAcInput);

  const query = this.channelAcQuery || '';
  const queryNormalized = query.replace(/_/g, ' ');

  // Filter to non-DM channels the user can see, matching by name (case
  // insensitive, accepting either spaces or underscores in the query).
  const filtered = (this.channels || [])
    .filter(c => c && c.name && c.code && !c.is_dm)
    .filter(c => {
      const n = String(c.name).toLowerCase();
      if (!query) return true;
      return n.includes(query) || n.includes(queryNormalized);
    })
    // Prefer prefix matches first
    .sort((a, b) => {
      const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
      const aStarts = an.startsWith(query) || an.startsWith(queryNormalized) ? 0 : 1;
      const bStarts = bn.startsWith(query) || bn.startsWith(queryNormalized) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return an.localeCompare(bn);
    })
    .slice(0, 8);

  if (filtered.length === 0) {
    dropdown.style.display = 'none';
    return;
  }

  // Habitat fork: category names distinguish rooms that share a name.
  // Voice rooms, announcement channels and private channels keep the sidebar's icon for their kind.
  dropdown.innerHTML = this._autocompleteHeading(t('habitat.acChannels')) + filtered.map((c, i) => {
    const insertName = String(c.name).replace(/\s+/g, '_');
    const category = c.category ? `<span class="mention-item-handle">${this._escapeHtml(c.category)}</span>` : '';
    const room = c.voice_enabled !== 0 && ((c.text_enabled === 0 && c.media_enabled === 0) || c.is_temp_voice);
    const kind = (room ? ' data-room' : c.notification_type === 'announcement' ? ' data-announce' : '') + (c.is_private ? ' data-private' : '');
    return `<div class="mention-item${i === 0 ? ' active' : ''}" data-channel-insert="${this._escapeHtml(insertName)}"><span class="ac-channel-icon"${kind} aria-hidden="true">#</span><strong>${this._escapeHtml(c.name)}</strong>${category}</div>`;
  }).join('');
  dropdown.style.display = 'block';
  dropdown.querySelectorAll('.mention-item').forEach(item => {
    item.addEventListener('click', () => this._insertChannelMention(item.dataset.channelInsert));
  });
},

_hideChannelDropdown() {
  const dropdown = document.getElementById('channel-dropdown');
  if (dropdown) dropdown.style.display = 'none';
  this.channelAcStart = -1;
  this.channelAcQuery = '';
},

_navigateChannelDropdown(direction) {
  const dropdown = document.getElementById('channel-dropdown');
  if (!dropdown) return;
  const items = dropdown.querySelectorAll('.mention-item');
  if (items.length === 0) return;
  let activeIdx = -1;
  items.forEach((item, i) => { if (item.classList.contains('active')) activeIdx = i; });
  items.forEach(item => item.classList.remove('active'));
  let next = activeIdx + direction;
  if (next < 0) next = items.length - 1;
  if (next >= items.length) next = 0;
  items[next].classList.add('active');
  items[next].scrollIntoView({ block: 'nearest' });
},

_insertChannelMention(insertName) {
  const input = this._channelAcInput || document.getElementById('message-input');
  if (!input || this.channelAcStart < 0) return;
  const before = input.value.substring(0, this.channelAcStart);
  const after = input.value.substring(input.selectionStart);
  input.value = before + '#' + insertName + ' ' + after;
  input.selectionStart = input.selectionEnd = this.channelAcStart + insertName.length + 2;
  input.focus();
  this._hideChannelDropdown();
},

// ═══════════════════════════════════════════════════════
// EMOJI AUTOCOMPLETE  (:name)
// ═══════════════════════════════════════════════════════

_checkEmojiTrigger(inputEl) {
  const input = inputEl || document.getElementById('message-input');
  this._emojiAcInput = input;
  const text = input.value;
  const cursor = input.selectionStart;

  // Walk backwards from cursor to find a ':' that starts a potential emoji token
  let colonIdx = -1;
  for (let i = cursor - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ':') { colonIdx = i; break; }
    if (ch === ' ' || ch === '\n') break; // stop at whitespace
  }

  // No emoji token under the cursor: bail and close any open dropdown. A
  // leading "::" counts as "no token": it's the persona trigger, and since no
  // emoji shortcode starts with ':', that colon can only belong to a persona.
  if (colonIdx === -1 || (colonIdx === 1 && text.startsWith('::'))) {
    this._hideEmojiDropdown();
    return;
  }

  const query = text.substring(colonIdx + 1, cursor).toLowerCase();
  if (query.length < 2) { this._hideEmojiDropdown(); return; }

  this._emojiColonStart = colonIdx;
  this._showEmojiDropdown(query);
},

_showEmojiDropdown(query) {
  const dd = this._autocompletePopup('emoji-dropdown', this._emojiAcInput);

  let results = [];

  // Bundled built-in image emoji first
  if (this.builtinEmojis) {
    this.builtinEmojis.forEach(em => {
      if (em.name.includes(query) || (em.keywords && em.keywords.toLowerCase().includes(query))) {
        results.push({ type: 'custom', name: em.name, url: em.url });
      }
    });
  }

  // Custom emojis
  if (this.customEmojis) {
    this.customEmojis.forEach(em => {
      if (em.name.toLowerCase().includes(query)) {
        results.push({ type: 'custom', name: em.name, url: em.url, category: 'Custom' });
      }
    });
  }

  // Standard emojis by name and keyword, best matches first
  if (this.emojiNames) {
    for (const char of this._emojiSearch(query)) {
      results.push({ type: 'standard', name: String(this.emojiNames[char] || '').split(' ')[0], char });
    }
  }

  // Names that start with what was typed come first (":st" finds :star:
  // before the flags whose keywords mention "stripes"); the sort keeps the
  // order above within each group.
  const rank = (r) => {
    const n = r.name.toLowerCase();
    return n === query ? 0 : n.startsWith(query) ? 1 : n.includes(query) ? 2 : 3;
  };
  results = results.map((r, i) => ({ r, i, k: rank(r) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map(x => x.r)
    .slice(0, 10);
  const stickers = this._stickerAcMatches(query);
  if (!results.length && !stickers.length) { this._hideEmojiDropdown(); return; }

  // Habitat fork: identify the current search and its categories without changing emoji ranking or insertion.
  dd.innerHTML = results.length ? this._autocompleteHeading(t('habitat.emojiMatching', { query }), ':' + query) : '';
  const categories = Object.entries(this.emojiCategories || {});
  results.forEach((r, i) => {
    const item = document.createElement('div');
    item.className = 'emoji-ac-item' + (i === 0 ? ' active' : '');
    const preview = document.createElement('span');
    preview.className = 'emoji-ac-preview';
    if (r.type === 'custom') {
      const img = document.createElement('img');
      img.src = r.url;
      img.alt = r.name;
      img.style.width = '20px'; img.style.height = '20px';
      preview.appendChild(img);
    } else {
      preview.classList.add('emoji-ac-preview-char');
      preview.textContent = r.char;
    }
    const nameSpan = document.createElement('span');
    nameSpan.className = 'emoji-ac-name';
    nameSpan.textContent = ':' + r.name + ':';
    item.appendChild(preview);
    item.appendChild(nameSpan);
    const category = r.category || categories.find(([, list]) => list.includes(r.char || nameSpan.textContent))?.[0];
    if (category) {
      const label = document.createElement('span');
      label.className = 'mention-item-handle';
      label.textContent = t(`emoji.categories.${category.toLowerCase()}`);
      item.appendChild(label);
    }
    item.addEventListener('click', () => {
      if (r.type === 'custom') {
        this._insertEmojiAc(':' + r.name + ':');
      } else {
        this._insertEmojiAc(r.char);
      }
    });
    dd.appendChild(item);
  });

  if (stickers.length) {
    const head = document.createElement('div');
    head.className = 'emoji-ac-section';
    head.textContent = t('emoji.section_sticker');
    dd.appendChild(head);
    stickers.forEach((s, i) => {
      const item = document.createElement('div');
      item.className = 'emoji-ac-item emoji-ac-sticker' + (!results.length && i === 0 ? ' active' : '');
      const img = document.createElement('img');
      img.className = 'emoji-ac-sticker-img';
      img.src = s.url;
      img.alt = '';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'emoji-ac-name';
      nameSpan.textContent = s.name;
      item.append(img, nameSpan);
      item.addEventListener('click', () => this._sendStickerAc(s));
      dd.appendChild(item);
    });
  }

  dd.style.display = 'block';
},

// Stickers whose name matches what is typed after ":", offered only when that
// is the whole message, since a sticker goes out on its own (#5812). Not in
// the edit box: a sent message cannot turn into a sticker.
_stickerAcMatches(query) {
  const input = this._emojiAcInput;
  const ctx = { 'message-input': 'main', 'thread-input': 'thread', 'dm-pip-input': 'dmpip' }[input?.id];
  if (!ctx || !Array.isArray(this.stickers) || !this.stickers.length) return [];
  if (input.value.trim() !== input.value.slice(this._emojiColonStart, input.selectionStart).trim()) return [];
  return this.stickers.filter(s => s.url && (s.name || '').toLowerCase().includes(query)).slice(0, 4);
},

// Picking a suggested sticker sends it straight away, like the picker does.
_sendStickerAc(sticker) {
  const input = this._emojiAcInput;
  const ctx = { 'message-input': 'main', 'thread-input': 'thread', 'dm-pip-input': 'dmpip' }[input?.id];
  if (!ctx) return;
  input.value = '';
  input.style.height = 'auto';
  this._hideEmojiDropdown();
  this._emojiPickerContext = ctx;
  this._sendStickerMessage(sticker.url);
},

_hideEmojiDropdown() {
  const dd = document.getElementById('emoji-dropdown');
  if (dd) dd.style.display = 'none';
},

_navigateEmojiDropdown(dir) {
  const dd = document.getElementById('emoji-dropdown');
  const items = dd.querySelectorAll('.emoji-ac-item');
  if (!items.length) return;
  let idx = -1;
  items.forEach((it, i) => { if (it.classList.contains('active')) idx = i; });
  items.forEach(it => it.classList.remove('active'));
  idx += dir;
  if (idx < 0) idx = items.length - 1;
  if (idx >= items.length) idx = 0;
  items[idx].classList.add('active');
  items[idx].scrollIntoView({ block: 'nearest' });
},

_insertEmojiAc(insert) {
  const input = this._emojiAcInput || document.getElementById('message-input');
  const before = input.value.substring(0, this._emojiColonStart);
  const after = input.value.substring(input.selectionStart);
  input.value = before + insert + ' ' + after;
  input.selectionStart = input.selectionEnd = this._emojiColonStart + insert.length + 1;
  input.focus();
  this._hideEmojiDropdown();
},

// ═══════════════════════════════════════════════════════
// SLASH COMMAND AUTOCOMPLETE
// ═══════════════════════════════════════════════════════

_checkSlashTrigger(inputEl) {
  const input = inputEl || document.getElementById('message-input');
  this._slashInput = input;
  const text = input.value;

  // Show slash suggestions while typing the command token, or a single
  // subcommand token (e.g. "/rss ad"). Hide once argument typing starts.
  if (text.startsWith('/') && text.length < 80) {
    const raw = text.substring(1);
    const trimmed = raw.trim();
    let query = '';
    if (!trimmed) {
      query = '';
    } else {
      const parts = trimmed.split(/\s+/);
      if (parts.length === 1) {
        query = parts[0].toLowerCase();
      } else if (parts.length === 2 && !raw.endsWith(' ')) {
        query = `${parts[0].toLowerCase()} ${parts[1].toLowerCase()}`;
      } else {
        this._hideSlashDropdown();
        return;
      }
    }
    this._showSlashDropdown(query);
  } else {
    this._hideSlashDropdown();
  }
},

_showSlashDropdown(query) {
  const dropdown = this._autocompletePopup('slash-dropdown', this._slashInput);
  const q = String(query || '').toLowerCase();
  // Bot commands carry the channel their bot is set up in and are only
  // offered there. Built-in commands have no channel and show everywhere (#5635).
  const offered = this.slashCommands.filter(c => !c.channelCodes || c.channelCodes.includes(this.currentChannel));
  const filtered = offered
    .filter(c => String(c.cmd || '').toLowerCase().startsWith(q))
    // For base queries like "rss", show "/rss add" before plain "/rss" so
    // discoverable subcommands appear first and users don't keep selecting the
    // generic base command by accident.
    .sort((a, b) => {
      if (!q || q.includes(' ')) return 0;
      const aCmd = String(a.cmd || '').toLowerCase();
      const bCmd = String(b.cmd || '').toLowerCase();
      const aSub = aCmd.startsWith(`${q} `) ? 1 : 0;
      const bSub = bCmd.startsWith(`${q} `) ? 1 : 0;
      if (aSub !== bSub) return bSub - aSub;
      return aCmd.localeCompare(bCmd);
    })
    .slice(0, 10);

  const shown = query === '' ? offered.slice(0, 12) : filtered;
  // Habitat fork: a channel with no offered commands has no results to label.
  if (!shown.length) { dropdown.style.display = 'none'; return; }

  // Habitat fork: keep the heading and command names separate from their arguments and descriptions.
  dropdown.innerHTML = this._autocompleteHeading(t('format_picker.tab_commands')) + shown.map((c, i) =>
    `<div class="slash-item${i === 0 ? ' active' : ''}" data-cmd="${this._escapeHtml(c.cmd)}">
      <span class="slash-cmd">/${this._escapeHtml(c.cmd)}</span>
      ${c.args ? `<span class="slash-args">${this._escapeHtml(c.args)}</span>` : ''}
      <span class="slash-desc">${this._escapeHtml((c.descByChannel && c.descByChannel[this.currentChannel]) || c.desc)}</span>
    </div>`
  ).join('');

  dropdown.style.display = 'block';

  dropdown.querySelectorAll('.slash-item').forEach(item => {
    item.addEventListener('click', () => {
      this._insertSlashCommand(item.dataset.cmd);
    });
  });
},

_hideSlashDropdown() {
  const dropdown = document.getElementById('slash-dropdown');
  if (dropdown) dropdown.style.display = 'none';
},

_navigateSlashDropdown(direction) {
  const dropdown = document.getElementById('slash-dropdown');
  const items = dropdown.querySelectorAll('.slash-item');
  if (items.length === 0) return;

  let activeIdx = -1;
  items.forEach((item, i) => { if (item.classList.contains('active')) activeIdx = i; });

  items.forEach(item => item.classList.remove('active'));
  let next = activeIdx + direction;
  if (next < 0) next = items.length - 1;
  if (next >= items.length) next = 0;
  items[next].classList.add('active');
  items[next].scrollIntoView({ block: 'nearest' });
},

_insertSlashCommand(cmd) {
  const input = this._slashInput || document.getElementById('message-input');
  const cmdDef = this.slashCommands.find(c => c.cmd === cmd);
  const needsArg = cmdDef && cmdDef.args && cmdDef.args.startsWith('<');
  input.value = '/' + cmd + (needsArg ? ' ' : '');
  input.selectionStart = input.selectionEnd = input.value.length;
  input.focus();
  this._hideSlashDropdown();
  // If no args needed and not a "needs space" command, could auto-send
  // but user might want to add optional args, so just fill it in
},

};
