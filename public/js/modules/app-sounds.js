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

  // Habitat fork: the window's × and Escape close it; the footer Close button is gone.
  document.getElementById('sound-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) this._closeSurfaceDialog(e.currentTarget);
  });

  // Close soundboard sidebar panel (no longer needed, toggle btn handles this)

  // Soundboard sidebar toggle button
  document.getElementById('sb-sidebar-toggle-btn')?.addEventListener('click', () => {
    this._toggleSoundboardSidebar();
  });

  // Habitat fork: the shared sidebar resize handler applies the soundboard width when the drag ends.

  // Habitat fork: the tabs follow the ARIA tab pattern. Arrows, Home and End
  // move between the visible tabs and only the open tab is in the Tab order.
  document.querySelectorAll('.sound-tab').forEach(tab => {
    tab.addEventListener('click', () => this._selectSoundTab(tab.dataset.tab));
    tab.addEventListener('keydown', (e) => {
      const tabs = [...tab.parentElement.querySelectorAll('.sound-tab')].filter(b => b.style.display !== 'none');
      const at = tabs.indexOf(tab);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      this._selectSoundTab(tabs[(next + tabs.length) % tabs.length].dataset.tab, true);
    });
  });

  // Upload and edit dialog (admin or Manage Soundboard)
  document.getElementById('sound-upload-open-btn')?.addEventListener('click', e => this._openSoundEditor(null, e.currentTarget));
  const editModal = document.getElementById('sound-edit-modal');
  editModal?.addEventListener('modal-dismiss', () => this._stopSoundEditPreview());
  document.getElementById('sound-edit-cancel-btn')?.addEventListener('click', () => this._closeSurfaceDialog(editModal));
  document.getElementById('sound-edit-preview-btn')?.addEventListener('click', () => this._previewSoundEdit());
  const volumeInput = document.getElementById('sound-volume-input');
  volumeInput?.addEventListener('input', () => this._syncSoundEditVolume());
  const uploadBtn = document.getElementById('sound-upload-btn');
  const fileInput = document.getElementById('sound-file-input');
  const nameInput = document.getElementById('sound-name-input');
  // Habitat fork: a chosen file names the sound until the member types a name, as on Discord.
  fileInput?.addEventListener('change', () => {
    HabitatForm.clear(fileInput);
    const file = fileInput.files?.[0];
    if (file && nameInput && !nameInput.value.trim()) nameInput.value = file.name.replace(/\.[^.]+$/, '').slice(0, 30);
  });
  nameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); uploadBtn?.click(); }
  });
  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', async () => {
      if (this._soundSaving) return;
      if (document.getElementById('sound-edit-modal')?.dataset.mode === 'edit') return this._saveSoundEdit();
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
      const volume = parseInt(document.getElementById('sound-volume-input')?.value ?? '100', 10);

      this._soundSaving = true;
      uploadBtn.disabled = true;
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
        const saved = (await res.json().catch(() => ({}))).name || name;
        // Haven stores the level separately; a new sound plays at full volume until it is set.
        if (Number.isInteger(volume) && volume !== 100) await this._saveSoundVolume(saved, volume);
        this._showToast(t('media_runtime.sound.uploaded', { name: saved }), 'success');
        fileInput.value = '';
        nameInput.value = '';
        const modal = document.getElementById('sound-edit-modal');
        if (modal?.style.display === 'flex') this._closeSurfaceDialog(modal);
        this._loadCustomSounds();
      } catch {
        this._showToast(t('toasts.upload_failed'), 'error');
      } finally {
        this._soundSaving = false;
        uploadBtn.disabled = false;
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

  // Habitat fork: dismiss the options before Escape reaches the sound manager.
  const options = document.getElementById('soundboard-options');
  options?.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !options.open) return;
    event.stopPropagation();
    event.preventDefault();
    options.open = false;
    options.querySelector('summary').focus();
  });
  document.addEventListener('pointerdown', event => {
    if (options?.open && !options.contains(event.target)) options.open = false;
  });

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
        // Habitat fork: show the keyboard shortcut's brief cooldown on every copy of its pill.
        const tiles = [...document.querySelectorAll('.soundboard-btn[data-url]')].filter(tile => tile.dataset.url === s.url);
        tiles.forEach(tile => tile.classList.add('sb-hotkey-cooldown'));
        setTimeout(() => tiles.forEach(tile => tile.classList.remove('sb-hotkey-cooldown')), 300);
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
  // Show admin tab only if user is admin or has manage_soundboard permission
  const adminTab = modal.querySelector('.sound-tab-admin');
  const canManage = !!(this.user?.is_admin || this._hasPerm('manage_soundboard'));
  if (adminTab) adminTab.style.display = canManage ? '' : 'none';
  // Activate requested tab
  const tabBtn = this._selectSoundTab(tab === 'manage' && !canManage ? 'soundboard' : tab);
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

// Habitat fork: one place opens a Sound Manager tab, so the selected state,
// the Tab order and the visible panel always agree.
_selectSoundTab(tab, focus = false) {
  const modal = document.getElementById('sound-modal');
  if (!modal) return null;
  const tabs = [...modal.querySelectorAll('.sound-tab')];
  const target = tabs.find(b => b.dataset.tab === tab) || tabs[0];
  if (!target) return null;
  for (const b of tabs) {
    const on = b === target;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  modal.querySelectorAll('.sound-tab-content').forEach(c => c.classList.toggle('active', c.id === `sound-tab-${target.dataset.tab}`));
  if (target.dataset.tab === 'manage') this._measureSoundDurations();
  if (focus) target.focus();
  return target;
},

// Habitat fork: upload and edit share one small dialog. Editing changes the
// name and the level everyone hears; Haven keeps a built-in sound's name and
// has no way to replace a sound's file, so those fields stay out of edit.
_openSoundEditor(sound, opener) {
  const modal = document.getElementById('sound-edit-modal');
  if (!modal) return;
  const editing = !!sound;
  this._soundEditTarget = sound || null;
  modal.dataset.mode = editing ? 'edit' : 'upload';
  const file = document.getElementById('sound-file-input');
  const name = document.getElementById('sound-name-input');
  const volume = document.getElementById('sound-volume-input');
  document.getElementById('sound-edit-heading').textContent = editing
    ? t('habitat.soundManager.editTitle', { name: sound.name }) : t('habitat.soundManager.upload');
  document.getElementById('sound-upload-btn').textContent = t(editing ? 'habitat.soundManager.save' : 'modals.sound_manager.upload_btn');
  document.getElementById('sound-file-field').hidden = editing;
  const limit = document.getElementById('sound-file-limit');
  if (limit) limit.textContent = t('habitat.library.limit', { max: parseInt(this.serverSettings?.max_sound_kb) || 1024 });
  HabitatForm.clear(file);
  HabitatForm.clear(name);
  file.value = '';
  name.value = editing ? sound.name : '';
  name.readOnly = editing && !!sound.builtin;
  name.title = name.readOnly ? t('habitat.soundManager.builtinName') : '';
  volume.value = Number.isFinite(sound?.volume) ? sound.volume : 100;
  this._syncSoundEditVolume();
  this._stopSoundEditPreview();
  this._openSurfaceDialog(modal, opener);
  // Habitat fork: the opening keystroke must finish before the field receives input.
  setTimeout(() => (editing ? (name.readOnly ? volume : name) : file).focus(), 0);
},

_syncSoundEditVolume() {
  const input = document.getElementById('sound-volume-input');
  const out = document.getElementById('sound-volume-output');
  if (input && out) out.value = out.textContent = `${input.value}%`;
  if (this._soundEditAudio) this._soundEditAudio.volume = this._soundEditLevel();
},

// The preview plays here only, at the dialog's level times the member's own
// soundboard volume, like the sound will in a call.
_soundEditLevel() {
  const level = parseInt(document.getElementById('sound-volume-input')?.value ?? '100', 10) / 100;
  const own = Math.max(0, Math.min(1, this.notifications.volume * this.notifications.volume));
  return Math.max(0, Math.min(1, own * level * this._soundboardLevel(null)));
},

_previewSoundEdit() {
  const file = document.getElementById('sound-file-input');
  const editing = document.getElementById('sound-edit-modal')?.dataset.mode === 'edit';
  const picked = file?.files?.[0];
  if (!editing && !picked) return HabitatForm.invalid(file, t('media_runtime.sound.select_file'));
  const replay = this._soundEditAudio && !this._soundEditAudio.paused;
  this._stopSoundEditPreview();
  if (replay) return;
  const url = editing ? this._soundEditTarget?.url : URL.createObjectURL(picked);
  if (!url) return;
  const audio = this._soundEditAudio = new Audio(url);
  audio.volume = this._soundEditLevel();
  audio._blob = editing ? null : url;
  audio.onended = () => this._stopSoundEditPreview();
  audio.play().catch(() => { this._stopSoundEditPreview(); this._showToast(t('habitat.soundPlayFailed'), 'error'); });
},

_stopSoundEditPreview() {
  const audio = this._soundEditAudio;
  if (!audio) return;
  this._soundEditAudio = null;
  audio.onended = null;
  audio.pause();
  if (audio._blob) URL.revokeObjectURL(audio._blob);
},

async _saveSoundEdit() {
  const sound = this._soundEditTarget;
  const modal = document.getElementById('sound-edit-modal');
  const nameInput = document.getElementById('sound-name-input');
  const submit = document.getElementById('sound-upload-btn');
  if (!sound || !nameInput) return;
  const newName = nameInput.value.trim();
  if (!newName) return HabitatForm.invalid(nameInput, t('media_runtime.sound.enter_name'));
  const volume = parseInt(document.getElementById('sound-volume-input')?.value ?? '100', 10);
  this._soundSaving = true;
  if (submit) submit.disabled = true;
  try {
    let name = sound.name;
    if (!sound.builtin && newName !== sound.name) {
      const res = await fetch(`/api/sounds/${encodeURIComponent(sound.name)}`, {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName })
      });
      if (!res.ok) {
        let errMsg = t('media_runtime.sound.rename_failed');
        try { const d = await res.json(); errMsg = d.error || errMsg; } catch { /* no JSON error body: keep the general message */ }
        return HabitatForm.invalid(nameInput, errMsg);
      }
      // Update hotkey bindings
      Object.keys(this._soundHotkeys).forEach(k => {
        if (this._soundHotkeys[k] === sound.name) this._soundHotkeys[k] = newName;
      });
      localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
      this._showToast(t('media_runtime.sound.renamed', { name: newName }), 'success');
      name = newName;
    }
    const before = Number.isFinite(sound.volume) ? sound.volume : 100;
    if (Number.isInteger(volume) && volume !== before && !(await this._saveSoundVolume(name, volume))) return;
    if (modal) this._closeSurfaceDialog(modal);
    this._loadCustomSounds();
  } catch {
    HabitatForm.invalid(nameInput, t('media_runtime.sound.rename_failed'));
  } finally {
    this._soundSaving = false;
    if (submit) submit.disabled = false;
  }
},

async _deleteSound(sound, opener) {
  const name = sound.name;
  const ok = await this._confirm(t(sound.builtin ? 'habitat.soundManager.deleteBuiltin' : 'habitat.soundManager.deleteConfirm', { name }),
    { danger: true, title: t('habitat.soundManager.deleteTitle'), confirmLabel: t('modals.sound_manager.delete_btn') });
  if (!ok) return opener?.isConnected && opener.focus();
  try {
    const res = await fetch(`/api/sounds/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${this.token}` }
    });
    if (!res.ok) return this._showToast(t('media_runtime.delete_failed'), 'error');
    this._showToast(t('media_runtime.sound.deleted', { name }), 'success');
    // Clean up hotkey
    Object.keys(this._soundHotkeys).forEach(k => {
      if (this._soundHotkeys[k] === name) delete this._soundHotkeys[k];
    });
    localStorage.setItem('haven_sound_hotkeys', JSON.stringify(this._soundHotkeys));
    document.getElementById('sound-upload-open-btn')?.focus();
    this._loadCustomSounds();
  } catch {
    this._showToast(t('media_runtime.delete_failed'), 'error');
  }
},

// Habitat fork: ⋯ on a sound row. Haven's shared menu keys move through it;
// Escape, Tab, a click elsewhere or a scroll put it away. On a touch phone the
// layout shows the same menu as a bottom sheet.
_openSoundRowMenu(sound, btn) {
  const reopen = this._soundRowMenu?.btn === btn;
  this._soundRowMenu?.close();
  if (reopen) return;
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const menu = document.createElement('div');
  menu.className = 'sound-row-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', sound.name);
  menu.innerHTML = `<button type="button" data-act="edit"><span data-habitat-mark="edit" aria-hidden="true">&#x270F;</span> <span>${esc(t('habitat.soundManager.edit'))}</span></button>
    <button type="button" class="sound-row-menu-danger" data-act="delete"><span data-habitat-mark="trash" aria-hidden="true">&#x1F5D1;</span> <span>${esc(t('modals.sound_manager.delete_btn'))}</span></button>`;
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
  // during document capture and would close the Sound Manager behind the menu.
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
    if (this._soundRowMenu?.menu === menu) this._soundRowMenu = null;
  };
  this._soundRowMenu = { btn, menu, close };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-act]');
    if (!item) return;
    close();
    btn.focus();
    if (item.dataset.act === 'edit') this._openSoundEditor(sound, btn);
    else this._deleteSound(sound, btn);
  });
  if (typeof this._focusContextMenu === 'function') this._focusContextMenu(menu, btn);
  else menu.querySelector('button')?.focus();
},

_closeSoundboardForVoiceLeave() {
  // Habitat fork: dismiss the stage picker when its call ends.
  document.getElementById('sb-call-picker')?.close();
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
  let progressTimer;
  const playing = (delta, duration) => {
    clearInterval(progressTimer);
    if (delta > 0 && Number.isFinite(duration) && duration > 0) {
      const start = performance.now();
      const paint = () => {
        const percent = Math.min(100, (performance.now() - start) / (duration * 10));
        for (const tile of document.querySelectorAll('.soundboard-btn.sb-playing')) {
          if (tile.dataset.url === url) tile.style.setProperty('--sb-progress', percent + '%');
        }
      };
      progressTimer = setInterval(paint, 150);
    }
    if (!this._playingSounds) return;
    const count = (this._playingSounds.get(url) || 0) + delta;
    if (count > 0) this._playingSounds.set(url, count);
    else this._playingSounds.delete(url);
    for (const tile of document.querySelectorAll('.soundboard-btn[data-url]')) {
      if (tile.dataset.url !== url) continue;
      tile.classList.toggle('sb-playing', count > 0);
      if (!count) tile.style?.removeProperty?.('--sb-progress');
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
    audio.muted = !!this.voice?.isDeafened; // Habitat fork: deafened hears no clip, a preview included.
    let started = false;
    audio.onplaying = () => { if (!started) playing(1, audio.duration); started = true; };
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
    return true;
  } catch (err) {
    if (sound) sound.volume = before;
    this._showToast(err.message || t('modals.sound_manager.volume_failed'), 'error');
    this._renderSoundList(this.customSounds || []);
    return false;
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
    if (document.getElementById('sound-modal')?.style.display === 'flex' || this._soundboardPip || document.getElementById('sb-call-grid')) {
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
    if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.sb-preview, .sb-hide-btn, .sb-favorite, .sb-hotkey-clear, .sb-hotkey-set')) return;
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

// Habitat fork: the admin's default sound pickers list the uploaded sounds and
// save on change. Only people who may change server settings see them.
_syncDefaultSoundSelects() {
  const box = document.getElementById('habitat-default-sounds');
  if (!box) return;
  box.hidden = !(this.user?.isAdmin || this._hasGlobalPerm?.('manage_server'));
  const sounds = this.customSounds || [];
  for (const sel of box.querySelectorAll('select[data-setting]')) {
    const key = sel.dataset.setting;
    const current = this.serverSettings?.[key] || '';
    sel.replaceChildren();
    sel.add(new Option(t('habitat.defaultSounds.builtin'), ''));
    for (const s of sounds) sel.add(new Option(s.name, `custom:${s.name}`));
    // A sound that was since deleted still shows, so the saved choice stays visible.
    if (current && !sounds.some(s => `custom:${s.name}` === current)) sel.add(new Option(current.slice(7), current));
    sel.value = current;
    if (sel.dataset.bound) continue;
    sel.dataset.bound = '1';
    sel.addEventListener('change', () => {
      this.socket.emit('update-server-setting', { key, value: sel.value });
      this._showToast(t('habitat.defaultSounds.saved'), 'success');
    });
  }
},

_updateSoundSelects(sounds) {
  this._syncDefaultSoundSelects();
  // Update ALL 5 notification selects with custom sounds
  // Habitat fork: Replies offers the uploaded sounds too.
  const selects = ['notif-msg-sound', 'notif-sent-sound', 'notif-mention-sound', 'notif-reply-sound', 'notif-join-sound', 'notif-leave-sound'];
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

// Habitat fork: the Manage tab is a library list like Discord's server
// soundboard settings. Each row has the sound's length and level, a local
// preview, the member's own show-on-soundboard switch, and ⋯ for edit and delete.
_renderSoundList(sounds) {
  const list = document.getElementById('custom-sounds-list');
  if (!list) return;
  const count = document.getElementById('sound-manage-count');
  if (count) count.textContent = '';

  if (this._showSoundReadStatus(list)) return;
  const builtins = sounds.filter(s => s.builtin);
  const custom   = sounds.filter(s => !s.builtin);

  if (builtins.length === 0 && custom.length === 0) {
    list.innerHTML = `<p class="surface-state library-empty" role="status">${t('modals.sound_manager.no_custom_sounds')}</p>`;
    return;
  }
  if (count) count.textContent = t('habitat.soundManager.count', { count: sounds.length });

  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const row = (s) => {
    const hidden = !!this._soundPrefs?.[s.name]?.hidden;
    return `<li class="sound-row${hidden ? ' is-hidden' : ''}" data-name="${esc(s.name)}" data-url="${esc(s.url)}">
      <span class="sound-row-mark" aria-hidden="true"><span data-habitat-mark="voice" aria-hidden="true">🔊</span></span>
      <span class="sound-row-text">
        <span class="sound-row-name" title="${esc(s.name)}">${esc(s.name)}</span>
        <span class="sound-row-meta">${esc(this._soundRowMeta(s))}</span>
      </span>
      <button type="button" class="btn-xs sound-preview-btn" title="${esc(t('modals.sound_manager.preview_btn'))}" aria-label="${esc(t('modals.sound_manager.preview_btn'))} ${esc(s.name)}"><span data-habitat-mark="play" aria-hidden="true">&#x25B6;</span></button>
      <label class="sound-row-switch" title="${esc(t('habitat.soundManager.shown'))}"><input type="checkbox" role="switch" class="sound-shown-switch" aria-label="${esc(t('habitat.soundManager.showOnBoard', { name: s.name }))}"${hidden ? '' : ' checked'}></label>
      <button type="button" class="btn-xs sound-more-btn" aria-haspopup="menu" aria-expanded="false" title="${esc(t('habitat.soundManager.more', { name: s.name }))}" aria-label="${esc(t('habitat.soundManager.more', { name: s.name }))}"><span data-habitat-mark="more" aria-hidden="true">⋯</span></button>
    </li>`;
  };
  const section = (key, label, items, empty) => `
    <section class="sound-list-group" aria-labelledby="sound-list-${key}">
      <h4 class="sound-section-heading" id="sound-list-${key}">${esc(label)} <span class="sound-section-count">${items.length}</span></h4>
      ${items.length ? `<ul class="sound-rows">${items.map(row).join('')}</ul>` : `<p class="surface-state sound-list-empty" role="status">${esc(empty)}</p>`}
    </section>`;

  // Habitat fork: keep focus on the same control of the same sound across a redraw.
  const controls = ['sound-preview-btn', 'sound-shown-switch', 'sound-more-btn'];
  const focused = document.activeElement && list.contains?.(document.activeElement) ? document.activeElement : null;
  const focusName = focused?.closest?.('.sound-row')?.dataset.name;
  const focusClass = controls.find(c => focused?.classList?.contains(c));
  // Custom first, then built-in
  list.innerHTML = section('custom', t('habitat.soundManager.serverGroup'), custom, t('modals.sound_manager.no_custom_sounds')) +
    (builtins.length ? section('builtin', t('habitat.soundManager.builtinGroup'), builtins, '') : '');
  if (focusName) {
    const again = [...list.querySelectorAll('.sound-row')].find(r => r.dataset.name === focusName);
    ((focusClass && again?.querySelector('.' + focusClass)) || again?.querySelector('button'))?.focus();
  }

  const soundOf = (el) => sounds.find(s => s.name === el.closest('.sound-row')?.dataset.name);
  list.querySelectorAll('.sound-preview-btn').forEach(btn => {
    btn.addEventListener('click', () => this._playSoundFile(soundOf(btn).url, true));
  });
  list.querySelectorAll('.sound-shown-switch').forEach(input => {
    input.addEventListener('change', async () => {
      const name = soundOf(input).name;
      this._soundPrefs[name] = { ...this._soundPrefs[name], hidden: !input.checked };
      input.closest('.sound-row').classList.toggle('is-hidden', !input.checked);
      input.closest('.sound-row').querySelector('.sound-row-meta').textContent = this._soundRowMeta(soundOf(input));
      await this._saveUserSoundPrefs();
      this._renderSoundboard();
      this._renderSoundboardSidebar();
    });
  });
  list.querySelectorAll('.sound-more-btn').forEach(btn => {
    btn.addEventListener('click', () => this._openSoundRowMenu(soundOf(btn), btn));
  });
  if (list.closest('.sound-tab-content.active') && document.getElementById('sound-modal')?.style.display === 'flex') {
    this._measureSoundDurations();
  }
},

_soundRowMeta(s) {
  const parts = [];
  const length = this._soundDurations?.get(s.url);
  if (Number.isFinite(length)) {
    const secs = Math.max(1, Math.round(length));
    parts.push(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
  }
  if (Number.isFinite(s.volume) && s.volume !== 100) parts.push(t('habitat.soundManager.volumeValue', { value: s.volume }));
  if (this._soundPrefs?.[s.name]?.hidden) parts.push(t('habitat.soundManager.hiddenForYou'));
  return parts.join(' · ');
},

// Haven does not store a sound's length, so the Manage tab reads it from each
// file's metadata once, and only when the tab is shown.
_measureSoundDurations() {
  if (typeof Audio !== 'function') return;
  this._soundDurations ||= new Map();
  for (const s of this.customSounds || []) {
    if (this._soundDurations.has(s.url)) continue;
    this._soundDurations.set(s.url, null);
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      this._soundDurations.set(s.url, probe.duration);
      for (const row of document.querySelectorAll('#custom-sounds-list .sound-row')) {
        if (row.dataset.url === s.url) row.querySelector('.sound-row-meta').textContent = this._soundRowMeta(s);
      }
      probe.removeAttribute('src');
    };
    probe.src = s.url;
  }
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
  const disabled = this.voice?.inVoice && this.channels?.some(ch => ch.code === this.voice.currentChannel && ch.soundboard_enabled === 0);
  const preview = this._escapeHtml(t('habitat.localSoundPreview', { name: s.name }));
  return `<div class="soundboard-btn${hidden ? ' hidden-sound' : ''}${playing ? ' sb-playing' : ''}" data-name="${name}" data-url="${this._escapeHtml(s.url)}">
    <button type="button" class="sb-play" aria-label="${playing ? this._escapeHtml(t('habitat.soundPlaying', { name: s.name })) : playLabel}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-tooltip title="${disabled ? t('media.soundboard_disabled') : name}" ${disabled ? 'disabled' : ''} aria-description="${this._escapeHtml(t('habitat.soundMove', { name: s.name }))}">${s.emoji ? `<span aria-hidden="true">${this._escapeHtml(s.emoji)}</span>` : '<span data-habitat-mark="voice" aria-hidden="true">🔊</span>'}<span class="sb-name">${name}</span></button>
    <button type="button" class="sb-favorite" aria-label="${favoriteLabel}" title="${favoriteLabel}" aria-pressed="${this._favoriteSounds.has(s.name)}"><span data-habitat-mark="star" aria-hidden="true">☆</span></button>
    <button type="button" class="sb-preview" aria-label="${preview}" title="${preview}"><span data-habitat-mark="headphones" aria-hidden="true">♬</span></button>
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
    (tile?.getElementsByClassName(focused.className)[0] || tile?.querySelector('button') || grid.closest('.sound-tab-content, .sb-pip-body, .sb-sidebar-body, #sb-call-picker')?.querySelector('input'))?.focus();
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
  for (const preview of grid.querySelectorAll('.sb-preview')) {
    preview.onclick = () => this._playSoundFile(preview.parentElement.dataset.url, true);
  }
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
  // Habitat fork: each open surface retains its own search through redraws and library updates.
  for (const [gridId, searchId] of [['soundboard-grid', 'soundboard-search'], ['sb-pip-grid', 'sb-pip-search'], ['sb-call-grid', 'sb-call-search']]) {
    const grid = document.getElementById(gridId);
    if (!grid || this._showSoundReadStatus(grid)) continue;
    this._renderSoundGroups(grid, document.getElementById(searchId)?.value?.trim() ?? filter);
  }
},

_renderSoundGroups(grid, filter) {
  const favorites = this._favoriteSounds;
  const sounds = this._orderedSounds(this.customSounds || []).filter(s =>
    (!filter || s.name.toLowerCase().includes(filter.toLowerCase())) &&
    (!this._soundPrefs[s.name]?.hidden || this._showHiddenSounds)
  );

  // Reverse lookup: soundName → hotkey
  const hotkeyMap = {};
  Object.entries(this._soundHotkeys).forEach(([hk, name]) => { hotkeyMap[name] = hk; });

  // Habitat fork: preserve Haven's drag order inside each group and keep all tile actions independent.
  const groups = [
    ['emoji.categories.favorites', sounds.filter(s => favorites.has(s.name))],
    ['habitat.serverSounds', sounds.filter(s => !favorites.has(s.name) && !s.builtin)],
    ['modals.sound_manager.group_builtin', sounds.filter(s => !favorites.has(s.name) && s.builtin)],
  ];
  const html = sounds.length ? groups.filter(([, items]) => items.length).map(([key, items]) =>
    `<section class="sb-section"><h4>${t(key)} <span>${items.length}</span></h4><div class="sb-pills">${items.map(s => this._soundTileHtml(s, hotkeyMap[s.name])).join('')}</div></section>`
  ).join('') : `<p class="surface-state" role="status">${t(filter ? 'media_runtime.sound.no_matches' : 'modals.sound_manager.no_sounds')}</p>`;
  grid.classList.toggle('list-mode', grid.id !== 'sb-call-grid' && !!this._soundboardListMode);
  this._drawSoundTiles(grid, html, hotkeyMap, () => this._renderSoundboard());
},

// ── Assign to Events Tab ───────────────────────────────

// Habitat fork: each event row offers Default, None, Haven's tones and the
// server's sounds in one compact native select, with a preview beside it.
_renderAssignTab() {
  const defaults = { message: 'ping', sent: 'swoosh', mention: 'bell', reply: 'chime', join: 'chime', leave: 'drop' };
  const builtinSounds = [
    { value: 'ping', label: 'Ping' }, { value: 'chime', label: 'Chime' },
    { value: 'blip', label: 'Blip' }, { value: 'bell', label: 'Bell' },
    { value: 'drop', label: 'Drop' }, { value: 'alert', label: 'Alert' },
    { value: 'chord', label: 'Chord' }, { value: 'swoosh', label: 'Swoosh' },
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
    { selectId: 'assign-reply-sound', event: 'reply', notifSelect: 'notif-reply-sound' },
    { selectId: 'assign-join-sound', event: 'join', notifSelect: 'notif-join-sound' },
    { selectId: 'assign-leave-sound', event: 'leave', notifSelect: 'notif-leave-sound' },
  ];

  const option = (parent, value, label, url) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    if (url) opt.dataset.url = url;
    parent.appendChild(opt);
  };
  const group = (sel, label, items) => {
    if (!items.length) return;
    const el = document.createElement('optgroup');
    el.label = label;
    items.forEach(s => option(el, s.value, s.label, s.url));
    sel.appendChild(el);
  };

  events.forEach(({ selectId, event, notifSelect }) => {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const fallback = defaults[event];
    const fallbackLabel = builtinSounds.find(s => s.value === fallback)?.label || fallback;

    // Build options
    sel.replaceChildren();
    option(sel, 'default', t('habitat.soundManager.defaultSound', { name: fallbackLabel }));
    option(sel, 'none', t('media_runtime.none'));
    // Habitat fork: native option groups use localized text because they cannot render an icon span.
    group(sel, t('modals.sound_manager.group_builtin'), builtinSounds);
    group(sel, t('settings.sounds_section.title'), fileBuiltins);
    group(sel, t('modals.sound_manager.group_custom'), userCustoms);

    // Sync with current notification setting
    const current = this.notifications.sounds[event] || 'none';
    sel.value = current === fallback ? 'default' : current;

    const row = sel.closest('.sound-event-row');
    const preview = row?.querySelector('.sound-event-preview');
    // On change, update the main notification select + play preview
    sel.onchange = () => {
      if (preview) preview.disabled = sel.value === 'none';
      const val = sel.value === 'default' ? fallback : sel.value;
      this.notifications.setSound(event, val);
      // Sync the main settings select
      const mainSel = document.getElementById(notifSelect);
      if (mainSel) mainSel.value = val;
      // Play preview
      this.notifications.play(event, { preview: true });
    };
    if (preview) {
      const name = row.querySelector('.sound-event-name')?.textContent || event;
      preview.setAttribute('aria-label', `${t('modals.sound_manager.preview_btn')}: ${name}`);
      preview.disabled = sel.value === 'none';
      preview.onclick = () => this.notifications.play(event, { preview: true });
    }
  });
},

};
