// Habitat fork: five member pages and four admin pages keep related settings together.
// The map orders jump links. The sections themselves follow their order in app.html.
// Habitat fork: start with the member’s identity and keep preferences together below it.
// Their own badges follow the card, as the profile's next part.
const SETTINGS_PAGES = {
  user: [
    ['profile', '👤', 'settings.pages.account', 'Profile & account', ['section-my-badges', 'section-activity', 'section-password', 'section-2fa', 'section-recovery', 'section-sessions', 'section-e2e-passphrase', 'section-delete-account']],
    // The two desktop sections are hidden in a browser and simply do not show.
    ['look', '🎨', 'settings.pages.interface', 'Interface & accessibility', ['section-appearance', 'section-layout', 'section-toolbar-icons', 'section-banner-display', 'section-role-display', 'section-zoom', 'section-language', 'section-desktop-shortcuts', 'section-desktop-app', 'section-debug']],
    // Habitat fork: content filters remain in Chat & media after retiring score badges.
    ['chat', '💬', 'settings.pages.chat', 'Chat & media', ['section-chat-behavior', 'section-image-display', 'section-embed-size', 'section-reaction-size', 'section-content-privacy']],
    ['voice', '🎧', 'settings.pages.voice', 'Voice & video', ['section-call-settings']],
    ['alerts', '🔔', 'settings.pages.alerts', 'Notifications', ['section-sounds', 'section-push', 'section-whats-new']],
  ],
  admin: [
    ['server', '🏠', 'settings.pages.server_channels', 'Server & channels', ['section-branding', 'section-channel-types', 'section-presence', 'section-custom-tos', 'section-modmode']],
    // Habitat fork: keep destructive commands last in the page and jump links.
    ['people', '👥', 'settings.pages.people_safety', 'People & safety', ['section-members', 'section-roles', 'section-badges', 'section-moderation', 'section-security', 'section-automod', 'section-whitelist', 'section-invite', 'section-guests', 'section-audit-log', 'section-people-danger']],
    ['content', '😎', 'settings.pages.content_integrations', 'Content & integrations', ['section-emojis', 'section-stickers', 'section-gifs', 'section-sounds-admin', 'section-uploads', 'section-tags-admin', 'section-bots', 'section-ferry', 'section-import']],
    // Habitat fork: release preferences stay on Operations for delegated managers.
    ['network', '', 'settings.pages.operations', 'Operations', ['section-update', 'section-update-preferences', 'section-extension-updates', 'section-plugins', 'section-connectivity', 'section-privacy', 'section-large-server', 'section-tunnel', 'section-backup', 'section-template', 'section-cleanup', 'section-operations-danger']]
  ]
};
// Habitat fork: the fields that wait for the admin Save button (_saveAdminSettings).
// Other admin controls act at once, so editing them never shows the unsaved bar.
const ADMIN_SAVED_FIELDS = ['server-name-input', 'server-title-input', 'welcome-message-input', 'member-visibility-select',
  'referrer-policy-select', 'oidc-enabled', 'oidc-create-users', 'oidc-issuer-url', 'oidc-client-id', 'oidc-scopes',
  'oidc-button-label', 'cleanup-enabled', 'cleanup-max-age', 'cleanup-max-size', 'cleanup-max-uploads',
  'deleted-retention-days', 'keep-self-destructed', 'whitelist-enabled', 'max-upload-mb', 'max-attachments',
  'media-group-layout', 'max-tags-per-attachment', 'max-tag-len', 'max-sound-kb', 'max-avatar-mb', 'max-banner-mb',
  'max-emoji-kb', 'max-sticker-kb', 'max-poll-options', 'blocked-upload-types', 'session-duration-days',
  'max-message-chars', 'auto-away-enabled', 'auto-away-visible-minutes', 'auto-away-hidden-minutes',
  'update-channel-early', 'allow-self-purge', 'category-layout-tabs', 'hide-disabled-badges',
  'admin-password-reset-enabled', 'unicode-emoji-auto-update', 'registration-captcha-enabled', 'turnstile-site-key',
  'turnstile-secret-key', 'registration-rate-limit-enabled', 'registration-rate-limit-per-hour', 'max-invite-uses',
  'default-theme-select', 'default-locale-select', 'custom-tos-input', 'role-icon-sidebar', 'role-icon-chat',
  'role-icon-after-name', 'voice-ice-disabled', 'stun-urls-input', 'turn-url-input', 'turn-username-input',
  'turn-password-input'];
export default {
_setupSettingsPages() {
  const nav = document.getElementById('settings-nav'), modal = document.getElementById('settings-modal');
  if (!nav || !modal || this._spReady) return;
  this._spReady = true;
  // Habitat fork: retire the member style picker, including a box choice restored on this device.
  document.documentElement.dataset.toggleStyle = 'switch';
  document.getElementById('section-toggle-style')?.remove();
  nav.querySelector('[data-target="section-toggle-style"]')?.remove();
  // Habitat fork: show the values that Haven's effects and gate sliders have no readout for.
  this._spRangeReadouts(modal);
  // Habitat fork: keyboard selection follows the same handlers as a pointer on the choice cards.
  modal.querySelectorAll('.density-picker, .channel-scroll-picker, .font-size-picker').forEach(group => this._spChoiceCards(group));
  this._spPage = { user: 'profile', admin: 'server' };
  const tr = (k, f) => { const s = typeof t === 'function' ? t(k) : ''; return s && s !== k ? s : f; };
  // Habitat fork: explain the four management dialogs on their existing Settings buttons.
  this._spMemberActions(tr);
  // Habitat fork: like Discord, the admin save bar appears only after an edit that Save would apply.
  this._spUnsavedBar(modal, tr);
  const sides = { user: { nav: nav.querySelector('.settings-nav-user'), body: document.getElementById('settings-body-user'), sel: '.settings-section' }, admin: { nav: nav.querySelector('.settings-nav-admin-group'), body: document.getElementById('settings-body-admin'), sel: '#admin-mod-panel > .admin-settings[id]' } };
  this._spSides = sides;
  Object.entries(sides).forEach(([side, s]) => {
    if (!s.nav || !s.body) return;
    const known = new Set(SETTINGS_PAGES[side].flatMap(p => p[4])), extra = [...s.body.querySelectorAll(s.sel)].map(x => x.id).filter(id => id && id !== 'admin-mod-panel' && !known.has(id));
    s.pages = [...SETTINGS_PAGES[side], ...(extra.length ? [['more', '➕', 'settings.pages.more', 'More', extra]] : [])];
    const list = document.createElement('div');
    list.className = 'sp-list';
    // Habitat fork: the admin picker and member drill-down follow the available sidebar categories.
    s.picker = document.createElement('select');
    s.picker.className = 'sp-page-picker';
    s.picker.setAttribute('aria-label', tr('settings.title', 'Settings'));
    s.picker.setAttribute('aria-controls', s.body.id);
    const choose = id => {
      const search = document.getElementById('settings-search');
      if (search?.value) {
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (side === 'user') modal.setAttribute('data-member-page', '');
      this._showSettingsPage(side, id);
      if (side === 'user' && s.back.getClientRects().length) s.back.focus();
    };
    s.picker.addEventListener('change', () => choose(s.picker.value));
    s.nav.prepend(s.picker);
    if (side === 'user') {
      // Habitat fork: phones reuse the permission-filtered category list and return focus to the chosen row.
      s.back = Object.assign(document.createElement('button'), { type: 'button', className: 'sp-back', hidden: true,
        textContent: tr('settings.title', 'Settings') });
      s.nav.prepend(s.back);
      s.back.setAttribute('aria-controls', s.body.id);
      s.back.addEventListener('click', () => {
        modal.removeAttribute('data-member-page');
        list.querySelector('.active')?.focus();
      });
    }
    s.intro = document.createElement('header');
    s.intro.className = 'sp-page-intro';
    s.body.prepend(s.intro);
    const empty = document.createElement('p');
    empty.className = 'sp-empty';
    empty.setAttribute('role', 'status');
    empty.textContent = tr('header.search_no_results', 'No results found');
    s.body.prepend(empty);
    // Habitat fork: headings describe the existing pages, including limited admin views.
    const headings = side === 'user'
      ? { look: ['habitat.preferences', 'Preferences'], profile: ['settings.nav.account', 'Account'] }
      : { server: ['settings.nav.group_server', 'Server'], network: ['settings.nav.group_advanced', 'Advanced'] };
    s.groups = [];
    s.pages.forEach(([id, icon, key, label]) => {
      if (headings[id]) {
        const heading = document.createElement('h4');
        heading.className = 'settings-nav-group-label';
        heading.textContent = tr(...headings[id]);
        list.append(heading);
        s.groups.push({ heading, pages: [] });
      }
      s.groups.at(-1).pages.push(id);
      const item = Object.assign(document.createElement('div'), { className: 'sp-cat', tabIndex: 0 });
      item.dataset.sp = id;
      item.setAttribute('role', 'button');
      item.append(Object.assign(document.createElement('span'), { className: 'sp-icon', textContent: icon }), Object.assign(document.createElement('span'), { textContent: tr(key, label) }));
      item.firstElementChild.setAttribute('aria-hidden', 'true');
      item.addEventListener('click', () => choose(id));
      item.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose(id)));
      list.append(item);
    });
    // Habitat fork: the last member row uses the same sign-out path as the account menu.
    if (side === 'user') {
      const logout = Object.assign(document.createElement('button'), { type: 'button', className: 'sp-logout',
        textContent: tr('habitat.settingsLogOut', 'Log out') });
      logout.dataset.i18n = 'habitat.settingsLogOut';
      logout.addEventListener('click', () => document.getElementById('logout-btn')?.click());
      list.append(logout);
    }
    s.nav.prepend(list);
    s.list = list;
    s.body.classList.add('sp-body');
    this._spTips(s.body, tr);
  });
  nav.classList.add('sp-nav');
  // Habitat fork: both entry points use the same bound cards and custom colour editor.
  const appearance = document.getElementById('section-appearance');
  const gallery = document.getElementById('theme-selector');
  const editor = document.getElementById('custom-theme-editor');
  const popup = gallery?.parentElement;
  const syncAppearance = () => {
    const open = modal.style.display !== 'none';
    if (!open) modal.removeAttribute('data-member-page');
    if (appearance && popup) {
      const host = open ? appearance : popup;
      if (gallery.parentElement !== host) {
        host.append(gallery);
        if (editor) host.append(editor);
      }
    }
  };
  new MutationObserver(syncAppearance).observe(modal, { attributes: true, attributeFilter: ['style'] });
  syncAppearance();
  document.addEventListener('click', (e) => {
    const item = !this._spBusy && e.target.closest?.('#settings-nav .settings-nav-item[data-target]');
    if (!item) return;
    const side = item.closest('.settings-nav-admin-group') ? 'admin' : 'user', page = sides[side].pages?.find(p => p[4].includes(item.dataset.target));
    // Habitat fork: a direct link into the current category also opens its phone page.
    if (page && side === 'user') modal.setAttribute('data-member-page', '');
    page && page[0] !== this._spPage[side] && this._showSettingsPage(side, page[0], item.dataset.target);
  }, true);
  modal.addEventListener('input', e => {
    if (e.target.id !== 'settings-search') return;
    const query = e.target.value.trim().toLowerCase();
    modal.classList.toggle('sp-search', !!query);
    for (const details of modal.querySelectorAll('details.toolbar-order-wrap, details.settings-developer')) {
      if (query && !details.hasAttribute('data-before-search')) details.dataset.beforeSearch = String(details.open);
      if (details.hasAttribute('data-before-search')) {
        details.open = details.dataset.beforeSearch === 'true' || (!!query && details.textContent.toLowerCase().includes(query));
        if (!query) delete details.dataset.beforeSearch;
      }
    }
  });
  document.querySelectorAll('#settings-tab-bar .settings-tab').forEach(tab => tab.addEventListener('click', () => setTimeout(() => this._showSettingsPage(tab.dataset.tab === 'admin' ? 'admin' : 'user'), 0)));
  document.getElementById('open-settings-btn')?.addEventListener('click', () => setTimeout(() => this._showSettingsPage('admin'), 0));
  // Habitat fork: ownership can transfer while Advanced is open. Reapply Settings permissions on that transition.
  this.socket?.on('session-info', ({ isAdmin }) => {
    const advanced = document.getElementById('section-plugins');
    if (modal.style.display !== 'flex' || !advanced || advanced.hidden === !isAdmin) return;
    const side = modal.querySelector('.settings-tab-admin.active') && this._hasAnyAdminSettingsAccess() ? 'admin' : 'user';
    this._syncSettingsNav();
    this._switchSettingsTab(side);
    this._showSettingsPage(side);
  });
},
_spMemberActions(tr) {
  for (const [action, key, fallback] of [
    ['bans', 'habitat.banListHint', 'Review ban reasons and appeals.'],
    ['ip-bans', 'habitat.ipBanListHint', 'Block an IP address or lift an existing ban.'],
    ['deleted-users', 'habitat.deletedUsersHint', 'See when accounts were deleted and why.'],
    ['all-members', 'habitat.allMembersHint', 'Find members by name or filter by status.'],
  ]) {
    const button = document.getElementById('view-' + action + '-btn');
    const title = button?.querySelector('span[data-i18n]');
    if (!title) continue;
    const hint = document.createElement('small');
    hint.dataset.i18n = key;
    hint.textContent = tr(key, fallback);
    hint.hidden = true; // Grafit shows the description below the title. Other themes keep the compact button.
    hint.id = button.id + '-hint';
    title.id = button.id + '-label';
    button.setAttribute('aria-labelledby', title.id);
    button.setAttribute('aria-describedby', hint.id);
    button.append(hint);
  }
},
_spChoiceCards(group) {
  // Habitat fork: some saved choices arrive after setup. Observe only these buttons' selection and availability.
  const buttons = [...group.querySelectorAll(':scope > .density-btn')];
  const available = () => buttons.filter(button => !button.disabled);
  const sync = () => {
    const enabled = available();
    const tabStop = enabled.find(button => button.classList.contains('active')) || enabled[0];
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
      button.tabIndex = button === tabStop ? 0 : -1;
    }
  };
  if (!group.hasAttribute('aria-labelledby')) {
    const title = group.parentElement.querySelector(':scope > .settings-group-label > span, :scope > .settings-section-title > span');
    if (title) {
      title.id ||= group.id + '-label';
      group.setAttribute('aria-labelledby', title.id);
    }
  }
  group.setAttribute('role', 'group');
  sync();
  const observer = new MutationObserver(sync);
  for (const button of buttons) observer.observe(button, { attributes: true, attributeFilter: ['class', 'disabled'] });
  group.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const enabled = available();
    const at = enabled.indexOf(event.target);
    if (at < 0) return;
    // Habitat fork: :dir() throws in Chromium/WebView before 120; fall back to the computed direction there.
    let rtl;
    try { rtl = group.matches(':dir(rtl)'); } catch {
      rtl = group.ownerDocument?.defaultView?.getComputedStyle?.(group).direction === 'rtl';
    }
    const index = { Home: 0, End: enabled.length - 1, ArrowUp: at - 1, ArrowDown: at + 1,
      ArrowLeft: at + (rtl ? 1 : -1), ArrowRight: at + (rtl ? -1 : 1) }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    const next = enabled[(index + enabled.length) % enabled.length];
    next.focus();
    if (!next.classList.contains('active')) next.click();
  });
},
// Habitat fork: channel and admin drafts share the same reset, announcement and visibility behavior.
_mountUnsavedBar(bar, resetLabel, message) {
  const note = Object.assign(document.createElement('span'), { className: 'sp-unsaved-note' });
  // The bar is display:none until the first edit, so a live region inside it is often skipped.
  // A visually hidden one that is always on the page announces the same note.
  const live = Object.assign(document.createElement('span'), { className: 'sp-unsaved-live' });
  live.setAttribute('aria-live', 'polite');
  live.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0';
  const reset = Object.assign(document.createElement('button'), { type: 'button', className: 'btn-sm sp-unsaved-reset', textContent: resetLabel });
  bar.prepend(note, reset);
  bar.before(live);
  return { reset, update(dirty) {
    bar.toggleAttribute('data-habitat-unsaved', dirty);
    const text = dirty ? message : '';
    if (note.textContent !== text) note.textContent = live.textContent = text;
  } };
},
_spUnsavedBar(modal, tr) {
  const bar = modal.querySelector('.admin-save-bar'), save = bar?.querySelector('#admin-save-btn');
  if (!save) return;
  const { reset, update: show } = this._mountUnsavedBar(bar, tr('habitat.settingsReset', 'Reset'),
    tr('habitat.settingsUnsaved', 'Careful — you have unsaved changes!'));
  // Each field's value before its first edit since Settings opened. undefined means it was not known.
  this._spBaseline = new Map();
  // What each saved field showed when Settings opened, for an edit that arrives without focus first.
  this._spOpened = new Map();
  const saved = el => !!el?.id && ADMIN_SAVED_FIELDS.includes(el.id);
  const update = () => {
    const dirty = this._spUnsaved();
    show(dirty);
  };
  this._spUnsavedUpdate = update;
  modal.addEventListener('focusin', ({ target }) => {
    if (saved(target) && target.type !== 'checkbox' && !this._spBaseline.has(target)) this._spBaseline.set(target, target.value);
    // The blocked names list also has its own Save button, which answers later.
    if (bar.hasAttribute('data-habitat-unsaved')) update();
  });
  const edited = ({ target }) => {
    if (saved(target)) {
      // A checkbox changes once per event, so its earlier state is the opposite one.
      // Text dragged in or a scripted input has no focus first, so it falls back to the value at opening.
      if (!this._spBaseline.has(target)) this._spBaseline.set(target, target.type === 'checkbox' ? !target.checked : this._spOpened.get(target));
    } else if (!target.closest?.('#admin-theme-list, #blocked-names-panel')) return;
    update();
  };
  modal.addEventListener('input', edited);
  modal.addEventListener('change', edited);
  reset.addEventListener('click', () => {
    let first;
    const restored = [];
    for (const [el, was] of this._spBaseline) {
      if (was === undefined) continue;
      if (el.type === 'checkbox') el.checked = was; else el.value = was;
      restored.push(el);
      if (!first && el.isConnected && el.getClientRects().length) first = el;
    }
    // Dependent controls, such as the OIDC fields and the media layout preview, follow their field's events.
    // The baseline still holds every restored field here, so these events record nothing new.
    for (const el of restored) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const list = document.getElementById('admin-theme-list');
    if (list?.dataset.loaded === '1') {
      let published = [];
      try { published = JSON.parse(this._adminSnapshot?.published_themes || '[]'); } catch { /* keep none */ }
      list.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = published.includes(cb.dataset.file); });
    }
    const names = document.getElementById('blocked-names-input');
    if (names && this._blockedNamesSaved !== undefined) names.value = this._blockedNamesSaved;
    this._spBaseline.clear();
    update();
    // The bar leaves with the button, so focus returns to a restored field on the page.
    (first || document.getElementById('settings-search'))?.focus({ preventScroll: true });
  });
},
// Called after _snapshotAdminSettings when Settings opens.
_spClearUnsaved() {
  this._spBaseline?.clear();
  this._spOpened?.clear();
  for (const id of ADMIN_SAVED_FIELDS) {
    const el = document.getElementById(id);
    if (el && el.type !== 'checkbox') this._spOpened?.set(el, el.value);
  }
  this._spUnsavedUpdate?.();
},
_spUnsaved() {
  for (const [el, was] of this._spBaseline || []) {
    if (!el.isConnected) continue;
    if (was === undefined || (el.type === 'checkbox' ? el.checked : el.value) !== was) return true;
  }
  const list = document.getElementById('admin-theme-list');
  if (list?.dataset.loaded === '1') {
    // The list and the saved setting may order the same themes differently.
    const published = [...list.querySelectorAll('input[type="checkbox"]')].filter(cb => cb.checked).map(cb => cb.dataset.file).sort().join('\n');
    let saved = [];
    try { saved = JSON.parse(this._adminSnapshot?.published_themes || '[]'); } catch { /* treat as none */ }
    if (published !== [...saved].sort().join('\n')) return true;
  }
  const names = document.getElementById('blocked-names-input');
  return !!names && !!this.user?.isAdmin && names.value !== (this._blockedNamesSaved ?? '');
},
_spRangeReadouts(modal) {
  const show = input => { input.parentElement.dataset.habitatRangeValue = input.value; };
  const gate = modal.querySelector('input[data-setting="noiseSensitivity"]');
  if (gate) {
    show(gate);
    this.callSettings.subscribe('noiseSensitivity', value => { gate.parentElement.dataset.habitatRangeValue = String(value); });
  }
  const effects = modal.querySelector('#visual-effects');
  if (!effects) return;
  const syncEffects = () => effects.querySelectorAll('.rgb-slider').forEach(show);
  syncEffects();
  effects.addEventListener('toggle', syncEffects);
  effects.addEventListener('input', ({ target }) => {
    if (target.classList.contains('rgb-slider')) show(target);
  });
  // Habitat fork: Haven rebuilds just this editor when the selected effects change.
  const speedEditor = effects.querySelector('#effect-speed-editor');
  if (speedEditor) new MutationObserver(syncEffects).observe(speedEditor, { childList: true });
},
_spTips(root, tr) {
  const rows = '.toggle-row, .select-row, .checkbox-row, .volume-row', heads = 'h5, h6, .settings-group-label, .settings-section-title, .settings-section-subtitle';
  const mk = () => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'sp-tip-btn' });
    // Habitat fork: draw the help mark without adding a character to the control name.
    b.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.1"/></svg>';
    b._tips = [];
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-label', tr('settings.pages.more_info', 'More info'));
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const on = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(on)); b._tips.forEach(t => t.classList.toggle('sp-tip-open', on)); });
    b.addEventListener('pointerenter', () => { b.title = b._tips.map(t => t.textContent.trim()).join('\n\n'); });
    return b;
  };
  root.querySelectorAll('.settings-hint, .settings-desc, p.muted-text').forEach(h => {
    if (h.dataset.spTip || h.id || h.matches('.error, .success, .env-setting-hint') || /color/.test(h.getAttribute('style') || '') || h.querySelector('strong, b, button, input, select, textarea, label, [id]') || h.textContent.trim().length < 30) return;
    let p = h.previousElementSibling, btn = null;
    for (let i = 0; p && i < 4 && !btn; i++, p = p.previousElementSibling) {
      const span = p.matches(rows) && p.querySelector(':scope > span');
      btn = p._spBtn || (span ? span.after(mk()) || span.nextElementSibling : p.matches(heads) && !p.hasAttribute('data-i18n') ? p.after(mk()) || p.nextElementSibling : null);
      if (p.matches(rows) || p.matches(heads)) break;
    }
    if (!btn) return;
    h.dataset.spTip = '1';
    h._spBtn = btn;
    h.classList.add('sp-tip');
    btn._tips.push(h);
  });
},
_spAccountCard(s, show) {
  if (!s.card) {
    const make = (tag, className, ...children) => { const el = Object.assign(document.createElement(tag), className ? { className } : {}); el.append(...children); return el; };
    const art = make('span');
    art.setAttribute('data-habitat-face-art', '');
    art.setAttribute('aria-hidden', 'true');
    const edit = make('button', 'btn-sm btn-accent sp-account-edit');
    edit.type = 'button';
    s.card = make('section', 'sp-account-card', make('div', 'sp-account-banner'),
      make('div', 'sp-account-main', make('span', 'sp-account-face', art), make('span', 'sp-account-names', make('strong'))),
      make('dl', 'sp-account-fields',
        make('div', '', make('dt', '', t('modals.edit_profile.display_name_label')), make('dd', '', make('span', 'sp-account-display'), edit)),
        make('div', '', make('dt', '', t('auth.login.username_label')), make('dd', 'sp-account-handle'))));
    edit.addEventListener('click', async () => {
      // Closing Settings cancels pending admin edits, so the member chooses whether to discard them.
      if (this._spUnsaved?.() && !await this._showConfirmModal?.(t('settings.admin.perm_matrix.unsaved_title'),
        t('habitat.settingsUnsaved'), { danger: true, confirmLabel: t('settings.admin.perm_matrix.discard') })) return;
      // Edit profile is an earlier window in the page, so Settings closes first rather than covering it.
      document.getElementById('close-settings-btn')?.click();
      if (document.getElementById('settings-modal')?.style.display === 'none') this._openRenameModal?.();
    });
    s.intro.after(s.card);
  }
  s.card.hidden = !show || !this.user?.username;
  if (s.card.hidden) return;
  const user = this.user, name = user.displayName || user.username;
  s.card.setAttribute('aria-label', name);
  // Habitat fork: the display name is editable while the login handle identifies the account.
  s.card.querySelector('.sp-account-names').firstElementChild.textContent = name;
  s.card.querySelector('.sp-account-display').textContent = name;
  s.card.querySelector('.sp-account-handle').textContent = user.username;
  const edit = s.card.querySelector('.sp-account-edit');
  edit.textContent = typeof t === 'function' ? t('users.edit_profile') : 'Edit Profile';
  const face = s.card.querySelector('.sp-account-face'), art = face.firstElementChild;
  // The same account number gives Grafit's drawn face, as in the account bar.
  face.dataset.habitatAvatarId = String(user.id ?? '');
  // Habitat fork: every avatar is a circle; the shape saved on the server is ignored.
  art.className = 'avatar-circle';
  const initial = user.username.charAt(0).toUpperCase();
  art.replaceChildren(initial);
  art.style.backgroundColor = this._getUserColor?.(user.username) || '';
  if (user.avatar) {
    const img = Object.assign(document.createElement('img'), { src: user.avatar, alt: '' });
    img.addEventListener('error', () => art.replaceChildren(initial), { once: true });
    art.replaceChildren(img);
  }
},
_spAvailable(side, id) {
  const s = this._spSides[side], navItem = s.nav.querySelector(`.settings-nav-item[data-target="${id}"]`), sec = document.getElementById(id);
  return !!sec && (!navItem || navItem.style.display !== 'none');
},
_showSettingsPage(side, id, skip) {
  const s = this._spSides?.[side];
  if (!s?.pages) return;
  const usable = s.pages.filter(p => p[4].some(sid => this._spAvailable(side, sid)));
  // Habitat fork: delegated admins may have access to just one group.
  for (const group of s.groups) {
    group.heading.hidden = !usable.some(([id]) => group.pages.includes(id));
  }
  const page = usable.find(p => p[0] === (id || this._spPage[side])) || usable[0];
  if (!page) return;
  this._spPage[side] = page[0];
  s.picker.replaceChildren(...usable.map(([id]) => {
    const label = s.list.querySelector(`[data-sp="${id}"]`).lastElementChild.textContent;
    return new Option(label, id);
  }));
  s.picker.value = page[0];
  const sections = page[4].filter(sid => this._spAvailable(side, sid));
  // Habitat fork: opening Overview also reflects names restored on cancel.
  if (sections.includes('section-branding')) this._syncOverviewHeader?.();
  // Habitat fork: fetch assignment counts only on the permitted Roles page.
  if (sections.includes('section-roles')) this._refreshRoleRoster?.();
  s.intro.replaceChildren();
  // Habitat fork: a delegate with one visible section still needs the admin page title.
  s.intro.hidden = side === 'user' && sections.length < 2;
  s.body.classList.toggle('sp-single', s.intro.hidden);
  if (!s.intro.hidden) {
    const title = document.createElement('h4');
    title.textContent = s.picker.selectedOptions[0].textContent;
    const links = document.createElement('div');
    links.className = 'sp-section-links';
    // Habitat fork: member sections already have headings in reading order. Admins keep their jump links.
    for (const sid of side === 'admin' ? sections : []) {
      const anchor = s.nav.querySelector(`.settings-nav-item[data-target="${sid}"]`);
      if (!anchor) continue;
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.setAttribute('aria-controls', sid);
      jump.textContent = (anchor.querySelector('[data-i18n]') || anchor).textContent.trim();
      jump.addEventListener('click', () => {
        anchor.click();
        const target = document.getElementById(sid);
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      });
      links.append(jump);
    }
    s.intro.append(title);
    if (links.childElementCount > 1) s.intro.append(links);
  }
  // Habitat fork: Profile & account opens with the member's own card, like Discord's My Account.
  if (side === 'user') this._spAccountCard(s, page[0] === 'profile');
  // Habitat fork: opening the page refreshes connections, and retries a list that never arrived.
  if (side === 'user' && page[0] === 'profile') this._requestConnections?.();
  s.list.querySelectorAll('.sp-cat').forEach(c => { const on = c.dataset.sp === page[0]; c.classList.toggle('active', on); c.setAttribute('aria-current', on ? 'page' : 'false'); c.style.display = usable.some(p => p[0] === c.dataset.sp) ? '' : 'none'; on && s.list.scrollWidth > s.list.clientWidth && c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  s.body.querySelectorAll(s.sel).forEach(sec => sec.id !== 'admin-mod-panel' && sec.classList.toggle('sp-off', !page[4].includes(sec.id)));
  this._spBusy = true;
  page[4].filter(sid => sid !== skip && this._spAvailable(side, sid)).forEach(sid => {
    const sec = document.getElementById(sid), navItem = s.nav.querySelector(`.settings-nav-item[data-target="${sid}"]`);
    if (!navItem) return;
    sec.scrollIntoView = () => {};
    try { navItem.click(); } finally { delete sec.scrollIntoView; }
  });
  this._spBusy = false;
  skip || (s.body.scrollTop = 0);
},
};
