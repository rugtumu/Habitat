'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { parseHtml } = require('./fakeDom');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const app = read('public/app.html');
const css = read('themes/habitat-grafit.theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);

function hasRule(selector, declarations) {
  assert.ok(rules.some(([s, body]) => s.includes(selector) && declarations.every(d => body.includes(d))),
    selector + ' should set ' + declarations.join(', '));
}

test('thread groups and composer share a face column and density-dependent spacing in both panel modes', () => {
  hasRule('#thread-panel .thread-msg-row', ['gap: var(--thread-gap)', 'padding: .25rem 0']);
  hasRule('#thread-panel .thread-input-area', ['gap: var(--thread-gap)', 'margin: .5rem var(--thread-inset)']);
  hasRule('#thread-emoji-btn', ['width: var(--thread-face)']);
  for (const density of ['compact', 'spacious']) hasRule('html[data-haven-density="' + density + '"] #thread-panel', ['--thread-gap:']);
  assert.match(app, /id="thread-emoji-btn"[^\n]*\n\s*<textarea[^>]*id="thread-input"/);
  hasRule('#thread-messages:empty + .thread-status', ['display: block']);
  hasRule('#thread-messages[data-failed] + .thread-status .thread-empty', ['display: none']);
  hasRule('#threads-list-body .thread-list-row', ['padding: .75rem', 'border-radius: var(--radius)']);
});

test('wide thread panels share a reading measure and forum list cards keep a static unread mark', () => {
  hasRule('#thread-panel', ['--thread-reading-inset: max(var(--thread-inset), calc((100% - 44rem) / 2))']);
  hasRule('#thread-panel #thread-messages', ['padding-inline: var(--thread-reading-inset)']);
  hasRule('#thread-panel .thread-input-area', ['margin-inline: var(--thread-reading-inset)']);
  hasRule('#messages.forum-view .forum-unread-dot', ['animation: none', 'box-shadow: none']);
  hasRule('#messages.forum-view:not(.forum-feed, .forum-gallery) .forum-topic-thumb-empty', ['display: none']);
  hasRule('#messages.forum-view:not(.forum-feed, .forum-gallery) .forum-topic-meta', ['flex-wrap: wrap']);
  hasRule('#thread-forum-bar .thread-forum-text', ['overflow-wrap: anywhere']);
});

test('search and both pin lists share keyboard rows, with separate permission-gated unpin actions', () => {
  const search = read('public/js/modules/app-search.js');
  const pins = read('public/js/modules/app-message-tools.js');
  for (const row of ['.search-result-item', '.pinned-item']) {
    hasRule(row, ['padding: .75rem', 'border-radius: var(--radius)']);
    hasRule(row, ['outline: .125rem solid var(--accent)']);
  }
  assert.match(search, /<article class="search-result-item"[^>]*>\s*<button type="button" class="search-result-jump">/);
  assert.match(pins, /<article class="pinned-item" data-msg-id=/);
  assert.match(pins, /<button class="pinned-jump-btn btn-xs" type="button"/);
  assert.match(pins, /canUnpin \? `<button class="pinned-unpin-btn/);
  hasRule('.pinned-item:is(:hover, :focus-within) .pinned-item-actions', ['opacity: 1']);
  hasRule('#search-filter-popover .sfp-sort-btn.active', ['color: var(--accent)']);
  hasRule('#search-panel .search-result-content mark', ['background: var(--accent-glow)']);
});

test('a narrow DM reserves the closed search button and opens a usable field', () => {
  const band = css.split('@media (min-width: 769px) and (max-width: 1100px) {').at(-1).split('@media')[0];
  assert.match(band, /\.viewing-dm [^{]+:has\(#search-container\[style\*="none"\]\) \{\s*flex: none; width: var\(--hb-header-control\)/);
  assert.match(band, /#search-container\[style\*="none"\] > #search-input \{ display: none/);
  assert.match(band, /:has\(#search-container\[style\*="flex"\]\) \{\s*flex: none; width: 14rem; max-width: none/);
  hasRule('body.viewing-dm .channel-header', ['box-shadow: none']);
  hasRule('.viewing-dm #dm-private-tag', ['display: none']);
  hasRule('#habitat-dm-profile .profile-popup-banner:not(.has-banner-image)', ['background-color: var(--cover)']);
});

test('pins and threads use bounded header popouts in both Grafit palettes', () => {
  hasRule('#message-area > #pinned-panel', ['width: min(26rem, calc(100% - .75rem))', 'position-anchor: --hb-pins',
    'inset-inline-end: .375rem', 'var(--hb-popover-edge)', 'box-shadow: var(--hb-elev-popover)']);
  hasRule('#pinned-count[data-count]::after', ['content: attr(data-count)']);
  hasRule('.pinned-list', ['--hb-empty-mark: var(--hb-icon-pin)']);
  hasRule('.pinned-item-actions > button', ['min-height: 2.75rem', 'min-width: 2.75rem']);
  hasRule('#threads-list-modal > .media-gallery-modal', ['width: min(26rem, calc(100% - 1rem))',
    'position-anchor: --hb-threads', 'max-height: calc(100dvh', 'env(safe-area-inset-bottom']);
  hasRule('#threads-list-body .thread-list-name::before', ['mask: var(--hb-icon-thread)']);
  hasRule('#threads-list-modal.modal-overlay', ['background: transparent']);
  hasRule('#threads-list-modal > .media-gallery-modal', ['resize: none']);
  hasRule('#threads-list-modal #threads-list-sort', ['appearance: none']);
  hasRule('#threads-list-unread-only:checked::before', ['mask: var(--hb-icon-check)']);
  hasRule('#pinned-count[data-count="0"]::after', ['display: none']);
  hasRule('#threads-list-modal #threads-list-search', ['flex-basis: 100%']);
});

test('gallery tiles keep the size preference, filename caption and selection outline', () => {
  hasRule('#media-gallery-body .media-gallery-grid', ['gap: .5rem', 'var(--media-tile']);
  hasRule('#media-gallery-body .media-grid-item', ['border-radius: var(--radius)']);
  hasRule('.media-grid-item.selected', ['outline: .125rem solid var(--accent)']);
  hasRule('.media-grid-item:not(:hover, :focus-within) .media-grid-name', ['display: none']);
  assert.equal(read('public/js/modules/app-media-gallery.js').match(/class="media-grid-name">\$\{esc\(fileName\(it\)\)\}/g).length, 2);
});

test('search cards expose Jump on keyboard focus and touch, and only desktop floats the Inbox', () => {
  hasRule('#search-panel-list .search-result-item', ['background: var(--bg-secondary)', 'border: .0625rem solid var(--border)']);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*#search-panel-list \.search-result-item:not\(:hover, :focus-within\) \.search-result-jump \{ opacity: 0/);
  hasRule('[data-habitat-fixed-members="desktop"] > #search-panel[data-search-view="mentions"]', ['width: min(26rem', 'box-shadow: var(--hb-elev-popover)']);
  hasRule('#search-panel .sfp-sort-btn[aria-pressed="true"]', ['background: var(--bg-active)']);
  assert.match(read('plugins/HabitatLayout.plugin.js'), /#search-panel:not\(\[data-search-view="public"\]\) > #sfp-sort \{ display: none/);
});

test('both palettes give every popover one surface, hairline, elevation and directional entrance', () => {
  for (const surface of ['.haven-tooltip', '.channel-ctx-menu', '.user-context-menu', '.image-context-menu', '.voice-user-menu',
    '.user-ctx-submenu', '#channel-functions-panel', '[data-habitat-menu]', '[data-habitat-channel-menu]', '#status-picker',
    '#emoji-picker', '#gif-picker', '.reaction-picker', '.reaction-full-picker', '.emoji-chooser',
    '.mention-dropdown', '.emoji-dropdown', '.slash-dropdown', '#search-filter-popover', '.profile-popup:not(.has-profile-theme)',
    '.mobile-server-menu', '.emoji-skin-menu', '.msg-toolbar-overflow', '.thread-msg-overflow', '#gif-slash-picker']) {
    hasRule(surface, ['border: .0625rem solid var(--hb-popover-edge)', 'background: var(--hb-popover-surface)',
      'box-shadow: var(--hb-elev-popover)', 'animation: hb-popover var(--hb-fast)']);
  }
  assert.match(css, /--hb-popover-surface: var\(--bg-card\)/);
  assert.match(css, /--hb-popover-edge: var\(--border-light\)/);
  hasRule('.haven-tooltip', ['--hb-popover-surface: var(--hb-media-surface)', 'font: 500 var(--hb-text-sm)', 'padding: .5rem .75rem']);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import [^;]*habitat-grafit\.theme\.css/);
  assert.match(read('public/js/modules/app-emoji-picker.js'), /quick-emoji-editor reaction-full-picker/);
  assert.match(app, /id="channel-dropdown" class="mention-dropdown"/);
});

test('the emoji, reaction and GIF pickers adapt their targets to touch', () => {
  hasRule(':is(#emoji-picker, #gif-picker, .reaction-picker, .reaction-full-picker)',
    ['--picker-cell: 2rem']);
  for (const picker of ['#emoji-picker', '#gif-picker', '.reaction-picker', '.reaction-full-picker']) {
    hasRule(picker, ['border-radius: var(--hb-radius-lg)']);
  }
  assert.match(css, /@media \(pointer: coarse\)\s*\{\s*:is\(#emoji-picker,[^{]+\{ --picker-cell: 2.5rem/);
  hasRule('.reaction-picker .reaction-pick-btn', ['width: var(--picker-cell)', 'border-radius: var(--radius-sm)']);
  hasRule('#gif-grid', ['columns: 2', 'column-gap: .5rem']);
  hasRule('[data-habitat-sheet]:is(#emoji-picker, #gif-picker)', ['height: min(50dvh, 24rem)']);
  hasRule(':is(#status-picker, [data-habitat-sheet])[data-habitat-sheet]', ['max-height: 70dvh', 'overscroll-behavior: contain']);
});

test('message actions have one drawn mark and quick reactions keep a centred five-cell strip', () => {
  for (const action of ['react', 'reply', 'quote', 'thread', 'copy-link', 'copy-href', 'edit', 'pin', 'unpin',
    'edit-tags', 'select-messages', 'archive', 'unarchive', 'highlight-on', 'highlight-off', 'nsfw', 'unnsfw', 'edit-role-menu', 'delete']) {
    hasRule('[data-action="' + action + '"]', ['--hb-message-mark: var(--hb-icon-']);
  }
  const marks = '.channel-ctx-item > :is(.ctx-icon, [data-habitat-mark])';
  hasRule('#message-context-menu ' + marks, ['flex: 0 0 1.125rem', 'width: 1.125rem', 'height: 1.125rem']);
  hasRule('#message-context-menu[data-habitat-sheet] ' + marks, ['flex-basis: 1.25rem', 'width: 1.25rem', 'height: 1.25rem']);
  hasRule('#message-context-menu .ctx-icon', ['font-size: 0', 'mask: var(--hb-message-mark']);
  hasRule('#message-context-menu .ctx-icon > *', ['display: none']);
  hasRule('#message-context-menu [data-habitat-quick-react]', ['border-block-end: .0625rem solid var(--hb-popover-edge)']);
  const strip = '#message-context-menu [data-habitat-quick-react] button';
  hasRule(strip, ['place-content: center', 'gap: 0', 'padding: 0', 'min-height: 2rem']);
  hasRule(strip, ['min-height: 2.75rem']);
  assert.match(read('plugins/HabitatLayout.plugin.js'), /\[data-habitat-quick-react\] \{\s*display: grid; grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
});

test('composer and toolbar settings use compact lists with a hairline between adjacent rows', () => {
  hasRule('#settings-modal :is(#composer-buttons-list, #toolbar-order-list)', ['gap: 0']);
  hasRule('#settings-modal .toolbar-order-list > .toolbar-order-item', ['border: 0', 'border-radius: 0', 'background: transparent']);
  hasRule('#settings-modal .toolbar-order-item + .toolbar-order-item', ['border-block-start: .0625rem solid var(--border)']);
  hasRule('#settings-modal .toolbar-order-move', ['width: 2.75rem', 'height: 2.75rem']);
});

test('both media viewers use one toolbar, scrim and set of target sizes', () => {
  hasRule(':is(#image-lightbox, #video-lightbox)', ['background: var(--hb-scrim)', 'animation: hb-fade var(--hb-base)']);
  hasRule(':is(.lightbox-img, .lightbox-video)', ['border-radius: var(--hb-radius-lg)', 'box-shadow: var(--hb-elev-dialog)', 'animation: hb-pop-dialog var(--hb-base)']);
  hasRule('.image-lightbox .lightbox-bar button', ['width: 2.5rem', 'height: 2.5rem']);
  hasRule('.image-lightbox .lightbox-nav', ['width: 3rem', 'height: 3rem']);
  for (const file of ['app-media', 'app-media-gallery']) assert.match(read('public/js/modules/' + file + '.js'), /this\._lightboxBar\(/);
});

test('a send refusal wraps beside its shield above the composer', () => {
  hasRule('.habitat-send-refused:not([hidden])', ['align-items: center', 'gap: .5rem', 'overflow-wrap: anywhere', 'color: var(--text-primary)']);
  hasRule('.habitat-send-refused::before', ['width: 1rem; height: 1rem', 'flex: none', 'background: var(--danger)', 'mask: var(--hb-icon-shield)']);
});

test('Link Server and admin recovery remain operable inside the login disclosure', () => {
  const source = read('public/index.html');
  const form = parseHtml(source.match(/<form id="login-form"[\s\S]*?<\/form>/)[0])[0];
  const details = form.children.find(node => node.tag === 'details');
  assert.ok(details && !('hidden' in details.attrs) && !details.attrs.style);
  assert.equal(details.children[0].tag, 'summary');
  assert.equal(details.children[0].children[0].text, 'Other ways to sign in');
  const actions = details.children.slice(1);
  assert.deepEqual(actions.map(node => node.attrs['data-tab'] || node.attrs.id), ['sso', 'admin-recover-show', 'oidc-login-section', 'guest-login-section']);
  assert.equal(actions[0].attrs.type, 'button');
  assert.ok(actions[0].attrs.class.split(' ').includes('auth-tab'));
  assert.equal(actions[1].attrs.href, '#');
  const tabBar = source.match(/<div class="auth-tabs">[\s\S]*?<\/div>/)[0];
  assert.deepEqual([...tabBar.matchAll(/data-tab="(.*?)"/g)].map(m => m[1]), ['login', 'register']);
  assert.doesNotMatch(source, /auth-theme-bar|auth-appearance|class="theme-btn/);
  hasRule('[data-haven-page="auth"] .auth-container', ['max-width: 30rem', 'min-width: 0']);
  hasRule('[data-haven-page="auth"] .auth-header:has(.auth-server-logo:not([hidden])) .logo', ['display: none']);
  hasRule('[data-haven-page="auth"] .haven-pw-eye', ['top: 0', 'bottom: 0', 'width: 2rem']);
  hasRule('[data-haven-page="auth"] .auth-form .btn-primary', ['width: 100%']);
  hasRule('[data-haven-page="auth"] .auth-error', ['color: var(--danger)']);
});

test('generic dialogs use the shared header, body, footer and danger styles', () => {
  hasRule('.modal-overlay > .modal:not(', ['padding: 1.5rem', 'border-radius: var(--hb-radius-lg)']);
  hasRule('.modal-overlay > .modal > h3', ['font-size: var(--hb-text-lg)', 'font-weight: 700']);
  hasRule('.modal-overlay > .modal > :is(p, .modal-desc)', ['color: var(--text-secondary)', 'font-size: var(--hb-text-md)', 'font-weight: 400']);
  hasRule('.modal-overlay:not(#settings-modal)', ['background: var(--hb-scrim)']);
  hasRule('.modal-overlay > .modal:not(.modal-settings, .has-profile-theme)', ['animation: hb-pop-dialog var(--hb-base)', 'box-shadow: var(--hb-elev-dialog)']);
  assert.match(css, /@keyframes hb-pop-dialog\s*\{\s*from \{ opacity: 0; scale: \.96; \}/);
  hasRule('.modal-overlay > .modal-confirm', ['max-width: 27.5rem']);
  hasRule('.modal-overlay > .modal > .modal-controls button', ['width: 2rem', 'height: 2rem']);
  for (const footer of ['.modal-actions', '.modal-footer', '.wizard-footer', '.tool-modal-actions', '.e2e-pw-actions', '.e2e-reset-actions']) {
    hasRule(footer, ['justify-content: flex-end', 'gap: .5rem', 'background: var(--bg-secondary)']);
    hasRule(footer, ['min-width: min(6rem, 100%)', 'min-height: var(--hb-btn-h)']);
  }
  hasRule('.modal-overlay > .modal .btn-danger-fill', ['background: var(--danger)']);
});

test('core search and GIF buttons retain their row and tile sizing without a file theme', () => {
  const search = read('public/css/style-tags-uploads-search.css');
  const emoji = read('public/css/style-emoji-reactions-threads.css');
  for (const [source, selector, expected] of [
    [search, '.sfp-item', ['background: transparent', 'width: 100%', 'border: 0', 'font: inherit', 'text-align: start']],
    [emoji, '.gif-pick', ['display: block', 'width: 100%', 'border: 0', 'padding: 0', 'background: transparent']],
  ]) {
    const body = source.split(selector + ' {')[1].split('}')[0];
    for (const declaration of expected) assert.ok(body.includes(declaration), selector + ' ' + declaration);
  }
});

test('the docked search exposes its idle input without giving the closed search container a box', () => {
  hasRule('[data-habitat-header-search]', ['width: 9rem']);
  hasRule('[data-habitat-header-search]:focus-within', ['width: 14rem']);
  hasRule('#search-container[style*="none"]', ['display: contents !important']);
  hasRule('#search-container[style*="none"] > :not(#search-input)', ['display: none']);
});

test('open phone search spans the header above a DM avatar in the shaded and minimal banner modes', () => {
  const phone = css.split('@media (max-width: 768px) {').slice(1).map(block => block.split('\n}')[0]).join('\n');
  const body = selector => phone.split(selector + ' {')[1].split('}')[0];
  const active = '#search-container[style*="flex"]';
  const parent = body('.header-actions-box:has(> [data-habitat-header-search] > ' + active + ')');
  assert.match(parent, /-webkit-backdrop-filter: none; backdrop-filter: none;/);
  const search = body('[data-habitat-header-search]:has(' + active + ')');
  assert.match(search, /position: absolute;/);
  assert.match(search, /inset-inline: \.5rem; width: auto; max-width: none;/);
  const level = rule => Number(rule.match(/z-index: (\d+);/)[1]);
  assert.ok(level(search) > level(body('.channel-info [data-habitat-header-avatar]')));
  const covered = '.channel-header:has(' + active + ') > :is(#mobile-menu-btn, .channel-info, .voice-controls),\n  ' +
    'html[data-habitat-layout] .header-actions-box:has(' + active + ') > :not([data-habitat-header-search])';
  assert.match(body(covered), /visibility: hidden;/);
});

test('an expanded topic shares the channel title baseline and the voice title has one visible gap', () => {
  hasRule('.channel-info h3', ['font: 600 var(--hb-text-md)']);
  hasRule('.channel-info > #channel-topic-bar', ['border-inline-start: 1px solid', 'font: 400 var(--hb-text-sm)']);
  hasRule('.channel-info > #channel-topic-bar:not([data-empty-topic])', ['display: flex']);
  hasRule('.channel-info:has(> #channel-topic-bar:not(.collapsed)', ['align-items: baseline']);
  hasRule('#channel-header-name[data-habitat-voice-title]', ['font-size: 0', 'gap: 0']);
  hasRule('#channel-header-name[data-habitat-voice-title]::before', ['margin-inline-end: .5rem']);
  hasRule('#channel-header-name[data-habitat-voice-title]::after', ['align-self: baseline']);
});

test('header tools and search share 32px boxes with centred 24px drawings in both palettes', () => {
  hasRule('[data-haven-region="channel-header"]', ['--hb-header-gap: .5rem', 'gap: var(--hb-header-gap)', '--hb-header-control: 2rem', '--hb-header-mark: 1.5rem']);
  hasRule('[data-large-targets="on"] [data-haven-region="channel-header"]', ['--hb-header-control: 2.75rem']);
  hasRule(':is(.voice-controls, .header-actions-box, [data-habitat-reading-tools])', ['gap: var(--hb-header-gap)', 'align-items: center']);
  for (const control of ['.voice-controls > button', '[data-habitat-reading-tools] > button', '[data-habitat-channel-tools] > summary',
    '#mobile-menu-btn', '#e2e-menu-btn', '.header-actions-box > #thread-mentions-pill', '.channel-info .channel-topic-toggle', '[data-habitat-header-search] > #search-toggle-btn',
    '#search-container > button']) {
    hasRule(control, ['width: var(--hb-header-control)', 'height: var(--hb-header-control)', 'min-width: 0', 'min-height: 0',
      'gap: 0', 'padding: 0', 'align-items: center', 'justify-content: center']);
  }
  hasRule('> :is(svg, [data-habitat-mark])', ['width: var(--hb-header-mark)', 'height: var(--hb-header-mark)']);
  hasRule('.channel-header #search-container', ['--hb-header-mark: var(--hb-control-mark)']);
  hasRule('.channel-info .channel-topic-toggle)::before', ['width: var(--hb-header-mark)', 'height: var(--hb-header-mark)', 'mask: var(--hb-header-icon)']);
  hasRule('[data-habitat-header-search]', ['align-self: center']);
  hasRule('[data-habitat-header-search] #search-container', ['height: var(--hb-header-control)', 'min-width: 0']);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import [^;]*habitat-grafit\.theme\.css/);
});

test('header masks preserve the encryption and fold states, mention count and search close action', () => {
  for (const [selector, name] of [['#e2e-menu-btn', 'lock'], ['#e2e-menu-btn.e2e-off', 'unlock'],
    ['#e2e-menu-btn.e2e-changed', 'warning'], ['.channel-info .channel-topic-toggle', 'chevron-down'],
    ['.header-actions-box > #thread-mentions-pill', 'bell'], ['#search-close-btn', 'close']]) {
    hasRule(selector, ['--hb-header-icon: var(--hb-icon-' + name + ')']);
  }
  hasRule('#channel-topic-bar:not(.collapsed) .channel-topic-toggle::before', ['rotate: 180deg']);
  hasRule(':is(#search-toggle-btn, #search-close-btn, #e2e-menu-btn, .channel-info .channel-topic-toggle)', ['font-size: 0']);
  hasRule(':is(#e2e-menu-btn, #search-close-btn, .channel-info .channel-topic-toggle) > .haven-glyph', ['display: none']);
  hasRule('#search-close-btn > .glyph-icon', ['display: none']);
  hasRule('.header-actions-box > #thread-mentions-pill > #thread-mentions-pill-count', ['position: absolute', 'font: 700 var(--hb-text-xs)']);
});

test('the Grafit padding rule respects modal bodies with their own full-bleed headers', () => {
  const rule = rules.find(([selector, body]) => selector.startsWith('.modal-overlay > .modal:not(') && body.includes('padding: 1.5rem'));
  for (const name of ['modal-settings', 'modal-wizard', 'media-gallery-modal']) {
    assert.ok(rule[0].includes('.' + name), name);
  }
});

test('the disclosure and empty thread labels use English fallbacks from the catalog', () => {
  const login = read('public/index.html');
  const en = JSON.parse(read('public/locales/en.json'));
  assert.match(login, /<summary data-i18n="auth.login.other_ways">Other ways to sign in<\/summary>/);
  assert.match(app, /class="thread-empty" data-i18n="thread_runtime.no_replies">No replies yet\.<\/span>/);
  assert.equal(en.auth.login.other_ways, 'Other ways to sign in');
  assert.equal(en.thread_runtime.no_replies, 'No replies yet.');
});

test('side panel labels, menu actions and switcher hints match both layout fallbacks in every catalog', () => {
  const { TEXT } = require('../plugins/HabitatLayout.plugin.js');
  const directory = path.join(__dirname, '../public/locales');
  const keys = ['panelJump', 'searchPlaceholder', 'clearSearch', 'searchResultOne', 'searchResultMany', 'inboxTitle',
    'noChannelThreads', 'activeThreads', 'otherThreads', 'switcherPrompt', 'switcherTip', 'addReaction', 'createThread', 'editChannel'];
  for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.json'))) {
    const labels = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')).habitat;
    const fallback = file === 'tr.json' ? TEXT.tr : TEXT.en;
    for (const key of keys) {
      assert.ok(fallback[key], key);
      assert.equal(labels[key], fallback[key].replace('{n}', '{{n}}'), file + ' ' + key);
    }
  }
});
