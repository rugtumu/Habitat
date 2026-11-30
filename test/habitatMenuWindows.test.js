'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { parseHtml } = require('./fakeDom');

const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/app.html');
const css = read('themes/habitat-grafit.theme.css');
const layout = read('plugins/HabitatLayout.plugin.js');
const moduleText = name => read('public/js/modules/app-' + name + '.js');

function windowMarkup(id) {
  const index = html.indexOf('id="' + id + '"');
  assert.ok(index >= 0, id);
  const start = html.lastIndexOf('<div', index);
  let depth = 0;
  for (const match of html.slice(start).matchAll(/<!--[^]*?-->|<div\b[^>]*>|<\/div>/g)) {
    if (match[0].startsWith('<!--')) continue;
    depth += match[0] === '</div>' ? -1 : 1;
    if (!depth) return html.slice(start, start + match.index + match[0].length);
  }
  assert.fail('Unclosed ' + id);
}

function* elements(nodes) {
  for (const node of nodes) {
    if (!node.tag) continue;
    yield node;
    yield* elements(node.children);
  }
}

function drawing(name) {
  assert.ok(css.includes('[data-habitat-mark="' + name + '"] { --hb-mark-image: var(--hb-icon-' + name + '); }'), name);
  assert.ok(css.includes('--hb-icon-' + name + ': url('), name + ' has a generated drawing');
}

const windows = [
  ['theme-popup', null, 'close send'],
  ['all-members-modal', 'aml-view-invite-btn', 'members plus clipboard trash broom'],
  ['bans-modal', null, ''],
  ['deleted-users-modal', null, ''],
  ['invite-links-modal', 'invite-create-btn', 'link'],
  ['perm-matrix-overlay', 'perm-save-btn', 'crown plus'],
  ['role-members-modal', 'role-members-add-btn', 'members'],
  ['search-panel', null, 'close chevron-left chevron-right'],
  ['rename-modal', 'save-rename-btn', 'chevron-down members plus'],
  ['banner-crop-modal', 'banner-crop-done', ''],
  ['border-crop-modal', 'border-crop-done-btn', 'expand refresh'],
  ['sound-modal', 'sound-upload-open-btn', 'voice play'],
  ['sound-edit-modal', 'sound-upload-btn', 'play'],
  ['music-modal', 'share-music-btn', 'music'],
  ['music-queue-modal', 'shuffle-music-queue-btn', 'clipboard'],
  ['pinned-panel', null, 'expand external close'],
  ['pins-pip-panel', null, 'pin expand compress close'],
  ['dm-pip-panel', 'dm-pip-send', 'expand close paperclip emoji'],
];

for (const [id, primary, required] of windows) {
  test(id + ' has the expected single primary or quiet actions, and named drawings', () => {
    const nodes = [...elements(parseHtml(windowMarkup(id)))];
    const buttons = nodes.filter(n => n.tag === 'button');
    const primaries = buttons.filter(n => /\b(btn-accent|btn-primary|dm-pip-send)\b/.test(n.attrs.class));
    assert.deepEqual(primaries.map(n => n.attrs.id), primary ? [primary] : []);
    const marks = nodes.filter(n => n.attrs['data-habitat-mark']);
    for (const mark of required.split(' ').filter(Boolean)) assert.ok(marks.some(n => n.attrs['data-habitat-mark'] === mark), mark);
    for (const node of marks) {
      assert.equal(node.tag, 'span');
      assert.equal(node.attrs['aria-hidden'], 'true');
      assert.ok(node.children.length, 'original fallback content');
      drawing(node.attrs['data-habitat-mark']);
    }
    for (const button of buttons) {
      if (!button.children.length || !button.children.every(n => n.attrs?.['data-habitat-mark'])) continue;
      assert.ok(button.attrs.title, button.attrs.id || button.attrs.class);
      // Built-in presets acquire their translated accessible name when dressed as cards.
      assert.ok(button.attrs['aria-label'] || button.attrs['data-theme'], button.attrs.id || button.attrs.class);
    }
  });
}

test('Pins keeps both alternate views in a closed title disclosure and a separate close button', () => {
  const header = parseHtml(windowMarkup('pinned-panel'))[0].children.find(n => n.attrs?.class === 'pinned-panel-header');
  const [details, close] = header.children.filter(n => n.tag);
  assert.equal(details.tag, 'details');
  assert.equal(details.attrs.open, undefined);
  assert.equal(details.children.find(n => n.tag).tag, 'summary');
  assert.deepEqual([...elements(details.children)].filter(n => n.tag === 'button').map(n => n.attrs.id),
    ['pinned-fullscreen-btn', 'pinned-popup-btn']);
  assert.equal(close.attrs.id, 'pinned-close');
  assert.match(windowMarkup('threads-list-modal'), /id="threads-list-close"[^>]*><span data-habitat-mark="close"/);
  assert.match(moduleText('users'), /class="profile-popup-close" aria-label="\$\{t\('modals.common.close'\)\}"/);
});

test('Grafit shares popout sizes and keeps the invite URL and Copy in one field', () => {
  const chrome = css.slice(css.indexOf('/* Popouts, overlays and dialog chrome */'));
  assert.match(chrome, /#quick-switcher-overlay \{ background: var\(--hb-scrim\)/);
  assert.match(chrome, /#pinned-close, #threads-list-modal #threads-list-close \{[^}]*width: 2rem; height: 2rem;/);
  assert.match(chrome, /\.profile-popup:not\(\[data-habitat-sheet\]\) \{\s*border-radius: var\(--radius\)/);
  assert.match(chrome, /#rename-modal [^{]*data-habitat-mark="expand"[^}]*display: none/);
  assert.match(windowMarkup('rename-modal'), /id="add-persona-btn"><span data-habitat-mark="plus" aria-hidden="true">[^<]*<\/span> <span[^>]*data-habitat-prefix="\+"/);
  assert.match(chrome, /#message-context-menu, #user-context-menu\):not\(\[data-habitat-sheet\]\),\s*#message-input-area[^}]*var\(--hb-action-menu-width\)/);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /#message-input-area > \[role="menu"\]\) \{\s*--hb-elev-popover: 0 .5rem 1.5rem var\(--hb-shadow-ink\);/);
  assert.match(moduleText('admin-controls'), /<div class="invite-link-field">\s*<input [^>]*readonly[^>]*>\s*<button [^>]*data-act="copy"[^>]*>[^<]*<\/button>\s*<\/div>/);
});

test('both icon settings draw exactly once and keep adjacent translated labels at their own size', () => {
  const common = css.match(/\[data-haven-page="app"\] span\[data-habitat-mark\] \{([^}]+)\}/)[1];
  assert.match(common, /font-size: 0;/);
  assert.match(common, /mask: var\(--hb-mark-image\) center \/ contain no-repeat/);
  assert.match(css, /span\[data-habitat-mark\] > \* \{ display: none; \}/);
  assert.match(css, /#dm-pip-panel span\[data-habitat-mark\] > \.tb-icon \{ display: none/);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import.*habitat-grafit.theme.css/);
  for (const [module, required] of [
    ['admin-controls', 'clipboard envelope'], ['members-admin', 'edit broom trash warning box forum tag crown plus minus ban check close'],
    ['sounds', 'voice play edit trash more'], ['music', 'grip close music'], ['media', 'expand compress close'],
    ['search', 'thread'], ['perm-matrix', 'edit minus'], ['people', 'info thread lock close edit trash'],
    ['roles', 'members clipboard'], ['utilities', 'close'], ['avatar-editor', 'reply'],
  ]) {
    const source = moduleText(module);
    for (const mark of required.split(' ')) {
      assert.ok(source.includes('data-habitat-mark="' + mark + '"'), module + ' ' + mark);
      drawing(mark);
    }
  }
  for (const [module, marks] of [['role-tools', 'user clipboard shield members star megaphone camera tag'],
    ['avatar-editor', 'crop move expand refresh opacity distort'], ['theme-picker', 'check palette chevron-down']]) {
    for (const mark of marks.split(' ')) {
      assert.ok(moduleText(module).includes("'" + mark + "'"), module + ' ' + mark);
      drawing(mark);
    }
  }
  assert.match(css, /#theme-selector \.tp-card \.tp-check \{ display: none/);
  assert.match(css, /#theme-selector \.tp-card\.tp-on \.tp-check \{ display: block/);
  assert.match(css, /#invite-code-create\[open\][^}]+rotate: 90deg/);
  assert.match(css, /#sound-modal details\[open\][^}]+rotate: 90deg/);
  assert.match(css, /#pinned-count::before[^}]+--hb-icon-pin/);
  for (const [kind, mark] of [['group', 'members'], ['self', 'edit']]) {
    assert.ok(css.includes('#dm-pip-title[data-kind="' + kind + '"]::before { mask-image: var(--hb-icon-' + mark + ')'));
  }
});

test('temporary and plugin windows retain their primary, wrapping labels and natural focus order', () => {
  const core = read('public/css/style-messages.css');
  for (const [selector, mark] of [['#pinned-count', '📌'], ['.invite-code-status > span', '●'],
    ['#dm-pip-title[data-kind="direct"]', '@'], ['#dm-pip-title[data-kind="group"]', '👥'], ['#dm-pip-title[data-kind="self"]', '📝']]) {
    assert.ok(core.includes(selector + "::before { content: '" + mark + " ' / ''; }"));
  }
  assert.match(moduleText('admin-controls'), /class="invite-code-status"[^>]*>\$\{status\}/);
  const info = moduleText('people').match(/<button class="user-group-channel-info"[^>]*>/)[0];
  assert.match(info, /aria-label=/);
  assert.doesNotMatch(info, /\stitle=/);
  const cleanup = moduleText('members-admin').split('_openBulkCleanup() {')[1].split('document.body.appendChild')[0];
  assert.deepEqual([...cleanup.matchAll(/class="([^"]*\bbtn-accent\b[^"]*)"/g)].map(m => m[1]), ['btn-sm btn-accent bc-preview-btn']);
  assert.doesNotMatch(cleanup, /style="width:(?:70px|4.375rem)"/);
  assert.match(css, /\.bulk-cleanup-overlay \.modal \.bc-confirm-btn:enabled \{ background: var\(--danger\)/);
  assert.match(css, /\.bulk-cleanup-overlay \.modal:has\(\.bc-confirm-btn:enabled\) \.modal-actions \.bc-preview-btn \{ background: transparent/);
  const status = moduleText('status').split('picker.innerHTML =')[1].split('userBar.appendChild')[0];
  assert.equal((status.match(/<button type="button" class="status-option/g) || []).length, 5);
  assert.doesNotMatch(status, /btn-accent|btn-primary/);
  assert.doesNotMatch(moduleText('status'), /picker.style.width = '220px'/);
  assert.match(layout, /\[data-habitat-dialog\] footer button\[type="submit"\] \{[^}]*background: var\(--accent\)/);
  assert.match(layout, /\[data-habitat-dialog\] footer \{[^}]*flex-wrap: wrap/);
  assert.match(layout, /\[data-habitat-menu\] button \{[^}]*background: transparent/);
  assert.doesNotMatch(layout.match(/html\[data-habitat-layout\] \[data-habitat-menu\] button \{([^}]+)/)[1], /(?:^|;)\s*height:/);
  assert.match(html, /id="rename-btn"[^>]*><span data-habitat-mark="edit"/);
  assert.match(css, /#admin-mod-panel \.btn-accent:not\(\.btn-admin-save[^}]*background: var\(--bg-tertiary\)/);
  assert.match(html, /class="btn-accent btn-admin-save" id="admin-save-btn"/);
});

test('large type can reflow the reviewed rows without a fixed-width text column', () => {
  for (const id of ['all-members-modal', 'invite-links-modal', 'role-members-modal', 'music-modal', 'music-queue-modal']) {
    assert.doesNotMatch(windowMarkup(id), /style="[^"]*(?:^|[;" ])(?:width|height):\s*\d+px/);
  }
  assert.doesNotMatch(css, /repeat\(3, 2rem\)/);
  assert.match(css, /#sound-modal \.custom-sound-item \{\s*display: flex; flex-wrap: wrap/);
  assert.match(css, /#role-modal \.role-sidebar-item\.active,[^{]+\{\s*background: var\(--bg-active\)/);
  assert.match(css, /#perm-matrix-overlay \.perm-matrix-table th \{ white-space: normal/);
  assert.match(css, /#theme-selector \.tp-card.theme-btn \{ height: auto/);
  assert.match(css, /#rename-modal :is\(\.avatar-upload-row[^}]+flex-wrap: wrap/);
  assert.match(css, /#search-panel :is\(\.search-panel-header[^}]+flex-wrap: wrap/);
  assert.match(css, /#dm-pip-title, #pins-pip-title \{[^}]*text-overflow: ellipsis/);
  // Wide enough for a title and artist without sideways scrolling, still compact beside its button.
  assert.match(css, /#music-queue-modal > \.music-queue-modal \{[^}]*width: min\(28rem, 100%\); max-height: min\(34rem, 90dvh\)/);
  assert.match(css, /#music-queue-modal \.music-queue-col-actions \{ width: 2\.25rem; \}/, 'the remove button fits its cell, so the list never scrolls sideways');
  assert.match(css, /left: clamp\(\.5rem, var\(--queue-left\), 100vw - 28\.5rem\);\s*top: clamp\(\.5rem, var\(--queue-top\), 100dvh - 34\.5rem\);/);
});

test('Grafit shows the theme name on the card and the server invite in jade at rest', () => {
  const picker = moduleText('theme-picker');
  assert.match(picker, /label\.append\(el\('span', 'tp-name', name\)\)/);
  assert.match(css, /#theme-selector \.tp-name \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /#habitat-menu-server #right-btn-invite-popout:not\(:hover, :focus-visible\) \{ color: var\(--accent\);/);
  assert.match(css, /#habitat-menu-server \{[^}]*--hb-server-icon-size: 1\.125rem; --hb-server-row-gap: \.5rem;/);
  assert.match(css, /#habitat-menu-server\[data-habitat-sheet\] \{[^}]*--hb-server-icon-size: 1\.25rem; --hb-server-row-gap: 1rem;/);
  assert.match(css, /#habitat-menu-server button\[data-habitat-label\] > :is\(svg, span\[data-habitat-mark\]\) \{\s*width: var\(--hb-server-icon-size\); height: var\(--hb-server-icon-size\)/);
  for (const [id, mark] of [['theme-popup-toggle', 'palette'], ['sidebar-members-btn', 'members']]) {
    assert.ok(css.includes('#habitat-menu-server #' + id + ' { --hb-server-mark: var(--hb-icon-' + mark + ')'));
    drawing(mark);
  }
  assert.match(css, /#habitat-menu-server :is\(#theme-popup-toggle, #sidebar-members-btn\):not\(\[hidden\]\) \{\s*display: flex; gap: 0; font-size: 0;/);
  assert.match(css, /#habitat-menu-server :is\(#theme-popup-toggle, #sidebar-members-btn\)::before \{[^}]*width: var\(--hb-server-icon-size\); height: var\(--hb-server-icon-size\);[^}]*mask: var\(--hb-server-mark\)/);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import url\("habitat-grafit\.theme\.css"\)/);
});

test('named controls retain the same drawing after changes to the surrounding markup', () => {
  const controls = {
    'theme-popup': { 'theme-popup-close': 'close', 'theme-publish-mode': 'send' },
    'all-members-modal': { 'aml-view-invite-btn': 'plus', 'aml-view-bans-btn': 'clipboard', 'aml-view-deleted-btn': 'trash', 'aml-bulk-cleanup-btn': 'broom' },
    'perm-matrix-overlay': { 'perm-add-role-btn': 'plus' },
    'section-roles': { 'create-role-btn': 'plus' },
    'search-panel': { 'search-page-prev': 'chevron-left', 'search-page-next': 'chevron-right', 'search-panel-close': 'close' },
    'rename-modal': { 'animate-learn-more-arrow': 'chevron-down', 'add-persona-btn': 'plus' },
    'pins-pip-panel': { 'pins-pip-fullscreen': 'expand', 'pins-pip-popin': 'compress', 'pins-pip-close': 'close' },
    'dm-pip-panel': { 'dm-pip-fullscreen': 'expand', 'dm-pip-close': 'close', 'dm-pip-reply-close-btn': 'close', 'dm-pip-upload-btn': 'paperclip', 'dm-pip-emoji-btn': 'emoji' },
  };
  for (const [windowId, marks] of Object.entries(controls)) {
    const nodes = [...elements(parseHtml(windowMarkup(windowId)))];
    for (const [id, name] of Object.entries(marks)) {
      const control = nodes.find(n => n.attrs.id === id);
      assert.ok(control, id);
      const drawings = [...elements(control.children)].filter(n => n.attrs['data-habitat-mark']);
      assert.deepEqual(drawings.map(n => n.attrs['data-habitat-mark']), [name], id);
    }
  }
  const popup = [...elements(parseHtml(windowMarkup('theme-popup')))];
  const presets = popup.filter(n => n.tag === 'button' && n.attrs['data-theme']);
  const effects = [...elements(parseHtml(windowMarkup('effect-selector')))].filter(n => n.tag === 'button');
  const pairs = 'haven=box discord=gamepad matrix=rain tron=signal halo=ring lotr=candle cyberpunk=bolt nord=snow dracula=drop bloodborne=drop darksouls=flame eldenring=ring ice=ice abyss=water minecraft=box ffx=water zelda=shield fallout=radiation scripture=cross chapel=window gospel=sun midnightpurple=star crt=screen win95=window custom=palette rgb=palette daylight=sun cloudy=cloud auto=refresh none=ban matrixbars=bars';
  const catalog = Object.fromEntries(pairs.split(' ').map(pair => pair.split('=')));
  for (const button of [...presets, ...effects]) {
    const key = button.attrs['data-theme'] || button.attrs['data-effect'];
    assert.deepEqual(button.children.map(n => n.attrs['data-habitat-mark']), [catalog[key]], key);
  }
  assert.equal(presets.length, 28);
  assert.equal(effects.length, 18);
});

test('the Interface and accessibility page offers one collapsed Visual effects row with the whole picker', () => {
  const popup = windowMarkup('theme-popup');
  assert.doesNotMatch(popup, /id="(?:effect-selector|visual-effects)"|data-effect=|app\.theme\.effect_overlay|class="rgb-theme-editor"/);
  assert.match(moduleText('settings-pages'), /\['look'[^\n]*'section-zoom'/);
  const accessibility = [...elements(parseHtml(windowMarkup('section-zoom')))];
  const row = accessibility.find(n => n.attrs.id === 'visual-effects');
  assert.equal(row?.tag, 'details');
  assert.equal(row.attrs.open, undefined, 'buttons are only reachable after expanding the row');
  assert.equal(row.children[0].tag, 'summary');
  assert.equal(row.children[0].attrs['data-i18n'], 'habitat.visualEffects');
  assert.equal(row.children[0].children[0].text, 'Visual effects');
  const contents = [...elements(row.children)];
  for (const id of ['effect-selector', 'rgb-theme-editor', 'effect-speed-editor', 'sacred-intensity-editor', 'glitch-freq-editor', 'crt-editor']) {
    assert.equal(contents.filter(n => n.attrs.id === id).length, 1, id);
    assert.equal(html.split('id="' + id + '"').length, 2, id + ' is unique across the app');
  }
  assert.equal(html.split('id="visual-effects"').length, 2, 'one entry');
  for (const button of contents.filter(n => n.tag === 'button' && n.attrs['data-effect'])) {
    assert.ok(button.attrs['aria-label']);
    assert.equal(button.attrs['data-i18n-aria-label'], button.attrs['data-i18n-title']);
  }
});

test('server settings keeps its saved changes action prominent and native sound groups keep localized labels', () => {
  const admin = windowMarkup('admin-mod-panel');
  assert.deepEqual([...admin.matchAll(/class="[^"]*\bbtn-accent\b[^"]*" id="([^"]+)"/g)].map(m => m[1]), ['create-role-btn', 'badge-new-btn']);
  for (const [, name] of admin.matchAll(/data-habitat-mark="([^"]+)"/g)) drawing(name);
  for (const [key, name] of Object.entries({ whitelist_enabled: 'clipboard', registration_token_required: 'key', captcha_required: 'shield', registration_rate_limit: 'stopwatch', modmode_reset_btn: 'refresh' })) {
    assert.match(admin, new RegExp('data-habitat-mark="' + name + '"[^>]*>[^<]+</span> <span data-i18n="settings.admin.' + key + '"'));
  }
  const assign = moduleText('sounds').split('_renderAssignTab() {')[1].split('const saved')[0];
  assert.match(assign, /group\(sel, t\('modals.sound_manager.group_builtin'\), builtinSounds\)/);
  assert.match(assign, /group\(sel, t\('settings.sounds_section.title'\), fileBuiltins\)/);
  assert.match(assign, /group\(sel, t\('modals.sound_manager.group_custom'\), userCustoms\)/);
  assert.doesNotMatch(assign, /group\(sel, ['`][🔊🎙🎵]/u);
});

test('the status and role buttons have a zero-specificity reset in core CSS for every theme', () => {
  const core = read('public/css/style.css');
  assert.match(core, /:where\(button\.status-option, button\.role-sidebar-item\) \{[^}]*background: transparent;[^}]*appearance: none;/);
});

test('Escape closes the status picker first and returns focus to its button', () => {
  const ui = read('public/js/modules/app-ui.js');
  const leading = ui.slice(ui.indexOf('const leading = ['), ui.indexOf('const trailing = ['));
  assert.match(leading, /\['#status-picker', el => \{ el\.style\.display = 'none'; document\.getElementById\('user-status-btn'\)\?\.focus/);
  const status = read('public/js/modules/app-status.js');
  assert.match(status, /const hadFocus = picker\.contains\(document\.activeElement\);\s*picker\.style\.display = 'none';\s*if \(hadFocus\) document\.getElementById\('user-status-btn'\)/);
});

test('a hint stays by the pointer on a wide row, and other themes give the member side menu a card', () => {
  const tips = read('public/js/modules/tooltips.js');
  assert.match(tips, /placeTooltip\(pointer, r, view, bubble, keyboard \|\| rect\.width <= 320 \? rect : null\)/);
  assert.match(tips, /\(at\.pointer \? pointer\.x : \(rect\.left \+ rect\.right\) \/ 2\) - at\.left/);
  const core = read('public/css/style.css');
  assert.match(core, /:where\(\.user-ctx-submenu\) \{[^}]*background: var\(--bg-secondary, Canvas\);/);
  assert.match(core, /:where\(\.modal\) :where\(p, div\) \{ overflow-wrap: anywhere; \}/);
});

test('logging out removes the account private notes and last conversation from the browser', () => {
  const ui = read('public/js/modules/app-ui.js');
  assert.match(ui, /key\.startsWith\(`habitat_profile_note_\$\{me\}_`\) \|\| key === `habitat_last_conversation_\$\{me\}`/);
});

test('Grafit fixes dialog sizes and shares the trailing submenu drawing in both palettes', () => {
  assert.match(css, /\.modal-overlay > \.modal \{ resize: none; \}/);
  assert.match(css, /#channel-ctx-menu \.cfn-arrow, \.user-context-menu \.user-ctx-arrow \{[^}]*mask: var\(--hb-icon-chevron-right-sm\)/);
  assert.match(css, /#invite-links-modal \.invite-ready \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/);
});

test('close buttons share one size, menus fit Turkish rows and phone Settings keeps Back in view', () => {
  assert.match(css, /:root \{ --hb-action-menu-width: 15\.5rem; \}/);
  assert.match(css, /\.profile-popup \.profile-popup-close \{\s*width: 2rem;\s*height: 2rem;/);
  assert.match(css, /#search-panel #search-panel-close \{ --hb-button-box: 2rem;/);
  const coarse = css.match(/@media \(pointer: coarse\) \{\s*:root \{ --hb-action-menu-width: 17rem; \}([^}]*)\{\s*min-width: 2\.75rem; min-height: 2\.75rem;/);
  assert.ok(coarse, 'the coarse close rule follows the menu width');
  for (const close of ['#pinned-close', '#threads-list-close', '#search-panel-close', '.profile-popup-close']) assert.ok(coarse[1].includes(close), close);
  assert.match(css, /#settings-modal\[data-member-page\]:not\(\.sp-search\) \.settings-nav\.sp-nav \{\s*position: sticky; top: 0;/);
  assert.match(css, /#settings-modal:not\(\.sp-search, \[data-member-page\]\) \.settings-nav-user \.sp-cat\.active \{ background: transparent; \}/);
});
