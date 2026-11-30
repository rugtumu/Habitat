/**
 * @name Habitat Layout
 * @description The layout people already know from other chat apps: your account, mute, deafen and settings sit bottom-left with the call controls above them, joining and creating a channel open from a + button instead of filling the sidebar, and the rest of the sidebar tools fold into the server name menu. On a phone the message box tools fold into one + button. Reversible, picked in Settings, Layout.
 * @author Habitat
 * @version 1.3.0
 */

// Habitat fork: this layout moves complete public regions and named controls
// and headings, records where each one came from, and puts everything back
// while Mod Mode edits the layout and when it is switched off. Nothing is
// hidden without staying reachable: the buttons that leave the sidebar are
// the same elements in the server, account and rail menus.
//
// It has two shapes. 'desktop' (901px and wider) is the whole arrangement.
// In compact the Members panel is a drawer. Navigation and the server rail
// stay on screen on tablets. At phone width navigation becomes a drawer too.
function plainEscape(event) {
  return event.key === 'Escape' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function habitatSwipeExcluded(target, workspace, allowGridImage = false, allowVoiceRow = false) {
  if (!target?.closest || target.closest('input, textarea, select, [contenteditable], pre, code, table, .embed, iframe, video, audio, .emoji-picker, .gif-picker, .modal-overlay, [role="dialog"], .msg-toolbar, [data-habitat-sheet]')) return true;
  if (!allowVoiceRow && target.closest('[data-habitat-call-stage]')) return true;
  if (!allowGridImage && target.closest('.media-grid')) return true;
  const selection = window.getSelection?.();
  if (selection && !selection.isCollapsed) return true;
  for (let node = target, depth = 0; node && node !== workspace && depth < 8; node = node.parentElement, depth++) {
    if (node.scrollWidth > node.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}

// Channel redraws can insert an entire group. Faces, glyphs and unread badges inside rows
// are decorations; only changes to the lists or the participant rows affect membership.
function voiceListsChanged(records, list) {
  return records.some(record => record.target === list || record.target.matches?.('.channel-voice-users')
    || [...record.addedNodes, ...record.removedNodes].some(node => node.matches?.('.channel-voice-user, .channel-voice-users')
      || node.querySelector?.('.channel-voice-users')));
}

// The encryption actions the phone channel sheet carries, in their order.
const E2E_SHEET_ROWS = ['e2e-verify-btn', 'e2e-recover-btn', 'e2e-reset-btn'];

const CALL_GRID_PATH = 'M3 4h8v7H3zM14 4h7v7h-7zM3 14h8v6H3zM14 14h7v6h-7z';
const CALL_SPREAD_PATH = 'M3 5h8v14H3zM13 5h8v14h-8z';

class HabitatLayout {
  start() {
    if (this._started) return;
    this._started = true;
    this._engaged = false;
    this._blocked = false;
    this._suspended = document.documentElement.hasAttribute('data-haven-layout-editing');
    this._listeners = [];
    this._applied = [];
    this._placements = [];
    this._inlineRestores = [];
    this._attrRestores = [];
    this._built = [];
    this._mode = null;
    this._folded = false;
    this._composerActive = false;
    this._media = window.matchMedia('(min-width: 901px)');
    this._phone = window.matchMedia('(max-width: 768px)');

    try {
      HavenApi.DOM.addStyle('HabitatLayout', HabitatLayout.CSS);
      this._listen(document, 'haven:layout-editing', (event) => {
        this._suspended = event.detail?.active === true;
        this._editingMembers = this._suspended && event.detail?.owner === 'HabitatLayout';
        if (!this._suspended && event.detail?.owner && event.detail.owner !== 'HabitatLayout') {
          this._restoreDesktop();
          this._syncComposer();
          return;
        }
        this._syncDesktop();
      });
      this._listen(document, 'haven:layout-owner-change', (event) => {
        if (event.detail?.owner !== 'HabitatLayout') this._syncDesktop();
      });
      this._listen(this._media, 'change', () => this._syncDesktop());
      this._listen(this._phone, 'change', () => this._syncComposer());

      if (HavenApi.Data.load('HabitatLayout', 'layoutOn', '1') !== '0') this._engage(false);
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop() {
    if (!this._started) return;
    this._disengage(false);
    for (const [target, type, listener, options] of this._listeners) {
      target.removeEventListener(type, listener, options);
    }
    this._listeners = [];
    this._media = null;
    this._phone = null;
    HavenApi.DOM.removeStyle('HabitatLayout');
    this._started = false;
  }

  _listen(target, type, listener, options) {
    target.addEventListener(type, listener, options);
    this._listeners.push([target, type, listener, options]);
  }

  // Listeners that only live while the layout is applied.
  _on(target, type, listener, options) {
    target.addEventListener(type, listener, options);
    this._applied.push([target, type, listener, options]);
  }

  _region(name) {
    return HavenApi.DOM.query(`[data-haven-region="${name}"]`);
  }

  _text(key, params) {
    const lang = (document.documentElement.lang || 'en').slice(0, 2).toLowerCase();
    const path = 'habitat.' + key;
    // Habitat fork: Turkish now has its own catalog like every other language;
    // the table below is only the fallback when a catalog is not loaded.
    const label = window.t?.(path, params);
    if (label && label !== path) return label;
    const fallback = (HabitatLayout.TEXT[lang] || HabitatLayout.TEXT.en)[key];
    return params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback;
  }

  _engage(persist = true) {
    if (this._engaged) return;
    this._engaged = true;
    try {
      this._syncDesktop();
      if (persist) HavenApi.Data.save('HabitatLayout', 'layoutOn', '1');
    } catch (error) {
      this._engaged = false;
      this._restoreDesktop();
      throw error;
    }
  }

  _disengage(persist = true) {
    if (!this._engaged) return;
    this._engaged = false;
    this._restoreDesktop();
    this._syncComposer();
    if (persist) HavenApi.Data.save('HabitatLayout', 'layoutOn', '0');
  }

  _syncDesktop() {
    const editing = document.documentElement.hasAttribute('data-haven-layout-editing');
    const want = this._engaged && !this._suspended && !editing && this._media
      ? (this._media.matches ? 'desktop' : 'compact')
      : null;
    if (want !== this._mode) {
      // Crossing 900px rebuilds the layout; an open personal dialog comes back with its draft.
      const draft = want && this._mode ? this._personalDraft?.() : null;
      this._restoreDesktop();
      if (want) this._applyDesktop(want);
      if (draft && this._mode === want) this._reopenPersonalDialog(draft);
    }
    // Settings can still edit the other panels while Habitat owns Members.
    if (this._engaged && this._editingMembers) this._fixMemberPanel();
    this._syncComposer();
  }

  // The phone folds the other tools into Add so the draft and the expression picker keep their space.
  _syncComposer() {
    const fold = this._mode === 'compact' && this._phone?.matches === true;
    const active = Boolean(this._mode);
    if (fold === this._folded && active === this._composerActive) return;
    this._composerActive = active;
    const wasFolded = this._folded;
    this._folded = fold;
    const root = document.documentElement;
    if (fold) {
      root.setAttribute('data-compact-composer', '');
    } else if (wasFolded) {
      const setting = document.getElementById('compact-composer');
      if (setting?.checked) root.setAttribute('data-compact-composer', '');
      else root.removeAttribute('data-compact-composer');
    }
    // Buttons a member folded away by hand sit in another menu; let the app
    // put each one where the current mode looks for it.
    window.app?._applyComposerButtons?.();
  }

  _labelComposerTools() {
    this._composerLabelLocale = document.documentElement.lang;
    // Emoji is the composer's one expression button: its picker also holds
    // Stickers and, where the member may post them, GIFs.
    for (const [id, key] of [['upload-btn', 'attachFile'], ['composer-plus-btn', 'addTool'], ['emoji-btn', 'expressions']]) {
      const button = document.getElementById(id);
      if (!button) continue;
      const label = () => this._text(key);
      this._setAttr(button, 'data-i18n-title', null);
      this._setAttr(button, 'data-i18n-aria-label', null);
      const name = label();
      this._setAttr(button, 'title', name);
      this._setAttr(button, 'aria-label', name);
      this._on(document, 'haven:localechange', () => {
        const name = label();
        button.setAttribute('title', name);
        button.setAttribute('aria-label', name);
      });
    }
  }

  _bindComposerMenu() {
    const composer = this._region('composer');
    const plus = document.getElementById('composer-plus-btn');
    if (!composer || !plus) return;
    this._setAttr(plus, 'aria-haspopup', 'menu');
    const short = { silent: 'silentMessage', burn: 'burnAfterRead', highlight: 'officialMessage' };
    this._on(composer, 'habitat:composer-menu', event => {
      const menu = event.target;
      this._clearComposerMenu?.();
      if (!menu.matches('.open')) return;
      const restore = [];
      const save = (node, attr) => {
        const original = node.getAttribute(attr);
        restore.push(() => original === null ? node.removeAttribute(attr) : node.setAttribute(attr, original));
      };
      save(menu, 'role');
      save(menu, 'aria-label');
      menu.setAttribute('aria-label', plus.getAttribute('aria-label'));
      for (const button of menu.querySelectorAll('button')) {
        const key = button.id.replace(/-btn$/, '');
        const nativeLabel = button.title || button.getAttribute('aria-label') || window.t(button.getAttribute('data-i18n-title'));
        const label = short[key] ? this._text(short[key]) : key === 'self-destruct' ? window.t('app.input_bar.self_destruct_btn') : nativeLabel;
        const hint = short[key] ? this._text(short[key] + 'Hint') : nativeLabel;
        if (button.hasAttribute('aria-pressed') || key === 'burn') {
          save(button, 'aria-checked');
          button.setAttribute('aria-checked', button.getAttribute('aria-pressed') || String(button.matches('.active')));
        }
        for (const attr of ['role', 'tabindex', 'aria-label', 'title', 'aria-describedby']) save(button, attr);
        button.setAttribute('aria-label', label);
        // A labelled menu row needs no tooltip; the title would open Haven's hint over the next row.
        button.removeAttribute('title');
        const caption = this._make('span', { 'data-habitat-tool-caption': '', 'aria-hidden': 'true' }, button);
        caption.textContent = label;
        restore.push(() => caption.remove());
        if (hint !== label) {
          const note = this._make('span', { id: 'habitat-tool-hint-' + key, hidden: '' }, button);
          note.textContent = hint;
          const ids = (button.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          button.setAttribute('aria-describedby', [...ids, note.id].join(' '));
          restore.push(() => note.remove());
        }
      }
      window.app._focusContextMenu(menu, plus);
      this._clearComposerMenu = () => {
        for (const reset of restore) reset();
        menu.onkeydown = menu.onscroll = null;
        delete menu._anchorEl;
        this._clearComposerMenu = null;
      };
    });
    // Haven handles Escape in document capture, so dismiss Add before it can close the thread behind it.
    this._on(window, 'keydown', event => {
      if (!plainEscape(event) || !this._clearComposerMenu || !composer.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      window.app._closeComposerMenu();
      plus.focus();
    }, true);
  }

  _applyDesktop(mode = 'desktop') {
    if (this._placements.length || this._built.length) return;
    const navigation = this._region('navigation-sidebar');
    const account = this._region('account');
    const footer = this._region('sidebar-footer');
    const actions = this._region('sidebar-actions');
    const channels = this._region('channels');
    const header = account?.parentElement;
    if (!navigation || !account || !footer || !actions || !channels || !header || header === footer) {
      console.warn('[HabitatLayout] Required public layout regions are unavailable');
      return;
    }
    if (HavenApi.Layout && !HavenApi.Layout.acquire('HabitatLayout')) {
      this._blocked = true;
      return;
    }
    this._blocked = false;

    try {
      this._labelComposerTools();
      this._bindComposerMenu();
      this._buildAccountTools(account, actions);
      this._buildMenu(header, actions);
      this._buildAccountMenu(account);
      this._buildPersonalDialogs();
      this._buildRailMenu();
      this._dockAccount(account, footer, mode === 'desktop');
      this._buildAddPanel(channels);
      this._buildNavigation(mode, header);
      this._buildVoiceRooms();
      this._buildChannelContextMenu();
      this._buildChannelTools();
      this._on(document, 'habitat:context-menu', event => {
        if (event.target.id === 'message-context-menu') this._prepareMessageActions(event.target);
      });
      this._fixMemberPanel();
      this._buildMemberToggle();
      this._buildMemberDirectory();
      this._buildDmHeaders();
      this._buildThreadHeader();
      if (mode === 'compact') this._watchPhoneDrawers();
      this._watchInviteGate();
      this._buildEmptyPanelActions();
      this._buildWelcomeStates();
      this._buildConversationIntro();
      this._buildHistoryControls();
      this._buildCallStage(mode);
      this._watchToastClearance();
      this._buildVoicePeople();
      this._buildMusicResize();
      this._buildConnectionInfo();
      if (mode === 'compact') this._watchPhoneSheets();
      this._watchVoice();
      this._watchDmCalls();
      this._setAttr(header, 'data-habitat-header', '');
      this._mode = mode;
      document.documentElement.setAttribute('data-habitat-layout', mode);
      const messageMenu = document.getElementById('message-context-menu');
      if (messageMenu?._anchorEl) {
        const focused = messageMenu.contains(document.activeElement);
        window.app._focusContextMenu(messageMenu, messageMenu._anchorEl, focused);
        window.app._fitCtxMenu(messageMenu, { top: parseFloat(messageMenu.style.top) });
      }
      if (mode === 'desktop') document.documentElement.setAttribute('data-habitat-layout-desktop', '1');
      document.documentElement.removeAttribute('data-habitat-boot');
      if (mode === 'compact') this._settleDrawers();
    } catch (error) {
      this._restoreDesktop();
      throw error;
    }
  }

  // The phone drawers switch from their desktop place to closed in the same
  // style change that gives them a slide. Chrome holds a transition at its
  // start value until a frame is produced, and during a cold load the page
  // can go seconds without one, so the drawers sat open beside the
  // conversation. Resolve the closed place first, then allow the slide.
  _settleDrawers() {
    const workspace = this._region('workspace');
    if (!workspace) return;
    for (const name of ['server-rail', 'navigation-sidebar', 'context-sidebar']) {
      const region = this._region(name);
      if (region) void getComputedStyle(region).translate;
    }
    this._setAttr(workspace, 'data-habitat-drawer-motion', '');
  }

  _watchToastClearance() {
    const toast = document.getElementById('toast-container');
    if (!toast || typeof ResizeObserver !== 'function') return;
    const composer = this._region('composer');
    const controls = this._region('voice-controls');
    const call = this._phoneCall;
    const workspace = this._region('workspace');
    if (!workspace) return;
    const property = '--hb-toast-clearance';
    const centre = '--hb-toast-x';
    const list = this._region('message-list');
    const dock = this._stageDock;
    for (const name of [property, centre]) {
      this._inlineRestores.push([toast, name, toast.style.getPropertyValue(name), toast.style.getPropertyPriority(name)]);
    }
    const sync = () => {
      const input = composer?.getBoundingClientRect();
      const bar = controls?.hasAttribute('data-habitat-call-bar') && controls.getBoundingClientRect();
      // The workspace ends above the status bar and shrinks with the PWA keyboard.
      const pill = call && !call.hidden && call.getBoundingClientRect();
      // A reply, an upload queue or the jump button sits between the list and
      // the field; a notice rises above whichever of them is showing.
      let top = input?.height ? input.top : 0;
      for (let piece = top && composer.previousElementSibling; piece && piece !== list; piece = piece.previousElementSibling) {
        const box = piece.getBoundingClientRect?.();
        // The jump bar keeps its box while hidden.
        if (piece.checkVisibility?.({ visibilityProperty: true }) === false) continue;
        if (box?.height && box.top < top && box.bottom >= top - 2) top = box.top;
      }
      let edge = pill?.height ? pill.top : top || workspace.getBoundingClientRect().bottom;
      // Without a composer the stage fills the conversation and its desktop
      // dock sits at the bottom, so a notice rises above the call buttons.
      const stand = !top && dock?.getBoundingClientRect();
      if (stand?.height && stand.top < edge) edge = stand.top;
      // Alone in a room, the invite card stands above that dock; a notice must not cover it.
      const card = !top && this._stageAlone && !this._stageAlone.hidden && this._stageAlone.getBoundingClientRect();
      if (card?.height && card.top < edge) edge = card.top;
      // In a DM the compact dock is above history. In a voice room it takes the bottom edge.
      if (this._phone.matches && !top && bar?.height) edge = Math.min(edge, bar.top);
      const clearance = window.innerHeight - edge + (this._phone.matches ? 0 : bar?.height || 0);
      // Every stage arrangement and composer resize lands here; an unchanged
      // value is not written again, so it queues no style work or mutation records.
      const lift = Math.max(0, clearance) + 'px';
      if (toast.style.getPropertyValue(property) !== lift) toast.style.setProperty(property, lift);
      // Centred on the conversation, not on a window that also holds the sidebar and Members.
      const area = composer?.parentElement?.getBoundingClientRect?.();
      const x = area?.width ? Math.round(area.left + area.width / 2) + 'px' : '';
      if (toast.style.getPropertyValue(centre) === x) return;
      if (x) toast.style.setProperty(centre, x);
      else toast.style.removeProperty(centre);
    };
    this._toastSize = new ResizeObserver(sync);
    for (const box of [workspace, composer, controls, call, list, dock]) {
      if (box) this._toastSize.observe(box, { box: 'border-box' });
    }
    this._syncToastClearance = sync;
    this._on(window, 'resize', sync);
  }

  // Switch the list without switching conversations or marking anything read.
  _buildNavigation(mode, header) {
    const split = document.getElementById('sidebar-split');
    const channels = this._region('channels');
    const dms = this._region('direct-messages');
    if (!split || !channels || !dms) return;
    const heading = document.getElementById('dm-toggle-header');
    const dmTitle = heading?.querySelector('.section-label-text');
    const label = dmTitle?.textContent || this._text('messages');

    const nav = this._make('div', { 'data-habitat-nav': '' });
    split.parentNode.insertBefore(nav, split);
    const jump = this._make('button', { type: 'button', 'data-habitat-jump': '' }, nav);
    jump.appendChild(this._icon('M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0'));
    const jumpLabel = this._make('span', {}, jump);
    const dmHome = this._make('div', { 'data-habitat-dm-home': '' });
    split.parentNode.insertBefore(dmHome, split);
    const newLabel = this._text('newConversation');
    const start = (opener, query = '') => window.app?._openGroupPicker?.({ directLabel: this._text('newConversation'), opener, query });
    this._on(jump, 'click', () => {
      window.app?._openQuickSwitcher?.(jump);
      // The fixed switcher cannot use Find as a CSS anchor, so it receives the button's edges.
      const overlay = document.getElementById('quick-switcher-overlay');
      if (overlay && jump.getBoundingClientRect) {
        const rect = jump.getBoundingClientRect();
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const rtl = getComputedStyle(jump).direction === 'rtl';
        const start = rtl ? (document.documentElement.clientWidth || window.innerWidth) - rect.right : rect.left;
        overlay.style.setProperty('--hb-switcher-top', rect.bottom / rem + 'rem');
        overlay.style.setProperty('--hb-switcher-start', start / rem + 'rem');
      }
      if (this._list !== 'messages') return;
      const box = document.querySelector('.quick-switcher-box');
      if (!box) return;
      const button = document.createElement('button');
      button.className = 'btn-sm';
      button.setAttribute('data-habitat-start-dm', '');
      button.setAttribute('data-i18n', 'habitat.newConversation');
      button.textContent = this._text('newConversation');
      box.appendChild(button);
      button.addEventListener('click', () => {
        const query = box.querySelector('#quick-switcher-input')?.value || '';
        box.parentNode.remove();
        // The recipient picker searches usernames directly, including after a switcher @ search.
        start(jump, query.trimStart().replace(/^@\s*/, ''));
      });
    });
    const shortcut = (mark, key, fallback, action) => {
      const button = this._make('button', { type: 'button', 'data-habitat-dm-shortcut': '' }, dmHome);
      this._make('span', { 'data-habitat-mark': mark, 'aria-hidden': 'true' }, button);
      this._make('span', { 'data-i18n': key }, button).textContent = window.t?.(key) || fallback;
      this._on(button, 'click', action);
    };
    const mentions = document.getElementById('mentions-btn');
    if (mentions) shortcut('at', 'app.actions.mentions', mentions.getAttribute('aria-label') || mentions.title, () => {
      window.app?._closeMobilePanels?.();
      mentions.click();
    });
    shortcut('edit', 'users.notes_to_self', 'Notes to self', () => {
      const app = window.app;
      if (app?.user?.id) app.socket.emit('start-dm', { targetUserId: app.user.id });
      app?._closeMobilePanels?.();
    });
    // Haven hides its entire DM pane when empty. Keep its heading and actions reachable above it.
    const groupButton = document.getElementById('new-group-dm-btn');
    if (heading && groupButton) {
      this._move(heading, dmHome);
      const title = this._make('span', { 'data-habitat-dm-title': '' });
      heading.insertBefore(title, dmTitle || heading.firstElementChild);
      if (dmTitle) this._move(dmTitle, title);
      const plus = this._make('button', { type: 'button', class: 'icon-btn small', 'data-habitat-new-dm': '', title: newLabel, 'aria-label': newLabel,
        'data-i18n-title': 'habitat.newConversation', 'data-i18n-aria-label': 'habitat.newConversation' }, title);
      plus.appendChild(this._icon('M12 5v14M5 12h14'));
      this._on(plus, 'click', event => { event.stopPropagation(); start(plus); });
      for (const tool of heading.querySelectorAll('#dm-sort-btn, #organize-dms-btn')) {
        const key = tool.getAttribute('data-i18n-title');
        if (!key || tool.hasAttribute('aria-label')) continue;
        this._setAttr(tool, 'data-i18n-aria-label', key);
        this._setAttr(tool, 'aria-label', tool.title || window.t?.(key));
      }
    }
    const rail = this._region('server-rail');
    const home = document.getElementById('home-server');
    const inbox = this._make('button', {
      type: 'button', class: 'server-icon', 'data-habitat-inbox': '', 'aria-controls': dms.id,
      'aria-label': label, title: label
    });
    // Messages is a rounded speech bubble with a short tail, like Discord's; the
    // house-shaped bubble is Habitat's logo and no longer stands for Messages.
    inbox.appendChild(this._icon('M7 4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-6.5L6 21.5V18H7a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z'));
    this._make('span', { class: 'server-bubble-face', 'aria-hidden': 'true' }, inbox);
    const placeInbox = () => {
      if ((mode === 'desktop' || this._phone.matches) && rail && home?.parentNode === rail) rail.insertBefore(inbox, home);
      else nav.insertBefore(inbox, jump);
    };
    placeInbox();
    if (mode === 'compact') this._on(this._phone, 'change', placeInbox);
    const divider = rail?.querySelector('.server-separator');
    if (mode === 'desktop' && divider && home?.parentNode === rail && !document.body.classList.contains('is-guest')) {
      this._move(divider, rail, home);
    }
    this._setAttr(home, 'aria-pressed', 'true');
    const navigation = this._region('navigation-sidebar');
    this._setAttr(navigation, 'aria-labelledby', 'channel-list');
    const select = name => {
      this._list = document.body.classList.contains('is-guest') ? 'channels' : name;
      navigation.setAttribute('aria-labelledby', this._list === 'messages' ? 'dm-list' : 'channel-list');
      inbox.setAttribute('aria-pressed', String(this._list === 'messages'));
      home?.setAttribute('aria-pressed', String(this._list === 'channels'));
      split.setAttribute('data-habitat-list', this._list);
      dmHome.hidden = this._list !== 'messages';
      const navParent = dmHome.hidden ? split.parentNode : header;
      if (nav.parentNode !== navParent) {
        // The tablet's focused Messages button travels with the search field.
        const focused = document.activeElement;
        navParent.insertBefore(nav, dmHome.hidden ? dmHome : header.firstElementChild);
        if (nav.contains(focused)) focused.focus({ preventScroll: true });
      }
      const key = dmHome.hidden ? 'find' : 'findOrStart';
      jumpLabel.setAttribute('data-i18n', 'habitat.' + key);
      jumpLabel.textContent = this._text(key);
      this._updateDrawerTabs?.(this._list);
    };
    this._on(inbox, 'click', () => select(this._list === 'messages' ? 'channels' : 'messages'));
    if (home) {
      this._on(home, 'click', () => select('channels'));
      home.appendChild(this._make('span', { class: 'server-bubble-face', 'aria-hidden': 'true' }));
    }
    this._selectList = select;
    const mirrorCount = (button, badge, updateName) => {
      if (!button || !badge) return;
      const count = this._make('span', { 'data-habitat-count': '' });
      button.appendChild(count);
      const sync = () => {
        count.textContent = badge.style.display === 'none' ? '' : badge.textContent;
        updateName(count.textContent);
      };
      const observer = new MutationObserver(sync);
      observer.observe(badge, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style'] });
      sync();
      return observer;
    };
    const tabs = mode === 'compact' ? this._buildDrawerTabs(channels, dms, select) : null;
    this._badgeObserver = mirrorCount(inbox, document.getElementById('dm-unread-badge'), count => {
      inbox.setAttribute('aria-label', count ? label + ' · ' + count : label);
      tabs?.messages(count);
    });
    this._setAttr(home, 'aria-describedby', null);
    this._mentionBadgeObserver = mirrorCount(home, document.getElementById('mentions-btn-count'), count => {
      if (count && mentions) home.setAttribute('aria-describedby', 'mentions-btn mentions-btn-count');
      else home.removeAttribute('aria-describedby');
      tabs?.mentions(count);
    });
    const empty = this._make('div', { 'data-habitat-dm-empty': '' });
    empty.textContent = this._text('noDM');
    split.appendChild(empty);
    window.app?._dmSnapshotState?.(empty);
    this._watchDmAvatars();
    this._setAttr(split, 'data-habitat-list', '');
    select(this._list || (document.body.classList.contains('viewing-dm') ? 'messages' : 'channels'));
  }

  _buildDrawerTabs(channels, dms, select) {
    const footer = this._region('sidebar-footer');
    const account = this._region('account');
    const menu = document.getElementById('habitat-menu-account');
    const avatar = document.getElementById('user-bar-avatar');
    const mentions = document.getElementById('mentions-btn');
    if (!footer || !account || !menu || !avatar || !mentions) return;
    const label = this._text('drawerNavigation');
    const tabs = this._make('nav', { 'data-habitat-tabs': '', 'aria-label': label });
    // Only Servers and Messages select panels. The two account actions open other surfaces.
    const lists = this._make('div', { role: 'tablist', 'aria-label': label }, tabs);
    const listTab = (name, region, key, icon) => {
      const tab = this._make('button', { type: 'button', role: 'tab', 'aria-controls': region.id }, lists);
      this._make('span', { 'data-habitat-mark': icon, 'aria-hidden': 'true' }, tab);
      this._make('span', { 'data-i18n': 'habitat.' + key }, tab).textContent = this._text(key);
      this._on(tab, 'click', () => select(name));
      return tab;
    };
    const servers = listTab('channels', channels, 'tabServers', 'home');
    const messages = listTab('messages', dms, 'messages', 'envelope');
    const badge = this._make('span', { 'data-habitat-count': '', 'aria-hidden': 'true' }, messages);
    this._updateDrawerTabs = current => {
      for (const [name, tab] of [['channels', servers], ['messages', messages]]) {
        tab.setAttribute('aria-selected', String(current === name));
        tab.setAttribute('tabindex', current === name ? '0' : '-1');
      }
    };
    this._on(lists, 'keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' || document.body.classList.contains('is-guest') ? servers
        : event.key === 'End' || event.target === servers ? messages : servers;
      next.click();
      next.focus();
    });
    const mentionsLabel = this._make('span', { id: 'habitat-tab-mentions-label', 'data-habitat-tab-label': '', 'data-i18n': 'habitat.tabMentions' });
    mentionsLabel.textContent = this._text('tabMentions');
    const you = this._make('span', { 'data-habitat-tab-label': '', 'data-i18n': 'habitat.tabYou' });
    you.textContent = this._text('tabYou');
    const placements = [];
    const originalLabelledBy = mentions.getAttribute('aria-labelledby');
    const originalDescription = mentions.getAttribute('aria-describedby');
    let mentionCount = '';
    const describeMentions = inDrawer => {
      const description = inDrawer && mentionCount
        ? [originalDescription, 'mentions-btn-count'].filter(Boolean).join(' ') : originalDescription;
      if (description === null) mentions.removeAttribute('aria-describedby');
      else mentions.setAttribute('aria-describedby', description);
    };
    const phoneRoles = new Map();
    // Mute and deafen are toggles. As menu rows they keep their state as
    // aria-checked, under a steady name: Haven's own label flips to "Unmute",
    // which would read backwards beside "checked".
    const toggleNames = { 'voice-mute-btn': 'voice.mute', 'voice-deafen-btn': 'voice.deafen' };
    const toggles = new Map();
    this._prepareAccountRows = () => {
      if (!tabs.parentNode) return;
      // Haven creates Status as part of account initialization; pick it up on a later opening too.
      for (const id of ['user-status-btn', 'open-settings-btn', 'voice-mute-btn', 'voice-deafen-btn']) {
        const row = document.getElementById(id);
        if (row && account.contains(row) && !menu.contains(row)) {
          phoneRoles.set(row, row.getAttribute('role'));
          const key = toggleNames[id];
          row.setAttribute('role', key ? 'menuitemcheckbox' : 'menuitem');
          this._move(row, menu, document.getElementById('logout-btn'), placements);
          if (!key) continue;
          const name = this._make('span', { id: 'habitat-' + id + '-name', hidden: '', 'data-i18n': key }, menu);
          name.textContent = window.t?.(key) || row.title;
          const sync = () => row.setAttribute('aria-checked', String(row.matches('.muted')));
          const observer = new MutationObserver(sync);
          observer.observe(row, { attributes: true, attributeFilter: ['class'] });
          toggles.set(row, { name, observer, labelledBy: row.getAttribute('aria-labelledby'), checked: row.getAttribute('aria-checked') });
          row.setAttribute('aria-labelledby', name.id);
          sync();
        }
      }
    };
    const restore = () => {
      if (!tabs.parentNode) return;
      menu.hidden = true;
      avatar.setAttribute('aria-expanded', 'false');
      avatar.setAttribute('aria-label', this._text('accountMenu'));
      if (originalLabelledBy === null) mentions.removeAttribute('aria-labelledby');
      else mentions.setAttribute('aria-labelledby', originalLabelledBy);
      describeMentions(false);
      for (const [row, role] of phoneRoles) {
        if (role === null) row.removeAttribute('role');
        else row.setAttribute('role', role);
      }
      phoneRoles.clear();
      for (const [row, { name, observer, labelledBy, checked }] of toggles) {
        observer.disconnect();
        name.remove();
        for (const [attribute, value] of [['aria-labelledby', labelledBy], ['aria-checked', checked]]) {
          if (value === null) row.removeAttribute(attribute);
          else row.setAttribute(attribute, value);
        }
      }
      toggles.clear();
      this._restoreMoves(placements);
      mentionsLabel.remove();
      you.remove();
      tabs.remove();
    };
    this._restorePhoneTabs = restore;
    const labelTabs = () => {
      if (!tabs.parentNode) return;
      window.i18n?.applyDOM?.(tabs);
      avatar.setAttribute('aria-label', this._text('tabYou') + ' · ' + this._text('accountMenu'));
      const label = this._text('drawerNavigation');
      tabs.setAttribute('aria-label', label);
      lists.setAttribute('aria-label', label);
      const count = badge.textContent;
      messages.setAttribute('aria-label', this._text('messages') + (count ? ' · ' + count : ''));
    };
    const place = () => {
      if (!this._phone.matches) { restore(); return; }
      if (tabs.parentNode) return;
      footer.appendChild(tabs);
      this._move(mentions, tabs, null, placements);
      this._move(avatar, tabs, null, placements);
      mentions.appendChild(mentionsLabel);
      mentions.setAttribute('aria-labelledby', mentionsLabel.id);
      avatar.appendChild(you);
      labelTabs();
      describeMentions(true);
      this._prepareAccountRows();
    };
    this._on(this._phone, 'change', place);
    this._on(document, 'haven:localechange', labelTabs);
    this._on(mentions, 'click', async event => {
      if (!tabs.parentNode || !window.app?._mentionsOpen) return;
      // From a DM, Haven switches channels and closes both drawers before starting the search.
      event.stopImmediatePropagation();
      await window.app._mentionsOpen();
      const search = document.getElementById('search-panel');
      if (!tabs.isConnected || !search || search.style.display === 'none') return;
      if (!document.getElementById('app-body')?.classList.contains('mobile-right-open')) document.getElementById('mobile-users-btn')?.click();
      // The drawer observer first releases the results from the inactive sidebar.
      queueMicrotask(() => {
        if (tabs.isConnected && search.style.display !== 'none') search.querySelector('#search-panel-close')?.focus();
      });
    }, true);
    place();
    return {
      messages: count => {
        badge.textContent = count;
        const name = this._text('messages');
        messages.setAttribute('aria-label', count ? name + ' · ' + count : name);
      },
      mentions: count => {
        mentionCount = count;
        if (tabs.parentNode) describeMentions(true);
      }
    };
  }

  _watchDmAvatars() {
    const list = document.getElementById('dm-list');
    if (!list) return;
    let closeLabel = this._text('closeConversation');
    const close = code => {
      const app = window.app;
      if (!code || !app?.channels?.some(ch => ch.code === code && ch.is_dm)) return;
      const visibleRows = () => [...list.querySelectorAll('.dm-item')].filter(row => row.getClientRects().length);
      const index = visibleRows().findIndex(row => row.dataset.code === code);
      app._setHiddenChannels([...app._getHiddenChannels(), code]);
      if (app._activeDMPip === code) app._closeDMPiP();
      if (app.currentChannel === code) {
        app._leaveDmForWelcome();
        this._selectList('messages');
      }
      app._renderChannels();
      const remaining = visibleRows();
      const next = remaining[Math.max(0, index)] || remaining.at(-1);
      if (next) list.dispatchEvent(new CustomEvent('habitat:focus-dm-row', { detail: next }));
      else document.querySelector('[data-habitat-new-dm]')?.focus();
    };
    const menu = document.getElementById('dm-ctx-menu');
    if (menu) {
      const hide = this._make('button', { type: 'button', class: 'channel-ctx-item', 'data-action': 'dm-hide', 'data-i18n': 'habitat.closeConversation' });
      hide.textContent = closeLabel;
      menu.insertBefore(hide, menu.querySelector('[data-action="dm-pin"]'));
      this._on(hide, 'click', () => {
        const code = window.app?._dmCtxMenuCode;
        window.app?._closeDmCtxMenu?.();
        close(code);
      });
    }
    const paint = (row, ch) => {
      const name = row.querySelector('.channel-name');
      if (!ch) return;
      const presence = ch.is_group ? null : window.app._dmPartnerPresence(ch);
      const label = name?.textContent.trim() || ch.dm_target?.username || '';
      const line = this._dmStatusLine(ch, presence);
      if (line) name?.setAttribute('data-habitat-dm-subtitle', line);
      else name?.removeAttribute('data-habitat-dm-subtitle');
      if (!ch.is_group && ch.dm_target) {
        let wrap = row.querySelector('[data-habitat-dm-avatar]');
        if (!wrap) {
          wrap = document.createElement('span');
          wrap.setAttribute('data-habitat-dm-avatar', '');
          row.prepend(wrap);
        }
        const face = this._syncDmFace(wrap, ch.dm_target, label, presence);
        this._paintPresence(face, presence);
      }
      let button = row.querySelector('[data-habitat-dm-close]');
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = row.tabIndex === 0 ? 0 : -1;
        button.setAttribute('data-habitat-dm-close', '');
        button.textContent = '×';
        button.addEventListener('click', event => { event.stopPropagation(); close(ch.code); });
        row.appendChild(button);
      }
      button.setAttribute('aria-label', closeLabel + ' · ' + label);
      button.setAttribute('title', closeLabel);
      this._paintDmCallMark(row);
    };
    const paintList = event => {
      const code = event?.detail?.channelCode;
      const userId = event?.detail?.userId;
      const rows = code && code !== HavenApi.currentChannel
        ? list.querySelectorAll(`.dm-item[data-code="${CSS.escape(code)}"]`) : list.querySelectorAll('.dm-item');
      if (!rows.length) return;
      const channels = new Map((window.app?.channels || [])
        .filter(ch => ch.is_dm && (userId == null || String(ch.dm_target?.id) === String(userId)))
        .map(ch => [ch.code, ch]));
      for (const row of rows) paint(row, channels.get(row.dataset.code));
    };
    this._on(document, 'haven:presence-change', paintList);
    this._on(document, 'haven:localechange', () => { closeLabel = this._text('closeConversation'); paintList(); });
    // Haven replaces the list's children when a name, pin or tag changes.
    this._dmAvatarObserver = new MutationObserver(paintList);
    this._dmAvatarObserver.observe(list, { childList: true });
    paintList();
  }

  _paintPresence(face, member) {
    const state = window.app._statusDotClass(member);
    const label = window.t(`app.profile.${state}`);
    const dot = face.querySelector('.habitat-presence-dot') || this._make('span', { role: 'img' }, face);
    if (dot.getAttribute('class') !== 'habitat-presence-dot ' + state) dot.setAttribute('class', 'habitat-presence-dot ' + state);
    if (dot.getAttribute('aria-label') !== label) {
      dot.setAttribute('aria-label', label);
      dot.setAttribute('title', label);
    }
    return dot;
  }

  // Every avatar in Habitat is a circle; a shape still saved on the server is ignored.
  _avatarArt(face, id) {
    // Grafit's generated artwork is keyed by the digits of an account ID.
    if (/^\d+$/.test(id)) face.setAttribute('data-habitat-avatar-id', id);
    return this._make('span', { 'data-habitat-face-art': '', class: 'avatar-circle', 'aria-hidden': 'true' }, face);
  }

  _memberFace(person, name) {
    const face = document.createElement('span');
    face.setAttribute('data-habitat-face', '');
    face.setAttribute('data-habitat-portrait', '');
    const art = this._avatarArt(face, person.id);
    art.textContent = Array.from(name || '?')[0].toLocaleUpperCase();
    face.style.setProperty('--habitat-avatar-color', window.app._getUserColor(person.username || name || ''));
    if (person.avatar?.startsWith('/uploads/')) {
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.dataset.animate = person.animateProfile === 'disabled' ? 'disabled' : 'trigger';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = person.avatar;
      image.draggable = false;
      art.appendChild(image);
    }
    if (person.border?.startsWith('/uploads/')) {
      const frame = document.createElement('span');
      frame.className = 'pfp-border';
      frame.dataset.border = person.border;
      frame.dataset.bt = JSON.stringify(person.borderTransform || []);
      frame.dataset.animate = person.animateProfile === 'disabled' ? 'disabled' : 'trigger';
      face.appendChild(frame);
    }
    return face;
  }

  _fixMemberPanel() {
    const panel = document.getElementById('right-sidebar');
    if (!panel) return;
    const shape = this._media.matches ? 'desktop' : 'compact';
    if (!panel.hasAttribute('data-habitat-fixed-members')) {
      // Haven restores the saved width inline. A previously floated panel can also have a height.
      for (const property of ['width', 'height']) {
        this._inlineRestores.push([panel, property, panel.style.getPropertyValue(property), panel.style.getPropertyPriority(property)]);
        panel.style.removeProperty(property);
      }
      this._setAttr(panel, 'data-habitat-fixed-members', shape);
    } else panel.setAttribute('data-habitat-fixed-members', shape);
    if (this._editingMembers) {
      const closed = shape === 'desktop' && HavenApi.Data.load('HabitatLayout', 'showMembers', '1') === '0';
      if (closed !== panel.hasAttribute('data-habitat-dock-closed')) this._setAttr(panel, 'data-habitat-dock-closed', closed ? '' : null);
    }
  }

  // A DM may open with only an ID and a name. Replace the picture when its
  // details arrive, and keep a playing avatar through status-only updates.
  // The running time of a DM call, in the band, the DM header and the DM row.
  // The clock ticks only while some DM has a call.
  _watchDmCalls() {
    const app = window.app;
    if (typeof app?._dmCallInfo !== 'function') return;
    let clock = null;
    const paint = () => {
      let live = false;
      for (const row of document.querySelectorAll('#dm-list .dm-item[data-code]')) live = this._paintDmCallMark(row) || live;
      // A call in a closed or scrolled-away conversation still keeps the header clock going.
      live ||= [...(app._dmCallLog?.keys() || [])].some(code => app._dmCallInfo(code));
      this._syncDmHeaders?.();
      this._paintDmCall?.();
      if (live && clock === null) clock = setInterval(paint, 1000);
      else if (!live && clock !== null) { clearInterval(clock); clock = null; }
    };
    this._on(document, 'haven:dm-call-change', paint);
    this._stopDmCallClock = () => { clearInterval(clock); clock = null; };
    paint();
  }

  // A small phone mark on a DM row while its conversation has a call.
  _paintDmCallMark(row) {
    const info = window.app?._dmCallInfo?.(row.dataset.code);
    const state = info ? (info.joined ? 'joined' : 'live') : null;
    let mark = [...row.children].find(node => node.hasAttribute('data-habitat-dm-call-mark'));
    if (!state) {
      mark?.remove();
      if (row.hasAttribute('data-habitat-dm-row-call')) row.removeAttribute('data-habitat-dm-row-call');
      return false;
    }
    if (!mark) {
      mark = document.createElement('span');
      mark.setAttribute('data-habitat-dm-call-mark', '');
      mark.setAttribute('data-habitat-mark', 'call');
      mark.setAttribute('role', 'img');
      row.insertBefore(mark, [...row.children].find(node => node.hasAttribute('data-habitat-dm-close')) || null);
    }
    const label = this._text('callInProgress');
    if (mark.getAttribute('aria-label') !== label) {
      mark.setAttribute('aria-label', label);
      mark.setAttribute('title', label);
    }
    if (row.getAttribute('data-habitat-dm-row-call') !== state) row.setAttribute('data-habitat-dm-row-call', state);
    return true;
  }

  _syncDmFace(host, target, name, presence) {
    const person = { ...window.app._memberById(target.id), ...target, ...presence };
    const previous = host.firstElementChild;
    const key = JSON.stringify([person.id, person.username, name, person.avatar,
      person.border, person.borderTransform, person.animateProfile]);
    if (previous?._habitatFaceKey === key) return previous;
    const face = this._memberFace(person, name);
    face._habitatFaceKey = key;
    if (previous?.hasAttribute('data-habitat-face')) previous.remove();
    else if (!previous) host.textContent = '';
    host.prepend(face);
    return face;
  }

  _dmStatusLine(channel, presence) {
    if (channel.is_group) {
      const count = channel.group_members?.length;
      return count == null ? '' : this._text(count === 1 ? 'dmMemberOne' : 'dmMemberMany', { n: count });
    }
    return presence?.statusText || '';
  }

  _openDmProfile(userId, anchor) {
    const app = window.app;
    if (!userId) return;
    clearTimeout(app._hoverProfileTimer);
    clearTimeout(app._hoverCloseTimer);
    clearTimeout(app._hoverAutoCloseTimer);
    clearTimeout(app._hoverFadeTimeout);
    const popup = document.getElementById('profile-popup');
    if (popup && app._openProfileUserId === userId) {
      if (app._isHoverPopup) app._promoteHoverPopup(popup);
      else app._closeProfilePopup();
      return;
    }
    app._isHoverPopup = false;
    app._hoverTarget = null;
    app._profilePopupAnchor = anchor;
    app.socket.emit('get-user-profile', { userId });
  }

  _buildThreadHeader() {
    const close = document.getElementById('thread-panel-close');
    const host = close?.parentElement;
    const title = document.getElementById('thread-panel-title');
    const preview = document.getElementById('thread-parent-preview');
    const popout = document.getElementById('thread-panel-pip');
    const select = document.getElementById('thread-panel-select');
    if (!host || !title || !preview || !popout || !select) return;

    // Haven fills the root preview again when decrypted history arrives.
    const heading = this._make('div', { 'data-habitat-thread-heading': '' });
    host.insertBefore(heading, title);
    this._move(preview, heading);
    this._move(title, heading);
    this._setAttr(title, 'data-i18n', null);
    this._setAttr(close, 'aria-label', window.t('modals.common.close'));
    this._setAttr(close, 'data-i18n-aria-label', 'modals.common.close');
    const more = this._make('button', { type: 'button', class: 'icon-btn small', id: 'habitat-thread-more',
      'aria-label': window.t('users.more_actions'), 'data-i18n-aria-label': 'users.more_actions' });
    host.insertBefore(more, close);
    more.appendChild(this._icon('M4 12h2m5 0h2m5 0h2'));
    const menu = this._newMenu(host, 'thread');
    this._move(popout, menu);
    this._move(select, menu);
    this._bindMenu(more, menu);
  }

  _buildPipReadingMenu(host) {
    const app = window.app;
    const more = this._make('button', { id: 'habitat-dm-pip-more', type: 'button', class: 'icon-btn small', 'data-habitat-dm-action': 'more',
      'aria-haspopup': 'menu', 'data-i18n-aria-label': 'app.input_bar.plus_btn', 'data-i18n-title': 'app.input_bar.plus_btn',
      'aria-label': window.t('app.input_bar.plus_btn'), title: window.t('app.input_bar.plus_btn') });
    host.insertBefore(more, document.getElementById('dm-pip-fullscreen'));
    this._make('span', { 'data-habitat-mark': 'more', 'aria-hidden': 'true' }, more).textContent = '⋯';
    const menu = this._newMenu(host, 'dm-pip');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', more.id);
    this._bindMenu(more, menu, () => {
      menu.replaceChildren();
      for (const [mark, id, labelKey] of [['pin', 'pinned-toggle-btn', 'header.pinned_messages'],
        ['search', 'search-toggle-btn', 'header.search_messages']]) {
        if (!document.getElementById(id)) continue;
        const label = window.t(labelKey) + ' · ' + window.t('media.open_full_pane');
        const row = this._make('button', { type: 'button', role: 'menuitem', 'data-habitat-label': label,
          'aria-label': label, 'data-habitat-open-dm-tool': id }, menu);
        this._make('span', { 'data-habitat-mark': mark, 'aria-hidden': 'true' }, row).textContent = mark === 'pin' ? '📌' : '🔍';
      }
    });
    this._on(menu, 'click', async event => {
      const id = event.target.closest('button')?.getAttribute('data-habitat-open-dm-tool');
      const code = app._activeDMPip;
      if (!id || !code) return;
      app._closeDMPiP();
      const switching = app.switchChannel(code, { focusComposer: false });
      const view = app._openingView;
      await switching;
      // Looking up an encryption key can outlast the layout, a new PiP, or
      // a visit to another conversation and back to the same code.
      if (!host.contains(menu) || app.currentChannel !== code || app._openingView !== view || app._activeDMPip) return;
      const toggle = document.getElementById(id);
      if (id === 'search-toggle-btn') {
        if (document.getElementById('search-container')?.style.display === 'flex') document.getElementById('search-input')?.focus();
        else toggle?.click();
      } else {
        if (document.getElementById('pinned-panel')?.style.display !== 'block') toggle?.click();
        document.getElementById('pinned-close')?.focus();
      }
    });
  }

  _buildDmHeaders() {
    const app = window.app;
    const mainTitle = document.getElementById('channel-header-name');
    const pipTitle = document.getElementById('dm-pip-title');
    const faceWrap = document.getElementById('dm-pip-avatar-wrap');
    const find = code => app.channels?.find(ch => ch.code === code && ch.is_dm);
    const updates = [];
    const observer = this._dmHeaderObserver = new MutationObserver(() => sync());
    const sync = () => { updates.forEach(update => update()); this._syncDmPanel?.(); };
    this._syncDmHeaders = sync;
    const build = (title, pip) => {
      const host = title?.parentNode;
      const actions = pip ? host : this._region('channel-header')?.querySelector('.voice-controls');
      if (!host || !actions || (pip && !faceWrap)) return;
      const channel = () => find(pip ? app._activeDMPip : app.currentChannel);
      const identity = this._make('div', { 'data-habitat-dm-heading': '' });
      host.insertBefore(identity, pip ? faceWrap : title);
      const avatar = this._make('button', { type: 'button', 'data-habitat-header-avatar': '' }, identity);
      this._on(avatar, 'click', () => {
        const ch = channel();
        if (ch && !ch.is_group) this._openDmProfile(ch.dm_target?.id, avatar);
      });
      const groupFace = this._make('span', { 'data-habitat-header-group': '', 'aria-hidden': 'true' }, identity);
      this._make('span', { 'data-habitat-mark': 'members' }, groupFace).textContent = '👥';
      const copy = this._make('div', { 'data-habitat-dm-heading-text': '' }, identity);
      const name = pip ? title : this._make('h3', {}, copy);
      if (pip) {
        this._move(faceWrap, avatar);
        this._move(title, copy);
      }
      const status = this._make('span', { 'data-habitat-dm-status': '' }, copy);
      const callLine = this._make('span', { 'data-habitat-dm-call-line': '', hidden: '' }, copy);
      const action = (key, icon, activate) => {
        const button = this._make('button', { type: 'button', class: 'icon-btn small', 'data-habitat-dm-action': key });
        actions.insertBefore(button, pip ? document.getElementById('dm-pip-fullscreen') : actions.firstElementChild);
        this._make('span', { 'data-habitat-mark': key, 'aria-hidden': 'true' }, button).textContent = icon;
        this._on(button, 'click', () => { if (!button.hidden && channel()) activate(channel()); });
        return button;
      };
      const add = action('plus', '+', ch => app._openGroupPicker({ code: ch.code }));
      const call = action('call', '📞', ch => app._joinVoice(ch.code));
      const sheet = !pip && document.getElementById('habitat-channel-actions-sheet');
      if (sheet) {
        // Keep Call and More in the phone header. The sheet uses the same Add People button.
        const placeAdd = () => {
          const parent = this._phone.matches ? sheet : actions;
          if (add.parentNode !== parent) parent.insertBefore(add, parent === sheet ? sheet.querySelector('[data-habitat-channel-management]') : call.nextSibling);
        };
        this._on(this._phone, 'change', placeAdd);
        placeAdd();
      }
      if (pip) this._buildPipReadingMenu(host);
      const canAdd = ch => ch?.is_group && !app.user?.isGuest &&
        (ch.group_members?.length || 0) + (ch.group_pending?.length || 0) < 50;
      const update = () => {
        const ch = channel();
        identity.hidden = !ch;
        add.hidden = !canAdd(ch);
        // Desktop has Haven's live call button. Phones put theirs in the
        // channel menu, and a pop-out needs the call for its own DM code.
        call.hidden = !ch || (!pip && !this._phone.matches) || !app._voiceJoinAvailable?.(ch.code)
          || (app.voice?.inVoice && app.voice.currentChannel === ch.code);
        if (!ch) return;
        const partner = !ch.is_group && ch.dm_target;
        const presence = partner ? app._dmPartnerPresence(ch) : null;
        const stateLabel = partner ? window.t(`app.profile.${app._statusDotClass(presence)}`) : '';
        const label = ch.is_group ? app._groupName(ch) : partner && app._getNickname(partner.id, partner.username);
        const line = this._dmStatusLine(ch, presence) || stateLabel;
        if (status.textContent !== line) status.textContent = line;
        const info = app._dmCallInfo?.(ch.code);
        const callText = !info ? '' : info.ringing || info.elapsed > 0
          ? (info.ringing ? this._text('callRinging') : `${this._text('callLive')} · ${app._formatCallDuration(info.elapsed)}`)
          : this._text('callInProgress');
        callLine.hidden = !callText;
        if (callLine.textContent !== callText) callLine.textContent = callText;
        if (!pip && name.textContent !== label) name.textContent = label || title.textContent;
        avatar.hidden = !partner;
        groupFace.hidden = !ch.is_group;
        if (partner) {
          const profileLabel = [window.t('context.view_profile'), label, stateLabel].join(' · ');
          if (avatar.getAttribute('aria-label') !== profileLabel) {
            avatar.setAttribute('aria-label', profileLabel);
            avatar.setAttribute('title', profileLabel);
          }
          if (!pip) this._paintPresence(this._syncDmFace(avatar, partner, label, presence), presence);
        }
        for (const [button, key] of [[add, 'groups.add_people'], [call, app.voiceCounts?.[ch.code] ? 'calls.join' : 'calls.start']]) {
          const text = window.t(key).replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');
          if (button.getAttribute('aria-label') !== text) {
            button.setAttribute('aria-label', text);
            button.setAttribute('title', text);
          }
        }
      };
      updates.push(update);
      observer.observe(title, { childList: true, characterData: true, subtree: true });
    };
    build(mainTitle, false);
    build(pipTitle, true);
    if (!updates.length) return;
    // Channel snapshots refresh group membership, names and pictures. Haven
    // also relabels the native call button after any call's occupancy changes.
    for (const id of ['dm-list', 'voice-join-label']) {
      const node = document.getElementById(id);
      if (node) observer.observe(node, { childList: true });
    }
    this._on(this._phone, 'change', sync);
    this._on(document, 'haven:localechange', () => {
      if (app._activeDMPip) app._refreshDMPipHeader?.();
      sync();
    });
    this._on(document, 'haven:presence-change', event => {
      const code = event.detail?.channelCode;
      if (!code || code === app.currentChannel || code === app._activeDMPip) sync();
    });
    sync();
  }

  _drawDmProfile(card, profile) {
    const app = window.app;
    card.replaceChildren();
    app._applyProfileTheme(card, profile.profileTheme);
    const banner = this._make('div', { class: 'profile-popup-banner' }, card);
    // Without a banner colour a member's theme tints the cover, as on the card.
    const themed = card.matches('.has-profile-theme');
    app._paintProfileBanner(banner, app._safeHexColor(profile.bannerColor) || (themed ? null : app._getUserColor(profile.username)));
    app._setProfileBannerImage(banner, profile.banner, profile.animateProfile);
    const name = profile.displayName || profile.username;
    const face = this._memberFace(profile, name);
    card.appendChild(face);
    this._paintPresence(face, profile);
    const body = this._make('div', { class: 'profile-popup-body' }, card);
    const names = this._make('div', { class: 'profile-popup-names' }, body);
    this._make('strong', { class: 'profile-popup-displayname' }, names).textContent = name;
    this._make('span', { class: 'profile-popup-username' }, names).textContent = '@' + profile.username;
    const status = this._make('div', { class: 'profile-popup-status-text' }, names);
    const channel = app.channels?.find(item => item.code === app.currentChannel);
    status.textContent = (channel && app._dmPartnerPresence(channel)?.statusText) ?? profile.statusText ?? '';
    status.hidden = !status.textContent;
    const details = this._make('div', { class: 'profile-popup-details' }, body);
    const field = (label, value, cls) => {
      if (!value) return;
      this._make('div', { class: 'profile-popup-section-label' }, details).textContent = label;
      this._make('div', { class: cls }, details).textContent = value;
    };
    field(this._text('aboutMe'), profile.bio, 'profile-popup-bio');
    field(window.t('users.member_since_label'), profile.createdAt &&
      app._fmtDate(profile.createdAt, { year: 'numeric', month: 'short', day: 'numeric' }), 'profile-popup-join-date');
    // Accounts and DMs belong to this server. Linked servers do not disclose membership.
    field(this._text('mutualServers'), app.serverSettings?.server_name || app.serverSettings?.server_name_effective, 'profile-popup-server');
    const label = this._make('label', { class: 'profile-popup-section-label', for: 'habitat-dm-note' }, details);
    label.textContent = this._text('noteHeading');
    const key = this._profileNoteKey(profile.id);
    const note = this._make('textarea', { id: 'habitat-dm-note', maxlength: '500', rows: '2',
      'aria-describedby': 'habitat-dm-note-hint', placeholder: window.t('mod_cases.add_note') }, details);
    this._make('small', { id: 'habitat-dm-note-hint', class: 'settings-hint' }, details).textContent = this._text('noteHint');
    const full = this._make('button', { type: 'button', class: 'btn-sm', 'data-i18n': 'habitat.fullProfile' }, body);
    full.textContent = this._text('fullProfile');
    full.addEventListener('click', () => this._openDmProfile(profile.id, full));
    const read = () => {
      try { note.value = (localStorage.getItem(key) || '').slice(0, 500); } catch { /* Storage may be disabled. */ }
    };
    read();
    // The profile card saves the same note, and this panel stays open beside it.
    this._readDmNote = () => { if (card.contains(note) && document.activeElement !== note) read(); };
    note.addEventListener('focus', read);
    // Saved trimmed, like the card. The field keeps what is typed so a space can start the next word.
    let warned = false;
    note.addEventListener('input', () => {
      const value = note.value.trim().slice(0, 500);
      try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
      } catch {
        // Without storage every keystroke fails; say so once.
        if (!warned) app._showToast(window.t('badges.save_failed'), 'error');
        warned = true;
      }
    });
  }

  _profileNoteKey(userId) {
    return 'habitat_profile_note_' + window.app.user.id + '_' + userId;
  }

  _buildMemberToggle() {
    const mobile = document.getElementById('mobile-users-btn');
    const toggle = document.getElementById('sidebar-toggle-btn');
    const sidebar = document.getElementById('right-sidebar');
    const body = document.getElementById('app-body');
    if (!mobile || !toggle || !sidebar || !body) return;
    const button = this._make('button', { type: 'button', 'data-habitat-room-members': '', 'aria-controls': 'right-sidebar' });
    mobile.parentNode.insertBefore(button, mobile);
    this._setAttr(mobile, 'data-habitat-replaced', '');
    const icon = this._make('span', { 'data-habitat-mark': 'members', 'aria-hidden': 'true' }, button);
    icon.textContent = '👥';
    // Haven's phone button is called "All Members", which is the name of the
    // directory in the Members panel; this one only shows or hides the list.
    const results = document.getElementById('search-panel');
    const title = !this._media.matches && sidebar.querySelector('[data-haven-region="member-list"] .panel-title');
    let heading;
    if (title) {
      heading = this._make('div', { 'data-habitat-member-heading': '' });
      title.parentNode.insertBefore(heading, title);
      this._move(title, heading);
    }
    let showMembers = HavenApi.Data.load('HabitatLayout', 'showMembers', '1') !== '0';
    const sidebarOpen = () => this._media.matches
      ? (partner() ? !sidebar.classList.contains('collapsed') : showMembers)
      : body.classList.contains('mobile-right-open');
    const app = window.app;
    const roster = this._region('member-list');
    const panel = this._make('section', { id: 'habitat-dm-profile', hidden: '' });
    roster?.parentNode.insertBefore(panel, roster);
    const partner = () => {
      const ch = app.channels?.find(item => item.code === app.currentChannel);
      return ch?.is_dm && !ch.is_group && !ch.is_self_dm && ch.dm_target?.id !== app.user?.id ? ch.dm_target : null;
    };
    let socket, current, loaded;
    const receive = profile => {
      if (profile.id !== current || partner()?.id !== current || loaded) return;
      loaded = profile;
      panel.setAttribute('aria-label', profile.displayName || profile.username);
      this._drawDmProfile(panel, profile);
    };
    const request = () => {
      const id = current;
      if (socket !== app.socket) {
        socket?.off('user-profile', receive);
        socket = app.socket;
        socket?.on('user-profile', receive);
      }
      HabitatSurface.wait(panel, 'habitat.profileFailed', () => { if (current === id) request(); }, socket, 'status');
      if (socket?.connected) socket.emit('get-user-profile', { userId: id, habitatDock: true });
    };
    this._stopDmProfile = () => {
      current = null;
      panel.replaceChildren();
      socket?.off('user-profile', receive);
    };
    const originalLabel = sidebar.getAttribute('aria-labelledby');
    this._setAttr(sidebar, 'aria-labelledby', originalLabel);
    this._setAttr(sidebar, 'data-habitat-dock-closed', null);
    const syncPressed = () => {
      const open = sidebarOpen();
      const showingMembers = open && results?.style.display !== 'flex';
      const person = partner();
      button.hidden = this._media.matches && !person;
      if (this._media.matches && !open) sidebar.setAttribute('data-habitat-dock-closed', '');
      else sidebar.removeAttribute('data-habitat-dock-closed');
      const id = showingMembers && person ? person.id : null;
      // Hiding the profile drops its focus to the page, so note it first for the toggle below.
      const focusedInside = sidebar.contains(document.activeElement);
      panel.hidden = !id;
      if (current !== id) {
        current = id;
        loaded = null;
        body.scrollTop = 0;
        panel.replaceChildren();
        app._applyProfileTheme?.(panel, null);
        if (id) request();
      }
      if (id) {
        panel.setAttribute('aria-label', loaded?.displayName || loaded?.username || person.display_name || person.displayName || person.username);
        sidebar.setAttribute('aria-labelledby', panel.id);
      } else if (originalLabel !== null) sidebar.setAttribute('aria-labelledby', originalLabel);
      else sidebar.removeAttribute('aria-labelledby');
      icon.setAttribute('data-habitat-mark', person ? 'user' : 'members');
      const label = person ? this._text(showingMembers ? 'hideUserProfile' : 'showUserProfile')
        : this._text(showingMembers ? 'hideMemberList' : 'showMemberList');
      button.setAttribute('aria-pressed', String(showingMembers));
      button.setAttribute('title', label);
      button.setAttribute('aria-label', label);
      // The drawer covers the header. Keep its one toggle in reach on either side of opening it.
      if (!this._media.matches) {
        const inHeading = showingMembers && !person && heading;
        const parent = open ? (inHeading || sidebar) : mobile.parentNode;
        if (button.parentNode !== parent) {
          const focused = document.activeElement === button || (!open && focusedInside);
          parent.insertBefore(button, open ? (parent === sidebar ? sidebar.firstElementChild : null) : mobile);
          if (focused) {
            // The phone drawer observer releases the destination's inert state after this move.
            if (parent.closest('[inert]')) queueMicrotask(() => {
              if (button.parentNode === parent && !button.closest('[inert]')) button.focus({ preventScroll: true });
            });
            else button.focus({ preventScroll: true });
          }
        }
      }
    };
    const settings = document.getElementById('layout-style-subsection');
    if (settings && this._media.matches) {
      const label = this._make('label', { class: 'checkbox-row' });
      settings.appendChild(label);
      const input = this._make('input', { type: 'checkbox', 'data-habitat-members-setting': '' }, label);
      input.checked = showMembers;
      const caption = this._make('span', { 'data-i18n': 'habitat.showMemberList' }, label);
      caption.textContent = this._text('showMemberList');
      this._on(input, 'change', () => {
        showMembers = input.checked;
        HavenApi.Data.save('HabitatLayout', 'showMembers', showMembers ? '1' : '0');
        syncPressed();
      });
    }
    this._syncDmPanel = syncPressed;
    this._on(document, 'haven:presence-change', () => {
      const face = loaded && panel.querySelector('[data-habitat-face]');
      if (face && partner()?.id === current) {
        const channel = app.channels.find(item => item.code === app.currentChannel);
        const person = app._dmPartnerPresence(channel) || loaded;
        this._paintPresence(face, person);
        const status = panel.querySelector('.profile-popup-status-text');
        const text = person.statusText ?? loaded.statusText ?? '';
        if (status.textContent !== text) status.textContent = text;
        status.hidden = !text;
      }
    });
    this._on(document, 'haven:localechange', () => {
      syncPressed();
      if (!loaded) return;
      // The redraw replaces the note field; a member typing in it keeps their place.
      const typing = document.activeElement?.id === 'habitat-dm-note' && panel.contains(document.activeElement)
        && document.activeElement;
      this._drawDmProfile(panel, loaded);
      const note = typing && panel.querySelector('#habitat-dm-note');
      if (!note) return;
      note.focus({ preventScroll: true });
      note.value = typing.value;
      note.setSelectionRange?.(typing.selectionStart, typing.selectionEnd, typing.selectionDirection);
    });
    this._on(this._phone, 'change', syncPressed);
    this._drawerObserver = new MutationObserver(syncPressed);
    this._drawerObserver.observe(this._media.matches ? sidebar : body, { attributes: true, attributeFilter: ['class'] });
    if (results) this._drawerObserver.observe(results, { attributes: true, attributeFilter: ['style'] });
    syncPressed();
    this._on(button, 'click', () => {
      if (button.hidden) return;
      const native = this._media.matches ? toggle : mobile;
      if (results?.style.display !== 'flex') return native.click();
      // Search occupies the members panel and may have temporarily expanded it.
      window.app._searchClose();
      if (!sidebarOpen()) native.click();
      button.focus();
    });
  }

  // Runs after _buildMemberToggle, which may wrap the title in a phone heading.
  _buildMemberDirectory() {
    // The directory sits beside the Members title as a small icon button, as
    // Discord keeps list tools in a panel's header. A full-width button under
    // the list outweighed the list it belongs to. It follows Haven's real
    // button, which the server menu also offers, for its label and permission.
    const directory = document.getElementById('sidebar-members-btn');
    const memberTitle = this._region('member-list')?.querySelector('.panel-title');
    if (directory && memberTitle) {
      const open = this._make('button', {
        type: 'button', 'data-habitat-directory': '',
        'data-i18n-title': 'modals.all_members.title', 'data-i18n-aria-label': 'modals.all_members.title'
      });
      memberTitle.parentNode.insertBefore(open, memberTitle.nextSibling);
      this._make('span', { 'data-habitat-mark': 'members', 'aria-hidden': 'true' }, open).textContent = '👥';
      const mirror = () => {
        const label = directory.title || directory.getAttribute('aria-label') || '';
        if (open.title !== label) open.title = label;
        if (open.getAttribute('aria-label') !== label) open.setAttribute('aria-label', label);
        const hidden = directory.style.display === 'none' || directory.hidden;
        if (open.hidden !== hidden) open.hidden = hidden;
      };
      mirror();
      this._directoryObserver = new MutationObserver(mirror);
      this._directoryObserver.observe(directory, { attributes: true, attributeFilter: ['style', 'title', 'hidden'] });
      this._on(open, 'click', () => directory.click());
    }
  }

  _watchPhoneDrawers() {
    const workspace = this._region('workspace');
    const hamburger = document.getElementById('mobile-menu-btn');
    if (!workspace || !hamburger) return;
    const sync = () => {
      this._releasePhoneDrawers?.();
      this._releasePhoneDrawers = null;
      if (this._phone.matches) this._installPhoneDrawers(workspace, hamburger);
    };
    this._on(this._phone, 'change', sync);
    sync();
  }

  _installPhoneDrawers(workspace, hamburger) {
    const nav = this._region('navigation-sidebar');
    const rail = this._region('server-rail');
    const members = this._region('context-sidebar');
    const main = this._region('main');
    const membersButton = document.querySelector('[data-habitat-room-members]');
    const side = () => workspace.classList.contains('mobile-sidebar-open') ? 'left'
      : workspace.classList.contains('mobile-right-open') ? 'right' : null;
    const open = which => (which === 'left' ? hamburger : membersButton)?.click();
    const close = () => window.app?._closeMobilePanels();
    // Tablet and phone share one compact layout. Give the phone listeners
    // their own lifetime so rotation also releases an unfinished gesture.
    const cleanup = [];
    const listen = (node, type, listener, options) => {
      node.addEventListener(type, listener, options);
      cleanup.push(() => node.removeEventListener(type, listener, options));
    };
    this._releasePhoneDrawers = () => { for (const release of cleanup.reverse()) release(); };
    if (nav) cleanup.push(this._watchDrawerActions(nav, listen));
    const originalInert = new Map([nav, rail, members, main].filter(Boolean).map(el => [el, el.getAttribute('inert')]));
    const setInert = (el, inert) => {
      if (!el) return;
      const value = originalInert.get(el);
      if (inert || value != null) el.setAttribute('inert', value ?? '');
      else el.removeAttribute('inert');
    };
    cleanup.push(() => { for (const el of originalInert.keys()) setInert(el, false); });
    let previous, opener;
    const syncFocus = () => {
      const current = side();
      if (current === previous) return;
      const active = document.activeElement;
      const region = current === 'right' ? members : nav;
      if (current && !previous) opener = current === 'right' ? membersButton : hamburger;
      setInert(nav, current !== 'left');
      setInert(rail, current !== 'left');
      setInert(members, current !== 'right');
      setInert(main, Boolean(current));
      if (current && region && !region.contains(active) && !active?.closest('.modal-overlay, [data-habitat-dialog]')) {
        // The current channel or DM can be below a collapsed group. Only
        // focus a row in the visible list, and fall back to its close button.
        const list = current === 'right' ? region.querySelector('#online-users')
          : region.querySelector(this._list === 'messages' ? '#dm-list' : '#channel-list');
        const shown = el => el.getClientRects().length;
        const rows = selector => [...list?.querySelectorAll(selector) || []].filter(shown);
        // The list's roving stop is the row it can focus. Haven's active row
        // carries no tabindex, so focus() on it did nothing and left focus on
        // the body behind an inert page. Lend it -1 until it loses focus.
        const row = rows('[role="listitem"][tabindex="0"]')[0] || rows('[role="listitem"].active')[0];
        if (row && !row.hasAttribute('tabindex')) {
          row.tabIndex = -1;
          row.addEventListener('blur', () => { if (row.getAttribute('tabindex') === '-1') row.removeAttribute('tabindex'); }, { once: true });
        }
        const results = current === 'right' && region.querySelector('#search-panel');
        const searchClose = results?.getClientRects?.().length && results.querySelector('#search-panel-close');
        const focusable = el => el && !el.disabled && shown(el) && el.matches('button, a[href], input, select, textarea, [tabindex]');
        const candidates = current === 'right' ? [searchClose, row, membersButton]
          : [row, list?.getAttribute('tabindex') != null && list, region.querySelector('[data-habitat-jump]'), region.querySelector('#mobile-sidebar-close'),
            [...region.querySelectorAll('button, a[href], input, [tabindex="0"]')].find(el => focusable(el))];
        for (const target of candidates) {
          if (!focusable(target)) continue;
          target.focus({ preventScroll: true });
          if (document.activeElement === target) break;
        }
      } else if (!current && previous && (!active || active === document.body ||
          nav?.contains(active) || rail?.contains(active) || members?.contains(active))) {
        opener?.focus({ preventScroll: true });
      }
      previous = current;
    };
    const observer = new MutationObserver(syncFocus);
    observer.observe(workspace, { attributes: true, attributeFilter: ['class'] });
    cleanup.push(() => observer.disconnect());
    syncFocus();

    const stopDrag = this._phoneDrawerGestures(workspace, side, open, close, membersButton, listen);
    cleanup.push(stopDrag);
    const root = document.documentElement;
    const gestureAttr = 'data-habitat-gestures';
    const original = root.getAttribute(gestureAttr);
    cleanup.push(() => {
      if (original == null) root.removeAttribute(gestureAttr);
      else root.setAttribute(gestureAttr, original);
    });
    const configure = on => {
      stopDrag();
      if (on) root.setAttribute(gestureAttr, '');
      else root.removeAttribute(gestureAttr);
    };
    const enabled = HavenApi.Data.load('HabitatLayout', 'gestures', '1') !== '0';
    configure(enabled);
    const settings = document.getElementById('layout-style-subsection');
    if (settings) {
      const label = document.createElement('label');
      label.className = 'checkbox-row';
      const input = this._make('input', { type: 'checkbox', 'data-habitat-gesture-setting': '' }, label);
      input.checked = enabled;
      const caption = this._make('span', { 'data-i18n': 'habitat.swipePanels' }, label);
      caption.textContent = this._text('swipePanels');
      settings.appendChild(label);
      cleanup.push(() => label.remove());
      listen(input, 'change', () => {
        configure(input.checked);
        HavenApi.Data.save('HabitatLayout', 'gestures', input.checked ? '1' : '0');
      });
    }
    listen(window, 'keydown', event => {
      if (!plainEscape(event) || !side() || this._frontSurface()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }, true);
    this._phoneBack(side, open, listen);
  }

  _watchDrawerActions(nav, on) {
    const headings = '#channels-toggle, #dm-toggle-header';
    const marks = {
      'arrange-channels-btn': 'move', 'organize-channels-btn': 'clipboard', 'sub-channel-panel-btn': 'thread',
      'dm-sort-btn': 'bars', 'organize-dms-btn': 'clipboard'
    };
    const available = heading => [...heading.querySelectorAll('button')].filter(button =>
      marks[button.id] && !button.disabled && button.getClientRects().length);
    let menu;
    const close = () => { menu?.remove(); menu = null; };
    on(nav, 'contextmenu', event => {
      const heading = event.target.closest(headings);
      if (!heading) return;
      const tools = available(heading);
      if (!tools.length) return;
      event.preventDefault();
      close();
      menu = document.createElement('div');
      menu.setAttribute('class', 'channel-ctx-menu');
      menu.setAttribute('aria-label', heading.querySelector('.section-label-text').textContent);
      document.body.appendChild(menu);
      // The heading itself is not focusable. Return to Add when an action leaves the list in place.
      const opener = heading.querySelector('[data-habitat-add-button], [data-habitat-new-dm]') || tools[0];
      for (const source of tools) {
        const button = this._make('button', { type: 'button', class: 'channel-ctx-item' }, menu);
        this._make('span', { 'data-habitat-mark': marks[source.id], 'aria-hidden': 'true' }, button);
        this._make('span', {}, button).textContent = window.t(source.getAttribute('data-i18n-title'));
        button.addEventListener('click', event => {
          // The original tap must not reach the outside-click handler of the menu opened by Sort.
          event.stopPropagation();
          close();
          opener.focus({ preventScroll: true });
          if (source.isConnected && !source.disabled && source.getClientRects().length) source.click();
        });
      }
      window.app._focusContextMenu(menu, opener);
      const rect = heading.getBoundingClientRect();
      menu.style.left = rect.left + 'px';
      menu.style.top = rect.bottom + 4 + 'px';
      window.app._fitCtxMenu(menu, rect);
      menu.addEventListener('close', close, { once: true });
    });
    on(document, 'pointerdown', event => {
      if (menu && !menu.contains(event.target) && !event.target.closest('[data-habitat-sheet-scrim]')) close();
    }, true);
    const rowAt = target => {
      if (nav.hasAttribute('inert')) return null;
      const control = target.closest('a, button, .channel-badge, .channel-collapse-arrow');
      if (control && !control.matches('.channel-name')) return null;
      const heading = target.closest(headings);
      if (heading) return available(heading).length ? heading : null;
      if (window.app?._arranging) return null;
      return target.closest('.channel-item[data-code], .category-label[data-short-name-menu]');
    };
    const cancel = this._watchPhoneHold(nav, on, rowAt, (row, x, y) => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    });
    return () => { cancel(); close(); };
  }

  _phoneDrawerGestures(workspace, side, open, close, membersButton, listen) {
    let drag = null;
    let released = -Infinity;
    const modalOpen = () => Boolean(this._phoneSheet || document.fullscreenElement || document.webkitFullscreenElement ||
      [...document.querySelectorAll('.modal-overlay, [data-habitat-dialog], #quick-switcher-overlay, #image-lightbox, #video-lightbox')]
        .some(node => !node.hidden && node.style.display !== 'none' && node.getClientRects().length));
    const attr = 'data-habitat-dragging';
    const original = workspace.getAttribute(attr);
    // The drag offset is written on the moving drawers and the scrim only, and
    // the CSS registers it as not inherited. On the workspace it restyled every
    // message, member and channel row on each touchmove.
    const targets = which => [...(which === 'left' ? ['server-rail', 'navigation-sidebar'] : ['context-sidebar'])
      .map(name => this._region(name)), document.getElementById('mobile-overlay')].filter(Boolean);
    const cancel = () => {
      if (!drag) return;
      workspace.removeEventListener('touchmove', move);
      if (drag.side) {
        if (original == null) workspace.removeAttribute(attr);
        else workspace.setAttribute(attr, original);
        for (const [node, name, value, priority] of drag.saved) {
          if (value) node.style.setProperty(name, value, priority);
          else node.style.removeProperty(name);
        }
      }
      drag = null;
    };
    const move = event => {
      if (!drag || event.touches.length !== 1 || this._phoneSheet) return cancel();
      const point = event.touches[0];
      const dx = point.clientX - drag.startX;
      if (!drag.side) {
        const dy = point.clientY - drag.startY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        if (Math.abs(dx) <= 1.5 * Math.abs(dy) || modalOpen()) return cancel();
        const which = drag.open || (dx > 0 ? 'left' : 'right');
        if ((drag.open === 'left' && dx >= 0) || (drag.open === 'right' && dx <= 0)) return cancel();
        if (which === 'right' && !drag.open && (!membersButton?.getClientRects().length ||
            membersButton.disabled || getComputedStyle(membersButton).visibility === 'hidden')) return cancel();
        const width = name => this._region(name)?.getBoundingClientRect().width || 0;
        drag.width = which === 'left' ? width('server-rail') + width('navigation-sidebar') : width('context-sidebar');
        if (!drag.width) return cancel();
        drag.side = which;
        drag.targets = targets(which);
        drag.saved = drag.targets.flatMap(node => ['--hb-drag', '--hb-drag-ratio'].map(name =>
          [node, name, node.style.getPropertyValue(name), node.style.getPropertyPriority(name)]));
        workspace.setAttribute(attr, which);
      }
      if (event.cancelable) event.preventDefault();
      const distance = dx * (drag.side === 'left' ? 1 : -1);
      const shown = Math.min(drag.width, Math.max(0, (drag.open ? drag.width : 0) + distance));
      for (const node of drag.targets) {
        node.style.setProperty('--hb-drag', shown + 'px');
        node.style.setProperty('--hb-drag-ratio', String(shown / drag.width));
      }
      if (event.timeStamp - drag.sampleTime > 80) {
        drag.sampleX = drag.lastX;
        drag.sampleTime = drag.lastTime;
      }
      drag.lastX = point.clientX;
      drag.lastTime = event.timeStamp;
    };
    listen(workspace, 'touchstart', event => {
      cancel();
      if (!document.documentElement.hasAttribute('data-habitat-gestures') || event.touches.length !== 1 ||
          this._phoneSheet || habitatSwipeExcluded(event.target, workspace) ||
          event.target.closest('[inert], [data-haven-region="composer"], [data-habitat-sheet-scrim]')) return;
      const current = side();
      const area = current === 'left' ? '[data-haven-region="navigation-sidebar"], [data-haven-region="server-rail"], #mobile-overlay'
        : current === 'right' ? '[data-haven-region="context-sidebar"], #mobile-overlay' : '[data-haven-region="main"]';
      if (!event.target.closest(area)) return;
      const point = event.touches[0];
      const edge = 1.5 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
      if (point.clientX < edge || point.clientX > window.innerWidth - edge) return;
      drag = { startX: point.clientX, startY: point.clientY, sampleX: point.clientX, lastX: point.clientX,
        sampleTime: event.timeStamp, lastTime: event.timeStamp, open: current, side: null };
      // Observe only this touch with a cancelable listener. Its first
      // horizontal move must be cancelable before the browser starts panning.
      workspace.addEventListener('touchmove', move, { passive: false });
    }, { passive: true });
    listen(workspace, 'touchcancel', cancel, { passive: true });
    listen(workspace, 'touchend', event => {
      if (!drag?.side) return cancel();
      // A slow drag that snapped back and a committed drag both own the
      // release. Neither should also activate a server bubble or channel.
      if (event.cancelable) event.preventDefault();
      released = event.timeStamp;
      if (modalOpen() || side() !== drag.open) return cancel();
      const direction = (drag.side === 'left' ? 1 : -1) * (drag.open ? -1 : 1);
      const x = event.changedTouches[0].clientX;
      const velocity = direction * (x - drag.sampleX) / Math.max(1, event.timeStamp - drag.sampleTime);
      const commit = direction * (x - drag.startX) > .4 * drag.width || velocity > .35;
      const { side: which, open: wasOpen } = drag;
      if (commit) {
        if (wasOpen) close();
        else open(which);
        window.navigator?.vibrate?.(10);
      }
      cancel();
    }, { passive: false });
    listen(window, 'pointerdown', () => { released = -Infinity; }, true);
    listen(window, 'click', event => {
      if (!event.detail || event.timeStamp - released > 600) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      released = -Infinity;
    }, true);
    return cancel;
  }

  _frontSurface(stage) {
    const full = document.fullscreenElement || document.webkitFullscreenElement;
    const visible = el => el && !el.closest('[inert], [hidden]') && el.getClientRects().length &&
      getComputedStyle(el).visibility !== 'hidden';
    const find = selector => {
      const matches = [...(full || document).querySelectorAll(selector)].filter(visible);
      return matches.findLast(el => el.contains(document.activeElement)) || matches.at(-1);
    };
    // A confirmation can open above the sheet that launched it. Most of
    // these surfaces already close through Haven's single Escape handler.
    const notification = document.getElementById('habitat-notification-settings');
    if (notification) return notification;
    const picker = document.getElementById('sb-call-picker');
    if (picker?.open) return picker;
    const personal = document.querySelector('dialog[data-habitat-personal][open]');
    if (personal) return personal;
    const modal = document.activeElement?.closest('.modal-overlay');
    if (visible(modal) && !this._phoneSheet?.contains(document.activeElement)) return modal;
    if (this._phoneSheet && visible(this._phoneSheet)) return this._phoneSheet;
    const menu = find('[data-habitat-menu], [data-habitat-channel-tools][open], [data-habitat-connection], ' +
      '.channel-ctx-menu, .user-context-menu, .image-context-menu, .voice-user-menu, .profile-popup, #status-picker, ' +
      '.msg-toolbar-overflow, .thread-msg-overflow, #mobile-server-menu.open, #theme-popup, #search-filter-popover, ' +
      '#emoji-dropdown, #slash-dropdown, #mention-dropdown, #channel-dropdown, #persona-dropdown, #ferry-dropdown, ' +
      '#gif-slash-picker, .emoji-chooser, .lang-picker-list, .lp-size-menu, .tag-editor-popup, #tag-popup, ' +
      '.emoji-skin-menu, .quick-emoji-editor, .reaction-full-picker, .reaction-picker, #emoji-picker, #gif-picker, ' +
      '#format-picker, #e2e-dropdown, #composer-plus-btn[aria-expanded="true"]');
    const overlay = menu || find('.modal-overlay, [data-habitat-dialog], #quick-switcher-overlay, #image-lightbox, #video-lightbox');
    if (overlay) return overlay;
    // Search, pins and a docked thread can stay open behind the call.
    if (stage) return find('#voice-settings-panel') || full || (visible(stage) ? stage : null);
    return find('#voice-settings-panel, #search-container, #search-panel, #pinned-panel, #pins-pip-panel, .edit-textarea') || full ||
      find('#thread-panel, #dm-pip-panel, [data-habitat-call-stage][data-habitat-focus]');
  }

  _dismissPhoneSurface(surface) {
    const full = document.fullscreenElement || document.webkitFullscreenElement;
    // A synthetic Escape cannot exit native fullscreen. These panels also
    // own cleanup or drafts that must survive their close.
    if (surface === full) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
      return;
    }
    const reauth = surface.matches('.modal-overlay') && surface.querySelector('.reauth-cancel');
    if (reauth) return reauth.click();
    if (surface.id === 'thread-panel') return window.app._closeThread();
    if (surface.id === 'dm-pip-panel') return window.app._closeDMPiP();
    if (surface.id === 'voice-settings-panel') return document.getElementById('voice-settings-toggle')?.click();
    if (surface.id === 'search-panel') return document.getElementById('search-panel-close')?.click();
    if (surface.id === 'e2e-dropdown') return document.getElementById('e2e-menu-btn')?.click();
    if (surface.id === 'format-picker') return document.getElementById('format-btn')?.click();
    if (surface.id === 'composer-plus-btn') { window.app._closeComposerMenu(); surface.focus(); return; }
    const focused = document.activeElement;
    const field = surface.matches('#tag-popup, .tag-editor-popup') && surface.querySelector('input');
    const target = field || (surface.contains(focused) ? focused : surface.querySelector('[data-habitat-focused]') || surface);
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }

  _phoneBack(side, open, listen) {
    const history = window.history;
    // Some native shells finish identifying themselves only after the first
    // bridge message. An embedded Haven page never owns the outer Back stack.
    if (!history || window.app?._isMobileApp || window.parent !== window.self) return;
    const marker = 'habitatPhoneDrawer';
    let armed = history.state?.[marker] === true;
    const arm = () => {
      if (!armed && !window.app?._isMobileApp) {
        try {
          history.pushState({ ...history.state, [marker]: true }, '');
          armed = true;
        } catch { /* A browser that refuses history entries keeps its own Back action. */ }
      }
    };
    // Chromium may skip an entry pushed before the page has received a
    // user gesture. Arm it on the first activation in that case.
    if (window.navigator?.userActivation?.hasBeenActive === false) {
      listen(window, 'click', arm, true);
      listen(window, 'keydown', arm, true);
      listen(window, 'touchend', arm, { passive: true });
    } else arm();
    listen(window, 'popstate', event => {
      if (event.state?.[marker] === true) { armed = true; return; }
      if (!armed || window.app?._isMobileApp) return;
      armed = false;
      const surface = this._frontSurface();
      if (surface) {
        this._dismissPhoneSurface(surface);
        arm();
      } else if (side() !== 'left' || this._list === 'messages') {
        this._selectList?.('channels');
        if (side() !== 'left') open('left');
        arm();
      } else {
        // This pop only reached the underlying copy of the current URL.
        // Continue to the preceding page without installing another sentinel.
        history.back();
      }
    });
  }

  _wireVoiceMoves(list) {
    let drag = null;
    let highlight = null;
    const mark = row => {
      if (row === highlight) return;
      highlight?.removeAttribute('data-habitat-drop');
      highlight = row;
      row?.setAttribute('data-habitat-drop', '');
    };
    const destination = event => {
      const row = event.target.closest('.channel-item[data-code]') ||
        event.target.closest('.channel-voice-users')?.previousElementSibling;
      return drag && row?.hasAttribute('data-habitat-room-row') && row.dataset.code !== drag.from &&
        window.app.channels.some(ch => ch.code === row.dataset.code && ch.canMoveVoiceMembers) ? row : null;
    };
    // Haven's channel rearranger listens on this same list. Only participant drags belong to the call.
    this._on(list, 'dragstart', event => {
      const row = event.target.closest('.channel-voice-user[draggable="true"]');
      if (!row) return;
      event.stopImmediatePropagation();
      drag = { from: row.parentElement.previousElementSibling.dataset.code, userId: Number(row.dataset.userId) };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', row.dataset.username);
    }, true);
    this._on(list, 'dragover', event => {
      if (!drag) return;
      event.stopImmediatePropagation();
      const target = destination(event);
      mark(target);
      if (target) event.preventDefault();
    }, true);
    this._on(list, 'dragleave', event => { if (!list.contains(event.relatedTarget)) mark(null); });
    this._on(list, 'drop', event => {
      if (!drag) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = destination(event);
      if (target) window.app.socket.emit('voice-move-member', { ...drag, to: target.dataset.code });
      mark(null);
      drag = null;
    }, true);
    this._on(document, 'dragend', () => { mark(null); drag = null; });
    this._on(document, 'dragstart', () => {
      mark(null);
      drag = null;
    }, true);
  }

  _addSidebarActions(row, channel) {
    const app = window.app;
    const action = (mark, label, glyph, activate) => {
      const button = this._make('button', {
        type: 'button', tabindex: '-1', 'data-habitat-row-action': mark, title: label, 'aria-label': label
      }, row);
      const more = row.querySelector('.channel-more-btn');
      if (more) row.insertBefore(button, more);
      this._make('span', { 'data-habitat-mark': mark, 'aria-hidden': 'true' }, button).textContent = glyph;
      // The row goes away on every refresh; its children own their listeners.
      button.addEventListener('click', event => { event.stopPropagation(); activate(button); });
      button.addEventListener('dblclick', event => event.stopPropagation());
    };
    if (!channel) {
      if (app.user?.isAdmin || app._hasGlobalPerm?.('create_channel')) {
        action('plus', this._text('createChannel'), '+', button => this._toggleDialog(true, button));
      }
      return;
    }
    if (!app._arranging && row.hasAttribute('data-habitat-voice-room') && channel.voice_user_limit > 0) {
      const id = 'habitat-capacity-' + channel.code;
      const counter = this._make('span', { id, 'data-habitat-limit': channel.voice_user_limit }, row);
      row.insertBefore(counter, row.querySelector('.channel-more-btn'));
      row.setAttribute('aria-describedby', id);
    }
    // A child of a private channel inherits its invite restrictions. Kick alone only removes members in public rooms.
    const parent = channel.parent_channel_id && app.channels?.find(ch => ch.id === channel.parent_channel_id);
    const family = parent ? [channel, parent] : [channel];
    const privateRoom = family.some(ch => ch.is_private || ch.code_visibility === 'private');
    const canInvite = app.user?.isAdmin || (privateRoom
      ? channel.canInvitePrivate || family.some(ch => app.user?.id != null && ch.created_by === app.user.id)
      : app._hasGlobalPerm?.('invite_users') || app._hasGlobalPerm?.('manage_server'));
    if (canInvite || app._canAddChannelMembers?.(channel)) {
      const mark = canInvite && !row.hasAttribute('data-habitat-voice-room') ? 'invite' : 'members';
      const label = canInvite ? this._text('invite') : window.t('context_menu.channel.manage_members');
      action(mark, label, mark === 'invite' ? '+' : '👥', () => app._openAddChannelMembers(channel.code));
    }
    if (app.user?.isAdmin || channel.canManageSettings) {
      action('gear', this._text('editChannel'), '⚙', button => {
        app._openChannelCtxMenu(channel.code, button);
        const trigger = app._ctxMenuEl?.querySelector('[data-action="channel-functions"]');
        trigger?.click();
        if (!this._closeChannelSettings) trigger?.focus();
      });
    }
  }

  _buildVoiceRooms() {
    const list = document.getElementById('channel-list');
    const create = this._region('create-channel');
    if (!list || !window.app?._renderChannels) return;
    const section = this._make('section', { 'data-habitat-voice-section': '', 'aria-label': this._text('voiceRooms') });
    const emptyServer = this._make('div', { 'data-habitat-empty-server': '', hidden: '' });
    list.parentNode.insertBefore(emptyServer, list);
    this._make('p', { 'data-habitat-no-channels': '', class: 'surface-state', 'data-i18n': 'habitat.noChannels' }, emptyServer).textContent = this._text('noChannels');
    if (this._addForms) {
      const add = this._make('button', { type: 'button', class: 'btn-sm', 'data-i18n': 'habitat.add' }, emptyServer);
      add.textContent = this._text('add');
      this._on(add, 'click', () => this._toggleDialog(true, add));
    }
    section.showEmptyServer = empty => {
      emptyServer.hidden = !empty;
      if (empty) section.hidden = true;
    };
    section.addSidebarActions = (row, channel) => this._addSidebarActions(row, channel);
    const header = this._make('div', { 'data-habitat-room-heading': '' }, section);
    const toggle = this._make('button', { type: 'button', 'aria-expanded': 'true', 'aria-controls': 'habitat-voice-rooms' }, header);
    toggle.appendChild(this._icon('m6 9 6 6 6-6'));
    this._make('span', {}, toggle).textContent = this._text('voiceRooms');
    const rooms = this._make('div', { id: 'habitat-voice-rooms', 'data-habitat-rooms': '' }, section);
    this._make('p', { 'data-habitat-no-rooms': '', class: 'surface-state', role: 'status' }, section).textContent = this._text('emptyVoice');
    this._on(toggle, 'click', () => {
      rooms.hidden = !rooms.hidden;
      toggle.setAttribute('aria-expanded', String(!rooms.hidden));
    });
    if (create) {
      const add = this._make('button', { type: 'button', 'aria-label': this._text('addVoice'), title: this._text('addVoice') }, header);
      add.appendChild(this._icon('M12 5v14M5 12h14'));
      const syncCreate = () => { add.hidden = create.style.display === 'none'; };
      this._voiceCreateObserver = new MutationObserver(syncCreate);
      this._voiceCreateObserver.observe(create, { attributes: true, attributeFilter: ['style'] });
      syncCreate();
      this._on(add, 'click', () => {
        this._toggleDialog(true, add, 'b:voice_room');
      });
    }
    // The renderer keeps the original room buttons, moderation actions and live user rows.
    list.appendChild(section);
    this._voiceDirectory = section;
    // Rooms with a category sit in the list above the section, so moves are wired on the whole list.
    this._wireVoiceMoves(list);
    // Someone joining a room settles into the list, and someone leaving
    // lingers a moment as they fade. Haven redraws a room's whole list
    // whenever anyone in it changes state, so only a person who is new to
    // the room, or gone from it, counts.
    let known = null;  // room and person -> their row and its list, at the last painting
    const syncMedia = (row, code) => {
      const app = window.app;
      const voice = app.voice;
      const id = Number(row.dataset.userId);
      const inRoom = voice?.inVoice && voice.currentChannel === code;
      const self = id === app.user?.id;
      const cameraOn = inRoom && (self ? voice.isWebcamActive : voice.webcamUsers?.has(id));
      const camera = row.querySelector('[data-habitat-camera-mark]');
      if (cameraOn && !camera) {
        const label = this._text('cameraOn');
        this._make('span', { 'data-habitat-camera-mark': '', role: 'img', 'aria-label': label, title: label }, row);
      } else if (!cameraOn) camera?.remove();
      const live = row.querySelector('.cvu-live');
      if (live && !live.hasAttribute('data-habitat-live')) live.setAttribute('data-habitat-live', this._text('liveStream'));
      if (self) {
        // Haven's watch button is for peers. Our own broadcast only needs a label.
        const mark = row.querySelector('[data-habitat-self-live]');
        if (inRoom && voice.isScreenSharing) {
          if (!mark) this._make('span', { 'data-habitat-self-live': '' }, row).textContent = this._text('liveStream');
        } else mark?.remove();
      }
    };
    rooms.syncVoiceMarks = () => {
      for (const counter of list.querySelectorAll('[data-habitat-limit]')) {
        const count = window.app.voiceCounts?.[counter.parentElement.dataset.code] || 0;
        const value = count + '/' + counter.dataset.habitatLimit;
        if (counter.textContent !== value) counter.textContent = value;
      }
      // A camera signal can arrive without a roster change. Keep the row and its focused controls.
      for (const { row, home } of known?.values() || []) syncMedia(row, home.previousElementSibling?.dataset.code);
    };
    window.app._renderChannels();
    const paint = () => {
      const now = new Map();
      const rows = list.querySelectorAll('.channel-voice-user');
      for (const row of rows) {
        if (row.hasAttribute('data-habitat-leave')) continue;
        const home = row.parentElement;
        const key = `${home.previousElementSibling?.getAttribute('data-code')}:${row.getAttribute('data-user-id')}`;
        if (known && !known.has(key) && !row.querySelector('[data-habitat-face]')) {
          row.setAttribute('data-habitat-enter', '');
          // Rows are kept between redraws now, so the mark comes off once it
          // has played; left on, re-opening a collapsed room played it again.
          row.addEventListener('animationend', () => row.removeAttribute('data-habitat-enter'), { once: true });
        }
        now.set(key, { row, home });
      }
      for (const [key, was] of known || []) {
        // The old row is the one Haven just threw away; it goes back in for
        // as long as the fade takes. A room that emptied has no list left.
        if (now.has(key) || was.row.isConnected || !was.home.isConnected) continue;
        const ghost = was.row;
        ghost.removeAttribute('data-habitat-enter');
        ghost.setAttribute('data-habitat-leave', '');
        ghost.setAttribute('aria-hidden', 'true');
        was.home.appendChild(ghost);
        const gone = () => ghost.remove();
        ghost.addEventListener('animationend', gone, { once: true });
        setTimeout(gone, 400)?.unref?.();
      }
      known = now;
      for (const row of rows) {
        if (row.hasAttribute('data-habitat-leave')) continue;
        const id = row.dataset.userId;
        const code = row.parentElement.previousElementSibling?.dataset.code;
        syncMedia(row, code);
        if (row.querySelector('[data-habitat-face]')) continue;
        const member = window.app._onlineByChannel?.get(code)?.find(user => String(user.id) === id)
          || window.app._memberById?.(id) || { id };
        const app = window.app;
        // Rows are only moved out of voice rooms, which are the drop targets.
        if (Number(id) !== app.user?.id && row.dataset.isBot !== 'true' && row.parentElement.previousElementSibling?.hasAttribute('data-habitat-room-row') &&
            app.channels?.some(ch => ch.code === code && ch.canMoveVoiceMembers)) row.draggable = true;
        const face = this._memberFace(member, row.dataset.username);
        row.prepend(face);
        // Haven writes the name as bare text. Give it a shrinking slot beside the mute marks.
        const name = row.querySelector('.cvu-deafen')?.nextSibling;
        if (name?.nodeType === 3) {
          const label = document.createElement('span');
          label.setAttribute('data-habitat-voice-name', '');
          row.insertBefore(label, name);
          label.appendChild(name);
        }
        this._paintPresence(face, app._channelPresence(id, code));
        this._make('span', { 'data-habitat-speaking': '' }, row).textContent = this._text('speaking');
      }
      this._voiceFaces?.takeRecords?.();
    };
    this._voiceFaces = new MutationObserver(records => {
      if (!records.length || voiceListsChanged(records, list)) paint();
      else if (records.some(record => record.type === 'attributes')) rooms.syncVoiceMarks();
    });
    this._voiceFaces.observe(list, { childList: true, subtree: true });
    const refreshPresence = event => {
      const changedChannel = event.detail?.channelCode;
      for (const { row, home } of known?.values() || []) {
        const code = home.previousElementSibling?.dataset.code;
        if (changedChannel && changedChannel !== code && changedChannel !== HavenApi.currentChannel) continue;
        const face = row.querySelector('[data-habitat-face]');
        if (face) this._paintPresence(face, window.app._channelPresence(row.dataset.userId, code));
      }
      this._syncJoin?.();
    };
    this._on(document, 'haven:presence-change', refreshPresence);
    this._on(document, 'haven:localechange', refreshPresence);
    // Haven broadcasts to peers. Our own camera and share update their buttons locally.
    for (const id of ['voice-cam-btn', 'screen-share-btn']) {
      const button = document.getElementById(id);
      if (button) this._voiceFaces.observe(button, { attributes: true, attributeFilter: ['class'] });
    }
    paint();
  }

  _openNotificationSettings(code, opener) {
    const app = window.app;
    const channels = (app.channels || []).filter(channel => !channel.is_dm);
    const channel = channels.find(ch => ch.code === code);
    const select = document.getElementById('notif-server-mute-mode');
    if (code != null ? !channel : !select) return;
    this._closeNotifications?.();
    const dialog = document.createElement('dialog');
    dialog.setAttribute('id', 'habitat-notification-settings');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-labelledby', 'hb-notification-title hb-notification-scope');
    const make = (tag, parent, attrs, text) => {
      const node = this._make(tag, attrs, parent);
      if (text != null) node.textContent = text;
      return node;
    };
    const header = make('header', dialog);
    make('h2', header, { id: 'hb-notification-title' }, this._text('notifications'));
    make('p', header, { id: 'hb-notification-scope' }, channel ? channel.name || code : document.getElementById('sidebar-brand-name')?.textContent);
    const body = make('div', dialog, { class: 'hb-notification-body' });
    const group = (parent, title) => {
      const field = make('fieldset', parent);
      make('legend', field, {}, title);
      return field;
    };
    const radio = (field, value, label, checked, change) => {
      const row = make('label', field);
      const input = make('input', row, { type: 'radio', name: 'hb-notification-mode', value });
      make('span', row, {}, label);
      input.checked = checked;
      input.addEventListener('change', () => { if (input.checked) change(); });
      return input;
    };
    const readMuted = () => {
      try { return new Set(JSON.parse(localStorage.getItem('haven_muted_channels') || '[]')); }
      catch { return new Set(); }
    };
    const muted = readMuted();
    const setMuted = (target, next) => {
      // The native action syncs the account and redraws unread marks, even for a hidden row.
      if (next === readMuted().has(target) || !app.channels.some(ch => ch.code === target && !ch.is_dm)) return;
      const action = document.querySelector('#channel-ctx-menu [data-action="mute"]');
      if (!action) return;
      app._ctxMenuChannel = target;
      action.click();
    };
    const moves = [];
    let pushErrors, modeChanges;
    if (channel) {
      const field = group(body, this._text('notificationLevel'));
      const quiet = muted.has(code);
      radio(field, 'default', this._text('notificationInherit'), !quiet, () => setMuted(code, false));
      radio(field, 'mute', this._text('notificationNothing'), quiet, () => setMuted(code, true));
    } else {
      const setMode = value => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        syncMode();
      };
      const muteRow = make('label', body);
      make('span', muteRow, {}, this._text('notificationMuteServer'));
      const mute = make('input', muteRow, { type: 'checkbox', role: 'switch' });
      const field = group(body, this._text('notificationServerLevel'));
      const modes = [['off', 'notificationAllMessages'], ['mentions', 'notificationMentions'], ['all', 'notificationNothing']];
      for (const [value, key] of modes) {
        radio(field, value, this._text(key), select.value === value, () => setMode(value));
      }
      let unmutedMode = 'off';
      const syncMode = () => {
        mute.checked = select.value === 'all';
        if (!mute.checked) unmutedMode = select.value;
        for (const input of field.querySelectorAll('input')) input.checked = input.getAttribute('value') === select.value;
      };
      syncMode();
      mute.addEventListener('change', () => setMode(mute.checked ? 'all' : unmutedMode));
      const home = document.getElementById('home-server');
      if (home) {
        modeChanges = new MutationObserver(syncMode);
        modeChanges.observe(home, { attributes: true, attributeFilter: ['data-mute-title'] });
      }
      make('small', field, {}, this._text('notificationDmHint'));
      const device = group(body, this._text('notificationDevice'));
      const borrow = (id, label) => {
        const input = document.getElementById(id);
        if (!input) return;
        const row = make('label', device);
        make('span', row, {}, label);
        this._move(input, row, null, moves);
      };
      borrow('notif-enabled', this._text('notificationAll'));
      const roles = document.getElementById('notif-role-mentions-enabled');
      if (roles) {
        const row = make('label', device);
        make('span', row, {}, this._text('notificationSuppressRoles'));
        const suppress = make('input', row, { type: 'checkbox', role: 'switch' });
        suppress.checked = !roles.checked;
        suppress.addEventListener('change', () => {
          roles.checked = !suppress.checked;
          roles.dispatchEvent(new Event('change', { bubbles: true }));
        });
      }
      if (!window.havenDesktop?.isDesktopApp) {
        borrow('push-notif-enabled', this._text('notificationPush'));
        const status = document.getElementById('push-notif-status');
        if (status) this._move(status, device, null, moves);
        // A permission denial opens Haven's recovery dialog outside the native top layer.
        const error = document.getElementById('push-error-modal');
        if (error) {
          pushErrors = new MutationObserver(() => {
            if (error.style.display !== 'flex') return;
            close();
            document.getElementById('push-error-dismiss-btn')?.focus();
          });
          pushErrors.observe(error, { attributes: true, attributeFilter: ['style'] });
        }
      }
      if (channels.length) {
        const overrides = group(body, this._text('notificationOverrides'));
        const rows = make('div', overrides, { class: 'hb-notification-overrides' });
        const add = make('select', overrides, { 'aria-label': this._text('notificationAddChannel') });
        const paint = focusCode => {
          rows.replaceChildren();
          add.replaceChildren();
          make('option', add, { value: '' }, this._text('notificationAddChannel'));
          const current = readMuted();
          for (const ch of channels) {
            if (!current.has(ch.code)) {
              make('option', add, { value: ch.code }, ch.name || ch.code);
              continue;
            }
            const row = make('label', rows);
            make('span', row, {}, ch.name || ch.code);
            const level = make('select', row);
            make('option', level, { value: 'default' }, this._text('notificationInherit'));
            make('option', level, { value: 'mute' }, this._text('notificationNothing'));
            level.value = 'mute';
            level.addEventListener('change', () => {
              setMuted(ch.code, level.value === 'mute');
              paint();
              add.focus();
            });
            if (ch.code === focusCode) level.focus();
          }
          add.disabled = add.options.length === 1;
        };
        add.addEventListener('change', () => {
          const target = add.value;
          setMuted(target, true);
          paint(target);
        });
        paint();
      }
    }
    const footer = make('footer', dialog);
    const done = make('button', footer, { type: 'button', class: 'btn-primary' }, this._text('close'));
    const close = () => {
      this._closeNotifications = null;
      window.removeEventListener('keydown', escape, true);
      pushErrors?.disconnect();
      modeChanges?.disconnect();
      this._restoreMoves(moves);
      dialog.close();
      dialog.remove();
      // Muting a channel can replace the opener or remove its row from the sidebar.
      const row = code && [...document.querySelectorAll('.channel-item[data-code]')].find(el => el.dataset.code === code);
      const target = opener?.isConnected && opener.getClientRects().length ? opener : row || document.querySelector('[data-habitat-menu-button]');
      // A pointer-opened channel row is not focusable on its own, so focus would fall to the page.
      if (target && target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
        target.tabIndex = -1;
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
      }
      target?.focus({ preventScroll: true });
    };
    this._closeNotifications = close;
    done.addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    // The conversation's Escape shortcut listens during document capture.
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (plainEscape(event)) close();
    };
    window.addEventListener('keydown', escape, true);
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    [...dialog.querySelectorAll('input[type="radio"]')].find(input => input.checked)?.focus();
  }

  _buildChannelContextMenu() {
    const menu = document.getElementById('channel-ctx-menu');
    const list = document.getElementById('channel-list');
    if (!menu || !list) return;
    this._on(list, 'contextmenu', event => {
      const row = event.target.closest('.channel-item[data-code]');
      // The list's menu key synthesizes an ordinary event at the row. Keep that anchor.
      if (!row || !(event.button === 2 || event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      window.app._openChannelCtxMenu(row.dataset.code, event.target.closest('.channel-more-btn') || row, event);
    }, true);

    const item = action => menu.querySelector('[data-action="' + action + '"]');
    const bulk = item('mark-all-read'), link = item('copy-channel-link'), members = item('add-members');
    const edit = item('channel-functions'), panel = document.getElementById('channel-functions-panel');
    const label = key => {
      const span = this._make('span', { 'data-i18n': 'habitat.' + key });
      span.textContent = this._text(key);
      return span;
    };
    for (const row of [members, link, item('mute')]) if (row) this._move(row, menu, bulk);
    const addNotifications = (parent, before, nativeMute, isDm) => {
      if (!parent || !nativeMute) return;
      const trigger = this._make('button', { type: 'button', class: 'channel-ctx-item', 'data-action': 'notifications',
        'aria-haspopup': 'menu', 'aria-expanded': 'false' });
      this._make('span', { 'data-habitat-mark': 'bell', 'aria-hidden': 'true' }, trigger);
      trigger.appendChild(label('notifications'));
      this._make('span', { class: 'user-ctx-arrow', 'aria-hidden': 'true' }, trigger).textContent = '▸';
      const choices = this._make('div', { class: 'user-ctx-submenu', role: 'menu', 'aria-label': this._text('notifications') });
      choices.style.display = 'none';
      parent.insertBefore(trigger, before);
      parent.insertBefore(choices, before);
      const toggle = open => window.app._toggleContextSubmenu(choices, trigger, open);
      for (const quiet of [false, true]) {
        const button = this._make('button', { type: 'button', class: 'channel-ctx-item', role: 'menuitemradio' }, choices);
        button.appendChild(label(quiet ? 'notificationNothing' : isDm ? 'notificationDmDefault' : 'notificationInherit'));
        this._on(button, 'click', () => {
          const opener = parent._anchorEl;
          if (quiet !== (nativeMute.getAttribute('aria-checked') === 'true')) nativeMute.click();
          else if (isDm) window.app._closeDmCtxMenu();
          else window.app._closeChannelCtxMenu();
          window.app._focusMenuOpener?.(opener);
        });
      }
      this._on(trigger, 'click', () => {
        const quiet = nativeMute.getAttribute('aria-checked') === 'true';
        choices.children[0].setAttribute('aria-checked', String(!quiet));
        choices.children[1].setAttribute('aria-checked', String(quiet));
        toggle(trigger.getAttribute('aria-expanded') !== 'true');
      });
    };
    addNotifications(menu, bulk, item('mute'), false);
    const dm = document.getElementById('dm-ctx-menu');
    const dmMute = dm?.querySelector('[data-action="dm-mute"]');
    addNotifications(dm, dmMute?.nextElementSibling || null, dmMute, true);
    const everydayEnd = this._make('hr', { class: 'channel-ctx-sep' });
    menu.insertBefore(everydayEnd, bulk);
    // Haven prepares the native rows in this panel before the dialog borrows them.
    if (edit && panel) {
      this._move(edit, menu, bulk);
      this._move(panel, menu, bulk);
      this._setAttr(edit.querySelector('.cfn-arrow'), 'aria-hidden', 'true');
      const nativeLabel = edit.querySelector('[data-i18n]');
      this._setAttr(nativeLabel, 'hidden', '');
      edit.insertBefore(label('editChannel'), nativeLabel);
      this._setAttr(edit, 'aria-haspopup', 'dialog');
      this._setAttr(edit, 'aria-controls', 'habitat-channel-settings');
      this._setAttr(edit.querySelector('.cfn-arrow'), 'hidden', '');
      this._on(edit, 'click', event => {
        event.stopImmediatePropagation();
        this._openChannelSettings(menu, panel);
      }, true);
    }
    // Keep a delegated action in the main menu when Channel Functions is unavailable.
    const management = ['rename-channel', 'create-sub-channel', 'organize', 'move-to-parent',
      'promote-channel', 'channel-type', 'channel-roles', 'webhooks', 'merge-channel'].map(item).filter(Boolean);
    if (edit && panel) {
      const firstFunction = panel.firstElementChild;
      for (const row of management) this._move(row, panel, firstFunction);
      this._on(menu, 'habitat:context-menu', () => {
        for (const row of management) {
          if (edit.style.display === 'none') menu.insertBefore(row, bulk);
          else panel.insertBefore(row, firstFunction);
        }
      });
    }
    const danger = item('leave-channel') || item('delete');
    if (danger) menu.insertBefore(this._make('hr', { class: 'channel-ctx-sep' }), danger);

    const nativeLabel = members?.querySelector('[data-i18n]');
    if (!nativeLabel) return;
    const invite = label('invite');
    this._setAttr(nativeLabel, 'hidden', '');
    this._on(menu, 'habitat:context-menu', () => {
      // Remove-only moderators retain Manage members among their other management tools.
      const canInvite = members.dataset.canInvite === 'true';
      if (canInvite) {
        invite.textContent = this._text('invite');
        members.insertBefore(invite, nativeLabel);
        menu.insertBefore(members, link);
      } else {
        invite.remove();
        // An everyday action, kept above the separator and away from Leave and Delete.
        menu.insertBefore(members, everydayEnd);
      }
      nativeLabel.hidden = canInvite;
    });
  }

  _openChannelSettings(menu, panel) {
    const app = window.app;
    const code = app._ctxMenuChannel;
    const channel = app.channels.find(ch => ch.code === code);
    if (!channel || !(app.user?.isAdmin || channel.canManageSettings)) return;
    const opener = menu._anchorEl;
    app._closeChannelCtxMenu();
    app._ctxMenuChannel = code;
    const root = document.createElement('div');
    root.setAttribute('class', 'modal-overlay');
    root.setAttribute('id', 'habitat-channel-settings');
    root.style.display = 'flex';
    document.body.appendChild(root);
    const make = (tag, parent, attrs = {}, text) => {
      const node = this._make(tag, attrs, parent);
      if (text != null) node.textContent = text;
      return node;
    };
    const view = make('div', root, { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hb-channel-title' });
    const header = make('header', view);
    const back = make('button', header, { type: 'button', class: 'hb-channel-back' }, '‹ ' + this._text('channelBack'));
    make('span', header, { 'data-habitat-mark': app._isVoiceOnlyChannel?.(code) ? 'voice' : 'hash', 'aria-hidden': 'true' });
    const title = make('h2', header, { id: 'hb-channel-title' }, channel.name);
    const dismiss = make('button', view, { type: 'button', class: 'hb-channel-dismiss', 'aria-label': this._text('close') });
    make('span', dismiss, { 'aria-hidden': 'true' }, '×');
    make('small', dismiss, { 'aria-hidden': 'true' }, 'ESC');
    const nav = make('nav', view, { 'aria-label': this._text('channelSettings') });
    const moves = [], attrs = [], cleanup = [];
    const move = (node, parent) => this._move(node, parent, null, moves);
    const listen = (event, fn) => {
      app.socket.on(event, fn);
      cleanup.push(() => app.socket.off(event, fn));
    };
    const attr = (node, key, value) => {
      attrs.push([node, key, node.getAttribute(key)]);
      if (value === null) node.removeAttribute(key);
      else node.setAttribute(key, value);
    };
    const action = key => menu.querySelector('[data-action="' + key + '"]');
    const members = action('add-members'), link = action('copy-channel-link'), del = action('delete');
    const webhooks = panel.querySelector('[data-action="webhooks"]');
    const permitted = row => row && row.style.display !== 'none';
    const rows = [...panel.children];
    attr(action('channel-functions'), 'aria-expanded', 'true');
    const body = make('main', view, { class: 'hb-channel-body' });
    move(panel, body);
    attr(panel, 'popover', null);
    panel.style.display = 'block';
    const close = () => {
      if (menu._closeChannelSettings !== close) return;
      for (const release of cleanup) release();
      delete menu._closeChannelSettings;
      this._closeChannelSettings = null;
      this._restoreMoves(moves);
      for (const [node, key, value] of attrs.reverse()) {
        if (value === null) node.removeAttribute(key);
        else node.setAttribute(key, value);
      }
      for (const page of pages) page.section.remove();
      panel.style.display = 'none';
      root.remove();
      app._ctxMenuChannel = null;
      app._focusSurfaceOpener?.(opener);
    };
    menu._closeChannelSettings = this._closeChannelSettings = close;
    const pages = [];
    const page = (label, icon, load) => {
      const button = make('button', nav, { type: 'button' });
      make('span', button, { 'data-habitat-mark': icon, 'aria-hidden': 'true' });
      make('span', button, {}, label);
      const section = make('section', panel);
      make('h3', section, {}, label);
      const select = () => {
        for (const entry of pages) {
          entry.section.hidden = entry.section !== section;
          entry.button.setAttribute('aria-current', entry.section === section ? 'page' : 'false');
        }
        panel.scrollTop = 0;
        if (load) { load(section); load = null; }
      };
      button.addEventListener('click', () => {
        select();
        root.setAttribute('data-screen', 'page');
        if (this._phone?.matches) back.focus();
      });
      pages.push({ section, button, select });
      return section;
    };
    back.addEventListener('click', () => {
      if (root.dataset.screen === 'list') return close();
      root.setAttribute('data-screen', 'list');
      pages.find(entry => !entry.section.hidden)?.button.focus();
    });
    const bar = make('div', view, { class: 'admin-save-bar' });
    const commit = make('button', bar, { type: 'button', class: 'btn-accent btn-admin-save' }, this._text('channelSave'));
    const { reset, update } = app._mountUnsavedBar(bar, this._text('channelReset'), this._text('channelUnsaved'));
    const fields = [];
    let overrides, deadline, waiting = false;
    const refresh = () => {
      const dirty = fields.some(f => f.dirty());
      if (!dirty) waiting = false;
      reset.disabled = commit.disabled = waiting || !!overrides?.busy();
      update(dirty || !!overrides?.dirty());
    };
    const overview = page(this._text('channelOverview'), 'gear');
    // Discord's order: the private switch, then the role and member editor, then Haven's remaining access rows.
    let advancedSlot, other;
    const permissions = page(this._text('channelPermissions'), 'shield', () => {
      if (app.user?.isAdmin || app._hasPerm?.('promote_user') || app._hasPerm?.('manage_roles')) {
        overrides = this._mountChannelOverrides(advancedSlot, channel, move, cleanup, refresh);
      }
    });
    const button = (parent, label, handler) => {
      const node = make('button', parent, { type: 'button', class: 'hb-channel-setting' }, label);
      node.addEventListener('click', handler);
      return node;
    };
    const rename = panel.querySelector('[data-action="rename-channel"]');
    const bind = (input, key, read, write, send, display = () => {}) => {
      let initial = read(channel);
      const value = () => input.getAttribute('type') === 'checkbox' ? input.checked : input.value;
      const dirty = () => value() !== initial;
      const paint = () => { write(initial); display(); };
      const field = { input, key, dirty, reset: paint, send: () => send(value()), receive(data) {
        if (!(key in data)) return;
        const preserve = dirty();
        initial = read(data);
        if (!preserve) paint();
      } };
      fields.push(field);
      input.addEventListener('input', () => { display(); refresh(); });
      input.addEventListener('change', refresh);
      paint();
      return field;
    };
    let fieldId = 0;
    const field = (parent, label, tag, attrs) => {
      const group = make('div', parent, { class: 'hb-channel-field' });
      const id = 'hb-channel-field-' + ++fieldId;
      make('label', group, { for: id }, label);
      return make(tag, group, { ...attrs, id });
    };
    const emit = (event, key, value) => app.socket.emit(event, { code, [key]: value });
    if (permitted(rename)) {
      const input = field(overview, this._text('channelName'), 'input', { type: 'text', maxlength: '50', required: '' });
      const preview = make('small', input.parentNode);
      bind(input, 'name', ch => ch.name || '', v => { input.value = v; }, v => emit('rename-channel', 'name', v.trim()), () => {
        preview.textContent = '#' + input.value.trim().toLowerCase().replace(/\s+/g, '-');
        input.setCustomValidity?.(input.value.trim() && /^[\w\s\-!?.,'&+\p{L}\p{M}\p{Emoji_Presentation}\p{Extended_Pictographic}\p{Emoji}\uFE0F\u200D]+$/u.test(input.value)
          ? '' : window.t('channel.errors.name_invalid_chars'));
      });
    }
    if (app.user?.isAdmin || app._hasPerm?.('set_channel_topic')) {
      const input = field(overview, this._text('channelTopic'), 'textarea', { maxlength: '256', rows: '3' });
      const counter = make('small', input.parentNode);
      bind(input, 'topic', ch => ch.topic || '', v => { input.value = v; }, v => emit('set-channel-topic', 'topic', v.trim()),
        () => { counter.textContent = input.value.length + ' / 256'; });
    }
    const sync = data => {
      for (const f of fields) f.receive(data);
      if (data.name) title.textContent = data.name;
      syncVoice();
      refresh();
    };
    listen('channel-renamed', data => { if (data.code === code) sync(data); });
    listen('channel-topic-changed', data => { if (data.code === code) sync(data); });
    listen('channels-list', list => {
      const current = list.find(ch => ch.code === code);
      if (!current || !(app.user?.isAdmin || current.canManageSettings)) return close();
      sync(current);
    });
    const slow = panel.querySelector('[data-fn="slow-mode"]');
    if (permitted(slow)) {
      const stops = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
      const labels = this._text('channelSlowStops').split(',');
      const slider = field(overview, window.t('channel_functions.slow_mode'), 'input', { type: 'range', min: '0', max: String(stops.length - 1), step: '1' });
      const ticks = make('div', slider.parentNode, { class: 'hb-channel-stops', 'aria-hidden': 'true' });
      labels.forEach(label => make('span', ticks, {}, label));
      const exact = field(slider.parentNode, this._text('channelSeconds'), 'input', { type: 'number', min: '0', max: '3600', step: '1', required: '' });
      bind(exact, 'slow_mode_interval', ch => String(ch.slow_mode_interval || 0), v => { exact.value = v; }, v => emit('set-slow-mode', 'interval', Number(v)), () => {
        const nearest = stops.reduce((a, b) => Math.abs(b - exact.value) < Math.abs(a - exact.value) ? b : a);
        slider.value = String(stops.indexOf(nearest));
        slider.setAttribute('aria-valuetext', stops.includes(Number(exact.value)) ? labels[slider.value] : exact.value + ' ' + this._text('channelSeconds'));
      });
      slider.addEventListener('input', () => {
        exact.value = String(stops[Number(slider.value)]);
        slider.setAttribute('aria-valuetext', labels[slider.value]);
        refresh();
      });
    }
    const advanced = make('details', overview);
    make('summary', advanced, {}, this._text('advanced'));
    const access = ['role-gate', 'default-role'];
    const replaced = new Set(['user-limit', 'voice-bitrate', 'slow-mode']);
    const toggles = (parent, keys) => {
      for (const [fn, key] of keys) {
        const row = panel.querySelector('[data-fn="' + fn + '"]');
        if (!permitted(row)) continue;
        replaced.add(fn);
        const label = fn === 'private' ? this._text('channelPrivate') : window.t(row.querySelector('[data-i18n]').getAttribute('data-i18n'));
        const input = field(parent, label, 'input', { type: 'checkbox', role: 'switch' });
        input.parentNode.setAttribute('class', 'hb-channel-field hb-channel-toggle');
        if (fn === 'private') {
          input.parentNode.setAttribute('data-private-card', '');
          const hint = make('small', input.parentNode, { id: 'hb-channel-private-hint' }, window.t('channel_functions.private_hint'));
          input.setAttribute('aria-describedby', hint.id);
        }
        bind(input, key, ch => fn === 'announcement' ? ch[key] === 'announcement' : key.endsWith('_enabled') ? ch[key] !== 0 : !!ch[key],
          v => { input.checked = v; }, v => fn === 'announcement' ? emit('set-notification-type', 'type', v ? 'announcement' : 'default')
            : emit('toggle-channel-permission', 'permission', fn.replace('-', '_')));
      }
    };
    toggles(permissions, [['private', 'is_private']]);
    advancedSlot = make('div', permissions, { class: 'hb-channel-advanced' });
    other = make('div', permissions, { class: 'hb-channel-other' });
    make('h4', other, {}, this._text('channelOther'));
    make('h4', overview, {}, this._text('channelPosting'));
    toggles(overview, [['text', 'text_enabled'], ['media', 'media_enabled'], ['reactions', 'reactions_enabled'], ['read-only', 'read_only'],
      ['nsfw', 'is_nsfw'], ['announcement', 'notification_type']]);
    make('h4', overview, {}, this._text('channelVoiceOptions'));
    toggles(overview, [['voice', 'voice_enabled'], ['streams', 'streams_enabled'], ['music', 'music_enabled'], ['soundboard', 'soundboard_enabled']]);
    const voice = fields.find(f => f.key === 'voice_enabled')?.input;
    const voiceFields = fields.filter(f => ['streams_enabled', 'music_enabled'].includes(f.key)).map(f => f.input);
    for (const [fn, key, event, prop] of [['user-limit', 'voice_user_limit', 'set-voice-user-limit', 'limit'],
      ['voice-bitrate', 'voice_bitrate', 'set-voice-bitrate', 'bitrate']]) {
      const row = panel.querySelector('[data-fn="' + fn + '"]');
      if (!permitted(row)) continue;
      const label = window.t(row.querySelector('[data-i18n]').getAttribute('data-i18n'));
      const input = prop === 'limit' ? field(overview, label, 'input', { type: 'number', min: '2', max: '99', placeholder: '∞' })
        : field(overview, label, 'select', {});
      if (prop === 'bitrate') {
        for (const n of [0, 32, 64, 96, 128, 256, 512]) make('option', input, { value: String(n) }, n ? n + ' kbps' : window.t('channel_functions.voice_bitrate_auto'));
      }
      voiceFields.push(input);
      bind(input, key, ch => String(ch[key] || (prop === 'limit' ? '' : 0)), v => { input.value = v; }, v => emit(event, prop, Number(v)));
    }
    const syncVoice = () => {
      for (const input of voiceFields) {
        input.parentNode.hidden = voice ? !voice.checked : channel.voice_enabled === 0;
        if (input.parentNode.hidden) fields.find(f => f.input === input).reset();
      }
    };
    voice?.addEventListener('input', () => { syncVoice(); refresh(); });
    syncVoice();
    reset.addEventListener('click', () => {
      fields.forEach(f => f.reset());
      syncVoice();
      overrides?.reset();
      refresh();
      pages.find(entry => !entry.section.hidden)?.section.querySelector('input, button')?.focus();
    });
    commit.addEventListener('click', () => {
      const changed = fields.filter(f => f.dirty());
      for (const f of changed) {
        if (f.input.checkValidity && !f.input.checkValidity()) {
          pages.find(entry => entry.section.contains(f.input)).select();
          root.setAttribute('data-screen', 'page');
          f.input.reportValidity();
          return;
        }
      }
      for (const f of changed) {
        if (f.key === 'name' || f.key === 'topic') {
          f.input.value = f.input.value.trim();
          f.input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (f.dirty()) f.send();
      }
      if (overrides?.dirty()) overrides.save();
      if (changed.length) {
        waiting = true;
        app.socket.emit('get-channels');
        clearTimeout(deadline);
        deadline = setTimeout(() => { waiting = false; refresh(); }, 10000);
      }
      refresh();
    });
    cleanup.push(() => clearTimeout(deadline));
    for (const row of rows) {
      if (replaced.has(row.dataset.fn) || row === rename || row === webhooks || !row.matches('[data-action], [data-fn]')) continue;
      if (access.includes(row.dataset.fn) || row.dataset.action === 'channel-roles') {
        move(row, other);
        const hint = { 'role-gate': 'channelGateHint', 'default-role': 'channelDefaultRoleHint' }[row.dataset.fn] || 'channelRolesHint';
        attr(row, 'data-hb-hint', this._text(hint));
      } else move(row, advanced);
    }
    overview.appendChild(advanced);
    const canInvite = permitted(members) && members.dataset.canInvite === 'true';
    if (permitted(members) && !canInvite) move(members, other);
    other.hidden = !other.querySelector('[data-fn], [data-action]');
    if (canInvite || permitted(link)) {
      const invites = page(this._text('channelInvites'), 'invite');
      if (permitted(link) && app._canShareChannelLink?.(code)) {
        const address = make('input', invites, { type: 'url', readonly: '', 'aria-label': window.t('context_menu.channel.copy_link') });
        address.value = app._shareOrigin() + '/app.html?channel=' + encodeURIComponent(code);
        address.addEventListener('focus', () => address.select());
      }
      if (canInvite) move(members, invites);
      if (permitted(link)) move(link, invites);
    }
    if (permitted(webhooks)) {
      page(this._text('channelIntegrations'), 'bot', section => {
        const modal = document.getElementById('webhook-modal');
        const form = modal?.querySelector('.form-group');
        if (!form) { move(webhooks, section); return; }
        const list = document.getElementById('webhook-list');
        let deadline;
        const failed = this._text('channelWebhooksFailed');
        const retry = button(section, window.t('history.retry'), () => {
          list.textContent = window.t('channels.webhook_loading');
          watch();
          app.socket.emit('get-webhooks', { channelCode: code });
        });
        const watch = () => {
          retry.hidden = true;
          deadline = setTimeout(() => {
            list.textContent = failed;
            retry.hidden = false;
          }, 10000);
        };
        const received = data => {
          if (data.channelCode === code) { clearTimeout(deadline); retry.hidden = true; }
        };
        listen('webhooks-list', received);
        cleanup.push(() => clearTimeout(deadline));
        watch();
        app._openWebhookModal(code);
        modal.style.display = 'none';
        for (const node of [form, list, document.getElementById('webhook-token-reveal')]) move(node, section);
        cleanup.push(() => { modal._channelCode = null; });
      });
    }
    if (permitted(del)) {
      const remove = button(nav, this._text('channelDelete'), () => del.click());
      remove.setAttribute('class', 'hb-channel-setting hb-channel-delete');
    }
    for (const row of panel.querySelectorAll('[data-fn], [data-action]')) {
      attr(row, 'role', 'button');
      attr(row, 'tabindex', '0');
    }
    panel.addEventListener('keydown', activate);
    function activate(event) {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-fn]')) {
        event.preventDefault();
        event.stopPropagation();
        if (event.target.getAttribute('aria-disabled') !== 'true') event.target.click();
      }
    }
    cleanup.push(() => panel.removeEventListener('keydown', activate));
    dismiss.addEventListener('click', close);
    root.addEventListener('modal-dismiss', close);
    root.addEventListener('click', event => {
      event.stopPropagation();
      if (event.target === root) close();
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...view.querySelectorAll('button, input, textarea, select, summary, [tabindex="0"]')].filter(el =>
        !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getClientRects().length);
      const end = event.shiftKey ? stops[0] : stops.at(-1);
      if (document.activeElement === end) {
        event.preventDefault();
        (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    });
    pages[0].select();
    root.setAttribute('data-screen', 'list');
    pages[0].button.focus();
  }

  _mountChannelOverrides(section, channel, move, cleanup, refresh = () => {}) {
    const app = window.app;
    const config = document.getElementById('rac-config-body'), save = document.getElementById('rac-save-btn');
    if (!config || !save) return;
    const status = this._make('p', { class: 'surface-state', role: 'status' }, section);
    const retry = this._make('button', { type: 'button', hidden: '' }, section);
    retry.textContent = window.t('history.retry');
    this._make('h4', {}, section).textContent = this._text('channelAdvanced');
    const layout = this._make('div', { class: 'hb-channel-overrides' }, section);
    const sidebar = this._make('div', { class: 'hb-channel-subnav' }, layout);
    const heading = this._make('div', { class: 'hb-channel-subheading' }, sidebar);
    this._make('strong', {}, heading).textContent = this._text('channelRolesMembers');
    const add = this._make('button', { type: 'button', 'aria-label': this._text('channelAddOverride'), 'aria-expanded': 'false' }, heading);
    add.textContent = '+';
    const picker = this._make('select', { 'aria-label': this._text('channelAddOverride'), hidden: '' }, sidebar);
    const list = this._make('div', {}, sidebar);
    add.addEventListener('click', () => {
      picker.hidden = !picker.hidden;
      add.setAttribute('aria-expanded', String(!picker.hidden));
      if (!picker.hidden) picker.focus();
    });
    move(config, layout);
    // A role row shows what the role grants server-wide; Haven changes channel permissions per member and role.
    const roleView = this._make('div', { class: 'hb-channel-roleview', hidden: '' }, layout);
    let shownRole = null;
    move(save, section);
    // The grid and Save keep Haven's handlers. This open channel owns its draft and its member selection.
    const original = Array.from(config.childNodes || config.children);
    const disabled = save.disabled, concealed = config.hidden;
    const editor = Object.create(app);
    editor._racPendingChanges = {};
    editor._racCollapsed = new Set();
    editor._racSelectedChannel = channel.id;
    editor._racSelectedUser = null;
    // The navigation already fixes the channel. Haven normally redraws its channel picker after each edit.
    const changes = () => {
      const result = {};
      for (const [key, pending] of Object.entries(editor._racPendingChanges)) {
        const [uid, scope] = key.split(':').map(Number);
        if (scope !== channel.id) continue;
        const user = editor._racData.users.find(u => u.id === uid);
        const assignments = {};
        for (const [rid, draft] of Object.entries(pending.assignments)) {
          const held = user?.currentRoles.find(r => r.channel_id === scope && r.role_id === Number(rid));
          const original = held?.effectivePerms || editor._racData.roles.find(r => r.id === Number(rid))?.permissions || [];
          if (!held || draft.applyToSubs || original.length !== draft.customPerms.length || original.some(p => !draft.customPerms.includes(p))) assignments[rid] = draft;
        }
        const removals = pending.removals.filter(id => user?.currentRoles.some(r => r.channel_id === scope && r.role_id === id));
        if (Object.keys(assignments).length || removals.length) result[key] = { assignments, removals };
      }
      return result;
    };
    editor._renderRacChannels = () => { editor._renderRacUsers(); refresh(); };
    const roleName = role => String(app._roleDisplayName?.(role) ?? role.name);
    const dot = (parent, color) => {
      const mark = this._make('span', { class: 'hb-channel-dot', 'aria-hidden': 'true' }, parent);
      mark.style.background = app._safeColor?.(color, 'var(--text-muted)') || color || 'var(--text-muted)';
    };
    const face = (parent, user) => {
      const mark = this._make('span', { class: 'hb-channel-face', 'aria-hidden': 'true' }, parent);
      if (user.avatar) this._make('img', { src: user.avatar, alt: '' }, mark);
      else {
        mark.textContent = String(user.displayName || user.username || '?').trim().charAt(0).toUpperCase();
        if (user.username && app._getUserColor) mark.style.background = app._getUserColor(user.username);
      }
    };
    const groupLabel = text => { this._make('small', { class: 'hb-channel-group' }, list).textContent = text; };
    const showRole = role => {
      shownRole = role.id;
      config.hidden = true;
      roleView.hidden = false;
      roleView.replaceChildren();
      const head = this._make('div', { class: 'hb-channel-viewhead' }, roleView);
      dot(head, role.color);
      this._make('strong', {}, head).textContent = roleName(role);
      this._make('p', { class: 'hb-channel-viewhint' }, roleView).textContent = this._text('channelRoleHint');
      const data = editor._racData;
      const holders = data.users.filter(u => data.userChannelMap[u.id]?.includes(channel.id) &&
        (u.currentRoles || []).some(r => r.role_id === role.id && r.channel_id === channel.id));
      if (holders.length) {
        const chips = this._make('div', { class: 'hb-channel-holders' }, roleView);
        for (const user of holders) {
          const chip = this._make('button', { type: 'button' }, chips);
          face(chip, user);
          this._make('span', {}, chip).textContent = user.displayName;
          chip.addEventListener('click', () => {
            picker.value = String(user.id);
            render();
            list.querySelector('[aria-current="true"]')?.focus();
          });
        }
      }
      const granted = new Set(role.permissions || []);
      for (const group of editor._rolePermissionGroups?.() || []) {
        const box = this._make('fieldset', {}, roleView);
        this._make('legend', {}, box).textContent = window.t('settings.admin.perm_matrix.group_' + group.key);
        for (const perm of group.perms) {
          const state = granted.has(perm) ? 'channelAllow' : 'channelDeny';
          this._permissionLine(box, window.t('permissions.' + perm), perm, state, true, null, null, true);
        }
      }
    };
    editor._renderRacUsers = () => {
      const data = editor._racData;
      picker.replaceChildren();
      const members = data.users.filter(u => data.userChannelMap[u.id]?.includes(channel.id));
      for (const user of members) this._make('option', { value: user.id }, picker).textContent = user.displayName;
      const selected = members.find(u => u.id === editor._racSelectedUser) ||
        members.find(u => u.currentRoles?.some(r => r.channel_id === channel.id)) || members[0];
      editor._racSelectedUser = selected?.id || null;
      if (selected) picker.value = String(selected.id);
      add.disabled = picker.disabled = !members.length;
      status.textContent = picker.disabled ? window.t('settings.admin.roles_no_members') : '';
      list.replaceChildren();
      // Roles: the member role everyone starts with (Discord's @everyone), then every role held in this channel.
      const roleIds = new Set();
      for (const user of members) {
        for (const r of user.currentRoles || []) if (r.channel_id === channel.id) roleIds.add(r.role_id);
        for (const rid of Object.keys(editor._racPendingChanges[user.id + ':' + channel.id]?.assignments || {})) roleIds.add(Number(rid));
      }
      const everyone = data.roles.find(r => r.auto_assign && r.scope !== 'channel');
      const roles = data.roles.filter(r => roleIds.has(r.id) && r !== everyone);
      if (everyone) roles.push(everyone);
      if (roles.length) groupLabel(this._text('channelRolesGroup'));
      for (const role of roles) {
        const item = this._make('button', { type: 'button', class: 'hb-channel-row', 'aria-current': shownRole === role.id ? 'true' : 'false' }, list);
        dot(item, role.color);
        this._make('span', {}, item).textContent = roleName(role);
        item.addEventListener('click', () => {
          showRole(role);
          editor._renderRacUsers();
          list.querySelector('[aria-current="true"]')?.focus();
        });
      }
      const shown = members.filter(user => (user.currentRoles || []).some(r => r.channel_id === channel.id) ||
        editor._racPendingChanges[user.id + ':' + channel.id] || selected === user);
      if (shown.length) groupLabel(this._text('channelMembersGroup'));
      for (const user of shown) {
        const item = this._make('button', { type: 'button', class: 'hb-channel-row', 'aria-current': shownRole == null && selected === user ? 'true' : 'false' }, list);
        face(item, user);
        this._make('span', {}, item).textContent = user.displayName;
        item.addEventListener('click', () => {
          picker.value = String(user.id);
          render();
          list.querySelector('[aria-current="true"]')?.focus();
        });
      }
    };
    save._habitatChannelEditor = editor;
    editor._renderRacConfig = () => {
      if (!editor._racSelectedUser) { config.replaceChildren(); return; }
      app._renderRacConfig.call(editor);
      this._channelPermissionButtons(config, editor);
      refresh();
    };
    const render = () => {
      shownRole = null;
      config.hidden = false;
      roleView.hidden = true;
      editor._racSelectedUser = Number(picker.value) || null;
      editor._renderRacUsers();
      editor._renderRacConfig();
    };
    let saving = false, failedDraft;
    // Reuse Haven's assignment batch, including its explicit sub-channel option.
    // Keep failed edits across the authoritative read and release the controls on timeout.
    editor._roleEmit = (event, payload, done) => {
      app.socket.timeout(10000).emit(event, payload, (err, res) => {
        if (save._habitatChannelEditor !== editor) return;
        if (err || !res) res = { error: window.t('toasts.role_server_no_response') };
        if (res.error) res.error = app._roleError?.(res.error) || res.error;
        if (event === 'get-role-assignment-data') {
          saving = layout.inert = false;

          if (res.error) {
            status.textContent = res.error;
            retry.hidden = false;
            layout.inert = true;
          }
        } else if (res.error) failedDraft = editor._racPendingChanges;
        done(res);
        if (event === 'get-role-assignment-data' && failedDraft) {
          editor._racPendingChanges = failedDraft;
          failedDraft = null;
          if (!res.error) render();
        }
        refresh();
      });
    };
    const load = () => {
      save.disabled = picker.disabled = true;
      retry.hidden = true;
      config.replaceChildren();
      status.textContent = window.t('modals.common.loading');
      app.socket.timeout(10000).emit('get-role-assignment-data', {}, (err, data) => {
        if (save._habitatChannelEditor !== editor) return;
        if (err || !data || data.error) {
          status.textContent = data?.error || window.t('surface.members_failed');
          retry.hidden = false;
          return;
        }
        layout.inert = false;
        editor._racData = data;
        editor._renderRacUsers();
        render();
      });
    };
    picker.addEventListener('change', () => {
      picker.hidden = true;
      add.setAttribute('aria-expanded', 'false');
      render();
      list.querySelector('[aria-current="true"]')?.focus();
    });
    config.addEventListener('change', refresh);
    retry.addEventListener('click', load);
    cleanup.push(() => {
      config.removeEventListener('change', refresh);
      delete save._habitatChannelEditor;
      editor._racPendingChanges = {};
      config.replaceChildren(...original);
      config.hidden = concealed;
      save.disabled = disabled;
    });
    load();
    return {
      busy: () => saving || (layout.inert && !!Object.keys(changes()).length),
      dirty: () => Object.keys(changes()).length > 0,
      reset() {
        editor._racPendingChanges = {};
        if (editor._racData) render();
      },
      save() {
        saving = layout.inert = true;
        editor._racPendingChanges = changes();
        editor._racSaveChanges();
      }
    };
  }

  _channelPermissionButtons(config, editor) {
    // Haven stores only differences from the role default for this member in this channel.
    for (const grid of config.querySelectorAll('.rac-card-perms')) {
      const role = editor._racData.roles.find(r => r.id === Number(grid.dataset.role));
      for (const group of editor._rolePermissionGroups()) {
        const groupBox = this._make('fieldset', {}, grid);
        this._make('legend', {}, groupBox).textContent = window.t('settings.admin.perm_matrix.group_' + group.key);
        for (const perm of group.perms) {
          const cb = grid.querySelector('[data-perm="' + perm + '"]');
          if (!cb) continue;
          const row = cb.closest('label');
          row.hidden = true;
          const base = role.permissions.includes(perm);
          const current = () => cb.checked === base ? 'channelInherit' : cb.checked ? 'channelAllow' : 'channelDeny';
          this._permissionLine(groupBox, row.textContent.trim(), perm, current(), cb.disabled, row.title, key => {
            cb.checked = key === 'channelInherit' ? base : key === 'channelAllow';
            cb.dispatchEvent(new Event('change', { bubbles: true }));
            return current();
          });
        }
      }
    }
  }

  // One permission: its name, a one-line description and Discord's deny / default / allow segment.
  // A read-only line draws the segment as plain marks and names its state in the line's label.
  _permissionLine(parent, label, perm, selected, disabled, reason, pick, readOnly = false) {
    const line = this._make('div', { class: 'hb-channel-perm', role: 'group', 'aria-label': readOnly ? label + ': ' + this._text(selected) : label }, parent);
    const text = this._make('span', {}, line);
    this._make('span', {}, text).textContent = label;
    const hint = window.t?.('habitat.permissionHints.' + perm);
    if (hint && hint !== 'habitat.permissionHints.' + perm) this._make('small', {}, text).textContent = hint;
    const states = this._make('div', {}, line);
    const paint = () => {
      for (const btn of states.children) btn.setAttribute('aria-pressed', String(btn.dataset.state === selected));
    };
    if (readOnly) {
      states.setAttribute('aria-hidden', 'true');
      for (const [key, mark] of [['channelDeny', '✕'], ['channelInherit', '/'], ['channelAllow', '✓']]) {
        this._make('span', { 'data-state': key, 'data-selected': String(key === selected) }, states).textContent = mark;
      }
      return line;
    }
    for (const [key, mark] of [['channelDeny', '✕'], ['channelInherit', '/'], ['channelAllow', '✓']]) {
      const btn = this._make('button', { type: 'button', 'data-state': key, 'aria-label': this._text(key) }, states);
      btn.textContent = mark;
      btn.disabled = !!disabled;
      if (disabled && reason) btn.title = reason;
      if (pick) btn.addEventListener('click', () => { selected = pick(key); paint(); });
    }
    paint();
    return line;
  }

  // Both presentations change Haven's saved sort and reuse its ordinary list redraw.
  _buildThreadOrder() {
    const sort = document.getElementById('threads-list-sort');
    if (!sort) return;
    const order = this._make('div', { 'data-habitat-thread-order': '', role: 'radiogroup',
      'aria-label': window.t('thread_list.sort_label'), 'data-i18n-aria-label': 'thread_list.sort_label' });
    sort.parentNode.insertBefore(order, sort);
    for (const option of sort.options) {
      const label = this._make('label', {}, order);
      const radio = this._make('input', { type: 'radio', name: 'habitat-thread-order', value: option.value }, label);
      const caption = this._make('span', { 'data-i18n': option.getAttribute('data-i18n') }, label);
      caption.textContent = option.textContent;
      radio.checked = sort.value === option.value;
      this._on(sort, 'change', () => { radio.checked = sort.value === option.value; });
      this._on(radio, 'change', () => {
        if (!radio.checked) return;
        sort.value = radio.value;
        sort.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
  }

  // The original buttons keep their handlers and permission-dependent visibility.
  _buildChannelTools() {
    const box = document.getElementById('header-actions-box');
    if (!box) return;
    const details = this._make('details', { 'data-habitat-channel-tools': '' });
    box.appendChild(details);
    const label = this._text('tools');
    const trigger = this._make('summary', { 'aria-label': label, title: label, 'aria-haspopup': 'dialog', 'aria-controls': 'habitat-channel-actions-sheet' }, details);
    trigger.appendChild(this._icon('M4 12h2m5 0h2m5 0h2'));
    const panel = this._make('div', { 'data-habitat-channel-menu': '', role: 'dialog', 'aria-label': label, 'data-i18n-aria-label': 'habitat.tools' }, details);
    const sheetName = this._make('h3', { 'data-habitat-sheet-name': '' });
    const quick = this._make('div', { 'data-habitat-quick-tools': '' });
    const move = (id, parent) => {
      const item = document.getElementById(id);
      if (item && box.contains(item)) this._move(item, parent);
    };
    const header = this._region('channel-header');
    const voices = header?.querySelector('.voice-controls');
    const info = header?.querySelector('.channel-info');
    const name = document.getElementById('channel-header-name');
    const title = this._make('button', { type: 'button', 'data-habitat-channel-title': '', 'aria-haspopup': 'dialog',
      'aria-controls': 'habitat-channel-actions-sheet', 'aria-expanded': 'false' });
    panel.setAttribute('id', 'habitat-channel-actions-sheet');
    let opener = trigger;
    const labelTitle = () => {
      const app = window.app;
      const dm = app?.channels?.find(ch => ch.code === app.currentChannel && ch.is_dm);
      const nativeLabel = name?.getAttribute('data-original-text') || name?.textContent.trim() || '';
      const label = dm?.is_group ? app._groupName(dm) : dm ? nativeLabel.replace(/^@\s+/, '@') : nativeLabel;
      title.setAttribute('aria-label', this._text(dm ? 'dmOptions' : 'channelOptions', { name: label }));
      if (sheetName.textContent !== label) sheetName.textContent = label;
    };
    labelTitle();
    if (name) {
      this._titleLabelObserver = new MutationObserver(labelTitle);
      this._titleLabelObserver.observe(name, { childList: true, characterData: true, subtree: true });
    }
    this._on(document, 'haven:localechange', labelTitle);
    this._on(title, 'click', () => { opener = title; details.open = true; });
    this._on(trigger, 'click', () => { opener = trigger; });
    const topicBar = document.getElementById('channel-topic-bar');
    if (topicBar && info) this._move(topicBar, info);
    if (voices) this._move(box, header);
    const tools = this._make('span', { 'data-habitat-reading-tools': '' });
    if (voices) voices.insertBefore(tools, voices.children[0]);
    else box.insertBefore(tools, box.children[0]);
    const pins = document.getElementById('pinned-toggle-btn');
    const pinPanel = document.getElementById('pinned-panel');
    if (pins && pinPanel) {
      this._on(pins, 'click', () => {
        if (pinPanel.style.display === 'block') document.getElementById('pinned-close')?.focus();
      });
      this._on(document, 'pointerdown', event => {
        if (pinPanel.style.display !== 'block' || pinPanel.contains(event.target) || pins.contains(event.target)) return;
        // An unpin confirmation or media viewer owns the next dismissal.
        if (!event.target.closest?.('.modal-overlay, .image-lightbox, [role="dialog"]')) pinPanel.style.display = 'none';
      });
    }
    const threads = document.getElementById('threads-toggle-btn');
    this._buildThreadOrder();
    // Some browsers cannot resolve an anchor across the header and conversation.
    const threadOverlay = document.getElementById('threads-list-modal');
    const readingPanels = [[pins, pinPanel], [threads, threadOverlay]].filter(([button, surface]) => button && surface);
    const placeReadingPanel = (button, surface) => {
      if (this._phone.matches || !button.getBoundingClientRect || (!surface.offsetParent && surface !== threadOverlay)) {
        surface.style.removeProperty('--hb-reading-end');
        surface.style.removeProperty('--hb-reading-room');
        return;
      }
      const bounds = (surface === threadOverlay ? surface : surface.offsetParent).getBoundingClientRect();
      const anchor = button.getBoundingClientRect();
      const rtl = getComputedStyle(button).direction === 'rtl';
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      surface.style.setProperty('--hb-reading-end', (rtl ? anchor.left - bounds.left : bounds.right - anchor.right) / rem + 'rem');
      // Pins sits in the conversation. Between 769 and 900px that is narrower than the card,
      // so the card may reach over the sidebar to stay under its button, as Threads does.
      if (surface !== threadOverlay) {
        const room = rtl ? (document.documentElement.clientWidth || window.innerWidth) - bounds.right : bounds.left;
        surface.style.setProperty('--hb-reading-room', Math.max(0, room || 0) / rem + 'rem');
      }
    };
    for (const [button, surface] of readingPanels) {
      for (const prop of ['--hb-reading-end', '--hb-reading-room']) {
        this._inlineRestores.push([surface, prop, surface.style.getPropertyValue(prop), surface.style.getPropertyPriority(prop)]);
      }
      this._on(button, 'click', () => placeReadingPanel(button, surface));
    }
    this._on(window, 'resize', () => {
      for (const [button, surface] of readingPanels) if (surface.style.display !== 'none') placeReadingPanel(button, surface);
    });
    const gallery = box.querySelector('#gallery-toggle-btn');
    if (gallery) this._move(gallery, panel);
    // Record each native button's home just once, even across phone rotations.
    if (threads) this._move(threads, tools);
    if (pins) this._move(pins, tools);
    const join = document.getElementById('voice-join-mobile');
    if (join) {
      this._move(join, panel);
      this._setAttr(join, 'aria-label', this._text('joinRoom'));
      this._setAttr(join, 'data-i18n-aria-label', 'habitat.joinRoom');
    }
    const search = document.getElementById('search-container');
    const searchButton = document.getElementById('search-toggle-btn');
    const quickActions = [
      [searchButton, 'habitat.searchPlaceholder'], [pins, 'habitat.sheetPins'], [threads, 'thread_list.title'],
      [gallery, 'media_gallery.files'], [join, 'habitat.join']
    ].filter(([button]) => button).map(([button, key]) => {
      const caption = this._make('span', { 'data-habitat-quick-label': '', 'data-i18n': key });
      caption.setAttribute('id', 'habitat-sheet-label-' + button.id);
      return [button, caption, button.getAttribute('aria-labelledby')];
    });
    const managementLabel = this._make('h4', { 'data-i18n': 'habitat.channelSettings' });
    // Restore Haven's longer keyboard hint when the same button returns to the header.
    let restoreSearchLabels;
    const phoneSearchLabels = () => {
      const originalLang = document.documentElement.lang;
      const saved = ['title', 'aria-label'].map(attr => {
        const binding = 'data-i18n-' + attr;
        const key = searchButton.getAttribute(binding);
        const label = searchButton.getAttribute(attr);
        searchButton.setAttribute(binding, 'habitat.searchPlaceholder');
        searchButton.setAttribute(attr, this._text('searchPlaceholder'));
        return () => {
          if (key !== null) searchButton.setAttribute(binding, key);
          else searchButton.removeAttribute(binding);
          if (label !== null) searchButton.setAttribute(attr, key && originalLang !== document.documentElement.lang ? window.t?.(key) || label : label);
          else searchButton.removeAttribute(attr);
        };
      });
      return () => saved.forEach(restore => restore());
    };
    const restoreCaptions = () => {
      for (const [button, caption, original] of quickActions) {
        if (button.getAttribute('aria-labelledby') !== caption.id) continue;
        if (original === null) button.removeAttribute('aria-labelledby');
        else button.setAttribute('aria-labelledby', original);
      }
    };
    this._restoreSheetLabels = () => { restoreSearchLabels?.(); restoreCaptions(); };
    let slot;
    // These optional actions otherwise take additional space beside More.
    // On phones the same key actions live on the channel sheet.
    const encryption = document.getElementById('e2e-menu-btn');
    if (encryption) this._on(encryption, 'click', event => {
      if (!this._phone.matches) return;
      event.stopImmediatePropagation();
      opener = encryption;
      details.open = true;
    }, true);
    const extras = ['thread-mentions-pill', ...E2E_SHEET_ROWS].map(id => document.getElementById(id))
      .filter(Boolean).map(item => [item, item.parentNode, item.nextSibling]);
    const mentions = document.getElementById('thread-mentions-pill');
    const mentionsLabel = this._make('span', { 'data-i18n': 'header.thread_mentions', 'data-habitat-mentions-label': '' });
    for (const [item, parent, next] of extras) this._move(item, parent, next);
    const readingTools = () => {
      details.open = false;
      restoreSearchLabels?.();
      restoreSearchLabels = null;
      if (this._phone.matches) {
        if (slot) restoreSearchLabels = phoneSearchLabels();
        if (info) info.appendChild(title);
        panel.prepend(quick);
        if (info && topicBar) panel.prepend(topicBar);
        panel.prepend(sheetName);
        for (const [button, caption] of quickActions) {
          if (button === searchButton && !slot) continue;
          const key = caption.getAttribute('data-i18n');
          const translated = window.t?.(key);
          caption.textContent = key.startsWith('habitat.') ? this._text(key.slice(8))
            : translated && translated !== key ? translated : button.getAttribute('aria-label');
          button.setAttribute('aria-labelledby', caption.id);
          quick.appendChild(button);
          button.appendChild(caption);
        }
        panel.insertBefore(everyday, topic);
        managementLabel.textContent = this._text('channelSettings');
        group.prepend(managementLabel);
        if (mentions) {
          const translated = window.t?.('header.thread_mentions');
          mentionsLabel.textContent = translated && translated !== 'header.thread_mentions' ? translated : mentions.title;
          mentions.prepend(mentionsLabel);
        }
        for (const [item] of extras) panel.insertBefore(item, group);
      } else {
        title.remove();
        sheetName.remove();
        everyday.remove();
        managementLabel.remove();
        mentionsLabel.remove();
        restoreCaptions();
        for (const [, caption] of quickActions) caption.remove();
        quick.remove();
        if (info && topicBar) info.appendChild(topicBar);
        if (slot) slot.appendChild(searchButton);
        if (threads) tools.appendChild(threads);
        if (pins) tools.appendChild(pins);
        if (gallery) panel.insertBefore(gallery, topic);
        if (join) panel.insertBefore(join, topic);
        for (const [item, parent, next] of [...extras].reverse()) parent.insertBefore(item, next?.parentNode === parent ? next : null);
      }
    };
    this._on(this._phone, 'change', readingTools);
    if (search && searchButton) {
      slot = this._make('div', { 'data-habitat-header-search': '' });
      box.insertBefore(slot, details);
      this._move(search, slot);
      this._move(searchButton, slot);
      const input = document.getElementById('search-input');
      const results = document.getElementById('search-panel');
      if (results && input) {
        // The header field is too narrow for Haven's filter example. The filter popup lists the same filters.
        this._setAttr(input, 'data-i18n-placeholder', 'habitat.searchPlaceholder');
        this._setAttr(input, 'placeholder', this._text('searchPlaceholder'));
        // Keep Haven's sort handlers and translation bindings when moving them to the results.
        const sort = document.getElementById('sfp-sort');
        const banner = document.getElementById('search-panel-banner');
        if (sort && banner) this._move(sort, results, banner);
        const chips = search.querySelector('.sfp-chips');
        if (chips) {
          const mine = this._make('button', { type: 'button', class: 'sfp-chip', 'data-habitat-mention-filter': '' });
          mine.textContent = 'mentions:me';
          chips.appendChild(mine);
          this._on(mine, 'click', () => window.app?._sfpAppend('mentions:me'));
          // Pair the wire syntax with its meaning in the member's language.
          for (const chip of chips.querySelectorAll('button')) {
            const key = 'searchFilter_' + (chip.dataset.sfpFilter || 'mentions');
            const hint = this._make('span', { class: 'sfp-hint', 'data-i18n': 'habitat.' + key });
            hint.textContent = this._text(key);
            chip.appendChild(hint);
          }
        }
        // Clearing uses the input's ordinary cancellation path and keeps the field ready for the next query.
        const clear = this._make('button', { type: 'button', class: 'icon-btn small', 'data-habitat-clear-search': '',
          'data-i18n-aria-label': 'habitat.clearSearch', 'aria-label': this._text('clearSearch') });
        this._make('span', { 'data-habitat-mark': 'close', 'aria-hidden': 'true' }, clear).textContent = '×';
        search.appendChild(clear);
        this._on(clear, 'click', () => {
          input.value = '';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        });
        const submit = this._make('button', { type: 'button', 'data-habitat-show-results': '' });
        this._make('span', { 'data-habitat-mark': 'search', 'aria-hidden': 'true' }, submit).textContent = '⌕';
        const label = () => submit.setAttribute('aria-label', this._text('showSearchResults'));
        label();
        this._on(document, 'haven:localechange', label);
        const place = () => {
          if (!this._media.matches) search.insertBefore(submit, input.nextSibling);
          else submit.remove();
        };
        place();
        this._on(this._phone, 'change', place);
        // Keep the editable field in the phone results sheet, inside the drawer's focus boundary.
        const body = document.getElementById('app-body');
        const drawer = results.parentElement;
        const placePhoneField = () => {
          const inSheet = search.parentElement === drawer;
          const sheet = this._phone.matches && body.classList.contains('mobile-right-open') &&
            search.style.display === 'flex' && (inSheet || results.style.display === 'flex');
          if (sheet && !inSheet) drawer.insertBefore(search, results);
          else if (!sheet && inSheet) slot.prepend(search);
        };
        this._searchSheetObserver = new MutationObserver(placePhoneField);
        this._searchSheetObserver.observe(body, { attributes: true, attributeFilter: ['class'] });
        for (const node of [results, search]) this._searchSheetObserver.observe(node, { attributes: true, attributeFilter: ['style'] });
        this._on(this._phone, 'change', placePhoneField);
        placePhoneField();
        // A submitted query opens the drawer even while Haven is still drawing its panel.
        const showResults = () => {
          if (this._media.matches || !input.value.trim()) return;
          // The filter picker lives behind the drawer. Escape should close the visible results.
          const filters = document.getElementById('search-filter-popover');
          if (filters) filters.style.display = 'none';
          if (!document.getElementById('app-body')?.classList.contains('mobile-right-open')) document.getElementById('mobile-users-btn')?.click();
          queueMicrotask(() => document.getElementById('search-panel-close')?.focus());
        };
        const popover = document.getElementById('search-filter-popover');
        if (popover) this._on(popover, 'click', event => {
          if (event.target.closest('.sfp-item, .sfp-recent-item, #sfp-date-apply, [data-sfp-filter="pinned"], [data-habitat-mention-filter]') &&
              popover.style.display === 'none') showResults();
        });
        this._on(submit, 'click', () => {
          const query = input.value.trim();
          if (!query) return;
          window.app?._searchSaveRecent?.(query);
          window.app?._searchRun?.(query);
          showResults();
        });
        this._on(input, 'keydown', event => {
          if (event.isComposing || event.key !== 'Enter' || this._media.matches || !input.value.trim()) return;
          // Focus moves to the drawer's Close button during this keystroke. Without this the
          // browser would then activate that button with the same Enter and clear the query.
          event.preventDefault();
          showResults();
        });
        const closeSearch = document.getElementById('search-panel-close');
        if (closeSearch) this._on(closeSearch, 'click', () => {
          if (this._media.matches) return;
          window.app?._closeMobilePanels?.();
          queueMicrotask(() => { (title.isConnected ? title : searchButton).focus({ preventScroll: true }); });
        });
      }
      // Focusing the idle desktop field opens Haven's existing search context.
      const open = () => { if (search.style.display === 'none') searchButton.click(); };
      if (input) {
        this._on(input, 'focus', open);
        this._on(input, 'pointerdown', open);
        this._on(input, 'keydown', event => {
          if (event.key === 'Tab' || event.key === 'Escape' || event.key === 'Shift' || event.ctrlKey || event.metaKey || event.altKey) return;
          open();
        });
      }
    }
    const call = document.getElementById('voice-join-btn');
    const callLabel = document.getElementById('voice-join-label');
    if (call && callLabel) {
      const labelCall = () => call.setAttribute('title', callLabel.textContent.trim());
      this._setAttr(call, 'title', callLabel.textContent.trim());
      this._callLabelObserver = new MutationObserver(labelCall);
      this._callLabelObserver.observe(callLabel, { childList: true, characterData: true, subtree: true });
    }
    const channelSelected = () => {
      const channel = window.app?.channels?.find(ch => ch.code === window.app.currentChannel);
      return channel && !channel.is_dm;
    };
    const canEdit = () => channelSelected() && (window.app.user?.isAdmin || window.app._hasPerm?.('set_channel_topic'));
    const topic = this._menuAction(panel, 'topic', '✎', 'edit', () => {
      if (canEdit()) window.app._editTopic();
    });
    topic.setAttribute('data-habitat-channel-action', 'topic');
    const everyday = this._make('div', { 'data-habitat-sheet-actions': '' });
    const actions = [
      ['mark-read', 'check', 'habitat.markRead'], ['mute', 'bell-off', 'channels.mute_channel'],
      ['notifications', 'bell', 'habitat.notifications'], ['copy-channel-link', 'link', 'context_menu.channel.copy_link']
    ].map(([action, icon, key]) => {
      const button = this._menuAction(everyday, null, '', icon, () => {
        if (!channelSelected()) return;
        if (action === 'notifications') { this._openNotificationSettings(window.app.currentChannel, opener); return; }
        const native = document.querySelector('#channel-ctx-menu [data-action="' + action + '"]');
        if (!native) return;
        // Haven's row handlers consume and clear the selected channel synchronously.
        window.app._ctxMenuChannel = window.app.currentChannel;
        // This shortcut checked the open channel. The sidebar button can still describe a previous channel.
        const disabled = native.disabled;
        if (action === 'mark-read') native.disabled = false;
        native.click();
        if (action === 'mark-read') native.disabled = disabled;
      });
      button.setAttribute('data-habitat-sheet-action', action);
      // The sheet draws this name as the row's words, so it is set before the first sync.
      button.setAttribute('aria-label', key.startsWith('habitat.') ? this._text(key.slice(8)) : window.t?.(key) || key);
      return { button, action, key };
    });
    const group = this._make('div', { 'data-habitat-channel-management': '' }, panel);
    readingTools();
    move('channel-code-display', group);
    move('copy-code-btn', group);
    const canRotate = () => channelSelected() && window.app.user?.isAdmin;
    const rotate = this._menuAction(group, 'rotate', '↻', 'refresh', () => {
      if (canRotate()) document.getElementById('code-rotate-now-btn')?.click();
    });
    rotate.setAttribute('data-habitat-channel-action', 'rotate');
    move('channel-code-settings-btn', group);
    move('move-select-btn', group);
    const leave = this._menuAction(group, null, '', 'logout', () => {
      if (!channelSelected() || window.app.user?.isAdmin) return;
      window.app._ctxMenuChannel = window.app.currentChannel;
      document.querySelector('#channel-ctx-menu [data-action="leave-channel"]')?.click();
    });
    leave.setAttribute('data-habitat-channel-action', 'leave');
    leave.setAttribute('data-i18n-aria-label', 'context_menu.channel.leave');
    const sync = () => {
      const app = window.app;
      everyday.hidden = !channelSelected();
      if (this._phone.matches && !everyday.hidden) {
        const code = app.currentChannel;
        // Hide muted removes the row, so read the saved choice that Haven's own menu reads.
        let muted = false;
        try { muted = JSON.parse(localStorage.getItem('haven_muted_channels') || '[]').includes(code); } catch { /* A corrupt list offers Mute. */ }
        for (const { button, action, key } of actions) {
          const label = muted && action === 'mute' ? 'channels.unmute_channel' : key;
          button.setAttribute('aria-label', label.startsWith('habitat.') ? this._text(label.slice(8)) : window.t(label));
          button.disabled = action === 'mark-read' && !(app.unreadCounts?.[code] || app.forumUnread?.[code]);
          button.hidden = action === 'copy-channel-link' && !app._canShareChannelLink?.(code);
        }
      }
      topic.hidden = !canEdit();
      rotate.hidden = !canRotate();
      leave.hidden = !channelSelected() || !!app.user?.isAdmin || !!app._isVoiceOnlyChannel?.(app.currentChannel);
      leave.setAttribute('aria-label', window.t?.('context_menu.channel.leave') || 'Leave Channel');
      if (this._phone.matches) labelTitle();
    };
    this._bindMenuKeys(panel);
    this._on(details, 'toggle', () => {
      sync();
      title.setAttribute('aria-expanded', String(details.open));
      if (details.open) {
        // A group or self DM can hide Verify, and a hidden row cannot take
        // focus. The lock then lands on the first encryption row still shown,
        // or on the sheet itself rather than on an unrelated action.
        const rows = this._menuRows(panel);
        const target = opener === encryption ? rows.find(row => E2E_SHEET_ROWS.includes(row.id)) : rows[0];
        if (target) target.focus();
        else {
          if (!panel.hasAttribute('tabindex')) this._setAttr(panel, 'tabindex', '-1');
          panel.focus();
        }
      }
    });
    sync();
    this._on(document, 'pointerdown', event => {
      if (details.open && !details.contains(event.target)) details.open = false;
    }, true);
    this._on(document, 'keydown', event => {
      if (details.open && plainEscape(event)) {
        details.open = false;
        opener.focus();
        event.stopImmediatePropagation();
      }
    }, true);
    this._on(panel, 'click', event => {
      if (!event.target.closest('button')) return;
      if (panel.contains(document.activeElement)) opener.focus({ preventScroll: true });
      details.open = false;
    });
    this._on(panel, 'click', event => {
      const id = event.target.closest('button')?.id;
      if (!details.open || !window.app?.currentChannel || (id !== 'gallery-toggle-btn' && id !== 'threads-toggle-btn')) return;
      // The dialog records focus when Haven opens it. This menu row will be hidden by then.
      opener.focus({ preventScroll: true });
    }, true);
    if (topicBar) this._on(topicBar, 'click', event => {
      if (this._phone.matches) event.stopImmediatePropagation();
    }, true);
  }

  _watchPhoneSheets() {
    const touch = window.matchMedia('(max-width: 768px) and (pointer: coarse)');
    // Fixed sheets live outside the app box that iOS shrinks for the keyboard.
    const viewport = window.visualViewport;
    if (viewport) {
      const root = document.documentElement;
      const height = '--hb-phone-visible-height';
      const bottom = '--hb-phone-covered-bottom';
      for (const name of [height, bottom]) {
        this._inlineRestores.push([root, name, root.style.getPropertyValue(name), root.style.getPropertyPriority(name)]);
      }
      const sync = () => {
        if (!touch.matches || viewport.scale !== 1) {
          root.style.removeProperty(height);
          root.style.removeProperty(bottom);
          return;
        }
        root.style.setProperty(height, viewport.height + 'px');
        root.style.setProperty(bottom, Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px');
      };
      this._on(viewport, 'resize', sync);
      this._on(viewport, 'scroll', sync);
      this._on(touch, 'change', sync);
      sync();
    }
    const change = () => {
      this._stopPhoneSheets?.();
      this._stopPhoneSheets = touch.matches ? this._installPhoneSheets() : null;
    };
    this._on(touch, 'change', change);
    change();
  }

  _installPhoneSheets() {
    const scrim = document.createElement('div');
    scrim.setAttribute('data-habitat-sheet-scrim', '');
    scrim.setAttribute('aria-hidden', 'true');
    scrim.hidden = true;
    document.body.appendChild(scrim);
    const topLayer = typeof scrim.showPopover === 'function';
    if (topLayer) scrim.setAttribute('popover', 'manual');
    const area = this._region('message-area');
    const composer = this._region('composer');
    const permanent = '.input-actions-box, #composer-overflow, [data-habitat-menu], [data-habitat-channel-menu], #status-picker, #emoji-picker, #gif-picker, #channel-ctx-menu, #dm-ctx-menu, #pinned-panel';
    // The Sound Manager's row menu is a floating action menu too.
    const floating = '.channel-ctx-menu, .user-context-menu, .image-context-menu, .voice-user-menu, .profile-popup, .reaction-picker, .reaction-full-picker, .emoji-skin-menu, .sound-row-menu';
    const candidates = new Set(document.querySelectorAll(permanent));
    const listeners = [];
    const on = (target, type, fn, options) => {
      if (!target?.addEventListener) return;
      target.addEventListener(type, fn, options);
      listeners.push(() => target.removeEventListener(type, fn, options));
    };
    let frame = 0, previous = [], cleanup = null, opener = null;
    const visible = node => !node.hidden && node.style.display !== 'none' && !node.matches('.profile-popup-hover') &&
      (!node.matches('.input-actions-box, .composer-overflow') || node.matches('.open')) &&
      (!node.hasAttribute('data-habitat-channel-menu') || node.parentElement.open) && node.getClientRects().length;
    const setSheet = sheet => {
      const last = this._phoneSheet;
      if (last === sheet) return;
      cleanup?.();
      activeState.disconnect();
      cleanup = null;
      this._phoneSheet = sheet;
      if (!sheet) {
        if (topLayer) scrim.hidePopover();
        scrim.hidden = true;
        if (document.activeElement === document.body || !document.activeElement?.getClientRects?.().length) {
          if (last?.id === 'status-picker') document.getElementById('user-bar-avatar')?.focus({ preventScroll: true });
          if (last?.matches('.profile-popup')) {
            const anchor = window.app?._profilePopupAnchor || opener;
            window.app?._focusSurfaceOpener?.(anchor?.closest?.('button, a[href], [tabindex]'));
          }
        }
        return;
      }
      const usePopover = topLayer && !sheet.hasAttribute('popover');
      if (scrim.hidden) {
        scrim.hidden = false;
        if (topLayer) scrim.showPopover();
      }
      // A fixed drawer and the header have their own stacking contexts. The top
      // layer keeps the sheet above its scrim without changing its DOM ancestry.
      sheet.setAttribute('data-habitat-sheet', '');
      if (usePopover) {
        sheet.setAttribute('popover', 'manual');
        sheet.showPopover();
      } else if (!topLayer) {
        sheet.parentNode.insertBefore(scrim, sheet);
      }
      const isComposerPicker = composer?.contains(sheet) && sheet.matches('#emoji-picker, #gif-picker');
      if (isComposerPicker) area?.setAttribute('data-habitat-picker-open', '');
      const pressed = sheet.id === 'message-context-menu' && sheet._anchorEl?.closest('.message[data-msg-id], .message-compact[data-msg-id]');
      if (pressed) pressed.setAttribute('data-habitat-pressed', '');
      const clearActions = sheet.id === 'message-context-menu' ? this._prepareMessageActions(sheet) : null;
      const clearMarks = this._phoneMenuMarks(sheet);
      activeState.observe(sheet, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
      activeState.observe(sheet.parentNode, { childList: true });
      if (!sheet.contains(document.activeElement)) {
        const first = [...sheet.querySelectorAll('button, summary, a[href], [tabindex]')].find(node => !node.disabled && node.getClientRects().length);
        (first || sheet).focus({ preventScroll: true });
      }
      cleanup = () => {
        if (pressed) pressed.removeAttribute('data-habitat-pressed');
        clearMarks?.();
        clearActions?.();
        if (usePopover) {
          if (sheet.isConnected) sheet.hidePopover();
          sheet.removeAttribute('popover');
        }
        if (!topLayer) document.body.appendChild(scrim);
        sheet.removeAttribute('data-habitat-sheet');
        if (isComposerPicker) area?.removeAttribute('data-habitat-picker-open');
      };
    };
    const sync = () => {
      frame = 0;
      // A different file theme may render its anchored menus without any
      // phone sheet styles. Only promote panes that Grafit can lay out.
      if (typeof getComputedStyle !== 'function' || !getComputedStyle(document.documentElement).getPropertyValue?.('--hb-phone-sheets')?.trim()) {
        setSheet(null);
        return;
      }
      const shown = [...candidates].filter(visible);
      for (const node of document.querySelectorAll(floating)) if (!shown.includes(node) && visible(node)) shown.push(node);
      const overflow = document.activeElement?.closest?.('.msg-toolbar-more, .thread-msg-more')?.querySelector('.msg-toolbar-overflow, .thread-msg-overflow');
      if (overflow && visible(overflow)) shown.push(overflow);
      // A new sheet (for example a profile's member menu or the full reaction
      // picker) takes precedence. Closing it reveals the sheet underneath.
      const stack = previous.filter(node => shown.includes(node));
      for (const node of shown) if (!stack.includes(node)) stack.push(node);
      previous = stack;
      const front = stack.at(-1) || null;
      const modal = document.activeElement?.closest?.('.modal-overlay');
      setSheet(modal && !modal.contains(front) && !front?.contains(document.activeElement) ? null : front);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    const activeState = new MutationObserver(schedule);
    const state = new MutationObserver(schedule);
    const watch = node => {
      state.observe(node, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
      if (node.hasAttribute('data-habitat-channel-menu')) {
        state.observe(node.parentNode, { attributes: true, attributeFilter: ['open'] });
      }
    };
    for (const node of candidates) watch(node);
    const additions = new MutationObserver(records => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes || []) if (node.matches?.(permanent) && !candidates.has(node)) {
          candidates.add(node);
          watch(node);
        }
      }
      schedule();
    });
    additions.observe(document.body, { childList: true });
    const account = this._region('account');
    if (account) additions.observe(account, { childList: true });
    on(document, 'click', event => {
      if (!this._phoneSheet) opener = event.target;
      schedule();
    }, true);
    on(document, 'focusin', schedule, true);
    on(document, 'contextmenu', schedule, true);
    on(document, 'haven:themes-changed', schedule);
    // Capture before Haven's document-wide outside handlers. Keep the scrim
    // under the finger until click, so lifting cannot activate the drawer.
    const shield = event => {
      if (event.target !== scrim || !this._phoneSheet) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== 'click') return;
      this._phoneSheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      schedule();
    };
    for (const type of ['pointerdown', 'pointerup', 'click']) on(window, type, shield, true);
    on(document, 'keydown', event => {
      const sheet = this._phoneSheet;
      if (!sheet) return;
      if (plainEscape(event)) { schedule(); return; }
      if (event.key !== 'Tab') return;
      const rows = [...sheet.querySelectorAll('button, summary, input, textarea, select, a[href], [tabindex]')]
        .filter(node => !node.disabled && !node.hidden && node.getClientRects().length);
      const tabbable = rows.filter(node => node.tabIndex >= 0);
      // In a roving menu every item can have tabindex=-1. Keep its focused
      // item until an arrow changes it or Escape dismisses the sheet.
      if (!tabbable.length || !tabbable.includes(document.activeElement) ||
          document.activeElement === (event.shiftKey ? tabbable[0] : tabbable.at(-1))) {
        event.preventDefault();
        event.stopPropagation();
        (event.shiftKey ? tabbable.at(-1) : tabbable[0])?.focus();
      }
    }, true);
    const stopPress = this._watchPhonePress(on, schedule);
    schedule();
    return () => {
      stopPress?.();
      for (const off of listeners) off();
      additions.disconnect();
      state.disconnect();
      if (frame) cancelAnimationFrame(frame);
      const focused = this._phoneSheet?.contains(document.activeElement);
      setSheet(null);
      scrim.remove();
      if (focused && opener?.isConnected && !document.activeElement?.getClientRects?.().length) window.app?._focusSurfaceOpener?.(opener);
    };
  }

  _phoneMenuMarks(sheet) {
    if (!sheet.matches('.channel-ctx-menu, .user-context-menu, .image-context-menu, .voice-user-menu')) return;
    // Haven splits the menu icon from its label. Glyphs may already have replaced that icon.
    const marked = [];
    for (const icon of sheet.querySelectorAll('.ctx-icon, .haven-glyph, .cfn-label')) {
      const row = icon.parentElement;
      if (!row.matches('button, a[href], .cfn-row') || row.hasAttribute('data-habitat-mark') ||
          row.hasAttribute('data-habitat-quick-emoji')) continue;
      const symbol = icon.getAttribute('data-haven-glyph') || icon.firstElementChild?.getAttribute('data-haven-glyph') ||
        icon.firstChild?.textContent || icon.textContent;
      const mark = HabitatLayout.PHONE_MENU_MARKS[symbol.trim().replace(/\uFE0F/g, '')];
      if (typeof mark !== 'string') continue;
      row.setAttribute('data-habitat-mark', mark);
      marked.push(row);
    }
    return () => { for (const row of marked) row.removeAttribute('data-habitat-mark'); };
  }

  _watchPhonePress(on, schedule) {
    const messages = this._region('message-list');
    if (!messages) return;
    const open = (row, x, y) => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      schedule();
    };
    const rowAt = target => {
      const iosImage = !!target.closest('img.chat-image') && document.body.classList.contains('is-ios');
      if (target.closest('a, button, .reaction-badge, .spoiler, .reply-banner, .forum-topic, .message-author, .message-avatar') ||
          (target.closest('img') && !iosImage) || window.app?._moveSelectionActive) return null;
      return target.closest('.message[data-msg-id], .message-compact[data-msg-id]');
    };
    // VoiceOver and a keyboard can invoke the real dots without holding.
    on(messages, 'click', event => {
      if (!event.target.closest('.msg-dots-btn')) return;
      const row = event.target.closest('[data-msg-id]');
      if (!row) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      open(row, event.clientX || 0, event.clientY || 0);
    }, true);
    const stopMessages = this._watchPhoneHold(messages, on, rowAt, open);
    const stopMembers = this._watchPhoneHold(document.body, on, target => {
      if (target.closest('button, a, video, audio, .msg-toolbar')) return null;
      return target.closest('#online-users .user-item, .message-author, .message-avatar, .message-avatar-img, .channel-voice-user, .voice-user-item');
    }, open);
    return () => { stopMessages(); stopMembers(); };
  }

  _watchPhoneHold(host, on, rowAt, open) {
    let start = null, timer = null, held = null, suppressUntil = 0;
    const cancel = () => { clearTimeout(timer); timer = null; start = null; };
    on(host, 'touchstart', event => {
      cancel();
      held = null;
      if (event.touches.length !== 1) return;
      const target = event.target;
      const row = rowAt(target);
      const gridImage = !!target.closest('img.chat-image');
      // A voice participant can be held on stage while the media and its own controls keep their gestures.
      const excluded = () => habitatSwipeExcluded(target, host, gridImage, row?.matches('.voice-user-item'));
      if (!row || excluded()) return;
      const { clientX: x, clientY: y } = event.touches[0];
      start = { x, y, row };
      timer = setTimeout(() => {
        if (!row.isConnected || host.hasAttribute('inert') ||
            excluded()) return cancel();
        cancel();
        open(row, x, y);
        held = row;
        suppressUntil = Infinity;
        navigator.vibrate?.(10);
      }, 450);
    }, { passive: true });
    on(host, 'touchmove', event => {
      const finger = event.touches[0];
      if (start && (event.touches.length !== 1 || Math.hypot(finger.clientX - start.x, finger.clientY - start.y) > 10)) cancel();
    }, { passive: true });
    on(host, 'scroll', cancel, { passive: true, capture: true });
    const finish = () => {
      cancel();
      if (held) suppressUntil = Date.now() + 600;
    };
    on(host, 'touchend', finish, { passive: true });
    on(host, 'touchcancel', finish, { passive: true });
    // A native contextmenu can arrive on either side of the timer. Catch the
    // second one before Haven's document listener can close the first menu.
    on(window, 'contextmenu', event => {
      if (held?.contains(event.target) && Date.now() <= suppressUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (start && start.row.contains(event.target)) {
        held = start.row;
        suppressUntil = Infinity;
        cancel();
      }
    }, true);
    on(window, 'click', event => {
      if (held?.contains(event.target) && Date.now() <= suppressUntil && event.detail !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        held = null;
      }
    }, true);
    return cancel;
  }

  _prepareMessageActions(menu) {
    const row = menu._anchorEl?.closest?.('.message[data-msg-id], .message-compact[data-msg-id]');
    if (!row || menu._restoreHabitatActions) return;
    const app = window.app;
    const code = app.currentChannel;
    const msgId = Number(row.dataset.msgId);
    const original = [...menu.children];
    const restores = [];
    const action = name => menu.querySelector(`[data-action="${name}"]`);
    const close = () => {
      app._hideMessageContextMenu();
      if (row.isConnected) row.focus({ preventScroll: true });
    };
    const react = action('react'), thread = action('thread');
    const rename = (button, key) => {
      const label = button?.lastElementChild;
      if (!label) return;
      const name = label.textContent;
      label.textContent = this._text(key);
      restores.push(() => { label.textContent = name; });
    };
    if (!row.querySelector('.thread-preview')) rename(thread, 'createThread');
    let copy;
    // A burnt DM can retain rawContent after its visible body has been replaced.
    const copyableText = () => {
      const data = row.dataset;
      if (!row.isConnected || row.matches('.message-burned') || (data.burnSeconds && !data.burnStartedAt && String(app.user?.id) !== data.userId) ||
          (data.nsfw === '1' && !data.nsfwShown)) return '';
      const text = data.rawContent;
      if (!text) return '';
      const channel = app.channels?.find(ch => ch.code === code);
      if (channel?.is_dm && (window.HavenE2E?.isEncrypted(text) || app._isGroupEnvelope?.(text) ||
          (channel.is_group && !data.e2e) || ['platform.e2e.waiting_for_key', 'platform.e2e.unable_to_decrypt',
            'header.messages.decrypt_failed'].some(key => text === window.t(key)))) return '';
      // Mixed uploads have separate caption blocks. Attachment markers belong to the renderer.
      const body = row.querySelector('.message-content');
      const parts = body?.querySelectorAll('.content-text-part');
      if (parts?.length) return [...parts].map(part => part.innerText).join('\n');
      if (body?.querySelector('.content-media-part, .file-attachment, .chat-image, .sticker-img, .hidden-image, .media-grid')) return '';
      return app._roleMenuText?.(msgId, text) ?? text;
    };
    if (copyableText()) {
      copy = this._make('button', { type: 'button', tabindex: '-1', class: 'channel-ctx-item', 'data-habitat-copy-text': '' }, menu);
      this._make('span', { 'data-habitat-mark': 'clipboard', 'aria-hidden': 'true' }, copy);
      this._make('span', {}, copy).textContent = this._text('copyMessageText');
      copy.addEventListener('click', () => {
        const value = copyableText();
        close();
        if (!value) return;
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(value).catch(() => app._copyTextFallback(value));
        else app._copyTextFallback(value);
      });
    }
    let unread;
    if (code && msgId > 0 && !app._isForumFeed?.() && !app._isForumChannel?.(code)) {
      unread = this._make('button', { type: 'button', tabindex: '-1', class: 'channel-ctx-item', 'data-habitat-unread-from': '' }, menu);
      this._make('span', { 'data-habitat-mark': 'envelope', 'aria-hidden': 'true' }, unread);
      this._make('span', {}, unread).textContent = this._text('markUnread');
      unread.addEventListener('click', () => {
        close();
        if (row.isConnected && app.currentChannel === code) app._markMessageUnread(row);
      });
    }
    const leading = [react, action('reply'), action('edit'), thread, copy, unread, action('copy-link')].filter(Boolean);
    for (const button of leading.reverse()) menu.prepend(button);
    if (react && app._channelAllowsReactions(code)) {
      const quick = this._make('div', { 'data-habitat-quick-react': '', 'data-user-content': '' }, menu);
      menu.prepend(quick);
      const candidates = [...app._reactionUsage(), ...app._getQuickEmojis(), ...(app.emojis || []).slice(0, 8)];
      const shown = new Set();
      const owns = value => [...row.querySelectorAll('.reaction-badge.own')].some(badge => badge.dataset.emoji === value);
      const reactionLabels = {
        '👍': 'reactionThumbsUp', '👎': 'reactionThumbsDown', '😂': 'reactionJoy', '❤': 'reactionHeart',
        '🔥': 'reactionFire', '💯': 'reactionHundred', '😮': 'reactionSurprise', '😢': 'reactionSad',
      };
      for (const emoji of candidates) {
        if (typeof emoji !== 'string' || !emoji) continue;
        const custom = /^:([a-zA-Z0-9_-]+):$/.exec(emoji);
        const url = custom && app._findNamedEmoji(custom[1])?.url;
        if (custom && !url) continue;
        const value = /\p{Emoji_Modifier}/u.test(emoji) ? emoji : app._toneEmoji(emoji);
        if (shown.has(value)) continue;
        shown.add(value);
        // Search synonyms can start with the same word for two different reactions.
        const base = emoji.replace(/\p{Emoji_Modifier}/gu, '');
        const key = reactionLabels[base.replace(/\uFE0F/g, '')];
        const name = custom ? custom[1] : key ? this._text(key) : app._unicodeEmojiNames?.[base] || value;
        const button = this._make('button', { type: 'button', tabindex: '-1', 'aria-checked': String(owns(value)),
          'aria-label': name, title: name, 'data-habitat-quick-emoji': '' }, quick);
        if (url) this._make('img', { src: url, alt: '' }, button);
        else button.textContent = value;
        button.addEventListener('click', () => {
          if (row.isConnected && app.currentChannel === code && app._channelAllowsReactions(code)) {
            const own = owns(value);
            app.socket.emit(own ? 'remove-reaction' : 'add-reaction', { messageId: msgId, emoji: value });
            if (!own) app._reactionUsage(emoji);
          }
          close();
        });
        if (quick.children.length === 4) break;
      }
      react.remove();
      const name = this._text('addReaction');
      const more = this._make('button', { type: 'button', tabindex: '-1', 'data-habitat-quick-add': '', 'aria-label': name, title: name }, quick);
      this._make('span', { 'data-habitat-mark': 'plus', 'aria-hidden': 'true' }, more).textContent = '+';
      const pick = event => {
        event.stopPropagation();
        close();
        if (!row.isConnected || app.currentChannel !== code || !app._channelAllowsReactions(code)) return;
        app._closeReactionPickers();
        app._showReactionPicker(row, msgId);
        row.querySelector('.reaction-more-btn')?.click();
      };
      more.addEventListener('click', pick);
    } else if (react) {
      react.remove();
    }
    // Keep this snapshot on the ephemeral menu. A closed menu can be collected immediately.
    menu._restoreHabitatActions = () => {
      for (const restore of restores) restore();
      menu.replaceChildren(...original);
      delete menu._restoreHabitatActions;
    };
    return menu._restoreHabitatActions;
  }

  // Haven gates its invite panel with an inline display. A root :has() on
  // that style re-checked the whole page after every inline style write
  // anywhere (tooltips, meters, toasts), so the gate is copied to the root.
  _watchInviteGate() {
    const panel = document.getElementById('sidebar-invite-panel');
    if (!panel || typeof MutationObserver !== 'function') return;
    const root = document.documentElement;
    const name = 'data-habitat-invite';
    this._setAttr(root, name, root.getAttribute(name));
    const sync = () => {
      const shown = panel.style.display;
      const state = shown === 'none' ? 'gated' : shown === 'block' ? 'open' : null;
      if (root.getAttribute(name) === state) return;
      if (state) root.setAttribute(name, state);
      else root.removeAttribute(name);
    };
    this._inviteGate = new MutationObserver(sync);
    this._inviteGate.observe(panel, { attributes: true, attributeFilter: ['style'] });
    sync();
  }

  _buildEmptyPanelActions() {
    const attach = (listId, key, activate) => {
      const list = document.getElementById(listId);
      if (!list) return;
      const button = this._make('button', { type: 'button', class: 'btn-sm', 'data-habitat-empty-action': key, 'data-i18n': 'habitat.' + key });
      button.textContent = this._text(key);
      list.parentNode.insertBefore(button, list.nextSibling);
      this._on(button, 'click', activate);
    };
    // Follow the panel's own close path before returning keyboard focus to the feed.
    attach('media-gallery-body', 'viewMessages', () => {
      document.getElementById('media-gallery-close')?.click();
      document.getElementById('messages')?.focus();
    });
    attach('online-users', 'invite', event => {
      const permission = document.getElementById('sidebar-invite-panel');
      if (permission?.style.display !== 'block') return;
      // Keep the list beneath Invite so dismissal can return to this action.
      window.app._openInviteLinksModal(true, event.currentTarget);
    });
    attach('search-panel-list', 'editSearch', () => {
      window.app?._closeMobilePanels?.();
      const field = document.getElementById('search-input');
      const container = document.getElementById('search-container');
      if (container) container.style.display = 'flex';
      field?.focus();
      field?.select();
    });
  }

  _buildWelcomeStates() {
    const newcomer = document.getElementById('welcome-new-member');
    if (newcomer && this._addForms) {
      const button = this._make('button', { type: 'button', class: 'btn-sm btn-accent', 'data-habitat-welcome-add': '', 'data-i18n': 'habitat.add' });
      button.textContent = this._text('add');
      newcomer.parentNode.insertBefore(button, newcomer.nextSibling);
      this._on(button, 'click', () => this._toggleDialog(true, button));
    }

    const led = document.getElementById('connection-led');
    const header = this._region('channel-header');
    if (!led || !header) return;
    const banner = this._make('div', { 'data-habitat-network': '', hidden: '' });
    header.parentNode.insertBefore(banner, header.nextSibling);
    this._make('span', { 'data-habitat-mark': 'signal', 'aria-hidden': 'true' }, banner);
    const line = this._make('span', { 'data-habitat-network-label': '', 'aria-hidden': 'true' }, banner);
    const announcement = this._make('span', { role: 'status', class: 'tp-sr-only' });
    banner.parentNode.insertBefore(announcement, banner.nextSibling);
    const retry = this._make('button', { type: 'button', class: 'btn-sm', 'data-i18n': 'history.retry' }, banner);
    retry.textContent = window.t?.('history.retry');
    const sync = () => {
      const offline = window.navigator?.onLine === false;
      const socket = window.app?.socket;
      banner.hidden = !offline && !led.matches('.danger');
      if (banner.hidden) {
        if (announcement.textContent) announcement.textContent = '';
        return;
      }
      const key = offline ? 'networkOffline' : socket?.active ? 'networkReconnecting' : 'networkLost';
      const label = this._text(key);
      if (line.textContent !== label) line.textContent = label;
      if (announcement.textContent !== label) announcement.textContent = label;
      // A final handshake refusal (for example a ban) has no reconnect scheduled.
      retry.hidden = offline || !socket || socket.active || (!window.app._refusedRetryTimer && !led.matches('.pulse'));
    };
    this._on(retry, 'click', () => {
      const socket = window.app?.socket;
      if (retry.hidden || !socket || socket.connected || socket.active) return;
      socket.connect();
      sync();
    });
    this._on(window, 'online', sync);
    this._on(window, 'offline', sync);
    this._on(document, 'haven:localechange', sync);
    this._networkObserver = new MutationObserver(sync);
    this._networkObserver.observe(led, { attributes: true, attributeFilter: ['class'] });
    sync();
  }

  _buildConversationIntro() {
    const messages = this._region('message-list');
    const header = document.getElementById('channel-header-name');
    if (!messages || !header) return;
    const intro = this._make('div', { 'data-habitat-intro': '' });
    messages.parentNode.insertBefore(intro, messages.nextSibling);
    const mark = this._make('span', { 'aria-hidden': 'true' }, intro);
    const title = this._make('h2', {}, intro);
    const username = this._make('div', { 'data-habitat-dm-username': '', hidden: '' }, intro);
    const hint = this._make('p', {}, intro);
    const profile = this._make('button', { type: 'button', 'data-habitat-intro-profile': '', hidden: '' }, intro);
    let partner;
    const showUsername = (members, presence) => {
      // DM summaries can call a display name "username". The mention roster
      // supplies the account handle, including for an offline partner.
      const handle = partner && (members?.find(member => member.id === partner.id)?.loginName ||
        presence?.loginName || partner.loginName || window.app._memberById(partner.id)?.loginName);
      username.hidden = !handle;
      username.textContent = handle ? '@' + handle : '';
    };
    const syncPartner = (ch, name) => {
      partner = !ch?.is_group && ch?.dm_target;
      const presence = partner && window.app._dmPartnerPresence(ch);
      if (partner) this._syncDmFace(mark, partner, name, presence);
      showUsername(ch && window.app._channelMembersCode === ch.code ? window.app.channelMembers : null, presence);
    };
    const socket = HavenApi.socket;
    if (socket) {
      const membersArrived = data => {
        if (data.channelCode === HavenApi.currentChannel) showUsername(data.members);
      };
      socket.on('channel-members', membersArrived);
      this._stopDmMemberUpdates = () => socket.off('channel-members', membersArrived);
    }
    this._on(profile, 'click', () => { if (partner) this._openDmProfile(partner.id, profile); });
    // A pointer over the card belongs to the conversation, even when the first
    // message hosts it. Don't select, reply to or open the menu for that message.
    for (const type of ['click', 'dblclick', 'contextmenu']) {
      this._on(intro, type, event => { if (messages.contains(intro)) event.stopPropagation(); });
    }
    // Who is already in the room, so joining is not a step into the dark.
    const preview = this._make('div', { 'data-habitat-room-faces': '', role: 'img' }, intro);
    this._on(preview, 'error', event => {
      if (event.target.matches('img')) event.target.remove();
    }, true);
    const overflow = document.createElement('span');
    const people = this._make('div', { 'data-habitat-room-people': '', role: 'status' }, intro);
    const roster = document.getElementById('voice-users');
    let shownRosterLine;
    // Typing replaces its entire text on every update, so slow mode has its own status line.
    const typing = document.getElementById('typing-indicator');
    const slowMode = typing && this._make('span', { 'data-habitat-slowmode': '', role: 'status' });
    if (slowMode) typing.parentNode.insertBefore(slowMode, typing.nextSibling);
    // After a post the line counts down to the next one, as in Discord. The
    // server's refusal names the seconds left, which corrects the clock.
    const slowUntil = new Map();
    let slowTimer = 0;
    const syncSlowMode = () => {
      if (!slowMode) return;
      const channel = window.app?.channels?.find(ch => ch.code === HavenApi.currentChannel);
      slowMode.hidden = !channel || channel.is_dm || !(channel.slow_mode_interval > 0);
      const left = slowMode.hidden ? 0 : Math.ceil(((slowUntil.get(channel.code) || 0) - Date.now()) / 1000);
      const label = slowMode.hidden ? '' : left > 0
        ? this._text('slowModeWait', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })
        : this._text('slowModeOn');
      if (slowMode.textContent !== label) slowMode.textContent = label;
      if (left > 0) slowMode.setAttribute('data-waiting', '');
      else slowMode.removeAttribute('data-waiting');
      const counting = [...slowUntil.values()].some(until => until > Date.now());
      if (counting && !slowTimer) slowTimer = setInterval(syncSlowMode, 1000);
      if (!counting && slowTimer) slowTimer = clearInterval(slowTimer) || 0;
    };
    this._on(document, 'haven:localechange', syncSlowMode);
    const slowSocket = window.app?.socket;
    const slowExempt = app => app.user?.isAdmin || (app.user?.effectiveLevel || 0) >= 25;
    const slowSent = data => {
      const app = window.app;
      // Sending empties the draft without an input event.
      if (charCount && data?.message?.user_id === app?.user?.id) syncCharCount();
      const channel = app?.channels?.find(ch => ch.code === data?.channelCode);
      if (!channel || channel.is_dm || !(channel.slow_mode_interval > 0) || slowExempt(app)) return;
      if (data.message?.user_id !== app.user?.id) return;
      slowUntil.set(channel.code, Date.now() + channel.slow_mode_interval * 1000);
      syncSlowMode();
    };
    const slowRefused = message => {
      const wait = typeof message === 'string' && /^Slow mode: wait (\d+)s/.exec(message);
      if (!wait || !HavenApi.currentChannel) return;
      slowUntil.set(HavenApi.currentChannel, Date.now() + Number(wait[1]) * 1000);
      syncSlowMode();
    };
    slowSocket?.on('new-message', slowSent);
    slowSocket?.on('error-msg', slowRefused);
    // The draft shows how much room is left only near the limit, and turns red past it.
    const draft = document.getElementById('message-input');
    const composer = draft?.parentElement;
    const charCount = composer && this._make('span', { 'data-habitat-char-count': '', 'aria-live': 'polite' });
    if (charCount) composer.appendChild(charCount);
    const syncCharCount = () => {
      const limit = draft.maxLength > 0 ? draft.maxLength : parseInt(window.app?.serverSettings?.max_message_chars, 10) || 2000;
      const left = limit - draft.value.length;
      const near = left <= Math.min(200, Math.ceil(limit / 10));
      charCount.hidden = !near;
      const text = near ? String(left) : '';
      if (charCount.textContent !== text) charCount.textContent = text;
      if (near && left <= 0) charCount.setAttribute('data-over', '');
      else charCount.removeAttribute('data-over');
      const name = !near ? '' : this._text(left < 0 ? 'charsOver' : 'charsLeft', { count: Math.abs(left) });
      if (name) charCount.setAttribute('aria-label', name);
      else charCount.removeAttribute('aria-label');
    };
    if (charCount) {
      syncCharCount();
      this._on(draft, 'input', syncCharCount);
      this._on(document, 'haven:localechange', syncCharCount);
    }
    this._stopComposerWatch = () => {
      slowSocket?.off('new-message', slowSent);
      slowSocket?.off('error-msg', slowRefused);
      clearInterval(slowTimer);
      slowTimer = 0;
    };
    const join = this._make('button', { type: 'button', class: 'btn-sm btn-accent', 'data-habitat-join-room': '' }, intro);
    join.textContent = this._text('joinRoom');
    this._on(join, 'click', () => window.app?._joinVoice());
    // A generated heading scrolls with the first page without becoming a
    // message. Haven relies on its real first child to paginate and trim.
    const historyTitle = 'data-habitat-history-title';
    const historyHint = 'data-habitat-history-hint';
    // The scroller paints the same words. Keep a real heading in reading order
    // without making it a message, or duplicating the empty room introduction.
    const preface = this._make('div', { 'data-habitat-history-preface': '', hidden: '' });
    messages.parentNode.insertBefore(preface, messages);
    const spokenTitle = this._make('h2', {}, preface);
    const spokenHint = this._make('p', {}, preface);
    this._setAttr(messages, historyTitle, '');
    this._setAttr(messages, historyHint, '');
    this._setAttr(messages, 'data-habitat-dm-start', null);
    let privacy, privacyNext;
    this._restoreDmPrivacy = () => {
      // A redraw can replace the entire page just before the observer or teardown runs.
      if (privacy && privacy.dataset.channel === HavenApi.currentChannel && !messages.querySelector(':scope > .dm-privacy') &&
          (messages.contains(privacy) || (messages.getAttribute('data-history') === 'empty' && intro.contains(privacy)))) {
        messages.insertBefore(privacy, privacyNext?.parentNode === messages ? privacyNext : messages.firstChild);
      }
    };
    const syncHistory = () => {
      const history = messages.getAttribute('data-history');
      const atStart = (history === 'start' || history === 'empty') && window.app?._noMoreHistory;
      // The partner card has a real profile button. Keep it inside the oldest
      // message so the scroller's children are still Haven's pagination anchors.
      const isDm = messages.hasAttribute('data-habitat-dm-start');
      const first = (isDm || atStart) && messages.querySelector(':scope > [data-msg-id]');
      if (isDm && atStart && first) {
        if (first.firstElementChild !== intro) first.prepend(intro);
      } else if (messages.nextSibling !== intro) {
        messages.parentNode.insertBefore(intro, messages.nextSibling);
      }
      // Until the introduction loads, the oldest visible message carries the disclosure.
      // Neither the list's pagination anchors nor the height of its viewport change.
      const incoming = messages.querySelector(':scope > .dm-privacy');
      if (privacy && ((incoming && incoming !== privacy) || !isDm || privacy.dataset.channel !== HavenApi.currentChannel)) {
        privacy.remove();
        privacy = null;
      }
      if (incoming && incoming !== privacy && isDm && incoming.dataset.channel === HavenApi.currentChannel) {
        privacy = incoming;
        privacyNext = privacy.nextSibling;
      }
      if (privacy) {
        if (atStart && privacy.parentNode !== intro) intro.appendChild(privacy);
        else if (!atStart && first && privacy.parentNode !== first) first.prepend(privacy);
      }
      const heading = atStart && !isDm ? title.textContent : '';
      const description = atStart && !isDm && !hint.hidden ? hint.textContent : '';
      const hidePreface = !heading || !first || messages.matches('.forum-view, .forum-gallery, .forum-feed');
      if (preface.hidden !== hidePreface) preface.hidden = hidePreface;
      if (!hidePreface) {
        if (spokenTitle.textContent !== heading) spokenTitle.textContent = heading;
        if (spokenHint.textContent !== description) spokenHint.textContent = description;
      }
      if (messages.getAttribute(historyTitle) !== heading) messages.setAttribute(historyTitle, heading);
      if (messages.getAttribute(historyHint) !== description) messages.setAttribute(historyHint, description);
    };
    const joinFlag = 'data-habitat-room-join';
    this._setAttr(document.documentElement, joinFlag, document.documentElement.getAttribute(joinFlag));
    const syncJoin = () => {
      const app = window.app;
      const channel = HavenApi.currentChannel;
      const connected = app?.voice?.inVoice && app.voice.currentChannel === channel;
      const voiceRoom = header.hasAttribute('data-habitat-voice-title');
      const wasConnected = intro.hidden;
      intro.hidden = voiceRoom && !!connected;
      join.hidden = !voiceRoom || !app?._canUseVoice?.() || intro.hidden;
      // Leaving removes the stage that held focus. The stage closes after this
      // sync, so check once it has and hand focus to the room's Join.
      if (wasConnected && !join.hidden) queueMicrotask(() => {
        const active = document.activeElement;
        const lost = !active || active === document.body || active.isConnected === false;
        if (lost && !join.hidden && !intro.hidden) join.focus({ preventScroll: true });
      });
      // The header's copy of Join stands aside for the room's own button (see the CSS).
      const owns = !join.hidden && intro.getAttribute('data-habitat-intro') === 'voice';
      if (document.documentElement.hasAttribute(joinFlag) !== owns) {
        if (owns) document.documentElement.setAttribute(joinFlag, '');
        else document.documentElement.removeAttribute(joinFlag);
      }
      people.hidden = !voiceRoom || intro.hidden;
      preview.hidden = people.hidden;
      if (people.hidden) return;
      // Before joining, the stage is hidden. Keep roster recovery reachable beside Join.
      const line = roster?.firstElementChild;
      if (line?.dataset.surface) {
        preview.hidden = true;
        if (shownRosterLine !== line) {
          const copy = line.cloneNode(true);
          copy.querySelector('button')?.addEventListener('click', () => line.querySelector('button')?.click());
          people.replaceChildren(copy);
          shownRosterLine = line;
        }
        people.className = '';
        return;
      }
      shownRosterLine = null;
      // Haven lists a room's people in the row after it; count what it drew.
      const row = document.querySelector(`.channel-item[data-code="${CSS.escape(channel)}"]`);
      const list = row?.nextElementSibling;
      const rows = list?.matches('.channel-voice-users')
        ? [...list.querySelectorAll('.channel-voice-user')].filter(person => !person.hasAttribute('data-habitat-leave')) : [];
      const count = rows.length;
      // Keep each person's preview through roster redraws, including mute changes.
      const portraits = new Map([...preview.children].map(face => [face.dataset.habitatAvatarId, face]));
      const faces = [];
      const names = [];
      for (const person of rows.slice(0, 6)) {
        const source = person.querySelector('[data-habitat-face]');
        if (!source) continue;
        const portrait = portraits.get(person.dataset.userId);
        faces.push(portrait?.isEqualNode(source) ? portrait : source.cloneNode(true));
        const label = source.querySelector('.habitat-presence-dot')?.getAttribute('aria-label');
        names.push([person.dataset.username, label].filter(Boolean).join(', '));
      }
      // The picture strip exposes the same names and states without interrupting the live room count.
      preview.setAttribute('aria-label', names.join(' · '));
      if (!faces.length) preview.hidden = true;
      if (count > 6) {
        const extra = '+' + (count - 6);
        if (overflow.textContent !== extra) overflow.textContent = extra;
        faces.push(overflow);
      }
      if (preview.children.length !== faces.length || faces.some((face, i) => preview.children[i] !== face)) {
        preview.replaceChildren(...faces);
      }
      people.className = count ? '' : 'surface-state';
      const text = count ? this._text(count === 1 ? 'roomOne' : 'roomMany', { n: count }) : this._text('roomEmpty');
      if (people.textContent !== text) people.textContent = text;
    };
    this._syncJoin = syncJoin;
    const sync = () => {
      syncSlowMode();
      const name = header.textContent.trim();
      const dm = document.body.classList.contains('viewing-dm');
      const channel = HavenApi.currentChannel;
      if (channel !== this._lastConversation) {
        this._lastConversation = channel;
        // Welcome has no channel of its own. Keep the list the member is browsing.
        if (channel) this._selectList?.(dm ? 'messages' : 'channels');
      }
      // A voice room is not a text channel: its title carries a speaker, not a hash.
      const voiceRoom = !dm && !!window.app?._isVoiceOnlyChannel?.(channel);
      if (voiceRoom) header.setAttribute('data-habitat-voice-title', name.replace(/^#\s*/, ''));
      else header.removeAttribute('data-habitat-voice-title');
      const bare = name.replace(dm ? /^(?:@|👥)\s*/ : /^#\s*/, '');
      const conversation = dm && window.app?.channels?.find(ch => ch.code === channel);
      syncPartner(conversation, bare);
      if (!partner) {
        mark.textContent = conversation?.is_group ? '👥' : dm ? '@' : voiceRoom ? '' : '#';
      }
      if (conversation?.is_group) mark.setAttribute('data-habitat-dm-group', '');
      else mark.removeAttribute('data-habitat-dm-group');
      if (dm) messages.setAttribute('data-habitat-dm-start', '');
      else messages.removeAttribute('data-habitat-dm-start');
      intro.setAttribute('data-habitat-intro', voiceRoom ? 'voice' : dm ? 'dm' : 'channel');
      title.textContent = voiceRoom || dm || !bare ? bare : this._text('channelWelcome', { name: bare });
      profile.hidden = !partner;
      profile.textContent = window.t?.('context.view_profile') || 'View Profile';
      hint.hidden = voiceRoom;
      syncJoin();
      hint.textContent = bare ? this._text(dm ? 'dmStart' : 'channelStart', { name: bare }) : '';
      syncHistory();
    };
    // Keep date labels inside their messages. Pagination, deletion and window trimming
    // all use the list's real children as message IDs and scroll anchors.
    let formatter;
    let dateZone;
    const syncDays = () => {
      if (messages.matches('.forum-view, .forum-feed, .forum-gallery')) return;
      const zone = window.app?._userTimeZone?.() || undefined;
      if (!formatter || dateZone !== zone) {
        dateZone = zone;
        formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: zone });
      }
      let previous;
      for (const row of messages.children) {
        const stamp = row.getAttribute('data-time');
        if (!stamp) continue;
        const instant = Date.parse(stamp);
        if (!Number.isFinite(instant)) continue;
        const day = formatter.format(instant);
        const label = row.querySelector(':scope > .habitat-day-divider');
        if (day === previous) label?.remove();
        else if (!label || label.textContent !== day) {
          const divider = label || document.createElement('div');
          divider.setAttribute('class', 'habitat-day-divider');
          divider.textContent = day;
          if (!label) {
            const first = row.firstElementChild;
            if (first && (first === intro || first === privacy)) row.insertBefore(divider, first.nextSibling);
            else row.prepend(divider);
          }
        }
        previous = day;
      }
    };
    syncDays();
    this._historyObserver = new MutationObserver(() => { syncHistory(); syncDays(); });
    this._historyObserver.observe(messages, { childList: true, attributes: true, attributeFilter: ['data-history', 'class'] });
    this._on(messages, 'scrollend', syncHistory);
    const indicator = document.getElementById('voice-active-indicator');
    if (indicator) {
      this._joinObserver = new MutationObserver(syncJoin);
      this._joinObserver.observe(indicator, { attributes: true, attributeFilter: ['style'] });
    }
    // Haven redraws the channel list when someone joins or leaves a room.
    const channels = document.getElementById('channel-list');
    if (channels) {
      this._peopleObserver = new MutationObserver(records => {
        if (!records.length || records.some(record => record.target === channels)) syncSlowMode();
        // A roster reply can wake this observer before the sidebar has drawn its faces.
        const facesChanged = records.some(record => record.target.matches?.('[data-habitat-face]')
          || [...record.addedNodes].some(node => node.matches?.('[data-habitat-face]')));
        if (!records.length || records.some(record => record.target === roster) || voiceListsChanged(records, channels) || facesChanged) syncJoin();
      });
      this._peopleObserver.observe(channels, { childList: true, subtree: true });
      if (roster) this._peopleObserver.observe(roster, { childList: true });
    }
    this._nameObserver = new MutationObserver(sync);
    this._nameObserver.observe(header, { childList: true, characterData: true, subtree: true });
    this._on(document, 'haven:presence-change', event => {
      const code = event.detail?.channelCode;
      if (!partner || (code && code !== HavenApi.currentChannel)) return;
      const ch = window.app.channels?.find(ch => ch.code === HavenApi.currentChannel);
      syncPartner(ch, title.textContent);
    });
    this._on(document, 'haven:localechange', sync);
    sync();
  }

  _buildHistoryControls() {
    const messages = this._region('message-list');
    const area = this._region('message-area');
    const jump = document.getElementById('jump-to-bottom');
    if (!messages || !area || !jump) return;
    const banner = this._make('div', { 'data-habitat-unread': '' });
    area.insertBefore(banner, messages);
    const bar = this._make('div', { 'data-habitat-unread-bar': '' }, banner);
    const count = this._make('span', { id: 'habitat-opening-unread-count' }, bar);
    const read = this._make('button', { type: 'button', 'aria-describedby': count.id }, bar);
    const manual = () => window.app?._manualUnreadPositions?.()[window.app.currentChannel];
    const sync = () => {
      const n = Number(messages.getAttribute('data-opening-unread'));
      // Short history fits on screen, but an explicit reminder still needs a dismissal.
      const hidden = !(n > 0 && ['start', 'ready'].includes(messages.getAttribute('data-history')))
        || messages.matches('.forum-view, .forum-gallery, .forum-feed')
        || (messages.scrollHeight <= messages.clientHeight + 1 && !manual());
      if (hidden && banner.contains(document.activeElement)) messages.focus({ preventScroll: true });
      banner.hidden = hidden;
      if (!banner.hidden) {
        const label = this._text(n === 1 ? 'oneUnread' : 'manyUnread', { n });
        if (count.textContent !== label) count.textContent = label;
      }
    };
    // Ignore the opening scroll to the unread divider. A member scrolling back to the live end has read it.
    let browsingView;
    const browsing = () => { if (!banner.hidden) browsingView = window.app?._openingView; };
    for (const event of ['wheel', 'pointerdown', 'keydown']) this._on(messages, event, browsing, { passive: true });
    this._on(messages, 'scroll', () => {
      if (!browsingView || browsingView !== window.app?._openingView || banner.hidden || window.app?._noMoreFuture === false) return;
      if (messages.scrollHeight - messages.clientHeight - messages.scrollTop > 1 || manual()) return;
      browsingView = null;
      messages.removeAttribute('data-opening-unread');
    }, { passive: true });
    // The channel was marked read when it opened; the bar only says what was
    // new. Like Discord's, its button dismisses it for this channel and never
    // touches other conversations.
    const dismiss = () => {
      browsingView = null;
      messages.removeAttribute('data-opening-unread');
      const app = window.app;
      if (manual()) {
        const code = app.currentChannel;
        app._setManualUnread(code, null);
        app.unreadCounts[code] = 0;
        app._updateBadge(code);
        // Messages that arrived on top of the reminder were never acknowledged; this read is for the server too.
        const latest = app.channels?.find(ch => ch.code === code)?.latestMessageId || app._newestMsgId;
        if (latest) app.socket?.emit('mark-read', { code, messageId: latest });
      }
    };
    this._on(read, 'click', dismiss);
    // Reading by keyboard from the composer counts as browsing too.
    this._on(document, 'keydown', event => {
      if (['PageDown', 'PageUp', 'End', 'Home'].includes(event.key)) browsing();
    }, true);
    this._setAttr(jump, 'data-habitat-older', '');
    this._setAttr(jump, 'data-habitat-present', '');
    const label = () => {
      jump.setAttribute('data-habitat-older', this._text('olderMessages'));
      jump.setAttribute('data-habitat-present', this._text('jumpPresent'));
      read.textContent = this._text('markRead');
      sync();
    };
    label();
    this._on(document, 'haven:localechange', label);
    this._unreadObserver = new MutationObserver(sync);
    this._unreadObserver.observe(messages, { attributes: true, attributeFilter: ['data-history', 'data-opening-unread', 'class'] });
    // Bars, media panels and a multiline draft can all move the bottom edge of the scroller.
    if (typeof ResizeObserver !== 'function') return;
    const prop = '--hb-below-list';
    this._inlineRestores.push([jump, prop, jump.style.getPropertyValue(prop), jump.style.getPropertyPriority(prop)]);
    const measure = () => {
      const offset = Math.max(0, area.clientHeight - messages.offsetTop - messages.offsetHeight) + 'px';
      if (jump.style.getPropertyValue(prop) !== offset) jump.style.setProperty(prop, offset);
    };
    this._historySize = new ResizeObserver(measure);
    for (const el of [area, ...area.children]) this._historySize.observe(el);
    measure();
  }

  // A landscape stage can trade a tenth of the tile width for another column. A narrow grid can use squarer
  // portraits, while a filmstrip always keeps its single row of 16:9 tiles.
  // How a DM call fills its band: 'faces' when nobody shows a picture,
  // 'media' once a camera or a screen is on, null outside a DM.
  static dmCallShape(isDm, slots) {
    if (!isDm) return null;
    return slots.every(slot => slot.row && !slot.camera && !slot.share) ? 'faces' : 'media';
  }

  // What the band's clock says: the ring while it rings, then the talk time.
  static dmCallText(info, ringing, format) {
    if (!info) return '';
    if (info.ringing) return ringing;
    return info.connected || info.elapsed > 0 ? format(info.elapsed) : '';
  }

  static stageGrid(count, width, height, gap, rows = 0, minRatio = 16 / 9) {
    let best = { cols: 1, rows: Math.max(1, count), width: 0, height: 0 };
    let widest = 0;
    for (let cols = 1; cols <= count; cols++) {
      const lines = rows || Math.ceil(count / cols);
      if (rows && cols * rows < count) continue;
      let w = (width - gap * (cols - 1)) / cols;
      let h = (height - gap * (lines - 1)) / lines;
      if (w <= 0 || h <= 0) continue;
      if (w / h > 16 / 9) w = h * 16 / 9;
      else if (w / h < minRatio) h = w / minRatio;
      widest = Math.max(widest, w);
      if (w === widest || (width > height && w >= widest * .9)) best = { cols, rows: lines, width: w, height: h };
    }
    return best;
  }

  _placeCallPopup(panel, button) {
    const anchor = button.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const gap = rem / 2;
    const clamp = (value, max) => Math.max(gap, Math.min(value, max - gap));
    const above = anchor.top - box.height - gap;
    panel.dataset.side = above >= gap ? 'above' : 'below';
    panel.style.left = clamp(anchor.right - box.width, window.innerWidth - box.width) / rem + 'rem';
    panel.style.top = clamp(above >= gap ? above : anchor.bottom + gap, window.innerHeight - box.height) / rem + 'rem';
  }

  _openCallSoundboard(button) {
    const app = window.app;
    const panel = this._make('dialog', { id: 'sb-call-picker', 'aria-label': this._text('soundboard'), tabindex: '-1' }, document.body);
    const header = this._make('div', { class: 'sb-picker-header' }, panel);
    this._make('strong', {}, header).textContent = this._text('soundboard');
    const close = this._make('button', { type: 'button', 'aria-label': window.t('modals.common.close') }, header);
    this._make('span', { 'data-habitat-mark': 'close', 'aria-hidden': 'true' }, close).textContent = '×';
    const search = this._make('input', { type: 'search', id: 'sb-call-search', class: 'settings-text-input',
      placeholder: window.t('modals.sound_manager.search_placeholder'), 'aria-label': window.t('modals.sound_manager.search_placeholder') }, panel);
    const grid = this._make('div', { id: 'sb-call-grid', class: 'soundboard-grid' }, panel);
    const fit = () => {
      if (!this._phone.matches) this._placeCallPopup(panel, button);
      else { panel.style.left = ''; panel.style.top = ''; }
    };
    const observer = new ResizeObserver(fit);
    const dismiss = () => panel.close();
    this._dismissCallSoundboard = dismiss;
    panel.addEventListener('close', () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      panel.remove();
      this._dismissCallSoundboard = null;
      if (button.isConnected) button.focus({ preventScroll: true });
    }, { once: true });
    close.onclick = dismiss;
    panel.addEventListener('click', event => {
      const box = panel.getBoundingClientRect();
      if (event.target === panel && (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom)) dismiss();
    });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        return;
      }
      if (event.altKey || !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      const plays = [...grid.querySelectorAll('.sb-play:enabled')];
      const i = plays.indexOf(event.target);
      if (i < 0 && !(event.key === 'ArrowDown' && (event.target === search || event.target === panel))) return;
      const rtl = getComputedStyle(grid).direction === 'rtl' ? -1 : 1;
      let target = plays[i < 0 ? 0 : i + (event.key === 'ArrowLeft' ? -rtl : rtl)];
      // The last row of a section may be short. Land in the nearest column in the next row.
      if (i >= 0 && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        const current = plays[i].getBoundingClientRect();
        const nextRow = plays.map(play => ({ play, rect: play.getBoundingClientRect() }))
          .filter(({ rect }) => Math.sign(rect.top - current.top) === direction)
          .sort((a, b) => Math.abs(a.rect.top - current.top) - Math.abs(b.rect.top - current.top) ||
            Math.abs(a.rect.left - current.left) - Math.abs(b.rect.left - current.left));
        target = nextRow[0]?.play;
      }
      event.preventDefault();
      target?.focus();
    });
    search.oninput = () => app._renderSoundboard();
    app._renderSoundboard();
    panel.showModal();
    (this._phone.matches ? panel : search).focus();
    fit();
    observer.observe(panel);
    window.addEventListener('resize', fit);
  }

  _buildStageMenu(button, stage, spread, showGrid, onPage) {
    const menu = this._newMenu(document.body, 'call');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', this._text('callActions'));
    const actions = new WeakMap();
    const marks = { '🎙️': 'mic', '🔊': 'voice', '⚙': 'gear', 'ⓘ': 'info', '♫': 'sliders', '♪': 'music',
      '⧉': 'popout', '×': 'close', '−': 'minus' };
    this._on(menu, 'click', event => {
      const row = event.target.closest?.('button');
      if (row && !row.disabled && !menu.hidden) actions.get(row)?.();
    });
    const add = (name, icon, action, disabled = false) => {
      const row = this._make('button', {
        type: 'button', role: 'menuitem', tabindex: '-1', 'aria-label': name, 'data-habitat-label': name
      }, menu);
      if (typeof icon === 'string') {
        this._make('span', { 'data-habitat-mark': marks[icon], 'aria-hidden': 'true' }, row).textContent = icon;
      } else row.appendChild(icon);
      row.disabled = disabled;
      actions.set(row, action);
    };
    this._bindMenu(button, menu, () => {
      menu.replaceChildren();
      const forward = (id, key, icon, page = false, afterClick) => {
        const source = document.getElementById(id);
        if (!source) return;
        const press = () => {
          // Return an audio dialog to More when its menu row has disappeared.
          if (id === 'voice-soundboard-btn' || id === 'voice-listen-together-btn') button.focus();
          source.click();
          afterClick?.();
        };
        add(this._text(key), icon, page ? () => onPage(press) : press, source.disabled || source.getAttribute('aria-disabled') === 'true');
      };
      // A member who keeps mute and deafen in the sidebar loses sight of
      // those buttons in compact fullscreen. Their native actions stay here.
      if (stage.contains(button) && button.closest('[data-habitat-call-bar]')) {
        for (const [base, glyph] of [['mute', '🎙️'], ['deafen', '🔊']]) {
          const header = document.getElementById(`voice-${base}-btn-header`);
          const source = document.getElementById(`voice-${base}-btn`);
          if (source && !header?.getClientRects().length) {
            add(source.getAttribute('aria-label') || source.title, glyph, () => source.click(),
              source.disabled || source.getAttribute('aria-disabled') === 'true');
          }
        }
      }
      forward('voice-settings-toggle', 'voiceSettings', '⚙', true, () => {
        const panel = this._region('voice-settings');
        if (panel && panel.style.display !== 'none') panel.querySelector('[data-habitat-close-settings]')?.focus();
      });
      if (this._openConnection) add(this._text('connection'), 'ⓘ', () => onPage(() => this._openConnection(button)));
      const divider = () => this._make('div', { class: 'channel-ctx-sep', role: 'separator' }, menu);
      if (menu.children.length && (document.getElementById('voice-soundboard-btn') || document.getElementById('voice-listen-together-btn'))) divider();
      const soundboard = document.getElementById('voice-soundboard-btn');
      if (soundboard && window.app?._renderSoundboard) {
        add(this._text('soundboard'), '♫', () => this._openCallSoundboard(button),
          soundboard.disabled || soundboard.getAttribute('aria-disabled') === 'true');
      } else forward('voice-soundboard-btn', 'soundboard', '♫', true);
      forward('voice-listen-together-btn', 'listenTogether', '♪', true);
      if (stage.hasAttribute('data-habitat-focus')) add(this._text('showGrid'), this._icon(CALL_GRID_PATH), showGrid);
      if (!spread.hidden && spread.getAttribute('aria-pressed') !== 'true') add(this._text('sideBySide'), this._icon(CALL_SPREAD_PATH), () => spread.click());
      const cameras = stage.querySelectorAll('.webcam-tile');
      const shares = [...stage.querySelectorAll('.screen-share-tile')].filter(tile => tile.getAttribute('data-hidden') !== 'true');
      if (menu.children.length && (cameras.length || shares.length)) divider();
      for (const tile of [...cameras, ...shares]) {
        const popped = tile.matches('.stream-popped-out, .webcam-popped-out');
        const camera = tile.matches('.webcam-tile');
        let popout = tile.querySelector('.stream-popout-btn');
        if (popped && document.pictureInPictureElement !== tile.querySelector('video')) {
          const overlay = tile.id.replace(camera ? 'webcam-tile-' : 'screen-tile-', camera ? 'webcam-pip-' : 'stream-pip-');
          popout = document.getElementById(overlay)?.querySelector('.stream-pip-popin');
        }
        const name = tile.querySelector('.webcam-tile-label, .screen-share-tile-label')?.textContent;
        const key = popped ? (camera ? 'returnCamera' : 'returnScreen') : (camera ? 'popCamera' : 'popScreen');
        if (popout) add(this._text(key, { name: name || this._text('participant') }), '⧉', () => popout.click(), popout.disabled);
      }
      if (cameras.length) forward('webcam-close-btn', 'closeCameras', '×');
      if (shares.length) {
        const voice = window.app?.voice;
        // Only the mesh minimise handler hides the tiles themselves. On the relay it hides the dissolved panel.
        if (voice?.inVoice && !voice._relay && voice._callTransport !== 'relay') forward('screen-share-minimize', 'minimizeStreams', '−');
        forward('screen-share-close', 'closeStreams', '×');
      }
      this._placeCallPopup(menu, button);
    });
    return menu;
  }

  // One grid holds everyone in the call. Haven keeps people, cameras and
  // screen shares in three separate boxes that stack and scroll; here the
  // boxes dissolve and every tile is given a cell, so a camera fills its
  // owner's tile and a screen share takes the large spot with the rest in a
  // row beneath. Haven's own tiles are placed, never rebuilt: their buttons,
  // menus and handlers keep working. The placeholder marks the roster's original position.
  _buildCallStage(mode) {
    const indicator = document.getElementById('voice-active-indicator');
    const area = this._region('message-area');
    const roster = this._region('voice-roster');
    if (!area || !indicator || !roster) return;
    const anchor = this._make('div', { 'data-habitat-roster-home': '' });
    roster.parentNode.insertBefore(anchor, roster);
    const label = this._text('callView');
    const button = this._make('button', {
      type: 'button', 'data-habitat-call-view': '', 'aria-pressed': 'false',
      'aria-controls': roster.id, 'aria-label': label, title: label
    });
    indicator.parentNode.insertBefore(button, indicator);
    button.appendChild(this._icon(CALL_GRID_PATH));
    const users = document.getElementById('voice-users');
    const stage = this._make('div', { 'data-habitat-call-stage': '', tabindex: '-1' });
    const header = roster.querySelector('.voice-panel-header') || this._make('div', { class: 'voice-panel-header' }, stage);
    const stageBar = this._make('div', { 'data-habitat-stage-bar': '' });
    const heading = this._make('h3', { 'data-habitat-stage-title': '' }, stageBar);
    this._make('span', { 'data-habitat-mark': 'voice', 'aria-hidden': 'true' }, heading);
    const stageName = this._make('span', {}, heading);
    const media = [this._region('webcams'), this._region('screen-shares')].filter(box => box?.parentNode === area);
    const homes = new Map();
    const marks = ['data-habitat-focused', 'data-habitat-on-camera', 'data-habitat-paired', 'data-habitat-offer',
      'data-habitat-strip-hidden', 'data-habitat-camera-active'];
    let placed = new Set();
    let focusKey = null;   // the tile the member chose to enlarge
    let autoFocus = true;  // a new screen share takes the large spot until the member puts it back
    let shareCount = 0;
    let spread = false;    // every shared screen in the large spot at once, when the member asks for it
    let stripCollapsed = false;
    let cast = null;       // what was on the stage at the last arrangement: tile -> its row and where it sat
    let lastSize = '';     // the stage's own size then, to tell a regrouping from a window being resized
    const glides = new WeakMap();
    let keyboardAction = null;
    this._on(document, 'focusin', event => {
      const target = stage.contains(event.target) ? event.target : null;
      const offer = target?.matches('.voice-stream-badge[data-habitat-watch-label]');
      keyboardAction = null;
      if (!offer && !target?.matches('[data-habitat-enlarge]')) return;
      const id = target.closest('.voice-user-item')?.dataset.userId
        || target.closest('.webcam-tile[data-habitat-paired]')?.id.slice('webcam-tile-'.length);
      if (id) keyboardAction = { id, target, offer };
    });
    // Alone in a room, the stage says so and offers the way to bring people in.
    const alone = this._make('div', { 'data-habitat-alone': '', hidden: '' }, stage);
    this._stageAlone = alone;
    this._make('strong', {}, alone).textContent = this._text('aloneTitle');
    this._make('span', {}, alone).textContent = this._text('aloneHint');
    const invite = this._make('button', { type: 'button' }, alone);
    invite.textContent = this._text('invite');
    const headerInvite = this._make('button', {
      type: 'button', 'data-habitat-stage-invite': '', 'aria-label': invite.textContent, title: invite.textContent, hidden: ''
    }, stageBar);
    headerInvite.appendChild(this._icon('M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 19.5c.5-3.1 2.8-5 6-5s5.5 1.9 6 5M18 8v6M15 11h6'));
    const invitePeople = event => {
      const opener = event.currentTarget;
      onPage(() => {
        if (document.getElementById('sidebar-invite-panel')?.style.display === 'none') return;
        window.app._openInviteLinksModal(true, opener);
      });
    };
    this._on(invite, 'click', invitePeople);
    this._on(headerInvite, 'click', invitePeople);
    const gridLabel = this._text('showGrid');
    const gridButton = this._make('button', {
      type: 'button', 'data-habitat-stage-grid': '', 'aria-label': gridLabel, title: gridLabel, hidden: ''
    }, stageBar);
    gridButton.appendChild(this._icon(CALL_GRID_PATH));
    const spreadLabel = this._text('sideBySide');
    const spreadButton = this._make('button', {
      type: 'button', 'data-habitat-stage-spread': '', 'aria-pressed': 'false',
      'aria-label': spreadLabel, title: spreadLabel, hidden: ''
    }, stageBar);
    spreadButton.appendChild(this._icon(CALL_SPREAD_PATH));
    const fullscreen = this._make('button', { type: 'button', 'data-habitat-stage-fullscreen': '' }, stageBar);
    const fullscreenMark = this._make('span', { 'aria-hidden': 'true' }, fullscreen);
    const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
    const tileFullscreen = () => {
      const element = fullElement();
      return element && element !== stage;
    };
    const exitFull = document.exitFullscreen || document.webkitExitFullscreen;
    fullscreen.hidden = !(stage.requestFullscreen || stage.webkitRequestFullscreen) || !exitFull
      || (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) === false;
    const enterFullscreen = async element => {
      const request = element.requestFullscreen || element.webkitRequestFullscreen;
      try { await request?.call(element); } catch { /* The browser keeps the current view if it refuses. */ }
    };
    const leaveFullscreen = async () => {
      try { await exitFull.call(document); } catch { /* The browser can already be leaving full screen. */ }
      return fullElement() !== stage;
    };
    this._on(fullscreen, 'click', () => {
      if (fullscreen.hidden) return;
      if (fullElement() === stage) void leaveFullscreen();
      else void enterFullscreen(stage);
    });
    const stripLabel = this._text('showParticipants');
    const stripButton = this._make('button', {
      type: 'button', 'data-habitat-strip-toggle': '', 'aria-pressed': 'true',
      'aria-label': stripLabel, title: stripLabel, hidden: ''
    }, stage);
    stripButton.appendChild(this._icon('M6 9.5l6 6 6-6'));
    // In a DM the stage is a band above the conversation, as in Discord: the
    // faces side by side, the call's running time and the dock. Video tiles
    // take the band only while a camera or a screen is on, and the member can
    // make that band taller or shorter.
    const dmClock = this._make('span', { 'data-habitat-dm-call-time': '', role: 'timer', hidden: '' }, stage);
    const dmGhost = this._make('span', { 'data-habitat-dm-call-ghost': '', 'aria-hidden': 'true', hidden: '' }, stage);
    const resizeLabel = this._text('callResize');
    const dmResize = this._make('div', {
      'data-habitat-dm-call-resize': '', role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0',
      'aria-label': resizeLabel, title: resizeLabel, 'aria-valuemin': '12', hidden: ''
    }, stage);
    let dmHeight = null;
    try { dmHeight = parseFloat(localStorage.getItem('habitat_dm_call_height')) || null; } catch { /* storage blocked: the band keeps its default height */ }
    const rootRem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const setDmHeight = rem => {
      const max = Math.max(12, area.clientHeight / rootRem() - 8);
      dmHeight = Math.round(Math.min(max, Math.max(12, rem)) * 4) / 4;
      stage.style.setProperty('--hb-dm-call-h', dmHeight + 'rem');
      dmResize.setAttribute('aria-valuemax', String(Math.round(max)));
      dmResize.setAttribute('aria-valuenow', String(dmHeight));
      try { localStorage.setItem('habitat_dm_call_height', String(dmHeight)); } catch { /* the height lasts for this page only */ }
    };
    this._on(dmResize, 'pointerdown', event => {
      if (event.button !== 0 || dmResize.hidden) return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = stage.getBoundingClientRect().height / rootRem();
      dmResize.setPointerCapture?.(event.pointerId);
      dmResize.setAttribute('data-habitat-dragging', '');
      const move = moved => setDmHeight(startHeight + (moved.clientY - startY) / rootRem());
      const done = () => {
        dmResize.removeEventListener('pointermove', move);
        dmResize.removeEventListener('pointerup', done);
        dmResize.removeEventListener('pointercancel', done);
        dmResize.removeAttribute('data-habitat-dragging');
      };
      dmResize.addEventListener('pointermove', move);
      dmResize.addEventListener('pointerup', done);
      dmResize.addEventListener('pointercancel', done);
    });
    this._on(dmResize, 'keydown', event => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      setDmHeight(stage.getBoundingClientRect().height / rootRem() + step);
    });
    this._paintDmCall = () => {
      const app = window.app;
      const code = stage.hasAttribute('data-habitat-dm-call') ? app?.voice?.currentChannel : null;
      const info = code ? app?._dmCallInfo?.(code) : null;
      const text = HabitatLayout.dmCallText(info, this._text('callRinging'), ms => app._formatCallDuration(ms));
      dmClock.hidden = !text;
      if (dmClock.textContent !== text) dmClock.textContent = text;
      const label = info?.ringing ? text : this._text('callTime');
      if (dmClock.getAttribute('aria-label') !== label) dmClock.setAttribute('aria-label', label);
      // While it rings, the person called waits beside you, faded, as in Discord.
      const channel = code && app.channels?.find(ch => ch.code === code);
      const partner = info?.ringing && channel && !channel.is_group ? channel.dm_target : null;
      dmGhost.hidden = !partner;
      if (partner) this._syncDmFace(dmGhost, partner, app._getNickname(partner.id, partner.username), null);
    };
    // On a desktop the call buttons live in the sidebar footer. A call also
    // wants them where the eyes are, so the stage carries stand-ins that
    // appear on pointer movement and keyboard focus. Each presses the real button and
    // copies its icon, name and state: nothing is moved, and there is still
    // one place that decides. A phone has the real row under the stage.
    const proxies = [];
    const controls = mode === 'desktop'
      ? this._make('div', { 'data-habitat-stage-controls': '', role: 'group' }, stage) : this._region('voice-controls');
    this._stageDock = mode === 'desktop' ? controls : null;
    if (mode === 'desktop') {
      for (const id of ['voice-cam-btn', 'screen-share-btn', 'voice-mute-btn', 'voice-deafen-btn', 'voice-bar-leave-btn']) {
        const proxy = this._make('button', { type: 'button', 'data-habitat-for': id }, controls);
        this._on(proxy, 'click', () => { if (!proxy.disabled && !proxy.hidden) document.getElementById(id)?.click(); });
        proxies.push(proxy);
      }
      proxies[4].appendChild(this._icon('M3.5 14.5c5-4.5 12-4.5 17 0l-1.8 2.6-3.7-1.4v-2.2c-2-.6-4-.6-6 0v2.2l-3.7 1.4z'));
    }
    const more = this._make('button', {
      type: 'button', class: 'voice-panel-btn', 'data-habitat-call-more': '', 'aria-haspopup': 'menu',
      'aria-label': this._text('callActions'), title: this._text('callActions')
    });
    more.appendChild(this._icon('M6 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM18 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z'));
    const showGrid = () => {
      focusKey = null;
      autoFocus = false;
      spread = false;
      arrange();
    };
    this._on(gridButton, 'click', () => {
      const tileButton = stage.querySelector('[data-habitat-focused] [data-habitat-enlarge]');
      showGrid();
      (tileButton || stage).focus({ preventScroll: true });
    });
    // A full-screen element covers dialogs and floating windows attached to the page.
    const onPage = async action => {
      if (fullElement() === stage) {
        if (!await leaveFullscreen() || stage.parentNode !== area) return;
        syncFullscreen();
      }
      action();
    };
    const menu = this._buildStageMenu(more, stage, spreadButton, showGrid, onPage);
    const fullscreenBar = mode === 'compact' && controls
      ? this._make('div', { 'data-habitat-fullscreen-bar': '' }, stage) : null;
    // The dock stays in place on the stage. Only the whole-stage fullscreen
    // lets it fade once the pointer rests, as a video player does.
    let idleTimer = null;
    let idleAt = 0;
    const restControls = () => {
      clearTimeout(idleTimer);
      idleTimer = null;
      stage.removeAttribute('data-habitat-controls-awake');
    };
    const checkIdle = () => {
      const remaining = idleAt - performance.now();
      if (remaining <= 0) { restControls(); return; }
      idleTimer = setTimeout(checkIdle, Math.ceil(remaining));
      idleTimer?.unref?.();
    };
    const wakeControls = hold => {
      if (!stage.hasAttribute('data-habitat-controls-awake')) stage.setAttribute('data-habitat-controls-awake', '');
      if (hold) {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = null;
      } else {
        idleAt = performance.now() + 2500;
        if (idleTimer === null) checkIdle();
      }
    };
    let rowNext = null;
    let toastHome = null;
    const restoreToasts = () => {
      if (!toastHome) return;
      const { container, parent, next } = toastHome;
      parent.insertBefore(container, next?.parentNode === parent ? next : null);
      toastHome = null;
    };
    const syncFullscreen = () => {
      const active = fullElement() === stage && stage.parentNode === area;
      const title = this._text(active ? 'exitStageFullscreen' : 'stageFullscreen');
      fullscreen.setAttribute('aria-label', title);
      fullscreen.setAttribute('title', title);
      fullscreenMark.setAttribute('data-habitat-mark', active ? 'compress' : 'expand');
      fullscreenMark.textContent = active ? '⤡' : '⛶';
      if (active && menu.parentNode !== stage) stage.appendChild(menu);
      else if (!active && menu.parentNode === stage) document.body.appendChild(menu);
      if (active && !toastHome) {
        const container = document.getElementById('toast-container');
        if (container && !stage.contains(container)) {
          toastHome = { container, parent: container.parentNode, next: container.nextSibling };
          stage.appendChild(container);
        }
      } else if (!active) restoreToasts();
      if (mode === 'desktop') {
        if (active) wakeControls(false);
        else restControls();
      }
      if (active && fullscreenBar && controls.parentNode === area) {
        rowNext = controls.nextSibling;
        fullscreenBar.appendChild(controls);
      } else if (!active && fullscreenBar && controls.parentNode === fullscreenBar) {
        area.insertBefore(controls, rowNext?.parentNode === area ? rowNext : null);
        rowNext = null;
      }
    };
    syncFullscreen();
    this._on(document, 'fullscreenchange', syncFullscreen);
    this._on(document, 'webkitfullscreenchange', syncFullscreen);
    // These Haven controls open a surface elsewhere on the page. Keep their
    // original click (PiP and capture can require the user's activation).
    this._on(stage, 'click', event => {
      if (fullElement() !== stage) return;
      // Haven's tile button exits any active fullscreen. From the full call
      // the requested destination is the tile, with Haven's own toolbar.
      const tile = event.target.closest?.('.stream-fullscreen-btn')?.closest('.screen-share-tile, .webcam-tile');
      if (tile) {
        event.stopPropagation();
        void enterFullscreen(tile);
        return;
      }
      if (event.target.closest?.('.voice-user-menu-btn, .user-item-name, .stream-popout-btn, #voice-soundboard-btn, #voice-listen-together-btn')) {
        void leaveFullscreen();
      }
    }, true);
    const tiles = '.screen-share-tile, .webcam-tile, .voice-user-item';
    const tileControls = 'button, input, a, label, .user-item-name, .voice-stream-badge, .stream-audio-controls, .fullscreen-call-toolbar';
    const isTileControl = target => {
      const control = target.closest(tileControls);
      return control && !control.hasAttribute('data-habitat-enlarge');
    };
    if (mode === 'desktop') {
      const stageFullscreen = () => fullElement() === stage;
      const wakeOnPointer = event => {
        if (event.pointerType === 'touch' || !stageFullscreen()) return;
        // A pointer resting on the dock can press a control without it fading.
        wakeControls(controls.contains(event.target));
      };
      this._on(stage, 'pointermove', wakeOnPointer);
      this._on(stage, 'pointerdown', wakeOnPointer, true);
      this._on(stage, 'pointerleave', event => { if (event.pointerType !== 'touch' && stageFullscreen()) restControls(); });
      this._on(stage, 'pointerup', event => {
        if (event.pointerType !== 'touch' || !stageFullscreen()) return;
        if (event.target.closest(tiles) && isTileControl(event.target)) return;
        wakeControls(false);
      });
    }
    let mirrorFrame = null;
    const mirror = () => {
      mirrorFrame = null;
      const sources = proxies.map(proxy => document.getElementById(proxy.getAttribute('data-habitat-for')));
      const hidden = sources.map(real => !real || real.hidden || real.getAttribute('aria-hidden') === 'true'
        || !real.getClientRects().length || getComputedStyle(real).visibility === 'hidden');
      for (const [index, proxy] of proxies.entries()) {
        const real = sources[index];
        proxy.hidden = hidden[index];
        if (!real) continue;
        const ariaDisabled = real.getAttribute('aria-disabled');
        proxy.disabled = real.disabled || ariaDisabled === 'true';
        if (ariaDisabled === null) proxy.removeAttribute('aria-disabled');
        else proxy.setAttribute('aria-disabled', ariaDisabled);
        const name = real.getAttribute('title') || real.getAttribute('aria-label') || real.textContent.trim();
        if (proxy.getAttribute('aria-label') !== name) {
          proxy.setAttribute('aria-label', name);
          proxy.setAttribute('title', name);
        }
        const on = String(/(^|\s)(muted|deafened|sharing|active)(\s|$)/.test(real.getAttribute('class') || ''));
        if (proxy !== proxies[4] && proxy.getAttribute('aria-pressed') !== on) proxy.setAttribute('aria-pressed', on);
        const glyph = proxy === proxies[4] ? null : real.querySelector('.haven-glyph, svg');
        const drawn = glyph ? glyph.getAttribute('class') || 'svg' : '';
        if (glyph && proxy.getAttribute('data-habitat-drawn') !== drawn && typeof proxy.replaceChildren === 'function') {
          proxy.setAttribute('data-habitat-drawn', drawn);
          proxy.replaceChildren(glyph.cloneNode(true));
        }
      }
    };

    const drawAvatars = () => {
      if (!users) return;
      const members = new Map();
      for (const member of document.querySelectorAll('#online-users .user-item[data-user-id]')) {
        members.set(member.dataset.userId, member);
      }
      for (const row of users.querySelectorAll('.voice-user-item')) {
        const id = row.dataset.userId;
        const member = members.get(id);
        const photo = member?.querySelector('img.user-item-avatar');
        // The roster may be showing a frozen frame of this person's animated picture.
        const photoUrl = photo?.dataset.animatedSrc || photo?.src;
        const frame = member?.querySelector('.pfp-border');
        const presence = window.app._channelPresence(id, window.app._lastVoiceUsersChannel ?? HavenApi.currentChannel);
        // The member list can arrive after the call does: a face drawn without
        // the picture or frame it now has is drawn again.
        const initial = photo ? '' : Array.from(row.querySelector('.user-item-name')?.textContent || '?')[0];
        const drawn = JSON.stringify([initial, photoUrl, frame?.dataset.border, frame?.dataset.bt, frame?.dataset.animate, photo?.dataset.animate]);
        const old = row.querySelector('[data-habitat-call-avatar]') || cast?.get('person-' + id)?.row?.querySelector('[data-habitat-call-avatar]');
        if (old?.getAttribute('data-habitat-call-avatar') === drawn) {
          // Haven can replace the row while the same participant and picture are still here.
          if (old.parentNode !== row) row.insertBefore(old, row.firstChild);
          this._paintPresence(old, presence);
          continue;
        }
        old?.remove();
        const face = this._make('span', { 'data-habitat-call-avatar': drawn, 'data-habitat-portrait': '' }, row);
        const art = this._avatarArt(face, id);
        if (photo) this._make('img', { src: photoUrl, alt: '', 'data-habitat-call-photo': '', 'data-animate': photo.dataset.animate || 'trigger' }, art);
        else art.textContent = initial;
        // The member's own picture frame comes along, as drawn in the member list.
        if (frame) {
          const marker = frame.cloneNode(false);
          delete marker.dataset.pfpDone;
          face.appendChild(marker);
        }
        this._paintPresence(face, presence).setAttribute('id', 'habitat-call-presence-' + id);
        row.insertBefore(face, row.firstChild);
      }
    };
    const refreshStagePresence = event => {
      const code = window.app._lastVoiceUsersChannel ?? HavenApi.currentChannel;
      if (!stage.parentNode || (event.detail?.channelCode && event.detail.channelCode !== code)) return;
      for (const row of users?.querySelectorAll('.voice-user-item') || []) {
        const face = row.querySelector('[data-habitat-call-avatar]');
        if (face) this._paintPresence(face, window.app._channelPresence(row.dataset.userId, code));
      }
    };
    this._on(document, 'haven:presence-change', refreshStagePresence);
    this._on(document, 'haven:localechange', refreshStagePresence);
    const flag = (part, name, on) => {
      if (on) part.setAttribute(name, ''); else part.removeAttribute(name);
    };
    // The camera and its owner's menu belong to different panels in the same grid cell.
    const activeCamera = { pointer: null, focus: null };
    const cameraActive = id => activeCamera.pointer === id || activeCamera.focus === id;
    for (const [enter, leave, input] of [['pointerover', 'pointerout', 'pointer'], ['focusin', 'focusout', 'focus']]) {
      const followCamera = event => {
        const target = event.type === enter ? event.target : event.relatedTarget;
        const next = target?.closest?.('.webcam-tile[data-habitat-paired]')?.id.slice('webcam-tile-'.length) || null;
        const old = activeCamera[input];
        if (old === next) return;
        activeCamera[input] = next;
        for (const id of [old, next]) {
          const row = id && users?.querySelector(`.voice-user-item[data-user-id="${id}"]`);
          if (row) flag(row, 'data-habitat-camera-active', cameraActive(id));
        }
      };
      this._on(stage, enter, followCamera);
      this._on(stage, leave, followCamera);
    }
    const tileStyles = new WeakMap();
    const tileAttrs = new WeakMap();
    const rowTitles = new WeakMap();
    const liveLabel = this._text('liveStream');
    const watchLabel = this._text('watchStream');
    const labelAttrs = new Map();
    const restoreLabels = keep => {
      for (const [el, original] of labelAttrs) {
        if (keep?.has(el)) continue;
        for (const [name, value] of original) {
          if (value === null) el.removeAttribute(name); else el.setAttribute(name, value);
        }
        labelAttrs.delete(el);
      }
    };
    const restoreTile = part => {
      part.querySelector('[data-habitat-enlarge]')?.remove();
      for (const [name, value] of tileAttrs.get(part) || []) {
        if (value === null) part.removeAttribute(name); else part.setAttribute(name, value);
      }
      tileAttrs.delete(part);
    };
    const unmark = (part) => {
      for (const [name, value, priority] of tileStyles.get(part) || []) {
        if (value) part.style.setProperty(name, value, priority); else part.style.removeProperty(name);
      }
      tileStyles.delete(part);
      for (const name of marks) part.removeAttribute(name);
      part.removeAttribute('data-habitat-enter');
      glides.get(part)?.cancel();
      restoreTile(part);
      if (rowTitles.has(part)) {
        const title = rowTitles.get(part);
        if (title === null) part.removeAttribute('title'); else part.setAttribute('title', title);
        rowTitles.delete(part);
      }
      if (part.getAttribute('style') === '') part.removeAttribute('style');
    };
    // Shares first, then each person with their camera, then a camera whose
    // owner the roster has not listed yet.
    const slots = () => {
      const list = [];
      // A picture popped out into its own window leaves a short placeholder
      // behind: it keeps a place in the row, never the large spot.
      const away = tile => tile.matches('.stream-popped-out, .webcam-popped-out');
      for (const tile of stage.querySelectorAll('.screen-share-tile')) {
        if (tile.getAttribute('data-hidden') !== 'true') list.push({ key: tile.id, share: true, away: away(tile), parts: [tile] });
      }
      const paired = new Set();
      for (const row of users ? users.querySelectorAll('.voice-user-item') : []) {
        const id = row.getAttribute('data-user-id');
        const camera = [...stage.querySelectorAll('.webcam-tile')].find(tile => tile.id === `webcam-tile-${id}` && !away(tile));
        if (camera) paired.add(camera);
        list.push({ key: `person-${id}`, row, camera, parts: camera ? [camera, row] : [row] });
      }
      for (const tile of stage.querySelectorAll('.webcam-tile')) {
        if (!paired.has(tile)) list.push({ key: tile.id, away: away(tile), parts: [tile] });
      }
      return list;
    };
    const arrange = () => {
      if (stage.parentNode !== area) return;
      drawAvatars();
      const all = slots();
      // A DM call without pictures is faces in a row, never the room's tile grid.
      const dmShape = HabitatLayout.dmCallShape(stage.hasAttribute('data-habitat-dm-call'), all);
      const dmFlat = dmShape === 'faces';
      flag(stage, 'data-habitat-dm-media', dmShape === 'media');
      dmResize.hidden = dmShape !== 'media';
      if (dmShape && dmHeight) stage.style.setProperty('--hb-dm-call-h', dmHeight + 'rem');
      const shares = all.filter(slot => slot.share);
      if (shares.length > shareCount) autoFocus = true;
      shareCount = shares.length;
      // One screen is large by default. A second one waits in the row with
      // the people until the member picks it, or asks for both side by side.
      const screens = shares.filter(slot => !slot.away);
      if (screens.length < 2) spread = false;
      spreadButton.hidden = screens.length < 2;
      spreadButton.setAttribute('aria-pressed', String(spread));
      let focus = all.find(slot => slot.key === focusKey && !slot.away) || null;
      if (!focus) focusKey = null;
      if (!focus && autoFocus) focus = screens[0] || null;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // A lone member's own camera fills the stage, and the notice would lie
      // across the picture.
      // On a short stage (a player open underneath) it would sit on the name.
      alone.hidden = all.length !== 1 || !all[0].row || !!all[0].camera
        || !stage.hasAttribute('data-habitat-voice-room')
        || stage.clientHeight < 30 * rem;
      invite.hidden = document.getElementById('sidebar-invite-panel')?.style.display === 'none'
        || !document.getElementById('right-btn-invite-popout');
      headerInvite.hidden = invite.hidden || !alone.hidden || !stage.hasAttribute('data-habitat-voice-room');
      // Translated copy and the permitted Invite action determine the notice height.
      if (!alone.hidden) stage.style.setProperty('--hb-alone-height', alone.getBoundingClientRect().height / rem + 'rem');
      let large = spread ? screens : focus ? [focus] : [];
      // Alone, there is nothing to enlarge, and a click made then must not
      // send that tile to the large spot when the next person arrives.
      if (all.length < 2 || dmFlat) { large = []; focusKey = null; }
      const rest = all.filter(slot => !large.includes(slot));
      stripButton.hidden = !large.length || !rest.length;
      if (stripButton.hidden) stripCollapsed = false;
      stripButton.setAttribute('aria-pressed', String(!stripCollapsed));
      flag(stage, 'data-habitat-strip-collapsed', stripCollapsed);
      const look = getComputedStyle(stage);
      const gap = parseFloat(look.columnGap) || 0;
      const width = stage.clientWidth - (parseFloat(look.paddingLeft) || 0) - (parseFloat(look.paddingRight) || 0);
      const narrow = width < 30 * rem;
      flag(stripButton, 'data-habitat-strip-in-header', mode === 'desktop' && narrow);
      const height = stage.clientHeight - (parseFloat(look.paddingTop) || 0) - (parseFloat(look.paddingBottom) || 0);
      const strip = Math.max(4.5 * rem, Math.min(8.5 * rem, height * 0.2));
      const grid = large.length
        ? HabitatLayout.stageGrid(rest.length, width, strip, gap, 1)
        : HabitatLayout.stageGrid(rest.length, width, height, gap, 0, narrow ? 4 / 3 : 16 / 9);
      stage.style.setProperty('--hb-stage-cols', String(grid.cols * 2));
      stage.style.setProperty('--hb-tile-w', `${(grid.width / rem).toFixed(3)}rem`);
      stage.style.setProperty('--hb-tile-h', `${stripCollapsed ? 0 : (grid.height / rem).toFixed(3)}rem`);
      flag(stage, 'data-habitat-focus', large.length > 0);
      gridButton.hidden = !large.length;
      // Too small for a name under the face: the face alone, the name on hover.
      const dense = grid.height < 5 * rem;
      flag(stage, 'data-habitat-dense', dense && !dmFlat);
      // The second row of camera controls needs clearance above the name plate.
      flag(stage, 'data-habitat-short-camera', grid.height < 7.5 * rem);
      const now = new Set();
      const visibleShares = new Set(shares.map(slot => slot.key));
      const selfId = String(window.app?.user?.id);
      const labels = new Set();
      const decorate = (el, attrs) => {
        labels.add(el);
        if (!labelAttrs.has(el)) {
          labelAttrs.set(el, Object.keys(attrs).map(name => [name, el.getAttribute(name)]));
          for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
        }
      };
      const put = (slot, cell, box = {}) => {
        if (slot.share) {
          const label = slot.parts[0].querySelector('.screen-share-tile-label');
          if (label) decorate(label, { 'data-habitat-live': liveLabel });
        }
        if (slot.row) {
          flag(slot.row, 'data-habitat-camera-active', slot.camera && cameraActive(slot.row.dataset.userId));
          const badge = slot.row.querySelector('.voice-stream-badge.live');
          const dot = badge?.querySelector('.voice-live-dot');
          if (dot) decorate(dot, { role: 'img', 'aria-hidden': 'false', 'aria-label': liveLabel, 'data-habitat-live': liveLabel,
            'data-habitat-no-viewers': String(!dot.nextSibling?.textContent.trim()) });
          const id = slot.row.dataset.userId;
          const offered = !!badge && id !== selfId && !visibleShares.has('screen-tile-' + id);
          flag(slot.row, 'data-habitat-offer', offered);
          if (offered) {
            decorate(badge, { role: 'button', tabindex: '0', 'aria-label': watchLabel, 'data-habitat-watch-label': watchLabel });
          }
        }
        for (const part of slot.parts) {
          now.add(part);
          if (!tileStyles.has(part)) tileStyles.set(part, ['grid-area', 'left', 'top', 'width', 'height']
            .map(name => [name, part.style.getPropertyValue(name), part.style.getPropertyPriority(name)]));
          // Both panels keep their native controls. A paired camera owns their one enlarge button.
          if (!tileAttrs.has(part)) tileAttrs.set(part, ['tabindex', 'role', 'aria-label', 'aria-pressed']
            .map(name => [name, part.getAttribute(name)]));
          const name = slot.row?.querySelector('.user-item-name')?.textContent
            || part.querySelector('.webcam-tile-label, .screen-share-tile-label')?.textContent || this._text('participant');
          part.setAttribute('role', 'group');
          part.setAttribute('aria-label', name);
          part.removeAttribute('aria-pressed');
          let enlarge = part.querySelector('[data-habitat-enlarge]');
          if (part === slot.parts[0] && !slot.away && all.length > 1 && !dmFlat) {
            if (!enlarge) {
              enlarge = this._make('button', { type: 'button', 'data-habitat-enlarge': '' }, part);
              part.insertBefore(enlarge, part.firstElementChild);
            }
            const key = slot.share ? 'enlargeScreen' : part === slot.row ? 'enlargePerson' : 'enlargeCamera';
            enlarge.setAttribute('aria-label', this._text(key, { name }));
            enlarge.setAttribute('aria-pressed', String(!cell));
            if (slot.row) enlarge.setAttribute('aria-describedby', 'habitat-call-presence-' + slot.row.dataset.userId);
            else enlarge.removeAttribute('aria-describedby');
          } else enlarge?.remove();
          if (part === slot.parts[0]) part.setAttribute('tabindex', '-1'); else part.removeAttribute('tabindex');
          if (cell) part.style.setProperty('grid-area', cell); else part.style.removeProperty('grid-area');
          for (const side of ['left', 'top', 'width', 'height']) {
            if (side in box) part.style.setProperty(side, `${(box[side] / rem).toFixed(3)}rem`);
            else part.style.removeProperty(side);
          }
          flag(part, 'data-habitat-focused', !cell);
          flag(part, 'data-habitat-on-camera', part === slot.row && !!slot.camera);
          flag(part, 'data-habitat-paired', part === slot.camera);
          flag(part, 'data-habitat-strip-hidden', stripCollapsed && cell);
        }
        if (!slot.row) return;
        if (!rowTitles.has(slot.row)) rowTitles.set(slot.row, slot.row.getAttribute('title'));
        const name = dense && cell ? slot.row.querySelector('.user-item-name')?.textContent.trim() : '';
        if (name) slot.row.setAttribute('title', name); else slot.row.removeAttribute('title');
      };
      rest.forEach((slot, index) => {
        const line = Math.floor(index / grid.cols);
        const inLine = Math.min(grid.cols, rest.length - line * grid.cols);
        // A short last row is centred: every tile spans two half-width columns.
        const start = (index % grid.cols) * 2 + 1 + (grid.cols - inLine);
        put(slot, `${line + 1} / ${start} / span 1 / span 2`);
      });
      // The large spot is everything above the row, shared out between the
      // tiles in it. A screen is shown whole inside its share, never cropped.
      const room = height - (rest.length && !stripCollapsed ? grid.height + gap : 0);
      if (large.length) {
        const fit = HabitatLayout.stageGrid(large.length, width, room, gap, spread && width > room ? 1 : 0);
        const cellWidth = (width - gap * (fit.cols - 1)) / fit.cols;
        const cellHeight = (room - gap * (fit.rows - 1)) / fit.rows;
        stage.style.setProperty('--hb-focused-h', `${(cellHeight / rem).toFixed(3)}rem`);
        large.forEach((slot, index) => put(slot, null, {
          left: (parseFloat(look.paddingLeft) || 0) + (index % fit.cols) * (cellWidth + gap),
          top: (parseFloat(look.paddingTop) || 0) + Math.floor(index / fit.cols) * (cellHeight + gap),
          width: cellWidth, height: cellHeight
        }));
      } else stage.style.removeProperty('--hb-focused-h');
      for (const part of placed) if (!now.has(part)) unmark(part);
      restoreLabels(labels);
      placed = now;
      // A redraw may replace the focused badge. Accepting it may also turn
      // that same span back into a label while its screen takes the large spot.
      if (keyboardAction && (!stage.contains(keyboardAction.target) || (keyboardAction.offer && !labels.has(keyboardAction.target)))
          && (document.activeElement === document.body || document.activeElement === keyboardAction.target)) {
        const { id, offer } = keyboardAction;
        const person = all.find(slot => slot.row?.dataset.userId === id);
        const replacement = (offer && (person?.row.querySelector('.voice-stream-badge[data-habitat-watch-label]')
          || shares.find(slot => slot.key === 'screen-tile-' + id)?.parts[0])) || person?.parts[0];
        keyboardAction = null;
        (replacement?.querySelector('[data-habitat-enlarge]') || replacement)?.focus({ preventScroll: true });
      }
      // A newcomer's tile settles in, and the tile of someone who left stays
      // where it was for the length of a fade. Haven redraws every row when
      // anyone's state changes, so only a person new to the call, or gone
      // from it, counts; the row it threw away is the one that fades.
      const present = new Map();
      // Where each tile sits is read from the layout itself (offset*), which
      // a running animation does not disturb, so a second arrangement in the
      // same breath leaves a glide alone.
      const size = `${width}x${height}`;
      const settled = size === lastSize && !document.documentElement.classList?.contains('reduce-motion');
      lastSize = size;
      for (const slot of all) {
        const lead = slot.parts[0];
        if (slot.row && cast && !cast.has(slot.key)) for (const part of slot.parts) part.setAttribute('data-habitat-enter', '');
        const box = typeof lead.offsetWidth === 'number' && lead.offsetWidth > 0
          ? { left: lead.offsetLeft, top: lead.offsetTop, width: lead.offsetWidth, height: lead.offsetHeight } : null;
        const was = cast?.get(slot.key)?.box;
        // When the grid changes because someone came, left or took the large
        // spot, the others glide to their new place instead of jumping. A
        // window being resized is not that: it would glide on every pixel.
        if (settled && box && was) {
          const dx = was.left + was.width / 2 - box.left - box.width / 2;
          const dy = was.top + was.height / 2 - box.top - box.height / 2;
          // A tile whose shape changes a lot would squash the face in it on
          // the way; it grows evenly instead and lets the edges catch up.
          let sx = was.width / box.width;
          let sy = was.height / box.height;
          if (Math.abs(sx - sy) > .1) sx = sy = (sx + sy) / 2;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || Math.abs(sx - 1) > .02 || Math.abs(sy - 1) > .02) {
            for (const part of slot.parts) {
              if (typeof part.animate !== 'function') continue;
              glides.get(part)?.cancel();
              glides.set(part, part.animate(
                [{ translate: `${dx}px ${dy}px`, scale: `${sx} ${sy}` }, { translate: '0 0', scale: '1 1' }],
                { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' }
              ));
            }
          }
        }
        present.set(slot.key, { row: slot.row, plain: !!slot.row && !slot.camera, box });
      }
      for (const [key, was] of cast || []) {
        if (present.has(key) || !was.box || !was.plain || was.row.isConnected) continue;
        const ghost = was.row;
        for (const name of [...marks, 'data-habitat-enter', 'title']) ghost.removeAttribute(name);
        ghost.setAttribute('data-habitat-leave', '');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.style.removeProperty('grid-area');
        for (const side of ['left', 'top', 'width', 'height']) ghost.style.setProperty(side, `${(was.box[side] / rem).toFixed(3)}rem`);
        stage.appendChild(ghost);
        const gone = () => ghost.remove();
        ghost.addEventListener('animationend', gone, { once: true });
        setTimeout(gone, 400)?.unref?.();
      }
      cast = present;
      // The dock rides on the participant strip, which a resize does not report.
      this._syncToastClearance?.();
      this._stageObserver?.takeRecords?.();
    };
    // Moving a playing video the plain way pauses it in some browsers.
    const carry = (node, parent, before) => {
      if (typeof parent.moveBefore === 'function' && node.isConnected && parent.isConnected) {
        try { parent.moveBefore(node, before); return; } catch { /* not movable in place: the plain move below works everywhere */ }
      }
      parent.insertBefore(node, before);
    };
    const resume = () => {
      for (const box of media) {
        for (const video of box.querySelectorAll('video')) {
          if (video.srcObject && video.paused) video.play?.().catch(() => { /* the next click starts it, as in Haven */ });
        }
      }
    };
    // On a phone or tablet Haven keeps the camera, share and leave buttons in
    // the members drawer. While the stage is open they sit under it instead,
    // with their settings panel, so none of them is a drawer away.
    const barStyle = {
      position: 'static', top: 'auto', right: 'auto', bottom: 'auto', left: 'auto',
      width: 'auto', 'max-width': 'none', transform: 'none', 'z-index': 'auto', resize: 'none'
    };
    const settingsHeader = this._make('header', { 'data-habitat-call-settings-heading': '' });
    this._make('h3', {}, settingsHeader).textContent = this._text('voiceSettings');
    const closeSettings = this._make('button', { type: 'button', class: 'icon-btn', 'data-habitat-close-settings': '', 'aria-label': this._text('close') }, settingsHeader);
    closeSettings.textContent = '×';
    this._on(closeSettings, 'click', () => {
      document.getElementById('voice-settings-toggle')?.click();
      more.focus();
    });
    let docked = [];
    const audioHomes = [];
    const placeAudio = () => {
      this._restoreMoves(audioHomes);
      if (mode !== 'compact' || !controls?.hasAttribute('data-habitat-call-bar')) return;
      for (const id of ['voice-mute-btn-header', 'voice-deafen-btn-header']) {
        const audio = document.getElementById(id);
        if (audio && roster.contains(audio)) this._move(audio, controls, more, audioHomes);
      }
    };
    let settingsWereHidden = false;
    const dockBar = (on) => {
      if (on) {
        const leave = mode === 'desktop' ? proxies[4] : controls?.querySelector('#voice-leave-sidebar-btn');
        controls?.insertBefore(more, leave || null);
        const settings = this._region('voice-settings');
        settings?.insertBefore(settingsHeader, settings.firstChild);
        settingsWereHidden = settings?.style.display === 'none';
        const row = mode === 'compact' ? controls : null;
        const inline = row ? Object.keys(barStyle).map(name =>
          [name, row.style.getPropertyValue(name), row.style.getPropertyPriority(name)]) : [];
        for (const piece of [row, settings]) {
          if (!piece) continue;
          docked.push([piece, piece.parentNode, piece.nextSibling, piece === row ? inline : []]);
          area.insertBefore(piece, stage.nextSibling);
        }
        if (row) {
          for (const [name, value] of Object.entries(barStyle)) row.style.setProperty(name, value, 'important');
          row.setAttribute('data-habitat-call-bar', '');
          placeAudio();
        }
      } else {
        menu.hidden = true;
        more.setAttribute('aria-expanded', 'false');
        this._closeCallConnection?.();
        this._restoreMoves(audioHomes);
        more.remove();
        settingsHeader.remove();
        const settings = this._region('voice-settings');
        if (settingsWereHidden && settings && settings.style.display !== 'none') document.getElementById('voice-settings-toggle')?.click();
        for (const [piece, parent, next, inline] of docked.reverse()) {
          for (const [name, value, priority] of inline) {
            if (value) piece.style.setProperty(name, value, priority); else piece.style.removeProperty(name);
          }
          piece.removeAttribute('data-habitat-call-bar');
          parent.insertBefore(piece, next?.parentNode === parent ? next : null);
        }
        docked = [];
      }
      this._syncToastClearance?.();
    };
    const closeStageDrawer = () => {
      if (document.getElementById('search-panel')?.style.display === 'flex') return;
      if (mode === 'compact' && document.getElementById('app-body')?.classList.contains('mobile-right-open')) {
        window.app?._closeMobilePanels?.();
        // The drawer observer releases the header's inert state after this close.
        queueMicrotask(() => {
          if (!button.hidden && !button.closest('[inert]')) button.focus({ preventScroll: true });
        });
      }
    };
    const setOpen = (open) => {
      if (open === roster.hasAttribute('data-habitat-stage')) return;
      if (open) {
        area.insertBefore(stage, area.firstChild);
        header.insertBefore(stageBar, header.firstChild);
        carry(roster, stage, null);
        roster.setAttribute('data-habitat-stage', '');
        // Haven's own enlarge and minimise states belong to its panels; left on,
        // they hide every tile but one inside the stage.
        window.app?._exitStreamFocus?.();
        for (const box of media) {
          for (const tile of box.querySelectorAll('.webcam-focused')) window.app?._toggleWebcamFocus?.(tile);
          for (const tile of box.querySelectorAll('.webcam-minimized')) tile.querySelector('.stream-minimize-btn')?.click();
          homes.set(box, box.nextSibling);
          carry(box, stage, null);
        }
        // Tiles coming and going, and a picture Haven hides or pops out into
        // its own window (a class on the tile), change who gets which cell.
        // The roster's own class changes, one per spoken word, do not.
        const members = document.getElementById('online-users');
        const settings = this._region('voice-settings');
        const tiles = '.webcam-tile, .screen-share-tile';
        const invitePanel = document.getElementById('sidebar-invite-panel');
        this._stageObserver = new MutationObserver(records => {
          if (settings && records.some(record => record.target === settings)) {
            flag(stage, 'data-habitat-settings-open', settings.style.display !== 'none');
          }
          const changed = records.some(({ type, target, addedNodes, removedNodes }) => {
            if (type === 'attributes') return target === invitePanel || target.matches(tiles);
            if (target === members) return false;
            if (target === users || target.closest?.('.user-item-name, .webcam-tile-label, .screen-share-tile-label')) return true;
            return [...addedNodes, ...removedNodes].some(node => node.matches?.(tiles) || node.querySelector?.(tiles));
          });
          if (!records.length || changed) arrange();
          else if (records.some(record => record.target === members)) drawAvatars();
        });
        this._stageObserver.observe(stage, {
          childList: true, subtree: true, attributes: true, attributeFilter: ['data-hidden', 'class']
        });
        if (invitePanel) this._stageObserver.observe(invitePanel, { attributes: true, attributeFilter: ['style'] });
        if (members) this._stageObserver.observe(members, { childList: true });
        if (settings && mode === 'desktop') {
          flag(stage, 'data-habitat-settings-open', settings.style.display !== 'none');
          this._stageObserver.observe(settings, { attributes: true, attributeFilter: ['style'] });
        }
        if (typeof ResizeObserver === 'function') {
          this._stageSize = new ResizeObserver(arrange);
          this._stageSize.observe(stage);
          this._stageSize.observe(alone);
        }
        focusKey = null; autoFocus = true; shareCount = 0; spread = false; cast = null; lastSize = '';
        if (proxies.length) {
          this._controlsObserver = new MutationObserver(() => {
            if (mirrorFrame === null) mirrorFrame = requestAnimationFrame(mirror);
          });
          this._controlsObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-habitat-layout', 'data-habitat-in-voice'] });
          for (const home of [document.querySelector('[data-habitat-tools]'), this._region('voice-controls'), document.getElementById('voice-bar')]) {
            if (home) this._controlsObserver.observe(home, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'title', 'aria-label', 'disabled', 'aria-disabled', 'hidden', 'aria-hidden'] });
          }
          mirror();
        }
        dockBar(true);
        if (stage.hasAttribute('data-habitat-voice-room')) closeStageDrawer();
        arrange();
      } else {
        keyboardAction = null;
        restControls();
        stage.removeAttribute('data-habitat-settings-open');
        if (fullElement() === stage) void leaveFullscreen();
        // The browser can deliver fullscreenchange after this stage is removed.
        restoreToasts();
        if (menu.parentNode === stage) document.body.appendChild(menu);
        rowNext = null;
        this._stageObserver?.disconnect();
        this._stageSize?.disconnect();
        this._controlsObserver?.disconnect();
        if (mirrorFrame !== null) cancelAnimationFrame(mirrorFrame);
        mirrorFrame = null;
        dockBar(false);
        for (const ghost of stage.querySelectorAll('[data-habitat-leave]')) ghost.remove();
        cast = null;
        for (const part of placed) unmark(part);
        restoreLabels();
        stripCollapsed = false;
        activeCamera.pointer = activeCamera.focus = null;
        placed = new Set();
        for (const face of roster.querySelectorAll('[data-habitat-call-avatar]')) face.remove();
        for (const box of [...media].reverse()) {
          const next = homes.get(box);
          carry(box, area, next?.parentNode === area ? next : null);
        }
        homes.clear();
        carry(roster, anchor.parentNode, anchor.nextSibling);
        stageBar.remove();
        roster.removeAttribute('data-habitat-stage');
        stage.remove();
        stage.removeAttribute('data-habitat-focus');
        stage.removeAttribute('data-habitat-dense');
        stage.removeAttribute('data-habitat-short-camera');
        stage.removeAttribute('data-habitat-strip-collapsed');
        stage.removeAttribute('style');
      }
      resume();
      button.setAttribute('aria-pressed', String(open));
      syncPill?.();
    };
    // A click on a tile enlarges it; a click on the large tile puts it back.
    // Controls inside a tile, and a tile shown fullscreen, keep their own clicks.
    const toggleTile = tile => {
      const slot = slots().find(item => item.parts.includes(tile));
      if (!slot || slot.away) return;
      const focused = tile.hasAttribute('data-habitat-focused');
      // From side by side, a click keeps the one that was clicked.
      focusKey = focused && !spread ? null : slot.key;
      if (focused && !spread) autoFocus = false;
      spread = false;
      arrange();
    };
    this._on(stage, 'click', event => {
      const tile = event.target.closest?.(tiles);
      if (!tile || tileFullscreen() || isTileControl(event.target)) return;
      toggleTile(tile);
    });
    // A pointer may leave focus on the body. Window capture runs before
    // Haven's document shortcut can close the thread or jump in chat.
    this._on(window, 'keydown', event => {
      if (!plainEscape(event) || event.defaultPrevented || tileFullscreen() || !stage.hasAttribute('data-habitat-focus')) return;
      const target = event.target;
      const inCall = stage.contains(target) || controls?.contains(target) || target === closeSettings;
      if (!inCall && target !== document && target !== document.body) return;
      const front = this._frontSurface(stage);
      if (front === stage) {
        showGrid();
        if (document.activeElement === stripButton) stage.querySelector('[data-habitat-enlarge]')?.focus();
      } else if (front?.id === 'voice-settings-panel') closeSettings.click();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    this._on(stage, 'keydown', event => {
      if (tileFullscreen() || event.defaultPrevented) return;
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.voice-stream-badge.live') && labelAttrs.has(event.target)) {
        if (!event.repeat) event.target.click();
      } else if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-habitat-enlarge]')) {
        if (!event.repeat) toggleTile(event.target.parentNode);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    this._on(spreadButton, 'click', () => {
      spread = !spread;
      if (spread) focusKey = null;
      arrange();
    });
    this._on(stripButton, 'click', () => {
      stripCollapsed = !stripCollapsed;
      arrange();
    });
    // Haven's double-click enlarges a tile inside its own panel, which the
    // stage has dissolved; the single click above does that job here.
    this._on(stage, 'dblclick', (event) => {
      if (event.target.closest?.('.screen-share-tile, .webcam-tile') && !tileFullscreen()) event.stopPropagation();
    }, true);
    // A camera or a shared screen opens the stage by itself, so Haven's two
    // stacked panels are never the first thing a call shows. Closing the stage
    // by hand is respected until the call ends.
    let closedByHand = false;
    const followMedia = () => {
      if (button.hidden || closedByHand || roster.hasAttribute('data-habitat-stage')) return;
      if (media.some(box => box.querySelector('.webcam-tile, .screen-share-tile'))) setOpen(true);
    };
    if (media.length) {
      this._mediaObserver = new MutationObserver(followMedia);
      for (const box of media) this._mediaObserver.observe(box, { childList: true, subtree: true });
    }
    let stageRoom = null;
    let stageDm = null;
    const reply = document.getElementById('reply-bar');
    let syncPill = null;
    if (reply?.parentNode === area) {
      const pill = this._make('div', { 'data-habitat-phone-call': '', hidden: '' });
      this._phoneCall = pill;
      const room = this._make('button', { type: 'button' }, pill);
      this._make('span', { 'data-habitat-mark': 'call', 'aria-hidden': 'true' }, room).textContent = '☎';
      const roomName = this._make('span', {}, room);
      const mic = this._make('button', { type: 'button' }, pill);
      const mark = this._make('span', { 'aria-hidden': 'true' }, mic);
      mark.textContent = '🎙';
      this._on(mic, 'click', () => document.getElementById('voice-mute-btn')?.click());
      this._on(room, 'click', async () => {
        const code = window.app?.voice?.currentChannel;
        if (!code) return;
        await this._returnToVoiceChannel();
        if (!pill.isConnected || !window.app.voice?.inVoice ||
            window.app.currentChannel !== code || window.app.voice.currentChannel !== code) return;
        closedByHand = false;
        sync();
        setOpen(true);
        button.focus();
      });
      const listen = this._make('button', { type: 'button', 'data-habitat-listen': '' }, pill);
      this._make('span', { 'data-habitat-mark': 'music', 'aria-hidden': 'true' }, listen).textContent = '♪';
      this._on(listen, 'click', () => document.getElementById('voice-listen-together-btn')?.click());
      syncPill = () => {
        const app = window.app;
        if (!pill.parentNode) area.insertBefore(pill, reply);
        pill.hidden = !app?.voice?.inVoice || roster.hasAttribute('data-habitat-stage');
        if (pill.hidden) return;
        const name = (app._getVoiceChannelLabel?.() || app.voice.currentChannel || '').replace(/^(?:[#@]|👥) /u, '');
        const source = document.getElementById('voice-listen-together-btn');
        listen.hidden = !source;
        listen.disabled = !!source?.disabled;
        listen.setAttribute('aria-label', this._text('listenTogether'));
        if (roomName.textContent !== name) roomName.textContent = name;
        room.setAttribute('aria-label', this._text('returnToCall', { name }));
        const muted = !!app.voice.isMuted;
        // Your own microphone has its own label: "mute" is muting someone else for you.
        mic.setAttribute('aria-label', this._text(muted ? 'unmuteMic' : 'muteMic'));
        mic.setAttribute('aria-pressed', String(muted));
        mark.setAttribute('data-habitat-mark', muted ? 'mic-off' : 'mic');
      };
      this._on(document, 'haven:localechange', syncPill);
    }
    const sync = () => {
      const app = window.app;
      const voice = app?.voice;
      button.hidden = voice ? !(voice.inVoice && voice.currentChannel === app.currentChannel) : indicator.style.display === 'none';
      if (!button.hidden) {
        // Haven updates the open room's heading before the renamed channel reaches the cached list.
        const name = (title?.dataset.originalText || title?.textContent || app?._getVoiceChannelLabel?.() || voice?.currentChannel || label)
          .replace(/^(?:[#@]|👥) /u, '').trim();
        if (stageName.textContent !== name) stageName.textContent = name;
      }
      if (button.hidden) closedByHand = false;
      const room = !button.hidden && app?._isVoiceOnlyChannel?.(app.currentChannel) ? app.currentChannel : null;
      const dm = !button.hidden && !room && app?.channels?.some(ch => ch.code === app.currentChannel && ch.is_dm) ? app.currentChannel : null;
      flag(stage, 'data-habitat-voice-room', !!room);
      flag(stage, 'data-habitat-dm-call', !!dm);
      if (room && room !== stageRoom) {
        if (roster.hasAttribute('data-habitat-stage')) closeStageDrawer();
        else setOpen(true);
      } else if (dm && dm !== stageDm && !closedByHand) setOpen(true);
      else if (button.hidden || (!room && stageRoom)) setOpen(false);
      if (room !== stageRoom || dm !== stageDm) arrange();
      stageRoom = room;
      stageDm = dm;
      this._paintDmCall?.();
      followMedia();
      syncPill?.();
    };
    this._syncStage = sync;
    this._closeStage = () => {
      setOpen(false);
      for (const name of ['data-habitat-voice-room', 'data-habitat-dm-call', 'data-habitat-dm-media']) stage.removeAttribute(name);
    };
    this._on(button, 'click', () => {
      closedByHand = roster.hasAttribute('data-habitat-stage');
      setOpen(!closedByHand);
    });
    this._indicatorObserver = new MutationObserver(sync);
    this._indicatorObserver.observe(indicator, { attributes: true, attributeFilter: ['style'] });
    const title = document.getElementById('channel-header-name');
    if (title) this._indicatorObserver.observe(title, { childList: true, characterData: true, subtree: true });
    sync();
  }

  // ── Bottom-left: account, mute, deafen, settings ──────────
  _buildAccountTools(account, actions) {
    const tools = this._make('div', { 'data-habitat-tools': '' });
    account.appendChild(tools);
    for (const id of ['voice-mute-btn', 'voice-deafen-btn']) {
      const button = document.getElementById(id);
      if (button && actions.contains(button)) {
        this._setAttr(button, 'aria-label', button.title);
        this._move(button, tools, null);
      }
    }
    const settings = document.getElementById('open-settings-btn');
    const context = this._region('context-sidebar');
    if (settings && context?.contains(settings)) {
      this._setAttr(settings.parentElement, 'data-habitat-emptied', '');
      this._move(settings, tools, null);
    }
  }

  _dockAccount(account, footer, withCallControls) {
    this._move(account, footer, null);
    if (!withCallControls) return;
    const voiceSettings = this._region('voice-settings');
    const voiceControls = this._region('voice-controls');
    if (voiceSettings) this._move(voiceSettings, footer, account);
    if (voiceControls) {
      this._move(voiceControls, footer, account);
      this._dockVoiceControls(voiceControls);
    }
  }

  // The call bar floats over the right sidebar natively, positioned inline.
  // Docked in the footer it has to sit in the flow instead.
  _dockVoiceControls(element) {
    const overrides = {
      position: 'static', top: 'auto', right: 'auto', bottom: 'auto', left: 'auto',
      width: 'auto', 'max-width': 'none', transform: 'none', 'z-index': 'auto',
      border: '0', 'border-radius': '0', 'box-shadow': 'none', resize: 'none'
    };
    for (const [property, value] of Object.entries(overrides)) {
      this._inlineRestores.push([
        element, property,
        element.style.getPropertyValue(property),
        element.style.getPropertyPriority(property)
      ]);
      element.style.setProperty(property, value, 'important');
    }
  }

  _returnToVoiceChannel() {
    const app = window.app;
    if (!app?.voice?.inVoice) return;
    const switching = app.switchChannel(app.voice.currentChannel);
    app._closeMobilePanels?.();
    return switching;
  }

  // ── People in a voice room ─────────────────────────────────
  // Haven gives the names under a voice room a right-click menu and nothing
  // else. A click now opens the person's profile card. Volume and a mute
  // switch belong to the call, as in Discord: they appear only on a card
  // opened from someone in a voice room or on the call stage, which is also
  // the way to reach them on a phone, where there is no right click.
  //
  // The card's quiet actions (Call, Video call, More) sit at the end of the
  // avatar's line, as on Discord's profile popout, and Message keeps the
  // bottom row to itself.
  _profileActions(card, userId) {
    const row = card.querySelector('.profile-popup-actions');
    if (!row || card.querySelector('[data-habitat-profile-note]')) return;
    const app = window.app;
    // Built off the tracked list: the card is Haven's and goes with it. The
    // badge row may already have made it (_profileBadges).
    const quick = card.querySelector('[data-habitat-profile-quick]') || document.createElement('div');
    quick.setAttribute('data-habitat-profile-quick', '');
    const add = (key, label, icon, activate) => {
      const button = this._make('button', { type: 'button', class: 'profile-popup-action-btn',
        'data-habitat-profile-action': key, title: label, 'aria-label': label }, quick);
      button.textContent = icon;
      button.addEventListener('click', activate);
      return button;
    };
    if (!app.user.isGuest && (app.user.isAdmin || app._hasPerm?.('use_voice'))) {
      let expiry;
      const voiceLabel = window.t('calls.start').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');
      const requestCall = async event => {
        if (!app.socket.connected) return app._showToast(window.t('voice.disconnected'), 'error');
        // One tap on a small square must not ring someone, or drop the call
        // the member is already in: ask first.
        const button = event.currentTarget;
        const video = button.getAttribute('data-habitat-profile-action') === 'video';
        if (!await app._showConfirmModal(this._text(video ? 'videoCallAsk' : 'callAsk'), app.voice?.inVoice ? this._text('callLeaves') : '',
          { confirmLabel: video ? this._text('videoCall') : voiceLabel })) return;
        if (!button.isConnected || !app.socket.connected) return;
        // The matching DM reply can ring only while this card is still open,
        // and only for this press: a refused request must not leave it armed.
        quick.querySelector('[data-call-socket]')?.removeAttribute('data-call-socket');
        button.setAttribute('data-call-socket', app.socket.id);
        // Retrying on the same card gets the full wait for its own DM reply.
        clearTimeout(expiry);
        expiry = setTimeout(() => button.removeAttribute('data-call-socket'), 10000);
        app.socket.emit('start-dm', { targetUserId: userId });
      };
      add('call', voiceLabel, '📞', requestCall);
      const dm = app.channels?.find(channel => channel.is_dm && channel.dm_target?.id === userId);
      if (dm?.streams_enabled !== 0) add('video', this._text('videoCall'), this._text('videoCall'), requestCall);
    }
    const noteKey = () => this._profileNoteKey(userId);
    const limit = 500;
    const readNote = key => (localStorage.getItem(key) || '').trim().slice(0, limit);
    let saved = '';
    try { saved = readNote(noteKey()); } catch { /* The rest of the card also works without storage. */ }
    const noteLabel = saved ? this._text('editProfileNote') : window.t('mod_cases.add_note');
    const details = card.querySelector('.profile-popup-details');
    const section = this._make('div', { 'data-habitat-profile-note': '' }, details || row.parentNode);
    if (!details) row.parentNode.insertBefore(section, row);
    this._make('div', { class: 'profile-popup-section-label' }, section).textContent = this._text('noteHeading');
    const note = this._make('button', { type: 'button', 'data-habitat-profile-action': 'note', 'data-user-content': '', title: noteLabel }, section);
    note.textContent = saved || noteLabel;
    note.addEventListener('click', async () => {
      const key = noteKey();
      app._closeProfilePopup();
      try {
        const text = await app._showPromptModal(noteLabel, this._text('noteHint'), readNote(key), { maxLength: limit });
        if (text === null) return;
        const value = text.trim().slice(0, limit);
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
        this._readDmNote?.();
      } catch {
        app._showToast(window.t('badges.save_failed'), 'error');
      }
    });
    // Haven's own More keeps its handler; it moves back on disengage.
    const more = row.querySelector('.profile-gear-btn');
    if (more) quick.appendChild(more);
    if (quick.children.length && !quick.isConnected) {
      const body = card.querySelector('.profile-popup-body');
      if (body?.parentNode === card) card.insertBefore(quick, body);
      else row.parentNode.insertBefore(quick, row);
    }
    app._positionProfilePopup?.(card);
  }

  // Discord shows a member's badges on the avatar's line, beside the card's
  // quiet actions. Haven's row moves there, first in the line, on every card
  // including your own; disengage puts it back before the status slot.
  _profileBadges(card) {
    const badges = card.querySelector('.profile-popup-body > .profile-badges');
    const body = card.querySelector('.profile-popup-body');
    if (!badges || body?.parentNode !== card) return;
    let quick = card.querySelector('[data-habitat-profile-quick]');
    if (!quick) {
      quick = document.createElement('div');
      quick.setAttribute('data-habitat-profile-quick', '');
      card.insertBefore(quick, body);
    }
    quick.prepend(badges);
    window.app?._positionProfilePopup?.(card);
  }

  _buildVoicePeople() {
    const list = document.getElementById('channel-list');
    if (list) {
      this._on(list, 'click', (event) => {
        const row = event.target.closest?.('.channel-voice-user');
        const app = window.app;
        if (!row || event.target.closest('button') || !app?.socket) return;
        const userId = parseInt(row.getAttribute('data-user-id'), 10);
        if (Number.isNaN(userId) || row.getAttribute('data-is-bot') === 'true') return;
        event.stopPropagation();
        // A hover preview leaves these set, and the card that follows a click
        // would be thrown away as a preview nobody is hovering any more.
        app._isHoverPopup = false;
        app._hoverTarget = null;
        app._profilePopupAnchor = row;
        app.socket.emit('get-user-profile', { userId });
      });
    }
    if (typeof MutationObserver !== 'function') return;
    const dress = () => {
      const card = document.getElementById('profile-popup');
      const app = window.app;
      if (!card || !app) return;
      const userId = parseInt(card.getAttribute('data-habitat-avatar-id'), 10);
      const inVoice = Object.values(app.voiceChannelUsers || {})
        .some(room => Array.isArray(room) && room.some(person => person.id === userId));
      const body = card.querySelector('.profile-popup-body');
      if (!body || Number.isNaN(userId)) return;
      this._profileBadges(card);
      if (userId === app.user?.id) return;
      this._profileActions(card, userId);
      // Whether the card was opened from the call is settled once, when it
      // appears: Haven can redraw the row it was opened from.
      if (!card.hasAttribute('data-habitat-voice-card')) {
        const opener = app._profilePopupAnchor;
        const fromCall = !!opener?.closest?.(HabitatLayout.VOICE_PROFILE_OPENERS);
        card.setAttribute('data-habitat-voice-card', String(fromCall));
      }
      const existingTools = card.querySelector('[data-habitat-voice-tools]');
      if (!inVoice || card.getAttribute('data-habitat-voice-card') !== 'true') {
        existingTools?.remove();
        return;
      }
      if (existingTools) return;
      const tools = this._make('div', { 'data-habitat-voice-tools': '' }, body);
      const label = this._make('label', {}, tools);
      this._make('span', {}, label).textContent = this._text('volume');
      const slider = this._make('input', { type: 'range', min: '0', max: '200', step: '5' }, label);
      const readout = this._make('output', {}, label);
      const mute = this._make('button', { type: 'button' }, tools);
      const show = (value) => {
        readout.textContent = `${value}%`;
        mute.textContent = this._text(value === 0 ? 'unmute' : 'mute');
        mute.setAttribute('aria-pressed', String(value === 0));
      };
      // The same two calls Haven's own voice menu makes: remember, then apply.
      const apply = (value) => {
        app._setVoiceVolume?.(userId, value);
        app.voice?.setVolume?.(userId, value / 100);
        show(value);
      };
      const saved = Number(app._getVoiceVolume?.(userId) ?? 100);
      slider.value = String(saved);
      show(saved);
      slider.addEventListener('input', () => apply(parseInt(slider.value, 10) || 0));
      mute.addEventListener('click', () => {
        const next = (parseInt(slider.value, 10) || 0) === 0 ? 100 : 0;
        slider.value = String(next);
        apply(next);
      });
      const source = app.channels?.find(ch => ch.canMoveVoiceMembers &&
        app.voiceChannelUsers[ch.code]?.some(person => person.id === userId));
      const destinations = source && app.channels.filter(ch => ch.canMoveVoiceMembers && ch.code !== source.code);
      if (destinations?.length) {
        const label = this._text('moveMember');
        const picker = this._make('select', { 'aria-label': label, 'data-habitat-move-member': '' }, tools);
        this._make('option', { value: '' }, picker).textContent = label;
        for (const room of destinations) this._make('option', { value: room.code }, picker).textContent = room.name;
        picker.addEventListener('change', () => {
          if (picker.value) app.socket.emit('voice-move-member', { from: source.code, to: picker.value, userId });
          picker.value = '';
          app._closeProfilePopup();
        });
      }
      body.insertBefore(tools, body.querySelector('.profile-popup-actions'));
      // The card was placed before it grew.
      app._positionProfilePopup?.(card);
    };
    this._cardObserver = new MutationObserver(records => {
      if (!records.length || records.some(record => record.target === document.body) || voiceListsChanged(records, list)) dress();
    });
    this._cardObserver.observe(document.body, { childList: true });
    // A join or leave can change the controls on a profile that is already open.
    if (list) this._cardObserver.observe(list, { childList: true, subtree: true });
    dress();
  }

  // ── The signal mark: how the call is doing ─────────────────
  // Haven's voice bar says "connected" and nothing more. The mark beside it
  // now takes the colour of the connection, and a click on it lists what that
  // is made of: the round trip to the server, the delay, loss and jitter of
  // the voice itself, and whether it travels directly or through the relay.
  _buildConnectionInfo() {
    const bar = document.getElementById('voice-bar');
    if (!bar) return;
    const panel = this._make('div', { 'data-habitat-connection': '', role: 'region', 'aria-label': this._text('connection'), hidden: '' });
    document.body.appendChild(panel);
    const head = this._make('strong', { role: 'status' }, panel);
    const table = this._make('dl', {}, panel);
    const cells = {};
    for (const key of ['people', 'serverPing', 'voicePing', 'loss', 'jitter', 'upload', 'download', 'video', 'route', 'server']) {
      this._make('dt', {}, table).textContent = this._text(key);
      cells[key] = this._make('dd', {}, table);
    }
    let before = new Map();  // per person: packets lost and received at the last reading
    let traffic = null;      // bytes sent and received, and when, at the last reading
    const read = async interval => {
      const out = {
        peers: 0, live: 0, rtt: null, loss: null, jitter: null, relayed: 0, direct: 0, up: null, down: null, video: null,
        sfu: false, sfuLive: false, others: 0
      };
      let sentBytes = 0; let gotBytes = 0;
      const voice = window.app?.voice;
      // A call is either a mesh, one connection per person, or goes through
      // Haven's voice relay: two connections to the server, one each way.
      const links = [];
      if (voice?.peers && typeof voice.peers.forEach === 'function') {
        for (const [id, peer] of voice.peers) links.push({ id, link: peer?.connection, person: true });
      }
      const relay = voice?._relay;
      if (relay && !relay.closed) {
        out.sfu = true;
        links.push({ id: 'relay-out', link: relay.sendTransport }, { id: 'relay-in', link: relay.recvTransport });
        const heard = new Set();
        relay.consumers?.forEach?.(entry => heard.add(entry.userId));
        out.others = heard.size;
      }
      const trips = []; const shakes = []; let lost = 0; let got = 0;
      const seen = new Map();
      for (const { id, link, person } of links) {
        if (!link || typeof link.getStats !== 'function') continue;
        if (person) {
          out.peers++;
          if (link.connectionState === 'connected') out.live++;
        } else if (link.connectionState === 'connected') out.sfuLive = true;
        let stats;
        try { stats = await link.getStats(); } catch { continue; }
        const byId = new Map();
        stats.forEach(report => byId.set(report.id, report));
        let pair = null; let peerLost = 0; let peerGot = 0;
        stats.forEach((report) => {
          if (report.type === 'transport' && report.selectedCandidatePairId) pair = byId.get(report.selectedCandidatePairId) || pair;
          // What this member sends and receives, voice and pictures together,
          // and the largest picture going out: its size, its frame rate and
          // what, if anything, the browser says is holding it back.
          if (report.type === 'inbound-rtp') gotBytes += report.bytesReceived || 0;
          if (report.type === 'outbound-rtp') {
            sentBytes += report.bytesSent || 0;
            if (report.kind === 'video' && report.frameHeight && (!out.video || report.frameHeight > out.video.height)) {
              out.video = {
                height: report.frameHeight, fps: report.framesPerSecond, limit: report.qualityLimitationReason,
                // Which codec, and whether the graphics hardware is doing the
                // work: a software encoder per viewer is what makes a whole
                // machine stutter during a share.
                codec: String(byId.get(report.codecId)?.mimeType || '').replace(/^video\//i, ''),
                hardware: report.powerEfficientEncoder
              };
            }
          }
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            peerLost += report.packetsLost || 0;
            peerGot += report.packetsReceived || 0;
            if (typeof report.jitter === 'number') shakes.push(report.jitter * 1000);
          }
        });
        if (!pair) stats.forEach((report) => {
          if (!pair && report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) pair = report;
        });
        if (pair) {
          if (typeof pair.currentRoundTripTime === 'number') trips.push(pair.currentRoundTripTime * 1000);
          const ends = [byId.get(pair.localCandidateId), byId.get(pair.remoteCandidateId)];
          if (ends.some(end => end?.candidateType === 'relay')) out.relayed++; else out.direct++;
        }
        // Loss since the last reading, not since the call began: an old drop
        // should not colour the mark for the rest of the evening.
        const was = before.get(id) || { lost: 0, got: 0 };
        seen.set(id, { lost: peerLost, got: peerGot });
        lost += Math.max(0, peerLost - was.lost);
        got += Math.max(0, peerGot - was.got);
      }
      // A getStats reply can arrive after leave and rejoin. Its counters belong to the old call.
      if (timer !== interval) return null;
      before = seen;
      const now = Date.now();
      if (traffic && now > traffic.at) {
        const seconds = (now - traffic.at) / 1000;
        out.up = Math.max(0, sentBytes - traffic.sent) * 8 / seconds;
        out.down = Math.max(0, gotBytes - traffic.got) * 8 / seconds;
      }
      traffic = { sent: sentBytes, got: gotBytes, at: now };
      const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
      if (trips.length) out.rtt = mean(trips);
      if (shakes.length) out.jitter = mean(shakes);
      if (lost + got > 0) out.loss = lost / (lost + got) * 100;
      return out;
    };
    const ms = value => (value === null || !Number.isFinite(value) ? '–' : `${Math.round(value)} ms`);
    const rate = value => (value === null || !Number.isFinite(value) ? '–'
      : value >= 1e6 ? `${(value / 1e6).toFixed(1)} Mbps` : `${Math.round(value / 1000)} kbps`);
    let drawing = null;
    this._on(document, 'visibilitychange', () => { if (!document.hidden && timer) draw(); });
    const draw = async () => {
      const app = window.app;
      const interval = timer;
      if (!app?.voice?.inVoice || !interval || drawing === interval) return;
      // Nobody sees the mark in a background tab; a call keeps that tab's timers
      // running, and each reading asks every peer for a full stats report.
      if (document.hidden && panel.hidden) return;
      drawing = interval;
      let call;
      try { call = await read(interval); } finally { if (drawing === interval) drawing = null; }
      if (!call || timer !== interval) return;
      const ping = parseInt(document.getElementById('status-ping')?.textContent, 10);
      const worst = Math.max(Number.isFinite(ping) ? ping : 0, call.rtt || 0);
      const loss = call.loss || 0;
      const held = call.video?.limit === 'bandwidth' || call.video?.limit === 'cpu';
      const down = (call.peers && !call.live && !call.sfuLive) || (call.sfu && !call.sfuLive && !call.live);
      const grade = down || worst > 300 || loss > 8 ? 'poor'
        : worst > 120 || loss > 3 || held ? 'fair' : 'good';
      if (bar.getAttribute('data-habitat-signal') !== grade) bar.setAttribute('data-habitat-signal', grade);
      if (panel.hidden) return;
      if (panel.getAttribute('data-habitat-connection') !== grade) panel.setAttribute('data-habitat-connection', grade);
      const gradeLabel = this._text(grade);
      if (head.textContent !== gradeLabel) head.textContent = gradeLabel;
      cells.people.textContent = call.peers ? `${call.live} / ${call.peers}`
        : call.others ? String(call.others) : this._text('alone');
      cells.serverPing.textContent = ms(Number.isFinite(ping) ? ping : null);
      cells.voicePing.textContent = ms(call.rtt);
      cells.loss.textContent = call.loss === null ? '–' : `${call.loss.toFixed(1)}%`;
      cells.jitter.textContent = ms(call.jitter);
      cells.upload.textContent = rate(call.up);
      cells.download.textContent = rate(call.down);
      cells.video.textContent = !call.video ? '–' : [
        `${call.video.height}p`,
        Number.isFinite(call.video.fps) ? `${Math.round(call.video.fps)} fps` : '',
        call.video.codec,
        call.video.hardware === true ? this._text('hardware') : call.video.hardware === false ? this._text('software') : '',
        held ? this._text(call.video.limit === 'cpu' ? 'limitCpu' : 'limitBandwidth') : ''
      ].filter(Boolean).join(' · ');
      cells.route.textContent = call.sfu ? this._text('sfu')
        : !call.relayed && !call.direct ? '–'
          : this._text(call.relayed && call.direct ? 'mixed' : call.relayed ? 'relay' : 'direct');
      cells.server.textContent = window.location?.host || '–';
      if (stageAnchor) this._placeCallPopup(panel, stageAnchor);
    };
    const place = () => {
      panel.style.top = '';
      const box = bar.getBoundingClientRect();
      panel.style.setProperty('left', `${box.left + 8}px`);
      panel.style.setProperty('bottom', `${window.innerHeight - box.top + 8}px`);
      panel.style.maxHeight = `calc(${box.top}px - 1rem)`;
      panel.style.setProperty('width', `${Math.max(box.width - 16, 200)}px`);
    };
    let stageAnchor = null;
    const setOpen = (open, anchor = null) => {
      stageAnchor?.removeAttribute('data-habitat-details-open');
      stageAnchor = open ? anchor : null;
      stageAnchor?.setAttribute('data-habitat-details-open', '');
      panel.hidden = !open;
      bar.querySelector('.voice-bar-status-text')?.setAttribute('aria-expanded', String(open));
      if (stageAnchor) {
        panel.style.bottom = 'auto';
        panel.style.maxHeight = '';
        panel.style.width = 'min(20rem, 95vw)';
        this._placeCallPopup(panel, stageAnchor);
        draw();
      } else if (open) { place(); draw(); }
    };
    this._openConnection = anchor => setOpen(true, anchor);
    this._closeCallConnection = () => { if (stageAnchor) setOpen(false); };
    const activate = event => {
      const room = event.target.closest?.('.voice-bar-channel[role="link"]');
      if (!event.target.closest?.('.voice-bar-status')) return;
      if (event.type === 'keydown' && event.key !== 'Enter' && (room || event.key !== ' ')) return;
      event.preventDefault();
      event.stopPropagation();
      if (room) {
        const app = window.app;
        if (app?.voice?.inVoice) {
          setOpen(false);
          this._returnToVoiceChannel();
        }
      } else setOpen(panel.hidden);
    };
    this._on(bar, 'click', activate);
    this._on(bar, 'keydown', activate);
    this._on(document, 'pointerdown', (event) => {
      if (!panel.hidden && !panel.contains(event.target) && !event.target.closest?.('.voice-bar-status')) setOpen(false);
    }, true);
    this._on(document, 'keydown', (event) => {
      if (plainEscape(event) && !panel.hidden) {
        event.stopImmediatePropagation();
        setOpen(false);
      }
    }, true);
    let timer = null;
    const original = new Map();
    const decorate = (node, attrs) => {
      if (!original.has(node)) original.set(node, Object.keys(attrs).map(key => [key, node.getAttribute(key)]));
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null) node.removeAttribute(key);
        else if (node.getAttribute(key) !== value) node.setAttribute(key, value);
      }
    };
    const brand = document.getElementById('sidebar-brand-name');
    const syncRoom = () => {
      const name = bar.querySelector('.voice-bar-channel');
      const app = window.app;
      if (!name || !app?.voice?.currentChannel) return;
      const voiceRoom = app._isVoiceOnlyChannel?.(app.voice.currentChannel);
      const raw = name.textContent.trim();
      const title = voiceRoom ? raw.replace(/^#\s*/, '') : raw;
      const server = brand?.dataset.originalText || brand?.textContent.trim();
      const label = server ? title + ' / ' + server : title;
      decorate(name, { role: 'link', tabindex: '0', 'aria-label': label, title: label,
        'data-habitat-voice-title': label, 'data-habitat-room-link': voiceRoom ? 'voice' : 'channel' });
    };
    if (brand) {
      this._voiceBrandObserver = new MutationObserver(() => { if (timer) syncRoom(); });
      this._voiceBrandObserver.observe(brand, { attributes: true, attributeFilter: ['data-original-text'] });
    }
    // Called by the voice watcher each time Haven redraws the bar.
    this._signalSync = (inCall) => {
      for (const [node, attrs] of original) {
        if (inCall && bar.contains(node)) continue;
        for (const [key, value] of attrs) {
          if (value === null) node.removeAttribute(key);
          else node.setAttribute(key, value);
        }
        original.delete(node);
      }
      if (inCall) {
        const status = bar.querySelector('.voice-bar-status-text');
        if (status) decorate(status, { role: 'button', tabindex: '0', title: this._text('connection'),
          'aria-expanded': String(!panel.hidden) });
        syncRoom();
        if (timer) return;
        timer = setInterval(draw, 4000);
        timer.unref?.();
        draw();
      } else {
        if (timer) clearInterval(timer);
        timer = null;
        before = new Map();
        traffic = null;
        bar.removeAttribute('data-habitat-signal');
        panel.hidden = true;
      }
    };
  }

  // ── In a call: mute and deafen beside the account ─────────
  // Haven draws these two in the sidebar only for a member who opted in to
  // sidebar voice controls; for everyone else they sit in the members panel
  // header. In this layout the account bar is where people look for them,
  // so they show there whenever a call is on. The voice bar is Haven's own
  // sign of that: it is only drawn during a call.
  _watchVoice() {
    const bar = document.getElementById('voice-bar');
    if (!bar || typeof MutationObserver !== 'function') return;
    const sync = () => {
      const inCall = bar.style.display !== 'none' && bar.children.length > 0;
      const root = document.documentElement;
      if (inCall !== root.hasAttribute('data-habitat-in-voice')) {
        if (inCall) root.setAttribute('data-habitat-in-voice', ''); else root.removeAttribute('data-habitat-in-voice');
      }
      // Haven redraws the bar after voice.join resolves, on moves and on leave.
      this._syncJoin?.();
      this._syncStage?.();
      this._signalSync?.(inCall);
    };
    this._voiceObserver = new MutationObserver(sync);
    this._voiceObserver.observe(bar, { attributes: true, attributeFilter: ['style'], childList: true });
    sync();
  }

  // ── Server name menu ───────────────────────────────────────
  _buildMenu(header, actions) {
    const button = this._make('button', {
      type: 'button', 'data-habitat-menu-button': ''
    });
    // On touch the whole banner is the action. A native title callout would cover the sheet it opens.
    const touchOnly = window.matchMedia('(max-width: 768px) and (any-hover: none)');
    const nameButton = () => {
      const label = this._text('menu');
      button.setAttribute('aria-label', label);
      if (touchOnly.matches) button.removeAttribute('title');
      else button.setAttribute('title', label);
    };
    nameButton();
    this._on(touchOnly, 'change', nameButton);
    this._on(document, 'haven:localechange', nameButton);
    button.appendChild(this._icon('M6 9.5l6 6 6-6'));
    header.appendChild(button);
    const menu = this._newMenu(header, 'server');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', this._text('menu'));
    menu.setAttribute('data-i18n-aria-label', 'habitat.menu');
    button.setAttribute('aria-haspopup', 'menu');
    const invitePanel = document.getElementById('sidebar-invite-panel');
    const invite = invitePanel?.querySelector('#right-btn-invite-popout');
    if (invite) {
      this._move(invite, menu);
      this._setAttr(invitePanel, 'data-habitat-emptied', '');
      this._setAttr(invite, 'aria-label', this._text('invite'));
      this._setAttr(invite, 'data-i18n-aria-label', 'habitat.invite');
    }
    const admin = this._menuAction(menu, 'serverSettings', '⚙', 'gear', () => {
      if (!window.app?._hasAnyAdminSettingsAccess?.()) return;
      document.getElementById('open-settings-btn')?.click();
      document.querySelector('.settings-tab-admin')?.click();
    });
    const create = this._menuAction(menu, 'createChannel', '➕', 'plus', () => {
      this._toggleDialog(true, button);
    });
    const nativeTemp = () => document.querySelector('#channel-list .temp-channel-create-btn');
    const temporary = this._menuAction(menu, null, '◷', 'clock', () => {
      const shortcut = nativeTemp();
      if (!shortcut) return;
      const region = this._region('create-channel');
      // Temp-only members keep Haven's name prompt and automatic voice join.
      if (!region || region.hidden || region.style.display === 'none') {
        button.focus();
        shortcut.click();
        return;
      }
      this._toggleDialog(true, button, 'b:voice_room');
      const temp = document.getElementById('new-channel-temporary');
      temp.checked = true;
      temp.dispatchEvent(new Event('change'));
      this._addForms.create.expand(true);
    });
    temporary.setAttribute('id', 'habitat-temp-channel-action');
    temporary.hidden = true;
    const permissions = this._menuAction(menu, 'permissions', '🛡️', 'shield', () => {
      if (window.app?._hasPerm?.('manage_roles')) window.app._openPermMatrix();
    });
    const managementEnd = this._make('div', { class: 'channel-ctx-sep', role: 'separator' }, menu);
    this._menuAction(menu, 'notifications', '', 'bell', () => this._openNotificationSettings(null, button)).setAttribute('aria-haspopup', 'dialog');
    this._menuAction(menu, 'markServerRead', '', 'check-circle', () => window.app._markAllRead());
    this._make('div', { class: 'channel-ctx-sep', role: 'separator' }, menu);
    const profile = document.getElementById('rename-btn');
    if (profile) this._menuAction(menu, 'editProfile', '', 'user', () => profile.click());
    const list = document.getElementById('channel-list');
    const preference = 'hideMuted_' + (window.app?.user?.id ?? 'guest');
    const hideMuted = this._menuAction(menu, 'hideMuted', '', 'eye-off', () => {
      const hide = !list.hasAttribute('data-habitat-hide-muted');
      if (hide) list.setAttribute('data-habitat-hide-muted', '');
      else list.removeAttribute('data-habitat-hide-muted');
      hideMuted.setAttribute('aria-checked', String(hide));
      HavenApi.Data.save('HabitatLayout', preference, hide ? '1' : '0');
      window.app._renderChannels?.();
    });
    const hide = HavenApi.Data.load('HabitatLayout', preference, '0') === '1';
    this._setAttr(list, 'data-habitat-hide-muted', hide ? '' : null);
    hideMuted.setAttribute('aria-checked', String(hide));
    // Haven's All Members button stays a row of this menu; the Members panel
    // title carries a small copy of it (_buildMemberToggle).
    const directory = actions.querySelector('#sidebar-members-btn');
    if (directory) {
      this._setAttr(directory, 'aria-label', directory.title);
      this._setAttr(directory, 'data-i18n-aria-label', 'modals.all_members.title');
    }
    this._make('div', { class: 'channel-ctx-sep', role: 'separator' }, menu);
    this._move(actions, menu);
    const themes = actions.querySelector('#theme-popup-toggle');
    if (themes) {
      this._setAttr(themes, 'aria-controls', 'settings-modal');
      this._setAttr(themes, 'aria-haspopup', 'dialog');
      this._setAttr(themes, 'aria-expanded', null);
      this._on(themes, 'click', event => {
        // The Settings gallery owns the same cards, including the publish actions.
        event.stopImmediatePropagation();
        document.getElementById('open-settings-btn').click();
        if (!menu.hidden) button.click();
        const look = document.querySelector('.settings-nav-user [data-sp="look"]');
        look?.focus();
        look?.click();
      }, true);
    }
    for (const row of menu.querySelectorAll('button')) {
      this._setAttr(row, 'role', row === hideMuted ? 'menuitemcheckbox' : 'menuitem');
    }
    this._bindMenu(button, menu, () => {
      admin.hidden = !window.app?._hasAnyAdminSettingsAccess?.();
      permissions.hidden = !window.app?._hasPerm?.('manage_roles');
      const region = this._region('create-channel');
      create.hidden = !region || region.style.display === 'none';
      const shortcut = nativeTemp();
      temporary.hidden = !shortcut;
      managementEnd.hidden = ![invite, admin, create, temporary, permissions].some(row => row && !row.hidden && row.getClientRects().length);
      if (shortcut) temporary.setAttribute('aria-label', shortcut.title);
    });
  }

  _newMenu(parent, name) {
    const menu = this._make('div', { id: 'habitat-menu-' + name, 'data-habitat-menu': name, hidden: '' });
    parent.appendChild(menu);
    return menu;
  }

  _menuAction(menu, key, icon, mark, action) {
    const button = this._make('button', { type: 'button' }, menu);
    if (key) {
      button.setAttribute('aria-label', this._text(key));
      button.setAttribute('data-i18n-aria-label', 'habitat.' + key);
    }
    button.setAttribute('class', 'icon-btn small');
    this._make('span', { 'data-habitat-mark': mark, 'aria-hidden': 'true' }, button).textContent = icon;
    this._on(button, 'click', action);
    return button;
  }

  _menuRows(menu) {
    return [...menu.querySelectorAll('button')].filter(row => !row.disabled && !row.hidden && row.getClientRects().length);
  }

  _bindMenuKeys(menu) {
    this._on(menu, 'keydown', event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const rows = this._menuRows(menu);
      if (!rows.length) return;
      event.preventDefault();
      const index = rows.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
      rows[(next + rows.length) % rows.length].focus();
    });
  }

  _bindMenu(button, menu, prepare, alternate) {
    this._setAttr(button, 'aria-controls', menu.id);
    this._setAttr(button, 'aria-expanded', 'false');
    const labelled = new WeakSet();
    const close = () => {
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    };
    const toggle = () => {
      if (!menu.hidden) { close(); return; }
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      prepare?.();
      // Haven's tooltip borrows title on hover. Copy the current name before
      // focus moves, including a translation applied since the last opening.
      for (const row of menu.querySelectorAll('button')) {
        if (row.getAttribute('role') === 'menuitem' && !['server', 'rail', 'account'].includes(menu.dataset.habitatMenu)) continue;
        const name = row.getAttribute('aria-label') || row.title;
        if (labelled.has(row)) row.setAttribute('data-habitat-label', name || '');
        else {
          this._setAttr(row, 'data-habitat-label', name || '');
          labelled.add(row);
        }
      }
      this._menuRows(menu)[0]?.focus();
    };
    this._on(button, 'click', event => {
      // The native avatar opens Edit Profile directly outside this layout.
      if (button.id === 'user-bar-avatar') event.stopImmediatePropagation();
      toggle();
    }, true);
    this._on(document, 'focusin', event => {
      if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) close();
    });
    this._bindMenuKeys(menu);
    this._on(menu, 'click', event => {
      if (!event.target.closest('button')) return;
      // A dialog opened by the row may already own focus.
      if (menu.contains(document.activeElement)) button.focus();
      close();
    });
    this._on(document, 'keydown', event => {
      if (!menu.hidden && plainEscape(event)) {
        event.stopImmediatePropagation();
        close();
        button.focus();
      }
    }, true);
    this._on(document, 'pointerdown', event => {
      if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target) && !alternate?.contains(event.target)) {
        close();
        button.focus();
      }
    }, true);
  }

  _buildPersonalDialogs() {
    const settings = document.getElementById('section-layout');
    if (settings) {
      const help = this._make('button', { type: 'button', class: 'btn-sm', 'data-i18n': 'habitat.shortcutsTitle' });
      help.textContent = this._text('shortcutsTitle');
      settings.appendChild(help);
      this._on(help, 'click', () => this._openPersonalDialog('shortcuts', help));
    }
    const bindStatus = () => {
      const picker = document.getElementById('status-picker');
      const row = picker?.querySelector('.status-set-custom');
      if (!row) return;
      const field = picker.querySelector('.status-text-row');
      this._setAttr(field, 'hidden', '');
      this._setAttr(row, 'aria-controls', null);
      this._setAttr(row, 'aria-haspopup', 'dialog');
      this._setAttr(row.querySelector('#status-custom-label'), 'hidden', '');
      const label = this._make('span', { 'data-i18n': 'habitat.customStatusTitle' });
      label.textContent = this._text('customStatusTitle');
      row.appendChild(label);
      for (const trigger of [row, document.getElementById('user-bar-status-text')].filter(Boolean)) {
        this._on(trigger, 'click', event => {
          event.stopImmediatePropagation();
          picker.style.display = 'none';
          const opener = trigger === row ? document.getElementById('user-status-btn') : trigger;
          this._openPersonalDialog('status', opener);
        }, true);
      }
    };
    // A saved layout can engage before Haven finishes building the account bar.
    if (document.getElementById('status-picker')) bindStatus();
    else this._on(window, 'haven:app-ready', bindStatus, { once: true });
    // Capture before the app's document shortcuts can act on the conversation behind the dialog.
    this._on(window, 'keydown', event => {
      if (!this._closePersonalDialog) return;
      if (plainEscape(event)) {
        if (event.target?.tagName === 'SELECT') {
          try { if (event.target.matches(':open')) { event.stopPropagation(); return; } } catch { /* Older select. */ }
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (window.app._emojiChooserClose) window.app._emojiChooserClose(null);
        else this._closePersonalDialog();
      } else if (event.key === 'Escape') event.stopPropagation();
    }, true);
  }

  _reopenPersonalDialog(draft) {
    let opener = draft.opener;
    // The guide's Settings button is built again with the layout.
    if (!opener?.isConnected && draft.kind === 'shortcuts') {
      opener = document.querySelector('#section-layout [data-i18n="habitat.shortcutsTitle"]');
    }
    this._openPersonalDialog(draft.kind, opener, draft);
  }

  _openPersonalDialog(kind, opener, draft = null) {
    this._closePersonalDialog?.();
    const dialog = document.createElement('dialog');
    dialog.setAttribute('data-habitat-personal', kind);
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-labelledby', 'habitat-personal-title');
    const heading = this._make('h2', { id: 'habitat-personal-title' }, dialog);
    heading.textContent = this._text(kind === 'status' ? 'customStatusTitle' : 'shortcutsTitle');
    const form = this._make('form', {}, dialog);
    const body = this._make('div', { class: 'habitat-personal-body' }, form);
    const footer = this._make('footer', {}, form);
    const cancel = this._make('button', { type: 'button', class: 'btn-secondary' }, footer);
    cancel.textContent = this._text(kind === 'status' ? 'cancel' : 'close');
    const close = () => {
      if (dialog.querySelector('.emoji-chooser')) window.app._emojiChooserClose?.(null);
      this._closePersonalDialog = null;
      this._personalDraft = null;
      dialog.close();
      dialog.remove();
      const target = opener?.getClientRects().length ? opener : document.getElementById('user-bar-avatar');
      target?.focus({ preventScroll: true });
    };
    this._closePersonalDialog = close;
    cancel.addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
    });
    let focus = body;
    this._personalDraft = () => ({ kind, opener, scroll: body.scrollTop });
    if (kind === 'status') {
      focus = this._fillStatusEditor(form, body, footer, close, draft);
      const presence = form.querySelector('#habitat-status-presence');
      this._personalDraft = () => ({
        kind, opener, text: focus.value, status: presence.value,
        start: focus.selectionStart, end: focus.selectionEnd,
      });
    }
    else {
      this._fillShortcuts(body);
      body.setAttribute('tabindex', '0');
      body.setAttribute('role', 'region');
      body.setAttribute('aria-labelledby', heading.id);
    }
    document.body.appendChild(dialog);
    dialog.showModal();
    focus.focus({ preventScroll: true });
    if (draft?.scroll) body.scrollTop = draft.scroll;
    if (Number.isInteger(draft?.start)) focus.setSelectionRange(draft.start, draft.end);
  }

  _fillStatusEditor(form, body, footer, close, draft = null) {
    const app = window.app;
    const label = this._make('label', { for: 'habitat-status-draft' }, body);
    label.textContent = this._text('customStatusField');
    const field = this._make('div', { class: 'habitat-status-field' }, body);
    const emoji = this._make('button', { type: 'button', 'aria-label': window.t('emoji.choose'), 'aria-haspopup': 'dialog' }, field);
    emoji.appendChild(this._icon('M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 14s1 3 4 3 4-3 4-3M8.5 9h1M14.5 9h1'));
    const input = this._make('input', { type: 'text', id: 'habitat-status-draft', maxlength: '128', 'aria-describedby': 'habitat-status-count' }, field);
    input.value = draft?.text ?? app._pendingStatus?.statusText ?? app.userStatusText ?? '';
    const count = this._make('span', { id: 'habitat-status-count', dir: 'ltr' }, field);
    const update = () => { count.textContent = input.value.length + '/' + input.maxLength; };
    update();
    input.addEventListener('input', update);
    emoji.addEventListener('click', async () => {
      const start = input.selectionStart, end = input.selectionEnd;
      const value = await app._chooseEmoji(emoji, { plainText: true });
      if (!value || !form.isConnected) return;
      // Keep emoji sequences whole at the server's UTF-16 length limit.
      if (input.value.length - (end - start) + value.length <= input.maxLength) {
        input.setRangeText(value, start, end, 'end');
        update();
      }
      input.focus();
    });
    const statusLabel = this._make('label', { for: 'habitat-status-presence' }, body);
    statusLabel.textContent = this._text('presenceField');
    const select = this._make('select', { id: 'habitat-status-presence' }, body);
    for (const value of ['online', 'away', 'dnd', 'invisible']) {
      this._make('option', { value }, select).textContent = window.t('app.profile.' + value);
    }
    // Idle detection sets Away without a manual override. Saving that as the
    // member's choice would keep them Away after they return.
    const automatic = app.userStatus === 'away' && !app._manualStatusOverride;
    select.value = draft?.status || app._pendingStatus?.status || (automatic ? 'online' : app.userStatus) || 'online';
    this._make('button', { type: 'submit', class: 'btn-primary' }, footer).textContent = window.t('modals.common.save');
    form.addEventListener('submit', event => {
      event.preventDefault();
      app._savePresence(select.value, input.value.trim());
      close();
    });
    return input;
  }

  _fillShortcuts(body) {
    const mac = /Mac|iPhone|iPad|iPod/i.test(window.navigator.platform);
    const mod = mac ? 'Cmd' : 'Ctrl';
    // Chrome and Edge on Windows and Linux open their task manager on
    // Shift+Esc and the page never sees it, so the guide lists only keys that fire.
    const shiftEscape = mac || !/\bChrom(?:e|ium)\//.test(window.navigator.userAgent || '');
    const groups = [
      ['keysNavigate', [
        ['keysSwitch', mod, 'K'], ['keysSearch', mod, 'F'], ['keysChannels', 'Alt', '↑/↓'],
        ['keysUnread', 'Alt', 'Shift', '↑/↓'], ...(shiftEscape ? [['keysRead', 'Shift', 'Esc']] : []), ['keysEscape', 'Esc'],
      ]],
      ['keysHistory', [
        ['keysMove', '↑/↓'], ['keysActions', 'Enter'], ['keysEdit', 'E'], ['keysReply', 'R'],
        ['keysDelete', 'Delete'], ['keysComposer', 'Esc'],
      ]],
    ];
    for (const [group, rows] of groups) {
      this._make('h3', {}, body).textContent = this._text(group);
      const list = this._make('dl', {}, body);
      for (const [action, ...keys] of rows) {
        const row = this._make('div', {}, list);
        this._make('dt', {}, row).textContent = this._text(action);
        const chord = this._make('dd', { dir: 'ltr' }, row);
        for (const key of keys) {
          if (key === '↑/↓') {
            this._make('kbd', {}, chord).textContent = '↑';
            this._make('span', {}, chord).textContent = '/';
            this._make('kbd', {}, chord).textContent = '↓';
          } else this._make('kbd', {}, chord).textContent = key;
        }
      }
    }
  }

  _buildAccountMenu(account) {
    const avatar = document.getElementById('user-bar-avatar');
    if (!avatar) return;
    const status = document.getElementById('user-status-btn');
    if (status && status.parentNode === account) {
      // The two buttons share the avatar's bounds but keep separate actions.
      const portrait = this._make('span', { 'data-habitat-account-portrait': '' });
      account.insertBefore(portrait, avatar);
      this._move(avatar, portrait);
      this._move(status, portrait);
    }
    const menu = this._newMenu(account, 'account');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', avatar.id);
    this._setAttr(avatar, 'aria-haspopup', 'menu');
    const identity = this._make('div', { 'data-habitat-you-identity': '' });
    const presenceLabel = this._make('span', {});
    const updatePresence = () => {
      const app = window.app;
      presenceLabel.textContent = window.t('app.profile.' + app._statusDotClass(app._ownPresence()));
    };
    for (const event of ['haven:presence-change', 'haven:localechange']) {
      this._on(document, event, () => { if (!menu.hidden && identity.parentNode === menu) updatePresence(); });
    }
    const prepare = () => {
      const user = window.app?.user;
      if (user?.username) {
        const name = user.displayName || user.username;
        identity.replaceChildren(this._memberFace(user, name));
        const names = this._make('div', {}, identity);
        this._make('strong', {}, names).textContent = name;
        this._make('span', {}, names).textContent = '@' + user.username;
        updatePresence();
        names.appendChild(presenceLabel);
        menu.prepend(identity);
      }
      this._prepareAccountRows?.();
    };
    // applyDOM may run again while the layout owns the avatar.
    for (const attr of ['data-i18n-title', 'data-i18n-aria-label']) {
      this._setAttr(avatar, attr, null);
    }
    this._setAttr(avatar, 'title', this._text('accountMenu'));
    this._setAttr(avatar, 'aria-label', this._text('accountMenu'));
    for (const id of ['rename-btn', 'logout-btn']) {
      const item = document.getElementById(id);
      if (item && account.contains(item)) {
        this._setAttr(item, 'role', 'menuitem');
        this._move(item, menu);
      }
    }
    const rename = document.getElementById('rename-btn');
    if (rename) {
      this._setAttr(rename, 'title', this._text('editProfile'));
      this._setAttr(rename, 'aria-label', this._text('editProfile'));
      this._setAttr(rename, 'data-i18n-title', 'users.edit_profile');
      this._setAttr(rename, 'data-i18n-aria-label', 'users.edit_profile');
    }
    const names = account.querySelector('.user-names');
    this._bindMenu(avatar, menu, prepare, names);
    if (names) this._on(names, 'click', event => {
      if (!event.target.closest('button')) avatar.click();
    });
  }

  _buildRailMenu() {
    const rail = this._region('server-rail');
    if (!rail) return;
    const menu = this._newMenu(document.body, 'rail');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', 'habitat-rail-actions');
    for (const id of ['add-server-btn', 'manage-servers-btn', 'sync-servers-btn']) {
      const row = document.getElementById(id);
      if (row && rail.contains(row)) {
        this._setAttr(row, 'role', 'menuitem');
        this._move(row, menu);
      }
    }
    const button = this._make('button', {
      id: 'habitat-rail-actions', type: 'button', class: 'server-icon add-server', 'data-habitat-servers-button': '', 'aria-haspopup': 'menu',
      'aria-label': this._text('serverActions'), title: this._text('serverActions')
    });
    rail.appendChild(button);
    button.appendChild(this._icon('M12 5v14M5 12h14'));
    this._make('span', { class: 'server-bubble-face', 'aria-hidden': 'true' }, button);
    this._bindMenu(button, menu, () => {
      // The rail clips overflow. Keep its last action on screen on a long server list.
      const anchor = button.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      menu.style.left = Math.max(0, Math.min(anchor.right, window.innerWidth - bounds.width)) + 'px';
      menu.style.top = Math.max(0, Math.min(anchor.top, window.innerHeight - bounds.height)) + 'px';
    });
  }

  // ── Join or create a channel: a + button and a dialog ─────
  _buildAddPanel(channels) {
    const join = this._region('join-channel');
    const create = this._region('create-channel');
    if (!join && !create) return;

    const button = this._make('button', {
      type: 'button',
      'data-habitat-add-button': '',
      'aria-haspopup': 'dialog',
      'aria-label': this._text('add'),
      title: this._text('add')
    });
    button.appendChild(this._icon('M12 5v14M5 12h14'));
    const heading = channels.querySelector(':scope > h5, :scope > [role="heading"]');
    if (heading) heading.appendChild(button);
    else channels.prepend(button);

    const dialog = this._make('div', { 'data-habitat-dialog': '', hidden: '' });
    const panel = this._make('div', {
      'data-habitat-dialog-panel': '',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': this._text('add'),
      tabindex: '-1'
    }, dialog);
    const top = this._make('div', { 'data-habitat-dialog-top': '' }, panel);
    const title = this._make('h2', {}, top);
    title.textContent = this._text('add');
    const close = this._make('button', {
      type: 'button',
      'data-habitat-dialog-close': '',
      'aria-label': this._text('close'),
      title: this._text('close')
    }, top);
    close.appendChild(this._icon('M6 6l12 12M18 6 6 18'));
    const tabs = this._make('div', { role: 'tablist', 'aria-label': this._text('add') }, panel);
    const body = this._make('div', { 'data-habitat-dialog-body': '' }, panel);
    document.body.appendChild(dialog);
    this._dialog = dialog;
    this._addButton = button;
    if (join) this._move(join, body);
    if (create) this._move(create, body);
    this._addForms = {};
    for (const [kind, region] of [['create', create], ['join', join]]) {
      if (!region) continue;
      this._addForms[kind] = this._buildChannelForm(kind, region, tabs);
    }
    this._bindAddChoices(tabs, 'tab');
    const syncPermission = () => {
      if (!create) return;
      const item = this._addForms.create;
      item.tab.hidden = create.style.display === 'none' || create.hidden;
      if (item.tab.hidden && this._activeAddForm === item && !dialog.hidden) {
        this._selectAddTab(this._addForms.join);
        (this._addRequest ? close : this._addForms.join?.field)?.focus();
      }
    };
    if (create) {
      this._addPermissionObserver = new MutationObserver(syncPermission);
      this._addPermissionObserver.observe(create, { attributes: true, attributeFilter: ['style', 'hidden'] });
    }
    this._openAdd = (opener, template) => {
      syncPermission();
      const { create, join } = this._addForms;
      const first = create && !create.tab.hidden ? create : join;
      if (!first) return;
      this._addOpener = opener;
      this._restoreAddDraft = this._saveAddDraft();
      for (const item of Object.values(this._addForms)) {
        item.form.reset();
        this._showAddError(item, '');
      }
      if (create) {
        create.choose(template);
        create.expand(false);
      }
      dialog.hidden = false;
      this._selectAddTab(first);
      first.field.focus();
    };
    this._on(button, 'click', event => {
      event.stopPropagation();
      this._toggleDialog(true, button);
    });
    this._on(close, 'click', () => this._toggleDialog(false));
    this._on(dialog, 'pointerdown', event => {
      if (event.target === dialog) this._toggleDialog(false);
    });
    this._on(document, 'keydown', event => {
      if (dialog.hidden || (event.key !== 'Tab' && !plainEscape(event))) return;
      // A nested prompt, choice or confirmation owns its keys until it dismisses.
      if ([...document.querySelectorAll('.modal-confirm')].some(card => card.getClientRects().length)) return;
      if (plainEscape(event)) {
        event.stopImmediatePropagation();
        this._toggleDialog(false);
      }
      if (event.key !== 'Tab') return;
      const stops = [...panel.querySelectorAll('button, input, select, [tabindex]')].filter(el =>
        !el.disabled && el.tabIndex !== -1 && !el.closest('[hidden], [disabled]') && el.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      const active = document.activeElement;
      if (!stops.includes(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }, true);
  }

  _buildChannelForm(kind, region, tabs) {
    const create = kind === 'create';
    const tabId = 'habitat-tab-' + kind;
    const panelId = 'habitat-panel-' + kind;
    const tab = this._make('button', {
      type: 'button', role: 'tab', id: tabId, 'aria-controls': panelId
    }, tabs);
    tab.textContent = this._text(create ? 'create' : 'joinCode');
    // Keep the sidebar headers and their collapsed state intact for Mod Mode.
    const sidebar = this._make('div', { hidden: '' });
    for (const child of [...region.children]) this._move(child, sidebar);
    region.appendChild(sidebar);
    const form = this._make('form', { id: panelId, role: 'tabpanel', 'data-habitat-channel-form': '', 'aria-labelledby': tabId, novalidate: '' });
    region.appendChild(form);
    const fields = this._make('fieldset', {}, form);
    const field = region.querySelector(create ? '#new-channel-name' : '#channel-code-input');
    const nativeButton = region.querySelector(create ? '#create-channel-btn' : '#join-channel-btn');
    const item = { kind, tab, form, fields, field, nativeButton };

    if (create) this._buildChannelKinds(item);
    this._make('label', { for: field.id }, fields).textContent = this._text(create ? 'channelName' : 'channelCode');
    const entry = this._make('div', { 'data-habitat-entry': '' }, fields);
    if (create) {
      item.icon = this._make('span', { 'aria-hidden': 'true' }, entry);
    }
    this._move(field, entry);
    item.error = this._make('small', { id: panelId + '-error', role: 'alert', hidden: '' }, fields);
    if (!create) item.hint = this._make('small', { id: 'habitat-join-hint' }, fields);
    if (item.hint) item.hint.textContent = this._text('joinHint');
    this._setAttr(field, 'aria-describedby', item.hint?.id || null);
    this._setAttr(field, 'aria-invalid', null);
    this._on(field, 'input', () => {
      this._showAddError(item, '');
      if (create) this._paintAddSubmit(item);
    });
    if (create) this._buildChannelOptions(item, sidebar);

    const footer = this._make('footer', {}, form);
    const cancel = this._make('button', { type: 'button' }, footer);
    cancel.textContent = this._text('cancel');
    this._on(cancel, 'click', () => this._toggleDialog(false));
    item.submit = this._make('button', { type: 'submit', class: 'btn-accent', 'data-pending-label': '' }, footer);
    this._on(tab, 'click', () => this._selectAddTab(item));
    this._on(form, 'submit', event => {
      event.preventDefault();
      if (this._activeAddForm === item && !this._dialog.hidden && !tab.hidden) this._submitAdd(item);
    });
    return item;
  }

  _buildChannelKinds(item) {
    const select = document.getElementById('new-channel-template');
    const group = this._make('div', { role: 'radiogroup', 'aria-label': this._text('channelKind') }, item.fields);
    const hash = 'M10 3 6 21M18 3l-4 18M4 9h17M3 15h17';
    const speaker = 'M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14';
    const cards = [];
    for (const [value, title, hint, path] of [
      ['b:chat', 'textChannel', 'textHint', hash], ['b:voice_room', 'voiceRoom', 'voiceHint', speaker]
    ]) {
      const card = this._make('button', { type: 'button', role: 'radio', value }, group);
      card.appendChild(this._icon(path));
      this._make('strong', {}, card).textContent = this._text(title);
      this._make('small', {}, card).textContent = this._text(hint);
      this._on(card, 'click', () => item.choose(value));
      cards.push(card);
    }
    item.choose = value => {
      if (!select.options.length) window.app?._renderChannelTemplates?.();
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const sync = () => {
      for (const card of cards) {
        const checked = card.value === select.value;
        card.setAttribute('aria-checked', String(checked));
        card.tabIndex = checked || (card === cards[0] && select.value !== 'b:voice_room') ? 0 : -1;
      }
      const voice = select.value === 'b:voice_room';
      item.icon.replaceChildren(this._icon(voice ? speaker : hash));
      item.submitKey = voice ? 'createRoom' : 'createChannel';
      this._paintAddSubmit(item);
    };
    this._bindAddChoices(group, 'radio');
    this._on(select, 'change', sync);
    // Deleting a saved template rebuilds the options without firing change.
    this._addTemplateObserver = new MutationObserver(sync);
    this._addTemplateObserver.observe(select, { childList: true });
  }

  _bindAddChoices(group, role) {
    this._on(group, 'keydown', event => {
      const options = [...group.querySelectorAll('[role="' + role + '"]')].filter(el => !el.hidden && !el.disabled);
      const i = options.indexOf(event.target);
      if (i === -1) return;
      const keys = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: options.length - 1 };
      if (role === 'radio') Object.assign(keys, { ArrowUp: i - 1, ArrowDown: i + 1 });
      if (!(event.key in keys)) return;
      event.preventDefault();
      const next = options[(keys[event.key] + options.length) % options.length];
      next.click();
      next.focus();
    });
  }

  _buildChannelOptions(item, sidebar) {
    const original = sidebar.querySelector('#create-section-body');
    const privateRow = original.querySelector('#new-channel-private').parentElement;
    this._move(privateRow, item.fields);
    const toggle = this._make('button', {
      type: 'button', 'data-habitat-advanced': '', 'aria-controls': 'habitat-channel-options'
    }, item.fields);
    this._make('span', {}, toggle).textContent = this._text('advanced');
    toggle.appendChild(this._icon('m6 9 6 6 6-6'));
    const options = this._make('div', { id: 'habitat-channel-options' }, item.fields);
    item.expand = open => {
      options.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    this._on(toggle, 'click', () => item.expand(options.hidden));

    const more = original.querySelector('#new-channel-more');
    const template = original.querySelector('#new-channel-template-row');
    this._make('label', { for: 'new-channel-template' }, options).textContent = this._text('template');
    this._move(template, options);
    const duration = original.querySelector('#temp-channel-duration-row');
    this._setAttr(duration.querySelector('input'), 'aria-label', this._text('expiryHours'));
    for (const row of [...original.children]) {
      if (row === more || row === duration || row.contains(item.nativeButton)) continue;
      this._move(row, options);
      if (row.querySelector('#new-channel-temporary')) this._move(duration, options);
    }
    for (const row of [...more.children]) {
      if (row.matches('summary')) continue;
      if (row.id === 'new-channel-topic') {
        this._make('label', { for: row.id }, options).textContent = this._text('channelTopic');
      }
      this._move(row, options);
    }
    const hints = {
      'new-channel-private': 'privateHint', 'new-channel-temporary': 'temporaryHint',
      'new-channel-text': 'messagesHint', 'new-channel-media': 'uploadsHint', 'new-channel-voice': 'callsHint',
      'new-channel-slowmode': 'slowHint'
    };
    for (const label of item.fields.querySelectorAll('.checkbox-row')) {
      const caption = label.querySelector('span');
      const control = label.querySelector('input, select');
      if (!control || !caption) continue;
      if (control.matches('input[type="checkbox"]')) this._setAttr(control, 'role', 'switch');
      const copy = this._make('span', { 'data-habitat-switch-copy': '' });
      label.appendChild(copy);
      this._move(caption, copy);
      const hint = hints[control.id] ? this._text(hints[control.id]) : label.title;
      if (hint) this._make('small', {}, copy).textContent = hint;
    }
  }

  // A dialog starts fresh even if someone had a draft in Haven's sidebar.
  // Keep that draft, including the template-only announcement flag, for their return.
  _saveAddDraft() {
    const inputs = [...this._dialog.querySelectorAll('input, select')].map(el => [el, el.value, el.checked]);
    const template = window.app?._pendingChannelTemplate;
    const attrs = [];
    for (const [id, attr] of [['new-channel-more', 'open'], ['new-channel-template-del', 'style'],
      ['temp-channel-duration-row', 'style']]) {
      const el = document.getElementById(id);
      if (el) attrs.push([el, attr, el.getAttribute(attr)]);
    }
    return () => {
      for (const [el, value, checked] of inputs) {
        if (el.matches('input[type="checkbox"]')) el.checked = checked;
        else el.value = value;
      }
      for (const [el, attr, value] of attrs) {
        if (value === null) el.removeAttribute(attr);
        else el.setAttribute(attr, value);
      }
      if (window.app) window.app._pendingChannelTemplate = template;
      const picker = document.getElementById('new-channel-template');
      if (picker?.options.length && !picker.value) this._addForms.create.choose('b:chat');
    };
  }

  _selectAddTab(item) {
    if (!item) return;
    this._activeAddForm = item;
    for (const other of Object.values(this._addForms)) {
      const active = other === item;
      other.tab.setAttribute('aria-selected', String(active));
      other.tab.tabIndex = active ? 0 : -1;
      other.form.hidden = !active;
      this._paintAddSubmit(other);
    }
  }

  _paintAddSubmit(item) {
    const waiting = !!this._addRequest;
    item.tab.disabled = waiting && item !== this._activeAddForm && !this._addRequest.dismissed;
    item.form.setAttribute('aria-busy', String(waiting));
    if (waiting && !item.submit.disabled && !item.form.hidden) {
      const width = item.submit.getBoundingClientRect().width;
      if (width) item.submit.style.inlineSize = width + 'px';
    }
    if (!waiting) item.submit.style.inlineSize = '';
    item.submit.setAttribute('aria-busy', String(waiting));
    item.submit.disabled = waiting || (item.kind === 'create' && !item.field.value.trim());
    item.fields.disabled = waiting && !this._addRequest.dismissed;
    let key = item.submitKey || 'join';
    if (waiting) key = this._addRequest.dismissed ? 'waiting' : (this._addRequest.kind === 'join' ? 'joining' : 'creating');
    item.submit.textContent = this._text(key);
  }

  _showAddError(item, message) {
    item.error.textContent = message;
    item.error.hidden = !message;
    const description = [item.hint?.id, message && item.error.id].filter(Boolean).join(' ');
    if (description) item.field.setAttribute('aria-describedby', description);
    else item.field.removeAttribute('aria-describedby');
    if (message) {
      item.field.setAttribute('aria-invalid', 'true');
      item.field.focus();
    } else item.field.removeAttribute('aria-invalid');
  }

  _submitAdd(item) {
    if (this._addRequest) return;
    const value = item.field.value.trim();
    if (!value) return this._showAddError(item, this._text(item.kind === 'join' ? 'needCode' : 'needName'));
    const socket = window.app?.socket;
    if (!socket?.connected) return this._showAddError(item, this._text('connectionLost'));
    this._showAddError(item, '');
    const create = item.kind === 'create';
    const request = { kind: item.kind };
    const app = window.app;
    const done = message => {
      request.cleanup();
      this._addRequest = null;
      for (const other of Object.values(this._addForms)) this._paintAddSubmit(other);
      if (request.dismissed || this._dialog.hidden || item !== this._activeAddForm) return false;
      if (message) this._showAddError(item, message);
      else this._toggleDialog(false);
      return true;
    };
    // channel-created also goes to members added by someone else. A join may
    // rotate its own code, and server-wide invites only send a textual receipt.
    app._habitatAddError = msg => {
      if (request.categoryReceipt && ['Channel not found', "You don't have permission to set categories", 'Failed to set category'].includes(msg)) {
        done();
        return false; // The channel exists; show the category error in Haven's normal toast.
      }
      if (!create && /^Server code accepted: joined \d+ channels?$/.test(msg)) return done();
      const refused = create
        ? /^(Channel name |Failed to create channel|You don't have permission to create channels)/
        : /^(Invalid channel code|This invite link |Guests cannot join channels by code)/;
      if (refused.test(msg) || msg === 'Slow down: too many requests') return done(msg);
      return false;
    };
    const listeners = { disconnect: () => done(this._text('connectionLost')) };
    if (create) {
      const category = this._addOpener?.closest('[data-category]')?.dataset.category;
      listeners['channel-created'] = ch => {
        if (request.categoryReceipt || ch.name !== value || ch.created_by !== app.user.id) return;
        if (category && ch.code) {
          // Haven sends this receipt only to the requesting socket. Manual category edits keep their feedback.
          request.categoryReceipt = `Category set to "${category}"`;
          app._habitatAddToast = data => {
            if (data?.type !== 'success' || data.message !== request.categoryReceipt) return false;
            done();
            return true;
          };
          if (!request.dismissed) this._toggleDialog(false);
          socket.emit('set-channel-category', { code: ch.code, category });
          return;
        }
        done();
      };
    } else {
      // Only the requesting socket gets this receipt, including when a role gate hides the room broadcast.
      listeners['channel-joined'] = () => done();
      listeners.toast = data => {
        if (data?.type === 'success' && /^Invite accepted: joined \d+ channels?$/.test(data.message)) done();
      };
    }
    // The rate limiter can silently drop a repeated request. Keep the draft
    // available and let the member check the channel list before trying again.
    const timer = setTimeout(() => done(this._text('noReply')), 30000);
    request.cleanup = () => {
      clearTimeout(timer);
      delete app._habitatAddError;
      delete app._habitatAddToast;
      for (const [event, handler] of Object.entries(listeners)) socket.off(event, handler);
    };
    this._addRequest = request;
    for (const [event, handler] of Object.entries(listeners)) socket.on(event, handler);
    for (const other of Object.values(this._addForms)) this._paintAddSubmit(other);
    item.nativeButton.click();
  }

  _toggleDialog(open, opener = this._addButton, template = 'b:chat') {
    if (!this._dialog) return;
    if (open && this._dialog.hidden) return this._openAdd(opener, template);
    if (open) return;
    this._dialog.hidden = true;
    this._restoreAddDraft?.();
    this._restoreAddDraft = null;
    if (this._addRequest) this._addRequest.dismissed = true;
    let returnTo = this._addOpener;
    if (returnTo && !document.body.contains(returnTo)) {
      // Creating a channel redraws its category before the receipt closes the dialog.
      const category = returnTo.closest('[data-category]')?.dataset.category;
      const heading = category && Array.from(this._region('channels').querySelectorAll('[data-category]'))
        .find(row => row.dataset.category === category);
      returnTo = heading?.querySelector('[data-habitat-row-action="plus"]') || this._addButton;
    }
    returnTo?.focus();
  }

  // ── Bookkeeping ────────────────────────────────────────────
  // Listen Together shares the available height with the stage.
  // The bar above the player lets each member choose how much room it
  // takes; the choice is kept in this browser.
  _buildMusicResize() {
    const panel = document.getElementById('music-panel');
    const embed = document.getElementById('music-embed-container');
    if (!panel || !embed) return;
    const key = 'habitat_music_height';
    const property = '--hb-music-height';
    const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    this._inlineRestores.push([panel, property, panel.style.getPropertyValue(property), panel.style.getPropertyPriority(property)]);
    const bar = this._make('div', {
      'data-habitat-music-resize': '', role: 'separator', 'aria-orientation': 'horizontal',
      tabindex: '0', 'aria-valuemin': '160', 'aria-label': this._text('musicResize'), title: this._text('musicResize')
    });
    panel.insertBefore(bar, panel.firstChild);
    // The player never takes more than its area can give the stage back.
    const limit = () => Math.max(10 * rem(), (panel.parentElement?.clientHeight || innerHeight) * 0.7);
    const apply = (pixels, save) => {
      const height = Math.round(Math.min(limit(), Math.max(10 * rem(), pixels)));
      panel.style.setProperty(property, `${(height / rem()).toFixed(3)}rem`);
      bar.setAttribute('aria-valuenow', String(height));
      if (save) { try { localStorage.setItem(key, String(height)); } catch { /* private mode */ } }
    };
    let saved = 0;
    try { saved = Number(localStorage.getItem(key)) || 0; } catch { /* private mode */ }
    if (saved) apply(saved, false);
    let drag = null;
    this._on(bar, 'pointerdown', event => {
      if (event.button) return;
      drag = { y: event.clientY, height: embed.getBoundingClientRect().height };
      bar.setPointerCapture?.(event.pointerId);
      bar.setAttribute('data-habitat-dragging', '');
      event.preventDefault();
    });
    this._on(bar, 'pointermove', event => {
      // A drag whose release was never seen (the bar was hidden under the
      // pointer) must not turn later hovering into resizing.
      if (drag && !event.buttons) return end();
      if (drag) apply(drag.height + drag.y - event.clientY, false);
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      bar.removeAttribute('data-habitat-dragging');
      // A drag cut short because the player went away must not save the
      // height of whatever replaced the video.
      if (bar.getClientRects().length) apply(embed.getBoundingClientRect().height, true);
    };
    this._on(bar, 'pointerup', end);
    this._on(bar, 'pointercancel', end);
    this._on(bar, 'lostpointercapture', end);
    this._on(bar, 'keydown', event => {
      const step = event.key === 'ArrowUp' ? 2 : event.key === 'ArrowDown' ? -2 : 0;
      if (!step) return;
      event.preventDefault();
      apply(embed.getBoundingClientRect().height + step * rem(), true);
    });
  }

  _make(tag, attributes = {}, parent = null) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (parent) parent.appendChild(element);
    // Only top-level pieces are tracked: removing one takes its children.
    else this._built.push(element);
    return element;
  }

  _icon(d) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('data-habitat-icon', '');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  }

  _move(element, parent, before, placements = this._placements) {
    placements.push([element, element.parentNode, element.nextSibling]);
    parent.insertBefore(element, before || null);
  }

  _restoreMoves(placements) {
    for (const [element, parent, next] of placements.reverse()) {
      if (parent) parent.insertBefore(element, next?.parentNode === parent ? next : null);
    }
    placements.length = 0;
  }

  _setAttr(element, name, value) {
    if (!element) return;
    this._attrRestores.push([element, name, element.getAttribute(name)]);
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }

  _restoreDesktop() {
    this._stopComposerWatch?.();
    this._stopComposerWatch = null;
    this._dismissCallSoundboard?.();
    this._closePersonalDialog?.();
    this._closeNotifications?.();
    this._closeChannelSettings?.();
    if (this._clearComposerMenu) {
      window.app?._closeComposerMenu?.();
      this._clearComposerMenu?.();
    }
    this._networkObserver?.disconnect();
    this._networkObserver = null;
    this._releasePhoneDrawers?.();
    this._releasePhoneDrawers = null;
    this._stopPhoneSheets?.();
    this._stopPhoneSheets = null;
    this._restoreAddDraft?.();
    this._restoreAddDraft = null;
    this._addRequest?.cleanup();
    this._addRequest = null;
    this._addPermissionObserver?.disconnect();
    this._addTemplateObserver?.disconnect();
    this._addTemplateObserver = this._addPermissionObserver = null;
    this._mode = null;
    this._indicatorObserver?.disconnect();
    this._inviteGate?.disconnect();
    this._inviteGate = null;
    this._directoryObserver?.disconnect();
    this._mediaObserver?.disconnect();
    this._toastSize?.disconnect();
    this._toastSize = this._syncToastClearance = null;
    this._closeStage?.();
    this._closeStage = null;
    this._phoneCall = this._stageDock = this._stageAlone = this._readDmNote = null;
    this._openConnection = this._closeCallConnection = null;
    this._selectList = null;
    this._restorePhoneTabs?.();
    this._restorePhoneTabs = this._prepareAccountRows = this._updateDrawerTabs = null;
    this._badgeObserver?.disconnect();
    this._mentionBadgeObserver?.disconnect();
    this._dmAvatarObserver?.disconnect();
    document.querySelector('[data-habitat-start-dm]')?.remove();
    this._syncJoin = null;
    this._syncStage = null;
    this._voiceFaces?.disconnect();
    const channelList = document.getElementById('channel-list');
    for (const mark of channelList?.querySelectorAll('[data-habitat-camera-mark], [data-habitat-self-live]') || []) mark.remove();
    for (const live of channelList?.querySelectorAll('.cvu-live[data-habitat-live]') || []) live.removeAttribute('data-habitat-live');
    this._voiceCreateObserver?.disconnect();
    this._stopDmProfile?.();
    this._stopDmProfile = this._syncDmPanel = null;
    this._searchSheetObserver?.disconnect();
    this._drawerObserver?.disconnect();
    this._dmHeaderObserver?.disconnect();
    this._callLabelObserver?.disconnect();
    this._titleLabelObserver?.disconnect();
    this._restoreSheetLabels?.();
    this._restoreSheetLabels = null;
    for (const node of document.querySelectorAll('[data-habitat-dm-avatar], [data-habitat-dm-close], [data-habitat-dm-call-mark]')) node.remove();
    for (const row of document.querySelectorAll('[data-habitat-dm-row-call]')) row.removeAttribute('data-habitat-dm-row-call');
    this._stopDmCallClock?.();
    this._stopDmCallClock = this._paintDmCall = this._syncDmHeaders = null;
    for (const name of document.querySelectorAll('[data-habitat-dm-subtitle]')) name.removeAttribute('data-habitat-dm-subtitle');
    this._historyObserver?.disconnect();
    this._restoreDmPrivacy?.();
    this._restoreDmPrivacy = null;
    this._stopDmMemberUpdates?.();
    this._stopDmMemberUpdates = null;
    this._unreadObserver?.disconnect();
    this._historySize?.disconnect();
    for (const label of document.querySelectorAll('#messages .habitat-day-divider')) label.remove();
    this._nameObserver?.disconnect();
    this._joinObserver?.disconnect();
    this._peopleObserver?.disconnect();
    document.getElementById('channel-header-name')?.removeAttribute('data-habitat-voice-title');
    this._voiceObserver?.disconnect();
    this._voiceBrandObserver?.disconnect();
    this._voiceObserver = null;
    this._cardObserver?.disconnect();
    this._signalSync?.(false);
    this._signalSync = null;
    const card = document.getElementById('profile-popup');
    const more = card?.querySelector('[data-habitat-profile-quick] .profile-gear-btn');
    const actions = card?.querySelector('.profile-popup-actions');
    if (more && actions) actions.prepend(more);
    const badgeRow = card?.querySelector('[data-habitat-profile-quick] > .profile-badges');
    if (badgeRow) card.querySelector('#profile-popup-status-slot')?.before(badgeRow);
    for (const extra of card?.querySelectorAll('[data-habitat-voice-tools], [data-habitat-profile-action], [data-habitat-profile-note], [data-habitat-profile-quick]') || []) extra.remove();
    card?.removeAttribute('data-habitat-voice-card');
    if (card) window.app?._positionProfilePopup?.(card);
    document.documentElement.removeAttribute('data-habitat-in-voice');
    document.documentElement.removeAttribute('data-habitat-layout');
    const messageMenu = document.getElementById('message-context-menu');
    if (messageMenu?._restoreHabitatActions) {
      const focused = messageMenu.contains(document.activeElement);
      messageMenu._restoreHabitatActions();
      window.app._focusContextMenu(messageMenu, messageMenu._anchorEl, focused);
    }
    document.documentElement.removeAttribute('data-habitat-layout-desktop');
    for (const [target, type, listener, options] of this._applied) {
      target.removeEventListener(type, listener, options);
    }
    this._applied = [];
    for (let index = this._inlineRestores.length - 1; index >= 0; index--) {
      const [element, property, value, priority] = this._inlineRestores[index];
      if (value) element.style.setProperty(property, value, priority);
      else element.style.removeProperty(property);
    }
    this._inlineRestores = [];
    for (let index = this._attrRestores.length - 1; index >= 0; index--) {
      const [element, name, value] = this._attrRestores[index];
      if (value === null) element.removeAttribute(name);
      else element.setAttribute(name, value);
    }
    this._attrRestores = [];
    // If the language changed while Habitat owned the labels, restore Haven's current translation.
    if (this._composerLabelLocale != null && this._composerLabelLocale !== document.documentElement.lang) {
      const composer = this._region('composer');
      if (composer) window.i18n?.applyDOM(composer);
    }
    this._composerLabelLocale = null;
    this._restoreMoves(this._placements);
    for (const element of this._built) element.remove();
    this._built = [];
    if (this._voiceDirectory) {
      this._voiceDirectory = null;
      window.app?._renderChannels?.();
    }
    this._addForms = this._activeAddForm = this._openAdd = this._addOpener = null;
    this._dialog = null;
    this._addButton = null;
    HavenApi.Layout?.release('HabitatLayout');
    this._blocked = Boolean(
      this._engaged && HavenApi.Layout?.owner && HavenApi.Layout.owner !== 'HabitatLayout'
    );
  }
}

// Only built-in menu decorations use this lookup. Member names, messages and reaction choices keep their text.
HabitatLayout.PHONE_MENU_MARKS = Object.freeze({
  '✅': 'check-circle', '☑': 'check', '🔔': 'bell', '🔕': 'bell-off', '🔗': 'link', '🎙': 'mic', '📴': 'hangup',
  '🙈': 'eye-off', '✏': 'edit', '📁': 'folder', '📋': 'clipboard', '📦': 'box', '⬆': 'arrow-up', '👥': 'members',
  '🏷': 'tag', '⚙': 'gear', '👑': 'crown', '🤖': 'bot', '🔀': 'shuffle', '🚪': 'logout', '🗑': 'trash',
  '↩': 'reply', '💬': 'forum', '😀': 'emoji', '📌': 'pin', '🧵': 'thread', '🛡': 'shield', '🎭': 'members',
  '📣': 'megaphone', '📢': 'megaphone', '🔞': 'warning', '🔍': 'search', '💾': 'download', '📨': 'envelope',
  '👤': 'user', '🏅': 'star', '➕': 'plus', '⌛': 'clock', '⚠': 'warning', '👢': 'logout', '⏳': 'clock',
  '⛔': 'ban', '🖥': 'screen', '🔊': 'voice', '🔇': 'voice-off', '🎵': 'music', '🖼': 'image', '🔒': 'lock',
  '🗂': 'folder', '👍': 'poll', '📝': 'edit', '🎟': 'key', '🐢': 'clock', '👋': 'user', '🎚': 'sliders',
  '⏱': 'stopwatch', '💤': 'clock', '🔓': 'unlock', '🔑': 'key', '@': 'at'
});

// Where a profile counts as opened from a call: the people under a voice room
// in the sidebar, Haven's voice roster (which the call stage and the DM call
// band hold), and the camera and screen tiles on the stage.
HabitatLayout.VOICE_PROFILE_OPENERS = '.channel-voice-user, .voice-user-item, #voice-users, [data-habitat-call-stage], .webcam-tile, .screen-share-tile';

HabitatLayout.TEXT = Object.freeze({
  en: Object.freeze({
    panelJump: 'Jump',
    searchFilter_from: 'Sender',
    searchFilter_in: 'Channel',
    searchFilter_has: 'Link, file, image, video or audio',
    searchFilter_tag: 'Attachment tag',
    searchFilter_before: 'Before date',
    searchFilter_after: 'From date',
    searchFilter_during: 'On date',
    searchFilter_pinned: 'Pinned messages',
    searchFilter_mentions: 'Mentions and replies',
    searchPlaceholder: 'Search',
    channelIntegrations: 'Integrations',
    channelBack: 'Back',
    channelUnsaved: 'You have unsaved changes',
    channelSave: 'Save',
    channelReset: 'Reset',
    channelPosting: 'Messages and media',
    channelVoiceOptions: 'Voice settings',
    channelSeconds: 'Seconds',
    channelSlowStops: 'Off,5s,10s,15s,30s,1m,2m,5m,10m,15m,30m,1h',
    channelPrivate: 'Private channel',
    channelAddOverride: 'Add member override',
    channelAdvanced: 'Advanced permissions', channelRolesMembers: 'Roles/Members', channelRolesGroup: 'Roles', channelMembersGroup: 'Members', channelRoleHint: 'What this role allows across the server. To change it in this channel, choose a member who holds the role.', channelOther: 'Other', channelRolesHint: 'Give members a role in this channel only.', channelGateHint: 'Open the channel only to members with the chosen roles.', channelDefaultRoleHint: 'Members who join this channel receive this role.',
    channelDeny: 'Deny',
    channelInherit: 'Use role default',
    channelAllow: 'Allow',
    channelDelete: 'Delete channel',
    channelOverview: 'Overview', channelPermissions: 'Permissions', channelInvites: 'Invites', channelOverrides: 'Member overrides', channelWebhooksFailed: 'Webhooks couldn’t load.',
    sheetPins: 'Pins', channelSettings: 'Channel settings',
    clearSearch: 'Clear search',
    searchResultOne: '{n} Result',
    searchResultMany: '{n} Results',
    inboxTitle: 'Inbox',
    noChannelThreads: 'No threads in this channel yet.',
    activeThreads: 'Active threads',
    otherThreads: 'Other threads',
    switcherPrompt: 'Where would you like to go?',
    switcherTip: 'PROTIP: Start searches with # for channels or @ for people.',
    swipePanels: 'Swipe to open panels',
    watchStream: 'Watch stream', liveStream: 'LIVE', showParticipants: 'Show participants',
    stageFullscreen: 'Full screen', exitStageFullscreen: 'Exit full screen', cameraOn: 'Camera on',
    create: 'Create', joinCode: 'Join with a code', join: 'Join', cancel: 'Cancel', advanced: 'Advanced',
    textChannel: 'Text channel', voiceRoom: 'Voice room', textHint: 'Messages, files and threads',
    voiceHint: 'Talk, camera and screen share', channelKind: 'Channel kind', channelName: 'Channel name',
    channelCode: 'Channel code', joinHint: 'Ask a member for the code of the channel you want to join.',
    messagesHint: 'Allow members to send messages.', uploadsHint: 'Allow files and images.',
    callsHint: 'Allow members to join a call.', slowHint: 'Minimum time between messages.',
    expiryHours: 'Expiry in hours', temporaryHint: 'Expires after the time you choose.', waiting: 'Waiting for the server…',
    privateHint: 'Only invited members can join.', template: 'Template', channelTopic: 'Topic',
    createRoom: 'Create room', joining: 'Joining…', creating: 'Creating…',
    noReply: 'No reply yet. Check the channel list before trying again.',
    needCode: 'Enter a channel code.', needName: 'Enter a channel name.',
    connectionLost: 'Connection lost. Reconnect to check the channel and try again.',
    menu: 'Server menu', add: 'Add a channel', close: 'Close', accountMenu: 'Account menu', editProfile: 'Edit profile',
    markServerRead: 'Mark all as read', hideMuted: 'Hide muted channels',
    serverActions: 'Server list actions', serverSettings: 'Server settings', createChannel: 'Create channel',
    // Habitat fork: these labels distinguish account notification limits from device preferences.
    notificationServerLevel: 'Server notification settings',
    notificationMuteServer: 'Mute server',
    notificationAllMessages: 'All messages',
    notificationDmDefault: 'Use DM settings',
    notificationSuppressRoles: 'Suppress all role @mentions',
    notificationOverrides: 'Notification overrides',
    notificationAddChannel: 'Add channel',
    notificationLevel: 'Message notifications',
    notificationInherit: 'Use server default',
    notificationDeviceDefault: 'Use device settings',
    notificationMentions: 'Only @mentions',
    notificationNothing: 'Nothing',
    notificationDmHint: 'Direct messages follow your DM settings.',
    notificationDevice: 'On this device',
    notificationAll: 'Notify for all messages',
    notificationRoles: 'Notify for role mentions',
    notificationPush: 'Mobile push notifications',
    notificationMutedChannels: 'Muted channels',
    notifications: 'Notification settings', editChannel: 'Edit Channel', topic: 'Set or edit topic', rotate: 'Rotate channel code',
    joinRoom: 'Join voice', moveMember: 'Move to voice channel…', permissions: 'Roles & permissions', speaking: 'Speaking', voiceRooms: 'Voice channels', emptyVoice: 'No voice channels yet.', addVoice: 'Create a voice channel',
    callActions: 'More call actions', voiceSettings: 'Voice settings', soundboard: 'Soundboard', listenTogether: 'Listen together',
    participant: 'Participant', enlargePerson: 'Enlarge tile for {name}', enlargeCamera: 'Enlarge camera for {name}',
    enlargeScreen: 'Enlarge screen for {name}', popCamera: 'Pop out camera for {name}', popScreen: 'Pop out screen for {name}',
    returnCamera: 'Return camera for {name}', returnScreen: 'Return screen for {name}', minimizeStreams: 'Minimize streams',
    showGrid: 'Return to grid', closeCameras: 'Close cameras', closeStreams: 'Close streams',
    callRinging: 'Ringing…', callLive: 'In call', callInProgress: 'Call in progress', callTime: 'Call duration', callResize: 'Resize the call',
    callView: 'Call view', find: 'Find a conversation', messages: 'Messages',
    findOrStart: 'Find or start a conversation', newConversation: 'New direct message', closeConversation: 'Hide conversation',
    silentMessageHint: 'Send without notifications.', burnAfterReadHint: 'Delete after viewing in a DM.', officialMessageHint: 'Post under your role.',
    markUnread: 'Mark as unread', reactionThumbsUp: 'thumbs up', reactionThumbsDown: 'thumbs down', reactionJoy: 'face with tears of joy', reactionHeart: 'red heart',
    reactionFire: 'fire', reactionHundred: 'hundred points', reactionSurprise: 'face with open mouth', reactionSad: 'crying face',
    silentMessage: 'Silent message', burnAfterRead: 'Burn after read', officialMessage: 'Official message',
    attachFile: 'Attach a file', addTool: 'Add', expressions: 'Emoji, GIFs and stickers', slowModeOn: 'Slow mode is on', slowModeWait: 'Slow mode · {time}', charsLeft: '{count} characters left', charsOver: '{count} characters over the limit',
    emojiMatching: 'Emoji matching :{query}',
    favoritesHintTouch: 'Press and hold an emoji to keep it here.',
    aboutMe: 'About Me',
    messageProfile: 'Message @{name}',
    editProfileNote: 'Edit note',
    profilePreview: 'Profile preview',
    customStatusTitle: "Set a custom status",
    customStatusField: "Custom status",
    presenceField: "Status",
    shortcutsTitle: "Keyboard shortcuts",
    keysNavigate: "Navigation",
    keysSwitch: "Find a conversation",
    keysSearch: "Search in the current channel",
    keysChannels: "Previous or next channel",
    keysUnread: "Previous or next unread channel",
    keysRead: "Mark all conversations as read",
    keysEscape: "Dismiss the front surface first, then close the thread or jump to the latest message",
    keysHistory: "With a message focused",
    keysMove: "Previous or next message",
    keysActions: "Open message actions",
    keysEdit: "Edit your message",
    keysReply: "Reply to the message",
    keysDelete: "Ask to delete the message",
    keysComposer: "Return to the message field",
    statusDndHint: 'Mute notification sounds and pop-ups.',
    statusInvisibleHint: 'Appear offline in the member list.',
    noteHeading: 'Note', noteHint: 'This note is kept in this browser only (500 characters maximum).',
    addReaction: 'Add Reaction', createThread: 'Create Thread',
    fullProfile: 'View full profile', dmOptions: 'Conversation options, {name}',
    tools: 'Channel actions', channelOptions: 'Channel options, {name}', copyMessageText: 'Copy text', showSearchResults: 'Show search results',
    videoCall: 'Video call', videoCallAsk: 'Start a video call with this person?',
    noDM: 'You have no direct conversations yet.',
    noChannels: 'There are no channels in your list yet.',
    networkOffline: 'You’re offline. Check your network connection.',
    networkReconnecting: 'Connection lost. Reconnecting…',
    networkLost: 'The connection to the server was lost.',
    emptyThreads: 'There are no threads in this channel yet.',
    viewMessages: 'View messages', editSearch: 'Edit search',
    callAsk: 'Start a call with this person?', callLeaves: 'You will leave the call you are in.',
    roomEmpty: 'No one is here yet. Be the first in.', roomOne: '1 person is here', roomMany: '{n} people are here',
    dmMemberOne: '1 member', dmMemberMany: '{n} members',
    channelWelcome: 'Welcome to #{name}!', channelStart: 'This is the start of the #{name} channel.',
    dmStart: 'This is the beginning of your direct message history with {name}.',
    olderMessages: 'You’re viewing older messages', jumpPresent: 'Jump to present',
    oneUnread: '1 new message', manyUnread: '{n} new messages', markRead: 'Mark as read',
    volume: 'User volume', mute: 'Mute', unmute: 'Unmute', muteMic: 'Mute', unmuteMic: 'Unmute', connection: 'Connection details',
    good: 'Connection is good', fair: 'Connection is unsteady', poor: 'Connection is poor',
    people: 'Connected to', alone: 'No one else here yet', serverPing: 'Server ping', voicePing: 'Voice delay',
    loss: 'Packet loss', jitter: 'Jitter', route: 'Route', server: 'Server',
    direct: 'Direct', relay: 'Relay server', mixed: 'Partly through a relay server',
    sideBySide: 'Show every shared screen together',
    tabServers: 'Servers', tabMentions: 'Mentions', tabYou: 'You', drawerNavigation: 'Drawer navigation',
    returnToCall: 'Return to call in {name}',
    showUserProfile: 'Show user profile', hideUserProfile: 'Hide user profile',
    mutualServers: 'Mutual servers', profileFailed: 'Could not load this profile.',
    showMemberList: 'Show member list', hideMemberList: 'Hide member list',
    musicResize: 'Resize the player',
    aloneTitle: 'You are the first one here', aloneHint: 'People appear here as they join.', invite: 'Invite people',
    upload: 'Upload', download: 'Download', video: 'Picture you send',
    limitBandwidth: 'held back by the connection', limitCpu: 'held back by this computer',
    sfu: 'Through the Habitat server', hardware: 'hardware', software: 'software'
  }),
  tr: Object.freeze({
    panelJump: 'Mesaja git',
    searchFilter_from: 'Gönderen',
    searchFilter_in: 'Kanal',
    searchFilter_has: 'Bağlantı, dosya, resim, video veya ses',
    searchFilter_tag: 'Dosya etiketi',
    searchFilter_before: 'Bu tarihten önce',
    searchFilter_after: 'Bu tarihten itibaren',
    searchFilter_during: 'Bu tarihte',
    searchFilter_pinned: 'Sabitlenen mesajlar',
    searchFilter_mentions: 'Etiketler ve yanıtlar',
    searchPlaceholder: 'Ara',
    channelIntegrations: 'Entegrasyonlar',
    channelBack: 'Geri',
    channelUnsaved: 'Kaydedilmemiş değişiklikler var',
    channelSave: 'Kaydet',
    channelReset: 'Sıfırla',
    channelPosting: 'Mesajlar ve medya',
    channelVoiceOptions: 'Ses ayarları',
    channelSeconds: 'Saniye',
    channelSlowStops: 'Kapalı,5sn,10sn,15sn,30sn,1dk,2dk,5dk,10dk,15dk,30dk,1sa',
    channelPrivate: 'Özel kanal',
    channelAddOverride: 'Üyeye özel izin ekle',
    channelAdvanced: 'Gelişmiş izinler', channelRolesMembers: 'Roller/Üyeler', channelRolesGroup: 'Roller', channelMembersGroup: 'Üyeler', channelRoleHint: 'Bu rolün sunucu genelinde verdiği izinler. Bu kanalda değiştirmek için rolü taşıyan bir üye seç.', channelOther: 'Diğer', channelRolesHint: 'Üyelere yalnızca bu kanalda geçerli bir rol ver.', channelGateHint: 'Kanalı yalnızca seçilen rollere sahip üyelere aç.', channelDefaultRoleHint: 'Kanala katılan üyeler bu rolü otomatik alır.',
    channelDeny: 'Reddet',
    channelInherit: 'Rol varsayılanını kullan',
    channelAllow: 'İzin ver',
    channelDelete: 'Kanalı sil',
    channelOverview: 'Genel bakış', channelPermissions: 'İzinler', channelInvites: 'Davetler', channelOverrides: 'Üyeye özel izinler', channelWebhooksFailed: 'Webhook’lar yüklenemedi.',
    sheetPins: 'Sabitler', channelSettings: 'Kanal ayarları',
    clearSearch: 'Aramayı temizle',
    searchResultOne: '{n} sonuç',
    searchResultMany: '{n} sonuç',
    inboxTitle: 'Gelen kutusu',
    noChannelThreads: 'Bu kanalda henüz alt başlık yok.',
    activeThreads: 'Etkin alt başlıklar',
    otherThreads: 'Diğer alt başlıklar',
    switcherPrompt: 'Nereye gitmek istersin?',
    switcherTip: 'İPUCU: Kanallar için #, kullanıcılar için @ ile başla.',
    swipePanels: 'Kaydırarak panelleri aç',
    watchStream: 'Yayını izle', liveStream: 'CANLI', showParticipants: 'Katılımcıları göster',
    stageFullscreen: 'Tam ekran', exitStageFullscreen: 'Tam ekrandan çık', cameraOn: 'Kamera açık',
    create: 'Oluştur', joinCode: 'Kodla katıl', join: 'Katıl', cancel: 'İptal', advanced: 'Gelişmiş',
    textChannel: 'Metin kanalı', voiceRoom: 'Sesli kanal', textHint: 'Mesajlar, dosyalar ve alt başlıklar',
    voiceHint: 'Sesli sohbet, kamera ve ekran paylaşımı', channelKind: 'Kanal türü', channelName: 'Kanal adı',
    channelCode: 'Kanal kodu', joinHint: 'Katılmak istediğin kanalın kodunu bir üyeden iste.',
    messagesHint: 'Üyelerin mesaj göndermesine izin ver.', uploadsHint: 'Dosya ve görsel yüklemeye izin ver.',
    callsHint: 'Üyelerin sesli sohbete katılmasına izin ver.', slowHint: 'İki mesaj arasında geçmesi gereken en kısa süre.',
    expiryHours: 'Geçerlilik süresi (saat)', temporaryHint: 'Seçtiğin süre dolunca kanal silinir.', waiting: 'Sunucudan yanıt bekleniyor…',
    privateHint: 'Yalnızca davet edilen üyeler katılabilir.', template: 'Şablon', channelTopic: 'Kanal konusu',
    createRoom: 'Sesli kanal oluştur', joining: 'Katılınıyor…', creating: 'Oluşturuluyor…',
    noReply: 'Henüz yanıt gelmedi. Tekrar denemeden önce kanal listesini kontrol et.',
    needCode: 'Bir kanal kodu gir.', needName: 'Bir kanal adı gir.',
    connectionLost: 'Bağlantı kesildi. Yeniden bağlan, kanalı kontrol et ve tekrar dene.',
    menu: 'Sunucu menüsü', add: 'Kanal ekle', close: 'Kapat', accountMenu: 'Hesap menüsü', editProfile: 'Profili düzenle',
    markServerRead: 'Okundu olarak işaretle', hideMuted: 'Sessize alınan kanalları gizle',
    serverActions: 'Sunucu listesi işlemleri', serverSettings: 'Sunucu ayarları', createChannel: 'Kanal oluştur',
    // Habitat fork: these labels distinguish account notification limits from device preferences.
    notificationServerLevel: 'Sunucu bildirim ayarları',
    notificationMuteServer: 'Sunucuyu sessize al',
    notificationAllMessages: 'Tüm mesajlar',
    notificationDmDefault: 'Özel mesaj ayarlarını kullan',
    notificationSuppressRoles: 'Tüm rol @bahsetmelerini bastır',
    notificationOverrides: 'Bildirim geçersiz kılmaları',
    notificationAddChannel: 'Kanal ekle',
    notificationLevel: 'Mesaj bildirimleri',
    notificationInherit: 'Sunucu varsayılanını kullan',
    notificationDeviceDefault: 'Cihaz ayarlarını kullan',
    notificationMentions: 'Yalnızca @bahsetmeler',
    notificationNothing: 'Hiçbiri',
    notificationDmHint: 'Özel mesajlarda özel mesaj bildirim ayarların geçerlidir.',
    notificationDevice: 'Bu cihazda',
    notificationAll: 'Tüm mesajlar için bildirim al',
    notificationRoles: 'Rolün etiketlendiğinde bildirim al',
    notificationPush: 'Mobil anlık bildirimler',
    notificationMutedChannels: 'Sessize alınan kanallar',
    notifications: 'Bildirim ayarları', editChannel: 'Kanalı düzenle', topic: 'Kanal konusunu belirle veya düzenle', rotate: 'Kanal kodunu yenile',
    joinRoom: 'Sesli sohbete katıl', moveMember: 'Sesli kanala taşı…', permissions: 'Roller ve izinler', speaking: 'Konuşuyor', voiceRooms: 'Sesli kanallar', emptyVoice: 'Henüz sesli kanal yok.', addVoice: 'Sesli kanal oluştur',
    callActions: 'Diğer arama seçenekleri', voiceSettings: 'Ses ayarları', soundboard: 'Ses panosu', listenTogether: 'Birlikte dinle',
    participant: 'Katılımcı', enlargePerson: 'Katılımcı kutusunu büyüt ({name})', enlargeCamera: 'Kamera görüntüsünü büyüt ({name})',
    enlargeScreen: 'Paylaşılan ekranı büyüt ({name})', popCamera: 'Kamerayı ayrı pencerede aç ({name})', popScreen: 'Paylaşılan ekranı ayrı pencerede aç ({name})',
    returnCamera: 'Kamerayı arama penceresine geri al ({name})', returnScreen: 'Paylaşılan ekranı arama penceresine geri al ({name})', minimizeStreams: 'Yayınları küçült',
    showGrid: 'Izgara görünümüne dön', closeCameras: 'Kameraları kapat', closeStreams: 'Yayınları kapat',
    callRinging: 'Çalıyor…', callLive: 'Aramada', callInProgress: 'Arama sürüyor', callTime: 'Arama süresi', callResize: 'Arama alanını boyutlandır',
    callView: 'Arama ekranı', find: 'Sohbet bul', messages: 'Mesajlar',
    findOrStart: 'Sohbet bul veya başlat', newConversation: 'Yeni özel mesaj', closeConversation: 'Sohbeti gizle',
    tabServers: 'Sunucular', tabMentions: 'Etiketler', tabYou: 'Sen', drawerNavigation: 'Gezinme menüsü',
    returnToCall: 'Aramaya dön: {name}',
    silentMessageHint: 'Bildirim göndermeden ilet.', burnAfterReadHint: 'Özel mesaj görülünce silinir.', officialMessageHint: 'Rolün adına gönder.',
    markUnread: 'Okunmadı olarak işaretle', reactionThumbsUp: 'başparmak yukarı', reactionThumbsDown: 'başparmak aşağı', reactionJoy: 'sevinç gözyaşları döken yüz', reactionHeart: 'kırmızı kalp',
    reactionFire: 'ateş', reactionHundred: 'yüz puan', reactionSurprise: 'ağzı açık yüz', reactionSad: 'ağlayan yüz',
    silentMessage: 'Sessiz mesaj', burnAfterRead: 'Okunduktan sonra sil', officialMessage: 'Resmî mesaj',
    attachFile: 'Dosya ekle', addTool: 'Ekle', expressions: 'Emoji, GIF ve çıkartmalar', slowModeOn: 'Yavaş mod açık', slowModeWait: 'Yavaş mod · {time}', charsLeft: '{count} karakter kaldı', charsOver: 'Sınırın {count} karakter üzerinde',
    emojiMatching: ':{query} ile eşleşen emojiler',
    favoritesHintTouch: 'Bir emojiyi burada saklamak için üzerine basılı tut.',
    aboutMe: 'Hakkımda',
    messageProfile: '@{name} ile mesajlaş',
    editProfileNote: 'Notu düzenle',
    profilePreview: 'Profil önizlemesi',
    customStatusTitle: "Özel durum belirle",
    customStatusField: "Özel durum",
    presenceField: "Durum",
    shortcutsTitle: "Klavye kısayolları",
    keysNavigate: "Gezinme",
    keysSwitch: "Sohbet bul",
    keysSearch: "Bu kanalda ara",
    keysChannels: "Önceki veya sonraki kanala geç",
    keysUnread: "Okunmamış önceki veya sonraki kanala geç",
    keysRead: "Tüm sohbetleri okundu olarak işaretle",
    keysEscape: "Önce açık menüyü veya paneli kapat. Ardından alt başlığı kapat veya en son mesaja git.",
    keysHistory: "Bir mesaj odaktayken",
    keysMove: "Önceki veya sonraki mesaja geç",
    keysActions: "Mesaj işlemlerini aç",
    keysEdit: "Mesajını düzenle",
    keysReply: "Mesajı yanıtla",
    keysDelete: "Mesajı silmek için onay iste",
    keysComposer: "Mesaj alanına dön",
    statusDndHint: 'Bildirim sesleri ve açılır bildirimler kapanır.',
    statusInvisibleHint: 'Üye listesinde çevrimdışı görünürsün.',
    noteHeading: 'Not', noteHint: 'Bu not yalnızca bu tarayıcıda saklanır (en fazla 500 karakter).',
    addReaction: 'Tepki ekle', createThread: 'Alt başlık oluştur',
    fullProfile: 'Tam profili gör', dmOptions: '{name} sohbetinin seçenekleri',
    tools: 'Kanal işlemleri', channelOptions: '{name} kanalının seçenekleri', copyMessageText: 'Metni kopyala', showSearchResults: 'Arama sonuçlarını göster',
    videoCall: 'Görüntülü ara', videoCallAsk: 'Bu kişiyi görüntülü aramak istiyor musun?',
    noDM: 'Henüz özel sohbetin yok.',
    noChannels: 'Listende henüz kanal yok.',
    networkOffline: 'Çevrimdışısın. İnternet bağlantını kontrol et.',
    networkReconnecting: 'Bağlantı kesildi. Yeniden bağlanılıyor…',
    networkLost: 'Sunucuyla bağlantı kesildi.',
    emptyThreads: 'Bu kanalda henüz alt başlık yok.',
    viewMessages: 'Mesajları gör', editSearch: 'Aramayı düzenle',
    callAsk: 'Bu kişiyi aramak istiyor musun?', callLeaves: 'Şu anki aramadan ayrılacaksın.',
    roomEmpty: 'Henüz kimse yok. İlk sen katıl.', roomOne: 'Burada 1 kişi var', roomMany: 'Burada {n} kişi var',
    dmMemberOne: '1 üye', dmMemberMany: '{n} üye',
    channelWelcome: '#{name} kanalına hoş geldin!', channelStart: 'Burası #{name} kanalının başlangıcı.',
    dmStart: '{name} ile özel mesaj geçmişin burada başlıyor.',
    olderMessages: 'Eski mesajlara bakıyorsun', jumpPresent: 'En yeni mesajlara git',
    oneUnread: '1 yeni mesaj', manyUnread: '{n} yeni mesaj', markRead: 'Okundu olarak işaretle',
    volume: 'Kullanıcı ses düzeyi', mute: 'Sustur', unmute: 'Susturmayı kaldır', muteMic: 'Mikrofonu kapat', unmuteMic: 'Mikrofonu aç', connection: 'Bağlantı ayrıntıları',
    good: 'Bağlantı iyi', fair: 'Bağlantı dalgalı', poor: 'Bağlantı zayıf',
    people: 'Bağlı kişiler', alone: 'Henüz başka kimse yok', serverPing: 'Sunucu gecikmesi', voicePing: 'Ses gecikmesi',
    loss: 'Paket kaybı', jitter: 'Gecikme dalgalanması', route: 'Bağlantı yolu', server: 'Sunucu',
    direct: 'Doğrudan', relay: 'Aktarma sunucusu', mixed: 'Kısmen aktarma sunucusu üzerinden',
    sideBySide: 'Paylaşılan tüm ekranları bir arada göster',
    showUserProfile: 'Kullanıcı profilini göster', hideUserProfile: 'Kullanıcı profilini gizle',
    mutualServers: 'Ortak sunucular', profileFailed: 'Profil yüklenemedi.',
    showMemberList: 'Üye listesini göster', hideMemberList: 'Üye listesini gizle',
    musicResize: 'Oynatıcının boyutunu değiştir',
    aloneTitle: 'İlk gelen sensin', aloneHint: 'Katılanları burada göreceksin.', invite: 'Davet et',
    upload: 'Yükleme hızı', download: 'İndirme hızı', video: 'Gönderdiğin görüntü',
    limitBandwidth: 'bağlantı hızıyla sınırlı', limitCpu: 'bilgisayarın işlem gücüyle sınırlı',
    sfu: 'Habitat sunucusu üzerinden', hardware: 'donanım', software: 'yazılım'
  })
});

// Cosmetic rules sit in :where() so any theme can restyle them; rules the
// layout needs in order to work at all keep their weight.
HabitatLayout.CSS = `
/* Written per touchmove on the moving drawers and the scrim (_phoneDrawerGestures).
   Not inherited, so their rows are not restyled with every frame. */
@property --hb-drag { syntax: '<length>'; inherits: false; initial-value: 0px; }
@property --hb-drag-ratio { syntax: '<number>'; inherits: false; initial-value: 0; }
:where(:root) {
  --hb-text-xs: .75rem;
  --hb-text-sm: .875rem;
  --hb-text-md: 1rem;
  --hb-text-lg: 1.125rem;
  --hb-text-xl: 1.5rem;
  --hb-text-2xl: 2rem;
  --hb-text-display: clamp(1.625rem, 3vw, 2.25rem);
  --hb-stage-gap: .5rem;
  --hb-stage-pad: .75rem;
  --hb-stage-surface: var(--bg-tertiary);
  --radius: .5rem;
  --radius-sm: .375rem;
  --hb-ease: cubic-bezier(.2, .8, .2, 1);
  --hb-fast: .12s;
  --hb-base: .18s;
  --hb-radius-lg: .75rem;
  --hb-radius-xl: 1.25rem;
  --hb-radius-pill: 62.5rem;
  --hb-shadow-ink: rgba(0, 0, 0, .5);
  --hb-elev-raised: 0 .25rem .75rem color-mix(in srgb, var(--hb-shadow-ink) 50%, transparent);
  --hb-elev-popover: 0 .75rem 2rem var(--hb-shadow-ink);
  --hb-elev-dialog: 0 1.5rem 4rem var(--hb-shadow-ink);
  --hb-ring-hairline: inset 0 0 0 .0625rem color-mix(in srgb, var(--text-primary) 7%, transparent);
  --hb-ring-speaking: inset 0 0 0 .125rem var(--success);
  --hb-scrim: rgba(0, 0, 0, .6);
  --hb-media-surface: #0b0c0f;
  --hb-media-plate: rgba(8, 9, 12, .78);
  --hb-media-plate-hover: rgba(40, 44, 50, .92);
  --hb-on-media: #fff;
  --hb-on-media-fill: rgba(255, 255, 255, .12);
}

html[data-habitat-layout] [data-habitat-icon] {
  width: 1.25rem;
  height: 1.25rem;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* ── Motion ──
   Opacity, translate, scale and rotate only. Haven's reduce-motion
   switch takes these to zero along with everything else. */
@keyframes habitat-layout-fade {
  from { opacity: 0; }
}
@keyframes habitat-layout-drop {
  from { opacity: 0; translate: 0 -0.25rem; }
}
@keyframes habitat-layout-pop {
  from { opacity: 0; scale: .96; }
}
[data-habitat-tool-caption] { display: none; }
html[data-habitat-layout] #messages .msg-toolbar-overflow { display: none; }
html[data-habitat-layout] #messages [data-habitat-full-more] { display: flex; }
[data-habitat-quick-react] {
  display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: .25rem;
}
html[data-habitat-layout] [data-habitat-menu]:not([hidden]) {
  animation: habitat-layout-drop var(--hb-fast) var(--hb-ease);
}
html[data-habitat-layout] [data-habitat-menu-button] > [data-habitat-icon] {
  transition: rotate var(--hb-base) var(--hb-ease);
}
html[data-habitat-layout] [data-habitat-menu-button][aria-expanded="true"] > [data-habitat-icon] {
  rotate: 180deg;
}
html[data-habitat-layout] :where([data-habitat-menu] button, [data-habitat-tools] > button,
  [data-habitat-menu-button], [data-habitat-add-button], [data-habitat-dialog-close]) {
  transition: scale var(--hb-fast) var(--hb-ease);
}
[data-habitat-dialog]:not([hidden]) {
  animation: habitat-layout-fade var(--hb-base) var(--hb-ease);
}
[data-habitat-dialog]:not([hidden]) > [data-habitat-dialog-panel] {
  animation: habitat-layout-pop var(--hb-base) var(--hb-ease);
}

/* ── Server rail ── */
html[data-habitat-layout-desktop="1"] :where([data-haven-region="server-rail"]) {
  width: 4.5rem;
  min-width: 4.5rem;
  padding: 0.75rem 0;
  gap: 0.5rem;
}
html[data-habitat-layout-desktop="1"] :where([data-haven-region="server-rail"] .server-icon) {
  width: 3rem;
  height: 3rem;
}

/* ── Server name header and its menu ── */
html[data-habitat-layout] [data-habitat-header] {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  box-sizing: border-box;
  height: 3rem;
  min-height: 3rem;
  padding: 0 0.5rem 0 1rem;
  border-bottom: 1px solid var(--border);
  overflow: visible;
}
html[data-habitat-layout] [data-habitat-header] > :where(.brand) {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding-inline-end: 2rem;
}
html[data-habitat-layout] :where([data-habitat-header] .brand-text) {
  font-family: var(--font-main);
  font-size: var(--hb-text-md);
  font-weight: 600;
  letter-spacing: -0.01em;
  text-transform: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
html[data-habitat-layout] :where([data-habitat-menu-button]),
html[data-habitat-layout] :where([data-habitat-add-button]),
html[data-habitat-layout] :where([data-habitat-dialog-close]) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
html[data-habitat-layout] :where([data-habitat-menu-button], [data-habitat-add-button], [data-habitat-dialog-close]):hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
html[data-habitat-layout] :where([data-habitat-add-button]) {
  width: 1.5rem;
  height: 1.5rem;
}
html[data-habitat-layout] :where([data-habitat-add-button]) [data-habitat-icon] {
  width: 1rem;
  height: 1rem;
}
/* Stretch the native button's hit area across the brand. The drawer close
   button has its own higher stacking order. */
/* The chevron belongs to the server's name: it sits on the name's line at
   the end of the row, not halfway up the banner above it. */
html[data-habitat-layout] [data-habitat-menu-button] {
  position: absolute; inset: 0; width: 100%; height: 100%; justify-content: end; align-items: end;
  padding-inline: .75rem; padding-block-end: 1rem;
  background: transparent;
}
html[data-habitat-layout] [data-habitat-menu-button] > [data-habitat-icon] { width: 1rem; height: 1rem; }
html[data-habitat-layout] [data-habitat-menu] {
  position: absolute;
  z-index: 60;
  top: calc(100% + 0.25rem);
  left: 0.5rem;
  right: 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding: 0.25rem;
  border: 1px solid var(--border-light);
  border-radius: var(--radius);
  background: var(--bg-card);
  box-shadow: var(--hb-elev-popover);
}
html[data-habitat-layout] [data-habitat-menu][hidden] {
  display: none;
}
html[data-habitat-layout] [data-habitat-menu] [data-haven-region="sidebar-actions"] {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding: 0;
  border: 0;
  background: transparent;
}
html[data-habitat-layout] [data-habitat-menu] [data-haven-region="sidebar-actions"] > span {
  display: none;
}
html[data-habitat-layout] [data-habitat-menu] button {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 0.75rem;
  width: 100%;
  min-height: 2.25rem;
  margin: 0;
  padding: 0 0.75rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: 500 0.875rem var(--font-main);
  text-align: left;
  cursor: pointer;
}
html[data-habitat-layout] [data-habitat-menu] button::after {
  content: attr(data-habitat-label);
  min-width: 0; overflow-wrap: anywhere; white-space: normal;
}
/* Haven gates its original invite panel. In the menu its button uses the layout's label. */
html[data-habitat-layout][data-habitat-invite="gated"] [data-habitat-menu] > #right-btn-invite-popout,
[data-habitat-menu] > #right-btn-invite-popout > span[data-i18n] { display: none; }
#sidebar-invite-panel[data-habitat-emptied] { padding: 0; border: 0; }
html[data-habitat-layout] :is([data-habitat-menu="rail"], [data-habitat-menu="call"]) {
  position: fixed; right: auto; width: min(14rem, 95vw); max-height: 90dvh; overflow: auto; z-index: 100001;
}
html[data-habitat-layout] [data-habitat-menu="call"] { width: min(17rem, 95vw); }
html[data-habitat-layout] [data-haven-region="account"] { position: relative; }
html[data-habitat-layout] [data-habitat-menu="account"] { top: auto; bottom: 100%; }
html[data-habitat-layout] :is(#mobile-srv-add-btn, #mobile-server-add-btn, #mobile-settings-btn),
html[data-habitat-layout] [data-habitat-menu] button[hidden] { display: none; }
html[data-habitat-layout] [data-habitat-menu] button:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
html[data-habitat-layout] [data-habitat-menu] #logout-btn {
  color: var(--danger);
}

/* Grafit supplies the date treatment when it is active. */
.habitat-day-divider { display: none; }

/* ── Channel list ── */
/* Haven writes display inline. Its permission-checked shortcut lives behind the server menu. */
html[data-habitat-layout] #channel-list > .temp-channel-create-btn {
  position: absolute; inset: 0 auto auto 0; visibility: hidden;
}
html[data-habitat-layout] :where([data-haven-region="sidebar-content"] .sidebar-section) {
  border-bottom: 0;
}
html[data-habitat-layout] :where([data-haven-region="channels"], [data-haven-region="direct-messages"]) {
  padding-inline: 0.5rem;
}
html[data-habitat-layout] :where([data-haven-region="channels"], [data-haven-region="direct-messages"]) > :where(h5) {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-height: 1.75rem;
  padding-inline: 0.25rem;
}
html[data-habitat-layout] :where([data-haven-region="channels"] .channel-item, [data-haven-region="direct-messages"] .channel-item) {
  min-height: var(--hb-channel-height, 2.25rem);
  height: var(--hb-channel-height, 2.25rem);
  margin: 0 0 .125rem;
  padding: 0.25rem 0.5rem;
  font-size: var(--hb-text-md);
}

/* ── Bottom-left account bar ── */
html[data-habitat-layout] [data-haven-region="sidebar-footer"] {
  display: flex;
  flex-direction: column;
}
html[data-habitat-layout] [data-haven-region="sidebar-footer"] > [data-haven-region="account"] {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  box-sizing: border-box;
  min-height: 3.25rem;
  margin: 0;
  padding: 0.5rem;
  border-radius: 0;
}
/* The bar's 0.25rem gap is sized for its row of small buttons. A profile
   border is drawn up to a quarter larger than the avatar it frames, so with
   one on, that gap was used up and the picture touched the name. */
html[data-habitat-layout] [data-haven-region="account"] > :is(#user-bar-avatar, [data-habitat-account-portrait]) {
  margin-inline-end: 0.5rem;
}
[data-habitat-account-portrait] { display: inline-flex; align-items: center; gap: .25rem; }
html[data-habitat-layout] [data-habitat-tools] {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  margin-left: auto;
}
html[data-habitat-layout] [data-habitat-tools] > button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--hb-account-control, 2rem);
  height: var(--hb-account-control, 2rem);
  min-width: var(--hb-account-control, 2rem);
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 1rem;
  cursor: pointer;
}
@media (hover: hover) {
  html[data-habitat-layout] [data-habitat-tools] > button:enabled:not([aria-disabled="true"]):hover {
    background: var(--bg-hover); color: var(--text-primary);
  }
}
@media (hover: none) {
  html[data-habitat-layout] :is([data-habitat-menu-button], [data-habitat-add-button], [data-habitat-dialog-close]):not(:active):hover {
    background: transparent; color: var(--text-secondary);
  }
  html[data-habitat-layout] :is([data-habitat-menu-button], [data-habitat-add-button], [data-habitat-dialog-close],
      [data-habitat-tools] > button):enabled:not([aria-disabled="true"]):active {
    background: var(--bg-active); color: var(--text-primary);
  }
}
html[data-habitat-layout] [data-habitat-tools] > button > span:not(.haven-glyph) {
  display: none;
}
html[data-habitat-layout] [data-habitat-emptied] {
  display: none;
}

/* ── In a call ── */
/* Haven hides these two with an inline style unless a member opted in to
   sidebar voice controls, so this one rule has to outrank an inline style. */
html[data-habitat-layout][data-habitat-in-voice] [data-habitat-tools] > :is(#voice-mute-btn, #voice-deafen-btn) {
  display: inline-flex !important;
}
html[data-habitat-layout] [data-habitat-tools] > button.muted {
  position: relative;
  background: transparent;
  color: var(--danger);
}
/* On a desktop the same two buttons in the members panel header would now be a
   second copy. On a phone they stay: that drawer is where the call controls are. */
html[data-habitat-layout-desktop="1"][data-habitat-in-voice] [data-haven-region="voice-roster"] .voice-header-actions {
  display: none;
}
html[data-habitat-layout-desktop="1"] :where([data-haven-region="sidebar-footer"] > [data-haven-region="voice-controls"]) {
  justify-content: flex-start;
  padding: 0.25rem 0.5rem;
  border-top: 1px solid var(--border);
  overflow-x: auto;
}
html[data-habitat-layout-desktop="1"] :where([data-haven-region="sidebar-footer"] > [data-haven-region="voice-settings"]) {
  max-height: 45vh;
  overflow-y: auto;
}

/* ── Add a channel dialog ── */
:where(:root) {
  --hb-field-h: 2.5rem;
  --hb-field-radius: var(--radius);
  --hb-field-size: var(--hb-text-sm);
  --hb-btn-h: 2.5rem;
  --hb-btn-radius: var(--radius-sm);
  --hb-btn-font: 500 var(--hb-text-sm)/1.25 var(--font-main);
}
@media (pointer: coarse) {
  :where(:root) { --hb-field-size: var(--hb-text-md); }
}
[data-habitat-dialog] {
  position: fixed;
  inset: 0;
  /* Between the navigation drawer and Haven's saved-template confirmation. */
  z-index: 100001;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: var(--hb-scrim);
}
/* The dialog keeps the borrowed panel in the document flow even without a Grafit palette. */
#habitat-channel-settings { padding: 0; }
#habitat-channel-settings > [role="dialog"] {
  position: relative; display: grid; grid-template: "head body" auto "nav body" minmax(0, 1fr) "nav save" auto / clamp(13rem, calc(50% - 18rem), 40%) minmax(0, 1fr);
  width: 100%; height: 100dvh; box-sizing: border-box; overflow: hidden; background: var(--bg-primary);
}
#habitat-channel-settings header { grid-area: head; }
#habitat-channel-settings nav { grid-area: nav; display: flex; flex-direction: column; overflow: auto; }
#habitat-channel-settings .hb-channel-body { grid-area: body; min-height: 0; overflow: auto; }
#habitat-channel-settings .hb-channel-back { display: none; }
#habitat-channel-settings .hb-channel-dismiss { position: absolute; inset: 2rem 1.25rem auto auto; z-index: 1; }
#habitat-channel-settings .admin-save-bar { grid-area: save; display: none; }
#habitat-channel-settings .admin-save-bar[data-habitat-unsaved] { display: flex; }
#habitat-channel-settings #channel-functions-panel { position: static; min-width: 0; overflow: auto; }
#habitat-channel-settings #channel-functions-panel > :not(section, .cfn-type-note),
#habitat-channel-settings #rac-save-btn, #habitat-channel-settings [hidden] { display: none; }
@media (max-width: 768px) {
  #habitat-channel-settings > [role="dialog"] { grid-template: "head" auto "content" minmax(0, 1fr) "save" auto / minmax(0, 1fr); }
  #habitat-channel-settings nav, #habitat-channel-settings .hb-channel-body { grid-area: content; }
  #habitat-channel-settings[data-screen="list"] .hb-channel-body,
  #habitat-channel-settings[data-screen="page"] nav, #habitat-channel-settings .hb-channel-dismiss { display: none; }
  #habitat-channel-settings header .hb-channel-back { display: block; }
}
[data-habitat-dialog][hidden], [data-habitat-dialog] [hidden] { display: none; }
[data-habitat-dialog-panel] {
  box-sizing: border-box;
  width: min(30rem, 100%);
  max-height: calc(100vh - 2rem);
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overscroll-behavior: contain;
  --dialog-inset: 1.5rem;
  padding: var(--dialog-inset);
  border: .0625rem solid var(--border);
  border-radius: var(--hb-radius-lg);
  background: var(--bg-card);
  color: var(--text-secondary);
  font: 400 var(--hb-text-md)/1.5 var(--font-main);
  box-shadow: var(--hb-elev-dialog);
}
[data-habitat-dialog-top], [data-habitat-dialog] footer, [data-habitat-advanced] {
  display: flex; align-items: center; justify-content: space-between; gap: .5rem;
}
[data-habitat-dialog-top] > h2 {
  margin: 0; color: var(--text-primary); font: 700 var(--hb-text-lg)/1.35 var(--font-main);
}
[data-habitat-dialog] [role="tablist"] {
  display: flex; gap: .25rem; padding: .25rem; margin: 1rem 0;
  border-radius: var(--radius); background: var(--bg-tertiary);
}
[data-habitat-dialog] :is([role="tab"], [role="radio"], [data-habitat-advanced]) {
  font-family: inherit; font-size: .875rem; line-height: 1.4; cursor: pointer;
}
[data-habitat-dialog] [role="tab"] {
  flex: 1; padding: .5rem; border: 0; border-radius: var(--radius-sm);
  background: transparent; color: var(--text-secondary);
}
[data-habitat-dialog] [role="tab"][aria-selected="true"] {
  background: var(--bg-card); color: var(--text-primary); font-weight: 600;
}
[data-habitat-dialog-body] > [data-haven-region] { margin: 0; padding: 0; border: 0; }
[data-habitat-dialog] fieldset {
  display: grid; gap: .5rem; min-width: 0; border: 0; padding: 0; margin: 0;
}
[data-habitat-dialog] [role="radiogroup"] {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; margin-bottom: .5rem;
}
[data-habitat-dialog] [role="radio"] {
  position: relative; display: grid; align-content: start; justify-items: start; gap: .25rem;
  padding: .75rem; padding-inline-end: 3rem; overflow-wrap: anywhere; text-align: start; border: .0625rem solid var(--border);
  border-radius: var(--radius); background: var(--bg-secondary); color: var(--text-primary);
}
[data-habitat-dialog] [role="radio"]::after {
  content: ''; position: absolute; inset-block-start: .75rem; inset-inline-end: .75rem;
  box-sizing: border-box; width: 1.125rem; height: 1.125rem; padding: .125rem;
  border: .125rem solid var(--text-secondary); border-radius: 50%;
}
[data-habitat-dialog] [role="radio"][aria-checked="true"]::after {
  border-color: var(--accent); background: var(--accent) content-box;
}
@media (forced-colors: active) {
  [data-habitat-dialog] [role="radio"][aria-checked="true"]::after { border-width: .375rem; }
}
[data-habitat-dialog] [role="radio"] > svg { margin-bottom: .25rem; color: var(--text-secondary); }
[data-habitat-dialog] [role="radio"]:hover { border-color: var(--border-light); }
[data-habitat-dialog] [role="radio"][aria-checked="true"] {
  border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--bg-card));
}
[data-habitat-dialog] [role="radio"][aria-checked="true"] > svg { color: var(--accent); }
[data-habitat-dialog] small {
  font-size: .75rem; line-height: 1.4; color: var(--text-secondary);
}
[data-habitat-dialog] label[for] { font-weight: 600; }
[data-habitat-entry] { position: relative; }
[data-habitat-entry] > span {
  position: absolute; inset-inline-start: .75rem; inset-block: 0;
  display: grid; align-items: center; color: var(--text-muted); pointer-events: none;
}
[data-habitat-dialog] :is(input[type="text"], select, input[type="number"]) {
  --hb-field-edge: var(--border-light);
  min-height: var(--hb-field-h); min-width: 0; box-sizing: border-box; padding: .5rem .75rem;
  border: .0625rem solid var(--hb-field-edge); border-radius: var(--hb-field-radius);
  background: var(--bg-input); color: var(--text-primary); font: inherit; font-size: var(--hb-field-size);
}
[data-habitat-dialog] input[type="text"] { width: 100%; }
[data-habitat-entry] > span + input[type="text"] { padding-inline-start: 2.5rem; }
[data-habitat-dialog] input[aria-invalid="true"] { border-color: var(--danger); }
[data-habitat-dialog] [role="alert"] { color: var(--danger); }
[data-habitat-dialog] button:focus-visible {
  outline: .125rem solid var(--accent); outline-offset: .125rem;
}
[data-habitat-dialog] :is(input, select):focus-visible {
  outline: .125rem solid var(--accent); outline-offset: -.125rem;
}
[data-habitat-dialog] .checkbox-row { min-height: 2.5rem; }
[data-habitat-switch-copy] { flex: 1; display: grid; gap: .125rem; }
[data-habitat-switch-copy] > span:has([data-i18n]) { font-size: 0; }
[data-habitat-switch-copy] .haven-glyph { display: none; }
[data-habitat-switch-copy] [data-i18n] { font-size: .875rem; color: var(--text-primary); }
[data-habitat-dialog] .checkbox-row > :is(input[role="switch"], select) {
  order: 1; margin-inline-start: auto; accent-color: var(--accent);
}
[data-habitat-advanced] {
  width: 100%; padding: .5rem 0; border: 0;
  background: transparent; color: var(--text-secondary); font-weight: 600;
}
[data-habitat-advanced] > svg { transition: rotate var(--hb-fast) var(--hb-ease); }
[data-habitat-advanced][aria-expanded="true"] > svg { rotate: 180deg; }
#habitat-channel-options:not([hidden]) { display: grid; gap: .5rem; }
#habitat-channel-options > label[for]:not(:first-child) { margin-top: .5rem; }
[data-habitat-dialog] footer {
  justify-content: flex-end; flex-wrap: wrap;
  margin: .75rem calc(0rem - var(--dialog-inset)) calc(0rem - var(--dialog-inset));
  padding: .75rem var(--dialog-inset); background: var(--bg-secondary);
}
[data-habitat-dialog] footer button {
  min-width: min(6rem, 100%); max-width: 100%; min-height: var(--hb-btn-h); padding: .5rem 1rem; border: 0; border-radius: var(--hb-btn-radius);
  background: transparent; color: var(--text-primary); font: var(--hb-btn-font);
  white-space: normal; overflow-wrap: anywhere; cursor: pointer;
}
[data-habitat-dialog] footer button[type="button"]:enabled:focus-visible { text-decoration: underline; }
[data-habitat-dialog] footer button[type="submit"] {
  background: var(--accent); color: var(--accent-text);
}
/* Cancel is text styled, as in Haven's modals; only a pointer that can hover shows it. */
@media (hover: hover) {
  [data-habitat-dialog] footer button[type="button"]:enabled:not([aria-disabled="true"]):hover { text-decoration: underline; }
  [data-habitat-dialog] footer button[type="submit"]:enabled:not([aria-disabled="true"]):hover { background: var(--accent-hover); }
}
[data-habitat-dialog] footer button:disabled { opacity: var(--hb-disabled-opacity, .65); cursor: default; }
@media (max-width: 479px) {
  [data-habitat-dialog] { padding: .5rem; }
  [data-habitat-dialog-panel] { --dialog-inset: 1rem; width: 100%; padding-bottom: max(1rem, env(safe-area-inset-bottom)); }
  [data-habitat-dialog] [role="radiogroup"] { grid-template-columns: 1fr; }
  [data-habitat-dialog] [role="radio"] {
    grid-template-columns: auto 1fr; align-items: center; column-gap: .75rem;
  }
  [data-habitat-dialog] [role="radio"] > svg { grid-row: span 2; margin: 0; }
}
html[data-habitat-layout] [data-haven-region="context-sidebar"] > [data-haven-region="voice-roster"],
[data-habitat-roster-home], [data-habitat-call-view][hidden] { display: none; }
[data-habitat-call-view] {
  display: grid; place-items: center; width: 2.25rem; height: 2.25rem; flex: none;
  border: 0; border-radius: var(--radius-sm); color: var(--text-secondary); background: transparent; cursor: pointer;
}
[data-habitat-call-view][aria-pressed="true"] { background: var(--bg-active); color: var(--accent); }
[data-habitat-fixed-members] > #right-sidebar-resize-handle,
[data-habitat-fixed-members] > .mod-panel-handle,
html[data-habitat-layout] :is(#sidebar-toggle-btn, #mobile-right-close) { display: none; }
:where([data-habitat-thread-order]) { display: none; }
[data-habitat-fixed-members="desktop"] { min-width: 15rem; max-width: 15rem; }
/* Search shares the dock and can open even when the member list is off. */
#right-sidebar[data-habitat-dock-closed]:not(:has(> #search-panel[style*="flex"])),
#right-sidebar[data-habitat-dock-closed] > [data-haven-region="member-list"] { display: none; }
/* The drawer header supplies its own height below the safe area. */
html[data-habitat-layout="compact"] [data-habitat-fixed-members] {
  padding-top: var(--safe-top, env(safe-area-inset-top, 0rem));
}
[data-habitat-fixed-members="compact"] > [data-habitat-room-members] {
  align-self: flex-end; min-width: 2.5rem; min-height: 2.5rem; margin-inline-end: .5rem;
}
/* Mentions has its own close button in the inbox header. */
[data-habitat-fixed-members="compact"] > [data-habitat-room-members]:has(~ #search-panel[data-search-view="mentions"][style*="flex"]) {
  display: none;
}
[data-habitat-fixed-members="compact"] > [data-habitat-room-members] ~ #search-panel {
  position: static; flex: 1 1 0; min-height: 0;
}
[data-habitat-fixed-members="compact"] > #search-panel[style*="flex"] ~ [data-haven-region="member-list"] {
  display: none;
}
#habitat-dm-profile:not([hidden]) { flex: 1 1 0; min-height: 0; overflow-y: auto; }
#habitat-dm-profile:not([hidden]) + [data-haven-region="member-list"] { display: none; }
[data-habitat-member-heading] { display: contents; }
@media (max-width: 900px) {
  [data-habitat-member-heading]:has(> [data-habitat-room-members]) {
    display: flex; align-items: center; justify-content: space-between; gap: .5rem; min-height: 3rem;
    position: sticky; inset-block-start: 0; z-index: 1; background: var(--bg-secondary);
  }
  [data-habitat-member-heading] > .panel-title { flex: 1 1 auto; margin-block: 0; min-width: 0; }
  [data-habitat-member-heading] > [data-habitat-room-members] { flex: none; min-width: 2.75rem; min-height: 2.75rem; }
}
[data-habitat-call-stage] {
  --hb-stage-top: 3rem;
  --hb-stage-bottom: var(--hb-stage-pad);
  --hb-alone-bottom: calc(var(--hb-stage-bottom) + .5rem);
  position: relative; flex: none; height: clamp(11rem, 42dvh, 30rem); min-height: 0; overflow: hidden;
  display: grid; gap: var(--hb-stage-gap); place-content: center;
  grid-template-columns: repeat(var(--hb-stage-cols, 2), calc((var(--hb-tile-w, 16rem) - var(--hb-stage-gap)) / 2));
  grid-auto-rows: var(--hb-tile-h, 9rem);
  padding: var(--hb-stage-top) var(--hb-stage-pad) var(--hb-stage-bottom);
  background: var(--hb-stage-surface); border-bottom: 1px solid var(--border);
}
[data-habitat-call-stage][data-habitat-focus] { height: clamp(14rem, 60dvh, 44rem); align-content: end; }
/* The desktop dock keeps a fixed band below the tiles, so name plates stay
   clear and the grid never moves when the dock shows or fades. */
[data-habitat-call-stage]:has(> [data-habitat-stage-controls]) {
  --hb-stage-bottom: 5rem;
}
/* Closing the stage brings back any history from before the room became voice-only. */
[data-haven-region="message-area"] > [data-habitat-call-stage][data-habitat-voice-room] { flex: 1 1 auto; height: auto; }
[data-haven-region="message-area"]:has(> [data-habitat-call-stage][data-habitat-voice-room]) > [data-haven-region="message-list"] { display: none; }
[data-haven-region="message-area"] > [data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen) {
  height: 100%; background: var(--hb-media-surface);
}
[data-habitat-fullscreen-bar] { position: absolute; inset: auto 0 0; z-index: 4; }
[data-habitat-fullscreen-bar]:empty { display: none; }
[data-habitat-call-stage]:has(> [data-habitat-fullscreen-bar] > [data-habitat-call-bar]) {
  --hb-stage-bottom: calc(var(--hb-stage-pad) + 4rem + env(safe-area-inset-bottom, 0rem));
}
/* A closed stage leaves the live videos attached and playing while chat owns the space. */
[data-haven-region="message-area"]:has(> [data-habitat-phone-call]:not([hidden])) > :is(#webcam-container, #screen-share-container) {
  position: absolute; visibility: hidden; pointer-events: none;
}
[data-habitat-call-bar] {
  flex: none; justify-content: safe center; gap: .5rem; overflow-x: auto;
  padding: .5rem .75rem calc(.5rem + env(safe-area-inset-bottom, 0px));
  border: 0; border-top: 1px solid var(--border); border-radius: 0; box-shadow: none; background: var(--bg-tertiary);
}
[data-habitat-call-stage] :is(.panel, #voice-users, #webcam-grid, #screen-share-grid) { display: contents; }
[data-habitat-call-stage] > :is([data-habitat-stage], #webcam-container, #screen-share-container) { display: contents !important; }
[data-habitat-call-stage] :is(.webcam-popped-out, .stream-popped-out) { height: auto !important; }
[data-habitat-call-stage] :is(.webcam-header, .screen-share-header, .panel-title, .webcam-tile .stream-minimize-btn) { display: none; }
[data-habitat-call-stage] .voice-panel-header {
  position: absolute; inset: .375rem var(--hb-stage-pad) auto; z-index: 3;
  display: flex; align-items: center; gap: .5rem; height: 2.25rem; margin: 0; padding: 0;
}
[data-habitat-call-stage]:has(> [data-habitat-strip-in-header]:not([hidden])) .voice-panel-header { margin-inline-start: 3rem; }
[data-habitat-stage-bar] { display: contents; }
[data-habitat-stage-title] {
  display: flex; flex: 1; align-items: center; gap: .5rem; min-width: 0; margin: 0;
  color: var(--text-primary); font: 600 var(--hb-text-md)/1.25 var(--font-main);
}
[data-habitat-stage-title] > :last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen) [data-habitat-stage-title] { color: var(--hb-on-media); }
/* The channel header names the inline stage. Its hidden title still aligns the stage controls. */
[data-habitat-call-stage]:not(:fullscreen, :-webkit-full-screen) [data-habitat-stage-title] { visibility: hidden; }
[data-habitat-call-stage] #voice-users > :not(.voice-user-item) { grid-column: 1 / -1; margin: 0; text-align: center; }
[data-habitat-call-stage] :is(.voice-user-item, .webcam-tile, .screen-share-tile) {
  position: relative; box-sizing: border-box; width: auto; height: auto; min-width: 0; min-height: 0; margin: 0;
  overflow: hidden; border-radius: var(--radius); cursor: pointer;
  box-shadow: none; transition: none;
}
[data-habitat-call-stage] :is(.webcam-tile, .screen-share-tile) { max-width: none !important; background: var(--hb-media-surface); }
[data-habitat-call-stage] :is(.webcam-tile, .screen-share-tile) > video {
  width: 100%; height: 100%; max-height: none !important; object-fit: cover;
}
[data-habitat-call-stage] .screen-share-tile > video { object-fit: contain; }
[data-habitat-call-stage] [data-habitat-enlarge] {
  position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0;
  border-radius: inherit; background: transparent; pointer-events: none;
}
[data-habitat-call-stage] :is(:fullscreen, :-webkit-full-screen, .haven-manual-fullscreen) > [data-habitat-enlarge] { display: none; }
[data-habitat-call-stage] [role="group"]:has(> [data-habitat-enlarge]:focus-visible) {
  outline: .125rem solid var(--accent); outline-offset: -.1875rem;
}
[data-habitat-call-stage] + [data-haven-region="voice-settings"] {
  max-height: 40dvh; overflow-y: auto; overscroll-behavior: contain;
}
[data-habitat-call-stage] [data-habitat-focused] { position: absolute; z-index: 1; }
[data-habitat-call-stage] > [data-habitat-leave] { position: absolute; z-index: 0; pointer-events: none; }
[data-habitat-call-stage] :is(.voice-user-item, .webcam-tile, .screen-share-tile)[data-habitat-strip-hidden] { display: none; }
[data-habitat-strip-toggle] {
  position: absolute; right: var(--hb-stage-pad); bottom: calc(var(--hb-stage-bottom, var(--hb-stage-pad)) + var(--hb-tile-h) + var(--hb-stage-gap));
  z-index: 4; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; padding: 0;
  border: 0; border-radius: var(--radius); color: var(--hb-on-media); background: var(--hb-media-plate); cursor: pointer;
}
[data-habitat-strip-toggle][hidden] { display: none; }
[data-habitat-strip-toggle][data-habitat-strip-in-header] { inset: .375rem auto auto var(--hb-stage-pad); }
[data-habitat-strip-toggle][aria-pressed="false"] svg { rotate: 180deg; }
/* A shared video fills the height the member gave the player; audio players
   keep their own small height and get no handle. */
[data-habitat-music-resize] { display: none; }
html[data-habitat-layout] #music-panel:has(#music-embed-container iframe[src*="youtube-nocookie.com/embed/"]) > [data-habitat-music-resize] {
  display: block; flex: none; height: .5rem; cursor: ns-resize; touch-action: none; background: var(--border);
}
@media (pointer: coarse) { html[data-habitat-layout] #music-panel > [data-habitat-music-resize] { height: 1rem; } }
html[data-habitat-layout] [data-habitat-music-resize]:is(:hover, :focus-visible, [data-habitat-dragging]) { background: var(--accent); }
html[data-habitat-layout] #music-embed-container:has(iframe[src*="youtube-nocookie.com/embed/"]) {
  height: var(--hb-music-height, min(22.5rem, 56.25vw)); max-height: 70vh;
}
html[data-habitat-layout] #music-embed-container:has(iframe[src*="youtube-nocookie.com/embed/"]) :is(.music-embed-wrapper, iframe) {
  width: 100%; height: 100%;
}
[data-habitat-call-stage]:has(> [data-habitat-alone]:not([hidden])) {
  padding-bottom: calc(var(--hb-alone-bottom) + var(--hb-alone-height, 6rem) + var(--hb-stage-gap));
}
html[data-habitat-layout="desktop"] [data-habitat-call-stage] { --hb-alone-bottom: 5rem; }
[data-habitat-alone] {
  position: absolute; inset: auto 1rem var(--hb-alone-bottom); z-index: 2; display: grid; justify-items: center; gap: .25rem;
  box-sizing: border-box; width: fit-content; max-width: calc(100% - 2rem); margin-inline: auto; padding: .75rem 1rem;
  border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-card);
  color: var(--text-secondary); font-size: .875rem; text-align: center; pointer-events: none;
}
[data-habitat-alone][hidden], [data-habitat-alone] > [hidden] { display: none; }
[data-habitat-alone] > strong { color: var(--text-primary); font-size: 1rem; }
[data-habitat-alone] > button {
  margin-top: .5rem; min-height: 2.25rem; padding: 0 1rem; border: 0; border-radius: var(--radius-sm);
  color: var(--accent-text); background: var(--accent); font: inherit; font-weight: 600; cursor: pointer; pointer-events: auto;
}

[data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen) [data-habitat-alone] {
  color: var(--hb-on-media); background: var(--hb-media-plate);
}
[data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen) :is([data-habitat-alone] > strong, #voice-users > .surface-state) { color: var(--hb-on-media); }
[data-habitat-leave] { pointer-events: none; }
:is([data-habitat-stage-invite], [data-habitat-stage-grid], [data-habitat-stage-spread], [data-habitat-stage-fullscreen]) {
  display: grid; flex: none; place-items: center; width: 2.25rem; height: 2.25rem; padding: 0;
  border: 0; border-radius: var(--radius); color: var(--hb-on-media); background: var(--hb-media-plate); cursor: pointer;
}
:is([data-habitat-stage-invite], [data-habitat-stage-grid], [data-habitat-stage-spread], [data-habitat-stage-fullscreen])[hidden] { display: none; }
/* Only the whole-stage fullscreen lets the dock fade, in place, once the
   pointer rests. Mouse clicks also focus buttons, so only keyboard focus
   holds it there after the pointer stops, including after Full screen. */
[data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen):not(:has(:focus-visible), :has(> [data-habitat-stage-controls]:hover), [data-habitat-controls-awake], [data-habitat-settings-open], :has([data-habitat-details-open]), :has([data-habitat-call-more][aria-expanded="true"])) {
  --hb-dock-opacity: 0; --hb-dock-pointer: none;
}
[data-habitat-stage-controls] {
  position: absolute; inset: auto auto .75rem 50%; z-index: 4; translate: -50%;
  display: flex; justify-content: center; width: min(24.75rem, calc(100% - 1rem)); gap: .75rem; padding: 0;
  background: none; opacity: var(--hb-dock-opacity, 1); pointer-events: var(--hb-dock-pointer, auto);
}
[data-habitat-stage-controls] > button {
  display: grid; place-items: center; width: min(3.5rem, calc((100% - 3.75rem) / 6)); height: auto; aspect-ratio: 1; padding: 0;
  border: 0; border-radius: 50%; color: var(--hb-on-media); background: var(--hb-media-plate); box-shadow: var(--hb-elev-raised); cursor: pointer;
}
html[data-habitat-layout] [data-habitat-menu="call"] button:disabled { opacity: var(--hb-disabled-opacity, .65); cursor: default; }
[data-habitat-stage-controls] > button:disabled { opacity: var(--hb-disabled-opacity, .65); cursor: default; scale: 1; }
[data-habitat-stage-controls] > button[hidden] { display: none; }
[data-habitat-stage-controls] > button[aria-pressed="true"] { color: var(--danger-text); background: var(--danger); }
[data-habitat-stage-controls] > :is([data-habitat-for="voice-cam-btn"], [data-habitat-for="screen-share-btn"])[aria-pressed="true"] {
  color: var(--accent-text); background: var(--accent);
}
[data-habitat-stage-controls] > [data-habitat-for="voice-bar-leave-btn"] { color: var(--danger-text); background: var(--danger); }
[data-habitat-stage-spread][aria-pressed="true"] { color: var(--accent-text); background: var(--accent); }
/* A DM call is a band above the conversation, as in Discord: faces in a row,
   the call's running time above them and the call buttons always in reach.
   Pictures turn it into tiles side by side, in a band the member can resize. */
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) {
  display: flex; flex-wrap: wrap; align-items: center; align-content: center; justify-content: center; gap: 1.5rem;
  height: auto; min-height: 13.5rem;
}
[data-habitat-call-stage][data-habitat-dm-media] { height: var(--hb-dm-call-h, clamp(16rem, 48dvh, 34rem)); }
[data-habitat-call-stage][data-habitat-dm-call]:not(:fullscreen, :-webkit-full-screen) [data-habitat-stage-title] { visibility: hidden; }
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item {
  flex: none; width: 5rem; height: 5rem; padding: 0; overflow: visible;
  border-radius: 50%; background: transparent; box-shadow: none;
}
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item.talking { box-shadow: none; }
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item [data-habitat-call-avatar] {
  width: 5rem; height: 5rem; font-size: 2rem;
}
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item.talking [data-habitat-call-avatar] {
  outline: .1875rem solid var(--success); outline-offset: .125rem;
}
/* Everyone in a DM call is plainly present, and a presence dot on the face
   collided with the green speaking ring. The faces show the ring alone. */
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item [data-habitat-portrait] > .habitat-presence-dot { display: none; }
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item [data-habitat-portrait] > :is([data-habitat-face-art], .pfp-border) { mask-image: none; }
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item .user-item-name {
  position: absolute; width: .0625rem; height: .0625rem; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item .voice-status-icons {
  position: absolute; inset: auto -.125rem -.125rem auto; z-index: 1;
}
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item .voice-user-menu-btn {
  position: absolute; inset: -.25rem -.25rem auto auto; z-index: 1; opacity: 0;
}
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item:is(:hover, :focus-within) .voice-user-menu-btn { opacity: 1; }
[data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item .voice-stream-badge.live { inset: auto auto -.5rem 50%; translate: -50%; }
@media (pointer: coarse) {
  [data-habitat-call-stage][data-habitat-dm-call]:not([data-habitat-dm-media]) .voice-user-item .voice-user-menu-btn { opacity: 1; }
}
[data-habitat-dm-call-ghost] { order: 1; flex: none; width: 5rem; height: 5rem; opacity: .45; }
[data-habitat-dm-call-ghost] > [data-habitat-face] { width: 100%; height: 100%; }
[data-habitat-dm-call-ghost][hidden], [data-habitat-dm-call-time][hidden] { display: none; }
[data-habitat-call-stage][data-habitat-dm-media] > [data-habitat-dm-call-ghost] { display: none; }
[data-habitat-dm-call-time] {
  position: absolute; inset: .875rem 0 auto; z-index: 3; margin-inline: auto; width: fit-content;
  color: var(--text-secondary); font: 600 var(--hb-text-sm)/1.25rem var(--font-main); font-variant-numeric: tabular-nums;
  pointer-events: none;
}
[data-habitat-call-stage][data-habitat-dm-media] > [data-habitat-dm-call-time] {
  padding: 0 .5rem; border-radius: var(--hb-radius-pill); color: var(--hb-on-media); background: var(--hb-media-plate);
}
[data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen) > [data-habitat-dm-call-time] { color: var(--hb-on-media); }
[data-habitat-dm-call-resize] {
  position: absolute; inset: auto 0 0; z-index: 5; height: .5rem; cursor: ns-resize; touch-action: none; background: transparent;
}
[data-habitat-dm-call-resize][hidden] { display: none; }
[data-habitat-dm-call-resize]:is(:hover, :focus-visible, [data-habitat-dragging]) { background: var(--accent); }
@media (pointer: coarse) { [data-habitat-dm-call-resize] { height: 1rem; } }
[data-habitat-call-stage] .voice-user-item {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .25rem;
  padding: .75rem; background: var(--bg-active);
}
[data-habitat-call-stage] .voice-user-item.talking { box-shadow: var(--hb-ring-speaking, inset 0 0 0 .125rem var(--success)); }
[data-habitat-call-stage] .voice-status-icons { margin: 0; }
[data-habitat-call-stage] .voice-user-item .user-dot { position: absolute; inset: .625rem auto auto .625rem; }
/* On camera the person's row becomes a see-through layer over their picture:
   the name, mute state and menu stay the real ones, the picture stays clickable. */
[data-habitat-call-stage] .voice-user-item[data-habitat-on-camera] {
  z-index: 2; flex-direction: row; align-items: flex-end; justify-content: flex-start;
  padding: .5rem; background: transparent; pointer-events: none;
}
[data-habitat-call-stage] [data-habitat-on-camera] > * { pointer-events: auto; }
[data-habitat-call-stage][data-habitat-dense] :is(.voice-user-item, .webcam-tile, .screen-share-tile):not([data-habitat-focused])
  :is(.user-item-name, .webcam-tile-label, .screen-share-tile-label, .voice-user-menu-btn, .voice-stream-badge.watching) { display: none; }
[data-habitat-call-stage][data-habitat-short-camera] [data-habitat-on-camera]:not([data-habitat-focused]) .voice-user-menu-btn { display: none; }
[data-habitat-call-stage][data-habitat-dense] .voice-user-item:not([data-habitat-focused]) { padding: .25rem; }
[data-habitat-call-stage] [data-habitat-on-camera] :is([data-habitat-call-avatar], .user-dot, .voice-stream-badge.webcam),
[data-habitat-call-stage] .webcam-tile[data-habitat-paired] > .webcam-tile-label { display: none; }
[data-habitat-connection] {
  position: fixed; z-index: 100010; box-sizing: border-box; padding: .75rem; max-height: calc(100dvh - 1rem); overflow-y: auto;
  border: 1px solid var(--border-light); border-radius: var(--hb-radius-lg);
  color: var(--text-primary); background: var(--bg-card); box-shadow: var(--hb-elev-popover); font-size: var(--hb-text-xs);
}
[data-habitat-connection][hidden] { display: none; }
[data-habitat-connection] > strong { display: flex; align-items: center; gap: .5rem; margin-bottom: .5rem; font-size: .875rem; }
[data-habitat-connection] > strong::before { content: ''; width: .5rem; height: .5rem; flex: none; border-radius: 50%; background: var(--success); }
[data-habitat-connection="fair"] > strong::before { background: var(--warning); }
[data-habitat-connection="poor"] > strong::before { background: var(--danger); }
[data-habitat-connection] dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: .5rem .75rem; margin: 0; }
[data-habitat-connection] dt { overflow-wrap: anywhere; color: var(--text-secondary); }
[data-habitat-connection] dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; text-align: end; }
html[data-habitat-layout] .voice-bar-status :is([role="button"], [role="link"]),
html[data-habitat-layout] .voice-bar-icon { cursor: pointer; }
html[data-habitat-layout] #channel-list .channel-voice-user { cursor: pointer; }
[data-habitat-profile-note] { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
[data-habitat-voice-tools] {
  display: grid; gap: .5rem; margin-block: .75rem; padding-block: .75rem; border-block: 1px solid var(--border);
}
/* GIFs open from the Emoji button's picker, which drops its GIF tab where
   Haven hides this button. The button stays for the code that reads it. */
html[data-habitat-layout] #message-input-area #gif-btn { display: none; }
/* Call, Video call and More at the end of the avatar's line; Message keeps the bottom row. */
[data-habitat-profile-quick] {
  display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; padding: .5rem 1rem 0;
}
[data-habitat-profile-quick] > button { margin: 0; }
.profile-popup-hover [data-habitat-profile-quick] > .profile-popup-action-btn,
[data-habitat-voice-tools][hidden],
.profile-popup-hover [data-habitat-voice-tools],
.profile-popup-hover [data-habitat-profile-note] { display: none; }
[data-habitat-voice-tools] label {
  display: grid; grid-template-columns: auto minmax(0, 1fr) 3rem; align-items: center; gap: .5rem;
  color: var(--text-secondary); font-size: var(--hb-text-sm);
}
[data-habitat-voice-tools] input { width: 100%; min-width: 0; margin: 0; accent-color: var(--accent); }
[data-habitat-voice-tools] output { color: var(--text-primary); font-variant-numeric: tabular-nums; text-align: end; }
[data-habitat-voice-tools] button {
  min-height: 2.25rem; border: 1px solid var(--border-light); border-radius: var(--radius-sm);
  color: var(--text-primary); background: var(--bg-input); font: inherit; font-weight: 600; cursor: pointer;
}
@media (pointer: coarse) {
  [data-habitat-voice-tools] button { min-height: 2.75rem; }
}
[data-habitat-voice-tools] button[aria-pressed="true"] { border-color: transparent; color: var(--danger-text); background: var(--danger); }
[data-habitat-call-avatar] {
  display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%;
  position: relative; color: var(--accent-text); font: 700 1.25rem/1 var(--font-main);
}
#channel-list > [data-habitat-room-row] ~ [data-habitat-voice-section]:has(> [data-habitat-rooms]:empty),
[data-habitat-rooms]:not(:empty) + [data-habitat-no-rooms],
[data-habitat-rooms][hidden] + [data-habitat-no-rooms],
[data-habitat-speaking] { display: none; }
.channel-voice-user.talking [data-habitat-speaking] {
  display: inline; position: absolute; width: .0625rem; height: .0625rem; overflow: hidden; clip-path: inset(50%);
}
/* The picture is pinned to the face rather than sized as a grid item: there a
   percentage height has nothing definite to measure against, and a photo that
   is not square kept its own shape and hung out of the circle as an oval. */
[data-habitat-face-art] > img {
  position: absolute; inset: 0; width: 100%; height: 100%; border-radius: inherit; object-fit: cover;
}
[data-habitat-call-stage] .user-item-name { flex: none; max-width: 100%; font-weight: 600; }
body.is-guest [data-habitat-inbox] { display: none; }
[data-habitat-inbox] { color: var(--text-primary); border: 0; }
/* Messages draws a 24px bubble in its 48px circle, as Discord does; the general 20px icon rule would otherwise win. */
html[data-habitat-layout] [data-habitat-inbox] > svg { width: 1.5rem; height: 1.5rem; }
[data-habitat-nav] > [data-habitat-inbox] { width: 2.75rem; height: 2.75rem; }
[data-habitat-nav]:has(> [data-habitat-inbox]) { display: flex; align-items: center; }
[data-haven-page="app"] [data-habitat-inbox][aria-pressed="true"] {
  background: var(--accent); color: var(--accent-text); border-radius: var(--hb-radius-lg);
}
[data-habitat-nav] {
  display: grid;
  gap: .5rem;
  padding: .75rem;
  flex: none;
}
html[data-habitat-layout] [data-habitat-header]:has(> [data-habitat-nav]) {
  height: 3rem; min-height: 3rem; padding: 0 .5rem; background: var(--bg-secondary);
}
html[data-habitat-layout] [data-habitat-header]:has(> [data-habitat-nav]) > :is(.brand, [data-habitat-menu-button], [data-habitat-menu]) {
  display: none;
}
[data-habitat-header] > [data-habitat-nav] { flex: 1; min-width: 0; padding: 0; }
/* Reserve the end of the phone header for its visible Close control. */
@media (max-width: 768px) {
  html[data-habitat-layout] #mobile-sidebar-close { inset: auto; position: relative; order: 1; margin-inline-start: auto; }
  html[data-habitat-layout] [data-habitat-header] > [data-habitat-menu-button] { inset-inline-end: 3.25rem; width: auto; }
}
[data-habitat-header] [data-habitat-jump] { min-width: 0; gap: .25rem; padding-inline: .5rem; font-size: .875rem; }
[data-habitat-header] [data-habitat-jump] > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
[data-habitat-nav] button, [data-habitat-channel-tools] summary {
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
}
[data-habitat-jump] {
  display: flex;
  align-items: center;
  gap: .5rem;
  width: 100%;
  min-height: var(--hb-search-height, 2.25rem);
  padding: .25rem .75rem;
  border: 1px solid var(--border-light);
  border-radius: var(--radius);
  background: var(--bg-tertiary);
  text-align: start;
}
[data-habitat-room-members] {
  display: inline-flex; align-items: center; justify-content: center;
  width: 1.5rem; height: 1.5rem; padding: 0; flex: none; border: 0; border-radius: var(--radius-sm);
  color: var(--text-muted); background: transparent; cursor: pointer;
}
[data-habitat-room-members]:is(:hover, [aria-pressed="true"]) { color: var(--text-primary); background: var(--bg-hover); }
[data-habitat-room-members][hidden] { display: none; }
/* All members on the Members title row: the title takes the room, the button keeps its box. */
[data-haven-region="member-list"] > .panel:has([data-habitat-directory]) {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
}
[data-haven-region="member-list"] > .panel:has([data-habitat-directory]) > * { grid-column: 1 / -1; }
[data-haven-region="member-list"] > .panel:has([data-habitat-directory]) :is(.panel-title, [data-habitat-directory]) { grid-column: auto; }
[data-habitat-directory] {
  --hb-button-mark: var(--hb-control-mark);
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 2rem; height: 2rem; padding: 0; border: 0; border-radius: var(--radius-sm);
  color: var(--text-muted); background: transparent; cursor: pointer;
}
[data-habitat-directory]:hover { color: var(--text-primary); background: var(--bg-hover); }
[data-habitat-directory][hidden] { display: none; }
@media (pointer: coarse) {
  [data-habitat-directory] { width: 2.75rem; height: 2.75rem; }
}
[data-habitat-dm-heading] { display: flex; align-items: center; gap: .5rem; min-width: 0; }
[data-habitat-dm-heading][hidden], [data-habitat-dm-action][hidden],
[data-habitat-header-avatar][hidden], [data-habitat-header-group][hidden],
[data-habitat-dm-heading]:not([hidden]) ~ #channel-header-name { display: none; }
[data-habitat-header-avatar], [data-habitat-header-group] {
  display: grid; place-items: center; width: 2rem; height: 2rem; flex: none;
  padding: 0; border: 0; border-radius: 50%; background: transparent; color: inherit;
}
[data-habitat-header-avatar] { cursor: pointer; }
[data-habitat-dm-heading-text] { display: grid; min-width: 0; }
[data-habitat-dm-heading-text] > * { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
[data-habitat-dm-status] { font-size: .75rem; color: var(--text-muted); }
[data-habitat-dm-call-line] { font-size: .75rem; color: var(--success); font-variant-numeric: tabular-nums; }
[data-habitat-dm-call-line][hidden], [data-habitat-dm-status]:has(+ [data-habitat-dm-call-line]:not([hidden])) { display: none; }
#dm-list .dm-item > [data-habitat-dm-call-mark] { flex: none; width: 1rem; height: 1rem; color: var(--success); }
#dm-list .dm-item[data-habitat-dm-row-call] > .channel-voice-indicator { display: none; }
.dm-pip-header:has([data-habitat-menu="dm-pip"]:not([hidden])) { z-index: 2; }
/* Haven forces its mobile button visible even when the roster already has a trigger. */
#mobile-users-btn[data-habitat-replaced] { display: none !important; }
[data-habitat-reading-tools], [data-habitat-header-search] { display: flex; align-items: center; }
#search-container:has(#search-input:placeholder-shown) > [data-habitat-clear-search],
#search-container:has([data-habitat-clear-search]):has(#search-input:not(:placeholder-shown)) > #search-close-btn,
#search-panel:not([data-search-view="public"]) > #sfp-sort { display: none; }
[data-habitat-reading-tools]:empty,
.channel-header:has(#header-actions-box[style*="none"]) [data-habitat-reading-tools] { display: none; }
[data-habitat-face] {
  position: relative; display: inline-grid; place-items: center; flex: none;
  width: 1.875rem; height: 1.875rem; border-radius: 50%; container-type: inline-size;
  color: var(--text-primary); font: 700 var(--hb-text-md)/1 var(--font-main);
}
/* The initial follows the face's diameter wherever a surface resizes it. */
[data-habitat-face] > [data-habitat-face-art] { font-size: 45cqi; }
[data-habitat-face-art] {
  position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; border-radius: inherit;
  background: color-mix(in srgb, var(--habitat-avatar-color, var(--accent)) 45%, var(--bg-tertiary));
}
:where([data-habitat-portrait]) > .habitat-presence-dot {
  position: absolute; left: var(--hb-presence-center, 85.3553%); top: var(--hb-presence-center, 85.3553%); translate: -50% -50%; z-index: 1;
  width: clamp(.4375rem, 25%, 1.5rem); height: clamp(.4375rem, 25%, 1.5rem); box-sizing: content-box;
  border: .125rem solid var(--bg-secondary); border-radius: 50%; background: var(--success); pointer-events: none;
}
:where([data-habitat-portrait]) > .habitat-presence-dot.away { background: var(--warning); }
:where([data-habitat-portrait]) > .habitat-presence-dot.dnd { background: var(--danger); }
:where([data-habitat-portrait]) > .habitat-presence-dot:is(.offline, .invisible) {
  background: radial-gradient(circle, var(--bg-secondary) 30%, var(--text-muted) 36%);
}
[data-habitat-move-member] { grid-column: 1 / -1; width: 100%; min-height: 2.5rem; }

#channel-list .channel-voice-user[draggable="true"] { cursor: grab; }
#channel-list .channel-item[data-habitat-drop] { outline: .125rem solid var(--accent); outline-offset: -.125rem; }
.dm-item > [data-habitat-dm-avatar] + .channel-hash { display: none; }
[data-habitat-dm-home][hidden], [data-habitat-dm-home] #new-group-dm-btn { display: none; }
[data-habitat-dm-avatar] { position: relative; display: inline-grid; flex: none; }
[data-habitat-count]:empty { display: none; }
[data-habitat-count]:not(:empty) {
  position: absolute; inset: auto 0 0 auto; border-radius: var(--hb-radius-pill); font-size: var(--hb-text-xs); line-height: 1;
  padding: .125rem .25rem; background: var(--danger); color: var(--danger-text);
}
/* A single pane uses the whole split, even when Haven saved a fractional flex for it. */
@media (min-height: 551px) {
  [data-channel-scroll="separate"] #sidebar-split[data-habitat-list] { display: grid; grid-template-rows: minmax(0, 1fr); }
}
#sidebar-split[data-habitat-list="channels"] > [data-haven-region="direct-messages"],
#sidebar-split[data-habitat-list="messages"] > [data-haven-region="channels"],
[data-habitat-list] > .sidebar-split-handle,
[data-habitat-dm-empty] { display: none; }
[data-habitat-empty-action] { display: none; }
html[data-habitat-invite="open"] #right-sidebar #user-search-wrap[style*="none"] + #online-users:has(> p.surface-state.muted-text:only-child) + [data-habitat-empty-action="invite"],
:is(.pinned-list, #threads-list-body, #media-gallery-body, #search-panel:not([data-search-view="mentions"]) #search-panel-list):not([hidden]):has(> .surface-state.muted-text[role="status"]:only-child) + [data-habitat-empty-action] {
  display: block; align-self: center; width: fit-content; max-width: calc(100% - 2rem);
  min-height: 2.75rem; margin: 0 auto 1rem; white-space: normal;
}
#welcome-new-member[hidden] + [data-habitat-welcome-add] { display: none; }
[data-habitat-list="messages"]:has(> #dm-pane[style*="display: none"]) > [data-habitat-dm-empty] {
  display: block;
}
/* Settings owns embed size and channel actions owns the empty topic editor. */
html[data-habitat-layout] #channel-topic-bar[data-empty-topic],
html[data-habitat-layout] .lp-header .lp-size { display: none; }
[data-habitat-channel-tools] { position: relative; flex: none; }
[data-habitat-channel-tools] summary {
  display: grid; place-items: center; list-style: none; width: 2rem; height: 2rem;
  border-radius: var(--radius-sm);
}
[data-habitat-channel-tools] summary::-webkit-details-marker { display: none; }
[data-habitat-channel-tools][open] summary, [data-habitat-channel-tools] summary:hover {
  color: var(--text-primary); background: var(--bg-active);
}
[data-habitat-channel-menu] {
  position: absolute; z-index: 60; inset-block-start: calc(100% + .25rem); inset-inline-end: 0;
  display: grid; min-width: min(14rem, 82vw); padding: .25rem;
  background: var(--bg-card); border: 1px solid var(--border-light); border-radius: var(--radius);
  box-shadow: var(--hb-elev-popover);
}
[data-habitat-channel-menu] button.icon-btn {
  justify-content: start; align-items: center; gap: .75rem; padding: .5rem .75rem;
  width: 100%; height: auto; min-height: 2.25rem; opacity: 1; text-align: start;
}
[data-habitat-channel-menu] button::after { content: attr(aria-label); font: 500 .875rem/1.25 var(--font-main); }
[data-habitat-quick-label] { display: none; }
/* Haven uses the pins button's trailing pseudo-element for its unread dot. */
[data-habitat-channel-menu] #pinned-toggle-btn.has-pins::before {
  content: attr(aria-label); order: 1; font: 500 .875rem/1.25 var(--font-main);
}
/* The way into the channel's call, moved here from the members drawer on a
   phone. It carries its own words, and the header's icon-only rule for voice
   buttons must not blank them. */
html[data-habitat-layout] [data-habitat-quick-tools] > #voice-join-mobile {
  justify-content: start; align-items: center; width: 100%; min-height: 2.25rem; margin: 0; padding: .5rem .75rem;
  border: 0; border-radius: var(--radius-sm); color: var(--accent); background: transparent; font: 600 .875rem/1.25 var(--font-main);
}
html[data-habitat-layout] [data-habitat-quick-tools] > #voice-join-mobile > [data-i18n="voice.join"] {
  display: inline-flex; align-items: center; gap: .75rem; font-size: inherit;
}
[data-habitat-quick-tools] > #voice-join-mobile::after { content: none; }
[data-habitat-channel-management] {
  display: grid; border-block-start: 1px solid var(--border); padding-block-start: .25rem; margin-block-start: .25rem;
}
[data-habitat-channel-management]:not(:has(button:not([hidden]):not([style*="none"]))),
[data-habitat-channel-management]:has(#copy-code-btn[style*="none"]) .channel-code-tag,
[data-habitat-channel-menu] button[hidden] { display: none; }
[data-habitat-channel-menu] .channel-code-tag:not(:empty) { margin: .25rem .5rem; width: fit-content; }
[data-habitat-channel-menu] .channel-code-tag:empty, html[data-habitat-layout] .header-actions-divider { display: none; }
html[data-habitat-layout] .channel-header:has(details[open]) { z-index: 65; overflow: visible; }
[data-habitat-intro] { display: none; }
[data-msg-id] > [data-habitat-intro="dm"]:not([hidden]) { display: block; }
[data-habitat-history-preface]:not([hidden]) {
  position: absolute; width: .0625rem; height: .0625rem; overflow: hidden; clip-path: inset(50%);
}
/* DM privacy and key notices can share the empty feed with its introduction. */
[data-habitat-intro="voice"]:not([hidden]),
[data-haven-region="message-list"][data-history="empty"]:not(:has(> :not(#msg-more-btn, .dm-privacy, .e2e-notice))) + [data-habitat-intro]:not([hidden]) {
  display: block; flex: none; padding: 1rem var(--hb-feed-inset, 1rem); color: var(--text-primary);
}
[data-habitat-intro] > span {
  display: grid; place-items: center; width: 4.25rem; height: 4.25rem;
  background: var(--bg-active); border-radius: 50%; font: 700 var(--hb-text-2xl)/1 var(--font-heading);
}
[data-habitat-intro="dm"] > span:has(> [data-habitat-face]), [data-habitat-intro="dm"] [data-habitat-face] { width: 5rem; height: 5rem; }
[data-habitat-intro] h2 { margin: .5rem 0 0; overflow-wrap: anywhere; font: 700 var(--hb-text-2xl)/1.25 var(--font-heading); }
[data-habitat-join-room] { margin-block-start: .5rem; min-height: 2.5rem; }
[data-habitat-join-room][hidden] { display: none; }
[data-habitat-intro] p { margin: 0; overflow-wrap: anywhere; font: 400 var(--hb-text-md)/1.25 var(--font-main); color: var(--text-secondary); }
/* This zero-height anchor follows any open media or pins above the scroller. */
[data-habitat-unread] { position: relative; flex: none; height: 0; z-index: 2; }
[data-habitat-unread-bar] {
  position: absolute; inset-block-start: 0; inset-inline: var(--hb-feed-inset, 1rem);
  display: flex; justify-content: space-between; align-items: center; gap: .5rem;
  min-height: 2rem; padding: .25rem .75rem;
  background: var(--accent); color: var(--accent-text);
  border-end-start-radius: var(--radius); border-end-end-radius: var(--radius);
  font: 600 var(--hb-text-sm)/1.25 var(--font-main);
}
[data-habitat-unread] button { padding: .25rem; border: 0; color: inherit; background: transparent; font: inherit; cursor: pointer; }
#message-area:has(> [data-habitat-call-stage][data-habitat-voice-room], > [data-habitat-intro="voice"]:not([hidden]))
  > :is([data-habitat-history-preface], [data-habitat-unread], #jump-to-bottom) { display: none; }
[data-habitat-room-people][hidden] { display: none; }
/* A voice room has no history to sit under, so its way in takes the middle
   of the room instead of a corner, and the empty list gives it the space.
   The id, the layout mark and the doubled attribute are there to outweigh
   the rule above, whose :not(#msg-more-btn) counts as an id. */
html[data-habitat-layout] #message-area > [data-habitat-intro="voice"][data-habitat-intro]:not([hidden]) {
  display: flex; flex: 1 1 auto; flex-direction: column; align-items: center; justify-content: center;
  min-height: 0; padding: 1.5rem; text-align: center;
}
[data-haven-region="message-list"]:has(+ [data-habitat-intro="voice"]:not([hidden])) { display: none; }
[data-habitat-intro="voice"] > span { width: 4.5rem; height: 4.5rem; }
[data-habitat-intro="voice"] h2 { margin: 1rem 0 .25rem; font: 700 var(--hb-text-xl)/1.15 var(--font-heading); }
[data-habitat-intro="voice"] [data-habitat-join-room] { margin-block-start: 1rem; min-height: 2.75rem; padding-inline: 1.5rem; font-size: 1rem; }
/* The room's own button is the way in; the header's copy of it would be a
   second one a hand's width away. Haven sets its display inline, so it is
   taken out of the flow rather than hidden by display. */
html[data-habitat-layout][data-habitat-room-join] .channel-header #voice-join-btn {
  position: absolute; visibility: hidden; pointer-events: none;
}
/* Let header popovers paint above the conversation even when details is closed. */
@media (max-width: 480px) {
  html[data-habitat-layout] .channel-header { overflow: visible; }
}
html[data-habitat-layout] .channel-header:has(#e2e-dropdown[style*="display: block"]) {
  overflow: visible; z-index: 65;
}
@media (min-width: 769px) {
  /* Above the phone breakpoint Haven supplies the join action in the header. */
  html[data-habitat-layout] #voice-join-mobile { display: none; }
}
/* The two left columns travel together. At rest an open drawer has no
   transformed containing block, so fixed menus can reach the viewport. */
@media (max-width: 768px) {
  html[data-habitat-layout="compact"] #app-body {
    --hb-phone-drawer: min(26rem, calc(100vw - 3.5rem));
    --hb-phone-rail: calc(4.5rem + env(safe-area-inset-left, 0rem));
    --hb-phone-list: calc(var(--hb-phone-drawer) - var(--hb-phone-rail));
  }
  html[data-habitat-layout="compact"] #app-body [data-haven-region="server-rail"] {
    display: flex; position: fixed; inset: 0 auto 0 0; z-index: 100000;
    width: var(--hb-phone-rail); min-width: var(--hb-phone-rail);
    padding: calc(.5rem + var(--safe-top, env(safe-area-inset-top))) 0 env(safe-area-inset-bottom) env(safe-area-inset-left);
    overflow-y: auto; overscroll-behavior: contain;
  }
  html[data-habitat-layout="compact"] #app-body [data-haven-region="navigation-sidebar"] {
    left: var(--hb-phone-rail); width: var(--hb-phone-list);
    min-width: var(--hb-phone-list); max-width: var(--hb-phone-list);
    padding-bottom: 0; overscroll-behavior: contain;
  }
  html[data-habitat-layout="compact"] #app-body [data-haven-region="context-sidebar"] {
    width: var(--hb-phone-drawer); min-width: var(--hb-phone-drawer); max-width: var(--hb-phone-drawer);
    padding-right: env(safe-area-inset-right); padding-bottom: env(safe-area-inset-bottom);
    translate: 100% 0; overscroll-behavior: contain;
  }
  html[data-habitat-layout="compact"] #app-body :is([data-haven-region="navigation-sidebar"], [data-haven-region="server-rail"]) {
    translate: calc(0rem - var(--hb-phone-drawer)) 0;
  }
  html[data-habitat-layout="compact"] #app-body :is([data-haven-region="server-rail"], [data-haven-region="navigation-sidebar"], [data-haven-region="context-sidebar"]) {
    transform: none;
  }
  /* Motion starts only once the drawers rest closed (_settleDrawers); a busy
     first load would otherwise hold them open while the slide waits for a frame. */
  html[data-habitat-layout="compact"] #app-body[data-habitat-drawer-motion] :is([data-haven-region="server-rail"], [data-haven-region="navigation-sidebar"], [data-haven-region="context-sidebar"]) {
    transition: translate var(--hb-base) var(--hb-ease);
  }
  html[data-habitat-layout="compact"] #app-body.mobile-sidebar-open :is([data-haven-region="server-rail"], [data-haven-region="navigation-sidebar"]),
  html[data-habitat-layout="compact"] #app-body.mobile-right-open [data-haven-region="context-sidebar"] { translate: none; }
  html[data-habitat-layout="compact"] #app-body[data-habitat-dragging="left"] :is([data-haven-region="server-rail"], [data-haven-region="navigation-sidebar"]) {
    translate: calc(var(--hb-drag) - var(--hb-phone-drawer)) 0; transition: none;
  }
  html[data-habitat-layout="compact"] #app-body[data-habitat-dragging="right"] [data-haven-region="context-sidebar"] {
    translate: calc(100% - var(--hb-drag)) 0; transition: none;
  }
  html[data-habitat-layout="compact"] #mobile-overlay {
    display: block; opacity: 0; pointer-events: none; background: var(--hb-scrim);
    transition: opacity var(--hb-base) var(--hb-ease);
  }
  html[data-habitat-layout="compact"] #mobile-overlay.active { opacity: 1; pointer-events: auto; }
  html[data-habitat-layout="compact"] #app-body[data-habitat-dragging] #mobile-overlay {
    opacity: var(--hb-drag-ratio); transition: none;
  }
  html[data-habitat-layout="compact"] #mobile-servers-section { display: none; }
}
/* A voice room has nothing to search, and on a phone its name needs the
   room, so the search button is only brought back for text channels. */
@media (max-width: 768px) {
  /* Limit the banner band even when Branding sets its preferred height inline. */
  html[data-habitat-layout] .main.has-banner:not(.banner-mode-shaded):not(.banner-mode-minimal):not(.banner-mode-transparent) > #server-banner-display {
    max-height: 3rem;
  }
  html[data-habitat-layout="compact"] #mobile-server-dropdown { display: none; }
  html[data-habitat-layout] #header-actions-box[style*="display: flex"] { display: flex !important; padding: 0; gap: 0; }
  html[data-habitat-layout] .channel-header:not(:has(#channel-header-name[data-habitat-voice-title])) #header-actions-box #search-toggle-btn,
  html[data-habitat-layout] [data-habitat-channel-menu] #pinned-toggle-btn,
  html[data-habitat-layout] [data-habitat-channel-menu] #copy-code-btn[style*="inline-flex"] { display: inline-flex !important; }
  [data-habitat-channel-tools] summary, html[data-habitat-layout] #search-toggle-btn {
    width: 2.5rem; height: 2.5rem; justify-content: center; align-items: center;
  }
  [data-habitat-channel-menu] { max-height: 65dvh; overflow: auto; }
}
`;

if (typeof module !== 'undefined') module.exports = HabitatLayout;
if (typeof _win !== 'undefined') _win.HabitatLayout = HabitatLayout;
