// Sounds: notification sounds and their settings, the soundboard (sidebar,
// pop-out and hotkeys), uploading sounds, and assigning sounds to events.

export default {

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SOUND MANAGER (Full Popout: Admin + User)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

_setupSoundManagement() {
  this.customSounds = [];
  this._soundHotkeys = JSON.parse(localStorage.getItem('haven_sound_hotkeys') || '{}'); // { hotkey: soundName }
  this._recordingHotkeyFor = null; // soundName currently recording hotkey
  this._soundCooldowns = {};       // hotkey

  this._soundPrefs = {}; // { soundName: { hidden, customOrder } }
  // Habitat fork: favorites are private to this account on this browser, alongside the saved grid order.
  this._favoriteSounds = new Set();
  this._favoriteSoundsKey = 'habitat_sound_favorites_' + this.user?.id;
  try { this._favoriteSounds = new Set(JSON.parse(localStorage.getItem(this._favoriteSoundsKey) || '[]')); } catch {}
  this._playingSounds = new Map();
  this._showHiddenSounds = false;
  this._soundboardSidebarMode = localStorage.getItem('haven_soundboard_sidebar_mode') === 'true';
  this._soundboardListMode = localStorage.getItem('haven_soundboard_list_mode') === 'true';
  this._loadUserSoundPrefs();

  // Open from admin "Manage Sounds" button
  const openBtn = document.getElementById('open-sound-manager-btn');
  if (openBtn) {
    openBtn.addEventListener('click', e => this._openSoundModal('manage', e.currentTarget));
  }
  // Open from user "Sound Manager" button
  const openUserBtn = document.getElementById('open-sound-manager-user-btn');
  if (openUserBtn) {
    openUserBtn.addEventListener('click', e => this._openSoundModal('soundboard', e.currentTarget));
  }

  // Close sound modal
  document.getElementById('close-sound-modal-btn')?.addEventListener('click', () => {
    this._closeSurfaceDialog(document.getElementById('sound-modal'));
  });
  document.getElementById('sound-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) this._closeSurfaceDialog(e.currentTarget);
  });

  // Close soundboard sidebar panel (no longer needed, toggle btn handles this)

  // Soundboard sidebar toggle button
  document.getElementById('sb-sidebar-toggle-btn')?.addEventListener('click', () => {
    this._toggleSoundboardSidebar();
  });

  // Habitat fork: the shared sidebar resize handler applies the soundboard width when the drag ends.

  // Tab switching
  document.querySelectorAll('.sound-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.sound-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.sound-tab-content').forEach(c => c.classList.remove('active'));
      tab.classList.add('active');
      const target = document.getElementById(`sound-tab-${tab.dataset.tab}`);
      if (target) target.classList.add('active');
    });
  });

  // Upload button (admin)
  const uploadBtn = document.getElementById('sound-upload-btn');
  const fileInput = document.getElementById('sound-file-input');
  const nameInput = document.getElementById('sound-name-input');
  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', async () => {
      // Habitat fork: keep upload errors at the field that needs attention.
      const file = fileInput.files[0];
      const name = nameInput ? nameInput.value.trim() : '';
      if (!file) return HabitatForm.invalid(fileInput, t('media_runtime.sound.select_file'));
      if (!name) return HabitatForm.invalid(nameInput, t('media_runtime.sound.enter_name'));
      const maxSoundKb = parseInt(this.serverSettings?.max_sound_kb) || 1024;
      if (file.size > maxSoundKb * 1024) return HabitatForm.invalid(fileInput, t('media_runtime.sound.too_large', { max: maxSoundKb >= 1024 ? (maxSoundKb / 1024) + ' MB' : maxSoundKb + ' KB' }));

      HabitatForm.clear(fileInput);
      const formData = new FormData();
      formData.append('sound', file);
      formData.append('name', name);

      try {
        this._showToast(t('media_runtime.sound.uploading'), 'info');
        const res = await fetch('/api/upload-sound', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${this.token}` },
          body: formData
        });
        if (!res.ok) {
          let errMsg = t('toasts.upload_failed_status', { status: res.status });
          try { const d = await res.json(); errMsg = d.error || errMsg; } catch { /* no JSON error body: keep the status message */ }
          return HabitatForm.invalid(fileInput, errMsg);
        }
        this._showToast(t('media_runtime.sound.uploaded', { name }), 'success');
        fileInput.value = '';
        nameInput.value = '';
        this._loadCustomSounds();
      } catch {
        this._showToast(t('toasts.upload_failed'), 'error');
      }
    });
  }

  
  // Show/hide hidden sounds toggle
  const showHiddenCheckbox = document.getElementById('soundboard-show-hidden');
  if (showHiddenCheckbox) {
    showHiddenCheckbox.addEventListener('change', (e) => {
      this._showHiddenSounds = e.target.checked;
      this._renderSoundboard(
        this._soundboardPip
          ? (document.getElementById('sb-pip-search')?.value?.trim() || '')
          : (document.getElementById('soundboard-search')?.value?.trim() || '')
      );
    });
  }

  // List view mode toggle (popup/pip grid layout, separate from sidebar mode)
  const listModeCheckbox = document.getElementById('soundboard-list-mode');
  if (listModeCheckbox) {
    listModeCheckbox.checked = this._soundboardListMode;
    listModeCheckbox.addEventListener('change', (e) => {
      this._soundboardListMode = e.target.checked;
      localStorage.setItem('haven_soundboard_list_mode', this._soundboardListMode ? 'true' : 'false');
      this._renderSoundboard(
        this._soundboardPip
          ? (document.getElementById('sb-pip-search')?.value?.trim() || '')
          : (document.getElementById('soundboard-search')?.value?.trim() || '')
      );
    });
  }

  // Sidebar layout toggle: closes the popup and opens the sidebar panel
  const _applySoundboardSidebarMode = (val) => {
    this._soundboardSidebarMode = val;
    localStorage.setItem('haven_soundboard_sidebar_mode', val ? 'true' : 'false');
    const panel = document.getElementById('sb-sidebar-panel');
    const toggleBtn = document.getElementById('sb-sidebar-toggle-btn');
    if (val) {
      // Close modal/pip, open sidebar panel
      this._closeSurfaceDialog(document.getElementById('sound-modal'));
      if (panel) {
        panel.classList.remove('sb-hidden');
        this._renderSoundboardSidebar();
        const search = document.getElementById('sb-sidebar-search');
        if (search && !search._sbListenerAttached) {
          search._sbListenerAttached = true;
          search.addEventListener('input', () => this._renderSoundboardSidebar(search.value.trim()));
        }
      }
      if (toggleBtn) { toggleBtn.style.display = ''; this._setSbToggleArrow(toggleBtn, true); }
      window._updateSbToggleRight?.();
    } else {
      // Hide sidebar panel and toggle button
      if (panel) panel.classList.add('sb-hidden');
      if (toggleBtn) toggleBtn.style.display = 'none';
      window._updateSbToggleRight?.();
    }
  };
  // Habitat fork: keep the docking switch reachable on the soundboard in either mode.
  const dock = document.getElementById('soundboard-sidebar-mode');
  if (dock) {
    const label = dock.closest('label');
    const popupControls = label.parentElement;
    const sidebarSearch = document.getElementById('sb-sidebar-search');
    const placeSwitch = () => {
      if (dock.checked && sidebarSearch) sidebarSearch.before(label);
      else popupControls.append(label);
    };
    dock.checked = this._soundboardSidebarMode;
    placeSwitch();
    dock.addEventListener('change', () => {
      _applySoundboardSidebarMode(dock.checked);
      placeSwitch();
      if (!dock.checked && this.voice?.inVoice) this._openSoundModal('soundboard');
    });
  }

  // Init: show toggle button when sidebar mode is enabled, but keep panel CLOSED until user clicks
  {
    const panel = document.getElementById('sb-sidebar-panel');
    const toggleBtn = document.getElementById('sb-sidebar-toggle-btn');
    // Always start with panel hidden; user must click to open it
    if (panel) panel.classList.add('sb-hidden');
    if (toggleBtn) {
      // Show the toggle arrow button if sidebar mode is on
      if (this._soundboardSidebarMode) {
        toggleBtn.style.display = '';
        this._setSbToggleArrow(toggleBtn, false);
      } else {
        toggleBtn.style.display = 'none';
      }
    }
    // Clear any stale hidden state
    localStorage.removeItem('haven_sb_sidebar_hidden');
    // Define the helper now (app-ui and app-admin will also call it).
    // Layout is: ... | main | sb-panel | right-sidebar (voice/users)
    // - Voice/users toggle btn sits at the LEFT edge of right-sidebar (right:width-of-voice when open, right:0 when collapsed).
    // - Soundboard toggle btn sits at the LEFT edge of sb-panel, which is also offset by voice width.
    // Both buttons are staggered vertically in CSS so they never visually collide when both end up at right:0.
    window._updateSbToggleRight = () => {
      const sbPanel    = document.getElementById('sb-sidebar-panel');
      const rightSb    = document.getElementById('right-sidebar');
      const voiceBtn   = document.getElementById('sidebar-toggle-btn');
      const sbBtn      = document.getElementById('sb-sidebar-toggle-btn');
      const sbOpen     = sbPanel && !sbPanel.classList.contains('sb-hidden');
      // Below 900px the voice/users panel stops being a column in the row and
      // becomes a fixed overlay driven by the Members button. It still reports
      // its full width, so counting it pushed this button a panel's width in
      // from the edge and left it sitting alone in the message area, open or
      // closed. Out of flow means it takes no horizontal space. (#5534)
      const voiceInFlow = rightSb && !['fixed', 'absolute'].includes(getComputedStyle(rightSb).position);
      const voiceOpen  = voiceInFlow && !rightSb.classList.contains('collapsed');

      // Habitat fork: follow the rendered edges, including flex shrink, in the same frame.
      const voiceWidth = voiceOpen ? rightSb.offsetWidth : 0;
      const sbWidth = sbOpen ? sbPanel.offsetWidth : 0;
      if (voiceBtn) voiceBtn.style.right = voiceWidth + 'px';
      if (sbBtn) {
        sbBtn.style.right = (voiceWidth + sbWidth) + 'px';
        sbBtn.style.top = sbOpen ? '72px' : '114px';
      }
    };
    window._updateSbToggleRight();

    // The button's position is an inline `right` written by the code above, so
    // it only stays correct while something calls it. It was called on the
    // toggles and on a resize-handle drag, but nothing else, so any other
    // change to the panel's real width left the button behind, sitting away
    // from the panel edge with a gap. Resizing the window is the obvious one:
    // the panel is a flex item that shrinks before its requested width, and no
    // resize listener ever re-placed the button.
    //
    // Watching the panels themselves catches every cause rather than the two
    // that were wired up: window resize, flex-shrink, the interface zoom
    // changing rem sizes, and a stream or soundboard opening and reflowing the
    // row. The observer only reads the panels and writes to the buttons, so it
    // cannot retrigger itself.
    if (!window._sbToggleResizeObserver && typeof ResizeObserver === 'function') {
      window._sbToggleResizeObserver = new ResizeObserver(() => {
        window._updateSbToggleRight?.();
      });
      for (const id of ['right-sidebar', 'sb-sidebar-panel']) {
        const el = document.getElementById(id);
        if (el) window._sbToggleResizeObserver.observe(el);
      }
    }
  }


  // Habitat fork: send panel adjustments through the original master slider and its persistence handler.
  const level = document.getElementById('sb-panel-volume');
  const master = document.getElementById('soundboard-master-volume');
  if (level && master) {
    const sync = () => { level.value = master.value; level.nextElementSibling.value = master.value + '%'; };
    master.addEventListener('input', sync);
    level.addEventListener('input', () => { master.value = level.value; master.dispatchEvent(new Event('input')); });
  }

  // Soundboard search
  const searchInput = document.getElementById('soundboard-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => this._renderSoundboard(searchInput.value.trim()));
  }

  // Soundboard popout button
  document.getElementById('soundboard-popout-btn')?.addEventListener('click', () => this._popOutSoundboard());

  // Global hotkey listener
  document.addEventListener('keydown', (e) => {
    // Ignore key-repeat events (holding a key down)
    if (e.repeat || e.defaultPrevented) return;

    // If recording a hotkey for a sound, wait for a non-modifier key
    if (this._recordingHotkeyFor) {
      // Let modifier-only presses pass so the user can build combos
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      const hk = this._buildHotkeyString(e);
      if (hk === 'Escape') {
        this._recordingHotkeyFor = null;
        this._renderSoundboardSidebar();
        this._renderSoundboard();
        return;
      }
      // Remove any old binding with same hotkey
      Object.keys(this._soundHotkeys).forEach(k => {
        if (this._soundHotkeys[k] === this._recordingHotkeyFor) delete this._soundHotkeys[k];
      });
      this._soundHotkeys[hk] = this._recordingHotkeyFor;
      localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
      this._showToast(t('media_runtime.sound.hotkey_set', { hotkey: hk, name: this._recordingHotkeyFor }), 'success');
      this._recordingHotkeyFor = null;
      this._renderSoundboardSidebar();
      this._renderSoundboard();
      return;
    }
    // Habitat fork: a focused tile action keeps its native Enter and Space activation.
    if (['Enter', ' '].includes(e.key) && e.target.closest?.('.soundboard-btn button')) return;
    // Check if a bound hotkey was pressed (only when not typing in inputs)
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const hk = this._buildHotkeyString(e);
    const soundName = this._soundHotkeys[hk];
    if (soundName && this.customSounds) {
      // Cooldown: prevent rapid re-trigger (300ms minimum between plays)
      const now = Date.now();
      if (this._soundCooldowns[hk] && now - this._soundCooldowns[hk] < 300) return;
      this._soundCooldowns[hk] = now;
      const s = this.customSounds.find(cs => cs.name === soundName);
      if (s) {
        e.preventDefault();
        this._playSoundFile(s.url);
      }
    }
  });

  // Load custom sounds on init
  this._loadCustomSounds();
},

_buildHotkeyString(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) parts.push(key);
  return parts.join('+');
},

_openSoundModal(tab = 'soundboard', opener) {
  const modal = document.getElementById('sound-modal');
  if (!modal) return;
  // If the soundboard is already popped out AND the caller wants the soundboard
  // tab, bring the PiP into focus instead of reopening the modal. For 'assign'
  // and 'manage' tabs we still open the modal; the popout only holds the
  // soundboard view, so other tabs would otherwise be unreachable while
  // popped out (#5419, including the admin Custom Sounds button which goes
  // through this path with tab='manage').
  if (this._soundboardPip && tab === 'soundboard') {
    this._soundboardPip.style.zIndex = '10001';
    setTimeout(() => { if (this._soundboardPip) this._soundboardPip.style.zIndex = '10000'; }, 400);
    return;
  }
  // In sidebar mode, open the sidebar panel instead of the modal (for the soundboard tab)
  if (this._soundboardSidebarMode && tab === 'soundboard') {
    this._toggleSoundboardSidebar();
    return;
  }
  // Habitat fork: show the current server limit each time the manager opens.
  const limit = document.getElementById('sound-file-limit');
  if (limit) limit.textContent = t('habitat.library.limit', { max: parseInt(this.serverSettings?.max_sound_kb) || 1024 });
  // Show admin tab only if user is admin or has manage_soundboard permission
  const adminTab = modal.querySelector('.sound-tab-admin');
  if (adminTab) adminTab.style.display = (this.user?.is_admin || this._hasPerm('manage_soundboard')) ? '' : 'none';
  // Activate requested tab
  modal.querySelectorAll('.sound-tab').forEach(t => t.classList.remove('active'));
  modal.querySelectorAll('.sound-tab-content').forEach(c => c.classList.remove('active'));
  const tabBtn = modal.querySelector(`.sound-tab[data-tab="${tab}"]`);
  const tabContent = document.getElementById(`sound-tab-${tab}`);
  if (tabBtn) tabBtn.classList.add('active');
  if (tabContent) tabContent.classList.add('active');
  // Habitat fork: remember the control behind the soundboard through every close path.
  this._openSurfaceDialog(modal, opener);
  // Habitat fork: keep the popout drawing and restore the current volume and search when reopening.
  const level = document.getElementById('sb-panel-volume');
  level.value = document.getElementById('soundboard-master-volume').value;
  level.nextElementSibling.value = level.value + '%';
  const focus = tab === 'soundboard' && !matchMedia('(pointer: coarse)').matches
    ? document.getElementById('soundboard-search') : tabBtn;
  requestAnimationFrame(() => { if (modal.style.display === 'flex') focus?.focus(); });
  this._renderSoundboard();
  this._renderAssignTab();
},

_closeSoundboardForVoiceLeave() {
  // Called from _leaveVoice. The soundboard is gated to voice-only use,
  // so when the user leaves voice we close any open soundboard surface:
  // sidebar panel, modal, or popped-out PiP.
  const panel = document.getElementById('sb-sidebar-panel');
  if (panel && !panel.classList.contains('sb-hidden')) {
    this._toggleSoundboardSidebar();
  }
  const modal = document.getElementById('sound-modal');
  if (modal && modal.style.display && modal.style.display !== 'none') {
    this._closeSurfaceDialog(modal);
  }
  if (this._soundboardPip) {
    this._popInSoundboard(false);
  }
},

// Both dock handles sit on the right edge with their panel to the right, so
// the arrow shows which way that panel moves when clicked: an open panel will
// slide right and shut, a closed one will slide left and open. The members
// handle already read that way and the soundboard one was doing the opposite,
// which looked backwards sitting directly under it. (#5534)
_setSbToggleArrow(btn, open) {
  if (!btn) return;
  (btn.querySelector('.sb-toggle-arrow') || btn).textContent = open ? '\u276F' : '\u276E';
},

_toggleSoundboardSidebar() {
  const panel = document.getElementById('sb-sidebar-panel');
  const btn = document.getElementById('sb-sidebar-toggle-btn');
  if (!panel) return;
  const isNowHidden = !panel.classList.contains('sb-hidden');
  panel.classList.toggle('sb-hidden', isNowHidden);
  localStorage.setItem('haven_sb_sidebar_hidden', isNowHidden ? '1' : '0');
  this._setSbToggleArrow(btn, !isNowHidden);
  if (!isNowHidden) {
    this._renderSoundboardSidebar();
    const search = document.getElementById('sb-sidebar-search');
    if (search && !search._sbListenerAttached) {
      search._sbListenerAttached = true;
      search.addEventListener('input', () => this._renderSoundboardSidebar(search.value.trim()));
    }
  }
  window._updateSbToggleRight?.();
},

// Hotkey chip with its clear control, or the "Set hotkey" link. Shared by the
// Sound Manager grid/list, the pop-out and the sidebar list, so every layout
// can bind and unbind a key (the sidebar used to render a read-only chip).
_sbHotkeyControlsHtml(name, hk) {
  const n = this._escapeHtml(name);
  return hk
    ? `<span class="sb-hotkey-row">
         <span class="sb-hotkey">${this._escapeHtml(hk)}</span>
         <button type="button" class="sb-hotkey-clear" data-sound="${n}" aria-label="${t('media_runtime.sound.remove_hotkey')}" title="${t('media_runtime.sound.remove_hotkey')}">&times;</button>
       </span>`
    : `<button type="button" class="sb-hotkey-set" data-sound="${n}">${t('media_runtime.sound.set_hotkey')}</button>`;
},

// Set / clear / right-click-to-record on every .soundboard-btn inside grid.
// rerender() redraws the layout that owns the grid after a clear.
_bindSbHotkeyControls(grid, hotkeyMap, rerender) {
  grid.querySelectorAll('.sb-hotkey-set').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = el.dataset.sound;
      this._recordingHotkeyFor = name;
      const btn = el.closest('.soundboard-btn');
      if (btn) btn.classList.add('hotkey-recording');
      this._showToast(t('media_runtime.sound.press_hotkey', { name }), 'info');
    });
  });
  grid.querySelectorAll('.sb-hotkey-clear').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = el.dataset.sound;
      const hk = hotkeyMap[name];
      if (!hk) return;
      delete this._soundHotkeys[hk];
      localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
      this._showToast(t('media_runtime.sound.hotkey_removed', { name }), 'info');
      rerender();
    });
  });
  grid.querySelectorAll('.soundboard-btn').forEach(btn => {
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (e.target.closest('.sb-hotkey-clear')) return;
      const name = btn.dataset.name;
      this._recordingHotkeyFor = name;
      btn.classList.add('hotkey-recording');
      this._showToast(t('media_runtime.sound.press_hotkey', { name }), 'info');
    });
  });
},

_renderSoundboardSidebar(filter = '') {
  const grid = document.getElementById('sb-sidebar-grid');
  if (!grid) return;
  if (this._showSoundReadStatus(grid)) return;
  filter ||= document.getElementById('sb-sidebar-search')?.value.trim() || '';
  const all = this._orderedSounds(this.customSounds || []).filter(s =>
    (!filter || s.name.toLowerCase().includes(filter.toLowerCase())) &&
    (!this._soundPrefs[s.name]?.hidden || this._showHiddenSounds)
  );
  const hotkeyMap = {};
  Object.entries(this._soundHotkeys).forEach(([hk, name]) => { hotkeyMap[name] = hk; });

  if (all.length === 0) {
    grid.innerHTML = `<p class="surface-state" role="status">${t(filter ? 'media_runtime.sound.no_matches' : 'modals.sound_manager.no_sounds')}</p>`;
    return;
  }

  const favorites = all.filter(s => this._favoriteSounds.has(s.name));
  const others = all.filter(s => !this._favoriteSounds.has(s.name));
  const customSounds = others.filter(s => !s.builtin);
  const builtinSounds = others.filter(s => s.builtin);
  const renderBtn = s => this._soundTileHtml(s, hotkeyMap[s.name]);

  // Persisted open/closed state for each group (default: both open).
  const customOpen  = localStorage.getItem('haven_sb_sidebar_custom_open')  !== '0';
  const builtinOpen = localStorage.getItem('haven_sb_sidebar_builtin_open') !== '0';

  const renderGroup = (label, sounds, openKey, isOpen) => {
    if (sounds.length === 0) return '';
    return `
      <details class="sb-sidebar-group" data-open-key="${openKey}"${isOpen ? ' open' : ''}>
        <summary class="sb-sidebar-group-label">${label} <span class="sb-sidebar-group-count">${sounds.length}</span></summary>
        <div class="sb-sidebar-group-body">${sounds.map(renderBtn).join('')}</div>
      </details>
    `;
  };

  const html = renderGroup(t('emoji.categories.favorites'), favorites, 'habitat_sb_favorites_open', localStorage.getItem('habitat_sb_favorites_open') !== '0') +
    renderGroup(t('modals.sound_manager.group_custom'), customSounds, 'haven_sb_sidebar_custom_open', customOpen) +
    renderGroup(t('modals.sound_manager.group_builtin'), builtinSounds, 'haven_sb_sidebar_builtin_open', builtinOpen);
  this._drawSoundTiles(grid, html, hotkeyMap, () => this._renderSoundboardSidebar());
  // Persist open/closed state of each category.
  grid.querySelectorAll('details.sb-sidebar-group').forEach(d => {
    d.addEventListener('toggle', () => {
      localStorage.setItem(d.dataset.openKey, d.open ? '1' : '0');
    });
  });
},

_popOutSoundboard() {
  if (this._soundboardPip) {
    this._popInSoundboard();
    return;
  }

  // Close the modal
  this._closeSurfaceDialog(document.getElementById('sound-modal'));

  const pip = document.createElement('div');
  pip.id = 'sb-pip-overlay';
  pip.className = 'sb-pip-overlay';
  pip.innerHTML = `
    <div class="music-pip-header" id="sb-pip-drag">
      <button class="music-pip-btn" id="sb-pip-popin" aria-label="${t('media_runtime.sound.pop_back_in')}" title="${t('media_runtime.sound.pop_back_in')}"><span data-habitat-mark="external" aria-hidden="true">\u29c8</span></button>
      <span class="music-pip-label"><span data-habitat-mark="music" aria-hidden="true">♫</span> ${t('voice.panel.soundboard')}</span>
      <button class="music-pip-btn" id="sb-pip-close" aria-label="${t('modals.common.close')}" title="${t('modals.common.close')}"><span data-habitat-mark="close" aria-hidden="true">\u2715</span></button>
    </div>
    <div class="sb-pip-body">
      <div class="sound-search-row" style="padding:0;margin-bottom:0">
        <input type="text" id="sb-pip-search" placeholder="${t('modals.sound_manager.search_placeholder')}" class="settings-text-input" style="flex:1;font-size:0.75rem">
      </div>
      <div id="sb-pip-grid" class="soundboard-grid sb-pip-grid"></div>
    </div>
  `;
  document.body.appendChild(pip);
  this._soundboardPip = pip;

  this._renderSoundboard();

  document.getElementById('sb-pip-search').addEventListener('input', (e) => {
    this._renderSoundboard(e.target.value.trim());
  });
  document.getElementById('sb-pip-popin').addEventListener('click', () => this._popInSoundboard(true));
  document.getElementById('sb-pip-close').addEventListener('click', () => this._popInSoundboard(false));

  this._initPipDrag(pip, document.getElementById('sb-pip-drag'));
},

_popInSoundboard(reopen = false) {
  if (!this._soundboardPip) return;
  this._soundboardPip.remove();
  this._soundboardPip = null;
  if (reopen) this._openSoundModal('soundboard');
},

// How loud a soundboard sound plays, 0 to 1 (#5804): the level an admin set
// for that sound in the sound manager, times this person's own Soundboard
// volume in Settings > Sounds. The person playing it sends it at this level,
// so a sound turned down there is quieter for the whole call.
_soundboardLevel(url) {
  const sound = (this.customSounds || []).find(s => s.url === url);
  const own = Number.isFinite(sound && sound.volume) ? sound.volume / 100 : 1;
  let mine = 1;
  try {
    const saved = parseInt(localStorage.getItem('haven_soundboard_volume') || '', 10);
    if (Number.isFinite(saved)) mine = Math.max(0, Math.min(100, saved)) / 100;
  } catch { /* private mode: no saved level, play at full */ }
  return own * mine;
},

_playSoundFile(url, localPreview = false) {
  // Habitat fork: actual audio events drive tile feedback, including overlapping plays of one sound.
  const playing = (delta) => {
    if (!this._playingSounds) return;
    const count = (this._playingSounds.get(url) || 0) + delta;
    if (count > 0) this._playingSounds.set(url, count);
    else this._playingSounds.delete(url);
    for (const tile of document.querySelectorAll('.soundboard-btn[data-url]')) {
      if (tile.dataset.url !== url) continue;
      tile.classList.toggle('sb-playing', count > 0);
      tile.querySelector('.sb-play')?.setAttribute('aria-label', count > 0 ? t('habitat.soundPlaying', { name: tile.dataset.name }) : t('habitat.playSound', { name: tile.dataset.name }));
    }
  };
  const failed = () => this._showToast(t('habitat.soundPlayFailed'), 'error');
  try {
    const level = this._soundboardLevel(url);
    const vol = Math.max(0, Math.min(1, this.notifications.volume * this.notifications.volume)) * level;
    // If in voice chat, route through VC so other users hear the sound too
    // Habitat fork: a manager preview stays on the editor’s device during a call.
    if (!localPreview && this.voice && this.voice.inVoice) {
      // Respect the per-channel soundboard toggle for the voice channel the
      // user is currently in. When an admin turns the soundboard off there,
      // sounds can't be played into that VC by anyone.
      const vcCode = this.voice.currentChannel;
      const vcCh = vcCode && Array.isArray(this.channels) ? this.channels.find(c => c.code === vcCode) : null;
      if (vcCh && vcCh.soundboard_enabled === 0) {
        return this._showToast(t('media.soundboard_disabled'), 'error');
      }
      if (this.voice.playSoundToVC(url, vol, level, playing, failed)) return;
    }
    // Fallback: play locally only
    const audio = new Audio(url);
    audio.volume = vol;
    let started = false;
    audio.onplaying = () => { if (!started) playing(1); started = true; };
    audio.onended = () => { if (started) playing(-1); started = false; };
    audio.onerror = () => { if (started) failed(); audio.onended(); };
    audio.play().catch(failed);
  } catch { failed(); }
},

async _saveSoundVolume(name, volume) {
  const sound = (this.customSounds || []).find(s => s.name === name);
  const before = sound ? sound.volume : undefined;
  if (sound) sound.volume = volume;
  try {
    const res = await fetch(`/api/sounds/${encodeURIComponent(name)}/volume`, {
      method: 'PUT',
      headers: { 'Authorization': `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ volume }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `status ${res.status}`);
  } catch (err) {
    if (sound) sound.volume = before;
    this._showToast(err.message || t('modals.sound_manager.volume_failed'), 'error');
    this._renderSoundList(this.customSounds || []);
  }
},

async _loadCustomSounds() {
  // Habitat fork: distinguish an empty board from a failed read and ignore superseded requests.
  this._soundRead?.abort();
  const request = this._soundRead = new AbortController();
  const deadline = setTimeout(() => request.abort(), 10000);
  this._soundReadState = 'loading';
  this._renderSoundboard();
  this._renderSoundboardSidebar();
  this._renderSoundList([]);
  try {
    const res = await fetch('/api/sounds', {
      signal: request.signal, headers: { 'Authorization': `Bearer ${this.token}` }
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    if (this._soundRead !== request) return;
    this._soundReadState = 'ready';
    const sounds = data.sounds || [];
    this.customSounds = sounds; // [{name, url}]

    // Update all notification sound select dropdowns
    this._updateSoundSelects(sounds);

    // Render admin sound list
    this._renderSoundList(sounds);

    // Render soundboard if modal is visible or PiP is open
    if (document.getElementById('sound-modal')?.style.display === 'flex' || this._soundboardPip) {
      this._renderSoundboard();
      this._renderAssignTab();
    }
    // Re-render sidebar panel if it's visible
    const sbPanel = document.getElementById('sb-sidebar-panel');
    if (sbPanel && !sbPanel.classList.contains('sb-hidden')) {
      this._renderSoundboardSidebar(document.getElementById('sb-sidebar-search')?.value?.trim() || '');
    }
  } catch (err) {
    if (this._soundRead !== request) return;
    this._soundReadState = 'failed';
    this._renderSoundboard();
    this._renderSoundboardSidebar();
    this._renderSoundList([]);
    console.warn('[Sounds] could not load custom sounds', err);
  } finally { clearTimeout(deadline); }
},

async _loadUserSoundPrefs() {
  try {
    const res = await fetch('/api/user-sound-prefs', {
      headers: { 'Authorization': `Bearer ${this.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    this._soundPrefs = data.prefs || {};
  } catch { /* non-critical: run with empty prefs if endpoint unavailable */ }
},

async _saveUserSoundPrefs() {
  try {
    await fetch('/api/user-sound-prefs', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prefs: this._soundPrefs })
    });
  } catch (err) { console.warn('[Sounds] could not save sound preferences', err); }
},

_orderedSounds(list) {
  const rank = (s) => { const v = this._soundPrefs[s.name]?.customOrder; return v == null || !Number.isFinite(Number(v)) ? Infinity : Number(v); };
  return list.map((s, i) => [s, i]).sort((a, b) => (rank(a[0]) - rank(b[0])) || (a[1] - b[1])).map(x => x[0]);
},
async _moveSound(name, targetName) {
  const names = this._orderedSounds(this.customSounds || []).map(s => s.name);
  const from = names.indexOf(name);
  const to = names.indexOf(targetName);
  if (from < 0 || to < 0 || from === to) return false;
  names.splice(to, 0, names.splice(from, 1)[0]);
  names.forEach((n, i) => { this._soundPrefs[n] = { ...this._soundPrefs[n], customOrder: i }; });
  await this._saveUserSoundPrefs();
  return true;
},
_bindSoundReorder(grid, rerender) {
  const buttons = [...grid.querySelectorAll('.soundboard-btn')];
  // Habitat fork: keyboard users can move a tile within its visible group, like a pointer drag.
  const peers = (a, b) => a.parentElement === b.parentElement &&
    this._favoriteSounds.has(a.dataset.name) === this._favoriteSounds.has(b.dataset.name);
  grid.querySelectorAll('.sb-play').forEach(play => play.addEventListener('keydown', async event => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const tile = play.parentElement;
    const group = buttons.filter(other => peers(tile, other));
    const next = group[group.indexOf(tile) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next && await this._moveSound(tile.dataset.name, next.dataset.name)) rerender();
  }));
  const clear = () => buttons.forEach(b => b.classList.remove('sb-drop-target'));
  buttons.forEach(btn => btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.sb-hide-btn, .sb-favorite, .sb-hotkey-clear, .sb-hotkey-set')) return;
    let moved = false;
    let target = null;
    const hit = (ev) => { const b = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.soundboard-btn'); return b && b !== btn && peers(btn, b) ? b : null; };
    const move = (ev) => {
      moved = moved || Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 6;
      btn.classList.toggle('sb-dragging', moved);
      target = moved ? hit(ev) : null;
      clear();
      target?.classList.add('sb-drop-target');
    };
    const up = async () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      btn.classList.remove('sb-dragging');
      clear();
      const stop = (ev) => ev.stopPropagation();
      moved && document.addEventListener('click', stop, { capture: true, once: true });
      moved && setTimeout(() => document.removeEventListener('click', stop, true), 0);
      moved && target && (await this._moveSound(btn.dataset.name, target.dataset.name)) && rerender();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }));
},

_updateSoundSelects(sounds) {
  // Update ALL 5 notification selects with custom sounds
  const selects = ['notif-msg-sound', 'notif-sent-sound', 'notif-mention-sound', 'notif-join-sound', 'notif-leave-sound'];
  selects.forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;

    // Remember current value
    const currentVal = sel.value;

    // Remove old custom options
    sel.querySelectorAll('option[data-custom]').forEach(o => o.remove());
    sel.querySelectorAll('optgroup[data-custom-group]').forEach(o => o.remove());

    const noneOpt = sel.querySelector('option[value="none"]');

    // Add custom sounds optgroup
    const builtins = sounds.filter(s => s.builtin);
    const customs  = sounds.filter(s => !s.builtin);

    if (builtins.length > 0) {
      const builtinGroup = document.createElement('optgroup');
      builtinGroup.label = `🎙️ ${t('modals.sound_manager.group_builtin')}`;
      builtinGroup.dataset.customGroup = '1';
      builtins.forEach(s => {
        const opt = document.createElement('option');
        opt.value = `custom:${s.name}`;
        opt.textContent = s.name;
        opt.dataset.custom = '1';
        opt.dataset.url = s.url;
        builtinGroup.appendChild(opt);
      });
      sel.insertBefore(builtinGroup, noneOpt);
    }

    if (customs.length > 0) {
      const customGroup = document.createElement('optgroup');
      customGroup.label = `🎵 ${t('modals.sound_manager.group_custom')}`;
      customGroup.dataset.customGroup = '1';
      customs.forEach(s => {
        const opt = document.createElement('option');
        opt.value = `custom:${s.name}`;
        opt.textContent = s.name;
        opt.dataset.custom = '1';
        opt.dataset.url = s.url;
        customGroup.appendChild(opt);
      });
      sel.insertBefore(customGroup, noneOpt);
    }

    // Restore value
    sel.value = currentVal;
  });
},

_renderSoundList(sounds) {
  // Habitat fork: keep row marks separate from names, translations and the volume slider.
  const list = document.getElementById('custom-sounds-list');
  if (!list) return;

  if (this._showSoundReadStatus(list)) return;
  const builtins = sounds.filter(s => s.builtin);
  const custom   = sounds.filter(s => !s.builtin);

  if (builtins.length === 0 && custom.length === 0) {
    list.innerHTML = `<p class="surface-state library-empty" role="status">${t('modals.sound_manager.no_custom_sounds')}</p>`;
    return;
  }

  const builtinHtml = builtins.length === 0 ? '' : `
    <details class="sound-section">
      <summary class="sound-section-label">${t('modals.sound_manager.group_builtin')}</summary>
      ${builtins.map(s => `
        <div class="custom-sound-item" data-name="${this._escapeHtml(s.name)}">
          <button class="btn-xs sound-preview-btn" data-url="${this._escapeHtml(s.url)}" title="${t('modals.sound_manager.preview_btn')}" aria-label="${t('modals.sound_manager.preview_btn')} ${this._escapeHtml(s.name)}"><span data-habitat-mark="play" aria-hidden="true">&#x25B6;</span></button>
          <span class="custom-sound-name" title="${this._escapeHtml(s.name)}">${this._escapeHtml(s.name)}</span>
          <label class="sound-volume" title="${t('modals.sound_manager.volume_hint')}"><span data-habitat-mark="voice-low" aria-hidden="true">🔉</span><input type="range" class="sound-volume-input" min="0" max="100" step="5" value="${Number.isFinite(s.volume) ? s.volume : 100}" data-name="${this._escapeHtml(s.name)}" aria-label="${t('modals.sound_manager.volume_label', { name: this._escapeHtml(s.name) })}"><output>${Number.isFinite(s.volume) ? s.volume : 100}%</output></label>
          <button class="btn-xs sound-delete-btn" data-name="${this._escapeHtml(s.name)}" title="${t('modals.sound_manager.delete_btn')}" aria-label="${t('modals.sound_manager.delete_btn')} ${this._escapeHtml(s.name)}"><span data-habitat-mark="trash" aria-hidden="true">&#x1F5D1;</span></button>
        </div>
      `).join('')}
    </details>
  `;

  const customHtml = custom.length === 0 ? `<p class="surface-state library-empty" role="status">${t('modals.sound_manager.no_custom_sounds')}</p>` : `
    <details class="sound-section" open>
      <summary class="sound-section-label">${t('modals.sound_manager.group_custom')}</summary>
      ${custom.map(s => `
        <div class="custom-sound-item" data-name="${this._escapeHtml(s.name)}">
          <button class="btn-xs sound-preview-btn" data-url="${this._escapeHtml(s.url)}" title="${t('modals.sound_manager.preview_btn')}" aria-label="${t('modals.sound_manager.preview_btn')} ${this._escapeHtml(s.name)}"><span data-habitat-mark="play" aria-hidden="true">&#x25B6;</span></button>
          <span class="custom-sound-name" title="${this._escapeHtml(s.name)}">${this._escapeHtml(s.name)}</span>
          <label class="sound-volume" title="${t('modals.sound_manager.volume_hint')}"><span data-habitat-mark="voice-low" aria-hidden="true">🔉</span><input type="range" class="sound-volume-input" min="0" max="100" step="5" value="${Number.isFinite(s.volume) ? s.volume : 100}" data-name="${this._escapeHtml(s.name)}" aria-label="${t('modals.sound_manager.volume_label', { name: this._escapeHtml(s.name) })}"><output>${Number.isFinite(s.volume) ? s.volume : 100}%</output></label>
          <button class="btn-xs sound-rename-btn" data-name="${this._escapeHtml(s.name)}" title="${t('modals.sound_manager.rename_btn')}" aria-label="${t('modals.sound_manager.rename_btn')} ${this._escapeHtml(s.name)}"><span data-habitat-mark="edit" aria-hidden="true">&#x270F;</span></button>
          <button class="btn-xs sound-delete-btn" data-name="${this._escapeHtml(s.name)}" title="${t('modals.sound_manager.delete_btn')}" aria-label="${t('modals.sound_manager.delete_btn')} ${this._escapeHtml(s.name)}"><span data-habitat-mark="trash" aria-hidden="true">&#x1F5D1;</span></button>
        </div>
      `).join('')}
    </details>
  `;

  // Custom first, then built-in
  list.innerHTML = customHtml + builtinHtml;


  // Preview buttons
  list.querySelectorAll('.sound-preview-btn').forEach(btn => {
    btn.addEventListener('click', () => this._playSoundFile(btn.dataset.url, true));
  });

  // Each sound's volume (#5804). Saved when the slider is let go; the list
  // here is updated at once so a preview plays at the new level.
  list.querySelectorAll('.sound-volume-input').forEach(input => {
    const out = input.nextElementSibling;
    input.addEventListener('input', () => { if (out) out.textContent = `${input.value}%`; });
    input.addEventListener('change', () => this._saveSoundVolume(input.dataset.name, parseInt(input.value, 10)));
  });

  // Rename buttons
  list.querySelectorAll('.sound-rename-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.custom-sound-item');
      const nameSpan = item.querySelector('.custom-sound-name');
      const oldName = btn.dataset.name;
      // Habitat fork: keep the rejected name editable and let Escape return to its row.
      if (!nameSpan) return;

      const input = document.createElement('input');
      input.type = 'text';
      input.value = oldName;
      input.maxLength = 30;
      input.id = 'sound-rename-' + encodeURIComponent(oldName);
      input.setAttribute('aria-label', t('modals.sound_manager.rename_btn') + ' ' + oldName);
      input.className = 'custom-sound-name-input';
      nameSpan.replaceWith(input);
      input.focus();
      input.select();

      const doRename = async () => {
        if (input.readOnly) return;
        const newName = input.value.trim();
        if (!newName || newName === oldName) {
          HabitatForm.clear(input);
          input.replaceWith(nameSpan);
          return;
        }
        input.readOnly = true;
        try {
          const res = await fetch(`/api/sounds/${encodeURIComponent(oldName)}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${this.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ newName })
          });
          if (res.ok) {
            // Update hotkey bindings
            Object.keys(this._soundHotkeys).forEach(k => {
              if (this._soundHotkeys[k] === oldName) this._soundHotkeys[k] = newName;
            });
            localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
            this._showToast(t('media_runtime.sound.renamed', { name: newName }), 'success');
            this._loadCustomSounds();
          } else {
            let errMsg = t('media_runtime.sound.rename_failed');
            try { const d = await res.json(); errMsg = d.error || errMsg; } catch { /* no JSON error body: keep the status message */ }
            input.readOnly = false;
            if (input.isConnected) HabitatForm.invalid(input, errMsg);
          }
        } catch {
          input.readOnly = false;
          if (input.isConnected) HabitatForm.invalid(input, t('media_runtime.sound.rename_failed'));
        }
      };

      input.addEventListener('blur', doRename);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = oldName; input.blur(); btn.focus(); }
      });
    });
  });

  // Delete buttons
  list.querySelectorAll('.sound-delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.name;
      try {
        const res = await fetch(`/api/sounds/${encodeURIComponent(name)}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${this.token}` }
        });
        if (res.ok) {
          this._showToast(t('media_runtime.sound.deleted', { name }), 'success');
          // Clean up hotkey
          Object.keys(this._soundHotkeys).forEach(k => {
            if (this._soundHotkeys[k] === name) delete this._soundHotkeys[k];
          });
          localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
          this._loadCustomSounds();
        } else {
          this._showToast(t('media_runtime.delete_failed'), 'error');
        }
      } catch {
        this._showToast(t('media_runtime.delete_failed'), 'error');
      }
    });
  });
},

// ── Soundboard Tab ─────────────────────────────────────

// Habitat fork: the modal, dock and popout use the same native tile actions and restore focus after sorting.
_soundTileHtml(s, hotkey) {
  const name = this._escapeHtml(s.name);
  const hidden = this._soundPrefs[s.name]?.hidden;
  const playing = this._playingSounds.has(s.url);
  const favoriteLabel = this._escapeHtml(t('habitat.favoriteSound', { name: s.name }));
  const hideLabel = t(hidden ? 'media_runtime.sound.show' : 'media_runtime.sound.hide');
  // Habitat fork: the tooltip names playback and the shortcut describes reordering.
  const playLabel = this._escapeHtml(t('habitat.playSound', { name: s.name }));
  return `<div class="soundboard-btn${hidden ? ' hidden-sound' : ''}${playing ? ' sb-playing' : ''}" data-name="${name}" data-url="${this._escapeHtml(s.url)}">
    <button type="button" class="sb-play" aria-label="${playing ? this._escapeHtml(t('habitat.soundPlaying', { name: s.name })) : playLabel}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="${playLabel}" aria-description="${this._escapeHtml(t('habitat.soundMove', { name: s.name }))}"><span data-habitat-mark="play" aria-hidden="true">▷</span><span class="sb-name">${name}</span></button>
    <button type="button" class="sb-favorite" aria-label="${favoriteLabel}" title="${favoriteLabel}" aria-pressed="${this._favoriteSounds.has(s.name)}"><span data-habitat-mark="star" aria-hidden="true">☆</span></button>
    <button type="button" class="sb-hide-btn" data-sound="${name}" aria-label="${hideLabel}" title="${hideLabel}">${hideLabel}</button>
    ${this._sbHotkeyControlsHtml(s.name, hotkey)}
  </div>`;
},

_drawSoundTiles(grid, html, hotkeyMap, redraw) {
  const favorites = this._favoriteSounds;
  const focused = document.activeElement;
  const tileName = grid.contains(focused) && focused?.closest('.soundboard-btn')?.dataset.name;
  grid.innerHTML = html;
  if (tileName) {
    const tile = [...grid.querySelectorAll('.soundboard-btn')].find(row => row.dataset.name === tileName);
    (tile?.getElementsByClassName(focused.className)[0] || tile?.querySelector('button') || grid.closest('.sound-tab-content, .sb-pip-body, .sb-sidebar-body')?.querySelector('input'))?.focus();
  }
  grid.querySelectorAll('.sb-favorite').forEach(button => {
    button.onclick = () => {
      const name = button.parentElement.dataset.name;
      if (favorites.has(name)) favorites.delete(name);
      else favorites.add(name);
      try { localStorage.setItem(this._favoriteSoundsKey, JSON.stringify([...favorites])); } catch {}
      redraw();
    };
  });
  grid.querySelectorAll('.sb-play').forEach(btn => {
    btn.addEventListener('click', () => {
      this._playSoundFile(btn.parentElement.dataset.url);
    });
  });
  this._bindSbHotkeyControls(grid, hotkeyMap, redraw);
  this._bindSoundReorder(grid, redraw);
  grid.querySelectorAll('.sb-hide-btn').forEach(el => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = el.dataset.sound;
      if (!this._soundPrefs[name]) this._soundPrefs[name] = {};
      this._soundPrefs[name].hidden = !this._soundPrefs[name].hidden;
      await this._saveUserSoundPrefs();
      redraw();
    });
  });
},

_showSoundReadStatus(panel) {
  const failed = this._soundReadState === 'failed';
  if (!failed && this._soundReadState !== 'loading') return false;
  panel.innerHTML = `<p class="surface-state" role="status">${t(failed ? 'habitat.soundsFailed' : 'habitat.soundsLoading')}</p>`;
  if (failed) {
    const retry = document.createElement('button');
    retry.className = 'btn-sm';
    retry.textContent = t('history.retry');
    retry.onclick = () => this._loadCustomSounds();
    panel.appendChild(retry);
  }
  return true;
},

_renderSoundboard(filter = '') {
  // Render into both the modal grid and the PiP grid if it's open
  const grids = [];
  const modalGrid = document.getElementById('soundboard-grid');
  if (modalGrid) grids.push(modalGrid);
  const pipGrid = this._soundboardPip ? document.getElementById('sb-pip-grid') : null;
  if (pipGrid) grids.push(pipGrid);
  if (grids.length === 0) return;

  filter ||= document.getElementById(this._soundboardPip ? 'sb-pip-search' : 'soundboard-search')?.value.trim() || '';
  const favorites = this._favoriteSounds;
  const sounds = this._orderedSounds(this.customSounds || []).filter(s =>
    (!filter || s.name.toLowerCase().includes(filter.toLowerCase())) &&
    (!this._soundPrefs[s.name]?.hidden || this._showHiddenSounds)
  );

  // Reverse lookup: soundName → hotkey
  const hotkeyMap = {};
  Object.entries(this._soundHotkeys).forEach(([hk, name]) => { hotkeyMap[name] = hk; });

  // Habitat fork: preserve Haven's drag order inside each group and keep all tile actions independent.
  sounds.sort((a, b) => Number(favorites.has(b.name)) - Number(favorites.has(a.name)));
  const html = sounds.length === 0
    ? `<p class="surface-state" role="status">${t(filter ? 'media_runtime.sound.no_matches' : 'modals.sound_manager.no_sounds')}</p>`
    : sounds.map(s => this._soundTileHtml(s, hotkeyMap[s.name])).join('');

  grids.forEach(grid => {
    if (this._showSoundReadStatus(grid)) return;
    this._drawSoundTiles(grid, html, hotkeyMap, () => this._renderSoundboard());
    // Apply list mode class to popup/pip grids
    if (this._soundboardListMode) grid.classList.add('list-mode');
    else grid.classList.remove('list-mode');
  });
},

// ── Assign to Events Tab ───────────────────────────────

_renderAssignTab() {
  const builtinSounds = [
    { value: 'ping', label: 'Ping' }, { value: 'chime', label: 'Chime' },
    { value: 'blip', label: 'Blip' }, { value: 'bell', label: 'Bell' },
    { value: 'drop', label: 'Drop' }, { value: 'alert', label: 'Alert' },
    { value: 'chord', label: 'Chord' }, { value: 'swoosh', label: 'Swoosh' },
    { value: 'none', label: t('media_runtime.none') },
  ];
  const customs = (this.customSounds || []).map(s => ({
    value: `custom:${s.name}`, label: s.name, url: s.url, builtin: !!s.builtin
  }));
  const fileBuiltins = customs.filter(s => s.builtin);
  const userCustoms  = customs.filter(s => !s.builtin);

  const events = [
    { selectId: 'assign-msg-sound', event: 'message', notifSelect: 'notif-msg-sound' },
    { selectId: 'assign-sent-sound', event: 'sent', notifSelect: 'notif-sent-sound' },
    { selectId: 'assign-mention-sound', event: 'mention', notifSelect: 'notif-mention-sound' },
    { selectId: 'assign-join-sound', event: 'join', notifSelect: 'notif-join-sound' },
    { selectId: 'assign-leave-sound', event: 'leave', notifSelect: 'notif-leave-sound' },
  ];

  events.forEach(({ selectId, event, notifSelect }) => {
    const sel = document.getElementById(selectId);
    if (!sel) return;

    // Build options
    sel.innerHTML = '';
    const builtinGroup = document.createElement('optgroup');
    // Habitat fork: native option groups use localized text because they cannot render an icon span.
    builtinGroup.label = t('modals.sound_manager.group_builtin');
    builtinSounds.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.value;
      opt.textContent = s.label;
      builtinGroup.appendChild(opt);
    });
    sel.appendChild(builtinGroup);

    if (fileBuiltins.length > 0) {
      const fbGroup = document.createElement('optgroup');
      fbGroup.label = t('settings.sounds_section.title');
      fileBuiltins.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.value;
        opt.textContent = s.label;
        opt.dataset.url = s.url;
        fbGroup.appendChild(opt);
      });
      sel.appendChild(fbGroup);
    }

    if (userCustoms.length > 0) {
      const customGroup = document.createElement('optgroup');
      customGroup.label = t('modals.sound_manager.group_custom');
      userCustoms.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.value;
        opt.textContent = s.label;
        opt.dataset.url = s.url;
        customGroup.appendChild(opt);
      });
      sel.appendChild(customGroup);
    }

    // Sync with current notification setting
    sel.value = this.notifications.sounds[event] || 'none';
    // Replace the native dropdown with a custom one constrained to the modal,
    // so long sound lists don't render a native popup that overflows the
    // Haven window (#5418 follow-up). Idempotent: re-renders sync the label.
    this._enhanceSelectAsCustom?.(sel);

    // On change, update the main notification select + play preview
    sel.addEventListener('change', () => {
      const val = sel.value;
      this.notifications.setSound(event, val);
      // Sync the main settings select
      const mainSel = document.getElementById(notifSelect);
      if (mainSel) mainSel.value = val;
      // Play preview
      this.notifications.play(event, { preview: true });
    });
  });
},

};
