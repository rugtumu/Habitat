// Everything else the server pushes: reactions, threads, forums, scheduled
// messages, polls, music, streams, DMs, channel code changes, webhooks,
// status and profiles, edits, deletes and pins, the gallery, moderation,
// server settings, preferences, rich presence and search.

export default {

// Habitat fork: a reused receiver may need to be watched before it can produce a frame.
_syncMeshScreenWatches(channelCode, streams) {
  const voice = this.voice;
  if (!voice?.inVoice || voice.currentChannel !== channelCode || voice._relay || voice._callTransport === 'relay') return;
  for (const share of streams) {
    if (!share?.streamId || share.sharerId === this.user.id || !Array.isArray(share.viewers)) continue;
    const { sharerId, viewers } = share;
    if (viewers.some(v => v?.id === this.user.id)) continue;
    const tile = document.getElementById(`screen-tile-${sharerId}`);
    if (tile?.dataset.hidden === 'true') continue;
    if (tile || this._acceptedStreams?.has(sharerId) || localStorage.getItem('haven_auto_accept_streams') !== 'false') {
      this.socket.emit('stream-watch', { code: channelCode, sharerId });
    }
  }
},

_listenFeatureEvents() {
  this._listenForumVotes?.();
  this._listenForumBlog?.();
  // ── Read receipts across this account's devices ─────
  // Another connected device (or this same tab, harmlessly) marked a
  // channel read: drop any notification still showing for it here too, and
  // clear its unread count and the badges built from it.
  this.socket.on('channel-read', (data) => {
    if (!data?.channelCode) return;
    this._dismissChannelNotifications(data.channelCode);
    this._applyChannelRead(data.channelCode, data.messageId);
    this._mentionsSeenInChannel?.(data.channelCode, data.messageId);
  });

  // ── Reactions ──────────────────────────────────────
  this.socket.on('reactions-updated', (data) => {
    if (data.channelCode === this.currentChannel || data.channelCode === this._activeDMPip) {
      this._updateMessageReactions(data.messageId, data.reactions);
    }
  });

  // ── Threads ───────────────────────────────────────
  this.socket.on('thread-messages', async (data) => {
    // Habitat fork: a late reply must not replace a newly opened thread's loading state.
    const current = () => !!this._activeThreadParent && Number(this._activeThreadParent) === Number(data.parentId);
    if (!current()) return;
    this._applyThreadClosed?.(!!data.closed);
    if (data.parentUsername) {
      this._setThreadParentHeader({
        userId: data.parentUserId || null,
        username: data.parentUsername,
        avatar: data.parentAvatar || null,
        avatarShape: data.parentAvatarShape || 'circle'
      });
    }

    // E2E: thread lives inside a DM channel, so decrypt parent + messages
    // before rendering so the preview/header and message bodies show plain text.
    const channelCode = data.channelCode || this.currentChannel;
    if (data.parentContent && window.HavenE2E && HavenE2E.isEncrypted(data.parentContent)) {
      const wrapper = [{ content: data.parentContent }];
      try { await this._decryptMessages(wrapper, channelCode); } catch (err) { console.warn('[Thread] could not decrypt the parent message', err); }
      data.parentContent = wrapper[0].content;
    }
    if (data.messages && data.messages.length) {
      try { await this._decryptMessages(data.messages, channelCode); } catch (err) { console.warn('[Thread] could not decrypt thread messages', err); }
    }

    if (!current()) return;
    // Update parent preview from server (authoritative source)
    if (data.parentContent) {
      const preview = document.getElementById('thread-parent-preview');
      if (preview) preview.textContent = this._threadRootPreview(data.parentContent);
    }
    const container = document.getElementById('thread-messages');
    if (!container) return;
    clearTimeout(this._threadLoadTimer);
    container.removeAttribute('data-failed');
    container.setAttribute('aria-busy', 'false');
    container.innerHTML = '';
    // A forum topic shows its whole first post above the replies (#5659).
    this._forumThreadRenderTopic?.();
    // Blog mode: the post's own section, then Comments (#5742).
    this._forumBlogPrepareThread?.(data);
    if (data.messages) {
      data.messages.forEach(msg => this._appendThreadMessage(msg));
    }
    this._forumBlogAfterLoad?.();
    this._resetThreadJump?.();
    this._threadJumpToMention?.();
  });

  this.socket.on('new-thread-message', async (data) => {
    // Every member of the channel gets every reply. Whether it makes a sound,
    // and the unread markers, are decided in app-thread-unread.js.
    this._onThreadReply?.(data);
    if (data.channelCode !== this.currentChannel) return;
    // If this thread is open, append the message
    if (this._activeThreadParent === data.parentId) {
      // E2E: decrypt before render for DM threads
      if (data.message) {
        try { await this._decryptMessages([data.message], data.channelCode); } catch (err) { console.warn('[Thread] could not decrypt the new thread message', err); }
      }
      this._appendThreadMessage(data.message, { live: true });
    }
  });

  this.socket.on('thread-updated', (data) => {
    if (data.channelCode !== this.currentChannel) return;
    this._updateThreadPreview(data.parentId, data.thread);
    if (!this._forumActive) this._bumpForumTopic?.(data.parentId);
  });

  // Forum unread dots are per account, so another device opening a topic or
  // pressing Mark all read clears them here as well (#5641).
  this.socket.on('thread-read', (data) => {
    if (!data || data.channelCode !== this.currentChannel) return;
    this._forumMarkTopicRead?.(data.parentId);
  });
  this.socket.on('forum-read', (data) => {
    if (!data || data.channelCode !== this.currentChannel) return;
    this._forumMarkAllRead?.(data.channelCode);
  });

  // Forum topics: retitled or retagged, and the channel's tag list changed.
  this.socket.on('topic-updated', (data) => {
    if (data.channelCode !== this.currentChannel) return;
    this._forumApplyTopicUpdate?.(data);
  });
  this.socket.on('forum-tags-updated', (data) => {
    const ch = this.channels && this.channels.find(c => c.code === data.code);
    if (ch) ch.forum_tags = JSON.stringify(data.tags || []);
    if (data.code === this.currentChannel && this._forumActive) this._forumReload?.();
  });
  // A message you scheduled has just gone out (#5638).
  this.socket.on('scheduled-message-sent', (data) => {
    if (!data) return;
    this._showToast(t('modals.schedule.sent', { channel: data.channelName || '' }), 'info');
    if (document.getElementById('schedule-modal')?.style.display === 'flex') this._loadScheduledList?.();
  });
  // An admin set the layout everyone opens this forum in (#5656).
  this.socket.on('forum-layout-updated', (data) => {
    const ch = this.channels && this.channels.find(c => c.code === data.code);
    if (ch) ch.forum_layout = data.layout ? JSON.stringify(data.layout) : null;
    if (data.code === this.currentChannel && this._forumActive) this._forumReload?.();
  });

  // ── Polls ─────────────────────────────────────────
  this.socket.on('poll-updated', (data) => {
    if (data.channelCode === this.currentChannel) {
      this._updatePollVotes(data.messageId, data.votes, data.totalVotes);
    }
  });

  // ── Music sharing ────────────────────────────────
  this.socket.on('music-shared', (data) => {
    this._handleMusicShared(data);
  });
  this.socket.on('music-stopped', (data) => {
    this._handleMusicStopped(data);
  });
  this.socket.on('music-control', (data) => {
    this._handleMusicControl(data);
  });
  this.socket.on('music-seek', (data) => {
    this._handleMusicSeek(data);
  });
  this.socket.on('music-search-results', (data) => {
    this._showMusicSearchResults(data);
  });
  this.socket.on('music-queue-update', (data) => {
    this._updateMusicQueueState(data);
  });

  this.socket.on('bot-audio-play', (data) => {
    this.voice?.playBotAudio(data);
  });
  this.socket.on('bot-audio-stop', (data) => {
    if (!data || !this.voice || this.voice.currentChannel !== data.channelCode) return;
    this.voice.stopBotAudio(data.playbackId);
  });

  // ── Voice kicked ────────────────────────────────
  // Habitat fork: only the tab still speaking in the named source room may follow a moderator move.
  this.socket.on('voice-move-requested', ({ from, to }) => {
    if (!this.voice?.inVoice || this.voice.currentChannel !== from || this._joiningVoice ||
        !this.channels.some(ch => ch.code === to && !ch.is_dm && ch.voice_enabled !== 0)) return;
    if (this.currentChannel === from) this.switchChannel(to);
    this._joinVoice(to);
  });

  // NOTE: voice.js also listens for `voice-kicked` and calls leave() +
  // onVoiceKicked (which toasts). Wait a tick so that handler runs first;
  // only tear down + toast here if the session is somehow still live
  // (channel-mismatch edge case). Avoids double leave / double toast.
  this.socket.on('voice-kicked', (data) => {
    if (!data) return;
    setTimeout(() => {
      const stillIn = !!(this.voice && this.voice.inVoice);
      if (stillIn) {
        try { this.voice.leave(); } catch (err) { console.warn('[Voice] leave after removal failed', err); }
        this._showToast(
          t('toasts.kicked_from_voice', { by: data.kickedBy || data.reason || t('toasts.a_moderator') }),
          'error'
        );
      }
      this._updateVoiceButtons(false);
      this._updateVoiceStatus(false);
      this._updateVoiceBar();
    }, 0);
  });

  // ── Stream viewer tracking ───────────────────────
  this._streamInfo = []; // Array of { sharerId, sharerName, viewers: [{ id, username }] }
  this.socket.on('stream-viewers-update', (data) => {
    this._streamInfo = Array.isArray(data?.streams) ? data.streams : [];
    // Habitat fork: voice and text can be in different rooms, so pass the snapshot's channel.
    this.voice?.updateScreenViewers(data?.channelCode, this._streamInfo);
    this._syncMeshScreenWatches(data?.channelCode, this._streamInfo);
    this._updateStreamViewerBadges();
    // Always re-render voice users so the LIVE viewer count updates
    // regardless of which text channel the user is viewing
    if (this._lastVoiceUsers) {
      this._renderVoiceUsers(this._lastVoiceUsers);
    }
  });

  // ── Channel members (for @mentions) ────────────────
  this.socket.on('channel-members', (data) => {
    if (data.channelCode === this.currentChannel) {
      // Habitat fork: history can arrive with the previous room's names. Repair only live rows.
      const firstList = this._channelMembersCode !== data.channelCode || !this.channelMembers?.length;
      this._channelMembersCode = data.channelCode;
      this.channelMembers = data.members;
      if (firstList && data.members?.length) {
        this._syncBirthdayMarks?.();
        // Habitat fork: role and member lookups repair the same live message bodies.
        this._refreshFeedMentions();
      }
    }
  });

  // ── Channel topic changed ───────────────────────
  this.socket.on('channel-topic-changed', (data) => {
    const ch = this.channels.find(c => c.code === data.code);
    if (ch) ch.topic = data.topic;
    if (data.code === this.currentChannel) {
      this._updateTopicBar(data.topic);
    }
  });

  // ── DM opened ───────────────────────────────────
  // Habitat fork: the peer notification carries a second argument so it can update the inbox quietly.
  this.socket.on('dm-opened', (data, incoming = false) => {
    if (!this.channels.find(c => c.code === data.code)) {
      this.channels.push(data);
      this._renderChannels();
    }
    // E2E: pre-fetch partner's public key for new DMs
    if (data.is_dm && data.dm_target) {
      this._fetchDMPartnerKey(data);
    }
    const habitat = document.documentElement.hasAttribute('data-habitat-layout');
    if (habitat && incoming) return;
    // Habitat fork: only the confirmed menu call for this peer and socket can consume the reply.
    const call = this._memberMenuCall;
    if (!incoming && call && call.targetUserId === data.dm_target?.id && call.socketId === this.socket.id && Date.now() < call.until) {
      this._memberMenuCall = null;
      this._acceptCall(data.code, false);
      return;
    }
    // Habitat fork: only a fresh Call press on this person's open card may ring the DM.
    const card = document.getElementById('profile-popup');
    // Habitat fork: the confirmed profile action selects voice or video for this connection.
    const requested = card?.querySelector('[data-call-socket]');
    if (!incoming && requested && requested.dataset.callSocket === this.socket.id &&
        Number(card.dataset.habitatAvatarId) === data.dm_target?.id) {
      this._closeProfilePopup();
      this._acceptCall(data.code, requested.dataset.habitatProfileAction === 'video');
      return;
    }
    // Auto-expand DM section when a DM opens
    const dmList = document.getElementById('dm-list');
    if (dmList && dmList.style.display === 'none') {
      dmList.style.display = '';
      const arrow = document.querySelector('.dm-toggle-arrow');
      if (arrow) arrow.classList.remove('collapsed');
      localStorage.setItem('haven_dm_collapsed', false);
    }
    // Habitat fork: opening a profile conversation is an explicit navigation.
    if (habitat && this._dmOpensInMain()) {
      this._closeDMPiP?.();
      this.switchChannel(data.code);
      this._closeMobilePanels?.();
    } else {
      this._openDMPiP?.(data.code);
    }
    // Scroll the DM channel into view in the sidebar
    const dmEl = document.querySelector(`.channel-item[data-code="${data.code}"]`);
    if (dmEl) dmEl.scrollIntoView({ behavior: this._scrollBehavior(), block: 'nearest' });
    // Re-enable any disabled DM buttons
    document.querySelectorAll('.user-dm-btn[disabled]').forEach(b => { b.disabled = false; b.style.opacity = ''; });
  });

  // ── Channel code rotated (dynamic codes) ────────
  this.socket.on('channel-code-rotated', (data) => {
    const ch = this.channels.find(c => c.id === data.channelId);
    if (!ch) return;
    const wasViewing = this.currentChannel === data.oldCode;
    const wasInVoiceHere = !!(this.voice && this.voice.currentChannel === data.oldCode);
    this._migrateChannelCodeState(data.oldCode, data.newCode);
    this._updatePersistedChannelCode(data.channelId, data.newCode);
    ch.code = data.newCode;
    // Update display_code too (admins see real code, non-admins see masked)
    if (ch.display_code && ch.display_code !== '••••••••') ch.display_code = data.newCode;
    // CRITICAL (#5347): if we're in voice on the rotated channel, the
    // voice manager is still holding the OLD code as its currentChannel.
    // Without updating it, every voice-rejoin / request-voice-users /
    // voice-mute-state / etc. sent from this client uses the old code,
    // the server can't find it (the DB row's code column was just
    // updated), and we get the infinite "server says voice channel is
    // gone" loop. Migrate every voice-side code reference too.
    if (wasInVoiceHere) {
      console.log(`[Voice] channel code rotated mid-call: ${data.oldCode} -> ${data.newCode}`);
      this.voice._healPeerConnectionsAfterChannelRotation?.(data.oldCode);
    }
    this._renderChannels();
    // If currently viewing this channel, update the header code display
    if (this.currentChannel === data.newCode) {
      const codeDisplay = document.getElementById('channel-code-display');
      if (codeDisplay) codeDisplay.textContent = ch.display_code || data.newCode;
    }
    // If the code changed while we were actively viewing this channel,
    // any in-flight old-code history/presence replies are now ignored by
    // the exact channelCode guards in the listeners below. Re-issue the
    // active-channel fetches immediately under the new code so the chat
    // pane and member sidebar don't sit blank until the user manually
    // switches away and back.
    if (wasViewing) {
      this._oldestMsgId = null;
      this._noMoreHistory = false;
      this._loadingHistory = false;
      this._historyBefore = null;
      this._newestMsgId = null;
      this._noMoreFuture = true;
      this._loadingFuture = false;
      this._historyAfter = null;

      this.socket.emit('enter-channel', { code: data.newCode });
      // Habitat fork: a first page still in flight under the old code needs a fresh deadline.
      this._setHistoryState('pending');
      this._requestOpeningHistory(data.newCode);
      this.socket.emit('get-channel-members', { code: data.newCode });
      this.socket.emit('request-online-users', { code: data.newCode });
      this.socket.emit('request-voice-users', { code: data.newCode });
    } else if (wasInVoiceHere) {
      this.socket.emit('request-voice-users', { code: data.newCode });
    }
    if (this.user.isAdmin) {
      this._showToast(t('toasts.channel_code_rotated', { name: ch.name }), 'info');
    }
  });

  // ── Channel code settings updated ───────────────
  this.socket.on('channel-code-settings-updated', (data) => {
    const ch = this.channels.find(c => c.id === data.channelId);
    if (ch && data.settings) {
      ch.code_visibility = data.settings.code_visibility;
      ch.code_mode = data.settings.code_mode;
      ch.code_rotation_type = data.settings.code_rotation_type;
      ch.code_rotation_interval = data.settings.code_rotation_interval;
    }
  });

  // ── Webhook events ──────────────────────────────
  this.socket.on('webhook-created', (wh) => {
    // Habitat fork: a delayed token belongs only to the channel that requested it.
    if (wh.channel_code !== document.getElementById('webhook-modal')._channelCode) return;
    // Show token once
    const reveal = document.getElementById('webhook-token-reveal');
    const urlDisplay = document.getElementById('webhook-url-display');
    const baseUrl = window.location.origin;
    urlDisplay.value = `${baseUrl}/api/webhooks/${wh.token}`;
    reveal.style.display = 'block';
    // Refresh the list
    const code = document.getElementById('webhook-modal')._channelCode;
    if (code) this.socket.emit('get-webhooks', { channelCode: code });
  });
  this.socket.on('webhooks-list', (data) => {
    this._renderWebhookList(data.webhooks, data.channelCode);
  });
  this.socket.on('webhook-deleted', (data) => {
    const code = document.getElementById('webhook-modal')._channelCode;
    if (code) this.socket.emit('get-webhooks', { channelCode: code });
  });
  this.socket.on('webhook-toggled', (data) => {
    const code = document.getElementById('webhook-modal')._channelCode;
    if (code) this.socket.emit('get-webhooks', { channelCode: code });
  });
  this.socket.on('bot-updated', (msg) => {
    this._showToast(msg, 'success');
  });
},

_listenMessageChanges() {
  // ── Status updated ──────────────────────────────
  this.socket.on('status-updated', (data) => {
    this.userStatus = data.status;
    this.userStatusText = data.statusText;
    this._updateStatusPickerUI();
  });

  // ── User profile popup data ─────────────────────
  this._isHoverPopup = false;
  this._hoverProfileTimer = null;
  this._hoverCloseTimer = null;
  this._hoverAutoCloseTimer = null;
  this._hoverFadeTimeout = null;
  this._hoverTarget = null;

  // Habitat fork: the DM dock reads the same untagged reply as an explicit profile popup.
  // The server sends nothing when it finds no profile, so a request stops
  // waiting after a while; otherwise a later dock read would open a popup.
  let popupUserId, popupConnection, popupDeadline;
  const stopWaiting = () => { clearTimeout(popupDeadline); popupUserId = popupDeadline = null; };
  this.socket.onAnyOutgoing?.((event, request) => {
    if (event === 'get-user-profile' && !request.habitatDock) {
      stopWaiting();
      popupUserId = request.userId;
      popupConnection = this.socket.id;
      popupDeadline = setTimeout(stopWaiting, 10000);
    }
  });
  this.socket.on('user-profile', (profile) => {
    if (profile.id !== popupUserId || this.socket.id !== popupConnection) return;
    stopWaiting();
    this._showProfilePopup(profile);
  });

  this.socket.on('bio-updated', (data) => {
    // Habitat fork: Edit Profile closes quietly after sending its changes.
    this.user.bio = data.bio || '';
  });

  this.socket.on('profile-theme-updated', (data) => {
    this.user.profileTheme = this._cleanProfileTheme(data?.theme);
    localStorage.setItem('haven_user', JSON.stringify(this.user));
  });

  this.socket.on('banner-color-updated', (data) => {
    this.user.bannerColor = this._safeHexColor(data?.color);
    localStorage.setItem('haven_user', JSON.stringify(this.user));
  });

  this.socket.on('birthday-updated', (data) => {
    // Habitat fork: even a late receipt updates the cache without adding a save notification.
    this.user.birthday = data.birthday || null;
    this.user.birthdaySetAt = data.birthdaySetAt || null;
    this.user.birthdayHideYear = data.birthdayHideYear !== false;
    this.user.birthdayHidden = data.birthdayHidden === true;
    localStorage.setItem('haven_user', JSON.stringify(this.user));
  });

  // ── Username rename ──────────────────────────────
  this.socket.on('renamed', (data) => {
    this.token = data.token;
    this.user = {...this.user, ...data.user};
    if (this.voice && data.user.id) this.voice.localUserId = data.user.id;
    localStorage.setItem('haven_token', data.token);
    localStorage.setItem('haven_user', JSON.stringify(this.user));
    document.getElementById('current-user').textContent = data.user.displayName || data.user.username;
    const loginEl = document.getElementById('login-name');
    if (loginEl) loginEl.textContent = `@${data.user.username}`;
    this._renderUserBarAvatar();
    // Habitat fork: slash commands and moderator renames still announce the new name.
    if (this._profileRenameExpected === data.user.displayName) this._profileRenameExpected = null;
    else this._showToast(t('toasts.display_name_changed', { name: data.user.displayName || data.user.username }), 'success');
    // Refresh admin UI in case admin status changed
    this.user.permissions = data.user.permissions || this.user.permissions || [];
    this.user.globalPermissions = data.user.globalPermissions || this.user.globalPermissions || [];
    const canCreate = data.user.isAdmin || this._hasGlobalPerm('create_channel');
    document.getElementById('admin-controls').style.display = canCreate ? 'block' : 'none';
    // Same gate as login and roles-updated, so a moderator who changes their
    // display name keeps the Admin tab instead of losing it until reload.
    const canModerate = data.user.isAdmin || (this.user.effectiveLevel || 0) >= 25;
    document.getElementById('admin-mod-panel').style.display = (canModerate || this._hasAnyAdminSettingsAccess()) ? 'block' : 'none';
  });

  this.socket.on('user-renamed', (data) => {
    if (data.channelCode === this.currentChannel) {
      // Habitat fork: identify name changes with the edit drawing in the notice gutter.
      this._appendSystemMessage(t('header.messages.user_renamed', { oldName: data.oldName, newName: data.newName }), 'edit');
    }
  });

  // Update DM sidebar names when a user renames
  this.socket.on('dm-name-updated', (data) => {
    if (!data || !data.userId || !data.newName) return;
    let needsRender = false;
    for (const ch of this.channels) {
      if (ch.is_dm && ch.dm_target && ch.dm_target.id === data.userId) {
        ch.dm_target.username = data.newName;
        needsRender = true;
      }
    }
    if (needsRender) {
      this._renderChannels(this.channels);
      // Update channel header if currently viewing a DM with this user
      const curCh = this.channels.find(c => c.code === this.currentChannel);
      if (curCh && curCh.is_dm && curCh.dm_target && curCh.dm_target.id === data.userId) {
        const headerName = document.querySelector('.channel-info h3');
        if (headerName) headerName.textContent = `@ ${this._getNickname(data.userId, data.newName)}`;
      }
    }
  });

  // ── Message edit / delete ──────────────────────────
  this.socket.on('message-edited', async (data) => {    if (data.channelCode === this.currentChannel || data.channelCode === this._activeDMPip) {
      const msgEls = document.querySelectorAll(`[data-msg-id="${data.messageId}"]`);
      if (!msgEls.length) return;
      // E2E: decrypt once if needed (same content for both copies)
      let displayContent = data.content;
      const wasE2E = HavenE2E.isEncrypted(data.content) || !!this._isGroupEnvelope?.(data.content) || !!this._isGroupDm?.(data.channelCode);
      if (wasE2E) {
        const partner = this._getE2EPartnerFor(data.channelCode);
        if (partner) {
          try {
            const plain = await this._e2eDecryptText(partner, data.content, data.userId);
            if (plain !== null) displayContent = plain;
            else displayContent = t('header.messages.decrypt_failed');
          } catch { displayContent = t('header.messages.decrypt_failed'); }
        } else {
          displayContent = t('header.messages.decrypt_failed');
        }
      }
      // A forum card shows a title and a snippet rather than the message
      // body, so it is rebuilt from the new text instead of patched in place.
      if (this._forumActive && this._forumApplyContentEdit?.(data.messageId, displayContent)) return;
      msgEls.forEach((msgEl) => {
        const contentEl = msgEl.querySelector('.message-content, .thread-msg-content');
        if (!contentEl) return;
        // Habitat fork: edits can add or remove the row's mention band.
        contentEl.innerHTML = this._formatRowContent(msgEl, this._roleMenuText(data.messageId, displayContent), wasE2E);
        msgEl.dataset.rawContent = displayContent;
        // Habitat fork: edits and purges replace the spoken excerpt along with the rendered text.
        this._labelMessageRow(msgEl);
        let editedTag = msgEl.querySelector('.edited-tag');
        if (!editedTag) {
          editedTag = document.createElement('span');
          editedTag.className = 'edited-tag';
          editedTag.title = t('header.messages.edited_at', { date: this._fmtDateTime(data.editedAt) });
          editedTag.textContent = t('header.messages.edited');
          contentEl.appendChild(editedTag);
        }
        this._restoreSilentTag?.(msgEl, contentEl);
      });
    }
  });

  // ── Bulk purge: admin replaced all of a user's messages with placeholder text ──
  this.socket.on('user-messages-purged', (data) => {
    if (!data || !data.channelCode) return;
    const placeholder = data.placeholder || t('modals.admin_action.purge_message_placeholder');
    if (data.channelCode === this.currentChannel) {
      const userMsgs = document.querySelectorAll(`[data-user-id="${data.userId}"]`);
      userMsgs.forEach(msgEl => {
        const contentEl = msgEl.querySelector('.message-content, .thread-msg-content');
        if (contentEl) {
          // Habitat fork: keep a reply band when the original body is purged.
          try { contentEl.innerHTML = this._formatRowContent(msgEl, placeholder); }
          catch {
            contentEl.textContent = placeholder;
            if (msgEl.dataset.mentionsMe === 'body') delete msgEl.dataset.mentionsMe;
          }
        }
        msgEl.dataset.rawContent = placeholder;
        this._labelMessageRow(msgEl);
      });
    }
  });

  this.socket.on('message-deleted', (data) => {
    // Habitat fork: discard this parent's reply and leave focus alone outside its panel.
    const parent = String(data.messageId);
    let draft = this._threadDrafts?.get(parent);
    if (String(this._activeThreadParent) === parent) {
      draft = document.getElementById('thread-input')?.value;
      const panel = document.getElementById('thread-panel');
      const restoreFocus = !!panel?.contains(document.activeElement);
      // The opener may be a button on the row that is about to disappear.
      if (restoreFocus && this._threadOpener?.closest?.('[data-msg-id]')?.dataset.msgId === parent) {
        this._threadOpener = document.getElementById('message-input');
      }
      this._closeThread({ discardDraft: true, restoreFocus });
    }
    this._threadDrafts?.delete(parent);
    if (draft?.trim()) this._showToast(t('surface.thread_discarded'), 'info');
    if (data.channelCode === this.currentChannel || data.channelCode === this._activeDMPip) {
      const msgEls = document.querySelectorAll(`[data-msg-id="${data.messageId}"]`);
      msgEls.forEach((msgEl) => {
        const next = msgEl.nextElementSibling;
        if (next && next.classList.contains('message-compact')) {
          try { this._promoteCompactToFull(next); } catch (e) { console.warn('[Messages] compact row promotion failed', e); }
        } else if (next && next.classList.contains('thread-compact')
                   && !msgEl.classList.contains('thread-compact')) {
          // Deleting the head of a thread group (a full row): promote the next
          // compact reply so it keeps an author header. Deleting a middle
          // compact row needs no promotion; the head above it still stands.
          try { this._promoteThreadCompactToFull(next); } catch (e) { console.warn('[Messages] thread row promotion failed', e); }
        }
        msgEl.remove();
      });
      this._forumBlogPieceRemoved?.(data.messageId);
      this._forumBlogRecount?.();
    }
    // Drop the row from the search panel too, regardless of which channel is
    // open. Results are cross-channel and this only fires on a confirmed
    // delete, so removal stays truthful. (search-overhaul phase 3)
    this._searchRemoveResult?.(data.channelCode, data.messageId);
  });

  // Someone deleted every message they wrote (#5686): one event per channel.
  // Their rows go from whatever is on screen, and the open channel is loaded
  // again so the compact chains and the history cursor come out right.
  this.socket.on('messages-purged', (data) => {
    if (!data || !data.channelCode || !data.userId) return;
    const uid = String(data.userId);
    const views = [
      ['messages', this.currentChannel], ['thread-messages', this.currentChannel],
      ['dm-pip-messages', this._activeDMPip],
    ];
    for (const [id, code] of views) {
      if (code !== data.channelCode) continue;
      document.getElementById(id)?.querySelectorAll(`[data-msg-id][data-user-id="${uid}"]`).forEach(el => el.remove());
    }
    if (data.channelCode === this.currentChannel) {
      this._oldestMsgId = null;
      this._noMoreHistory = false;
      this._loadingHistory = false;
      this._historyBefore = null;
      this._newestMsgId = null;
      this._noMoreFuture = true;
      this._loadingFuture = false;
      this._historyAfter = null;
      this.socket.emit('get-messages', { code: this.currentChannel });
    }
  });

  // Attachment tags edited (#tagging phase 3). Repaint the Tags footer on every
  // rendered copy of the message. Fires cross-channel (users are joined to all
  // their channel rooms), so search results update too, wherever they're shown.
  this.socket.on('message-tags-updated', (data) => {
    if (!data || !data.messageId) return;
    this._updateMessageTagsFooter?.(data.messageId, data.tags || []);
  });

  // ── Privacy pass ─────────────────────────────────
  // How far a video's location cleaning has got (src/privacyPass.js).
  this.socket.on('upload-processing', (data) => {
    this._uploadProcessing?.get(data?.uploadId)?.(Math.max(0, Math.min(100, Number(data.percent) || 0)));
  });

  // ── Low disk warning (admins only, #5505) ────────
  // The server only sends this to admins, and only when the state changes, so
  // there is nothing to filter here beyond reflecting whatever it last said.
  // Toast on the way in so it is noticed once; the banner is what persists.
  this.socket.on('disk-status', (data) => {
    const banner = document.getElementById('disk-low-banner');
    if (!banner || !data) return;
    if (!data.low) {
      banner.style.display = 'none';
      return;
    }
    const label = t('banners.disk_low');
    const detail = data.freeMb === null
      ? label
      : t('banners.disk_low_detail', { free: data.freeMb, reserve: data.reserveMb });
    banner.querySelector('.disk-low-text').textContent = label;
    banner.title = detail;
    banner.style.display = 'inline-flex';
    this._showToast(detail, 'error');
  });

  // ── Bot soundboard trigger ───────────────────────
  this.socket.on('play-sound', (data) => {
    if (data.channelCode === this.currentChannel && data.soundUrl) {
      this._playSoundFile(data.soundUrl);
    }
  });

  // ── Messages moved (source channel) ──────────────
  this.socket.on('messages-moved', (data) => {
    if (data.channelCode === this.currentChannel) {
      for (const id of data.messageIds) {
        const msgEl = document.querySelector(`[data-msg-id="${id}"]`);
        if (msgEl) {
          const next = msgEl.nextElementSibling;
          if (next && next.classList.contains('message-compact')) {
            try { this._promoteCompactToFull(next); } catch (err) { console.warn('[Messages] compact row promotion failed', err); }
          }
          msgEl.remove();
        }
        this._forumTopics?.delete(Number(id));
      }
    }
    // Move to... took the open thread's message to another channel and its
    // replies went along, so the panel here would stop getting new ones. A
    // move into a thread (toThread) reopens it there (app-move-to-thread.js),
    // and someone already looking at the destination keeps it.
    const panel = document.getElementById('thread-panel');
    const active = Number(this._activeThreadParent);
    if (!data.toThread && active && panel && panel.style.display !== 'none'
        && data.toChannel !== this.currentChannel && (data.messageIds || []).map(Number).includes(active)) {
      this._closeThread();
      this._showToast(t('modals.move_messages.open_thread_moved'), 'info');
    }
  });

  // ── Messages received (destination channel) ──────
  this.socket.on('messages-received', (data) => {
    if (data.channelCode === this.currentChannel) {
      // Reload the channel to show the moved messages in correct order
      this.socket.emit('join-channel', { code: this.currentChannel }, () => {});
    }
  });

  // ── Pin / Unpin ──────────────────────────────────
  this.socket.on('message-pinned', (data) => {
    if (data.channelCode === this.currentChannel) {
      const msgEl = document.querySelector(`#messages [data-msg-id="${data.messageId}"]`);
      if (msgEl) {
        msgEl.classList.add('pinned');
        msgEl.dataset.pinned = '1';
        // A pin keeps a self-destructing message (the server drops its timer).
        msgEl.querySelector('.msg-self-destruct')?.remove();
        // Add pin tag to header
        const header = msgEl.querySelector('.message-header');
        if (header && !header.querySelector('.pinned-tag')) {
          header.insertAdjacentHTML('beforeend', `<span class="pinned-tag" title="${t('app.messages.pinned')}">📌</span>`);
        }
        // Update toolbar: swap pin → unpin
        const pinBtn = msgEl.querySelector('[data-action="pin"]');
        if (pinBtn) { pinBtn.dataset.action = 'unpin'; pinBtn.title = t('msg_toolbar.unpin'); }
      }
      // Habitat fork: give the notice icon its own column.
      this._appendSystemMessage(t('header.messages.pinned_by', { name: data.pinnedBy }), 'pin');
      this._markPinUnread?.(data.messageId);
      this._bumpPinIndicator?.(1);
      // A pinned topic heads the forum list and its menu should offer Unpin,
      // so the cached topic follows and the cards are rebuilt (#5650).
      const topic = this._forumTopics && this._forumTopics.get(data.messageId);
      if (topic) { topic.pinned = 1; if (this._forumActive) this._forumReload(); }

      // Habitat fork: either open pin surface needs the newly pinned message.
      const pinsPipPanel = document.getElementById('pins-pip-panel');
      if (document.getElementById('pinned-panel')?.style.display === 'block' ||
          (pinsPipPanel && pinsPipPanel.style.display !== 'none' && this._pinsPipChannelCode === this.currentChannel)) {
        // Habitat fork: a silent refresh also needs a deadline.
        this._requestPins();
      }
    }
  });

  this.socket.on('message-unpinned', (data) => {
    if (data.channelCode === this.currentChannel) {
      const msgEl = document.querySelector(`#messages [data-msg-id="${data.messageId}"]`);
      if (msgEl) {
        msgEl.classList.remove('pinned');
        delete msgEl.dataset.pinned;
        const tag = msgEl.querySelector('.pinned-tag');
        if (tag) tag.remove();
        // Update toolbar: swap unpin → pin
        const unpinBtn = msgEl.querySelector('[data-action="unpin"]');
        if (unpinBtn) { unpinBtn.dataset.action = 'pin'; unpinBtn.title = t('msg_toolbar.pin'); }
      }
      const topic = this._forumTopics && this._forumTopics.get(data.messageId);
      if (topic) { topic.pinned = 0; if (this._forumActive) this._forumReload(); }
      // Remove from pinned sidebar panel if it's open
      const pinnedItem = document.querySelector(`#pinned-panel .pinned-item[data-msg-id="${data.messageId}"]`);
      if (pinnedItem) {
        pinnedItem.remove();
        const count = document.getElementById('pinned-count');
        const remaining = document.querySelectorAll('#pinned-list .pinned-item').length;
        // Habitat fork: keep the popout title when its count changes.
        count.dataset.count = String(remaining);
        if (remaining === 0) {
          document.getElementById('pinned-list').innerHTML = `<p class="surface-state muted-text" role="status">${t('pinned_panel.no_messages')}</p>`;
        }
      }
      // Remove from Pins PiP if it's open (same DOM surgery, no re-fetch needed)
      const pipItem = document.querySelector(`#pins-pip-list .pinned-item[data-msg-id="${data.messageId}"]`);
      if (pipItem) {
        pipItem.remove();
        const pipList = document.getElementById('pins-pip-list');
        if (pipList && !pipList.querySelector('.pinned-item')) {
          pipList.innerHTML = `<p class="surface-state muted-text" role="status">${t('pinned_panel.no_messages')}</p>`;
        }
      }
      // Keep the cached _lastPins in sync so a subsequent pop-out isn't stale
      if (this._lastPins) {
        this._lastPins = this._lastPins.filter(p => p.id !== data.messageId);
      }
      // Habitat fork: give the notice icon its own column.
      this._appendSystemMessage(t('header.messages.message_unpinned'), 'pin');
      this._bumpPinIndicator?.(-1);
    }
  });

  this.socket.on('pinned-messages', async (data) => {
    if (data.channelCode === this.currentChannel) {
      // Decrypt E2E-encrypted pinned messages in DMs before rendering
      if (data.pins && data.pins.length) {
        await this._decryptMessages(data.pins, data.channelCode);
      }
      // Habitat fork: decryption may finish after navigation or dismissal.
      if (data.channelCode !== this.currentChannel) return;
      this._renderPinnedPanel(data.pins);
      // The user just opened the pinned panel and saw everything in it, so
      // mark all current pin ids as seen so the unread dot clears.
      if (['pinned-panel', 'pins-pip-panel'].some(id => ['block', 'flex'].includes(document.getElementById(id)?.style.display))) this._markPinsSeen?.(data.pins || []);
    }
  });

  // ── Channel thread list (#5506) ──
  this.socket.on('channel-threads', (data) => {
    if (!data || data.channelCode !== this.currentChannel) return;
    this._threadListData = Array.isArray(data.threads) ? data.threads : [];
    const search = document.getElementById('threads-list-search');
    this._renderThreadList?.(search ? search.value : '');
  });

  // ── Channel Media Gallery (#5350) ──
  this.socket.on('channel-media', (data) => {
    if (!data || data.channelCode !== this.currentChannel) return;
    this._renderMediaGallery?.(data);
  });

  this.socket.on('message-archived', (data) => {
    if (data.channelCode === this.currentChannel) {
      const msgEl = document.querySelector(`[data-msg-id="${data.messageId}"]`);
      if (msgEl) {
        msgEl.classList.add('archived');
        msgEl.dataset.archived = '1';
        // Protecting keeps a self-destructing message (the server drops its timer).
        msgEl.querySelector('.msg-self-destruct')?.remove();
        const header = msgEl.querySelector('.message-header');
        if (header && !header.querySelector('.archived-tag')) {
          header.insertAdjacentHTML('beforeend', `<span class="archived-tag" title="${t('app.messages.protected')}">🛡️</span>`);
        }
        // For compact messages, add tag to content
        const content = msgEl.querySelector('.message-content');
        if (msgEl.classList.contains('message-compact') && content && !content.querySelector('.archived-tag')) {
          content.insertAdjacentHTML('afterbegin', `<span class="archived-tag" title="${t('app.messages.protected')}">🛡️</span>`);
        }
        // A forum topic card shows the shield with its tags (#5622).
        const forumTags = msgEl.classList.contains('forum-topic') ? msgEl.querySelector('.forum-topic-tags') : null;
        if (forumTags && !forumTags.querySelector('.archived-tag')) {
          forumTags.insertAdjacentHTML('afterbegin', `<span class="forum-tag forum-tag-protected archived-tag" title="${t('app.messages.protected')}">🛡️</span>`);
        }
        // Update toolbar: swap archive → unarchive
        const archBtn = msgEl.querySelector('[data-action="archive"]');
        if (archBtn) { archBtn.dataset.action = 'unarchive'; archBtn.title = t('app.messages.unprotect_btn'); }
      }
      // Habitat fork: give the notice icon its own column.
      this._appendSystemMessage(t('header.messages.protected_by', { name: data.archivedBy }), 'shield', Number(data.messageId));
    }
    // Keep the cached topic in step so a re-rendered card keeps its shield.
    const topic = this._forumTopics && this._forumTopics.get(data.messageId);
    if (topic) topic.is_archived = 1;
  });

  this.socket.on('message-unarchived', (data) => {
    if (data.channelCode === this.currentChannel) {
      const msgEl = document.querySelector(`[data-msg-id="${data.messageId}"]`);
      if (msgEl) {
        msgEl.classList.remove('archived');
        delete msgEl.dataset.archived;
        const tag = msgEl.querySelector('.archived-tag');
        if (tag) tag.remove();
        // Also remove from compact message content
        const contentTag = msgEl.querySelector('.message-content .archived-tag');
        if (contentTag) contentTag.remove();
        // Update toolbar: swap unarchive → archive
        const unarchBtn = msgEl.querySelector('[data-action="unarchive"]');
        if (unarchBtn) { unarchBtn.dataset.action = 'archive'; unarchBtn.title = t('app.messages.protect_btn'); }
      }
      // Habitat fork: give the notice icon its own column.
      this._appendSystemMessage(t('header.messages.message_unprotected'), 'shield', Number(data.messageId));
    }
    const topic = this._forumTopics && this._forumTopics.get(data.messageId);
    if (topic) topic.is_archived = 0;
  });
},

_listenAdminAndPrefs() {
  // ── Admin moderation events ────────────────────────
  this.socket.on('kicked', (data) => {
    if (data.group) {
      // Removed from a group DM, not from the server.
      const ch = this.channels?.find(c => c.code === data.channelCode);
      const group = ch ? this._groupName(ch) : t('groups.default_name');
      this._showToast(data.reason ? t('groups.removed_reason', { group, reason: data.reason }) : t('groups.removed', { group }), 'error');
    } else {
      // A kick is from one channel, not the server: name it when known.
      const ch = this.channels?.find(c => c.code === data.channelCode);
      if (ch && ch.name) {
        const channel = ch.name;
        this._showToast(data.reason ? t('toasts.kicked_from_channel_reason', { channel, reason: data.reason }) : t('toasts.kicked_from_channel', { channel }), 'error');
      } else {
        this._showToast(data.reason ? t('toasts.kicked_from_server_reason', { reason: data.reason }) : t('toasts.kicked_from_server'), 'error');
      }
    }
    if (this.currentChannel === data.channelCode) {
      this.currentChannel = null;
      this._showWelcome();
    }
  });

  this.socket.on('banned', (data) => {
    this._showToast(data.reason ? t('toasts.banned_from_server_reason', { reason: data.reason }) : t('toasts.banned_from_server'), 'error');
    setTimeout(() => {
      this._clearChannelCodeMap();
      localStorage.removeItem('haven_token');
      localStorage.removeItem('haven_user');
      window.location.href = '/';
    }, 3000);
  });

  this.socket.on('muted', (data) => {
    this._showToast(data.reason ? t('toasts.muted_reason', { duration: data.duration, reason: data.reason }) : t('toasts.muted', { duration: data.duration }), 'error');
  });

  this.socket.on('unmuted', () => {
    this._showToast(t('toasts.unmuted'), 'success');
    // Habitat fork: the timeout notice now blocks the composer, so lifting
    // the timeout early has to lift the notice with it.
    clearTimeout(this._timeoutNoticeTimer);
    const bar = document.getElementById('timeout-notice');
    if (bar) bar.style.display = 'none';
    this._updateComposerVisibility?.(this.channels?.find(ch => ch.code === this.currentChannel));
  });

  this.socket.on('ban-list', (data) => {
    this._renderBanList(data);
  });

  // (#5457) A banned user submitted an appeal. Nudge online admins and, if the
  // Banned Users modal is open, refresh it so the appeal shows immediately.
  this.socket.on('ban-appeal-received', (data) => {
    if (!this.user?.isAdmin) return;
    this._showToast(t('toasts.ban_appeal_received', {
      username: data?.username || t('toasts.banned_user'),
    }), 'info');
    const bansModal = document.getElementById('bans-modal');
    if (bansModal && bansModal.style.display !== 'none') {
      this.socket.emit('get-bans');
    }
  });

  this.socket.on('ip-ban-list', (data) => {
    this._renderIpBanList(data);
  });

  this.socket.on('deleted-users-list', (data) => {
    this._renderDeletedUsersList(data);
  });

  this.socket.on('user-deleted', (data) => {
    // Remove from cached members list so the popup updates without a full refresh
    if (this._allMembersData) {
      this._allMembersData = this._allMembersData.filter(m => m.id !== data.userId);
      this._filterAllMembers();
    }
  });

  // Extension files are replaced on the server, but each client keeps its
  // current code until reload so running plugin state is not hot-swapped.
  this.socket.on('extensions-updated', () => this._showExtensionReloadNotice());

  // ── Server settings ────────────────────────────────
  this.socket.on('server-settings', (settings, envInfo) => {
    // The channel list can land first (it is asked for first, and on a slow
    // start it usually wins), drawn without this setting; redraw it once the
    // real value is known (#5723).
    // Habitat fork: a saved show choice can arrive after the first channel render.
    const hideBadges = (s) => s?.hide_disabled_channel_badges !== 'false';
    const redrawChannels = hideBadges(this.serverSettings) !== hideBadges(settings);
    // Habitat fork: the derived name feeds the sidebar, home rail and mutual-server label.
    // Only the inherited Haven default gets the product name. Keep the configured name verbatim.
    this.serverSettings = !settings.server_name && settings.server_name_effective === 'Haven'
      ? { ...settings, server_name_effective: 'Habitat' } : settings;
    // Habitat fork: the server's default sounds apply to sounds a member has not picked.
    this.notifications?.applyServerDefaults?.(this.serverSettings);
    this._syncDefaultSoundSelects?.();
    if (redrawChannels) this._renderChannels?.();
    // Idle detection starts during app initialization, before this async
    // settings payload arrives. Re-plan its initial timer with server values.
    this._refreshIdleTimeout?.();
    // Which of these settings also have a value waiting in the environment,
    // so the panel can say which one is actually in effect. (#5489)
    this.serverEnvSettings = envInfo || {};
    this._syncGifButton();
    // TEMPORARY (#5649): a one-time notice to admins that channel access moved
    // from roles to the channel's Required roles. Remove after the 4.8.x cycle.
    if (settings && settings.role_gate_notice === '1' && !this._roleGateNoticeShown &&
        (this.user?.isAdmin || this._hasPerm?.('manage_roles') || this._hasPerm?.('manage_server'))) {
      this._roleGateNoticeShown = true;
      const modal = document.getElementById('role-gate-notice-modal');
      if (modal) {
        modal.style.display = 'flex';
        document.getElementById('role-gate-notice-ok')?.addEventListener('click', () => {
          modal.style.display = 'none';
          this.socket.emit('update-server-setting', { key: 'role_gate_notice', value: '0' });
        }, { once: true });
      }
    }
    this._applyServerSettings();
    this._renderChannelTemplates();
    this._maybeShowSetupWizard();
  });

  this.socket.on('server-setting-changed', (data) => {
    // Habitat fork: clearing a configured name restores the same brand as the initial snapshot.
    this.serverSettings[data.key] = data.key === 'server_name_effective' && !this.serverSettings.server_name && data.value === 'Haven'
      ? 'Habitat' : data.value;
    if (data.key.startsWith('auto_away_')) this._refreshIdleTimeout?.();
    if (data.key === 'gif_search_available') this._syncGifButton();
    if (data.key.startsWith('default_sound_')) { this.notifications?.applyServerDefaults?.(this.serverSettings); this._syncDefaultSoundSelects?.(); }
    this._applyServerSettings();
    if (data.key === 'channel_templates') this._renderChannelTemplates();
    if (data.key === 'hide_disabled_channel_badges' || data.key === 'category_layout' || data.key === 'category_short_names') this._renderChannels?.();
  });

  // ── Webhooks list ──────────────────────────────────
  this.socket.on('webhooks-list', (data) => {
    this._renderWebhooksList(data.webhooks || []);
    // Also update bot modal sidebar if open
    if (document.getElementById('bot-modal')?.style.display === 'flex') {
      this._renderBotSidebar(data.webhooks || []);
      // Re-show detail panel if a bot was selected
      if (this._selectedBotId) {
        const stillExists = (data.webhooks || []).find(w => w.id === this._selectedBotId);
        if (stillExists) this._showBotDetail(this._selectedBotId);
        else {
          this._selectedBotId = null;
          document.getElementById('bot-detail-panel').innerHTML = `<p class="muted-text" style="padding:20px;text-align:center">${t('settings.admin.bots_select_hint')}</p>`;
        }
      }
    }
  });

  // ── User preferences (persistent theme etc.) ───────
  this.socket.on('preferences', (prefs) => {
    this._userPrefs = prefs || {};
    this._prefsReceived = true;
    // Your own channel order, pinned DMs and DM sort may arrive after the
    // sidebar was drawn (#5779, app-dm-pins.js, app-dm-sort.js).
    this._adoptAccountDmSort();
    if ((this._userPrefs.channel_order || this._userPrefs.pinned_dms || this._userPrefs.dm_sort) && Array.isArray(this.channels) && this.channels.length) this._renderChannels();
    // The top-bar Android banner waits for this record before it shows (#5594).
    this._syncAndroidBanner?.();
    // Effects come back from the server like the theme does; restore them
    // first so applyThemeFromServer() applies the saved pick, not the default.
    if (prefs.effects && typeof syncEffectsFromServer === 'function') syncEffectsFromServer(prefs.effects);
    // Habitat fork: keep theme-init.js's cached server default current.
    try {
      if (this.serverSettings.default_theme) localStorage.setItem('haven_default_theme', this.serverSettings.default_theme);
      else localStorage.removeItem('haven_default_theme');
    } catch { /* storage blocked */ }
    if (prefs.theme) {
      // User has a saved personal theme preference: apply it
      applyThemeFromServer(prefs.theme, true, true);
    } else if (this.serverSettings.default_theme) {
      // No personal preference: apply the server's default theme
      applyThemeFromServer(this.serverSettings.default_theme);
    } else if (prefs.effects && typeof applyEffects === 'function') {
      // No theme pass to carry them, so the restored effects apply here.
      applyEffects(_getStoredEffectMode());
    }
    // Habitat fork: restore the member’s content filter on each device.
    if (prefs.hide_nsfw != null) {
      try { localStorage.setItem('haven_hide_nsfw', prefs.hide_nsfw); } catch { /* storage blocked (private mode): nothing is remembered, nothing else breaks */ }
      const nsfwToggle = document.getElementById('hide-nsfw-channels');
      if (nsfwToggle) nsfwToggle.checked = prefs.hide_nsfw === 'true';
    }
    // Activity toggles live entirely server-side (other clients must honour
    // them), so the UI can only be correct once prefs land.
    this._syncActivityUI?.();
    // Reflect any saved timezone/format in the settings row now that prefs are
    // known. The first-run modal itself is gated separately via the welcome
    // popup sequencer (_shouldShowTzPrompt).
    this._updateTimezoneSummary?.();
  });

  // Habitat fork: only show the notice when the account still needs codes and has not seen it.
  this.socket.on('recovery-notice-state', ({ show } = {}) => {
    if (show) setTimeout(() => this._showRecoveryNotice(), 2500);
  });

  // ── Rich presence: linked accounts ─────────────────
  this.socket.on('connections', (data) => {
    const prev = new Set((this._connections?.connections || []).map(c => c.provider));
    this._connections = data || { connections: [], available: {} };
    this._renderConnections?.();
    // The quick toggles in the status picker read as on only when a provider
    // is linked, so linking or unlinking one has to refresh them.
    this._syncStatusPickerActivity?.();
    // The link may have completed in a different browser window entirely, so
    // this push is often the first the app hears of it, so announce anything
    // newly linked rather than letting the row change silently.
    for (const c of (this._connections.connections || [])) {
      if (!prev.has(c.provider)) {
        const label = c.provider.charAt(0).toUpperCase() + c.provider.slice(1);
        this._showToast(t('users.connections.link_success', { provider: label }), 'success');
      }
    }
  });

  // ── Listening presence: webhook token state ───
  // token is a string when the feature is on, null when off. The full URL is
  // built client-side from this origin so the server never handles it.
  this.socket.on('listening-state', (data) => {
    this._applyListeningState?.(data?.token || null);
  });

  // Server issued a short-lived link token: hand off to the provider in a
  // SEPARATE window.
  //
  // This used to navigate the current page. In the desktop app that meant the
  // Haven window itself became Steam's sign-in page, and once the flow
  // finished somewhere else (Steam's QR sign-in hands off to the default
  // browser) the app was stranded on a provider page with no way back.
  //
  // The popup owns the whole round-trip and closes itself at the end; the app
  // window never moves. If the link succeeds, the server pushes a 'connections'
  // update to every socket this user has open, so the UI refreshes regardless
  // of which browser actually completed the flow.
  this.socket.on('connect-token', (data) => {
    if (!data || !data.provider || !data.token) return;
    const url = `/connect/${encodeURIComponent(data.provider)}?token=${encodeURIComponent(data.token)}`;
    const win = window.open(url, 'haven-connect', 'width=820,height=760,menubar=no,toolbar=no');
    if (!win) {
      // Popup blocked: tell the user rather than silently doing nothing.
      this._showToast(t('users.connections.allow_popups'), 'error');
    }
  });

  // ── Burn-after-read DM events (#5280) ──────────────
  this.socket.on('message-burning', (data) => {
    if (!data || !data.messageId) return;
    const el = document.querySelector(`#messages [data-msg-id="${data.messageId}"], #dm-pip-messages [data-msg-id="${data.messageId}"]`);
    if (!el) return;
    el.dataset.burnStartedAt = data.burningStartedAt || new Date().toISOString();
    el.dataset.burnSeconds = String(data.burnSeconds || 0);
    // Remove the static "pending" flame label once the countdown is live
    el.querySelector('.burn-pending-label')?.remove();
    this._startBurnCountdown?.(el, data.burnSeconds, el.dataset.burnStartedAt);
  });

  this.socket.on('message-burned', (data) => {
    if (!data || !data.messageId) return;
    document.querySelectorAll(`[data-msg-id="${data.messageId}"]`).forEach(el => {
      this._replaceBurnedMessage?.(el);
    });
  });

  // ── Search results ─────────────────────────────────
  // Global FTS search is server-paged; results belong to the shared public
  // context (DMs are searched locally). total/page drive the pager. The
  // panel/pager/cache live in app-search.js. (search-overhaul phase 2)
  this.socket.on('search-results', (data) => {
    // Drop stale responses: only the latest issued query's token counts, so a
    // slow earlier query can't overwrite newer results. (search-overhaul)
    if (data.token != null && data.token !== this._searchSeq) return;
    this._searchReceiveResults('__public__', {
      results: data.results || [],
      total: data.total || 0,
      page: data.page || 1,
      query: data.query,
      filters: data.filters || null,
      isDM: !!data.isDM,
    });
  });

  // The server refused a search because this account hit the per-account rate
  // limit. Clear the spinner and toast, but leave the existing results in
  // place. Token-gated so a stale refusal can't kill a fresher spinner.
  this.socket.on('search-throttled', (data) => {
    if (data && data.token != null && data.token !== this._searchSeq) return;
    this._searchOnThrottled();
  });

  // Active tokenizer's minimum query length (trigram 3, word tokenizers 2), so
  // the input gate matches what the server can actually match. (phase 2)
  this.socket.on('search-config', (d) => {
    this._searchMinChars = (d && d.minChars) || 2;
  });

  // ── Voice roster watchdog ───────────────────────────────────────────
  // The user has repeatedly reported that after a while in voice on the
  // desktop client, they vanish from BOTH the right voice panel and the
  // left sidebar voice indicator while peers still see them (and audio
  // often still works). Every prior fix relied on the server pushing a
  // fresh `voice-users-update` to trigger the self-heal in that handler,
  // but if no one else mutes/joins/leaves nothing arrives and the bad
  // state sticks until the user manually leaves and rejoins.
  //
  // This watchdog runs every 10 s while we're in voice and the socket
  // is connected. It actively pulls a fresh roster from the server
  // (`request-voice-users`), which causes the server to emit a private
  // `voice-users-update` back to us. The existing self-heal in that
  // handler (file `app-socket.js`, search "Self-heal") will then detect
  // we're missing and emit `voice-rejoin` to rebind our voice slot.
  //
  // The interval is also a no-op when we're NOT in voice, so it costs
  // one tiny socket emit every 10 s in the worst case.
  if (!this._voiceRosterWatchdog) {
    this._voiceRosterWatchdog = setInterval(() => {
      try {
        if (!this.socket?.connected) return;
        if (!this.voice || !this.voice.inVoice) return;
        const code = this.voice.currentChannel;
        if (!code || !/^[a-f0-9]{8}$/i.test(code)) return;
        // Check what we last rendered. If we already know we're missing,
        // log loudly so it's easy to spot in DevTools when the glitch hits.
        const myId = this.user && this.user.id;
        const lastUsers = Array.isArray(this._lastVoiceUsers) ? this._lastVoiceUsers : [];
        const selfPresentLocally = myId && lastUsers.some(u => u && u.id === myId);
        if (myId && !selfPresentLocally) {
          console.warn('[VoiceWatchdog] Self ABSENT from local roster while inVoice, polling server', {
            channel: code,
            inVoice: this.voice.inVoice,
            socketConnected: !!this.socket?.connected,
            lastUserCount: lastUsers.length
          });
        } else {
          // Quiet trace, useful when the user grabs a console dump after a glitch.
          if (window.HAVEN_DEBUG_VOICE) {
            console.debug('[VoiceWatchdog] tick', { channel: code, lastUserCount: lastUsers.length });
          }
        }
        this.socket.emit('request-voice-users', { code, iAmInVoice: true });
      } catch (e) {
        console.warn('[VoiceWatchdog] tick failed:', e);
      }
    }, 10000);
  }
},

};
