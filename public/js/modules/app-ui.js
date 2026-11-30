// Page setup: _setupUI wires every part of the page by calling each area's
// _bind method in turn. Also here: the header search and pinned-message
// buttons, the sidebar collapse, the encryption menu, keyboard shortcuts,
// member search, file uploads and resizable sidebars.

import { keepInColumn } from './keep-in-column.js?v=4.29.18';

// Habitat fork: resize the panel live and fit the conversation or video once on release.
function bindSidebarResize(handleId, storageKey, defaultSide) {
  const handle = document.getElementById(handleId);
  if (!handle) return;
  const panel = handle.parentElement;
  const saved = Number(localStorage.getItem(storageKey));
  if (Number.isFinite(saved) && saved > 0) panel.style.width = saved + 'px';

  handle.addEventListener('pointerdown', (start) => {
    // Habitat fork: only the native layout accepts a resize on the Members edge.
    if (panel.hasAttribute('data-habitat-fixed-members')) return;
    if (start.button !== 0 || !start.isPrimary || start.pointerType === 'touch') return;
    start.preventDefault();
    const rect = panel.getBoundingClientRect();
    const style = getComputedStyle(panel);
    const min = parseFloat(style.minWidth) || 0;
    const max = parseFloat(style.maxWidth) || Infinity;
    const onLeft = (panel.dataset.panelPos || defaultSide) === 'left';
    const direction = onLeft ? 1 : -1;
    const originalWidth = panel.style.width;
    const area = document.getElementById('message-area');
    const main = area?.closest('.main');
    const contentWidth = main && style.position !== 'fixed' ? area.getBoundingClientRect().width : 0;
    const originalContentWidth = area?.style.width;
    if (contentWidth) {
      area.style.width = contentWidth + 'px';
      main.classList.add('clipping-resize');
    }
    handle.setPointerCapture(start.pointerId);
    handle.classList.add('dragging');

    let frame = 0;
    let nextWidth = rect.width;
    const widthAt = x => Math.round(Math.max(min, Math.min(max, rect.width + direction * (x - start.clientX))));
    function paint() {
      frame = 0;
      panel.style.width = nextWidth + 'px';
    }
    function move(event) {
      if (event.pointerId !== start.pointerId) return;
      nextWidth = widthAt(event.clientX);
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function finish(event) {
      if (event.pointerId !== undefined && event.pointerId !== start.pointerId) return;
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('lostpointercapture', finish);
      window.removeEventListener('blur', finish);
      if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId);
      handle.classList.remove('dragging');
      const commit = event.type === 'pointerup' && event.clientX !== start.clientX;
      if (commit) {
        nextWidth = widthAt(event.clientX);
        paint();
      } else {
        panel.style.width = originalWidth;
      }
      if (contentWidth) {
        area.style.width = originalContentWidth;
        main.classList.remove('clipping-resize');
      }
      if (commit) localStorage.setItem(storageKey, nextWidth);
    }
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('lostpointercapture', finish);
    window.addEventListener('blur', finish);
  });
}

// Habitat fork: the row that opened a menu or profile may have been replaced while it was open.
function focusRowOpener(opener) {
  if (opener && !opener.isConnected) {
    const row = opener.closest?.('[role="listitem"], li[data-msg-id]');
    const d = row?.dataset;
    if (d?.msgId) opener = document.querySelector('#messages > [data-msg-id="' + CSS.escape(d.msgId) + '"]');
    else if (d?.userId) opener = document.querySelector('#online-users [data-user-id="' + CSS.escape(d.userId) + '"]');
    else if (d?.code) opener = document.querySelector('.channel-item[data-code="' + CSS.escape(d.code) + '"]');
  }
  if (!opener?.isConnected) return;
  const lend = el => {
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) {
      el.tabIndex = -1;
      el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
    }
    el.focus({ preventScroll: true });
  };
  lend(opener);
  // Habitat fork: a toolbar button hides once the pointer leaves its message,
  // and focus() on a hidden control lands on the body. Fall back to its row.
  const row = document.activeElement !== opener && opener.closest?.('li[data-msg-id], [role="listitem"]');
  if (row && row !== opener) lend(row);
}

export default {

// Habitat fork: menus outside this module return focus the same way Escape does.
_focusMenuOpener(opener) { focusRowOpener(opener); },

_setupUI() {
  // Each area of the page wires its own controls, in this order.
  this._bindComposer();
  this._bindChannelMenu();
  this._bindVoiceControls();
  this._bindSearchAndPins();
  this._bindMediaGallery();
  this._bindAppChrome();
  this._bindMessageClicks();
  this._bindThreadAndDmPanels();
  this._bindComposerPickers();
  this._bindMessageActions();
  this._bindComposerModals();
  this._bindPeople();
  this._bindAdminModeration();
  this._bindSettings();
  this._bindAdminControls();
  this._bindMemberSearch();
  this._initDrafts();
  this._initWhatsNewSettings();
},

_bindSearchAndPins() {
  // Search: the panel/cache/pager live in app-search.js. Here we just wire
  // the header input to it. The panel persists across channel switches and
  // only closes on its own X (or this input's close button).
  this._searchInit();
  document.getElementById('search-toggle-btn').addEventListener('click', () => {
    this._searchToggle();
  });
  document.getElementById('search-close-btn').addEventListener('click', () => {
    this._searchClose();
  });
  document.getElementById('search-input').addEventListener('input', (e) => {
    const q = e.target.value.trim();
    // Habitat fork: keep filter suggestions open until Enter or the compact Search action.
    if (!q) {
      // Habitat fork: a cleared query cannot reopen on a late reply or deadline.
      const key = this._searchContextKey();
      if (key === '__public__') { this._searchNextToken(); clearTimeout(this._searchTimer); }
      this._searchSetLoading(false);
      // Habitat fork: clear the results while keeping the visible input open for the header toggle.
      this._searchClearContext(key);
      this._searchSetState(key, { open: true });
      document.getElementById('search-panel').style.display = 'none';
      this._searchRestoreSidebar();
      this._sfpSync();
    }
  });
  document.getElementById('search-input').addEventListener('keydown', (e) => {
    // Habitat fork: let an input method commit its characters before submitting the search.
    if (e.key === 'Enter' && !e.isComposing) {
      const q = e.target.value.trim();
      if (q) { this._searchSaveRecent(q); this._searchRun(q); }
    }
  });

  // Habitat fork: retry the open thread without touching its draft.
  document.getElementById('thread-load-retry')?.addEventListener('click', () => {
    if (this._activeThreadParent) this._openThread(this._activeThreadParent);
  });

  // Pinned messages panel
  document.getElementById('pinned-toggle-btn').addEventListener('click', () => {
    const panel = document.getElementById('pinned-panel');
    if (panel.style.display === 'block') {
      panel.style.display = 'none';
    } else if (this.currentChannel) {
      // Habitat fork: reopen on the list and show its destination before the receipt arrives.
      panel.querySelector('.pinned-views[open]')?.removeAttribute('open');
      panel.style.display = 'block';
      this._requestPins();
    }
  });
  document.getElementById('pinned-close').addEventListener('click', () => {
    // Habitat fork: every reopening starts on the list, not on the view choices.
    const panel = document.getElementById('pinned-panel');
    panel.querySelector('.pinned-views[open]')?.removeAttribute('open');
    panel.style.display = 'none';
    this._focusPinsToggle();
  });

  // Habitat fork: the Pins title offers both views. Move focus with the list when its launcher disappears.
  for (const id of ['pinned-fullscreen-btn', 'pinned-popup-btn']) {
    document.getElementById(id)?.addEventListener('click', () => {
      document.getElementById('pinned-panel').style.display = 'none';
      this._openPinsPiP?.(this._lastPins || []);
      document.getElementById('pins-pip-panel')?.classList.toggle('pins-pip-maximized', id === 'pinned-fullscreen-btn');
      document.getElementById('pins-pip-close')?.focus();
    });
  }

  // Pins PiP: close button
  const pinsPipClose = document.getElementById('pins-pip-close');
  // Habitat fork: only a deliberate dismissal returns to the header pin control.
  if (pinsPipClose) pinsPipClose.addEventListener('click', () => this._closePinsPiP?.({ restoreFocus: true }));

  // Pins PiP: fullscreen toggle button
  const pinsPipFullscreen = document.getElementById('pins-pip-fullscreen');
  if (pinsPipFullscreen) pinsPipFullscreen.addEventListener('click', () => {
    const panel = document.getElementById('pins-pip-panel');
    if (panel) panel.classList.toggle('pins-pip-maximized');
  });

  // Pins PiP: pop-in button (close PiP and re-open the sidebar panel)
  const pinsPipPopin = document.getElementById('pins-pip-popin');
  if (pinsPipPopin) pinsPipPopin.addEventListener('click', () => {
    // Habitat fork: the panel that holds focus is about to hide.
    this._closePinsPiP?.({ restoreFocus: true });
    if (this.currentChannel) {
      document.getElementById('pinned-panel').style.display = 'block';
      this._requestPins();
    }
  });

  // Pins PiP: delegated click handler for the pin list
  // - Click on an item   → jump to message (PiP stays open)
  // - Click on unpin btn → confirm modal + socket emit
  const pinsPipList = document.getElementById('pins-pip-list');
  if (pinsPipList) {
    pinsPipList.addEventListener('click', async (e) => {
      // Unpin button, handled first; stops propagation so item click doesn't also fire
      const unpinBtn = e.target.closest('.pinned-unpin-btn');
      if (unpinBtn) {
        e.stopPropagation();
        const msgId = parseInt(unpinBtn.dataset.msgId, 10);
        if (!msgId) return;
        const ok = await this._showConfirmModal?.(t('confirm.unpin_message'), '', { danger: true, confirmLabel: t('msg_toolbar.unpin') });
        if (ok) this.socket.emit('unpin-message', { messageId: msgId });
        return;
      }
      // Click anywhere else on a pinned item → jump to that message in the channel
      const item = e.target.closest('.pinned-item');
      if (item) {
        const msgId = parseInt(item.dataset.msgId, 10);
        if (msgId) this._jumpToMessage?.(msgId);
      }
    });
  }
},

// Habitat fork: dismissing a surface may restore its opener, including a tabindex="-1"
// row. The browser ignores focus on inert or non-focusable elements.
_focusSurfaceOpener(opener) {
  if (opener && opener !== document.body && !opener.disabled && opener.getClientRects().length) {
    // On a touch device a tapped button does not take focus, so the opener
    // on record can be the composer itself; focusing it raises the keyboard.
    if (globalThis.matchMedia?.('(pointer: coarse)')?.matches && opener.matches?.('input, textarea, [contenteditable]')) return;
    opener.focus({ preventScroll: true });
  }
},

// Habitat fork: resizing can replace a menu or close the drawer while its gallery or settings stay open.
_surfaceTrigger(button, menuId = button?.closest?.('[data-habitat-menu]')?.id) {
  const trigger = (menuId && document.querySelector('[aria-controls="' + CSS.escape(menuId) + '"]')) || button;
  if (trigger?.closest?.('[data-haven-region="navigation-sidebar"]') && !document.getElementById('app-body')?.classList.contains('mobile-sidebar-open')) {
    const drawer = document.getElementById('mobile-menu-btn');
    if (drawer?.getClientRects().length) return drawer;
  }
  return trigger;
},

// Habitat fork: persistent dialogs share an opener across retries and every dismissal path.
_openSurfaceDialog(modal, opener = document.activeElement) {
  if (!('_dialogOpener' in modal)) {
    modal._dialogOpener = this._surfaceTrigger(opener?.getClientRects().length ? opener : document.activeElement);
    modal.addEventListener('modal-dismiss', () => {
      modal.style.display = 'none';
      const trigger = modal._dialogOpener;
      delete modal._dialogOpener;
      this._focusSurfaceOpener(this._surfaceTrigger(trigger));
    }, { once: true });
  }
  modal.style.display = 'flex';
},

_closeSurfaceDialog(modal) {
  modal.style.display = 'none';
  modal.dispatchEvent(new CustomEvent('modal-dismiss'));
},

// Habitat fork: the gallery's close button and Escape return to the same visible opener.
_closeThemePopup(popup) {
  popup.style.display = 'none';
  this._focusSurfaceOpener(this._surfaceTrigger(popup._opener || document.getElementById('theme-popup-toggle')));
},

// Habitat fork: decide once in capture, while the surfaces are still visible.
// The thread and jump shortcuts share this guard, including for Back's synthetic Escape.
_bindEscapeShortcuts() {
  const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
  const top = selector => visible(selector).at(-1);
  const menus = {
    'channel-ctx-menu': () => this._closeChannelCtxMenu(),
    'dm-ctx-menu': () => this._closeDmCtxMenu(),
    'user-context-menu': () => this._hideUserContextMenu(),
    'message-context-menu': () => this._hideMessageContextMenu(),
    'search-context-menu': () => this._searchHideContextMenu(),
    // Habitat fork: the front menu takes Escape even over a lightbox or another surface.
    'image-context-menu': () => this._hideImageContextMenu(),
    'voice-user-menu': () => this._closeVoiceUserMenu(),
  };
  const closeEvent = el => el.dispatchEvent(new Event('close'));
  const remove = el => el.remove();
  // Habitat fork: Escape returns even a pointer-opened menu to its row.
  const closeMenu = el => {
    const trigger = el.querySelector('[aria-expanded="true"]');
    if (trigger) {
      trigger.click();
      trigger.focus();
      return;
    }
    const opener = el._anchorEl;
    if (menus[el.id]) menus[el.id]();
    else closeEvent(el);
    focusRowOpener(opener);
  };
  const leading = [
    ['#emoji-dropdown, #slash-dropdown, #mention-dropdown, #channel-dropdown, #persona-dropdown, #ferry-dropdown',
      (_, e) => this._handleAutocompleteKeydown(e)],
    ['#gif-slash-picker', closeEvent],
    // Habitat fork: dismissing the keyboard switcher returns to the control that opened it.
    ['#quick-switcher-overlay', el => { remove(el); this._focusSurfaceOpener(el._opener); }],
    ['#video-lightbox', closeEvent],
    ['#image-lightbox', () => this._closeLightbox()],
    ['#user-context-menu', closeMenu],
    ['.profile-popup', el => {
      const opener = this._profilePopupAnchor;
      // Habitat fork: clicking a member name can leave focus there while its row owns the profile.
      const returnFocus = el.contains(document.activeElement) || (!this._isHoverPopup &&
        (document.activeElement === document.body || (opener?.matches?.('.user-item') && opener.contains(document.activeElement))));
      this._closeProfilePopup();
      if (returnFocus) focusRowOpener(opener);
    }],
    // Habitat fork: the status picker takes focus when it opens, so Escape
    // closes it and returns to its button instead of the surface behind it.
    ['#status-picker', el => { el.style.display = 'none'; document.getElementById('user-status-btn')?.focus({ preventScroll: true }); }],
  ];
  const trailing = [
    ['.channel-ctx-menu', closeMenu],
    ['.emoji-skin-menu', closeMenu],
    ['#emoji-picker', el => { this._toggleEmojiPicker(); this._focusSurfaceOpener(el._opener); }],
    ['#gif-picker', el => { this._closeGifPicker(); this._focusSurfaceOpener(el._opener); }],
    ['.reaction-full-picker, .quick-emoji-editor', el => { remove(el); this._focusSurfaceOpener(el._opener); }],
    ['.reaction-picker', el => { this._closeReactionPickers(); this._focusSurfaceOpener(el._opener); }],
    // Habitat fork: dismiss a hover-only toolbar without moving focus out of the member's draft.
    ['.msg-toolbar-more:hover > .msg-toolbar-overflow, .thread-msg-more:hover > .thread-msg-overflow', closeEvent],
    ['#mobile-server-menu.open', closeMenu],
    ['#theme-popup', el => this._closeThemePopup(el)],
    // Habitat fork: returning focus can offer filters again, so dismiss them after focus settles.
    ['#search-filter-popover', el => { document.getElementById('search-input')?.focus(); el.style.display = 'none'; }],
  ];
  // Habitat fork: an edit field handles Escape before either pins panel or the search behind it.
  const panels = [
    ['#pins-pip-panel', () => this._closePinsPiP({ restoreFocus: true })],
    // Habitat fork: Escape folds the open view choices before it closes the panel.
    ['#pinned-panel', el => {
      const views = el.querySelector('.pinned-views[open]');
      if (!views) return document.getElementById('pinned-close')?.click();
      views.removeAttribute('open');
      views.querySelector('summary')?.focus();
    }],
    ['#search-container, #search-panel', () => this._searchClose()],
    // Habitat fork: Escape dismisses the open Members drawer before acting on the conversation behind it.
    ['.mobile-right-open [data-habitat-fixed-members="compact"]', () => this._closeMobilePanels()],
  ];
  const consume = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  const dismissModal = (modal, e) => {
    consume(e);
    modal.style.display = 'none';
    modal.dispatchEvent(new CustomEvent('modal-dismiss'));
  };
  const dismiss = (surfaces, e) => {
    for (const [selector, close] of surfaces) {
      const el = top(selector);
      if (el) {
        consume(e);
        close(el, e);
        return true;
      }
    }
    return false;
  };
  document.addEventListener('keydown', e => {
    // Habitat fork: contain both Tab directions in the front dialog, including from a heading.
    if (e.key === 'Tab') {
      const modal = e.target.closest?.('.modal-overlay') || (e.target === document.body && top('.modal-overlay'));
      if (!modal || !('_dialogOpener' in modal)) return;
      const stops = [...modal.querySelectorAll('button, input, textarea, select, summary, a[href], [tabindex]')]
        .filter(el => el.tabIndex >= 0 && !el.disabled && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      if (first && (e.target === (e.shiftKey ? first : last) || !stops.includes(e.target))) {
        consume(e);
        (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (e.key !== 'Escape' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.shiftKey) {
      // Chrome on Windows and Linux reserves Shift+Esc for its task manager.
      // The page may never receive it there.
      // Habitat fork: marking everything read is not undone, so it does not
      // fire while someone is typing with Shift still held, once per key
      // repeat, or offline, where it would be sent on reconnect and take
      // whatever arrived in between with it.
      if (e.repeat || e.target?.closest?.('input, textarea, select, [contenteditable]') || !this.socket?.connected) return;
      consume(e);
      this._markAllRead();
      return;
    }
    // Habitat fork: a field that clears or cancels itself on Escape keeps the
    // key. Without this the settings search closed Settings, the member
    // search closed the thread, and a number typed into the call's bitrate
    // or a channel's self-destruct timer was kept and later saved.
    const field = e.target;
    if ((field?.id === 'settings-search' || field?.id === 'user-search') && field.value) return;
    if (field?.closest?.('.bitrate-value, .cfn-input-wrap')) return;
    // Habitat fork: an open select picker closes itself first. Browsers without :open throw on it.
    if (field?.tagName?.toUpperCase() === 'SELECT') { try { if (field.matches(':open')) return; } catch { /* No customizable select. */ } }
    // Habitat fork: a focused confirmation takes Escape before the profile or menu that opened it.
    const question = field?.closest?.('.modal-confirm')?.closest('.modal-overlay');
    if (question?.getClientRects().length) return dismissModal(question, e);
    // Habitat fork: a native context menu can sit above the layout menu or profile that opened it.
    const focusedMenu = document.activeElement?.closest?.('.channel-ctx-menu, .user-context-menu, .image-context-menu, .voice-user-menu, .mobile-server-menu, .emoji-skin-menu, .msg-toolbar-overflow, .thread-msg-overflow') ||
      document.activeElement?.closest?.('.msg-toolbar-more, .thread-msg-more')?.querySelector('.msg-toolbar-overflow, .thread-msg-overflow');
    if (focusedMenu?.getClientRects().length) {
      consume(e);
      closeMenu(focusedMenu);
      return;
    }
    if (dismiss(leading, e)) return;
    // The layout closes its own menus and restores focus. Its Add dialog can
    // itself open a Haven confirmation with a higher stacking order.
    if (top('[data-habitat-menu], [data-habitat-channel-tools][open], [data-habitat-connection]')) return;
    const modal = visible('.modal-overlay').reduce((front, el) =>
      !front || Number(el.style.zIndex || 0) >= Number(front.style.zIndex || 0) ? el : front, null);
    const dialog = top('[data-habitat-dialog]');
    if (dialog && (!modal || Number(modal.style.zIndex || 0) < Number(getComputedStyle(dialog).zIndex))) return;
    // These small editors have their own keys, including above a gallery or settings window.
    if (top('.emoji-chooser, .lang-picker-list') || e.target?.closest?.('.tag-editor-popup, .lp-size-menu, #tag-popup')) return;
    // Habitat fork: Back leaves the role editor one level before dismissing Settings.
    if (modal?.id === 'settings-modal' && modal.querySelector('#role-modal:not([hidden])')) {
      consume(e);
      return this._leaveRoleEditor(true);
    }
    if (modal) return dismissModal(modal, e);
    // The other bundled layouts also restore their own popovers and DM drawer.
    if (top('#channel-actions-menu, html.dms-open, html[data-fc-pop]')) return;
    if (dismiss(trailing, e) || field?.closest?.('.edit-textarea') || dismiss(panels, e)) return;

    // Drafts and pop-outs keep the main channel in place while their input owns Escape.
    if (top('.edit-textarea, #voice-record-bar, .lp-size-menu') ||
        e.target?.closest?.('[data-habitat-focus], .fullscreen-call-toolbar')) return;
    // Habitat fork: leave the message list for the composer after any front surface has had Escape.
    if (field?.id === 'messages' || field?.matches?.('#messages > li[data-msg-id]')) {
      consume(e);
      document.getElementById('message-input')?.focus();
      return;
    }
    const thread = top('#thread-panel');
    if (thread) {
      // Habitat fork: keep drafts with their thread. A floating thread owns Escape only inside its panel.
      if (document.getElementById('thread-input')?.value.trim() ||
          (thread.classList.contains('pip') && !thread.contains(field))) return;
      consume(e);
      this._closeThread();
    } else if (this.currentChannel && top('#message-area') && !top('#dm-pip-panel, #pins-pip-panel')) {
      consume(e);
      this._jumpToLatest();
    }
  }, true);
},

_bindAppChrome() {
  // Habitat fork: rows containing other controls use the same jump on click and keyboard activation.
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.search-result-item, .pinned-item, .media-grid-item')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.target.click();
    }
  });
  // Habitat fork: rotation and window resizing can move an open menu beyond the new edge.
  window.addEventListener('resize', () => {
    for (const menu of document.querySelectorAll('#channel-ctx-menu, #dm-ctx-menu, #message-context-menu, #user-context-menu')) {
      if (menu.getClientRects().length) this._fitCtxMenu(menu, menu._anchorEl?.getBoundingClientRect() || menu.getBoundingClientRect());
    }
    const card = document.getElementById('profile-popup');
    if (card) this._positionProfilePopup(card);
  });
  // Right sidebar collapse toggle (persisted to localStorage)
  const sidebarToggle = document.getElementById('sidebar-toggle-btn');
  const rightSidebar = document.getElementById('right-sidebar');

  function applySidebarCollapsed(collapsed) {
    rightSidebar.classList.toggle('collapsed', collapsed);
    sidebarToggle.classList.toggle('is-collapsed', collapsed);
    sidebarToggle.textContent = collapsed ? '\u276E' : '\u276F'; // ❮ or ❯
    window._updateSbToggleRight?.();
  }
  // Exposed so the search panel can temporarily un-collapse the sidebar it
  // overlays, then restore the user's preference on close. (search-overhaul)
  this._applySidebarCollapsed = applySidebarCollapsed;

  // Default is expanded; only collapse if explicitly saved as '1'
  applySidebarCollapsed(localStorage.getItem('haven-sidebar-collapsed') === '1');

  sidebarToggle.addEventListener('click', () => {
    const collapsed = !rightSidebar.classList.contains('collapsed');
    applySidebarCollapsed(collapsed);
    localStorage.setItem('haven-sidebar-collapsed', collapsed ? '1' : '0');
  });

  // E2E lock menu dropdown toggle
  document.getElementById('e2e-menu-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const dd = document.getElementById('e2e-dropdown');
    dd.style.display = dd.style.display === 'none' ? 'block' : 'none';
    // With a short DM name it opened under the left sidebar.
    if (dd.style.display === 'block') keepInColumn(dd);
  });
  // Close dropdown on outside click
  document.addEventListener('click', event => {
    // Habitat fork: a profile's close button has already disappeared when its click reaches the page.
    if (event.target.closest?.('.profile-popup-close') && document.activeElement === document.body) {
      focusRowOpener(this._profilePopupAnchor);
    }
    const dd = document.getElementById('e2e-dropdown');
    if (dd) dd.style.display = 'none';
  });
  document.getElementById('e2e-dropdown')?.addEventListener('click', (e) => e.stopPropagation());

  // E2E verification code button (inside dropdown)
  document.getElementById('e2e-verify-btn')?.addEventListener('click', () => {
    document.getElementById('e2e-dropdown').style.display = 'none';
    this._requireE2E(() => this._showE2EVerification());
  });

  // E2E recover-from-backup button: re-fetches the server-side encrypted
  // backup and unwraps it with the user's password. Works even when the
  // local key is in ghost-state or IndexedDB is stale. Does NOT generate
  // new keys, so existing encrypted messages remain readable once recovered.
  document.getElementById('e2e-recover-btn')?.addEventListener('click', () => {
    document.getElementById('e2e-dropdown').style.display = 'none';
    this._recoverE2EFromBackup();
  });

  // E2E reset encryption keys button (inside dropdown)
  // Reset does NOT go through _requireE2E; it must work even when E2E
  // can't initialize (e.g. server backup can't be decrypted after password change).
  document.getElementById('e2e-reset-btn')?.addEventListener('click', () => {
    document.getElementById('e2e-dropdown').style.display = 'none';
    this._showE2EResetConfirmation();
  });

  // E2E password prompt modal handlers
  document.getElementById('e2e-pw-submit-btn')?.addEventListener('click', () => this._submitE2EPassword());
  document.getElementById('e2e-pw-cancel-btn')?.addEventListener('click', () => this._closeE2EPasswordModal());
  document.getElementById('e2e-pw-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') this._submitE2EPassword();
  });
  document.getElementById('e2e-password-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'e2e-password-modal') this._closeE2EPasswordModal();
  });

  // Rate limit tracking for E2E password prompt
  this._e2ePwAttempts = [];
  this._e2ePwLocked = false;
  this._e2ePwPendingAction = null;

  document.addEventListener('paste', () => { this._lastPasteAt = Date.now(); }, true);
  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    // Type-to-focus: start typing anywhere and the message box takes over.
    // No preventDefault, so the browser inserts the keystroke into the newly
    // focused textarea. Nothing is dropped.
    const pasteKey = (e.ctrlKey || e.metaKey) && !e.altKey && this._shortcutKey(e) === 'v';
    if ((pasteKey || e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) && !e.isComposing) {
      const ae = document.activeElement;
      const tag = ae?.tagName;
      const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable;
      // getClientRects().length is 0 for hidden elements, incl. fixed overlays
      const popupOpen = [...document.querySelectorAll(
        '.modal-overlay, #quick-switcher-overlay, #theme-popup, #search-container, .context-menu'
      )].some(el => el.getClientRects().length > 0);
      const msgInput = document.getElementById('message-input');
      const msgArea = document.getElementById('message-area');
      if (!editing && !popupOpen && this.currentChannel && msgInput && msgArea && msgArea.style.display !== 'none') {
        msgInput.focus();
      }
    }
    if (pasteKey && e.code !== 'KeyV' && !e.repeat && !e.isComposing) this._pasteIfKeyMissed();

    // AltGr arrives as Ctrl+Alt on Windows and types a character, and
    // Ctrl+Shift+letter belongs to the browser, so neither is a shortcut here.
    // Ctrl+F = search
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && this._shortcutKey(e) === 'f' && this.currentChannel) {
      e.preventDefault();
      const sc = document.getElementById('search-container');
      sc.style.display = 'flex';
      document.getElementById('search-input').focus();
    }
    // Ctrl+K = quick channel switcher
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && this._shortcutKey(e) === 'k') {
      e.preventDefault();
      this._openQuickSwitcher();
    }
    // Ctrl+E = toggle emoji picker (open/close)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && this._shortcutKey(e) === 'e' && this.currentChannel) {
      e.preventDefault();
      this._emojiPickerContext = 'main';
      this._aimEmojiAtComposer();
      this._toggleEmojiPicker();
    }
    // Alt+ArrowUp/Down = navigate channels
    if (e.altKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      this._navigateChannel(e.key === 'ArrowUp' ? -1 : 1);
    }
    // Alt+Shift+ArrowUp/Down = navigate to next/prev unread channel
    if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      this._navigateUnreadChannel(e.key === 'ArrowUp' ? -1 : 1);
    }
  });
  this._bindEscapeShortcuts();

  // Theme popup toggle
  document.getElementById('theme-popup-toggle')?.addEventListener('click', event => {
    const popup = document.getElementById('theme-popup');
    // Habitat fork: remember the opener before the gallery moves focus into its search field.
    if (popup.style.display === 'none') popup._opener = event.currentTarget;
    // Habitat fork: the gallery scrolls independently of the custom colour editor.
    popup.style.display = popup.style.display === 'none' ? 'flex' : 'none';
  });
  document.getElementById('theme-popup-close')?.addEventListener('click', () => {
    this._closeThemePopup(document.getElementById('theme-popup'));
  });

  // Logout
  document.getElementById('logout-btn').addEventListener('click', () => {
    if (this.voice && this.voice.inVoice) this.voice.leave();
    this._clearChannelCodeMap?.();
    localStorage.removeItem('haven_token');
    localStorage.removeItem('haven_user');
    localStorage.removeItem('haven_sync_key');
    // Habitat fork: private notes about other members and the last open
    // conversation belong to this account; on a shared browser they leave with it.
    try {
      const me = this.user?.id;
      for (const key of Object.keys(localStorage)) {
        if (me != null && (key.startsWith(`habitat_profile_note_${me}_`) || key === `habitat_last_conversation_${me}` || key === `habitat_recent_conversations_${me}`)) localStorage.removeItem(key);
      }
    } catch { /* storage blocked: nothing was saved */ }
    window.location.href = '/';
  });

  // Habitat fork: this client has no game launcher or game message bridge.
},

_bindMemberSearch() {
  // Member search in the right sidebar. Re-rendering the roster from the last
  // payload rather than asking the server keeps typing instant and costs the
  // server nothing.
  const userSearch = document.getElementById('user-search');
  const userSearchClear = document.getElementById('user-search-clear');
  const applyUserFilter = (value) => {
    this._userFilter = value;
    if (userSearchClear) userSearchClear.style.display = value ? '' : 'none';
    if (this._lastOnlineUsers) this._renderOnlineUsers(this._lastOnlineUsers);
  };
  userSearch?.addEventListener('input', (e) => applyUserFilter(e.target.value));
  userSearch?.addEventListener('keydown', (e) => {
    // Escape clears rather than just blurring, which is what the key does in
    // every other search box in the app.
    if (e.key === 'Escape' && userSearch.value) {
      e.stopPropagation();
      userSearch.value = '';
      applyUserFilter('');
    }
  });
  userSearchClear?.addEventListener('click', () => {
    if (userSearch) userSearch.value = '';
    applyUserFilter('');
    userSearch?.focus();
  });

  document.getElementById('open-invite-links-btn')?.addEventListener('click', e => {
    this._openInviteLinksModal(false, e.currentTarget);
  });
  document.getElementById('right-btn-invite-popout')?.addEventListener('click', e => {
    // Habitat fork: inviting someone opens directly on a shareable link.
    this._openInviteLinksModal(true, e.currentTarget);
  });
  document.getElementById('aml-view-invite-btn')?.addEventListener('click', e => {
    this._openInviteLinksModal(false, e.currentTarget);
  });
  document.getElementById('close-invite-links-btn')?.addEventListener('click', () => {
    const modal = document.getElementById('invite-links-modal');
    if (modal) this._closeSurfaceDialog(modal);
  });
  document.getElementById('invite-links-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) this._closeSurfaceDialog(e.currentTarget);
  });
},

_copyTextFallback(text, onCopied) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    onCopied?.();
  } catch { /* could not copy */ }
},

// ═══════════════════════════════════════════════════════
// SERVER BAR: multi-server with live status
// ═══════════════════════════════════════════════════════

/** (#5381) Lock down the UI for guest accounts:
 *  hide the DM pane + split handle, hide settings affordances that
 *  rely on password (E2E, recovery, etc.), and badge their nickname. */
_applyGuestMode() {
  if (!this.user || !this.user.isGuest) return;
  const dmPane = document.getElementById('dm-pane');
  if (dmPane) dmPane.style.display = 'none';
  const split = document.getElementById('sidebar-split-handle');
  if (split) split.style.display = 'none';
  const dmPip = document.getElementById('dm-pip-panel');
  if (dmPip) dmPip.style.display = 'none';
  document.body.classList.add('is-guest');
},

// ═══════════════════════════════════════════════════════
// IMAGE UPLOAD: button, paste, drag & drop
// ═══════════════════════════════════════════════════════

_setupImageUpload() {
  const fileInput = document.getElementById('file-input');
  const uploadBtn = document.getElementById('upload-btn');
  const messageArea = document.getElementById('message-area');

  uploadBtn.addEventListener('click', () => {
    if (!this.currentChannel) return this._showToast(t('toasts.select_channel_first'), 'error');
    fileInput.click();
  });

  // The picker, the clipboard and a drop can all hand over several files at
  // once; every one of them queues, up to the admin's cap. (#5561)
  fileInput.addEventListener('change', () => {
    if (!fileInput.files.length) return;
    this._queueComposerFiles(fileInput.files);
    fileInput.value = '';
  });

  // Paste from clipboard: images (incl. SVG) get queued for preview; non-image
  // files now also queue (#5417) rather than uploading on paste.
  document.getElementById('message-input').addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items || this._pasteIsLinkWithPreview(e)) return;
    const files = Array.from(items).filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    this._queueComposerFiles(files);
  });

  // Drag & drop: QUEUE instead of uploading immediately
  messageArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    // Habitat fork: show the actual destination only for a file the composer can queue.
    if (!Array.from(e.dataTransfer?.types || []).includes('Files') || !this.currentChannel) return;
    if (messageArea.classList.contains('drag-over') && messageArea.dataset.dropCode === this.currentChannel) return;
    messageArea.dataset.dropCode = this.currentChannel;
    const channel = this.channels.find(ch => ch.code === this.currentChannel);
    if (channel?.media_enabled === 0) return;
    messageArea.dataset.dropTarget = this._uploadTargetName(this.currentChannel);
    messageArea.dataset.dropLabel = t('habitat.uploads.drop');
    messageArea.classList.add('drag-over');
  });

  messageArea.addEventListener('dragleave', (e) => {
    if (messageArea.contains(e.relatedTarget)) return;
    messageArea.classList.remove('drag-over');
  });

  messageArea.addEventListener('drop', (e) => {
    e.preventDefault();
    messageArea.classList.remove('drag-over');
    this._queueComposerFiles(e.dataTransfer?.files);
  });
},

// Chrome and Edge's "Copy link" (and some share menus) put a preview picture
// on the clipboard next to the link, usually the site's logo, so pasting a
// YouTube link posted YouTube's logo ahead of it. When the copied text is a
// single link, the link is what was copied: it pastes as text and the picture
// is left out. Every composer that takes pasted files asks this first.
_pasteIsLinkWithPreview(e) {
  const text = (e.clipboardData?.getData('text/plain') || '').trim();
  return /^https?:\/\/\S+$/i.test(text);
},
_shortcutKey(e) {
  return /^[a-z]$/i.test(e.key || '') ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3).toLowerCase() : (e.key || '').toLowerCase();
},
_pasteIfKeyMissed() {
  const at = Date.now();
  setTimeout(() => {
    const el = document.activeElement;
    const typing = el && !el.readOnly && !el.disabled && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|email|tel|number)$/.test(el.type)));
    if (typing && (this._lastPasteAt || 0) < at) this._pasteFromClipboard(el);
  }, 150);
},
async _pasteFromClipboard(el) {
  const dt = new DataTransfer();
  try {
    for (const item of await navigator.clipboard.read()) for (const type of item.types) {
      const blob = await item.getType(type);
      if (type === 'text/plain') dt.setData(type, await blob.text());
      else if (type.startsWith('image/')) dt.items.add(new File([blob], `pasted.${type.slice(6).split('+')[0]}`, { type }));
    }
  } catch {
    // Reading pictures was refused or is not supported: fall back to the text.
    try { dt.setData('text/plain', await navigator.clipboard.readText()); } catch {
      // The browser will not hand over the clipboard, so there is nothing to paste.
      return;
    }
  }
  // The read can wait on a permission prompt; paste only where the key was pressed.
  if (document.activeElement !== el) return;
  const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  const text = dt.getData('text/plain');
  if (!ev.defaultPrevented && text) document.execCommand('insertText', false, text);
},

// ═══════════════════════════════════════════════════════
// COLLAPSIBLE SIDEBAR SECTIONS (Join / Create)
// ═══════════════════════════════════════════════════════

_setupCollapsibleSections() {
  const sections = [
    { toggle: 'join-section-toggle', arrow: 'join-section-arrow', body: 'join-section-body', key: 'haven_join_collapsed' },
    { toggle: 'create-section-toggle', arrow: 'create-section-arrow', body: 'create-section-body', key: 'haven_create_collapsed' },
  ];
  sections.forEach(({ toggle, arrow, body, key }) => {
    const toggleEl = document.getElementById(toggle);
    const arrowEl = document.getElementById(arrow);
    const bodyEl = document.getElementById(body);
    if (!toggleEl || !bodyEl) return;

    // Restore saved state (default = expanded)
    const saved = localStorage.getItem(key);
    if (saved === '1') {
      arrowEl?.classList.add('collapsed');
      bodyEl.classList.add('collapsed');
    }

    toggleEl.addEventListener('click', () => {
      const isCollapsed = bodyEl.classList.toggle('collapsed');
      arrowEl?.classList.toggle('collapsed', isCollapsed);
      localStorage.setItem(key, isCollapsed ? '1' : '0');
    });
  });
},

// Habitat fork: the same readable name identifies a drop or retry in channels and private conversations.
_uploadTargetName(code) {
  const channel = this.channels.find(ch => ch.code === code);
  if (channel?.is_group) return this._groupName(channel);
  if (channel?.dm_target) return '@' + this._getNickname(channel.dm_target.id, channel.dm_target.username);
  return channel?.name ? '#' + channel.name : code;
},

// Habitat fork: name the destination because a member can switch channels while a batch is uploading.
_askUploadRetry(file, target, error) {
  const progress = document.getElementById('upload-progress-bar');
  const row = document.createElement('div');
  row.className = 'habitat-upload-error';
  const reason = document.createElement('span');
  // Habitat fork: each retry and removal describes the file that failed.
  this._uploadErrorId = (this._uploadErrorId || 0) + 1;
  reason.id = 'upload-error-' + this._uploadErrorId;
  reason.setAttribute('role', 'alert');
  reason.textContent = [target, file.name, error?.message || t('toasts.upload_failed')].join(' · ');
  row.appendChild(reason);
  progress.before(row);
  return new Promise(resolve => {
    this._uploadRetryDismissals ||= new Set();
    const finish = retry => {
      this._uploadRetryDismissals.delete(dismiss);
      if (row.contains(document.activeElement)) document.getElementById('message-input')?.focus();
      row.remove();
      resolve(retry);
    };
    const dismiss = () => finish(false);
    this._uploadRetryDismissals.add(dismiss);
    for (const [label, retry] of [['history.retry', true], ['media.remove', false]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t(label);
      button.setAttribute('aria-describedby', reason.id);
      button.addEventListener('click', () => finish(retry), { once: true });
      row.appendChild(button);
    }
  });
},

// ── Upload with progress bar ───────────────────────────
// Every in-flight request is kept in _activeUploads so the bar's × can abort
// them. The general file queue fires its uploads without awaiting, so there
// can be several at once, hence a set, and hence hiding the bar only once
// the last one settles rather than whenever any single one does.
_uploadWithProgress(url, formData, file, code) {
  // Photos and videos have their location data removed on the server once
  // they arrive; the bar says so while that happens.
  const session = this.token;
  const media = [...formData.values()].find(v => v instanceof Blob && /^(image|video)\//.test(v.type));
  return new Promise((resolve, reject) => {
    const bar = document.getElementById('upload-progress-bar');
    const fill = document.getElementById('upload-progress-fill');
    const text = document.getElementById('upload-progress-text');
    // Habitat fork: expose the file and both phases of the existing progress meter.
    const meter = fill?.parentElement;
    meter?.setAttribute('role', 'progressbar');
    const setProgress = pct => {
      if (bar) bar.dataset.filename = file?.name || '';
      meter?.setAttribute('aria-label', file?.name || t('common.uploading'));
      if (fill) fill.style.width = pct + '%';
      meter?.setAttribute('aria-valuenow', String(pct));
    };
    if (bar) { bar.style.display = 'flex'; }
    setProgress(0);
    if (text) { text.textContent = t('common.uploading'); }

    if (!this._activeUploads) this._activeUploads = new Set();

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
    // Lets the server's "upload-processing" events find this bar.
    const uploadId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    xhr.setRequestHeader('X-Upload-Id', uploadId);
    if (!this._uploadProcessing) this._uploadProcessing = new Map();

    // Habitat fork: parallel files share a picker. Release it after the last upload settles.
    const picker = document.getElementById('upload-btn');
    const settle = () => {
      this._activeUploads.delete(xhr);
      if (!this._activeUploads.size && typeof HabitatForm !== 'undefined') HabitatForm.busy(picker, false);
      this._uploadProcessing.delete(uploadId);
      if (bar && this._activeUploads.size === 0) bar.style.display = 'none';
    };

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        setProgress(pct);
        if (text) text.textContent = `${pct}%`;
      }
    });

    // Sent in full: a photo or video now has its location data removed. The
    // bar starts over for that and follows the server's progress on videos;
    // photos take a moment, so they only change the label.
    xhr.upload.addEventListener('load', () => {
      if (!media) return;
      if (text) text.textContent = t('common.removing_location');
      if (/^video\//.test(media.type)) setProgress(0);
      this._uploadProcessing.set(uploadId, (percent) => {
        setProgress(percent);
        if (text) text.textContent = `${t('common.removing_location')} ${percent}%`;
      });
    });

    xhr.addEventListener('load', () => {
      settle();
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new Error(t('toasts.invalid_json_response'))); }
      } else {
        let errMsg = t('toasts.upload_failed_status', { status: xhr.status });
        const privacyToasts = {
          PRIVACY_GPS_REMAINS: 'toasts.privacy_gps_remains',
          PRIVACY_FAILED: 'toasts.privacy_failed',
        };
        try {
          const d = JSON.parse(xhr.responseText);
          errMsg = privacyToasts[d.code] ? t(privacyToasts[d.code]) : (d.error || errMsg);
        } catch { /* no JSON error body: keep the status message */ }
        reject(new Error(errMsg));
      }
    });

    xhr.addEventListener('error', () => {
      settle();
      reject(new Error(t('toasts.upload_connection_failed')));
    });

    xhr.addEventListener('abort', () => {
      settle();
      // Flagged so the callers can skip their own "upload failed" toast:
      // cancelling on purpose isn't an error, and the cancel already toasts.
      const err = new Error(t('toasts.upload_cancelled'));
      err.aborted = true;
      reject(err);
    });

    this._activeUploads.add(xhr);
    // Habitat fork: an upload still goes out when the form helper failed to load.
    if (typeof HabitatForm !== 'undefined') HabitatForm.busy(picker, true);
    try { xhr.send(formData); } catch (error) { settle(); reject(error); }
  }).catch(async error => {
    // Habitat fork: retry only the failed transfer. The pending send still owns its caption, channel and ciphertext.
    if (error.aborted || !file || !code) throw error;
    if (this.token === session && await this._askUploadRetry(file, this._uploadTargetName(code), error) && this.token === session) {
      return this._uploadWithProgress(url, formData, file, code);
    }
    throw Object.assign(new Error(t('toasts.upload_cancelled')), { aborted: true });
  });
},

// The × on the progress bar. Aborts everything currently in flight and tells
// the queue loops to stop, since cancelling one file out of a batch and then
// watching the rest go up anyway isn't what the button looks like it does.
_cancelUploads() {
  const active = this._activeUploads ? [...this._activeUploads] : [];
  if (active.length === 0) return;
  this._uploadsCancelled = true;
  // Habitat fork: cancel also releases any batches waiting for a retry choice.
  this._uploadRetryDismissals?.forEach(dismiss => dismiss());
  active.forEach(xhr => { try { xhr.abort(); } catch { /* already settled */ } });
  this._showToast(t('toasts.upload_cancelled'), 'info');
},

// Intercept clicks on concealed media. Returns true when the click was
// consumed (so the caller skips opening the lightbox):
//  - a "hidden image" placeholder → reveal the image in place
//  - an unrevealed spoiler image → reveal it (next click opens the lightbox)
_maybeRevealConcealed(e) {
  const ph = e.target.closest && e.target.closest('.hidden-image');
  if (ph) { this._revealHiddenImage(ph); return true; }
  const sp = e.target.closest && e.target.closest('.spoiler-media');
  if (sp && !sp.classList.contains('revealed')) {
    sp.classList.add('revealed');
    return true;
  }
  // Spoilered link embed (the link was wrapped in ||spoiler||) → reveal the
  // card in place; blurred children have pointer-events disabled, so the
  // click lands on the card and this consumes it before the embed's own
  // controls or link fire.
  const lp = e.target.closest && e.target.closest('.link-preview.lp-spoiler');
  if (lp && !lp.classList.contains('revealed')) {
    lp.classList.add('revealed');
    return true;
  }
  return false;
},

async _uploadImage(file, targetCode, bundled = false, personaPrefix = '', spoiler = false, opts = {}) {
  if (!this.currentChannel && !targetCode) return;
  // The queue stores the per-image spoiler choice on the File object itself.
  if (!spoiler && file && file._spoiler) spoiler = true;
  // Capture the target channel NOW (before any await) so a mid-upload channel
  // switch doesn't send the image to the wrong channel.
  const targetChannel = targetCode || this.currentChannel;
  // Queued images may be uploaded after _sendMessage has cleared the composer
  // and reply state. In that case use the reply id captured by the queue flush.
  const replyTo = Object.prototype.hasOwnProperty.call(opts, 'replyTo')
    ? opts.replyTo
    : ((targetChannel === this.currentChannel && this.replyingTo) ? this.replyingTo.id : null);
  const _maxMb = this._uploadCapMb();
  if (file.size > _maxMb * 1024 * 1024) {
    return this._showToast(t('toasts.image_too_large', { max: _maxMb }), 'error');
  }

  // Detect E2E DM: encrypt file bytes before uploading
  // A DM picture that can't be encrypted goes up only if the sender agrees.
  const ch = this.channels.find(c => c.code === targetChannel);
  const isDm = ch && ch.is_dm && (ch.dm_target || ch.is_group);
  const gate = isDm ? await this._dmSendGate(targetChannel) : { partner: null };
  if (!gate) { this._uploadsCancelled = true; return; }
  const partner = gate.partner;

  if (partner) {
    // E2E path: encrypt file → upload as opaque blob → send encrypted text marker
    try {
      const arrayBuffer = await file.arrayBuffer();
      const encrypted = await this._e2eEncryptBytes(partner, arrayBuffer);
      const blob = new Blob([encrypted], { type: 'application/octet-stream' });
      const formData = new FormData();
      formData.append('scope', 'dm');
      formData.append('file', blob, 'e2e-image.enc');
      const data = await this._uploadWithProgress('/api/upload-file', formData, file, targetChannel);
      const mime = file.type || 'image/png';
      const marker = `${spoiler ? 'spoiler-img:' : ''}e2e-img:${mime}:${data.url}`;
      const encryptedText = await this._e2eEncryptText(partner, marker);
      this.socket.emit('send-message', {
        code: targetChannel,
        content: encryptedText,
        encrypted: true,
        // So deleting the message removes the file too (#5699).
        files: [data.url],
        replyTo,
        ...(bundled && { bundled: true })
      });
      this.notifications.play('sent');
    } catch (err) {
      if (err?.aborted) return;
      console.error('[E2E] Image encryption failed:', err);
      const detail = err?.message ? ` (${err.message})` : '';
      this._showToast(`${t('toasts.encrypted_image_failed')}${detail}`, 'error');
    }
    return;
  }

  try {
    // SVG must use /api/upload-file (the raster-only /api/upload rejects it)
    let data;
    const uploadScope = isDm ? 'dm' : 'channel';
    if (file.type === 'image/svg+xml') {
      const fd = new FormData();
      fd.append('scope', uploadScope);
      fd.append('file', file);
      data = await this._uploadWithProgress('/api/upload-file', fd, file, targetChannel);
    } else {
      const formData = new FormData();
      formData.append('scope', uploadScope);
      formData.append('image', file);
      data = await this._uploadWithProgress('/api/upload', formData, file, targetChannel);
    }

    // Send the image URL as a message to the channel that was active at upload time.
    // Prepend persona prefix if this image is bundled with a persona text message.
    const line = personaPrefix + (spoiler ? 'spoiler-img:' : '') + data.url;
    // A forum topic sent with text collects its picture lines and goes out as
    // one message instead (#5653).
    if (opts.returnContent) return line;
    this.socket.emit('send-message', {
      code: targetChannel,
      content: line,
      isImage: true,
      replyTo,
      ...(opts.ferryDiscordUserId && { ferryDiscordUserId: opts.ferryDiscordUserId }),
      ...(bundled && { bundled: true }),
      ...this._destructField(file && file._destructAt),
      ...(file && file._tags && file._tags.length ? { attachmentTags: file._tags } : {})
    });
    if (file && file._tags && file._tags.length) this._recordFrequentTags(file._tags);
    this.notifications.play('sent');
  } catch (err) {
    if (err?.aborted) return;
    this._showToast(err.message || t('toasts.upload_failed'), 'error');
  }
},

// ═══════════════════════════════════════════════════════
// ── General File Upload ───────────────────────────────
// ═══════════════════════════════════════════════════════

_setupFileUpload() {
  // Merged into upload-btn, no separate file button needed.
  // The unified upload button opens a file picker that accepts all types;
  // images are queued (with preview), other files upload immediately.
},

_handleFileUpload(input) {
  if (!input.files.length || !this.currentChannel) return;
  const file = input.files[0];
  this._uploadGeneralFile(file);
  input.value = '';
},

/** Upload any file via /api/upload-file (used by drag & drop, paste, and 📎 button) */
_uploadGeneralFile(file, targetCode, { prefix = '', ferryDiscordUserId = null } = {}) {
  const code = targetCode || this.currentChannel;
  if (!code) return this._showToast(t('media.select_channel_first'), 'error');
  // Block media uploads if disabled in this channel
  const _ugCh = this.channels.find(c => c.code === code);
  if (_ugCh && _ugCh.media_enabled === 0) {
    return this._showToast(t('media.uploads_disabled'), 'error');
  }
  const maxMb = this._uploadCapMb();
  if (file.size > maxMb * 1024 * 1024) {
    this._showToast(t('media.file_too_large', { maxMb }), 'error');
    return;
  }

  // E2E DM path (#5310, #5308): if this channel is an E2E DM, encrypt the
  // file bytes before upload and send the metadata as an encrypted text
  // message. Without this, drag-drop / 📎 / paste / PiP-paste of any non-image
  // file (and any image pasted into the PiP) lands plaintext on the server
  // filesystem, defeating the DM's E2E guarantee.
  this._maybeUploadEncryptedDmFile(file, code, _ugCh).then(handled => {
    if (handled) return;

    const formData = new FormData();
    // Tells the server which column this lands in on the admin storage
    // report. It only ever splits this uploader's own total. (#5521)
    formData.append('scope', _ugCh && _ugCh.is_dm ? 'dm' : 'channel');
    formData.append('file', file);
    this._uploadWithProgress('/api/upload-file', formData, file, code)
    .then(data => {
      if (data.error) {
        this._showToast(data.error, 'error');
        return;
      }
      // Send as a message with file attachment format
      const sizeStr = this._formatFileSize(data.fileSize);
      let content;
      if (data.isImage) {
        content = data.url; // images render inline already
      } else {
        // Use a special file attachment format: [file:name](url|size)
        content = `${this._spoilerMarkFor(file)}[file:${data.originalName}](${data.url}|${sizeStr})`;
      }
      this.socket.emit('send-message', {
        code,
        content: prefix + content,
        ...(ferryDiscordUserId && { ferryDiscordUserId }),
        replyTo: (code === this.currentChannel && this.replyingTo) ? this.replyingTo.id : null,
        ...(file && file._tags && file._tags.length ? { attachmentTags: file._tags } : {}),
        ...this._destructField(file && file._destructAt)
      });
      if (file && file._tags && file._tags.length) this._recordFrequentTags(file._tags);
      this.notifications.play('sent');
      if (code === this.currentChannel) this._clearReply();
    })
    .catch(err => {
      if (err?.aborted) return;
      this._showToast(err.message || t('settings.admin.upload_failed'), 'error');
    });
  });
},

/**
 * If `code` is an E2E DM and the partner key is available, encrypt `file`,
 * upload as an opaque blob, then send the metadata as an encrypted
 * `e2e-file:{json}` text message. Returns true if handled (sent, or the
 * sender backed out of sending it unencrypted), false when the caller should
 * upload it as it is. (#5310, #5308)
 */
async _maybeUploadEncryptedDmFile(file, code, ch) {
  if (!ch || !ch.is_dm || !(ch.dm_target || ch.is_group)) return false;
  if (this._refuseBlockedUploadType(file)) return true;
  const gate = await this._dmSendGate(code);
  if (!gate) return true;
  const partner = gate.partner;
  if (!partner) return false;
  try {
    const arrayBuffer = await file.arrayBuffer();
    const encrypted = await this._e2eEncryptBytes(partner, arrayBuffer);
    const blob = new Blob([encrypted], { type: 'application/octet-stream' });
    const formData = new FormData();
    formData.append('scope', 'dm');
    formData.append('file', blob, 'e2e-file.enc');
    const data = await this._uploadWithProgress('/api/upload-file', formData, file, code);
    if (!data || !data.url) {
      this._showToast(t('toasts.encrypted_image_failed'), 'error');
      return true;
    }
    const meta = JSON.stringify({
      mime: file.type || 'application/octet-stream',
      size: file.size,
      url: data.url,
      name: file.name || 'file'
    });
    // Images (including SVG) use e2e-img: so they render inline (#5309)
    const isImage = (file.type || '').startsWith('image/');
    const marker = isImage
      ? `e2e-img:${file.type || 'image/png'}:${data.url}`
      : `e2e-file:${meta}`;
    const encryptedText = await this._e2eEncryptText(partner, marker);
    this.socket.emit('send-message', {
      code,
      content: encryptedText,
      encrypted: true,
      // The server cannot see this inside the encrypted text; naming it lets
      // deleting the message remove the file too (#5699).
      files: [data.url],
      replyTo: (code === this.currentChannel && this.replyingTo) ? this.replyingTo.id : null
    });
    this.notifications.play('sent');
    if (code === this.currentChannel) this._clearReply();
    return true;
  } catch (err) {
    if (err?.aborted) return true;
    console.error('[E2E] File encryption failed:', err);
    const _detail = err?.message ? ` (${err.message})` : '';
    this._showToast(`${t('toasts.encrypted_image_failed')}${_detail}`, 'error');
    return true;
  }
},

_formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
},

// ═══════════════════════════════════════════════════════
// ── Resizable Sidebars ─────────────────────────────────

_setupResizableSidebars() {
  bindSidebarResize('sidebar-resize-handle', 'haven_sidebar_width', 'left');
  bindSidebarResize('right-sidebar-resize-handle', 'haven_right_sidebar_width', 'right');
  bindSidebarResize('sb-sidebar-resize-handle', 'haven_sb_sidebar_width', 'right');

  // Sidebar split handle (channels/DM divider)
  const splitHandle = document.getElementById('sidebar-split-handle');
  const splitContainer = document.getElementById('sidebar-split');
  const channelsPane = document.getElementById('channels-pane');
  const dmPane = document.getElementById('dm-pane');
  if (splitHandle && splitContainer && channelsPane && dmPane) {
    const savedRatio = localStorage.getItem('haven_sidebar_split_ratio');
    if (savedRatio) {
      channelsPane.style.flex = `${savedRatio} 1 0`;
      dmPane.style.flex = `${1 - parseFloat(savedRatio)} 1 0`;
    }

    let dragging = false;
    splitHandle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      splitHandle.classList.add('dragging');
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const rect = splitContainer.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const total = rect.height;
      let ratio = y / total;
      ratio = Math.max(0.05, Math.min(0.95, ratio));
      channelsPane.style.flex = `${ratio} 1 0`;
      dmPane.style.flex = `${1 - ratio} 1 0`;
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      splitHandle.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      const chFlex = parseFloat(channelsPane.style.flex) || 0.6;
      localStorage.setItem('haven_sidebar_split_ratio', chFlex);
    });
  }
},

// Habitat fork: upstream credit lives in Settings and needs no donor list.
};
