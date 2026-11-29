// Emoji pickers: skin tones, the emoji picker, reaction pickers and the
// quick reactions row, and the list of who reacted.

// Emoji skin tones. A tone is a Unicode Fitzpatrick modifier appended to a
// "modifier base" emoji (hands, people, body parts); non-base emoji are left
// untouched. EMOJI_MODIFIER_BASE is the authoritative set from the Unicode
// emoji-data, so the transform stays correct as Haven's emoji lists grow.
// Habitat fork: the composer and reaction browser share Haven's fallback category glyphs.
const catIcons = { 'Smileys':'😀', 'People':'👋', 'Animals':'🐶', 'Food':'🍕', 'Activities':'🎮', 'Travel':'🚀', 'Objects':'💡', 'Symbols':'❤️', 'Platforms':'💻', 'Flags':'🚩', 'Custom':'⭐', 'Favorites':'🌟' };
// Habitat fork: Grafit draws the category controls separately from the emoji a member can insert.
const categoryMarks = { Smileys: 'emoji', People: 'user', Animals: 'paw', Food: 'apple', Activities: 'gamepad',
  Travel: 'globe', Objects: 'box', Symbols: 'heart', Platforms: 'screen', Flags: 'flag', Custom: 'palette', Favorites: 'star' };

// Habitat fork: Haven uses the first search word as the shortcode in its autocomplete.
function emojiLabel(names, emoji) {
  const word = names?.[emoji]?.split(/\s+/)[0]?.replace(/:+$/, '');
  return emoji.startsWith(':') || !word ? emoji : `:${word}:`;
}

function categoryMark(category) {
  const mark = document.createElement('span');
  mark.setAttribute('data-habitat-mark', categoryMarks[category] || 'emoji');
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = catIcons[category] || category.charAt(0);
  return mark;
}

// Habitat fork: the preview shows the toned glyph or image already rendered in the highlighted cell.
function showEmojiPreview(preview, button) {
  preview.replaceChildren();
  if (!button) return;
  const face = document.createElement('span');
  const image = button.querySelector('img');
  if (image) face.appendChild(image.cloneNode(false));
  else face.textContent = button.textContent;
  preview.append(face, button.getAttribute('aria-label'));
}

function pickerPreview(grid, selector) {
  const preview = document.createElement('div');
  preview.className = 'emoji-preview';
  preview.setAttribute('aria-hidden', 'true');
  for (const type of ['pointerover', 'focusin']) {
    grid.addEventListener(type, event => {
      const button = event.target.closest(selector);
      if (button) showEmojiPreview(preview, button);
    });
  }
  return preview;
}

// Habitat fork: measure the styled panel before clamping it beside a thread or pop-out.
function showComposerPicker(picker, anchor) {
  picker.style.display = 'flex';
  picker.dataset.side = 'above';
  if (!anchor) return;
  if (picker.parentElement !== document.body) {
    picker._havenOrigParent = picker.parentElement;
    document.body.appendChild(picker);
  }
  const rect = anchor.getBoundingClientRect();
  const above = rect.top - picker.offsetHeight - 8;
  const top = above >= 8 ? above : Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - picker.offsetHeight - 8));
  picker.dataset.side = top < rect.top ? 'above' : 'below';
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - picker.offsetWidth - 8));
  Object.assign(picker.style, { position: 'fixed', top: top + 'px', left: left + 'px', bottom: 'auto', right: 'auto', zIndex: '100030' });
}

const SKIN_TONE_KEY = 'haven_emoji_skin_tone';
const SKIN_TONE_MODIFIERS = {
  light: '\u{1F3FB}', 'medium-light': '\u{1F3FC}', medium: '\u{1F3FD}',
  'medium-dark': '\u{1F3FE}', dark: '\u{1F3FF}'
};
const EMOJI_MODIFIER_BASE = new Set(
  ('261D 26F9 270A 270B 270C 270D 1F385 1F3C2 1F3C3 1F3C4 1F3C7 1F3CA 1F3CB 1F3CC ' +
   '1F442 1F443 1F446 1F447 1F448 1F449 1F44A 1F44B 1F44C 1F44D 1F44E 1F44F 1F450 ' +
   '1F466 1F467 1F468 1F469 1F46B 1F46C 1F46D 1F46E 1F470 1F471 1F472 1F473 1F474 ' +
   '1F475 1F476 1F477 1F478 1F47C 1F481 1F482 1F483 1F485 1F486 1F487 1F48F 1F491 ' +
   '1F4AA 1F574 1F575 1F57A 1F590 1F595 1F596 1F645 1F646 1F647 1F64B 1F64C 1F64D ' +
   '1F64E 1F64F 1F6A3 1F6B4 1F6B5 1F6B6 1F6C0 1F6CC 1F90C 1F90F 1F918 1F919 1F91A ' +
   '1F91B 1F91C 1F91D 1F91E 1F91F 1F926 1F930 1F931 1F932 1F933 1F934 1F935 1F936 ' +
   '1F937 1F938 1F939 1F93D 1F93E 1F977 1F9B5 1F9B6 1F9B8 1F9B9 1F9BB 1F9CD 1F9CE ' +
   '1F9CF 1F9D1 1F9D2 1F9D3 1F9D4 1F9D5 1F9D6 1F9D7 1F9D8 1F9D9 1F9DA 1F9DB 1F9DC ' +
   '1F9DD 1FAC3 1FAC4 1FAC5 1FAF0 1FAF1 1FAF2 1FAF3 1FAF4 1FAF5 1FAF6 1FAF7 1FAF8')
  .split(' ').map(h => String.fromCodePoint(parseInt(h, 16)))
);

export default {

// Habitat fork: touch sheets take focus without opening the keyboard until the member taps Search.
_focusForPicker(panel, fallback) {
  if (typeof getComputedStyle === 'function' && getComputedStyle(document.documentElement).getPropertyValue?.('--hb-phone-sheets')?.trim()) {
    if (!panel.hasAttribute('tabindex')) {
      panel.setAttribute('tabindex', '-1');
      panel.addEventListener('blur', () => panel.removeAttribute('tabindex'), { once: true });
    }
    panel.focus({ preventScroll: true });
  } else {
    fallback?.focus();
  }
},

// ═══════════════════════════════════════════════════════
// EMOJI PICKER (categorized + searchable)
// ═══════════════════════════════════════════════════════

// Skin-tone preference, cached in memory and mirrored to localStorage
// (same pattern as _getQuickEmojis). Stored as base emoji everywhere; the
// tone is applied only at display and insert time via _toneEmoji.
_getEmojiSkinTone() {
  if (this._skinTone === undefined) this._skinTone = localStorage.getItem(SKIN_TONE_KEY) || 'default';
  return this._skinTone;
},

_saveEmojiSkinTone(tone) {
  this._skinTone = tone;
  localStorage.setItem(SKIN_TONE_KEY, tone);
},

// Apply a specific tone to one emoji. Only single-person "modifier base"
// emoji are toned; multi-person sequences (couples, people holding hands)
// carry more than one base and are left as-is.
_applySkinTone(emoji, tone) {
  const mod = SKIN_TONE_MODIFIERS[tone];
  if (!mod || typeof emoji !== 'string') return emoji;
  // Prefer the set derived from the server's emoji list; fall back to the
  // built-in one when the standard list hasn't loaded.
  const base = this._emojiModifierBase || EMOJI_MODIFIER_BASE;
  const cps = [...emoji];
  if (cps.filter(c => base.has(c)).length !== 1) return emoji;
  const out = [];
  for (let i = 0; i < cps.length; i++) {
    out.push(cps[i]);
    if (base.has(cps[i])) {
      out.push(mod);
      if (cps[i + 1] === '\uFE0F') i++; // skip VS16: the modifier already implies emoji style
    }
  }
  return out.join('');
},

// Apply the user's current tone, used at every render/insert surface.
_toneEmoji(emoji) {
  return this._applySkinTone(emoji, this._getEmojiSkinTone());
},

_getEmojiFavorites() {
  // A malformed stored list reads as no favorites; the server cleans what it saves.
  try { const list = JSON.parse(this._userPrefs?.emoji_favorites || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } // not JSON: no favorites
},
_toggleEmojiFavorite(emoji) {
  if (!this._prefsReceived) return;
  const list = this._getEmojiFavorites();
  const next = list.includes(emoji) ? list.filter(e => e !== emoji) : [emoji, ...list].slice(0, 40);
  this._userPrefs = { ...this._userPrefs, emoji_favorites: JSON.stringify(next) };
  this.socket?.emit('set-preference', { key: 'emoji_favorites', value: this._userPrefs.emoji_favorites });
},
_bindEmojiFavorite(btn, emoji, onChange) {
  let timer = null, held = false;
  // Kept on the app, not the button: a toggle rebuilds the grid, so a late
  // contextmenu from the same long press lands on a new button and would
  // flip the favorite straight back.
  const toggle = () => {
    const now = Date.now(), last = this._emojiFavLast;
    if (last && last.emoji === emoji && now - last.at < 1000) return;
    this._emojiFavLast = { emoji, at: now };
    this._toggleEmojiFavorite(emoji);
    onChange();
  };
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); toggle(); });
  btn.addEventListener('touchstart', () => { held = false; timer = setTimeout(() => { held = true; toggle(); }, 500); }, { passive: true });
  btn.addEventListener('touchend', (e) => { clearTimeout(timer); if (held && e.cancelable) e.preventDefault(); });
  ['touchmove', 'touchcancel'].forEach(ev => btn.addEventListener(ev, () => clearTimeout(timer), { passive: true }));
},
// Where a picked emoji (or a formatting insert) goes: the box being edited,
// or the thread / DM PiP box whose button opened the picker, else the main
// message box. A target that has left the page or is hidden (a closed thread
// or PiP, an edit wiped by a re-render) no longer counts, or every pick would
// vanish into it until a reload.
_emojiInsertTarget() {
  const t = this._activeEditTextarea;
  if (t && t.isConnected && t.getClientRects().length) return t;
  this._activeEditTextarea = null;
  return document.getElementById('message-input');
},

// The main box's own picker buttons send to the main box, not to a thread or
// PiP box that opened the picker earlier. An edit in progress keeps its box.
_aimEmojiAtComposer() {
  const t = this._activeEditTextarea;
  if (t && (t.id === 'thread-input' || t.id === 'dm-pip-input')) this._activeEditTextarea = null;
},

// Habitat fork: reactions and inserted emoji share the member’s tone control.
_addPickerSkinTone(searchRow, refresh) {
  const skinBtn = document.createElement('button');
  skinBtn.className = 'emoji-skin-btn';
  skinBtn.title = t('emoji.skin_tone');
  skinBtn.setAttribute('aria-label', skinBtn.title);
  const skinMenu = document.createElement('div');
  skinMenu.className = 'emoji-skin-menu';
  skinMenu.style.display = 'none';
  // Habitat fork: Escape leaves the tone choices before closing the emoji picker.
  skinBtn.setAttribute('aria-haspopup', 'menu');
  skinBtn.setAttribute('aria-expanded', 'false');
  skinMenu.setAttribute('aria-orientation', 'horizontal');
  const closeSkinMenu = () => {
    skinMenu.style.display = 'none';
    skinBtn.setAttribute('aria-expanded', 'false');
  };
  skinMenu.addEventListener('close', closeSkinMenu);
  const paintSkinBtn = () => { skinBtn.textContent = this._toneEmoji('✋'); };
  paintSkinBtn();
  ['default', 'light', 'medium-light', 'medium', 'medium-dark', 'dark'].forEach(tone => {
    const opt = document.createElement('button');
    opt.className = 'emoji-skin-opt';
    opt.textContent = this._applySkinTone('✋', tone);
    opt.title = t(`emoji.skin_tones.${tone.replace('-', '_')}`);
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this._saveEmojiSkinTone(tone);
      paintSkinBtn();
      closeSkinMenu();
      skinBtn.focus({ preventScroll: true });
      refresh();
    });
    skinMenu.appendChild(opt);
  });
  skinBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (skinMenu.style.display !== 'none') return closeSkinMenu();
    skinMenu.style.display = 'flex';
    skinBtn.setAttribute('aria-expanded', 'true');
    this._focusContextMenu(skinMenu, skinBtn);
  });
  searchRow.appendChild(skinBtn);
  searchRow.appendChild(skinMenu);
},

// Habitat fork: the reaction browser can retry the same optional catalogs as the composer.
_pickerCatalogNotice(catalogs) {
  const states = this._pickerCatalogs || {};
  const failed = catalogs.filter(key => states[key] === 'failed');
  if (failed.length) return HabitatSurface.line(catalogs.includes('Stickers') ? 'surface.stickers_failed' : 'surface.catalog_failed',
    () => failed.forEach(key => this['_load' + key]()));
  if (catalogs.some(key => states[key] === 'loading')) return HabitatSurface.line('thread_list.loading');
  return null;
},

// Habitat fork: every composer surface uses the same section order and provider availability.
_expressionTabs(active, select) {
  const row = document.createElement('div');
  row.className = 'emoji-section-row';
  row.setAttribute('role', 'tablist');
  row.setAttribute('aria-label', t('habitat.expressionTabs'));
  const sections = { gif: 'app.input_bar.gif_label', sticker: 'emoji.section_sticker', emoji: 'emoji.section_emoji' };
  const edit = this._activeEditTextarea;
  const editingMessage = edit && edit.id !== 'thread-input' && edit.id !== 'dm-pip-input';
  // A channel with its text off hides its GIF button; a DM pop-out belongs to another conversation.
  const gifButton = document.getElementById('gif-btn');
  const gifHidden = this._emojiPickerContext !== 'dmpip' && gifButton?.style.display === 'none';
  const gifsAvailable = document.getElementById('gif-picker') && !document.documentElement.hasAttribute('data-no-gif') && !gifHidden;
  if (active !== 'gif' && (editingMessage || !gifsAvailable)) delete sections.gif;
  for (const [section, key] of Object.entries(sections)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'emoji-section-tab' + (active === section ? ' active' : '');
    button.dataset.expression = section;
    button.textContent = t(key);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(active === section));
    button.tabIndex = active === section ? 0 : -1;
    if (active === section) {
      button.id = 'expression-tab-' + section;
      button.setAttribute('aria-controls', 'expression-panel-' + section);
    }
    button.addEventListener('keydown', event => {
      const tabs = [...row.children];
      const index = tabs.indexOf(button);
      const forward = document.documentElement.dir === 'rtl' ? -1 : 1;
      const next = { Home: 0, End: tabs.length - 1, ArrowRight: index + forward, ArrowLeft: index - forward }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      // Habitat fork: arrows explore the tabs. Enter or Space opens the section and its search.
      const target = tabs[(next + tabs.length) % tabs.length];
      for (const tab of tabs) tab.tabIndex = tab === target ? 0 : -1;
      target.focus();
    });
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (active !== section) select(section);
    });
    row.appendChild(button);
  }
  row.addEventListener('focusout', event => {
    if (!row.contains(event.relatedTarget)) {
      for (const tab of row.children) tab.tabIndex = tab.dataset.expression === active ? 0 : -1;
    }
  });
  return row;
},

// Habitat fork: the two main shortcuts share a panel anchored to the field. Only thread and DM buttons need a portal.
_toggleEmojiPicker(anchorEl, opener = anchorEl || document.getElementById('emoji-btn')) {
  const picker = document.getElementById('emoji-picker');
  if (picker.style.display === 'flex') {
    picker.style.display = 'none';
    if (picker._havenOrigParent) {
      picker._havenOrigParent.appendChild(picker);
      picker._havenOrigParent = null;
      ['position', 'top', 'left', 'bottom', 'right', 'z-index'].forEach(p => picker.style.removeProperty(p));
    }
    return;
  }
  if (document.getElementById('gif-picker')?.style.display === 'flex') this._closeGifPicker();
  picker.innerHTML = '';
  this._emojiActiveCategory = this._emojiActiveCategory || Object.keys(this.emojiCategories)[0];
  this._emojiPickerSection = this._emojiPickerSection || 'emoji';

  // Habitat fork: bundled emoji stay usable while optional server catalogs load or retry.
  const stickerSection = this._emojiPickerSection === 'sticker';
  const catalogs = stickerSection ? ['Stickers'] : ['StandardEmojis', 'CustomEmojis'];
  const refreshCatalog = name => {
    if (picker.style.display !== 'flex' || !catalogs.includes(name)) return;
    const search = picker.querySelector('.emoji-search-input');
    const filter = search?.value;
    const previous = document.activeElement;
    const scroll = picker.querySelector('.emoji-grid, .sticker-grid')?.scrollTop || 0;
    picker.style.display = 'none';
    this._toggleEmojiPicker(anchorEl, picker._opener);
    const next = picker.querySelector('.emoji-search-input');
    if (filter && next) { next.value = filter; next.dispatchEvent(new Event('input')); }
    // Habitat fork: a catalog refresh must keep the search the member explicitly focused.
    if (search && previous === search) next?.focus({ preventScroll: true });
    const grid = picker.querySelector('.emoji-grid, .sticker-grid');
    if (grid) grid.scrollTop = scroll;
    if (previous?.isConnected && !picker.contains(previous)) previous.focus({ preventScroll: true });
  };
  picker._catalogRefresh = refreshCatalog;
  // Habitat fork: retain the composer and its opener across expression sections.
  picker._opener = opener;
  const sectionRow = this._expressionTabs(this._emojiPickerSection, key => {
    if (key === 'gif') {
      this._toggleGifPicker(this._emojiPickerContext || 'main', opener);
      return;
    }
    this._emojiPickerSection = key;
    picker.style.display = 'none';
    this._toggleEmojiPicker(anchorEl, opener);
  });
  const notice = this._pickerCatalogNotice(catalogs);
  // Habitat fork: all expression sections start with the same navigation.
  const appendHeader = search => {
    picker.append(sectionRow, search);
    if (notice) picker.appendChild(notice);
  };

  // ── Sticker section ──
  if (this._emojiPickerSection === 'sticker') {
    const stickerSearchRow = document.createElement('div');
    stickerSearchRow.className = 'emoji-search-row';
    const stickerSearch = document.createElement('input');
    stickerSearch.type = 'text';
    stickerSearch.className = 'emoji-search-input';
    stickerSearch.placeholder = t('emoji.sticker_search_placeholder');
    stickerSearch.setAttribute('aria-label', stickerSearch.placeholder);
    stickerSearch.maxLength = 30;
    stickerSearchRow.appendChild(stickerSearch);
    appendHeader(stickerSearchRow);

    const stickers = Array.isArray(this.stickers) ? this.stickers : [];
    const packs = [...new Set(stickers.map(s => s.pack_name || 'General'))].sort((a, b) => a.localeCompare(b));
    this._activeStickerPack = this._activeStickerPack && packs.includes(this._activeStickerPack)
      ? this._activeStickerPack
      : (packs[0] || null);

    const browser = document.createElement('div');
    browser.className = 'emoji-browser';
    browser.id = 'expression-panel-sticker';
    browser.setAttribute('role', 'tabpanel');
    browser.setAttribute('aria-labelledby', 'expression-tab-sticker');
    picker.appendChild(browser);
    if (packs.length > 1) {
      const packRow = document.createElement('div');
      packRow.className = 'sticker-pack-row';
      packs.forEach(pack => {
        const tab = document.createElement('button');
        tab.className = 'sticker-pack-btn' + (pack === this._activeStickerPack ? ' active' : '');
        tab.textContent = pack;
        tab.title = pack;
        tab.addEventListener('click', () => {
          this._activeStickerPack = pack;
          stickerSearch.value = '';
          renderStickers();
          packRow.querySelectorAll('.sticker-pack-btn').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
        });
        packRow.appendChild(tab);
      });
      browser.appendChild(packRow);
    }

    const grid = document.createElement('div');
    grid.className = 'sticker-grid';
    browser.appendChild(grid);

    const self = this;
    function renderStickers(filter) {
      grid.innerHTML = '';
      let list = stickers;
      if (filter) {
        const q = filter.toLowerCase();
        list = stickers.filter(s =>
          (s.name || '').toLowerCase().includes(q) ||
          (s.pack_name || '').toLowerCase().includes(q)
        );
      } else if (self._activeStickerPack) {
        list = stickers.filter(s => (s.pack_name || 'General') === self._activeStickerPack);
      }
      if (list.length === 0) {
        if (notice && !stickers.length) return;
        grid.innerHTML = `<p class="surface-state muted-text emoji-empty" role="status">${
          stickers.length === 0
            ? t('emoji.no_stickers')
            : t('emoji.no_results')
        }</p>`;
        return;
      }
      list.forEach(sticker => {
        const btn = document.createElement('button');
        btn.className = 'sticker-picker-item';
        btn.title = `:${sticker.name}:`;
        btn.innerHTML = `<img src="${self._escapeHtml(sticker.url)}" alt=":${self._escapeHtml(sticker.name)}:" class="sticker-picker-thumb">`;
        btn.addEventListener('click', () => {
          self._sendStickerMessage(sticker.url);
          picker.style.display = 'none';
          if (picker._havenOrigParent) {
            picker._havenOrigParent.appendChild(picker);
            picker._havenOrigParent = null;
            ['position', 'top', 'left', 'bottom', 'right', 'z-index'].forEach(p => picker.style.removeProperty(p));
          }
        });
        grid.appendChild(btn);
      });
    }

    stickerSearch.addEventListener('input', () => {
      const q = stickerSearch.value.trim();
      renderStickers(q || null);
    });

    renderStickers();

    showComposerPicker(picker, anchorEl);
    // Habitat fork: the sticker section can also be the first sheet opened over the keyboard.
    this._focusForPicker(picker, stickerSearch);
    return;
  }

  // ── Emoji section (default) ──

  // Search bar
  const searchRow = document.createElement('div');
  searchRow.className = 'emoji-search-row';
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'emoji-search-input';
  searchInput.placeholder = t('emoji.search_placeholder');
  searchInput.setAttribute('aria-label', searchInput.placeholder);
  searchInput.maxLength = 30;
  searchRow.appendChild(searchInput);

  // Skin-tone selector: a hand button whose glyph reflects the current tone,
  // opening a dropdown of Default + the five tones. Picking one saves the
  // preference and re-renders so every emoji adopts it.
  this._addPickerSkinTone(searchRow, () => renderGrid(searchInput.value.trim() || null));
  appendHeader(searchRow);

  // Build combined categories, custom first so they sit front and centre,
  // then the standard sets.
  const allCategories = { Favorites: [] };
  const hasCustom = this.customEmojis && this.customEmojis.length > 0;
  if (hasCustom) {
    allCategories['Custom'] = this.customEmojis.map(e => `:${e.name}:`);
  }
  Object.assign(allCategories, this.emojiCategories);
  this._emojiActiveCategory = Object.keys(allCategories)[0];

  // Category tabs: clicking scrolls the grid to that section rather than
  // swapping it out, so every category is reachable by scrolling too.
  const tabRow = document.createElement('div');
  tabRow.className = 'emoji-tab-row';
  const catTabs = {};
  const catSections = {}; // cat -> non-sticky section wrapper, our stable scroll anchor
  const setActiveTab = (cat) => {
    for (const [c, tab] of Object.entries(catTabs)) {
      tab.classList.toggle('active', c === cat);
      tab.setAttribute('aria-pressed', String(c === cat));
    }
  };
  for (const cat of Object.keys(allCategories)) {
    const tab = document.createElement('button');
    tab.className = 'emoji-tab' + (cat === this._emojiActiveCategory ? ' active' : '');
    tab.setAttribute('aria-pressed', String(cat === this._emojiActiveCategory));
    tab.appendChild(categoryMark(cat));
    tab.title = t(`emoji.categories.${cat.toLowerCase()}`) || cat;
    // Habitat fork: keyboard and screen-reader users get the category name even while its tooltip is open.
    tab.setAttribute('aria-label', tab.title);
    tab.addEventListener('click', () => {
      if (searchInput.value.trim()) { searchInput.value = ''; renderGrid(); }
      const section = catSections[cat];
      // Scroll to the section wrapper, not its header: the wrapper isn't
      // sticky, so its offsetTop is always the true layout position.
      if (section) {
        grid.scrollTop = section.offsetTop;
        // Move the keyboard highlight to this category's first emoji, so
        // arrowing/Enter continues from where the user just jumped to.
        highlightFirstEmoji(section);
        // Habitat fork: arrows and Enter now belong to the grid that this tab selected.
        grid.focus({ preventScroll: true });
      }
      setActiveTab(cat);
    });
    catTabs[cat] = tab;
    tabRow.appendChild(tab);
  }
  // Habitat fork: the category rail and the scrollable grid share a row below search.
  const browser = document.createElement('div');
  browser.className = 'emoji-browser';
  browser.id = 'expression-panel-emoji';
  browser.setAttribute('role', 'tabpanel');
  browser.setAttribute('aria-labelledby', 'expression-tab-emoji');
  picker.appendChild(browser);
  browser.appendChild(tabRow);

  // Grid
  const grid = document.createElement('div');
  grid.className = 'emoji-grid';
  grid.tabIndex = -1;
  browser.appendChild(grid);
  // Habitat fork: delegate preview events so search and catalog redraws need no per-cell listeners.
  const preview = pickerPreview(grid, '.emoji-item');
  picker.appendChild(preview);

  const self = this;
  function appendEmojiButton(parent, emoji) {
    const btn = document.createElement('button');
    btn.className = 'emoji-item';
    // Check if it's a custom emoji (:name:)
    const customMatch = typeof emoji === 'string' && emoji.match(/^:([a-zA-Z0-9_-]+):$/);
    // Standard emoji get the current skin tone; custom emoji pass through.
    const value = customMatch ? emoji : self._toneEmoji(emoji);
    if (customMatch) {
      const ce = self._findNamedEmoji(customMatch[1]);
      if (ce) {
        btn.innerHTML = `<img src="${self._escapeHtml(ce.url)}" alt=":${self._escapeHtml(ce.name)}:" class="custom-emoji">`;
        btn.title = `:${ce.name}:`;
      } else {
        btn.textContent = emoji;
        btn.title = emoji;
      }
    } else {
      btn.textContent = value;
      btn.title = emojiLabel(self.emojiNames, emoji);
    }
    btn.dataset.emoji = emoji;
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('emoji-fav', self._getEmojiFavorites().includes(emoji));
    self._bindEmojiFavorite(btn, emoji, refreshFavorites);
    btn.addEventListener('click', () => {
      const input = self._emojiInsertTarget();
      if (!input) return;
      const start = input.selectionStart;
      const end = input.selectionEnd;
      input.value = input.value.substring(0, start) + value + input.value.substring(end);
      input.selectionStart = input.selectionEnd = start + value.length;
      // Habitat fork: picking an emoji updates the draft, its height and the phone Send button like typing it.
      input.dispatchEvent(new Event('input', { bubbles: true }));
      // Habitat fork: inserting another emoji leaves the phone sheet above a closed keyboard.
      self._focusForPicker(picker, input);
    });
    parent.appendChild(btn);
  }

  function favoriteList() {
    return self._getEmojiFavorites().filter(e => !/^:[^:]+:$/.test(e) || self._findNamedEmoji(e.slice(1, -1)));
  }
  function refreshFavorites() {
    const q = searchInput.value.trim() || null;
    const top = grid.scrollTop;
    const before = catSections.Favorites?.offsetHeight || 0;
    // The keyboard highlight stays on the emoji it was on (Alt+Enter), not
    // the first one, or the next Enter would insert a favorite instead.
    const active = grid.querySelector('.emoji-item.kb-active');
    const activeEmoji = active?.dataset.emoji;
    const fromFavorites = !!active?.closest('.emoji-cat') && active.closest('.emoji-cat') === catSections.Favorites;
    renderGrid(q);
    grid.scrollTop = top + (q ? 0 : (catSections.Favorites?.offsetHeight || 0) - before);
    if (activeEmoji) {
      const same = [...grid.querySelectorAll('.emoji-item')].filter(el => el.dataset.emoji === activeEmoji);
      const keep = (fromFavorites ? same[0] : same.find(el => el.closest('.emoji-cat') !== catSections.Favorites)) || same[0];
      if (keep) {
        grid.querySelectorAll('.emoji-item.kb-active').forEach(el => el.classList.remove('kb-active'));
        keep.classList.add('kb-active');
        showEmojiPreview(preview, keep);
      }
    }
  }
  // Keyboard nav: highlight the first emoji so arrow keys + Enter work the
  // moment the picker opens (Discord-style). Re-run after every grid render.
  // Pass a section to highlight the first emoji within it (e.g. after a
  // category jump); defaults to the first emoji in the whole grid.
  const highlightFirstEmoji = (scope) => {
    grid.querySelectorAll('.emoji-item.kb-active').forEach(el => el.classList.remove('kb-active'));
    const first = (scope || grid).querySelector('.emoji-item');
    if (first) first.classList.add('kb-active');
    showEmojiPreview(preview, first);
  };

  function renderGrid(filter) {
    grid.innerHTML = '';
    for (const k in catSections) delete catSections[k];
    if (filter) {
      const q = filter.toLowerCase().trim();
      // Search by name, keyword, literal character and punctuation alias,
      // best matches first.
      const matched = new Set(self._emojiSearch(filter));
      // Also search by category name
      for (const [cat, list] of Object.entries(self.emojiCategories)) {
        if (cat.toLowerCase().includes(q)) list.forEach(e => matched.add(e));
      }
      // Search custom emojis by name
      if (self.customEmojis) {
        self.customEmojis.forEach(e => {
          if (e.name.toLowerCase().includes(q)) matched.add(`:${e.name}:`);
        });
      }
      // Search bundled built-in image emoji by name + keywords
      if (self.builtinEmojis) {
        self.builtinEmojis.forEach(e => {
          if (e.name.includes(q) || (e.keywords && e.keywords.toLowerCase().includes(q))) matched.add(`:${e.name}:`);
        });
      }
      if (matched.size === 0) {
        showEmojiPreview(preview, null);
        grid.innerHTML = `<p class="surface-state muted-text emoji-empty" role="status">${t('emoji.no_results')}</p>`;
        return;
      }
      const results = document.createElement('div');
      results.className = 'emoji-cat-grid';
      matched.forEach(e => appendEmojiButton(results, e));
      grid.appendChild(results);
      highlightFirstEmoji();
      return;
    }
    // No filter: render every category as its own section (sticky header +
    // its emoji grid) so scrolling flows through all of them and adjacent
    // headers push each other out cleanly.
    for (const [cat, list] of Object.entries(allCategories)) {
      const section = document.createElement('div');
      section.className = 'emoji-cat';
      const header = document.createElement('div');
      header.className = 'emoji-cat-header';
      header.textContent = t(`emoji.categories.${cat.toLowerCase()}`) || cat;
      section.appendChild(header);
      const items = cat === 'Favorites' ? favoriteList() : list;
      const catGrid = document.createElement(items.length ? 'div' : 'p');
      catGrid.className = items.length ? 'emoji-cat-grid' : 'surface-state emoji-fav-hint muted-text';
      if (!items.length) catGrid.setAttribute('role', 'status');
      // Habitat fork: a touch screen has no right-click or Alt+Enter, so it only explains the long press.
      const touch = window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
      if (!items.length) catGrid.textContent = t(touch ? 'habitat.favoritesHintTouch' : 'emoji.favorites_hint');
      items.forEach(e => appendEmojiButton(catGrid, e));
      section.appendChild(catGrid);
      grid.appendChild(section);
      catSections[cat] = section;
    }
    highlightFirstEmoji();
  }

  // Scroll-spy: highlight the tab of whichever section is at the top. Compares
  // stable offsetTop values against scrollTop, no sticky-poisoned measurements.
  grid.addEventListener('scroll', () => {
    if (searchInput.value.trim()) return;
    const y = grid.scrollTop;
    let current = null;
    for (const cat of Object.keys(catSections)) {
      if (catSections[cat].offsetTop - y <= 8) current = cat;
      else break;
    }
    if (current && current !== self._emojiActiveCategory) {
      self._emojiActiveCategory = current;
      setActiveTab(current);
    }
  });

  searchInput.addEventListener('input', () => {
    const q = searchInput.value.trim();
    renderGrid(q || null);
    if (!q) setActiveTab(self._emojiActiveCategory = Object.keys(allCategories)[0]);
  });

  renderGrid();

  // Arrow-key navigation + Enter to pick, bound once to the picker. Reads its
  // state from the DOM on each keypress so it survives the grid being rebuilt
  // on search/category changes. Enter reuses the emoji's own click handler, so
  // there's a single source of truth for what "picking" an emoji does.
  if (!picker._havenNavBound) {
    picker._havenNavBound = true;
    picker.addEventListener('keydown', (e) => {
      if (picker.style.display === 'none' || e.target.closest('.emoji-skin-menu')) return;
      const items = [...picker.querySelectorAll('.emoji-grid .emoji-item')];
      if (!items.length) return;
      // Habitat fork: Enter on a focused tab or category action must activate that control.
      if (e.key === 'Enter' && e.target.closest('button') && !e.altKey && !e.shiftKey) return;
      const active = picker.querySelector('.emoji-item.kb-active');
      const setActive = (el) => {
        if (!el) return;
        items.forEach(i => i.classList.remove('kb-active'));
        el.classList.add('kb-active');
        // Habitat fork: this key listener survives picker rebuilds, so use the current footer.
        showEmojiPreview(picker.querySelector('.emoji-preview'), el);
        el.scrollIntoView({ block: 'nearest' });
      };
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const idx = active ? items.indexOf(active) : -1;
        if (idx === -1) { setActive(items[0]); return; }
        if (e.key === 'ArrowRight') setActive(items[Math.min(idx + 1, items.length - 1)]);
        else if (e.key === 'ArrowLeft') setActive(items[Math.max(idx - 1, 0)]);
        else setActive(this._emojiGridVerticalNav(items, idx, e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Enter' && e.altKey && active) {
        e.preventDefault();
        active.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      } else if (e.key === 'Enter' && active) {
        e.preventDefault();
        active.click(); // insert the selected emoji (same as clicking it)
        if (e.shiftKey) {
          // Shift+Enter: keep the menu open to pick more; clicking moved focus
          // to the message box, so hand it back to the search field.
          this._focusForPicker(picker, picker.querySelector('.emoji-search-input'));
        } else {
          // Habitat fork: a keyboard user closing the phone sheet returns to its trigger.
          const inPicker = picker.contains(document.activeElement);
          this._toggleEmojiPicker(); // plain Enter closes after one pick
          if (inPicker) picker._opener?.focus({ preventScroll: true });
        }
      }
    });
  }

  // On mobile with the iOS keyboard open, dynamically position the picker
  // above the input area using the visual viewport so it doesn't push
  // content off-screen.
  if (window.innerWidth <= 480 && window.visualViewport) {
    const vvHeight = window.visualViewport.height;
    const inputArea = document.getElementById('message-input-area');
    if (inputArea) {
      const inputRect = inputArea.getBoundingClientRect();
      picker.style.bottom = (window.innerHeight - inputRect.top) + 'px';
    }
  }

  showComposerPicker(picker, anchorEl);
  // Habitat fork: the picker replaces the keyboard on a touch phone.
  this._focusForPicker(picker, searchInput);

  // Always open scrolled to the top, so the view and the keyboard highlight
  // both start on the first category in every browser. Chromium discards the
  // old scroll when the grid is rebuilt; Firefox/Safari can preserve it, which
  // would leave the view on the last-used category while the highlight resets.
  grid.scrollTop = 0;
},

// Find the emoji one visual row above/below the current one (dir: -1 up, 1 down).
// Emoji wrap into rows of varying counts across category sections, so this walks
// by geometry rather than a fixed column count: nearest row wins first, then the
// closest horizontal neighbour in that row.
_emojiGridVerticalNav(items, idx, dir) {
  const cur = items[idx].getBoundingClientRect();
  const curX = cur.left + cur.width / 2;
  const curY = cur.top + cur.height / 2;
  let best = null, bestScore = Infinity;
  for (let i = 0; i < items.length; i++) {
    if (i === idx) continue;
    const r = items[i].getBoundingClientRect();
    const dy = (r.top + r.height / 2) - curY;
    if (dir === 1 ? dy <= 2 : dy >= -2) continue; // must be strictly below/above
    const score = Math.abs(dy) * 1000 + Math.abs((r.left + r.width / 2) - curX);
    if (score < bestScore) { bestScore = score; best = items[i]; }
  }
  return best || items[idx];
},

// ── Reaction popout (who reacted) ─────────────────────

_showReactionPopout(badge) {
  this._hideReactionPopout();
  let users;
  try { users = JSON.parse(badge.dataset.users || '[]'); } catch { return; }
  if (!users.length) return;

  const emoji = badge.dataset.emoji;
  const customMatch = emoji.match(/^:([a-zA-Z0-9_-]+):$/);
  let emojiDisplay = this._escapeHtml(emoji);
  if (customMatch && this.customEmojis) {
    const ce = this.customEmojis.find(e => e.name === customMatch[1]);
    if (ce) emojiDisplay = `<img src="${this._escapeHtml(ce.url)}" alt=":${this._escapeHtml(ce.name)}:" class="custom-emoji reaction-custom-emoji">`;
  }

  const popout = document.createElement('div');
  popout.id = 'reaction-popout';
  popout.className = 'reaction-popout';
  popout._badge = badge;
  popout.innerHTML = `
    <div class="reaction-popout-header">${emojiDisplay} <span class="reaction-popout-count">${users.length}</span></div>
    <div class="reaction-popout-list">
      ${users.map(u => `<div class="reaction-popout-user">${this._escapeHtml(u)}</div>`).join('')}
    </div>
  `;
  document.body.appendChild(popout);

  // Position above the badge
  const rect = badge.getBoundingClientRect();
  popout.style.left = rect.left + 'px';
  popout.style.top = (rect.top - popout.offsetHeight - 6) + 'px';
  // Clamp to viewport
  const pr = popout.getBoundingClientRect();
  if (pr.right > window.innerWidth) popout.style.left = (window.innerWidth - pr.width - 8) + 'px';
  if (pr.left < 0) popout.style.left = '8px';
  if (pr.top < 0) popout.style.top = (rect.bottom + 6) + 'px';
},

_hideReactionPopout() {
  const existing = document.getElementById('reaction-popout');
  if (existing) existing.remove();
},

_getQuickEmojis() {
  const saved = localStorage.getItem('haven_quick_emojis');
  if (saved) {
    try { const arr = JSON.parse(saved); if (Array.isArray(arr) && arr.length === 8) return arr; } catch { /* corrupt saved list: use the defaults below */ }
  }
  const ok = (e) => !/^:[a-zA-Z0-9_-]+:$/.test(e) || !!this._findNamedEmoji?.(e.slice(1, -1));
  const favorites = this._getEmojiFavorites().filter(ok);
  return [...new Set([...(favorites.length ? favorites : this._reactionUsage().filter(ok)), '👍', '👎', '😂', '❤️', '🔥', '💯', '😮', '😢'])].slice(0, 8);
},
_reactionUsage(add) {
  let counts = {};
  try { const c = JSON.parse(localStorage.getItem('haven_reaction_usage') || '{}'); counts = c && typeof c === 'object' && !Array.isArray(c) ? c : {}; } catch { counts = {}; } // private mode or bad data: start counting afresh
  if (add) try { counts[add] = (Number(counts[add]) || 0) + 1; localStorage.setItem('haven_reaction_usage', JSON.stringify(counts)); } catch { return []; } // private mode: usage is not kept
  return Object.keys(counts).filter(k => Number(counts[k]) > 0).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : a > b ? 1 : 0));
},

_saveQuickEmojis(emojis) {
  localStorage.setItem('haven_quick_emojis', JSON.stringify(emojis));
},

// Habitat fork: the quick editor keeps its editable slots, and the full picker keeps favorites and immediate reactions.
_reactionBrowser(favorites, select) {
  // Search bar
  const searchRow = document.createElement('div');
  searchRow.className = 'reaction-full-search';
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.placeholder = t('reactions.search_placeholder');
  searchInput.className = 'reaction-full-search-input';
  searchRow.appendChild(searchInput);
  searchInput.setAttribute('aria-label', searchInput.placeholder);

  // Scrollable emoji grid
  const grid = document.createElement('div');
  grid.className = 'reaction-full-grid';

  const browser = document.createElement('div');
  browser.className = 'emoji-browser';
  const rail = document.createElement('div');
  rail.className = 'reaction-category-rail';
  browser.append(rail, grid);

  const preview = favorites ? pickerPreview(grid, '.reaction-full-btn') : null;
  const emojiBtn = (emoji) => {
    const btn = document.createElement('button');
    btn.className = 'reaction-full-btn';
    btn.dataset.emoji = emoji;
    btn.setAttribute('data-user-content', '');
    const named = this._findNamedEmoji((typeof emoji === 'string' && (emoji.match(/^:([a-zA-Z0-9_-]+):$/) || [])[1]) || '');
    const value = this._toneEmoji(emoji); // custom emoji pass through unchanged
    if (named) { btn.innerHTML = `<img src="${this._escapeHtml(named.url)}" alt="${this._escapeHtml(emoji)}" title="${this._escapeHtml(emoji)}" class="custom-emoji">`; }
    else { btn.textContent = value; btn.title = emojiLabel(this.emojiNames, emoji); }
    btn.setAttribute('aria-label', named ? emoji : btn.title);
    if (favorites) {
      btn.classList.toggle('emoji-fav', this._getEmojiFavorites().includes(emoji));
      this._bindEmojiFavorite(btn, emoji, () => { const top = grid.scrollTop; renderAll(searchInput.value.trim()); grid.scrollTop = top; });
    }
    btn.addEventListener('click', event => { event.stopPropagation(); select(emoji, value); });
    return btn;
  };
  const addSection = (category, emojis) => {
    const label = t(`emoji.categories.${category.toLowerCase()}`) || category;
    const section = document.createElement('div');
    grid.appendChild(section);
    const heading = document.createElement('div');
    heading.className = 'reaction-full-category';
    heading.textContent = label;
    section.appendChild(heading);
    const row = document.createElement('div');
    row.className = 'reaction-full-row';
    emojis.forEach(emoji => row.appendChild(emojiBtn(emoji)));
    section.appendChild(row);
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'emoji-tab';
    tab.appendChild(categoryMark(category));
    tab.title = label;
    tab.setAttribute('aria-label', label);
    tab.addEventListener('click', () => {
      grid.scrollTop = section.offsetTop;
      row.firstElementChild?.focus({ preventScroll: true });
    });
    rail.appendChild(tab);
  };

  const renderAll = (filter) => {
    grid.innerHTML = '';
    rail.replaceChildren();
    const lowerFilter = filter ? filter.toLowerCase() : '';
    const pinned = !favorites || lowerFilter ? [] : this._getEmojiFavorites().filter(e => !/^:[^:]+:$/.test(e) || this._findNamedEmoji(e.slice(1, -1)));
    if (pinned.length) addSection('Favorites', pinned);
    for (const [category, emojis] of Object.entries(this.emojiCategories)) {
      const matching = lowerFilter
        ? emojis.filter(e => this._emojiSearchScore(e, filter) >= 0 || category.toLowerCase().includes(lowerFilter))
        : emojis;
      if (matching.length) addSection(category, matching);
    }
    if (this.customEmojis && this.customEmojis.length > 0) {
      const customMatching = lowerFilter
        ? this.customEmojis.filter(e => e.name.toLowerCase().includes(lowerFilter) || 'custom'.includes(lowerFilter))
        : this.customEmojis;
      if (customMatching.length > 0) addSection('Custom', customMatching.map(ce => `:${ce.name}:`));
    }
    if (preview) showEmojiPreview(preview, grid.querySelector('.reaction-full-btn'));
    if (!grid.firstChild) {
      const none = document.createElement('p');
      // Habitat fork: the no-match notice spans the reaction grid.
      none.className = 'surface-state muted-text emoji-empty';
      none.setAttribute('role', 'status');
      none.textContent = t('emoji.no_results');
      grid.appendChild(none);
    }
  };

  if (preview) this._addPickerSkinTone(searchRow, () => renderAll(searchInput.value.trim()));
  renderAll('');

  // Debounced search
  let searchTimer;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderAll(searchInput.value.trim()), 150);
  });
  const refresh = () => {
    const focused = document.activeElement;
    const glyph = focused?.closest?.('.reaction-full-grid') === grid ? focused.dataset.emoji : null;
    const top = grid.scrollTop;
    renderAll(searchInput.value.trim());
    grid.scrollTop = top;
    if (glyph) {
      const cell = [...grid.querySelectorAll('.reaction-full-btn')].find(button => button.dataset.emoji === glyph);
      (cell || searchInput).focus({ preventScroll: true });
    }
  };
  return { searchRow, searchInput, browser, preview, refresh };
},

_showQuickEmojiEditor(picker, msgEl, msgId) {
  // Remove any existing editor AND any open full picker. Both panels carry the
  // .reaction-full-picker class and both are absolutely positioned at
  // bottom:100%/right:0 on the same message, so leaving one behind stacks two
  // 320px panels on the exact same spot, which reads as "the emoji pane
  // covered everything and I can't reach the slot row". _showFullReactionPicker
  // already clears both directions; this is the missing mirror of that.
  document.querySelectorAll('.quick-emoji-editor, .reaction-full-picker').forEach(el => el.remove());

  const editor = document.createElement('div');
  editor.className = 'quick-emoji-editor reaction-full-picker';
  editor._opener = document.activeElement;

  const title = document.createElement('div');
  title.className = 'reaction-full-category';
  title.textContent = t('emoji.customize_quick_title');
  editor.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'muted-text';
  hint.style.cssText = 'font-size:0.6875rem;padding:0 8px 6px;margin:0';
  hint.textContent = t('emoji.customize_quick_hint');
  editor.appendChild(hint);

  // Current slots
  const current = this._getQuickEmojis();
  const slotsRow = document.createElement('div');
  slotsRow.className = 'quick-emoji-slots';
  let activeSlot = null;

  const renderSlots = () => {
    slotsRow.innerHTML = '';
    current.forEach((emoji, i) => {
      const slot = document.createElement('button');
      slot.className = 'reaction-pick-btn quick-emoji-slot' + (activeSlot === i ? ' active' : '');
      // Check for custom emoji
      const customMatch = emoji.match(/^:([a-zA-Z0-9_-]+):$/);
      if (customMatch && this.customEmojis) {
        const ce = this._findNamedEmoji(customMatch[1]);
        if (ce) {
          slot.innerHTML = `<img src="${this._escapeHtml(ce.url)}" alt="${this._escapeHtml(emoji)}" class="custom-emoji" style="width:20px;height:20px">`;
          slot.title = `:${ce.name}:`;
        } else {
          slot.textContent = emoji;
          slot.title = emoji;
        }
      } else {
        slot.textContent = this._toneEmoji(emoji);
        slot.title = emojiLabel(this.emojiNames, emoji);
      }
      slot.addEventListener('click', (e) => {
        e.stopPropagation();
        activeSlot = i;
        renderSlots();
      });
      slotsRow.appendChild(slot);
    });
  };
  renderSlots();
  editor.appendChild(slotsRow);

  const { browser, searchRow } = this._reactionBrowser(false, emoji => {
    if (activeSlot === null) return;
    current[activeSlot] = emoji;
    this._saveQuickEmojis(current);
    renderSlots();
    resetBtn.style.display = '';
  });
  editor.prepend(searchRow);
  editor.appendChild(browser);

  const resetBtn = document.createElement('button');
  resetBtn.className = 'btn-sm';
  resetBtn.style.cssText = 'margin:8px 8px 0;width:calc(100% - 16px)';
  resetBtn.style.display = localStorage.getItem('haven_quick_emojis') ? '' : 'none';
  resetBtn.textContent = t('emoji.customize_quick_reset');
  resetBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    localStorage.removeItem('haven_quick_emojis');
    current.splice(0, current.length, ...this._getQuickEmojis());
    activeSlot = null;
    resetBtn.style.display = 'none';
    renderSlots();
  });
  editor.appendChild(resetBtn);
  // Done button
  const doneBtn = document.createElement('button');
  doneBtn.className = 'btn-sm btn-accent';
  doneBtn.style.cssText = 'margin:8px;width:calc(100% - 16px)';
  doneBtn.textContent = t('modals.common.done');
  doneBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    editor.remove();
  });
  editor.appendChild(doneBtn);

  msgEl.appendChild(editor);

  // Placement parity with _showReactionPicker. Without this the editor is
  // positioned by CSS alone (always above the message), so opening it on a
  // message near the top of the viewport (or inside a PiP panel, which clips
  // overflow) pushes the slot row off-screen.
  const pipParent = msgEl.closest('.dm-pip-panel, .thread-panel.pip');
  if (pipParent) {
    const msgRect = msgEl.getBoundingClientRect();
    document.body.appendChild(editor);
    editor.style.position = 'fixed';
    editor.style.zIndex = '100021';
    requestAnimationFrame(() => {
      const r = editor.getBoundingClientRect();
      let top = msgRect.top - r.height - 6;
      if (top < 4) top = Math.min(msgRect.bottom + 6, window.innerHeight - r.height - 8);
      // Habitat fork: the entrance follows the side the positioner actually chose.
      editor.dataset.side = top < msgRect.top ? 'above' : 'below';
      editor.style.top = Math.max(4, top) + 'px';
      editor.style.right = Math.max(8, window.innerWidth - msgRect.right) + 'px';
      editor.style.left = 'auto';
      editor.style.bottom = 'auto';
    });
  } else {
    requestAnimationFrame(() => this._keepPopupInView(editor, msgEl));
  }
},

// Keeps a popup that hangs off a message (the quick reaction bar, the quick
// emoji editor) inside the visible part of the message list. Above the
// message comes first, then below it. A message taller than the view, like a
// big image, gets the popup just under its hover toolbar, because below the
// message would be off screen.
_keepPopupInView(el, msgEl) {
  const container = msgEl.closest('#thread-messages, #messages, #dm-pip-messages');
  if (!container || !el.isConnected) return;
  const view = container.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const msg = msgEl.getBoundingClientRect();
  // Habitat fork: the first visible message may already have its picker below the toolbar.
  el.dataset.side = r.top < msg.top ? 'above' : 'below';
  if (r.top >= view.top + 4 && r.bottom <= view.bottom - 4) return;
  const h = r.height;
  let top;
  if (msg.top - h - 6 >= view.top + 4) {
    top = msg.top - h - 6;
  } else if (msg.bottom + 6 + h <= view.bottom - 4) {
    top = msg.bottom + 6;
  } else {
    const bar = msgEl.querySelector('.msg-toolbar');
    const barBottom = bar && bar.offsetParent ? bar.getBoundingClientRect().bottom : msg.top;
    top = Math.max(barBottom + 6, view.top + 4);
  }
  top = Math.max(view.top + 4, Math.min(top, view.bottom - h - 4));
  el.classList.remove('flip-below');
  el.style.top = (top - msg.top) + 'px';
  el.dataset.side = top < msg.top ? 'above' : 'below';
  el.style.bottom = 'auto';
},

_showReactionPicker(msgEl, msgId) {
  const pickerRoot = msgEl?.closest('#dm-pip-messages, #messages, #thread-messages');
  const pickerCode = pickerRoot?.id === 'dm-pip-messages' ? this._activeDMPip : this.currentChannel;
  if (this._channelAllowsReactions && !this._channelAllowsReactions(pickerCode)) {
    this._showToast?.(t('channel_functions.reactions_disabled'), 'info');
    return;
  }

  // Toggle: if this message already has a picker open, close it and bail
  const existingPicker = msgEl.querySelector('.reaction-picker');
  if (existingPicker) {
    this._closeReactionPickers();
    return;
  }

  // One reaction picker at a time: whatever was open goes, with its
  // close-on-click-outside handler.
  this._closeReactionPickers();

  // Disable content-visibility containment so the picker isn't clipped
  msgEl.classList.add('showing-picker');

  const picker = document.createElement('div');
  picker.className = 'reaction-picker';
  picker._opener = document.activeElement;
  const quickEmojis = this._getQuickEmojis();
  quickEmojis.forEach(emoji => {
    const btn = document.createElement('button');
    btn.className = 'reaction-pick-btn';
    btn.setAttribute('data-user-content', '');
    // Check for custom emoji
    const customMatch = emoji.match(/^:([a-zA-Z0-9_-]+):$/);
    const value = this._toneEmoji(emoji); // custom emoji pass through unchanged
    if (customMatch && this.customEmojis) {
      const ce = this._findNamedEmoji(customMatch[1]);
      if (ce) {
        btn.innerHTML = `<img src="${this._escapeHtml(ce.url)}" alt="${this._escapeHtml(emoji)}" class="custom-emoji" style="width:20px;height:20px">`;
        btn.title = `:${ce.name}:`;
      } else {
        btn.textContent = emoji;
        btn.title = emoji;
      }
    } else {
      btn.textContent = value;
      btn.title = emojiLabel(this.emojiNames, emoji);
    }
    btn.addEventListener('click', () => {
      this.socket.emit('add-reaction', { messageId: msgId, emoji: value });
      this._reactionUsage(emoji);
      // Everything goes, not only this row: the full panel opened from its
      // "..." used to stay behind with nothing left to close it.
      this._closeReactionPickers();
    });
    picker.appendChild(btn);
  });

  // "..." button opens the full emoji picker for reactions
  const moreBtn = document.createElement('button');
  moreBtn.className = 'reaction-pick-btn reaction-more-btn';
  moreBtn.textContent = '⋯';
  moreBtn.title = t('emoji.all_emojis_title');
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    this._showFullReactionPicker(msgEl, msgId, picker);
  });
  picker.appendChild(moreBtn);

  // Separator + gear icon for customization
  const sep = document.createElement('span');
  sep.className = 'reaction-pick-sep';
  sep.textContent = '|';
  picker.appendChild(sep);

  const gearBtn = document.createElement('button');
  gearBtn.className = 'reaction-pick-btn reaction-gear-btn';
  const gear = document.createElement('span');
  gear.setAttribute('data-habitat-mark', 'gear');
  gear.setAttribute('aria-hidden', 'true');
  gear.textContent = '⚙️';
  gearBtn.appendChild(gear);
  gearBtn.title = t('emoji.customize_quick_title');
  gearBtn.setAttribute('aria-label', gearBtn.title);
  gearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    this._showQuickEmojiEditor(picker, msgEl, msgId);
  });
  picker.appendChild(gearBtn);

  msgEl.appendChild(picker);

  // PiP context: the dm-pip-panel and pip-mode thread-panel both have
  // `overflow: hidden`, which clips this absolute-positioned picker. Pop the
  // picker out to <body> with fixed positioning so it can render above the
  // floating panel.
  const pipParent = msgEl.closest('.dm-pip-panel, .thread-panel.pip');
  if (pipParent) {
    const msgRect = msgEl.getBoundingClientRect();
    document.body.appendChild(picker);
    picker.style.position = 'fixed';
    picker.style.zIndex = '100020';
    // Provisional placement above the message; flip-below check below
    // adjusts to under the message if there's no room above.
    const place = () => {
      const pickerRect = picker.getBoundingClientRect();
      let top = msgRect.top - pickerRect.height - 6;
      const below = msgRect.bottom + 6;
      const tooHigh = top < 4;
      picker.dataset.side = tooHigh ? 'below' : 'above';
      if (tooHigh) top = below;
      const right = Math.max(8, window.innerWidth - msgRect.right);
      picker.style.top = top + 'px';
      picker.style.right = right + 'px';
      picker.style.left = 'auto';
      picker.style.bottom = 'auto';
    };
    requestAnimationFrame(place);
  }

  requestAnimationFrame(() => {
    if (pipParent) return; // fixed-position branch handles placement
    this._keepPopupInView(picker, msgEl);
  });

  // Habitat fork: Escape is routed to one picker. Outside clicks still use the
  // capture phase: many buttons stop their clicks from bubbling, and a
  // click on one of those used to leave the picker (and the full emoji
  // panel) open. The React button on this message toggles it itself.
  const close = (e) => {
    if (picker.contains(e.target) || e.target.closest('.reaction-full-picker') || e.target.closest('.quick-emoji-editor') ||
               (msgEl.contains(e.target) && e.target.closest('[data-action="react"]'))) {
      return;
    }
    this._closeReactionPickers();
  };
  this._reactionPickerClose = close;
  setTimeout(() => {
    if (this._reactionPickerClose !== close) return;
    document.addEventListener('click', close, true);
  }, 0);
},

// Close every reaction picker: the quick row on a message, the full panel
// and the quick-row editor (both live on <body>), and the listener that
// closes them on an outside click. Also called when the view they were
// opened in goes away (a thread or pop-out DM closing, a channel switch).
_closeReactionPickers() {
  document.querySelectorAll('.reaction-picker, .reaction-full-picker, .quick-emoji-editor').forEach(el => el.remove());
  document.querySelectorAll('.showing-picker').forEach(el => el.classList.remove('showing-picker'));
  this._detachReactionPickerClose();
},

_detachReactionPickerClose() {
  const close = this._reactionPickerClose;
  if (!close) return;
  document.removeEventListener('click', close, true);
  this._reactionPickerClose = null;
},

_showFullReactionPicker(msgEl, msgId, quickPicker) {
  // Remove any existing full picker
  document.querySelectorAll('.reaction-full-picker').forEach(el => el.remove());

  const panel = document.createElement('div');
  panel.className = 'reaction-full-picker';
  panel.id = 'full-reaction-picker';
  panel._opener = quickPicker?.querySelector('.reaction-more-btn') || document.activeElement;

  // Habitat fork: both reaction browsers navigate and search the same category structure.
  const { searchRow, searchInput, browser, preview, refresh } = this._reactionBrowser(true, (emoji, value) => {
    this.socket.emit('add-reaction', { messageId: msgId, emoji: value });
    this._reactionUsage(emoji);
    this._closeReactionPickers();
  });
  const catalogs = ['StandardEmojis', 'CustomEmojis'];
  const heading = document.createElement('div');
  heading.className = 'reaction-full-heading';
  heading.textContent = t('emoji.all_emojis_title');
  panel.append(heading, searchRow, browser, preview);
  let notice = this._pickerCatalogNotice(catalogs);
  if (notice) panel.insertBefore(notice, browser);
  panel._catalogRefresh = name => {
    if (!catalogs.includes(name)) return;
    notice?.remove();
    notice = this._pickerCatalogNotice(catalogs);
    if (notice) panel.insertBefore(notice, browser);
    refresh();
  };

  // Pop to body with fixed positioning so the panel never causes the messages
  // container to scroll-jump when the message is near the top of the viewport.
  document.body.appendChild(panel);
  panel.style.position = 'fixed';
  panel.style.zIndex = '100020';
  panel.style.bottom = 'auto';
  panel.style.right = 'auto';

  requestAnimationFrame(() => {
    const qRect = quickPicker.getBoundingClientRect();
    const panelH = panel.offsetHeight;
    const panelW = panel.offsetWidth;

    // Right-align with the quick picker, clamped to viewport edges
    let left = qRect.right - panelW;
    if (left < 8) left = 8;
    if (left + panelW > window.innerWidth - 8) left = window.innerWidth - panelW - 8;
    panel.style.left = left + 'px';

    // Open above the quick picker if there's room, otherwise open below
    if (qRect.top - 6 >= panelH + 8) {
      panel.style.top = (qRect.top - panelH - 6) + 'px';
      panel.dataset.side = 'above';
    } else {
      panel.style.top = Math.max(8, Math.min(qRect.bottom + 6, window.innerHeight - panelH - 8)) + 'px';
      panel.dataset.side = 'below';
    }
  });
  // Habitat fork: the full reaction sheet follows the composer picker's focus behavior.
  this._focusForPicker(panel, searchInput);
},

};
