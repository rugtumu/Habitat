// GIFs and stickers in the message box: the GIF picker with trending, search
// and favorites, /gif results, and sending a GIF or sticker.

// GIF favorites live entirely client-side: starring a GIF just keeps its
// GIPHY URLs in localStorage, so the Favorites tab keeps working even when
// the server has no GIPHY key configured.
const GIF_FAVORITES_KEY = 'haven_gif_favorites';
const GIF_FAVORITES_MAX = 200;

export default {

// ═══════════════════════════════════════════════════════
// GIF PICKER (GIPHY)
// ═══════════════════════════════════════════════════════

// Who can give the server a GIF key: whoever may change server settings.
_canSetUpGifs() {
  return !!(this.user?.isAdmin || this._hasPerm?.('manage_server'));
},

// No GIF provider on this server: the button would only open an empty
// picker, so members don't get it (#5654). Whoever can add a key still does,
// since the picker is where it is set up, and Settings > GIF Search says
// whether one is in place.
_syncGifButton() {
  const none = this.serverSettings?.gif_search_available === 'false';
  document.documentElement.toggleAttribute('data-no-gif', none && !this._canSetUpGifs());
  const status = document.getElementById('admin-gif-status');
  if (status) status.textContent = t(none ? 'settings.admin.gif_status_off' : 'settings.admin.gif_status_on');
},

_saveGiphyKey(key) {
  if (key && (key.length < 10 || key.length > 100)) {
    this._showToast(t('settings.admin.gif_key_invalid'), 'error');
    return false;
  }
  this.socket.emit('update-server-setting', { key: 'giphy_api_key', value: key });
  return true;
},

_setupGifPicker() {
  // Settings > GIF Search
  const keyInput = document.getElementById('admin-giphy-key-input');
  document.getElementById('admin-giphy-key-save')?.addEventListener('click', () => {
    const key = keyInput?.value.trim() || '';
    if (!key || !this._saveGiphyKey(key)) return;
    keyInput.value = '';
    this._showToast(t('settings.admin.gif_key_saved'), 'success');
  });
  keyInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('admin-giphy-key-save')?.click();
  });
  document.getElementById('admin-giphy-key-remove')?.addEventListener('click', () => {
    this._saveGiphyKey('');
    this._showToast(t('settings.admin.gif_key_removed'), 'success');
  });

  const btn = document.getElementById('gif-btn');
  const picker = document.getElementById('gif-picker');
  const searchInput = document.getElementById('gif-search-input');
  const grid = document.getElementById('gif-grid');
  if (!btn || !picker) return;

  this._gifDebounce = null;
  this._gifTab = 'search';

  btn.addEventListener('click', () => this._toggleGifPicker('main', btn));
  // The DM pop-out window has its own GIF button; the same picker opens
  // above it and the GIF goes out from that window.
  const pipBtn = document.getElementById('dm-pip-gif-btn');
  if (pipBtn) {
    pipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleGifPicker('dmpip', pipBtn);
    });
  }
  // The thread panel's reply box has one too.
  const threadBtn = document.getElementById('thread-gif-btn');
  if (threadBtn) {
    threadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleGifPicker('thread', threadBtn);
    });
  }

  picker.querySelectorAll('.gif-tab').forEach(tab => {
    tab.addEventListener('click', () => this._switchGifTab(tab.dataset.gifTab));
  });

  // Close when clicking outside
  document.addEventListener('click', (e) => {
    if (picker.style.display !== 'none' &&
        !picker.contains(e.target) && !e.target.closest('#gif-btn, #dm-pip-gif-btn, #thread-gif-btn')) {
      this._closeGifPicker();
    }
  });

  // Search on typing with debounce; on the Favorites tab the same box
  // filters the saved list locally instead of hitting GIPHY.
  searchInput.addEventListener('input', () => {
    clearTimeout(this._gifDebounce);
    const q = searchInput.value.trim();
    if (this._gifTab === 'favorites') {
      this._renderGifFavorites(q);
      return;
    }
    if (!q) {
      this._loadTrendingGifs();
      return;
    }
    this._gifDebounce = setTimeout(() => this._searchGifs(q), 350);
  });

  // Star toggles favorite; clicking the GIF itself sends it
  grid.addEventListener('click', (e) => {
    const star = e.target.closest('.gif-fav-btn');
    if (star) {
      const favorited = this._toggleGifFavorite({
        full: star.dataset.full,
        tiny: star.dataset.tiny,
        title: star.dataset.title,
      });
      // On the Favorites tab an un-starred GIF should leave the grid
      if (this._gifTab === 'favorites') this._renderGifFavorites(searchInput.value.trim());
      else this._paintGifStar(star, favorited);
      return;
    }
    const img = e.target.closest('.gif-pick')?.querySelector('img');
    if (!img || !img.dataset.full) return;
    const target = this._gifTarget;
    this._closeGifPicker();
    if (target === 'dmpip') this._sendGifToDMPiP(img.dataset.full);
    else if (target === 'thread') this._sendGifToThread(img.dataset.full);
    else this._sendGifMessage(img.dataset.full);
  });
},

// Opens the picker for the main message box ('main') or the DM pop-out
// ('dmpip'), or closes it when it is already open for that one. The pop-out
// floats above the message box, so for it the picker moves to the page
// itself while open and goes back afterwards.
_toggleGifPicker(target, anchor) {
  const picker = document.getElementById('gif-picker');
  const searchInput = document.getElementById('gif-search-input');
  if (!picker || !searchInput) return;
  const wasOpen = picker.style.display === 'flex' && this._gifTarget === target;
  this._closeGifPicker();
  if (wasOpen) return;
  // Habitat fork: return a floating emoji picker to its composer before switching to GIFs.
  if (document.getElementById('emoji-picker')?.style.display === 'flex') this._toggleEmojiPicker();
  // Habitat fork: Escape returns to the composer that opened this picker.
  picker._opener = anchor || document.getElementById('gif-btn');
  this._gifTarget = target;
  if (target === 'dmpip' || target === 'thread') {
    this._gifPickerHome = { parent: picker.parentNode, next: picker.nextSibling };
    document.body.appendChild(picker);
    picker.classList.add('gif-picker-floating');
  }
  // Habitat fork: switching sections keeps the originating thread, DM or main draft and Escape target.
  picker.querySelector('.emoji-section-row')?.remove();
  const tabs = this._expressionTabs('gif', section => {
    this._closeGifPicker();
    this._emojiPickerSection = section;
    this._emojiPickerContext = target;
    if (target === 'main') this._aimEmojiAtComposer();
    else this._activeEditTextarea = document.getElementById(target === 'thread' ? 'thread-input' : 'dm-pip-input');
    this._toggleEmojiPicker(target === 'main' ? null : anchor, picker._opener);
  });
  picker.insertBefore(tabs, picker.firstChild);
  picker.style.display = 'flex';
  // Habitat fork: the floating picker can flip below a thread or DM composer.
  picker.dataset.side = 'above';
  if ((target === 'dmpip' || target === 'thread') && anchor) {
    const r = anchor.getBoundingClientRect();
    const w = picker.offsetWidth;
    const h = picker.offsetHeight;
    let top = r.top - h - 8;
    if (top < 8) top = Math.max(8, Math.min(r.bottom + 8, window.innerHeight - h - 8));
    picker.dataset.side = top < r.top ? 'above' : 'below';
    picker.style.top = top + 'px';
    picker.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  }
  searchInput.value = '';
  // Habitat fork: GIF search uses the same keyboard behavior as the phone emoji sheet.
  this._focusForPicker(picker, searchInput);
  // Re-open on whichever tab was last used this session
  this._switchGifTab(this._gifTab);
},

_closeGifPicker() {
  const picker = document.getElementById('gif-picker');
  if (!picker) return;
  picker.style.display = 'none';
  if (!picker.classList.contains('gif-picker-floating')) return;
  picker.classList.remove('gif-picker-floating');
  picker.style.top = '';
  picker.style.left = '';
  const home = this._gifPickerHome;
  if (home && home.parent) home.parent.insertBefore(picker, home.next && home.next.parentNode === home.parent ? home.next : null);
  this._gifPickerHome = null;
},

// A GIF in a thread goes straight out as a reply (threads are never
// encrypted), keeping what was typed and any attachments waiting to send.
// A reply being answered, or a blog picture being commented on, still is.
_sendGifToThread(url) {
  const parentId = this._activeThreadParent;
  if (!url || !parentId || !this.socket) return;
  const replyTo = this._threadReplyingTo ? this._threadReplyingTo.id : null;
  this.socket.emit('send-thread-message', { parentId, content: url, replyTo, ...this._forumBlogSendExtras?.(parentId, replyTo) }, (resp) => {
    if (resp && resp.error) { this._showToast?.(resp.error, 'error'); return; }
    this._clearThreadReply?.();
  });
},

// A GIF from the pop-out goes through the pop-out's own send, so it is
// encrypted like anything else typed there. Whatever was typed in that box
// is put back afterwards.
_sendGifToDMPiP(url) {
  const input = document.getElementById('dm-pip-input');
  if (!input || !url || !this._activeDMPip || typeof this._sendDMPiPMessage !== 'function') return;
  const draft = input.value;
  // The pop-out's send also takes the pictures waiting in its queue; those
  // wait for the person's own send.
  const queued = this._pipImageQueue;
  this._pipImageQueue = [];
  input.value = url;
  this._sendDMPiPMessage();
  this._pipImageQueue = queued;
  input.value = draft;
  if (draft) input.dispatchEvent(new Event('input', { bubbles: true }));
},

_switchGifTab(tab) {
  const picker = document.getElementById('gif-picker');
  const searchInput = document.getElementById('gif-search-input');
  if (!picker || !searchInput) return;

  this._gifTab = tab === 'favorites' ? 'favorites' : 'search';
  picker.querySelectorAll('.gif-tab').forEach(el => {
    el.classList.toggle('active', el.dataset.gifTab === this._gifTab);
    // Habitat fork: the collection rail exposes its icon labels and selected state.
    el.title = t(el.dataset.gifTab === 'favorites' ? 'emoji.categories.favorites' : 'gifs.tab_search');
    el.setAttribute('aria-label', el.title);
    el.setAttribute('aria-pressed', String(el.dataset.gifTab === this._gifTab));
  });
  clearTimeout(this._gifDebounce);

  const q = searchInput.value.trim();
  if (this._gifTab === 'favorites') {
    searchInput.placeholder = t('gifs.search_favorites');
    this._renderGifFavorites(q);
  } else {
    searchInput.placeholder = t('header.gif_search_placeholder');
    if (q) this._searchGifs(q);
    else this._loadTrendingGifs();
  }
},

// The proxy reports which provider served the batch, so keep the picker
// footer honest ("Powered by Tenor" / "KLIPY" / "GIPHY").
_setGifFooter(provider) {
  if (!provider) return;
  const label = provider === 'tenor' ? 'Tenor' : provider === 'klipy' ? 'KLIPY' : 'GIPHY';
  const footer = document.querySelector('.gif-picker-footer');
  if (footer) footer.textContent = t('gifs.powered_by', { provider: label });
},

// Habitat fork: trending and searched GIFs share one deadline and only the latest result paints.
_loadTrendingGifs() { return this._searchGifs(''); },

async _searchGifs(query) {
  const grid = document.getElementById('gif-grid');
  const pending = HabitatSurface.line(query ? 'gifs.searching' : 'thread_list.loading');
  grid.replaceChildren(pending);
  const url = query ? '/api/gif/search?q=' + encodeURIComponent(query) + '&limit=20' : '/api/gif/trending?limit=20';
  try {
    const data = await this._gifResults(url);
    if (pending.parentElement !== grid) return;
    if (data.error === 'gif_not_configured') return this._showGifSetupGuide(grid);
    this._setGifFooter(data.provider);
    if (data.results.length) this._renderGifGrid(data.results);
    else {
      // Habitat fork: only completed empty results get the picker's decorative mark.
      const empty = HabitatSurface.line('gifs.no_results');
      empty.classList.add('gif-results-empty');
      grid.replaceChildren(empty);
    }
  } catch {
    if (pending.parentElement === grid) grid.replaceChildren(HabitatSurface.line(
      query ? 'gifs.search_failed' : 'gifs.load_failed', () => this._searchGifs(query)));
  }
},

async _gifResults(url) {
  // Habitat fork: release the timer after the GIF response has been read.
  const deadline = HabitatSurface.deadline(10000);
  try {
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + this.token }, signal: deadline.signal,
    });
    const data = await response.json();
    if (data.error !== 'gif_not_configured' && (!response.ok || data.error || !Array.isArray(data.results))) throw new Error('GIF lookup failed');
    return data;
  } finally { deadline.clear(); }
},

_showGifSetupGuide(grid) {
  if (this._canSetUpGifs()) {
    // GIPHY is the supported provider. Tenor is no longer offered here;
    // an existing tenor_api_key still works on the server if no GIPHY key is set.
    grid.innerHTML = `
      <div class="gif-setup-guide">
        <h3>${t('gifs.setup.title')}</h3>
        <p>${t('gifs.setup.powered_by')}</p>
        <ol>
          <li>${t('gifs.setup.step_1')}</li>
          <li>${t('gifs.setup.step_2')}</li>
          <li>${t('gifs.setup.step_3')}</li>
          <li>${t('gifs.setup.step_4')}</li>
          <li>${t('gifs.setup.step_5')}</li>
        </ol>
        <div class="gif-setup-input-row">
          <input type="text" id="gif-provider-key-input" placeholder="${t('gifs.setup.key_placeholder')}" spellcheck="false" autocomplete="off" />
          <button id="gif-provider-key-save">${t('gifs.setup.save_btn')}</button>
        </div>
        <p class="gif-setup-note">${t('gifs.setup.note')}</p>
      </div>`;
    const saveBtn = document.getElementById('gif-provider-key-save');
    const input = document.getElementById('gif-provider-key-input');
    saveBtn.addEventListener('click', () => {
      const key = input.value.trim();
      if (!key || !this._saveGiphyKey(key)) return;
      grid.innerHTML = `<div class="surface-state gif-picker-empty" role="status">${t('gifs.setup.saved')}</div>`;
      setTimeout(() => this._loadTrendingGifs(), 500);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveBtn.click();
    });
  } else {
    grid.innerHTML = `
      <div class="gif-setup-guide">
        <h3>${t('gifs.setup.unavailable_title')}</h3>
        <p>${t('gifs.setup.unavailable_desc')}</p>
      </div>`;
  }
},

_renderGifGrid(results) {
  const grid = document.getElementById('gif-grid');
  grid.innerHTML = '';
  results.forEach(gif => {
    if (!gif.tiny) return;
    const full = gif.full || gif.tiny;
    const item = document.createElement('div');
    item.className = 'gif-item';

    const img = document.createElement('img');
    img.src = gif.tiny;
    img.alt = gif.title || 'GIF';
    img.loading = 'lazy';
    img.dataset.full = full;

    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'gif-fav-btn';
    star.dataset.full = full;
    star.dataset.tiny = gif.tiny;
    star.dataset.title = gif.title || '';
    this._paintGifStar(star, this._isGifFavorited(full));

    // Habitat fork: the picture and favorite star are independent keyboard targets.
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'gif-pick';
    pick.appendChild(img);
    item.append(pick, star);
    grid.appendChild(item);
  });
},

/** Sync a star button's glyph, state class and tooltip to `favorited`. */
_paintGifStar(star, favorited) {
  star.classList.toggle('favorited', favorited);
  star.textContent = favorited ? '★' : '☆';
  star.title = favorited ? t('gifs.unfavorite') : t('gifs.favorite');
  star.setAttribute('aria-label', star.title);
  star.setAttribute('aria-pressed', String(favorited));
},

_renderGifFavorites(query = '') {
  const grid = document.getElementById('gif-grid');
  const q = query.trim().toLowerCase();
  let favs = this._getGifFavorites();
  if (q) favs = favs.filter(g => (g.title || '').toLowerCase().includes(q));
  if (!favs.length) {
    // Habitat fork: favorites use the same empty mark as a completed GIF search.
    grid.innerHTML = `<div class="surface-state gif-picker-empty gif-results-empty" role="status">${q ? t('gifs.no_favorite_matches') : t('gifs.no_favorites')}</div>`;
    return;
  }
  this._renderGifGrid(favs);
},

_getGifFavorites() {
  if (this._gifFavorites) return this._gifFavorites;
  try {
    const raw = JSON.parse(localStorage.getItem(GIF_FAVORITES_KEY) || '[]');
    this._gifFavorites = Array.isArray(raw)
      ? raw.filter(g => g && typeof g.full === 'string' && typeof g.tiny === 'string')
      : [];
  } catch {
    this._gifFavorites = [];
  }
  return this._gifFavorites;
},

_isGifFavorited(full) {
  return this._getGifFavorites().some(g => g.full === full);
},

/** Toggle a GIF in the favorites list. Returns its new favorited state. */
_toggleGifFavorite(gif) {
  if (!gif || !gif.full || !gif.tiny) return false;
  const favs = this._getGifFavorites();
  const idx = favs.findIndex(g => g.full === gif.full);
  if (idx !== -1) {
    favs.splice(idx, 1);
    this._saveGifFavorites();
    return false;
  }
  // Newest first, oldest trimmed once the cap is hit
  favs.unshift({ full: gif.full, tiny: gif.tiny, title: gif.title || '' });
  if (favs.length > GIF_FAVORITES_MAX) favs.length = GIF_FAVORITES_MAX;
  this._saveGifFavorites();
  return true;
},

_saveGifFavorites() {
  try {
    localStorage.setItem(GIF_FAVORITES_KEY, JSON.stringify(this._gifFavorites || []));
  } catch { /* quota exceeded; favorites are best-effort */ }
},

_sendGifMessage(url) {
  if (!this.currentChannel || !url) return;
  // In a DM the GIF goes out through the composer's own send, the way a
  // sticker does, so it is encrypted like any other DM message; sent
  // straight to the server it stayed plain text. With self-destruct on it
  // goes the same way, so it asks how long first. Whatever was typed in the
  // box is put back afterwards.
  const dmCh = this.channels && this.channels.find(c => c.code === this.currentChannel);
  const input = document.getElementById('message-input');
  if (((dmCh && dmCh.is_dm) || this._selfDestructArmed) && input && typeof this._sendMessage === 'function') {
    const draft = input.value;
    input.value = url;
    Promise.resolve(this._sendMessage()).catch((err) => { console.warn('[GIF] send failed', err); }).then((sent) => {
      // Backing out of an unencrypted send leaves the GIF's link in the box,
      // and the draft is what belongs there.
      if (sent === false || (draft && !input.value)) {
        input.value = draft;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    return;
  }
  const payload = {
    code: this.currentChannel,
    content: url,
  };
  if (this.replyingTo) {
    payload.replyTo = this.replyingTo.id;
    this._clearReply();
  }
  this.socket.emit('send-message', payload);
  this.notifications.play('sent');
},

// Send a sticker URL as a message. Routes to the active picker context
// (main composer, thread composer, or DM PiP) so stickers respect the
// surrounding scope, replies, and E2E encryption that each composer applies.
_sendStickerMessage(url) {
  if (!url) return;
  const ctx = this._emojiPickerContext || 'main';
  if (ctx === 'thread') {
    if (!this._activeThreadParent) return;
    const input = document.getElementById('thread-input');
    if (!input) return;
    input.value = url;
    this._sendThreadMessage();
    return;
  }
  if (ctx === 'dmpip') {
    if (!this._activeDMPip) return;
    const input = document.getElementById('dm-pip-input');
    if (!input) return;
    input.value = url;
    this._sendDMPiPMessage();
    return;
  }
  // Main composer: go through _sendMessage so E2E DMs and slash-command
  // pre-processing apply uniformly.
  const input = document.getElementById('message-input');
  if (!input || !this.currentChannel) return;
  const draft = input.value;
  input.value = url;
  if (typeof this._sendMessage === 'function') {
    // Backing out of an unencrypted send brings back the draft, not the link.
    Promise.resolve(this._sendMessage()).then((sent) => {
      if (sent !== false) return;
      input.value = draft;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }).catch((err) => { console.warn('[GIF] send failed', err); });
  } else this.socket.emit('send-message', { code: this.currentChannel, content: url });
},

// /gif slash command: inline GIF search results above the input
_showGifSlashResults(query) {
  // Remove any existing picker
  document.getElementById('gif-slash-picker')?.dispatchEvent(new Event('close'));

  const picker = document.createElement('div');
  picker.id = 'gif-slash-picker';
  picker.className = 'gif-slash-picker';
  picker.innerHTML = `<div class="surface-state gif-slash-loading" role="status">${t('gifs.searching')}</div>`;

  // Position above the message input
  const inputArea = document.querySelector('.message-input-area');
  inputArea.parentElement.insertBefore(picker, inputArea);

  // Habitat fork: Escape, selection and outside clicks share the picker's cleanup.
  const close = () => { picker.remove(); document.removeEventListener('click', closeOnClick); };
  const closeOnClick = e => { if (!picker.contains(e.target)) close(); };
  picker.addEventListener('close', close);
  setTimeout(() => { if (picker.isConnected) document.addEventListener('click', closeOnClick); }, 100);

  this._gifResults(`/api/gif/search?q=${encodeURIComponent(query)}&limit=12`)
    .then(data => {
      if (data.error === 'gif_not_configured') {
        picker.innerHTML = `<div class="surface-state gif-slash-loading" role="status">${t('gifs.setup.unavailable_desc')}</div>`;
        return;
      }
      const results = data.results || [];
      // Habitat fork: the inline picker distinguishes empty results from its provider notices.
      if (results.length === 0) { picker.innerHTML = `<div class="surface-state gif-slash-loading gif-results-empty" role="status">${t('gifs.no_results')}</div>`; return; }

      picker.innerHTML = `<div class="gif-slash-header"><span>/gif ${this._escapeHtml(query)}</span><button class="icon-btn small gif-slash-close">&times;</button></div><div class="gif-slash-grid"></div>`;
      const grid = picker.querySelector('.gif-slash-grid');
      picker.querySelector('.gif-slash-close').addEventListener('click', close);

      results.forEach(gif => {
        if (!gif.tiny) return;
        const img = document.createElement('img');
        img.src = gif.tiny;
        img.alt = gif.title || 'GIF';
        img.loading = 'lazy';
        img.dataset.full = gif.full || gif.tiny;
        img.addEventListener('click', () => {
          this._sendGifMessage(img.dataset.full);
          close();
        });
        grid.appendChild(img);
      });
    })
    .catch(() => {
      picker.replaceChildren(HabitatSurface.line('gifs.search_failed', () => this._showGifSlashResults(query)));
    });
},

};
