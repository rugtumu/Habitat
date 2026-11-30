// Habitat fork: avatar decorations and profile effects, like Discord's.
//
// The drawings live in /habitat-cosmetics with a manifest each. A member picks
// one of each in Edit Profile; the server keeps the id and sends it with the
// member lists, the DM list and profiles. Here every round avatar on the page
// is found by selector and given an <img> overlay 1.2 times its size, centred
// on its circle. Lists show the still drawing; hovering or focusing the row,
// or an open profile card, plays the animated one. Haven's Reduce motion
// switch keeps every drawing still.

const ROOT = '/habitat-cosmetics';

// The element that is the avatar circle on each surface.
const ANCHORS = [
  '.user-avatar-wrapper',                                   // member list
  '.message-row > .pfp-host',                               // messages with a Haven border
  '.message-row > .message-avatar',                         // messages
  '.thread-msg-row > .pfp-host',
  '.thread-msg-row > .thread-msg-avatar',
  '#user-bar-face',                                         // account bar and the phone You tab
  '#profile-popup .profile-popup-avatar-wrapper',           // profile card
  '#profile-editor-card .profile-editor-face',              // Edit Profile preview
  '[data-habitat-face]',                                    // Habitat faces: DMs, voice rooms, menus
  '[data-habitat-call-avatar]',                             // call stage faces
  '.mention-face',                                          // mention suggestions
  '.dm-pip-avatar-wrap',                                    // DM pop-out header
  '#settings-modal .sp-account-face',                       // Settings > Profile & account card
  '.quick-switcher-item > .qs-face',                        // quick switcher DMs
  '.invite-friend > .invite-friend-face',                   // Invite people friends
].join(', ');

// Presence marks stay above the drawing.
const DOTS = ':is(.habitat-presence-dot, .user-status-dot, .profile-popup-status-dot, .led, [class*="status-dot"], [class*="presence-dot"])';

// Hovering or focusing one of these plays the decorations inside it.
// Habitat fork: an assignment row plays its decoration on hover and keyboard focus.
const ROWS = '.message, .thread-message, .user-item, .hb-role-member, .dm-item, .voice-user-item, .channel-voice-user, .mention-item, #user-bar-avatar, [data-habitat-face], .hb-cos-option, [data-habitat-call-stage] [data-habitat-portrait], .quick-switcher-item, .invite-friend';

// Places where the drawing always plays: an open profile card and Edit Profile.
const OPEN = '#profile-popup, #profile-editor-card, .profile-picker-preview';

const SAFE_ID = /^[a-z0-9-]{1,40}$/;

export default {

_setupHabitatCosmetics() {
  if (this._hbCos) return;
  const state = this._hbCos = {
    users: new Map(),          // user id -> { decoration, profileEffect }
    asked: new Map(),          // user id -> time the server was last asked
    pending: new Set(),        // ids waiting for the next batch request
    decorations: null, effects: null, themes: null, catalog: null,
    anchors: new Map(),        // anchor element -> deco <img>
    hovered: null,
    frame: 0, layoutFrame: 0, askTimer: 0,
    resize: new ResizeObserver(() => this._hbCosQueueLayout()),
  };
  this._hbCosCatalog();
  const socket = this.socket;
  const take = (u, missingIsNone) => this._hbCosNote(u, missingIsNone);
  socket.on('online-users', data => { (data?.users || []).forEach(u => take(u, true)); this._hbCosQueue(); });
  socket.on('online-users-delta', data => { (data?.upsert || []).forEach(u => take(u, true)); this._hbCosQueue(); });
  socket.on('user-profile', profile => { take(profile, true); this._hbCosQueue(); });
  socket.on('channels-list', list => {
    for (const ch of Array.isArray(list) ? list : []) if (ch?.dm_target && 'decoration' in ch.dm_target) take({ id: ch.dm_target.id, decoration: ch.dm_target.decoration }, false);
    this._hbCosQueue();
  });
  socket.on('session-info', data => {
    if (data?.id == null) return;
    take({ id: data.id, decoration: data.decoration ?? null, profileEffect: data.profileEffect ?? null }, true);
    this._hbCosQueue();
  });
  socket.on('decoration-updated', data => this._hbCosOwn({ decoration: this._hbCosClean('decorations', data?.id) }));
  socket.on('profile-effect-updated', data => this._hbCosOwn({ profileEffect: this._hbCosClean('effects', data?.id) }));
  if (this.user?.id != null) take({ id: this.user.id, decoration: this.user.decoration ?? null, profileEffect: this.user.profileEffect ?? null }, true);

  new MutationObserver(() => this._hbCosQueue()).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', () => this._hbCosQueueLayout());
  // Cards and drawers settle after their entrance; measure again when they do.
  document.addEventListener('transitionend', () => this._hbCosQueueLayout(), true);
  document.addEventListener('animationend', () => this._hbCosQueueLayout(), true);
  document.addEventListener('haven:reduce-motion-change', () => this._hbCosRefreshMotion());
  const hover = target => {
    const row = target?.closest?.(ROWS) || null;
    if (row === state.hovered) return;
    const old = state.hovered;
    state.hovered = row;
    if (old) this._hbCosMotionIn(old);
    if (row) this._hbCosMotionIn(row);
  };
  document.addEventListener('pointerover', e => hover(e.target));
  document.addEventListener('pointerleave', () => hover(null));
  document.addEventListener('focusin', e => hover(e.target));
  this._hbCosQueue();
},

// The three lists, fetched once. Only ids listed here are ever drawn.
_hbCosCatalog() {
  const state = this._hbCos;
  if (!state.catalog) {
    const read = file => fetch(`${ROOT}/${file}`).then(r => (r.ok ? r.json() : [])).catch(() => []);
    state.catalog = Promise.all([read('decorations/manifest.json'), read('effects/manifest.json'), read('themes.json')])
      .then(([decorations, effects, themes]) => {
        const ids = list => (Array.isArray(list) ? list.filter(item => SAFE_ID.test(item?.id || '')) : []);
        state.decorations = ids(decorations);
        state.effects = ids(effects);
        state.themes = ids(themes).filter(item => /^#[0-9a-f]{6}$/i.test(item.top) && /^#[0-9a-f]{6}$/i.test(item.bottom));
        this._hbCosQueue();
        return state;
      });
  }
  return state.catalog;
},

_hbCosClean(kind, id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) return null;
  const list = this._hbCos?.[kind];
  return !list || list.some(item => item.id === id) ? id : null;
},

_hbCosName(item) {
  const tr = (document.documentElement.lang || '').startsWith('tr');
  return (tr ? item.nameTr || item.name_tr : item.nameEn || item.name_en) || item.id;
},

// Remember what a payload says about someone. Member lists leave out a field
// that holds its usual value, so a missing field there means none.
_hbCosNote(u, missingIsNone) {
  const id = Number(u?.id);
  if (!Number.isSafeInteger(id)) return;
  const state = this._hbCos;
  const old = state.users.get(id) || {};
  const pick = (key) => (key in u ? u[key] ?? null : missingIsNone ? null : old[key]);
  state.users.set(id, { decoration: pick('decoration'), profileEffect: pick('profileEffect') });
},

_hbCosOwn(fields) {
  Object.assign(this.user, fields);
  try { localStorage.setItem('haven_user', JSON.stringify(this.user)); } catch { /* storage full or blocked */ }
  const own = this._hbCos.users.get(this.user.id) || {};
  this._hbCos.users.set(this.user.id, { ...own, ...fields });
  this._hbCosQueue();
},

// Ask the server about avatars drawn from lists that do not carry the ids
// (messages by people outside the member list), a batch at a time.
_hbCosAsk(id) {
  const state = this._hbCos;
  const last = state.asked.get(id);
  if (last && Date.now() - last < 300000) return;
  state.asked.set(id, Date.now());
  state.pending.add(id);
  if (state.askTimer) return;
  state.askTimer = setTimeout(() => {
    state.askTimer = 0;
    const ids = [...state.pending].slice(0, 200);
    ids.forEach(i => state.pending.delete(i));
    if (!ids.length || !this.socket?.connected) return;
    this.socket.emit('get-user-cosmetics', { ids }, res => {
      for (const u of res?.users || []) this._hbCosNote(u, true);
      this._hbCosQueue();
    });
  }, 250);
},

// Chat redraws often; scan at most every 120ms, in a frame.
_hbCosQueue() {
  const state = this._hbCos;
  if (!state || state.frame) return;
  const wait = Math.max(0, 120 - (performance.now() - (state.lastScan || 0)));
  state.frame = setTimeout(() => requestAnimationFrame(() => {
    state.frame = 0;
    state.lastScan = performance.now();
    this._hbCosScan();
  }), wait);
},

_hbCosQueueLayout() {
  const state = this._hbCos;
  if (!state || state.layoutFrame) return;
  state.layoutFrame = requestAnimationFrame(() => { state.layoutFrame = 0; this._hbCosLayout(); });
},

_hbCosUserId(anchor) {
  if (anchor.id === 'user-bar-face') return this.user?.id;
  const own = anchor.dataset.habitatAvatarId || anchor.dataset.userId;
  const near = own || anchor.closest('[data-habitat-avatar-id], [data-user-id]')?.getAttribute('data-habitat-avatar-id')
    || anchor.closest('[data-habitat-avatar-id], [data-user-id]')?.getAttribute('data-user-id')
    || anchor.querySelector('[data-habitat-avatar-id]')?.dataset.habitatAvatarId;
  const id = Number(near);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
},

// What one anchor should wear: Edit Profile shows the unsaved pick.
_hbCosWanted(anchor) {
  if (anchor.closest('#profile-editor-card')) return this._hbCosClean('decorations', this._pendingDecoration);
  if (anchor.closest('.hb-cos-option')) return null;
  const id = this._hbCosUserId(anchor);
  if (id == null) return null;
  const known = this._hbCos.users.get(id);
  if (!known) { this._hbCosAsk(id); return null; }
  return this._hbCosClean('decorations', known.decoration);
},

_hbCosVisible(el) {
  return el.isConnected && el.getClientRects().length > 0;
},

_hbCosScan() {
  const state = this._hbCos;
  if (!state.decorations) return;
  const seen = new Set();
  for (const anchor of document.querySelectorAll(ANCHORS)) {
    // A Habitat face inside another anchor is drawn by the outer one.
    if (anchor.parentElement?.closest(ANCHORS)) continue;
    // Haven keeps a hidden letter avatar beside a picture; draw on the one shown.
    if (!this._hbCosVisible(anchor)) continue;
    seen.add(anchor);
    const id = this._hbCosWanted(anchor);
    const old = state.anchors.get(anchor);
    if (!id) { if (old) this._hbCosDrop(anchor, old); continue; }
    if (old && old.isConnected && old.dataset.hbDeco === id) continue;
    if (old) this._hbCosDrop(anchor, old);
    this._hbCosDress(anchor, id);
  }
  for (const [anchor, img] of state.anchors) {
    if (!seen.has(anchor) || !img.isConnected) this._hbCosDrop(anchor, img);
  }
  this._hbCosEffects();
  this._hbCosLayout();
},

_hbCosDrop(anchor, img) {
  img.remove();
  (img._hbHost || anchor).removeAttribute('data-hb-decorated');
  this._hbCos.anchors.delete(anchor);
  this._hbCos.resize.unobserve(anchor);
},

// A container that is the circle and lets the drawing spill over its edge
// holds the drawing itself, sized by CSS. Anything else (a picture, or a
// circle that clips) gets the drawing beside it, measured to match.
_hbCosDress(anchor, id) {
  const img = document.createElement('img');
  img.className = 'hb-deco';
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  img.decoding = 'async';
  img.loading = 'lazy';
  img.draggable = false;
  img.dataset.hbDeco = id;
  const style = getComputedStyle(anchor);
  const holds = anchor.tagName !== 'IMG' && style.position !== 'static'
    && style.overflowX === 'visible' && style.overflowY === 'visible';
  // Inline, so a surface's own rule for pictures in it cannot resize the drawing.
  img.style.position = 'absolute';
  if (holds) {
    img.classList.add('hb-deco--fill');
    img.style.left = img.style.top = '-10%';
    img.style.width = img.style.height = '120%';
    anchor.insertBefore(img, anchor.querySelector(`:scope > ${DOTS}`));
    img._hbHost = anchor;
  } else {
    img.classList.add('hb-deco--beside');
    anchor.after(img);
    img._hbHost = anchor.parentElement;
  }
  img._hbAnchor = anchor;
  img._hbHost.setAttribute('data-hb-decorated', '');
  this._hbCos.anchors.set(anchor, img);
  this._hbCos.resize.observe(anchor);
  this._hbCosMotion(img);
},

// Beside an anchor: the same box as the circle, grown by a tenth on each side.
// Measured in the offset parent's own pixels, so a card scaling in does not
// skew it.
_hbCosLayout() {
  const reads = [];
  for (const [anchor, img] of this._hbCos.anchors) {
    if (!img.classList.contains('hb-deco--beside')) continue;
    const parent = anchor.offsetParent;
    if (!parent) continue;
    const a = anchor.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    // The anchor's own layout width (fractional, unlike offsetWidth) against
    // its drawn width gives any scale an ancestor applies.
    const style = getComputedStyle(anchor);
    let layoutWidth = parseFloat(style.width);
    if (style.boxSizing !== 'border-box') {
      layoutWidth += ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + (parseFloat(style[k]) || 0), 0);
    }
    const scale = layoutWidth > 0 && a.width > 0 ? a.width / layoutWidth : 1;
    const w = a.width / scale, h = a.height / scale;
    reads.push([img, parent,
      (a.left - p.left) / scale - parent.clientLeft + parent.scrollLeft - w * 0.1,
      (a.top - p.top) / scale - parent.clientTop + parent.scrollTop - h * 0.1, w * 1.2, h * 1.2]);
  }
  for (const [img, parent, left, top, width, height] of reads) {
    if (img._hbParent !== parent) { img._hbParent = parent; this._hbCos.resize.observe(parent); }
    img.style.left = left + 'px';
    img.style.top = top + 'px';
    img.style.width = width + 'px';
    img.style.height = height + 'px';
  }
},

_hbCosPlays(el) {
  if (document.documentElement.classList.contains('reduce-motion')) return false;
  const state = this._hbCos;
  if (el.closest(OPEN)) return true;
  const row = state.hovered;
  return !!row && (row.contains(el) || (el._hbAnchor && row.contains(el._hbAnchor)));
},

_hbCosSrc(kind, id, animated) {
  return `${ROOT}/${kind}/${id}${animated ? '' : '.static'}.svg`;
},

// Still in lists; the animated file once it has loaded, so the swap never blinks.
_hbCosMotion(img) {
  const kind = img.classList.contains('hb-effect-img') ? 'effects' : 'decorations';
  const id = img.dataset.hbDeco;
  const play = this._hbCosPlays(img);
  const src = this._hbCosSrc(kind, id, play);
  if (img.getAttribute('src') === src || img._hbWant === src) return;
  img._hbWant = src;
  if (!play || !img.getAttribute('src')) { img.src = src; return; }
  const next = new Image();
  next.onload = () => { if (img._hbWant === src) img.src = src; };
  next.src = src;
},

_hbCosMotionIn(root) {
  const imgs = new Set(root.querySelectorAll('.hb-deco, .hb-effect-img'));
  for (const [anchor, img] of this._hbCos.anchors) if (root.contains(anchor)) imgs.add(img);
  imgs.forEach(img => this._hbCosMotion(img));
},

_hbCosRefreshMotion() {
  document.querySelectorAll('.hb-deco, .hb-effect-img').forEach(img => this._hbCosMotion(img));
},

// The profile effect over a profile card and the Edit Profile preview.
_hbCosEffects() {
  for (const card of document.querySelectorAll('#profile-popup, #profile-editor-card')) {
    let id;
    if (card.id === 'profile-editor-card') id = this._hbCosClean('effects', this._pendingProfileEffect);
    else {
      const user = this._hbCos.users.get(Number(card.dataset.habitatAvatarId));
      id = this._hbCosClean('effects', user?.profileEffect);
    }
    let layer = card.querySelector(':scope > .hb-effect');
    if (!id) { layer?.remove(); card.removeAttribute('data-hb-effect'); continue; }
    card.setAttribute('data-hb-effect', '');
    if (!layer) {
      layer = document.createElement('span');
      layer.className = 'hb-effect';
      layer.setAttribute('aria-hidden', 'true');
      const img = document.createElement('img');
      img.className = 'hb-effect-img';
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      layer.appendChild(img);
      card.prepend(layer);
    }
    const img = layer.firstChild;
    if (img.dataset.hbDeco !== id) {
      img.dataset.hbDeco = id;
      img._hbWant = null;
      img.removeAttribute('src');
    }
    this._hbCosMotion(img);
  }
},

// ── Edit Profile ────────────────────────────────────────────────────────
// Habitat fork: opening a picker starts a separate draft. Only Apply updates Edit Profile.
async _hbCosOpenEditor() {
  await this._hbCosCatalog();
  const presets = document.getElementById('hb-theme-presets');
  presets.replaceChildren(...this._hbCos.themes.map(item => {
    const swatch = document.createElement('span');
    swatch.className = 'hb-preset-swatch';
    swatch.style.setProperty('--hb-preset-top', item.top);
    swatch.style.setProperty('--hb-preset-bottom', item.bottom);
    return this._hbCosOption('hb-theme-preset', item.id, this._hbCosName(item), swatch);
  }));
  presets.onchange = e => {
    const item = this._hbCos.themes.find(x => x.id === e.target.value);
    if (!item) return;
    this._pendingProfileTheme = { top: item.top.toLowerCase(), bottom: item.bottom.toLowerCase() };
    this._refreshProfileThemePreview();
    this._syncProfileSaveBar();
  };
  for (const [kind, button] of [['decorations', 'hb-decoration-picker'], ['effects', 'hb-effect-picker']]) {
    const opener = document.getElementById(button);
    opener.onclick = () => this._hbCosPick(kind, opener);
  }
  this._hbCosSyncPickers();
  this._hbCosQueue();
},

_hbCosOption(group, value, name, preview) {
  const tile = document.createElement('label');
  tile.className = 'hb-cos-option';
  tile.title = name;
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.className = 'hb-cos-radio';
  radio.name = group;
  radio.value = value;
  radio.setAttribute('aria-label', name);
  tile.append(radio, preview);
  return tile;
},

_hbCosPick(kind, opener) {
  const dialog = document.getElementById('profile-cosmetic-dialog');
  const effects = kind === 'effects';
  const field = effects ? '_pendingProfileEffect' : '_pendingDecoration';
  const items = this._hbCos[kind];
  let choice = this._hbCosClean(kind, this[field]) || '';
  const none = t('habitat.cosmeticNone');
  const title = document.getElementById('profile-cosmetic-title');
  title.textContent = t(effects ? 'habitat.profileEffect' : 'habitat.avatarDecoration');
  const grid = dialog.querySelector('.hb-cos-grid');
  grid.classList.toggle('hb-cos-grid--effects', effects);
  const tabs = dialog.querySelector('[role="tablist"]');
  const preview = dialog.querySelector('figure');
  const name = document.getElementById('rename-input').value.trim() || this.user.username;
  const banner = document.getElementById('banner-color-preview');
  const makePreview = id => {
    const face = document.createElement('span');
    face.className = 'hb-cos-face';
    face.dataset.habitatAvatarId = this.user.id;
    face.innerHTML = this._hbCosFaceHtml();
    let box = face;
    if (effects) {
      box = document.createElement('span');
      box.className = 'hb-cos-card';
      const top = banner.cloneNode(true);
      top.removeAttribute('id');
      top.classList.add('hb-cos-banner');
      const identity = document.createElement('strong');
      identity.textContent = name;
      box.append(top, face, identity);
      if (this._pendingProfileTheme) {
        const { top, bottom } = this._pendingProfileTheme;
        box.style.background = 'linear-gradient(' + top + ', ' + bottom + ')';
      }
    }
    if (id) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.className = effects ? 'hb-effect-img' : 'hb-deco hb-deco--fill';
      img.dataset.hbDeco = id;
      box.append(img);
    }
    return box;
  };
  const updatePreview = () => {
    preview.querySelector('div').replaceChildren(makePreview(choice));
    preview.querySelector('figcaption').textContent = choice ? this._hbCosName(items.find(item => item.id === choice)) : none;
    this._hbCosMotionIn(preview);
  };
  const categories = ['', ...new Set(items.map(item => item.category))];
  const selectCategory = index => {
    Array.from(tabs.children).forEach((tab, i) => {
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute('aria-selected', String(i === index));
    });
    dialog.querySelector('[role="tabpanel"]').setAttribute('aria-labelledby', tabs.children[index].id);
    const filtered = items.filter(item => !index || item.category === categories[index]);
    grid.replaceChildren(...[null, ...filtered].map(item => {
      const value = item?.id || '';
      const tile = this._hbCosOption('profile-cosmetic', value, item ? this._hbCosName(item) : none, makePreview(value));
      tile.firstChild.checked = choice === value;
      if (!item) {
        const label = document.createElement('span');
        label.className = 'hb-cos-none';
        label.textContent = none;
        tile.append(label);
      }
      return tile;
    }));
    this._hbCosMotionIn(grid);
  };
  tabs.replaceChildren(...categories.map((category, i) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = 'profile-category-' + i;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'profile-category-panel');
    const key = category.replace(/(^|[^a-zA-Z]+)([a-zA-Z])/g, (_, space, c) => c.toUpperCase());
    tab.textContent = t(`habitat.category${key || 'All'}`);
    tab.onclick = () => selectCategory(i);
    tab.onkeydown = e => {
      const last = categories.length - 1;
      const next = { ArrowLeft: (i + last) % categories.length, ArrowRight: (i + 1) % categories.length, Home: 0, End: last }[e.key];
      if (next == null) return;
      e.preventDefault();
      selectCategory(next);
      tabs.children[next].focus();
    };
    return tab;
  }));
  grid.onchange = e => { choice = e.target.value; updatePreview(); };
  const close = () => this._closeSurfaceDialog(dialog);
  document.getElementById('profile-picker-apply').onclick = () => {
    this[field] = choice || null;
    this._hbCosQueue();
    this._syncProfileSaveBar();
    close();
  };
  document.getElementById('profile-picker-cancel').onclick = close;
  dialog.onclick = e => { if (e.target === dialog) close(); };
  this._openSurfaceDialog(dialog, opener);
  selectCategory(0);
  updatePreview();
  tabs.children[0].focus();
},

// The member's own face for the decoration previews: their picture, or the
// face Grafit draws for their account.
_hbCosFaceHtml() {
  const name = document.getElementById('rename-input').value.trim() || this.user.username || '?';
  const initial = this._escapeHtml(Array.from(name)[0].toLocaleUpperCase());
  const color = this._getUserColor(this.user.username || name);
  const url = this._pendingAvatarRemoved ? null : this._pendingAvatarPreviewUrl || this.user.avatar;
  const picture = url ? `<img src="${this._escapeHtml(url)}" alt="" draggable="false">` : initial;
  return `<span class="hb-cos-avatar avatar-circle" data-habitat-face-art style="background-color:${color}">${picture}</span>`;
},

_hbCosSyncPickers() {
  const check = (name, value) => {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === value;
  };
  const theme = this._pendingProfileTheme;
  const preset = theme && this._hbCos?.themes?.find(x => x.top.toLowerCase() === theme.top?.toLowerCase()
    && x.bottom.toLowerCase() === theme.bottom?.toLowerCase());
  check('hb-theme-preset', preset?.id ?? null);

},

};
