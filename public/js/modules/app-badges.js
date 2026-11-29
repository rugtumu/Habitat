// ═══════════════════════════════════════════════════════════
// Profile badges (#5632)
//
// Small icons on the profile card that show real history on the server:
// earned (time as a member, messages posted, forum likes received), coming
// with a role, or given by hand. Nothing is ever bought.
//   - The card shows a row of badges; hovering or focusing one tells what it
//     is and how it was earned.
//   - Settings > Profile & account lets a member hide or show each of theirs.
//   - Settings > Admin > Badges shows them as cards: make, edit, delete,
//     switch earned ones on or off, and give or take back hand-given ones.
// Server side: src/badges.js, src/socketHandlers/badges.js, src/routes/badges.js.
// ═══════════════════════════════════════════════════════════

const KINDS = ['account_age', 'messages', 'forum_likes', 'role', 'manual'];
const EARNED = ['account_age', 'messages', 'forum_likes'];
const ICON_PX = 64;

// Habitat fork: the badges Haven seeds are stored in English. Until an admin
// renames one, its name and description are shown in the member's language.
// Keys match DEFAULT_BADGES in src/badges.js.
const SEEDED = [
  { key: 'one_month', name: 'One month', description: 'Has been a member for a month', kind: 'account_age' },
  { key: 'six_months', name: 'Six months', description: 'Has been a member for six months', kind: 'account_age' },
  { key: 'one_year', name: 'One year', description: 'Has been a member for a year', kind: 'account_age' },
  { key: 'chatty', name: 'Chatty', description: 'Posted 100 messages', kind: 'messages' },
  { key: 'regular', name: 'Regular', description: 'Posted 1,000 messages', kind: 'messages' },
];

// Days to the largest whole unit: 365 is a year, 90 is three months.
function splitDays(days) {
  if (days >= 365 && days % 365 === 0) return { n: days / 365, unit: 'years' };
  if (days >= 30 && days % 30 === 0) return { n: days / 30, unit: 'months' };
  return { n: days, unit: 'days' };
}
const UNIT_DAYS = { days: 1, months: 30, years: 365 };

export default {

_setupBadges() {
  const section = document.getElementById('section-badges');
  if (section) {
    document.getElementById('badge-new-btn')?.addEventListener('click', () => this._openBadgeEditor(null));
    document.getElementById('badge-admin-list')?.addEventListener('click', (e) => this._onBadgeAdminClick(e));
    document.getElementById('badge-admin-list')?.addEventListener('change', (e) => {
      const box = e.target.closest('.badge-admin-enabled');
      if (box) this._saveBadgeChange({ badgeId: Number(box.dataset.badgeId), enabled: box.checked });
    });
  }
  // Habitat fork: a member's own badges, each with a show switch, in Profile & account.
  const mine = document.getElementById('section-my-badges');
  mine?.addEventListener('change', (e) => this._onMyBadgeToggle(e));
  // Load whenever a section comes into view: from the nav, from search, or
  // when it is the first section its page opens on.
  if (typeof IntersectionObserver === 'function') {
    if (section) new IntersectionObserver((entries) => {
      if (entries.some(en => en.isIntersecting)) this._loadBadgeAdmin();
    }).observe(section);
    if (mine) new IntersectionObserver((entries) => {
      if (entries.some(en => en.isIntersecting)) this._loadMyBadges();
    }).observe(mine);
  }
},

_canManageBadges() {
  return !!(this.user?.isAdmin || this._hasPerm?.('manage_badges'));
},

// ── Shared bits ─────────────────────────────────────────

_badgeIconHtml(b, cls = 'badge-icon') {
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  let src = null;
  if (b.iconType === 'builtin' && /^[a-z]+$/.test(b.icon || '')) src = `/img/badges/${b.icon}.svg`;
  else if (b.iconType === 'image' && /^\/uploads\/badges\/[\w.-]+$/.test(b.icon || '')) src = b.icon;
  if (src) return `<img class="${cls}" src="${esc(src)}" alt="" draggable="false">`;
  return `<span class="${cls} badge-icon-emoji" aria-hidden="true">${esc(b.icon)}</span>`;
},

// Habitat fork: the seeded badge this one still is, untouched, or null.
_badgeSeed(b, field) {
  return SEEDED.find(s => s.kind === b?.kind && s[field] === b?.[field]) || null;
},

// The name to show. A seeded badge reads in the member's language; a name an
// admin typed is shown as typed.
_badgeName(b) {
  const seed = this._badgeSeed(b, 'name');
  return seed ? t(`habitat.badges.seeded.${seed.key}.name`) : String(b?.name ?? '');
},

_badgeDescription(b) {
  const seed = this._badgeSeed(b, 'description');
  return seed ? t(`habitat.badges.seeded.${seed.key}.description`) : String(b?.description ?? '');
},

_badgeSpanText(days) {
  const { n, unit } = splitDays(days);
  return t(n === 1 ? `badges.span.${unit}_one` : `badges.span.${unit}`, { n: n.toLocaleString() });
},

// How a badge is had, in a short sentence.
_badgeHowText(b) {
  const n = Number(b.threshold) || 0;
  switch (b.kind) {
    case 'account_age': return t('badges.how.account_age', { span: this._badgeSpanText(n) });
    case 'messages': return t('badges.how.messages', { count: n.toLocaleString() });
    case 'forum_likes': return t('badges.how.forum_likes', { count: n.toLocaleString() });
    case 'role': return b.roleName ? t('badges.how.role', { role: b.roleName }) : t('badges.how.role_missing');
    default: return t('badges.how.manual');
  }
},

// Habitat fork: the one line under a badge's name: what it means for a
// hand-given badge, how it is earned for the rest.
_badgeLine(b) {
  return (b.kind === 'manual' && this._badgeDescription(b)) || this._badgeHowText(b);
},

// ── Profile card ────────────────────────────────────────

// Habitat fork: as on Discord, a compact row of small icons with no label.
// Hover or keyboard focus shows the name and how the badge was earned in
// Haven's tooltip; on touch a tap shows the same lines under the row. A
// badge the member hid stays off their own card too; they show it again
// from Settings > Profile & account.
_badgeRowHtml(profile) {
  const list = (Array.isArray(profile?.badges) ? profile.badges : []).filter(b => !b.hidden);
  if (!list.length) return '';
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const items = list.map(b => {
    const name = this._badgeName(b);
    const tip = `${name}\n${this._badgeDescription(b) || this._badgeHowText(b)}`;
    return `<span class="profile-badge" role="img" tabindex="0" data-badge-id="${Number(b.id)}" title="${esc(tip)}" aria-label="${esc(name)}">${this._badgeIconHtml(b)}</span>`;
  }).join('');
  return `<div class="profile-badges" role="group" aria-label="${esc(t('badges.profile_label'))}">${items}</div>
    <div class="profile-badge-detail" hidden></div>`;
},

_bindBadgeRow(popup, profile) {
  const row = popup.querySelector('.profile-badges');
  const detail = popup.querySelector('.profile-badge-detail');
  if (!row || !detail) return;
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  let openId = null;
  row.addEventListener('click', (e) => {
    const el = e.target.closest('.profile-badge');
    // A pointer that can hover already has the tooltip.
    if (!el || !window.matchMedia?.('(hover: none)')?.matches) return;
    e.stopPropagation();
    const b = profile.badges.find(x => x.id === Number(el.dataset.badgeId));
    if (!b) return;
    row.querySelectorAll('.profile-badge.is-open').forEach(x => x.classList.remove('is-open'));
    if (openId === b.id) { openId = null; detail.hidden = true; return; }
    openId = b.id;
    el.classList.add('is-open');
    detail.innerHTML = `<strong>${esc(this._badgeName(b))}</strong>
      <div class="profile-badge-detail-how">${esc(this._badgeDescription(b) || this._badgeHowText(b))}</div>`;
    detail.hidden = false;
  });
},

// ── Settings > Profile & account: your badges ───────────

// Habitat fork: the member's own card lists every badge they have, hidden
// ones included and marked; the switches here change that mark.
_loadMyBadges(force = false) {
  const list = document.getElementById('my-badges-list');
  if (!list || !this.socket || this.user?.id == null) return;
  if (!force && this._myBadgesAt && Date.now() - this._myBadgesAt < 3000) return;
  this._myBadgesAt = Date.now();
  const me = this.user.id;
  if (!this._myBadgesListening) {
    this._myBadgesListening = true;
    this.socket.on('user-profile', (profile) => {
      if (!this._myBadgesWaiting || profile?.id !== this.user?.id) return;
      this._myBadgesWaiting = false;
      clearTimeout(this._myBadgesTimer);
      this._myBadges = Array.isArray(profile.badges) ? profile.badges : [];
      this._renderMyBadges();
    });
  }
  this._myBadgesWaiting = true;
  clearTimeout(this._myBadgesTimer);
  this._myBadgesTimer = setTimeout(() => {
    if (!this._myBadgesWaiting) return;
    this._myBadgesWaiting = false;
    this._myBadgesAt = 0;
    list.innerHTML = `<p class="muted-text">${this._escapeHtml(t('badges.admin.load_failed'))}</p>`;
  }, 10000);
  // habitatDock marks a read that must not open the profile card.
  this.socket.emit('get-user-profile', { userId: me, habitatDock: true });
},

_renderMyBadges() {
  const list = document.getElementById('my-badges-list');
  if (!list) return;
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const badges = this._myBadges || [];
  if (!badges.length) {
    list.innerHTML = `<p class="muted-text">${esc(t('habitat.badges.mine_none'))}</p>`;
    return;
  }
  list.innerHTML = badges.map(b => {
    const name = this._badgeName(b);
    return `<label class="toggle-row my-badge${b.hidden ? ' is-hidden' : ''}">
      ${this._badgeIconHtml(b, 'badge-icon badge-icon-lg')}
      <span class="my-badge-text"><span class="my-badge-name">${esc(name)}</span>
        <span class="my-badge-how">${esc(this._badgeDescription(b) || this._badgeHowText(b))}</span></span>
      <input type="checkbox" class="my-badge-shown" data-badge-id="${Number(b.id)}" aria-label="${esc(t('habitat.badges.mine_show', { name }))}"${b.hidden ? '' : ' checked'}>
    </label>`;
  }).join('');
},

_onMyBadgeToggle(e) {
  const box = e.target.closest('.my-badge-shown');
  if (!box) return;
  const id = Number(box.dataset.badgeId);
  const hidden = !box.checked;
  box.disabled = true;
  this.socket.emit('set-badge-hidden', { badgeId: id, hidden }, (res) => {
    box.disabled = false;
    if (!res || !res.ok) {
      box.checked = hidden;
      this._showToast(res?.error || t('badges.save_failed'), 'error');
      return;
    }
    const b = (this._myBadges || []).find(x => x.id === id);
    if (b) b.hidden = hidden;
    box.closest('.my-badge')?.classList.toggle('is-hidden', hidden);
  });
},

// ── Admin: Settings > Badges ────────────────────────────

_loadBadgeAdmin(force = false) {
  if (!this._canManageBadges()) return;
  // One request at a time; a fresh list at most every few seconds.
  if (this._badgeAdminLoading || (!force && this._badgeAdminLoadedAt && Date.now() - this._badgeAdminLoadedAt < 5000)) return;
  this._badgeAdminLoading = true;
  this.socket.emit('get-badges', {}, (res) => {
    this._badgeAdminLoading = false;
    const list = document.getElementById('badge-admin-list');
    if (!res || !res.ok) {
      if (list) list.innerHTML = `<p class="muted-text">${this._escapeHtml(res?.error || t('badges.admin.load_failed'))}</p>`;
      return;
    }
    this._badgeAdminLoadedAt = Date.now();
    this._badgeAdmin = res;
    this._renderBadgeAdmin();
  });
},

// May the caller change this badge? Role badges only for roles below them.
_badgeEditable(b) {
  const data = this._badgeAdmin;
  if (!data || data.canEditAll || b.kind !== 'role' || b.roleId == null) return true;
  const role = (data.roles || []).find(r => r.id === b.roleId);
  return !role || role.level < data.myLevel;
},

// Habitat fork: a grid of cards in place of the long list. The card opens
// its holders; ⋯ holds Edit and Delete; earned and role badges keep an
// On/Off switch on the card.
_renderBadgeAdmin() {
  const list = document.getElementById('badge-admin-list');
  const data = this._badgeAdmin;
  if (!list || !data) return;
  this._closeBadgeCardMenu?.();
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  if (!data.badges.length) {
    list.innerHTML = `<p class="muted-text">${esc(t('badges.admin.none'))}</p>`;
    return;
  }
  const groups = [
    { key: 'earned', kinds: EARNED },
    { key: 'role', kinds: ['role'] },
    { key: 'manual', kinds: ['manual'] },
  ];
  list.innerHTML = groups.map(g => {
    const items = data.badges.filter(b => g.kinds.includes(b.kind));
    if (!items.length) return '';
    const labelId = `badge-group-${g.key}`;
    return `<section class="badge-admin-group" aria-labelledby="${labelId}">
      <h6 class="badge-admin-group-label" id="${labelId}">${esc(t(`badges.admin.group_${g.key}`))}</h6>
      <div class="badge-grid" role="list">${items.map(b => {
        const editable = this._badgeEditable(b);
        const name = this._badgeName(b);
        const line = this._badgeLine(b);
        const count = b.kind === 'manual' ? t('habitat.badges.holders', { n: (Number(b.holders) || 0).toLocaleString() }) : t('habitat.badges.automatic');
        const auto = b.kind !== 'manual';
        return `<div class="badge-card${b.enabled ? '' : ' is-off'}" role="listitem" data-badge-id="${b.id}">
          <button type="button" class="badge-card-open" aria-haspopup="dialog" aria-label="${esc(`${name}. ${count}`)}">${this._badgeIconHtml(b, 'badge-icon badge-card-icon')}</button>
          <div class="badge-card-text">
            <div class="badge-card-name">${esc(name)}</div>
            <div class="badge-card-how" title="${esc(line)}">${esc(line)}</div>
          </div>
          <div class="badge-card-foot">
            <span class="badge-card-count">${esc(count)}</span>
            ${auto ? `<label class="toggle-row badge-card-switch">
              <span>${esc(t(b.enabled ? 'badges.admin.on' : 'badges.admin.off'))}</span>
              <input type="checkbox" class="badge-admin-enabled" data-badge-id="${b.id}" aria-label="${esc(`${t('badges.admin.enabled')}: ${name}`)}"${b.enabled ? ' checked' : ''}${editable ? '' : ' disabled'}>
            </label>` : (b.enabled ? '' : `<span class="badge-card-state">${esc(t('badges.admin.off'))}</span>`)}
          </div>
          <button type="button" class="badge-card-more" aria-haspopup="menu" aria-expanded="false" title="${esc(t('habitat.badges.more', { name }))}" aria-label="${esc(t('habitat.badges.more', { name }))}"><span aria-hidden="true">⋯</span></button>
        </div>`;
      }).join('')}</div>
    </section>`;
  }).join('');
},

_onBadgeAdminClick(e) {
  const card = e.target.closest('.badge-card');
  if (!card) return;
  const id = Number(card.dataset.badgeId);
  const b = this._badgeAdmin?.badges.find(x => x.id === id);
  if (!b) return;
  const more = e.target.closest('.badge-card-more');
  if (more) { this._openBadgeCardMenu(b, more); return; }
  if (e.target.closest('.badge-card-switch, input, label')) return;
  this._openBadgeHolders(b, card.querySelector('.badge-card-open'));
},

// Habitat fork: ⋯ on a card. Haven's shared menu keys move through it;
// Escape, Tab, a click elsewhere or a scroll put it away.
_openBadgeCardMenu(b, btn) {
  const reopen = this._badgeCardMenu?.btn === btn;
  this._closeBadgeCardMenu();
  if (reopen) return;
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const editable = this._badgeEditable(b);
  const lock = editable ? '' : ` aria-disabled="true" title="${esc(t('badges.admin.role_above_you'))}"`;
  const menu = document.createElement('div');
  menu.className = 'badge-card-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', this._badgeName(b));
  menu.innerHTML = `<button type="button" data-act="edit"${lock}>${esc(t('badges.admin.edit'))}</button>
    <button type="button" class="badge-card-menu-danger" data-act="delete"${lock}>${esc(t('badges.admin.delete'))}</button>`;
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  const below = r.bottom + 4 + h <= window.innerHeight;
  menu.dataset.side = below ? 'below' : 'above';
  menu.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - h)}px`;
  btn.setAttribute('aria-expanded', 'true');

  const outside = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(); };
  // On window, in capture: the conversation's own Escape shortcut listens
  // during document capture and would close Settings behind the menu.
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); btn.focus(); }
    else if (e.key === 'Tab') close();
  };
  const onScroll = (e) => { if (!menu.contains(e.target)) close(); };
  const close = () => {
    menu.remove();
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', close);
    if (this._badgeCardMenu?.menu === menu) this._badgeCardMenu = null;
  };
  this._badgeCardMenu = { btn, menu, close };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-act]');
    if (!item || item.getAttribute('aria-disabled') === 'true') return;
    close();
    if (item.dataset.act === 'edit') this._openBadgeEditor(b, btn);
    else this._deleteBadge(b, btn);
  });
  if (typeof this._focusContextMenu === 'function') this._focusContextMenu(menu, btn);
  else menu.querySelector('button')?.focus();
},

_closeBadgeCardMenu() {
  this._badgeCardMenu?.close();
},

// Habitat fork: who has a badge. Hand-given ones list their holders, with a
// member search to give it and Take back on each row; the server checks
// rank on every change. Earned and role badges say who gets them instead.
_openBadgeHolders(b, opener) {
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const name = this._badgeName(b);
  const manual = b.kind === 'manual';
  const { overlay, close } = this._badgeOverlay(`
    <div class="badge-holders-head">${this._badgeIconHtml(b, 'badge-icon badge-card-icon')}
      <div><h3 class="badge-holders-title">${esc(name)}</h3>
      <p class="muted-text badge-holders-how">${esc(this._badgeLine(b))}</p></div></div>
    ${manual ? `<label class="badge-editor-field">${esc(t('habitat.badges.give_to'))}
        <input type="search" class="settings-text-input badge-holder-search" autocomplete="off" spellcheck="false" placeholder="${esc(t('habitat.badges.search'))}">
      </label>
      <div class="badge-holder-results" role="list" hidden></div>
      <div class="badge-editor-field">${esc(t('habitat.badges.holders_heading'))}
        <div class="badge-holder-list" role="list"><p class="muted-text">${esc(t('badges.admin.loading'))}</p></div></div>`
      : `<p class="badge-holders-auto">${esc(t(b.kind === 'role' ? 'habitat.badges.role_holders' : 'habitat.badges.auto_holders'))}</p>`}
    <div class="modal-actions">
      <button type="button" class="btn-sm" data-act="close">${esc(t('modals.common.close'))}</button>
    </div>`, opener);
  overlay.querySelector('[data-act="close"]').addEventListener('click', close);
  if (!manual) { setTimeout(() => overlay.querySelector('[data-act="close"]')?.focus(), 0); return; }

  const listEl = overlay.querySelector('.badge-holder-list');
  const results = overlay.querySelector('.badge-holder-results');
  const search = overlay.querySelector('.badge-holder-search');
  let holders = [];
  let members = null;

  const setCount = (n) => {
    b.holders = n;
    const card = document.querySelector(`#badge-admin-list .badge-card[data-badge-id="${b.id}"]`);
    const count = t('habitat.badges.holders', { n: n.toLocaleString() });
    card?.querySelector('.badge-card-count')?.replaceChildren(count);
    card?.querySelector('.badge-card-open')?.setAttribute('aria-label', `${name}. ${count}`);
  };
  const renderHolders = () => {
    if (!holders.length) { listEl.innerHTML = `<p class="muted-text">${esc(t('badges.admin.no_holders'))}</p>`; return; }
    listEl.innerHTML = holders.map(h => `<div class="badge-holder" role="listitem">
        <span class="badge-holder-name">${esc(h.name)}</span>
        <span class="muted-text">${esc(h.grantedBy ? t('badges.admin.given_by', { name: h.grantedBy }) : '')}</span>
        ${h.canRevoke ? `<button type="button" class="btn-sm badge-holder-revoke" data-user-id="${Number(h.userId)}">${esc(t('badges.take_back'))}</button>` : ''}
      </div>`).join('');
  };
  const loadHolders = () => {
    this.socket.emit('get-badge-holders', { badgeId: b.id }, (res) => {
      if (!overlay.isConnected) return;
      if (!res || !res.ok) { listEl.innerHTML = `<p class="muted-text">${esc(res?.error || t('badges.admin.load_failed'))}</p>`; return; }
      holders = res.holders;
      setCount(holders.length);
      renderHolders();
      renderResults();
    });
  };
  // Everyone for those allowed to list members; else the people online now.
  const loadMembers = () => {
    if (members) return;
    members = [];
    const fallback = () => (this._lastOnlineUsers || []).map(u => ({ id: u.id, username: u.username, displayName: u.displayName || u.username }));
    this.socket.emit('get-all-members', {}, (res) => {
      members = (res && !res.error && Array.isArray(res.members)) ? res.members.filter(m => !m.banned) : fallback();
      renderResults();
    });
  };
  const renderResults = () => {
    const q = search.value.trim().toLocaleLowerCase();
    if (!q) { results.hidden = true; results.innerHTML = ''; return; }
    const held = new Set(holders.map(h => h.userId));
    const found = (members || []).filter(m => !held.has(m.id) && !m.isBot
      && [m.username, m.displayName].some(v => String(v || '').toLocaleLowerCase().includes(q))).slice(0, 8);
    results.hidden = false;
    results.innerHTML = found.length ? found.map(m => `<div class="badge-holder" role="listitem">
        <span class="badge-holder-name">${esc(m.displayName || m.username)}</span>
        <span class="muted-text">@${esc(m.username)}</span>
        <button type="button" class="btn-sm btn-accent badge-holder-give" data-user-id="${Number(m.id)}">${esc(t('habitat.badges.give'))}</button>
      </div>`).join('') : `<p class="muted-text">${esc(t(members ? 'habitat.badges.no_match' : 'badges.admin.loading'))}</p>`;
  };
  search.addEventListener('focus', loadMembers);
  search.addEventListener('input', () => { loadMembers(); renderResults(); });
  const change = (event, userId, button) => {
    button.disabled = true;
    this.socket.emit(event, { userId, badgeId: b.id }, (res) => {
      if (!overlay.isConnected) return;
      button.disabled = false;
      if (!res || !res.ok) { this._showToast(res?.error || t('badges.save_failed'), 'error'); return; }
      this._showToast(t(event === 'grant-badge' ? 'badges.given' : 'badges.taken_back'), 'success');
      if (event === 'grant-badge') { search.value = ''; renderResults(); search.focus(); }
      else search.focus();
      loadHolders();
    });
  };
  overlay.addEventListener('click', (e) => {
    const give = e.target.closest('.badge-holder-give');
    const revoke = e.target.closest('.badge-holder-revoke');
    if (give) change('grant-badge', Number(give.dataset.userId), give);
    else if (revoke) change('revoke-badge', Number(revoke.dataset.userId), revoke);
  });
  loadHolders();
  setTimeout(() => search.focus(), 0);
},

// update-badge with only some fields; the rest stay as they are.
_saveBadgeChange(payload, onDone) {
  this.socket.emit('update-badge', payload, (res) => {
    if (!res || !res.ok) {
      this._showToast(res?.error || t('badges.save_failed'), 'error');
      this._renderBadgeAdmin();
      return;
    }
    this._badgeAdmin = res;
    this._badgeAdminLoadedAt = Date.now();
    // Habitat fork: keep focus on the switch that was just used.
    const focused = document.activeElement?.closest?.('.badge-admin-enabled')?.dataset.badgeId;
    this._renderBadgeAdmin();
    if (focused) document.querySelector(`#badge-admin-list .badge-admin-enabled[data-badge-id="${focused}"]`)?.focus();
    onDone?.();
  });
},

async _deleteBadge(b, opener) {
  // Destructive, so Haven's confirmation starts on Cancel.
  const ok = await this._showConfirmModal(
    t('badges.admin.delete_title', { name: this._badgeName(b) }),
    t('badges.admin.delete_body'),
    { danger: true, confirmLabel: t('badges.admin.delete') }
  );
  if (!ok) { if (opener?.isConnected) opener.focus(); return; }
  this.socket.emit('delete-badge', { badgeId: b.id }, (res) => {
    if (!res || !res.ok) { this._showToast(res?.error || t('badges.save_failed'), 'error'); return; }
    this._badgeAdmin = res;
    this._renderBadgeAdmin();
    this._showToast(t('badges.admin.deleted'), 'success');
    document.getElementById('badge-new-btn')?.focus();
  });
},

// Habitat fork: a dialog that keeps Tab inside and gives focus back to the
// control that opened it.
_badgeOverlay(html, opener = document.activeElement) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.display = 'flex';
  overlay.style.zIndex = '100002';
  overlay.innerHTML = `<div class="modal badge-modal" role="dialog" aria-modal="true">${html}</div>`;
  const dialog = overlay.firstElementChild;
  const title = dialog.querySelector('h3');
  if (title) {
    title.id = title.id || `badge-dialog-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', title.id);
  }
  document.body.appendChild(overlay);
  const close = () => {
    if (!overlay.isConnected) return;
    overlay.remove();
    if (opener?.isConnected) opener.focus();
  };
  // Habitat fork: close this dialog only when its overlay is dismissed.
  overlay.addEventListener('modal-dismiss', close);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(el => !el.disabled && !el.hidden && el.getClientRects().length && !el.closest('[hidden]'));
    if (!items.length) return;
    const first = items[0], last = items.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  return { overlay, close };
},

// Habitat fork: Create badge is a small dialog: name, icon (Grafit's set, or
// an upload), description, and whether it comes with a role. Editing an
// earned badge also shows what earns it. The seeded badges show their
// translated text; left as shown, the stored English stays, so every
// language keeps its own.
_openBadgeEditor(badge, opener = document.activeElement) {
  const data = this._badgeAdmin;
  if (!data) { this._loadBadgeAdmin(true); return; }
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  // No two badges share an icon (the server refuses it), so the icons other
  // badges show are marked here: dimmed built-ins, and a note for an emoji
  // or picture that is taken. Keys match iconKey in src/badges.js.
  const usedBy = new Map(data.badges.filter(x => x.iconKey && (!badge || x.id !== badge.id)).map(x => [x.iconKey, this._badgeName(x)]));
  const firstFree = () => (data.builtinIcons || []).find(k => !usedBy.has(`builtin:${k}`)) || null;
  const b = badge || { name: '', description: '', iconType: 'builtin', icon: firstFree(), kind: 'manual', threshold: null, roleId: null, enabled: true };
  const shownName = badge ? this._badgeName(b) : '';
  const shownDescription = badge ? this._badgeDescription(b) : '';
  const state = {
    iconType: b.iconType, icon: b.icon,
    image: b.iconType === 'image' ? b.icon : null, imageKey: b.iconType === 'image' ? b.iconKey : null,
    emoji: b.iconType === 'emoji' ? b.icon : '',
  };
  const keyOf = () => {
    if (!state.icon) return null;
    if (state.iconType === 'builtin') return `builtin:${state.icon}`;
    if (state.iconType === 'emoji') return `emoji:${state.icon.replace(/[︎️]/g, '')}`;
    return state.imageKey;
  };
  const earned = EARNED.includes(b.kind);
  const span = b.kind === 'account_age' && b.threshold ? splitDays(b.threshold) : { n: 1, unit: 'years' };
  const count = (b.kind === 'messages' || b.kind === 'forum_likes') && b.threshold ? b.threshold : 100;
  const roles = (data.roles || []).filter(r => data.canEditAll || r.level < data.myLevel);
  // An emoji badge keeps its tab; new badges pick from the set or upload.
  const tabs = ['builtin', ...(b.iconType === 'emoji' ? ['emoji'] : []), 'image'];
  const tabLabel = { builtin: t('habitat.badges.icon_set'), emoji: t('badges.editor.icon_emoji'), image: t('badges.editor.icon_image') };

  const { overlay, close } = this._badgeOverlay(`
    <h3 class="badge-editor-title">${esc(badge ? t('badges.editor.edit_title') : t('habitat.badges.create'))}</h3>
    <div class="badge-editor">
      <div class="badge-editor-preview" aria-hidden="true"><span class="badge-editor-preview-icon"></span><span class="badge-editor-preview-name"></span></div>
      <label class="badge-editor-field">${esc(t('badges.editor.name'))}
        <input type="text" class="settings-text-input" data-f="name" maxlength="32" value="${esc(shownName)}" required></label>

      <div class="badge-editor-field" role="group" aria-label="${esc(t('badges.editor.icon'))}">${esc(t('badges.editor.icon'))}
        <div class="badge-editor-tabs">
          ${tabs.map(k => `<button type="button" class="btn-sm badge-editor-tab" data-tab="${k}" aria-pressed="false">${esc(tabLabel[k])}</button>`).join('')}
        </div>
        <div class="badge-editor-pane" data-pane="builtin">
          <div class="badge-editor-builtins">${(data.builtinIcons || []).map(k => {
            const owner = usedBy.get(`builtin:${k}`);
            const tip = owner ? t('badges.editor.icon_used', { name: owner }) : k;
            return `<button type="button" class="badge-editor-builtin${owner ? ' is-used' : ''}" data-icon="${esc(k)}" title="${esc(tip)}" aria-label="${esc(tip)}" aria-pressed="false"${owner ? ' aria-disabled="true"' : ''}>${this._badgeIconHtml({ iconType: 'builtin', icon: k }, 'badge-icon badge-icon-lg')}</button>`;
          }).join('')}</div>
        </div>
        ${tabs.includes('emoji') ? `<div class="badge-editor-pane" data-pane="emoji">
          <input type="text" class="settings-text-input badge-editor-emoji" data-f="emoji" maxlength="16" value="${esc(state.emoji)}" aria-label="${esc(t('badges.editor.icon_emoji'))}">
          <small class="settings-hint">${esc(t('badges.editor.emoji_hint'))}</small>
        </div>` : ''}
        <div class="badge-editor-pane" data-pane="image">
          <button type="button" class="btn-sm" data-act="upload">${esc(t('badges.editor.upload'))}</button>
          <input type="file" accept="image/png,image/gif,image/webp,image/jpeg" hidden data-f="file">
          <small class="settings-hint">${esc(t('badges.editor.upload_hint'))}</small>
        </div>
        <small class="badge-editor-icon-used" role="alert" hidden></small>
      </div>

      <label class="badge-editor-field">${esc(t('badges.editor.description'))}
        <input type="text" class="settings-text-input" data-f="description" maxlength="120" value="${esc(shownDescription)}" placeholder="${esc(t('badges.editor.description_placeholder'))}"></label>

      ${earned ? `<div class="badge-editor-field">${esc(t(`badges.kind.${b.kind}`))}
        ${b.kind === 'account_age' ? `<div class="badge-editor-inline">
          <input type="number" class="settings-text-input" data-f="span" min="1" max="36500" value="${span.n}" aria-label="${esc(t('badges.editor.after'))}">
          <select class="settings-select" data-f="unit" aria-label="${esc(t('badges.editor.after'))}">
            ${['days', 'months', 'years'].map(u => `<option value="${u}"${u === span.unit ? ' selected' : ''}>${esc(t(`badges.editor.unit_${u}`))}</option>`).join('')}
          </select>
        </div>` : `<input type="number" class="settings-text-input" data-f="count" min="1" value="${count}" aria-label="${esc(t('badges.editor.count'))}">`}
        <small class="settings-hint">${esc(t(`badges.kind_hint.${b.kind}`))}</small>
      </div>` : `<label class="toggle-row badge-editor-role-toggle"><span>${esc(t('habitat.badges.with_role'))}</span>
          <input type="checkbox" data-f="withRole"${b.kind === 'role' ? ' checked' : ''}${roles.length ? '' : ' disabled'}></label>
        <label class="badge-editor-field" data-show="role">${esc(t('badges.editor.role'))}
          <select class="settings-select" data-f="role">
            ${roles.length ? roles.map(r => `<option value="${r.id}"${r.id === b.roleId ? ' selected' : ''}>${esc(r.name)}</option>`).join('') : `<option value="">${esc(t('badges.editor.no_roles'))}</option>`}
          </select></label>
        <small class="settings-hint badge-editor-kind-hint"></small>
        ${badge && b.kind === 'manual' ? `<label class="toggle-row"><span>${esc(t('badges.editor.enabled'))}</span><input type="checkbox" data-f="enabled"${b.enabled ? ' checked' : ''}></label>` : ''}`}
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-sm" data-act="cancel">${esc(t('modals.common.cancel'))}</button>
      <button type="button" class="btn-sm btn-accent" data-act="save">${esc(badge ? t('badges.editor.save') : t('habitat.badges.create'))}</button>
    </div>`, opener);

  const f = (name) => overlay.querySelector(`[data-f="${name}"]`);
  const kindNow = () => earned ? b.kind : (f('withRole')?.checked ? 'role' : 'manual');
  const preview = () => {
    overlay.querySelector('.badge-editor-preview-icon').innerHTML = state.icon ? this._badgeIconHtml(state, 'badge-icon badge-icon-lg') : '';
    overlay.querySelector('.badge-editor-preview-name').textContent = f('name').value.trim() || t('badges.editor.name');
    overlay.querySelectorAll('.badge-editor-builtin').forEach(el => {
      const on = state.iconType === 'builtin' && el.dataset.icon === state.icon;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-pressed', String(on));
    });
    const owner = usedBy.get(keyOf());
    const note = overlay.querySelector('.badge-editor-icon-used');
    note.hidden = !owner;
    note.textContent = owner ? t('badges.editor.icon_in_use', { name: owner }) : '';
    overlay.querySelector('[data-act="save"]').disabled = !!owner || !f('name').value.trim() || !state.icon;
  };
  const setTab = (tab) => {
    overlay.querySelectorAll('.badge-editor-tab').forEach(el => {
      el.classList.toggle('btn-accent', el.dataset.tab === tab);
      el.setAttribute('aria-pressed', String(el.dataset.tab === tab));
    });
    overlay.querySelectorAll('.badge-editor-pane').forEach(el => { el.hidden = el.dataset.pane !== tab; });
    if (tab === 'emoji') { state.iconType = 'emoji'; state.icon = f('emoji').value.trim(); }
    if (tab === 'image') { state.iconType = 'image'; state.icon = state.image; }
    if (tab === 'builtin' && state.iconType !== 'builtin') {
      state.iconType = 'builtin';
      state.icon = firstFree();
    }
    preview();
  };
  const syncKind = () => {
    if (earned) return;
    const kind = kindNow();
    overlay.querySelectorAll('[data-show]').forEach(el => { el.hidden = el.dataset.show !== kind; });
    overlay.querySelector('.badge-editor-kind-hint').textContent = roles.length ? t(`badges.kind_hint.${kind}`) : t('badges.editor.no_roles');
  };

  overlay.querySelectorAll('.badge-editor-tab').forEach(el => el.addEventListener('click', () => setTab(el.dataset.tab)));
  overlay.querySelector('.badge-editor-builtins').addEventListener('click', (e) => {
    const btn = e.target.closest('.badge-editor-builtin');
    if (!btn || btn.classList.contains('is-used')) return;
    state.iconType = 'builtin';
    state.icon = btn.dataset.icon;
    preview();
  });
  f('emoji')?.addEventListener('input', () => { state.iconType = 'emoji'; state.icon = f('emoji').value.trim(); preview(); });
  f('name').addEventListener('input', preview);
  f('withRole')?.addEventListener('change', syncKind);
  overlay.querySelector('[data-act="upload"]').addEventListener('click', () => f('file').click());
  f('file').addEventListener('change', async () => {
    const file = f('file').files[0];
    f('file').value = '';
    if (!file) return;
    const up = await this._uploadBadgeIcon(file);
    if (!up || !overlay.isConnected) return;
    state.image = up.path;
    state.imageKey = up.iconKey || null;
    state.iconType = 'image';
    state.icon = up.path;
    preview();
  });
  overlay.querySelector('[data-act="cancel"]').addEventListener('click', close);
  overlay.querySelector('[data-act="save"]').addEventListener('click', () => {
    const kind = kindNow();
    const typedName = f('name').value.trim();
    const typedDescription = f('description').value.trim();
    const payload = {
      // Unchanged seeded text keeps its stored English, so it stays translated.
      name: badge && typedName === shownName ? b.name : typedName,
      description: badge && typedDescription === shownDescription ? b.description : typedDescription,
      iconType: state.iconType,
      icon: state.icon || '',
      kind,
      enabled: f('enabled') ? f('enabled').checked : (badge ? b.enabled : true),
    };
    if (kind === 'account_age') payload.threshold = (parseInt(f('span').value, 10) || 0) * UNIT_DAYS[f('unit').value];
    if (kind === 'messages' || kind === 'forum_likes') payload.threshold = parseInt(f('count').value, 10) || 0;
    if (kind === 'role') payload.roleId = parseInt(f('role').value, 10) || null;
    const done = (res) => {
      if (!res || !res.ok) { this._showToast(res?.error || t('badges.save_failed'), 'error'); return; }
      this._badgeAdmin = res;
      this._badgeAdminLoadedAt = Date.now();
      this._renderBadgeAdmin();
      close();
      // The redraw replaced the card's ⋯; focus the same card's control.
      const id = badge ? badge.id : res.badgeId;
      document.querySelector(`#badge-admin-list .badge-card[data-badge-id="${Number(id)}"] ${badge ? '.badge-card-more' : '.badge-card-open'}`)?.focus();
      this._showToast(t('badges.admin.saved'), 'success');
    };
    if (badge) this.socket.emit('update-badge', { ...payload, badgeId: badge.id }, done);
    else this.socket.emit('create-badge', payload, done);
  });

  setTab(state.iconType === 'emoji' && !tabs.includes('emoji') ? 'builtin' : state.iconType);
  syncKind();
  setTimeout(() => f('name').focus(), 0);
},

// Shrinks the picture to 64x64 (kept whole, centred) and uploads it.
// Returns { path, iconKey }, or null after telling the user why not.
async _uploadBadgeIcon(file) {
  if (!/^image\/(png|gif|webp|jpeg)$/.test(file.type)) { this._showToast(t('badges.editor.bad_type'), 'error'); return null; }
  let blob = file;
  try {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = ICON_PX; canvas.height = ICON_PX;
    const scale = Math.min(ICON_PX / bmp.width, ICON_PX / bmp.height);
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, (ICON_PX - w) / 2, (ICON_PX - h) / 2, w, h);
    bmp.close();
    blob = await new Promise(r => canvas.toBlob(r, 'image/png')) || file;
  } catch (err) {
    // The server checks size and type either way; send the original.
    console.warn('[badges] could not shrink the icon, sending it as is:', err?.message || err);
  }
  if (blob.size > 256 * 1024) { this._showToast(t('badges.editor.too_large'), 'error'); return null; }
  const fd = new FormData();
  fd.append('icon', blob, blob === file ? file.name : 'badge.png');
  try {
    const res = await fetch('/api/upload-badge-icon', { method: 'POST', headers: { Authorization: 'Bearer ' + this.token }, body: fd });
    const out = await res.json();
    if (!res.ok || !out.path) { this._showToast(out.error || t('badges.editor.upload_failed'), 'error'); return null; }
    return { path: out.path, iconKey: out.iconKey };
  } catch (err) {
    console.warn('[badges] icon upload failed:', err?.message || err);
    this._showToast(t('badges.editor.upload_failed'), 'error');
    return null;
  }
},

// ── Giving badges by hand (member menu) ─────────────────

_openMemberBadges(userId, name) {
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const { overlay, close } = this._badgeOverlay(`
    <h3 style="margin-top:0">🏅 ${esc(t('badges.member.title', { name }))}</h3>
    <p class="muted-text" style="margin:0 0 8px">${esc(t('badges.member.intro'))}</p>
    <div class="badge-member-list"><p class="muted-text">${esc(t('badges.admin.loading'))}</p></div>
    <div class="modal-actions" style="margin-top:12px">
      <button class="btn-sm" data-act="close">${esc(t('modals.common.close'))}</button>
    </div>`);
  overlay.querySelector('[data-act="close"]').addEventListener('click', close);
  const listEl = overlay.querySelector('.badge-member-list');
  this.socket.emit('get-member-badges', { userId }, (res) => {
    if (!overlay.isConnected) return;
    if (!res || !res.ok) { listEl.innerHTML = `<p class="muted-text">${esc(res?.error || t('badges.admin.load_failed'))}</p>`; return; }
    if (!res.badges.length) { listEl.innerHTML = `<p class="muted-text">${esc(t('badges.member.none'))}</p>`; return; }
    listEl.innerHTML = res.badges.map(b => `<label class="badge-member-row${b.enabled ? '' : ' is-off'}">
        <input type="checkbox" data-badge-id="${Number(b.id)}"${b.held ? ' checked' : ''}>
        ${this._badgeIconHtml(b, 'badge-icon badge-icon-lg')}
        <span class="badge-member-text"><span class="badge-admin-name">${esc(this._badgeName(b))}</span>
          ${b.enabled ? '' : `<span class="muted-text">${esc(t('badges.member.switched_off'))}</span>`}</span>
      </label>`).join('');
  });
  listEl.addEventListener('change', (e) => {
    const box = e.target.closest('input[data-badge-id]');
    if (!box) return;
    const want = box.checked;
    box.disabled = true;
    this.socket.emit(want ? 'grant-badge' : 'revoke-badge', { userId, badgeId: Number(box.dataset.badgeId) }, (res) => {
      box.disabled = false;
      if (!res || !res.ok) {
        box.checked = !want;
        this._showToast(res?.error || t('badges.save_failed'), 'error');
        return;
      }
      this._badgeAdminLoadedAt = 0; // holder counts changed
      this._showToast(t(want ? 'badges.given' : 'badges.taken_back'), 'success');
    });
  });
},

};
