// ── Search panel (overhaul phase 1: look-and-feel) ──────────────────────────
// Discord-style search results overlay that sits over the right sidebar
// (voice + member list). The panel persists across channel switches: it only
// truly closes when the user clicks the X. Every navigation just hides/shows
// it, keeping per-context state (open flag, query, results, page, scroll).
//
// Contexts are keyed so public channels share one panel while each DM keeps
// its own independent one:
//   '__public__'   → shared across all non-DM channels (search is/will be global)
//   'dm:<code>'    → one per DM channel
//
// This phase does NOT change how search queries run. Server search still emits
// `search-messages` and DM search is still the client-side cache walk. Results
// just land in this panel via _searchReceiveResults(). Pagination is real UI
// but slices client-side over whatever the query already returned; phase 2
// swaps the slice for a server LIMIT/OFFSET page fetch. See search-overhaul.md.

const SEARCH_PAGE_SIZE = 25;
// has: options the server understands. Seeded here so adding one is a one-liner.
const SEARCH_HAS_OPTIONS = ['image', 'file', 'link', 'video', 'audio'];

import { keepInColumn } from './keep-in-column.js?v=4.29.18';

// Habitat fork: group one server page by channel code, retaining the server's order within each channel.
function groupSearchPage(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.channel_code)) groups.set(row.channel_code, []);
    groups.get(row.channel_code).push(row);
  }
  return [...groups.values()].flat();
}

// Habitat fork: public full-text search matches words independently, while encrypted DMs match the literal query.
// A quoted phrase is marked as one run of words. "OR", "AND", "NOT" and
// "-word" are search syntax, not text the reader typed to find, and a term
// shorter than the index can match (minChars, from search-config) would mark
// stray letters everywhere.
function searchMatchPattern(query, isDM, minChars = 2) {
  const escape = term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (isDM) return query ? new RegExp(escape(query), 'gi') : null;
  const text = query.replace(/\btag:"[^"]+"|\b(?:from|in|has|pinned|before|after|during|tag):\S+|\bmentions:me\b/gi, ' ');
  const shortest = Math.max(2, Number(minChars) || 2);
  const terms = new Map();
  for (const [, minus, phrase, word] of text.matchAll(/(-?)"([^"]*)"|(\S+)/g)) {
    if (phrase !== undefined) {
      const words = phrase.trim().split(/\s+/).filter(Boolean);
      if (!minus && words.join(' ').length >= shortest) terms.set(words.join(' '), words.map(escape).join('\\s+'));
      continue;
    }
    if (word.startsWith('-') || /^(?:OR|AND|NOT)$/.test(word)) continue;
    const bare = word.replace(/^"+|"+$/g, '');
    if (bare.length >= shortest) terms.set(bare, escape(bare));
  }
  // Longest first, so a phrase or longer word wins over a word inside it.
  const kept = [...terms].sort((a, b) => b[0].length - a[0].length).map(([, pattern]) => pattern);
  return kept.length ? new RegExp(kept.join('|'), 'gi') : null;
}

export default {

_searchInit() {
  // Per-context view state. null = never opened / fully closed.
  //   { open, query, results, page, scrollTop, stale }
  this._searchState = Object.create(null);
  // Signature of the channel set we last saw, so a plain reconnect that
  // re-pushes an identical `channels-list` doesn't spuriously mark results
  // stale. Only a real membership/role change invalidates.
  this._searchChannelSig = null;

  const panel = document.getElementById('search-panel');
  if (!panel) return;

  document.getElementById('search-panel-close')?.addEventListener('click', () => this._searchClose());
  document.getElementById('search-page-prev')?.addEventListener('click', () => this._searchGoToPage(-1));
  document.getElementById('search-page-next')?.addEventListener('click', () => this._searchGoToPage(1));
  // Direct page entry: commit on Enter or blur (never per keystroke), so
  // jumping to page 20 is one fetch instead of 19 arrow clicks. Out-of-range
  // and non-numeric input is clamped/reverted in _searchGoToPageAbsolute.
  const pageInput = document.getElementById('search-page-input');
  if (pageInput) {
    pageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this._searchGoToPageAbsolute(pageInput.value); pageInput.blur(); }
    });
    pageInput.addEventListener('blur', () => this._searchGoToPageAbsolute(pageInput.value));
  }
  document.getElementById('search-rerun-btn')?.addEventListener('click', () => this._searchRerun());

  // Remember scroll position within the current context as the user scrolls,
  // so returning to this context restores the exact spot.
  document.getElementById('search-panel-list')?.addEventListener('scroll', (e) => {
    const st = this._searchState[this._searchContextKey()];
    if (st) st.scrollTop = e.target.scrollTop;
  });

  // Right-click a result → Copy link / Delete menu. Images, video and audio
  // keep their own menus (image menu is wired via the shared container loop in
  // app-ui; video/audio fall through to the browser's native save menu), and a
  // live text selection defers to native copy. (search-overhaul phase 3)
  document.getElementById('search-panel-list')?.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.chat-image, video, audio, .file-video, .file-audio')) return;
    const item = e.target.closest('.search-result-item');
    if (!item) return;
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && item.contains(sel.anchorNode)) return;
    this._searchShowContextMenu(e, item);
  });

  this._searchFilterInit();
  // Habitat fork: the counted heading and Jump labels follow a language change on the open panel.
  document.addEventListener('haven:localechange', () => {
    if (panel.style.display === 'flex') this._searchRenderPanel();
  });
},

// Which context the open channel belongs to.
_searchContextKey() {
  const ch = (this.channels || []).find(c => c.code === this.currentChannel);
  return ch && ch.is_dm ? `dm:${this.currentChannel}` : '__public__';
},

// ── State accessors (single entry point so invalidation stays clean) ──
_searchGetState(key) { return this._searchState[key] || null; },
_searchSetState(key, patch) {
  this._searchState[key] = { ...(this._searchState[key] || { open: false, query: '', results: [], page: 1, scrollTop: 0, stale: false, sort: 'newest' }), ...patch };
  return this._searchState[key];
},
_searchClearContext(key) { delete this._searchState[key]; },
// The invalidation entry point wired to `channels-list` (see _searchInvalidate).
// clearAll() will also back live ban/kick handling in phase 2.
_searchClearAll() { this._searchState = Object.create(null); },

// ── Toggle from the header 🔍 button ──
_searchToggle() {
  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  if (st && st.open && !st.inbox) {
    this._searchClose();
  } else {
    // Habitat fork: Search over the Inbox starts an empty query; the Inbox reply is dropped.
    if (st?.inbox) {
      if (key === '__public__') { this._searchNextToken(); clearTimeout(this._searchTimer); this._searchSetLoading(false); }
      this._searchClearContext(key);
    }
    this._searchSetState(key, { open: true });
    const sc = document.getElementById('search-container');
    if (sc) sc.style.display = 'flex';
    const input = document.getElementById('search-input');
    if (input) { input.value = st?.inbox ? '' : st?.query || ''; input.focus(); }
    this._searchRenderPanel();
    this._sfpSync();
  }
},

// User-initiated close (the only real close).
_searchClose() {
  const key = this._searchContextKey();
  const inbox = !!this._searchGetState(key)?.inbox || document.getElementById('search-panel')?.dataset.searchView === 'mentions';
  // Habitat fork: Escape from results also releases the compact drawer and its scrim.
  if (document.getElementById('app-body')?.classList.contains('mobile-right-open')) this._closeMobilePanels?.();
  // Habitat fork: a late public reply must not reopen a dismissed search.
  if (key === '__public__') { this._searchNextToken(); clearTimeout(this._searchTimer); }
  this._searchSetLoading(false);
  this._searchClearContext(key);
  const panel = document.getElementById('search-panel');
  if (panel) panel.style.display = 'none';
  this._searchRestoreSidebar();
  const sc = document.getElementById('search-container');
  if (sc) sc.style.display = 'none';
  const input = document.getElementById('search-input');
  if (input) input.value = '';
  const pop = document.getElementById('search-filter-popover');
  if (pop) pop.style.display = 'none';
  // Habitat fork: closing the Inbox returns to the Mentions button that opened it, while it can take focus.
  const mentions = inbox && this._mentionsOpener;
  if (mentions?.isConnected && mentions.getClientRects().length && !mentions.closest('[inert]')) {
    mentions.focus();
    if (document.activeElement === mentions) return;
  }
  // Habitat fork: the search header button opens the same field on every layout.
  const toggle = document.getElementById('search-toggle-btn');
  (toggle?.closest?.('details:not([open])') ? document.querySelector('[data-habitat-channel-title]') : toggle)?.focus();
},

// Kick off a query for the current context. Public channels hit the server
// (global FTS, one page at a time); DMs walk the local decrypted cache.
_searchRun(query, page = 1) {
  const key = this._searchContextKey();
  // Habitat fork: submitting a query dismisses the filters and retires the previous cards.
  const filters = document.getElementById('search-filter-popover');
  if (filters) filters.style.display = 'none';
  const fresh = this._searchGetState(key)?.query !== query;
  const st = this._searchSetState(key, { open: true, query, stale: false });
  // Habitat fork: a new query is a search, not the Inbox (_mentionsOpen marks its own).
  if (fresh) Object.assign(st, { results: [], total: 0, filters: null, page: 1, scrollTop: 0, inbox: false });
  const ch = (this.channels || []).find(c => c.code === this.currentChannel);
  if (ch && ch.is_dm) {
    this._searchDmCacheLocally(query);
  } else {
    this._requestSearch(st, page);
  }
},

// Habitat fork: keep the wait, failed page and retry with the public search context.
_requestSearch(st, page) {
  clearTimeout(this._searchTimer);
  st.pending = true;
  st.failure = null;
  st.requestPage = page;
  const token = this._searchNextToken();
  this._searchRenderPanel();
  this._searchTimer = setTimeout(() => {
    if (this._searchSeq === token) this._searchFailed('surface.search_failed');
  }, 10000);
  this.socket.emit('search-messages', { code: this.currentChannel, query: st.query, page, sort: st.sort || 'newest', token });
},

_searchFailed(key) {
  const st = this._searchGetState('__public__');
  if (!st?.pending) return;
  clearTimeout(this._searchTimer);
  st.pending = false;
  st.failure = key;
  // Habitat fork: announce the failed next page once, even if presence redraws the panel.
  st.revealFailure = true;
  if (this._searchContextKey() === '__public__') this._searchRenderPanel();
},

// Monotonic token stamped on every server request. The socket handler drops any
// search-results whose token isn't the latest, so a slow earlier query can't
// clobber the panel with stale results.
_searchNextToken() { this._searchSeq = (this._searchSeq || 0) + 1; return this._searchSeq; },

// Build a tag: token, quoting multi-word tags since the server captures a bare
// value with \S+ (tags may contain spaces). (#tagging phase 2)
_tagSearchToken(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  return /\s/.test(n) ? `tag:"${n}"` : `tag:${n}`;
},

// Clicking a tag chip (on a message or a result) opens search and runs exactly
// that tag, nothing else. Tagged messages only exist in non-DM channels, so this
// always lands on the server (global) search path.
_searchByTag(name) {
  const token = this._tagSearchToken(name);
  if (!token) return;
  const sc = document.getElementById('search-container');
  if (sc) sc.style.display = 'flex';
  const input = document.getElementById('search-input');
  if (input) input.value = token;
  this._searchRun(token);
  this._sfpSync?.();
},

// Toggle the "Searching…" indicator. Shown when a server request is in flight,
// hidden once its (matching) response lands. Also makes sure the panel is on
// screen so the indicator is visible for a first search.
_searchSetLoading(on) {
  const panel = document.getElementById('search-panel');
  if (on && panel) { panel.style.display = 'flex'; this._searchEnsureVisible(); }
  const el = document.getElementById('search-panel-loading');
  if (el) el.style.display = on ? 'flex' : 'none';
  document.getElementById('search-panel-list')?.setAttribute('aria-busy', String(on));
},

// The server rejected a search for hitting the per-account rate limit. Stop the
// spinner and let the user know, but keep whatever results are already shown.
_searchOnThrottled() {
  this._searchFailed('header.search_rate_limited');
},

// Results arrive here from the socket handler (public: server-paged, so
// `results` is one page and `total` is the full count) and from DM local
// search (`results` is the full match set, sliced client-side).
_searchReceiveResults(key, { results, total, page, query, filters, isDM } = {}) {
  if (key === '__public__') clearTimeout(this._searchTimer);
  const serverPaged = key === '__public__';
  this._searchSetState(key, {
    open: true,
    query: query != null ? query : (this._searchGetState(key)?.query || ''),
    pending: false, failure: null, results: results || [],
    filters: filters || null,
    isDM: !!isDM,
    serverPaged,
    total: serverPaged ? (total || 0) : (results ? results.length : 0),
    page: page || 1,
    scrollTop: 0,
    stale: false,
  });
  // Only paint if this context is the one on screen.
  if (key === this._searchContextKey()) this._searchRenderPanel();
},

// Prev/next pager. Server-paged contexts re-fetch the page; local (DM) ones
// just slice the cached matches and re-render.
_searchGoToPage(delta) {
  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  if (!st) return;
  const total = st.serverPaged ? (st.total || 0) : (st.results?.length || 0);
  const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const next = Math.min(pages, Math.max(1, (st.page || 1) + delta));
  if (next === st.page) return;
  if (st.serverPaged) {
    this._requestSearch(st, next);
  } else {
    st.page = next;
    st.scrollTop = 0;
    this._searchRenderPanel();
  }
},

// Jump straight to a typed page. Strips non-digits, clamps to [1, pages], and
// reverts the box to the current page on empty/invalid input. Fires at most one
// fetch, and none when the target is already the current page.
_searchGoToPageAbsolute(raw) {
  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  if (!st) return;
  const input = document.getElementById('search-page-input');
  const total = st.serverPaged ? (st.total || 0) : (st.results?.length || 0);
  const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const digits = String(raw).replace(/[^0-9]/g, '');
  let target = parseInt(digits, 10);
  if (!Number.isInteger(target)) {                 // empty / non-numeric → revert
    if (input) input.value = String(st.page || 1);
    return;
  }
  target = Math.min(pages, Math.max(1, target));    // bounds check
  if (target === (st.page || 1)) {                  // no-op (incl. clamped-to-current)
    if (input) input.value = String(st.page || 1);
    return;
  }
  this._searchGoToPage(target - (st.page || 1));    // reuse the arrow path (delta)
},

// Re-run the stored query after invalidation (the refresh banner button).
_searchRerun() {
  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  if (st && st.query) this._searchRun(st.query);
},

// Jump to a result's message. Global search spans channels, so switch to the
// message's channel first when it isn't the current one, then jump once its
// history loads (same pattern as the ?channel=&message= deep link).
_searchJumpTo(code, msgId) {
  if (!msgId) return;
  // Habitat fork: reveal the destination behind the Inbox or the compact results drawer.
  if (document.getElementById('search-panel')?.dataset.searchView === 'mentions') this._searchClose();
  else if (document.getElementById('app-body')?.classList.contains('mobile-right-open')) this._closeMobilePanels?.();
  if (code && code !== this.currentChannel) {
    this.switchChannel(code);
    // Habitat fork: a second navigation during the history load cancels this jump.
    setTimeout(() => { if (this.currentChannel === code) this._jumpToMessage(msgId); }, 600);
  } else {
    this._jumpToMessage(msgId);
  }
},

// Called from switchChannel: hide/show the panel for the new context.
_searchOnChannelSwitch() {
  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  const sc = document.getElementById('search-container');
  const input = document.getElementById('search-input');
  if (st && st.open) {
    // Habitat fork: the Inbox keeps the header field closed and empty.
    if (sc) sc.style.display = st.inbox ? 'none' : 'flex';
    if (input) input.value = st.inbox ? '' : st.query || '';
    this._searchRenderPanel();
  } else {
    document.getElementById('search-panel').style.display = 'none';
    this._searchRestoreSidebar();
    if (sc) sc.style.display = 'none';
    if (input) input.value = '';
  }
  // Popover follows the box and only shows for public channels (hidden in DMs).
  this._sfpSync();
},

// channels-list arrived. The user's channel set changing (add/remove) can make
// cached rows outlive their access. Signature-gate it so a plain reconnect that
// re-pushes an identical list doesn't false-trigger, then mark stale.
_searchInvalidate(channels) {
  const sig = (channels || []).map(c => c.code).sort().join(',');
  if (this._searchChannelSig === null) { this._searchChannelSig = sig; return; }
  if (sig === this._searchChannelSig) return;
  this._searchChannelSig = sig;
  this._searchMarkStale();
},

// Force the PUBLIC search context stale regardless of the channel signature.
// Used when the user's channel set or their own roles/permissions change; that
// can revoke access without altering which channels appear in the list, so the
// signature wouldn't catch it. Only the public context is touched: DM search is
// local, E2E, and per-DM, so server roles/channel membership never affect it.
// Re-run rebuilds correctly since the server re-authorizes every query.
// (See search-overhaul.md.)
_searchMarkStale() {
  const st = this._searchState['__public__'];
  if (!st || !st.open || !(st.results?.length || st.query)) return;
  // Habitat fork: a reply for the previous permissions cannot replace the refresh prompt.
  clearTimeout(this._searchTimer);
  this._searchNextToken();
  st.pending = false;
  st.failure = null;
  st.stale = true;
  st.results = [];
  // Only repaint if the public panel is the one on screen; if a DM is open the
  // stale banner shows when the user switches back (via _searchOnChannelSwitch).
  if (this._searchContextKey() === '__public__') this._searchRenderPanel();
},

// The panel overlays the right sidebar, so a collapsed sidebar would hide it.
// Temporarily un-collapse it when the panel shows; _searchRestoreSidebar puts
// the user's preference back when it hides. Mobile portrait has no search bar,
// so only the desktop collapse state is handled. (search-overhaul)
_searchEnsureVisible() {
  const rs = document.getElementById('right-sidebar');
  if (rs && rs.classList.contains('collapsed') && !this._searchForcedExpand) {
    this._applySidebarCollapsed?.(false);
    this._searchForcedExpand = true;
  }
},
_searchRestoreSidebar() {
  if (this._searchForcedExpand) {
    this._applySidebarCollapsed?.(localStorage.getItem('haven-sidebar-collapsed') === '1');
    this._searchForcedExpand = false;
  }
},

// ── Filter picker popover (phase 3) ──────────────────────────────────────
// Appears with the search box on public channels. Clicking a filter chip opens
// a client-rendered list (members / channels / has options) with a prefix
// filter; picking one appends its token to the search input and re-runs. Lists
// come from client state only (this._lastOnlineUsers, this.channels) so they
// naturally reflect what the user can see; the server still re-authorizes.
_searchFilterInit() {
  const pop = document.getElementById('search-filter-popover');
  if (!pop) return;
  // Habitat fork: use the same choices for typing and browsing, with native button activation.
  const input = document.getElementById('search-input');
  input?.addEventListener('input', () => this._sfpSuggest(input, pop));
  // Habitat fork: keyboard focus offers the same options as clicking the header field.
  const offer = () => {
    if (this._searchContextKey() !== '__public__') return;
    this._sfpSuggest(input, pop);
    if (pop.style.display === 'none') { this._sfpShowRoot(); pop.style.display = 'flex'; keepInColumn(pop); }
  };
  input?.addEventListener('focus', offer);
  input?.addEventListener('click', offer);
  const container = document.getElementById('search-container');
  container?.addEventListener('focusout', () => {
    // Removing a focused history row briefly releases focus before its neighbour receives it.
    queueMicrotask(() => { if (!container.contains(document.activeElement)) pop.style.display = 'none'; });
  });
  const navigate = event => {
    if (event.isComposing || !['ArrowDown', 'ArrowUp'].includes(event.key) ||
        pop.style.display !== 'flex' || event.target.type === 'date') return;
    const choices = [...pop.querySelectorAll('button, input[type="date"]')].filter(button => button.getClientRects().length);
    if (!choices.length) return;
    const index = choices.indexOf(document.activeElement);
    const down = event.key === 'ArrowDown';
    const origin = index < 0 && !down ? 0 : index;
    const next = (origin + (down ? 1 : -1) + choices.length) % choices.length;
    event.preventDefault();
    const firstValue = down && event.target === input && pop.querySelector('.sfp-picker')?.style.display === 'flex'
      ? choices.find(choice => choice.matches('.sfp-item, #sfp-date-input')) : null;
    (firstValue || choices[next]).focus();
  };
  input?.addEventListener('keydown', navigate);
  pop.addEventListener('keydown', navigate);
  // Habitat fork: Enter on an unfinished operator ("from:", "in:ge") takes the first
  // suggestion, as in Discord, instead of searching for the bare operator.
  input?.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || pop.style.display !== 'flex') return;
    if (!/(?:^|\s)[a-z]+:[^\s]*$/i.test(input.value)) return;
    const first = [...pop.querySelectorAll('.sfp-picker .sfp-item')].find(item => item.getClientRects().length);
    if (!first) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    first.click();
  }, true);
  pop.querySelectorAll('.sfp-chip[data-sfp-filter]').forEach(chip => {
    chip.addEventListener('click', () => {
      const f = chip.dataset.sfpFilter;
      // pinned is a plain boolean: no sub-picker, append straight away.
      if (f === 'pinned') this._sfpAppend('pinned:true');
      else this._sfpOpenPicker(f);
    });
  });
  // Habitat fork: the layout places the original sort controls above the results.
  document.getElementById('sfp-sort')?.querySelectorAll('.sfp-sort-btn').forEach(b => {
    b.addEventListener('click', () => this._searchSetSort(b.dataset.sort));
  });
  // Habitat fork: return focus to the query when Back hides its picker.
  document.getElementById('sfp-back')?.addEventListener('click', () => { this._sfpShowRoot(); input?.focus(); });
  const fbox = document.getElementById('sfp-filter-input');
  fbox?.addEventListener('input', () => this._sfpRenderList(this._sfpActive, fbox.value.trim()));
  document.getElementById('sfp-date-apply')?.addEventListener('click', () => this._sfpApplyDate());
  document.getElementById('sfp-date-input')?.addEventListener('keydown', (e) => {
    // Habitat fork: Enter follows Apply so a compact search reveals the results drawer too.
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('sfp-date-apply')?.click(); }
  });
  // Filter button toggles the popover open/closed (separate from the 🔍 button).
  document.getElementById('search-filter-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const hidden = pop.style.display === 'none' || !pop.style.display;
    if (hidden) { this._sfpShowRoot(); pop.style.display = 'flex'; keepInColumn(pop); }
    else pop.style.display = 'none';
  });
  // Click outside the search box hides the popover (without closing search).
  document.addEventListener('click', (e) => {
    if (pop.style.display === 'none') return;
    const sc = document.getElementById('search-container');
    const toggle = document.getElementById('search-toggle-btn');
    if (sc && !sc.contains(e.target) && !toggle?.contains(e.target)) pop.style.display = 'none';
  });
},

// Show the popover with the search box, but only for public channels; filters
// don't apply to local DM search.
_sfpSync() {
  const pop = document.getElementById('search-filter-popover');
  if (!pop) return;
  const ch = (this.channels || []).find(c => c.code === this.currentChannel);
  const open = document.getElementById('search-container')?.style.display === 'flex';
  const show = open && !(ch && ch.is_dm);
  const btn = document.getElementById('search-filter-btn');
  if (btn) btn.style.display = show ? '' : 'none';
  // Habitat fork: opening the Inbox shows its messages without covering them with search filters.
  if (show && document.getElementById('search-panel')?.style.display !== 'flex') { this._sfpShowRoot(); pop.style.display = 'flex'; keepInColumn(pop); }
  else pop.style.display = 'none';
},

// Habitat fork: complete the token at the caret without dropping the surrounding search.
_sfpSuggest(input, pop) {
  if (this._searchContextKey() !== '__public__') return;
  this._sfpShowRoot();
  const caret = input.selectionStart ?? input.value.length;
  const left = input.value.slice(0, caret);
  const fragment = /(?:^|\s)(tag:"[^"]*|[^\s"]*)$/i.exec(left)?.[1];
  const chips = [...pop.querySelector('.sfp-chips').querySelectorAll('button')];
  const key = chip => chip.dataset.sfpFilter || 'mentions';
  const token = chip => ({ pinned: 'pinned:true', mentions: 'mentions:me' })[key(chip)] || key(chip) + ':';
  const prefix = fragment?.toLowerCase();
  const matches = chips.filter(chip => prefix !== undefined &&
    (token(chip).startsWith(prefix) || prefix.startsWith(key(chip) + ':') && token(chip).endsWith(':')));
  if (!matches.length) { pop.style.display = 'none'; return; }
  const tail = input.value.slice(caret);
  const suffix = prefix.startsWith('tag:"') ? /^[^"]*"?/.exec(tail)[0] : /^\S*/.exec(tail)[0];
  this._sfpRange = { query: input.value, start: caret - fragment.length, end: caret + suffix.length };
  for (const chip of chips) chip.hidden = !matches.includes(chip);
  const type = key(matches[0]);
  if (prefix.startsWith(type + ':') && token(matches[0]).endsWith(':')) {
    let value = fragment.slice(type.length + 1);
    if (type === 'from') value = value.replace(/^@/, '');
    if (type === 'in') value = value.replace(/^#/, '');
    if (type === 'tag') value = value.replace(/^"/, '');
    this._sfpOpenPicker(type, value);
  }
  pop.style.display = 'flex';
  keepInColumn(pop);
},

_sfpShowRoot() {
  // Habitat fork: reopening Filters restores every chip after an inline completion.
  this._sfpRange = null;
  document.getElementById('sfp-root').querySelectorAll('.sfp-chip').forEach(chip => { chip.hidden = false; });
  document.getElementById('sfp-root').style.display = 'flex';
  document.getElementById('sfp-picker').style.display = 'none';
  this._sfpActive = null;
  this._sfpRenderSort();
  this._sfpRenderRecent();
},

// Habitat fork: typing a value leaves the caret in the query and shares the chip picker.
_sfpOpenPicker(type, term) {
  this._sfpActive = type;
  document.getElementById('sfp-root').style.display = 'none';
  document.getElementById('sfp-picker').style.display = 'flex';
  const isDate = ['before', 'after', 'during'].includes(type);
  const fbox = document.getElementById('sfp-filter-input');
  const dwrap = document.getElementById('sfp-date-wrap');
  const list = document.getElementById('sfp-list');
  // Habitat fork: a new picker starts without rows from the previous filter.
  if (list) list.replaceChildren();
  if (isDate) {
    // Date filters take a YYYY-MM-DD value from a native date input, not a list.
    if (fbox) fbox.style.display = 'none';
    if (dwrap) dwrap.style.display = 'flex';
    const di = document.getElementById('sfp-date-input');
    if (di) {
      di.setAttribute('aria-label', t(`habitat.searchFilter_${type}`));
      di.value = /^\d{4}-\d{2}-\d{2}$/.test(term) ? term : '';
      if (term === undefined) di.focus();
    }
  } else {
    if (fbox) { fbox.style.display = term === undefined ? '' : 'none'; fbox.value = term || ''; }
    if (dwrap) dwrap.style.display = 'none';
    this._sfpRenderList(type, term || '');
    if (term === undefined) fbox?.focus();
  }
},

// Append a date filter (before:/after:/during:) from the date input.
_sfpApplyDate() {
  const di = document.getElementById('sfp-date-input');
  const v = di && di.value;   // native date input already gives YYYY-MM-DD
  if (!v || !this._sfpActive) return;
  this._sfpAppend(`${this._sfpActive}:${v}`);
},

// Sort is a query parameter (not a token). Set it on the public context and
// re-run the current query so results reorder immediately.
_searchSetSort(sort) {
  if (!['newest', 'oldest', 'relevant'].includes(sort)) return;
  const key = this._searchContextKey();
  const st = this._searchGetState(key) || this._searchSetState(key, {});
  st.sort = sort;
  this._sfpRenderSort();
  if (st.query) this._searchRun(st.query, 1);
},

_sfpRenderSort() {
  const st = this._searchGetState(this._searchContextKey());
  const cur = (st && st.sort) || 'newest';
  document.getElementById('sfp-sort')?.querySelectorAll('.sfp-sort-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.sort === cur);
    b.setAttribute('aria-pressed', String(b.dataset.sort === cur));
  });
},

// ── Recent searches (client-only, localStorage) ──
_searchLoadRecent() {
  // Habitat fork: keep local history with the signed-in member on a shared browser.
  const key = 'habitat_search_history_' + this.user.id;
  // Haven's list belonged to no account. It moves once, into the first
  // account without its own history, and then leaves the browser.
  try {
    const shared = localStorage.getItem('haven_recent_searches');
    if (shared !== null) {
      localStorage.removeItem('haven_recent_searches');
      let rows = null;
      try { rows = JSON.parse(shared); } catch { /* a corrupt list is dropped */ }
      rows = Array.isArray(rows) ? rows.filter(q => typeof q === 'string' && q.trim()).slice(0, 6) : [];
      if (rows.length && localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(rows));
    }
  } catch { /* storage unavailable */ }
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows.filter(q => typeof q === 'string').slice(0, 6) : [];
  } catch { return []; }
},
// Habitat fork: remember submitted public searches for the filter popup.
_searchSaveRecent(query) {
  query = (query || '').trim();
  if (!query || this._searchContextKey() !== '__public__') return;
  const list = [query, ...this._searchLoadRecent().filter(q => q !== query)].slice(0, 6);
  try { localStorage.setItem('habitat_search_history_' + this.user.id, JSON.stringify(list)); } catch { /* quota */ }
},
// Recent list lives at the top of the popover, only when the box is empty.
_sfpRenderRecent() {
  const box = document.getElementById('sfp-recent');
  if (!box) return;
  const input = document.getElementById('search-input');
  const recent = (input && input.value.trim()) ? [] : this._searchLoadRecent();
  if (!recent.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = 'flex';
  box.innerHTML = `<span class="sfp-label">${t('header.recent')}</span>` +
    recent.map(q => `<div class="sfp-recent-row"><button type="button" class="sfp-recent-item" data-q="${this._escapeHtml(q)}">${this._escapeHtml(q)}</button>
      <button type="button" class="sfp-remove" aria-label="${this._escapeHtml(t('habitat.removeRecentSearch', { query: q }))}">×</button></div>`).join('');
  // Habitat fork: deleting a single search keeps the next history action in reach.
  box.querySelectorAll('.sfp-remove').forEach((button, index) => button.addEventListener('click', event => {
    event.stopPropagation();
    const remaining = this._searchLoadRecent().filter(query => query !== recent[index]);
    try { localStorage.setItem('habitat_search_history_' + this.user.id, JSON.stringify(remaining)); } catch { return; }
    this._sfpRenderRecent();
    const buttons = box.querySelectorAll('.sfp-remove');
    (buttons[Math.min(index, buttons.length - 1)] || input)?.focus();
  }));
  box.querySelectorAll('.sfp-recent-item').forEach(b => b.addEventListener('click', () => {
    if (input) { input.value = b.dataset.q; input.focus(); }
    document.getElementById('search-filter-popover').style.display = 'none';
    this._searchSaveRecent(b.dataset.q);
    this._searchRun(b.dataset.q);
  }));
},

// Build the entry list for a filter type, prefix-filtered by term. Each entry:
// { label, sub, token }. Dumb startsWith prefix match, no fuzzy search.
_sfpRenderList(type, term) {
  const list = document.getElementById('sfp-list');
  if (!list) return;
  // tag: options come from the server vocabulary, not client state, so they take
  // a debounced async path of their own.
  if (type === 'tag') return this._sfpRenderTagList(term);
  const p = (term || '').toLowerCase();
  let entries = [];

  if (type === 'from') {
    const seen = new Set();
    entries = (this._lastOnlineUsers || [])
      // Habitat fork: the roster can send display names, but from: accepts only one unquoted word.
      .filter(u => u?.username && !/\s/.test(u.username) && !seen.has(u.username) && seen.add(u.username))
      .map(u => ({ label: this._getNickname(u.id, u.username), sub: '@' + u.username, token: `from:${u.username}`, key: u.username, avatar: u.avatar }))
      .filter(e => !p || e.key.toLowerCase().startsWith(p) || e.label.toLowerCase().startsWith(p));
  } else if (type === 'in') {
    // Habitat fork: typing a channel code narrows the same rows as typing a name.
    entries = (this.channels || [])
      .filter(c => c && !c.is_dm)
      .map(c => ({ label: c.name, sub: `(${c.display_code || c.code})`, token: `in:#${c.code}`, key: c.name || '',
        icon: (this._isVoiceOnlyChannel?.(c.code) ? 'voice' : 'hash') + (c.is_private ? '-locked' : '') }))
      .filter(e => !p || e.key.toLowerCase().startsWith(p) || e.token.slice(4).toLowerCase().startsWith(p));
  } else if (type === 'has') {
    // Habitat fork: present translated media names while keeping the server's token spelling.
    entries = SEARCH_HAS_OPTIONS
      .map(h => ({ label: t(`habitat.searchHas_${h}`), sub: `has:${h}`, token: `has:${h}`, key: h }))
      .filter(e => !p || e.key.startsWith(p) || e.label.toLowerCase().startsWith(p));
  }

  if (!entries.length) {
    list.innerHTML = `<div class="surface-state sfp-empty" role="status">${t('header.filter_no_matches')}</div>`;
    return;
  }
  // Habitat fork: members and channels keep their visual identity while the query is being composed.
  const portrait = entry => {
    if (type === 'in') return `<span aria-hidden="true" class="sfp-channel-icon" style="--sfp-icon:var(--hb-icon-${entry.icon})">#</span>`;
    if (type !== 'from') return '';
    const face = entry.avatar ? `<img src="${this._escapeHtml(entry.avatar)}" width="24" height="24" alt="" loading="lazy">` : this._escapeHtml(entry.label.slice(0, 1));
    return `<span aria-hidden="true" class="sfp-avatar">${face}</span>`;
  };
  list.innerHTML = entries.slice(0, 100).map(e =>
    `<button type="button" class="sfp-item" data-token="${this._escapeHtml(e.token)}">
       ${portrait(e)}<span>${this._escapeHtml(e.label)}</span><span class="sfp-item-sub">${this._escapeHtml(e.sub)}</span>
     </button>`).join('');
  list.querySelectorAll('.sfp-item').forEach(item => {
    item.addEventListener('click', () => this._sfpAppend(item.dataset.token));
  });
},

// Tag picker list: debounced lookup against the server vocabulary (reusing the
// composer's search-upload-tags handler, so it shares the tagSearch rate limit).
// Picking one appends a correctly-quoted tag: token. (#tagging phase 2)
_sfpRenderTagList(term) {
  const list = document.getElementById('sfp-list');
  if (!list) return;
  clearTimeout(this._sfpTagTimer);
  const q = (term || '').trim();
  // Habitat fork: a tag reply belongs to the filter and query that requested it.
  const accept = HabitatSurface.tagQuery(list);
  this._sfpTagTimer = setTimeout(() => {
    if (this._sfpActive !== 'tag') return;   // picker changed while waiting
    this.socket.timeout(10000).emit('search-upload-tags', { query: q, code: this.currentChannel }, (err, res) => {
      if (this._sfpActive !== 'tag') return;
      if (!accept(err, res, () => this._sfpRenderTagList(q))) return;
      const tags = (res && res.tags) || [];
      if (!tags.length) {
        // No tag starts with what they typed. Offer to run the search anyway.
        if (q) {
          list.innerHTML = `<button type="button" class="sfp-item sfp-search-removed" data-token="${this._escapeHtml(this._tagSearchToken(q))}">${this._escapeHtml(t('tags.search_removed'))}</button>`;
          list.querySelector('.sfp-search-removed')?.addEventListener('click', (e) => this._sfpAppend(e.currentTarget.dataset.token));
        } else {
          list.innerHTML = `<div class="surface-state sfp-empty" role="status">${t('header.filter_no_matches')}</div>`;
        }
        return;
      }
      list.innerHTML = tags.slice(0, 100).map(tg =>
        `<button type="button" class="sfp-item" data-token="${this._escapeHtml(this._tagSearchToken(tg.name))}">
           <span>${this._escapeHtml(tg.name)}</span>
         </button>`).join('');
      list.querySelectorAll('.sfp-item').forEach(item => {
        item.addEventListener('click', () => this._sfpAppend(item.dataset.token));
      });
    });
  }, 250);
},

// Append a filter token to the search input and re-run the search.
_sfpAppend(token) {
  const input = document.getElementById('search-input');
  if (!input) return;
  // Habitat fork: selecting a suggestion replaces the partial token and records the completed query.
  const range = this._sfpRange;
  if (range?.query === input.value) {
    input.setRangeText(token + ' ', range.start, range.end + (/^\s/.test(input.value.slice(range.end)) ? 1 : 0), 'end');
  } else {
    input.value = (input.value.trimEnd() + ' ' + token).trimStart() + ' ';
  }
  this._searchSaveRecent(input.value);
  input.focus();
  this._sfpShowRoot();
  this._searchRun(input.value.trim());
},

_searchRenderPanel() {
  const panel = document.getElementById('search-panel');
  const list  = document.getElementById('search-panel-list');
  const count = document.getElementById('search-panel-count');
  const pager = document.getElementById('search-panel-pager');
  const banner = document.getElementById('search-panel-banner');
  if (!panel || !list || !count) return;

  const key = this._searchContextKey();
  const st = this._searchGetState(key);
  // Habitat fork: opening the field offers filters until the member submits a query.
  if (!st?.open || !st.query) {
    delete panel.dataset.searchView;
    panel.style.display = 'none';
    this._searchRestoreSidebar();
    return;
  }
  // Habitat fork: the Inbox shares the authorized mentions query, pager, deadline and Retry.
  const inbox = key === '__public__' && st.inbox === true;
  panel.dataset.searchView = inbox ? 'mentions' : key === '__public__' ? 'public' : 'dm';
  const title = inbox ? t('habitat.inboxTitle') : t('header.results');
  panel.style.display = 'flex';
  this._searchEnsureVisible();

  this._searchSetLoading(!!st.pending);
  // Habitat fork: the first wait sits under the header. Later waits sit below the existing rows.
  list.hidden = !!st.pending && !st.results.length;
  const oldFailure = list.querySelector('.search-request-error');
  if (st.failure && oldFailure && list._shownResults === st.results) return;
  oldFailure?.remove();
  const showFailure = () => {
    if (!st.failure) return;
    const line = HabitatSurface.line(st.failure, () => this._requestSearch(st, st.requestPage));
    line.classList.add('search-request-error');
    list.appendChild(line);
    // Habitat fork: expose the next page’s retry without moving keyboard focus.
    if (st.results.length && st.revealFailure) line.scrollIntoView?.({ block: 'nearest' });
    st.revealFailure = false;
  };
  if (st.pending || st.failure) {
    if (!st.results.length) {
      list._shownResults = null;
      list.replaceChildren();
      count.textContent = title;
      if (pager) pager.style.display = 'none';
      if (banner) banner.style.display = 'none';
    }
    if (!st.results.length || list._shownResults === st.results) {
      showFailure();
      return;
    }
  }

  // Stale banner (invalidated by a channels-list change).
  if (st.stale) {
    list._shownResults = null;
    if (banner) banner.style.display = 'flex';
    list.innerHTML = '';
    count.textContent = title;
    if (pager) pager.style.display = 'none';
    return;
  }
  if (banner) banner.style.display = 'none';

  // Server-paged (public) contexts already hold just the current page and a
  // separate total; local (DM) contexts hold every match and slice here.
  const results = st.results || [];
  const total = st.serverPaged ? (st.total || 0) : results.length;
  const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  st.page = Math.min(st.page || 1, pages);
  const start = (st.page - 1) * SEARCH_PAGE_SIZE;
  const pageRows = st.serverPaged ? results : results.slice(start, start + SEARCH_PAGE_SIZE);

  // Header count (+ filter tags for channel searches).
  document.querySelectorAll('#search-filter-popover [data-sfp-filter]').forEach(chip => {
    chip.classList.toggle('active', !!st.filters?.[chip.dataset.sfpFilter]);
  });
  let filterInfo = '';
  if (st.filters) {
    const tags = [];
    if (st.filters.from)   tags.push(`<span class="search-filter-tag">from:${this._escapeHtml(st.filters.from)}</span>`);
    if (st.filters.in)     tags.push(`<span class="search-filter-tag">in:#${this._escapeHtml(st.filters.in)}</span>`);
    if (st.filters.has)    tags.push(`<span class="search-filter-tag">has:${this._escapeHtml(st.filters.has)}</span>`);
    if (st.filters.pinned === 'true') tags.push(`<span class="search-filter-tag">pinned</span>`);
    if (st.filters.after)  tags.push(`<span class="search-filter-tag">after:${this._escapeHtml(st.filters.after)}</span>`);
    if (st.filters.before) tags.push(`<span class="search-filter-tag">before:${this._escapeHtml(st.filters.before)}</span>`);
    if (st.filters.during) tags.push(`<span class="search-filter-tag">during:${this._escapeHtml(st.filters.during)}</span>`);
    if (st.filters.tag)    tags.push(`<span class="search-filter-tag">tag:${this._escapeHtml(st.filters.tag)}</span>`);
    if (st.filters.mentions) tags.push('<span class="search-filter-tag">mentions:me</span>');
    if (tags.length) filterInfo = `<div class="search-filter-tags">${tags.join(' ')}</div>`;
  }
  const localTag = st.isDM ? ` <span class="search-filter-tag">${t('header.search_dm_local_tag')}</span>` : '';
  const resultCount = t(total === 1 ? 'habitat.searchResultOne' : 'habitat.searchResultMany', { n: total });
  count.innerHTML = inbox ? `${title}<span class="search-inbox-tab">${t('habitat.tabMentions')} · ${total}</span>`
    : `${st.query ? resultCount : title}${localTag}${filterInfo}`;

  // Habitat fork: use one matcher for snippet placement and visible marks.
  const highlight = searchMatchPattern(st.query || '', st.isDM, this._searchMinChars);

  // Habitat fork: mentions keep their time order and identify every destination.
  const ordered = inbox || !st.serverPaged ? pageRows : groupSearchPage(pageRows);
  const server = this.serverSettings?.server_name || this.serverSettings?.server_name_effective || 'Habitat';
  list.innerHTML = total === 0
    ? `<p class="surface-state muted-text" role="status">${t(!st.query ? 'surface.search_prompt' : inbox ? 'surface.mentions_empty' : 'header.search_no_results')}</p>`
    : ordered.map((r, index, rows) => {
        // Habitat fork: the heading's tooltip repeats the name it shows, never the channel's private code.
        const chan = key === '__public__' && r.channel_code && (inbox || rows[index - 1]?.channel_code !== r.channel_code)
          ? `<h3 class="search-result-channel" title="#${this._escapeHtml(r.channel_name || r.channel_code)}">#${this._escapeHtml(r.channel_name || r.channel_code)}${inbox ? ` <small>${this._escapeHtml(server)}</small>` : ''}</h3>`
          : '';
        // Display-only thread badge on results that are thread parents. The
        // server attaches thread_count (a grouped COUNT); users open it by
        // jumping to the message. (search-overhaul phase 3)
        const thread = (r.thread_count > 0)
          ? `<span class="search-result-thread" title="${t('header.search_thread_replies', { count: r.thread_count })}"><span data-habitat-mark="thread" aria-hidden="true">🧵</span> ${r.thread_count}</span>`
          : '';
        // Render the body through the real message formatter so images, video,
        // audio, spoilers, mentions and links look exactly like chat. The
        // .message-content class opts the row into the shared media/embed CSS
        // and lets _fetchLinkPreviews find its links. Content is deferred-embed
        // marked below so page links don't auto-fetch. (search-overhaul phase 3)
        // Habitat fork: use the result channel's known role and the author's account portrait.
        const rosterMember = this._onlineByChannel?.get(r.channel_code)?.find(u => String(u.id) === String(r.user_id));
        const member = rosterMember || this._memberById?.(r.user_id);
        const channelRole = (!r.channel_code || r.channel_code === this.currentChannel ? member : rosterMember)?.role;
        const role = channelRole && (localStorage.getItem('haven-role-display') || 'colored-name') === 'colored-name' ? channelRole : null;
        const name = this._getNickname(r.user_id, r.username);
        const color = role?.color ? this._safeColor(role.color, 'var(--text-primary)') : 'var(--text-primary)';
        const photo = r.avatar || member?.avatar;
        return `
        ${chan}<article class="search-result-item" data-msg-id="${r.id}" data-user-id="${this._escapeHtml(String(r.user_id ?? ''))}" data-channel-code="${this._escapeHtml(r.channel_code || '')}">
          <button type="button" class="search-result-jump">${t('habitat.searchJump')}</button>
          <span class="search-result-face" aria-hidden="true">${photo ? `<img src="${this._escapeHtml(photo)}" width="32" height="32" alt="" loading="lazy">` : !r.user_id ? this._escapeHtml(name.slice(0, 1)) : ''}</span>
          <div class="search-result-byline"><span class="search-result-author" title="${this._escapeHtml(name)}" style="color:${color}">${role ? this._roleNameHtml(role, name) : this._escapeHtml(name)}</span>
            <span class="search-result-time"${this._timeAttr(r.created_at)}>${this._formatTime(r.created_at)}</span>${thread}</div>
          <div class="message-content search-result-content">${this._formatContent(r.content)}</div>
          ${this._renderAttachmentTags ? this._renderAttachmentTags(r.attachmentTags) : ''}
        </article>`;
      }).join('');

  // Post-render passes: highlight matched text, defer link embeds behind Load
  // buttons, then wire uploaded video/audio the same way the channel view does.
  list.querySelectorAll('.search-result-item').forEach(item => {
    const content = item.querySelector('.search-result-content');
    // Habitat fork: a long plain message previews the words around the match. Rich
    // results keep their original links, spoilers, attachments and embed controls.
    if (content && !content.childElementCount && content.textContent.length > 220) {
      const text = content.textContent;
      if (highlight) highlight.lastIndex = 0;
      const match = highlight?.exec(text);
      const start = Math.max(0, (match?.index || 0) - 60);
      const end = start + Math.max(220, (match?.[0].length || 0) + 100);
      content.textContent = (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
    }
    if (highlight) this._searchHighlightTextNodes(content, highlight);
    this._searchDeferEmbeds(item);
    // Row click jumps to the message, but never when the click lands on
    // interactive content (media, links, the Load button, or the thread badge).
    // Those have their own behaviour and must not trigger a jump.
    item.addEventListener('click', (e) => {
      if (e.target.closest('a, img, video, audio, .chat-image, .file-video, .file-audio, .link-preview, .search-load-embed, .search-result-thread, .spoiler, .message-tag')) return;
      this._searchJumpTo(item.dataset.channelCode, parseInt(item.dataset.msgId, 10));
    });
  });
  this._setupVideos(list);
  list._shownResults = results;

  // Pager: only when more than one page.
  if (pager) {
    if (pages > 1) {
      pager.style.display = 'flex';
      const input = document.getElementById('search-page-input');
      if (input && document.activeElement !== input) input.value = String(st.page);
      const totalEl = document.getElementById('search-page-total');
      if (totalEl) totalEl.textContent = t('header.search_page_of', { pages });
      document.getElementById('search-page-prev').disabled = st.page <= 1;
      document.getElementById('search-page-next').disabled = st.page >= pages;
    } else {
      pager.style.display = 'none';
    }
  }

  // Restore scroll spot.
  list.scrollTop = st.scrollTop || 0;
  showFailure();
},

// Habitat fork: mark visible message text inside its original links and formatting without changing their actions.
_searchHighlightTextNodes(root, re) {
  if (!root || !re) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (n.parentElement && n.parentElement.closest('button, mark, .spoiler:not(.revealed), .link-preview, .search-load-embed')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const targets = [];
  let node;
  while ((node = walker.nextNode())) targets.push(node);
  targets.forEach(textNode => {
    const text = textNode.nodeValue;
    re.lastIndex = 0;
    if (!re.test(text)) return;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
      if (m.index === re.lastIndex) re.lastIndex++;   // guard against zero-width match loop
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    textNode.parentNode.replaceChild(frag, textNode);
  });
},

// Mark every page link in a result as deferred and drop a Load button after it,
// so nothing unfurls until the user opts in. Same skip-list as
// _fetchLinkPreviews: inline images and internal URLs never get a button.
_searchDeferEmbeds(item) {
  const content = item.querySelector('.search-result-content');
  if (!content) return;
  const seen = new Set();
  content.querySelectorAll('a[href]').forEach(link => {
    const url = link.href;
    if (seen.has(url)) return;
    seen.add(url);
    if (/\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(url)) return;
    if (/^https:\/\/media\d*\.giphy\.com\//i.test(url)) return;
    if (/^https:\/\/(media|c)\.tenor\.com\//i.test(url)) return;
    if (url.startsWith(window.location.origin)) return;
    if (link.nextElementSibling && link.nextElementSibling.classList.contains('search-load-embed')) return;
    link.dataset.embedDeferred = '1';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-load-embed';
    btn.textContent = t('header.search_load_embed');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._searchLoadEmbed(btn, link, item);
    });
    link.insertAdjacentElement('afterend', btn);
  });
},

// Load button handler: clear the deferred flag on just this link, then re-run
// the real preview pass (which now renders this one card via the shared cache
// + scheduler). The button is removed once its card is on the way.
_searchLoadEmbed(btn, link, item) {
  delete link.dataset.embedDeferred;
  btn.remove();
  this._fetchLinkPreviews(item);
},

// Result right-click menu: Copy link (when the channel is linkable) and Delete
// (same global check the channel toolbar uses; the server re-authorises per the
// result's own channel). Delete targets the result's channel_code, not the open
// channel, since results are cross-channel. (search-overhaul phase 3)
_searchShowContextMenu(e, item) {
  this._searchHideContextMenu();
  const msgId = parseInt(item.dataset.msgId, 10);
  const code = item.dataset.channelCode;
  if (!msgId || !code) return;
  const isOwn = String(item.dataset.userId) === String(this.user?.id);
  const canShareLink = !!this._canShareChannelLink?.(code);
  const canDelete = isOwn || this.user?.isAdmin || this._canModerate() || this._hasPerm('delete_message');

  const items = [];
  // Habitat fork: Grafit draws search actions with its shared line icons.
  if (canShareLink) items.push(`<button class="channel-ctx-item" data-action="copy-link"><span>${t('msg_toolbar.copy_link')}</span></button>`);
  if (canDelete) {
    if (items.length) items.push('<hr class="channel-ctx-sep">');
    items.push(`<button class="channel-ctx-item danger" data-action="delete"><span>${t('msg_toolbar.delete')}</span></button>`);
  }
  if (!items.length) return;   // nothing actionable → leave the native menu

  e.preventDefault();
  const menu = document.createElement('div');
  menu.id = 'search-context-menu';
  menu.className = 'channel-ctx-menu';
  menu.innerHTML = items.join('');
  menu.style.left = e.clientX + 'px';
  menu.style.top  = e.clientY + 'px';
  document.body.appendChild(menu);
  // Habitat fork: search-result actions use the message menu's keyboard controls.
  this._focusContextMenu?.(menu, item.querySelector('.search-result-jump') || item);
  const rect = menu.getBoundingClientRect();
  if (rect.right  > window.innerWidth)  menu.style.left = (window.innerWidth  - rect.width  - 8) + 'px';
  if (rect.bottom > window.innerHeight) menu.style.top  = (window.innerHeight - rect.height - 8) + 'px';

  menu.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    this._searchHideContextMenu();
    if (action === 'copy-link') {
      this._copyChannelLink(code, msgId);
    } else if (action === 'delete') {
      if (await this._showConfirmModal(t('confirm.delete_message'), '', { danger: true, confirmLabel: t('msg_toolbar.delete') })) {
        // Row removal is driven by the server's message-deleted broadcast, so
        // it only disappears on a confirmed delete. (search-overhaul phase 3)
        this.socket.emit('delete-message', { messageId: msgId, channelCode: code });
      }
    }
  });

  const closer = (ev) => {
    if (ev && ev.type !== 'scroll' && menu.contains(ev.target)) return;
    this._searchHideContextMenu();
  };
  this._searchCtxCloser = closer;
  setTimeout(() => {
    document.addEventListener('click', closer, true);
    document.addEventListener('contextmenu', closer, true);
    document.getElementById('search-panel-list')?.addEventListener('scroll', closer, true);
  }, 0);
},

_searchHideContextMenu() {
  document.getElementById('search-context-menu')?.remove();
  if (this._searchCtxCloser) {
    document.removeEventListener('click', this._searchCtxCloser, true);
    document.removeEventListener('contextmenu', this._searchCtxCloser, true);
    document.getElementById('search-panel-list')?.removeEventListener('scroll', this._searchCtxCloser, true);
    this._searchCtxCloser = null;
  }
},

// Drop a message from cached search results after the server confirms its
// delete (message-deleted broadcast). Ids are globally unique, so match on id;
// re-render only when the currently visible context actually changed.
_searchRemoveResult(channelCode, messageId) {
  if (!this._searchState || !Number.isInteger(messageId)) return;
  const activeKey = this._searchContextKey();
  let activeChanged = false;
  for (const key of Object.keys(this._searchState)) {
    const st = this._searchState[key];
    if (!st || !Array.isArray(st.results)) continue;
    const before = st.results.length;
    st.results = st.results.filter(r => r.id !== messageId);
    const removed = before - st.results.length;
    if (removed > 0) {
      if (st.serverPaged && typeof st.total === 'number') st.total = Math.max(0, st.total - removed);
      if (key === activeKey) activeChanged = true;
    }
  }
  if (activeChanged) this._searchRenderPanel();
},

};
