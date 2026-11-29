'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const accessibility = read('public/css/style-accessibility.css');
const page = '[data-haven-page="app"]';
const relativeSize = ':root[data-text-size]:not([data-text-size="100"])';
const comfortable = ':not([data-density="compact"])';

function rule(css, selector) {
  const start = css.indexOf(selector + ' {');
  assert.notEqual(start, -1, selector);
  return css.slice(start + selector.length + 2, css.indexOf('}', start));
}

test('intro and jump geometry belong to the history scrollport', () => {
  const intro = part => '#messages[data-habitat-history-' + part + ']:not([data-habitat-history-' + part
    + '=""], .forum-view, .forum-gallery, .forum-feed):has(> [data-msg-id])';
  assert.match(rule(theme, intro('title') + '::before'), /content: attr\(data-habitat-history-title\) \/ ""/);
  assert.match(rule(theme, intro('hint') + '::after'), /content: attr\(data-habitat-history-hint\) \/ ""/);
  assert.match(rule(theme, intro('hint') + '::after'), /order: -1/);
  assert.match(theme, /order: -2; margin-block-start: auto/);
  assert.match(theme, /@supports selector\(::-webkit-scrollbar\) \{\s*#messages \{ scrollbar-color: auto; scrollbar-width: auto/);
  assert.match(rule(theme, '#messages::-webkit-scrollbar'), /width: 1rem/);
  assert.match(rule(theme, '#jump-to-bottom[data-habitat-present]'), /calc\(var\(--hb-below-list, 6rem\) - var\(--hb-jump-reserve\) - var\(--hb-jump-tuck\)\)/);
  assert.match(layout, /#message-area:has\(> \[data-habitat-call-stage\]\[data-habitat-voice-room\], > \[data-habitat-intro="voice"\]:not\(\[hidden\]\)\)\s*> :is\(\[data-habitat-history-preface\], \[data-habitat-unread\], #jump-to-bottom\) \{ display: none/);
});

test('a DM starts with the same large face, display name and quiet profile action on either palette', () => {
  assert.match(layout, /\[data-habitat-intro="dm"\] \[data-habitat-face\] \{ width: 5rem; height: 5rem/);
  assert.match(rule(layout, '[data-habitat-intro] h2'), /700 var\(--hb-text-2xl\)/);
  assert.match(rule(theme, ':root'), /--hb-text-2xl: 2rem/);
  assert.match(rule(theme, '[data-habitat-intro="dm"] [data-habitat-dm-username]'), /var\(--text-secondary\)/);
  assert.match(rule(theme, '[data-habitat-intro-profile]:not([hidden])'), /background: var\(--bg-secondary\)/);
  assert.match(rule(theme, '[data-habitat-intro="dm"]:has(> [data-habitat-dm-group])'), /var\(--hb-icon-members\)/);
});

test('Grafit marks unread rooms at the scrollport edge and keeps mentions and collapsed counts numeric', () => {
  const ordinary = rule(theme, page + ' .channel-item:not(.dm-item) > .channel-badge:not([data-mentions], .channel-badge-bubble, .thread-mention-badge)');
  for (const declaration of ['position: absolute;', 'width: 0;', 'height: 0;', 'font-size: 0;']) assert.ok(ordinary.includes(declaration));
  const edge = rule(theme, page + ' #channel-list .channel-item:not([data-muted]):has(> :is(.channel-forum-dot, .channel-badge:not(.thread-mention-badge, .channel-badge-bubble)))::before');
  for (const css of ['width: .25rem;', 'height: .5rem;', 'background: var(--hb-on-media);', 'inset: 50% auto auto -.5rem;']) assert.ok(edge.includes(css), css);
  const numbers = rule(theme, [page + ' .channel-badge[data-mentions]', page + ' .dm-item > .channel-badge',
    page + ' .channel-badge-bubble'].join(',\n'));
  assert.match(numbers, /background: var\(--hb-badge\)/);
  assert.match(numbers, /color: var\(--hb-badge-ink\)/);
  assert.doesNotMatch(numbers, /font-size: 0/);
  assert.match(rule(theme, page + ' .channel-badge[data-mentions]'), /font-size: 0;/);
  const count = rule(theme, page + ' .channel-badge[data-mentions]::after');
  assert.ok(count.includes('content: attr(data-mentions) / "";'), 'the badge name already speaks the mention count');
  assert.match(count, /font-size: var\(--hb-text-xs\)/);
  const name = rule(theme, page + ' #channel-list .channel-item:not([data-muted]):has(> :is(.channel-forum-dot, .channel-badge:not(.thread-mention-badge))) > .channel-name');
  assert.match(name, /font-weight: 600;/);
  assert.match(name, /color: var\(--text-primary\)/);
});

test('channel rows use the navigation sizes, palette states and focus-accessible shortcuts', () => {
  assert.match(theme, /@media \(min-width: 901px\) \{\s*\[data-haven-region="navigation-sidebar"\] \{ --sidebar-width: 15rem;/);
  assert.match(rule(theme, page + ' #channel-list'), /--hb-channel-height: 2rem;/);
  const row = page + ' #channel-list .channel-item[data-code]';
  assert.match(rule(theme, row), /border-radius: var\(--radius-sm\);\s*color: var\(--text-muted\);\s*font-weight: 500;/);
  assert.match(rule(theme, row + ':hover'), /background: var\(--bg-hover\); color: var\(--text-secondary\);/);
  assert.match(rule(theme, row + '.active'), /background: var\(--bg-active\); color: var\(--text-primary\);/);
  assert.match(rule(theme, page + ' #channel-list .channel-item[data-muted]'), /opacity: 1;/);
  assert.match(rule(theme, '[data-habitat-row-action]'), /position: absolute; opacity: 0; pointer-events: none;/);
  assert.match(rule(theme, ':is(.channel-item, .category-label):is(:hover, :focus-within) > [data-habitat-row-action]'), /position: static; opacity: 1; pointer-events: auto;/);
  const account = rule(theme, 'html[data-habitat-layout] [data-haven-region="sidebar-footer"] > [data-haven-region="account"]');
  assert.match(account, /height: 3\.25rem/);
});

test('Messages replaces the skyline with one search header and reserves room for the visible drawer Close button', () => {
  const header = '[data-habitat-header]';
  const withSearch = ':has(> [data-habitat-nav])';
  const skyline = header + ':not(' + withSearch + ')';
  assert.match(rule(theme, 'html[data-habitat-layout] ' + page + ' ' + skyline), /height: 6\.5rem;/);
  assert.ok(theme.includes(page + ' ' + skyline + '::before,'));
  const search = rule(layout, 'html[data-habitat-layout] ' + header + withSearch);
  assert.match(search, /height: 3rem; min-height: 3rem;/);
  assert.match(search, /background: var\(--bg-secondary\)/);
  assert.match(rule(layout, 'html[data-habitat-layout] ' + header + withSearch
    + ' > :is(.brand, [data-habitat-menu-button], [data-habitat-menu])'), /display: none/);
  assert.match(rule(layout, 'html[data-habitat-layout] #mobile-sidebar-close'), /position: relative; order: 1/);
  assert.match(rule(layout, header + ' [data-habitat-jump] > span'), /white-space: nowrap; text-overflow: ellipsis/);
});

test('the reviewed audio, picker and search controls reserve 44px in both axes for coarse pointers', () => {
  const block = theme.slice(theme.indexOf('/* Give each adjacent touch action')).split('@media (max-width:')[0];
  assert.match(block, /@media \(pointer: coarse\)/);
  for (const selector of ['.sb-favorite', '.sb-hide-btn', '.sb-hotkey-set', '.sb-hotkey-clear', '.music-pip-btn',
    '.emoji-section-tab', '.emoji-tab-row', '.gif-tab', '.sticker-pack-btn', '.reaction-category-rail', '.search-result-jump']) {
    assert.ok(block.includes(selector), selector);
  }
  assert.match(block, /min-width: 2\.75rem; min-height: 2\.75rem;/);
});

test('the phone rail distinguishes unread Messages and a blocked field spans the former Add track', () => {
  assert.match(rule(theme, '[data-haven-region="server-rail"] .server-icon > .server-status-dot'), /display: none/);
  const inbox = '[data-haven-region="server-rail"] [data-habitat-inbox][aria-pressed="false"]';
  assert.match(rule(theme, inbox + '::before'), /opacity: 0/);
  assert.match(rule(theme, inbox + ':has(> [data-habitat-count]:not(:empty))::before'), /height: .5rem; opacity: 1; background: var\(--hb-on-media\)/);
  assert.match(rule(theme, 'html[data-habitat-layout="compact"] #message-input-area:has(> #composer-unavailable[data-blocked]) > #composer-unavailable'), /grid-column: 1 \/ -1/);
});

test('the rail divider follows Messages on phones and reorder has a visible drop line', () => {
  const rail = '[data-haven-region="server-rail"]';
  assert.match(rule(theme, rail + ' > [data-habitat-inbox]'), /order: -2/);
  assert.match(rule(theme, 'body:not(.is-guest) ' + rail + ':has(> [data-habitat-inbox]) > .server-separator'), /order: -1/);
  assert.match(rule(theme, '[data-haven-region="server-list"] .server-drop-indicator'), /width: 3rem/);
  for (const [button, icon] of [['sync-servers-btn', 'refresh'], ['manage-servers-btn', 'gear']]) {
    assert.match(rule(theme, '#habitat-menu-rail #' + button), new RegExp('--hb-icon-' + icon));
  }
  assert.match(rule(theme, '[data-haven-page="app"] .server-icon.sync-servers.spinning .server-icon-text'), /animation: none/);
});

test('expanded category headings leave unread marks to their rows', () => {
  const dot = ':is(.category-label, .sub-tag-label):has(> .cat-collapse-arrow:not(.collapsed)) > .channel-badge-nested-dot';
  assert.match(rule(theme, [page + ' #channel-list .channel-forum-dot', page + ' #channel-list ' + dot,
    page + ' #channel-list .channel-item[data-muted] > .channel-badge-nested-dot'].join(',\n')), /display: none;/);
});

test('desktop text rows keep Invite and Settings on hover and leave all options on touch and voice rows', () => {
  const media = [...theme.matchAll(/@media \(min-width: 769px\) and \(hover: hover\) and \(pointer: fine\) \{([^]*?)\n\}/g)]
    .find(match => match[1].includes('.channel-more-btn'));
  assert.ok(media);
  const textRow = 'html[data-habitat-layout] #channel-list .channel-item[data-code]:not([data-habitat-voice-room])';
  assert.match(rule(media[1], textRow + ' > :is(.channel-more-btn, [data-habitat-row-action="members"])'), /display: none;/);
  assert.match(rule(theme, '[data-habitat-mark="invite"]'), /var\(--hb-icon-invite\)/);
});

test('all three densities scale from the same Grafit base above every matching core text-size rule', () => {
  const content = ' :is(.message-content, .thread-msg-content)';
  const size = 'font-size: calc(var(--hb-msg-text) * var(--msg-text-scale, 1))';
  assert.match(rule(theme, ':root'), /--hb-msg-text: 1rem;/);
  assert.ok(rule(theme, 'html ' + page + content).includes(size + ';'));
  const selector = 'html' + relativeSize + ' ' + page + ' :is(.message-content, .thread-msg-content, .thread-panel .thread-topic-body)';
  assert.ok(rule(theme, selector).includes(size + ' !important;'));
  // The thread panel branch gives the scaled rule specificity (0,6,1), including without an explicit density.
  // Check the class/attribute budget of each relevant core rule, including multi-class topic bodies.
  const rules = [...accessibility.matchAll(/^(:root\[data-text-size\][^{]+)\{\s*font-size:[^}]*!important/gm)];
  const matching = rules.map(m => m[1]).filter(s => /\.(?:message-content|thread-msg-content|thread-topic-body|forum-topic-snippet)\b/.test(s));
  assert.ok(matching.some(s => s.includes('[data-density="spacious"]')));
  assert.ok(matching.some(s => s.includes('.thread-panel:not(.thread-panel-forum)')));
  for (const core of matching) {
    assert.doesNotMatch(core, /#|:is\(/, core);
    assert.ok((core.match(/:root|\[|\.[\w-]+/g) || []).length <= 6, core);
    assert.doesNotMatch(core.replace(/:root|:not|\[[^\]]+\]|\.[\w-]+/g, ''), /[a-z]/i, core);
  }
  assert.equal(theme.split(size).length - 1, 2, 'each density uses the same normal and scaled rules');
});

test('the scaled composer override is desktop-only and leaves compact to core', () => {
  const desktopBlocks = [...theme.matchAll(/@media \(min-width: 901px\) \{([\s\S]*?)\n\}/g)].map(m => m[1]).join('\n');
  const composer = page + ' [data-haven-region="composer"] > textarea';
  const size = 'font-size: calc(var(--hb-composer-text) * var(--msg-text-scale, 1)) !important;';
  assert.match(rule(theme, ':root'), /--hb-composer-text: 1rem;/);
  assert.match(rule(desktopBlocks, composer), /font-size: var\(--hb-composer-text\)/);
  assert.ok(rule(desktopBlocks, relativeSize + comfortable + ' ' + composer).includes(size));
  assert.equal(theme.split(size).length - 1, 1);
  assert.ok(rule(accessibility, relativeSize + ' :is(.message-input-area textarea, .edit-textarea)').includes('!important'));
});

test('the stage consumes root tokens regardless of stylesheet order, including the phone override', () => {
  const defaults = rule(layout, ':where(:root)');
  const root = rule(theme, ':root');
  const stage = rule(layout, '[data-habitat-call-stage]');
  for (const [token, fallback, grafit] of [
    ['--hb-stage-gap', '.5rem', '.5rem'], ['--hb-stage-pad', '.75rem', '1rem'],
    ['--hb-stage-surface', 'var(--bg-tertiary)', 'var(--hb-media-surface)'],
  ]) {
    assert.ok(defaults.includes(token + ': ' + fallback));
    assert.ok(root.includes(token + ': ' + grafit));
    assert.equal(layout.split(token + ':').length - 1, 1);
    assert.equal(theme.split(token + ':').length - 1, token.endsWith('surface') ? 1 : 2);
    assert.ok(stage.includes('var(' + token + ')'));
  }
  assert.match(stage, /background: var\(--hb-stage-surface\)/);
  assert.match(theme, /@media \(max-width: 768px\) \{\s*:root \{ --hb-stage-gap: \.375rem; --hb-stage-pad: \.5rem; \}/);
  assert.doesNotMatch(theme, /^\[data-habitat-call-stage\] \{/m);
});

test('app and sign-in viewports allow pinch zoom and retain their existing layout directives', () => {
  for (const file of ['public/app.html', 'public/index.html']) {
    const tags = [...read(file).matchAll(/<meta name="viewport" content="([^"]+)"/g)];
    assert.equal(tags.length, 1);
    const settings = tags[0][1].split(',').map(s => s.trim());
    assert.deepEqual(settings, ['width=device-width', 'initial-scale=1.0',
      ...(file.endsWith('/app.html') ? ['viewport-fit=cover', 'interactive-widget=resizes-content'] : [])]);
  }
});

test('member and temporary channel buttons match their rows with core CSS alone', () => {
  const member = rule(read('public/css/style-messages.css'), 'button.user-item-name');
  const temp = rule(read('public/css/style-sidebar.css'), '.temp-channel-create-btn');
  for (const css of [member, temp]) {
    for (const reset of ['background: none;', 'border: 0;', 'text-align: start;']) assert.ok(css.includes(reset));
  }
  assert.match(member, /padding: 0;/);
  assert.match(member, /font-family: inherit;/);
  assert.match(temp, /width: 100%;/);
  assert.match(temp, /font: inherit;/);
  for (const setting of ['opacity: 0.5;', 'padding: 4px 12px;', 'font-size: 0.8rem;']) assert.ok(temp.includes(setting));
  assert.ok(rule(theme, '[data-haven-page="app"] .channel-item.temp-channel-create-btn').includes('opacity: 1;'));
});

test('welcome text and system notices wrap even when a word exceeds the phone column', () => {
  const notice = rule(theme, '#messages > :is(.system-message:not(.e2e-notice), .welcome-message)');
  assert.match(notice, /white-space: normal;/);
  assert.match(notice, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(notice, /ellipsis|nowrap/);
});

test('density changes group spacing and avatar geometry while the body keeps its 22px line at default zoom', () => {
  for (const [density, avatar, gap, padding] of [
    [':not([data-density="compact"], [data-density="spacious"])', '2.5rem', '1rem', '.125rem'],
    ['[data-density="spacious"]', '2.5rem', '1rem', '.25rem'],
    ['[data-density="compact"]', '1.5rem', '.5rem', '0rem'],
  ]) {
    const css = rule(theme, 'html' + density + ' :is(#message-area, .density-sample)');
    for (const [prop, value] of [['avatar', avatar], ['gap', gap], ['pad-y', padding], ['pad-x', '0rem']]) {
      assert.ok(css.includes('--msg-' + prop + ': ' + value + ';'));
    }
  }
  assert.match(rule(theme, 'html ' + page + ' :is(.message-content, .thread-msg-content)'), /line-height: 1\.375/);
  assert.match(rule(theme, '#messages > .message-compact'), /margin-block-start: 0; padding-block: var\(--msg-pad-y\)/);
  assert.match(rule(theme, '#messages > .message-compact .compact-time'), /text-align: end/);
  assert.match(rule(theme, '#messages .message-header'), /gap: \.25rem; margin-block-end: 0/);
});

test('dated follow-ups keep their tools below the date and the unread rule carries its own end badge', () => {
  const date = rule(theme, '#messages .habitat-day-divider');
  for (const part of ['padding: .5rem var(--hb-feed-inset) .25rem', 'var(--hb-text-xs)/1.25']) assert.ok(date.includes(part));
  assert.match(theme, /--hb-day-height: calc\(\.5rem \+ \.75rem \* 1\.25 \+ \.25rem\)/);
  assert.match(rule(theme, '#messages > .message-compact:has(> .habitat-day-divider) :is(.compact-time, .msg-toolbar)'),
    /top: calc\(var\(--hb-day-height\) \+ var\(--msg-pad-y\)\)/);
  assert.match(rule(theme, '#messages .new-messages-divider'), /justify-content: flex-end; border-block-start: [^;]*var\(--danger\)/);
  assert.match(rule(theme, '#messages .new-messages-divider span'), /background: var\(--danger\); color: var\(--danger-text\)/);
});

test('reply spines can reach the gutter and only unquoted mentions colour a row', () => {
  const banner = rule(theme, '#messages .reply-banner');
  for (const part of ['overflow: visible', 'flex-wrap: nowrap', 'height: 1.375rem']) assert.ok(banner.includes(part));
  assert.match(rule(theme, '#messages .reply-preview'), /text-overflow: ellipsis; white-space: nowrap/);
  assert.match(rule(theme, '#messages .reply-banner::before'), /inset-inline-start: calc\(-1 \* \(var\(--msg-gap\) \+ var\(--msg-avatar\) \/ 2\)\)/);
  assert.match(rule(theme, '#messages > :is(.message, .message-compact)[data-mentions-me]:where(:not(.msg-selected, .highlight-flash, .editing[data-mentions-me="body"]))'), /--hb-row-hover: transparent;/);
  assert.match(rule(theme, '#messages > [data-mentions-me]:hover'), /--hb-mention-wash: 12%/);
  assert.doesNotMatch(theme, /:has\(\s*\.message-content :is\(\.mention-self/);
  assert.match(rule(theme, '#messages > :is(.message, .message-compact).highlight-flash'), /animation: none; background: color-mix\(in srgb, var\(--accent\) 12%, transparent\)/);
});

test('the message toolbar frame leaves room for More and keeps row labels quiet', () => {
  const toolbar = rule(theme, page + ' .msg-toolbar');
  for (const part of ['padding: 0; gap: 0', 'var(--hb-raise)', 'var(--hb-elev-raised)']) assert.ok(toolbar.includes(part));
  assert.doesNotMatch(toolbar, /overflow: hidden/);
  const front = page + ' .msg-toolbar > :where(.msg-toolbar-group, .msg-toolbar-more) > button';
  assert.match(rule(theme, front), /width: 2rem; height: 2rem; border-radius: 0/);
  assert.match(rule(theme, front + ' :is(svg, .haven-glyph, .tb-icon)'), /width: 1\.25rem; height: 1\.25rem/);
  assert.match(rule(theme, '#messages .edited-tag'), /font-style: normal/);
  assert.match(rule(theme, '#messages :is(.pinned-tag, .archived-tag)'), /width: \.875rem; height: \.875rem/);
  assert.match(rule(theme, '#messages :is(.bot-badge, .discord-badge, .guest-msg-badge)'), /background: var\(--accent\); color: var\(--accent-text\)/);
});

test('DM encryption leaves the burn status slot free and uses the conversation disclosure for its mark', () => {
  const messages = read('public/js/modules/app-messages.js');
  assert.doesNotMatch(messages, /e2e-tag/);
  assert.match(messages, /const needsStatusSlot = !!\(msg\.burn_seconds && msg\.burn_seconds > 0\)/);
  assert.match(messages, /const needsStatusSlot = compactEl\.classList\.contains\('message-burn-pending'\)/);
  assert.equal(messages.match(/if \(msg\._e2e\) el\.dataset\.e2e = '1'/g).length, 2);
  for (const mark of ['unlock', 'warning', 'info']) {
    assert.match(rule(theme, '.dm-privacy[data-mark="' + mark + '"]'), new RegExp('--hb-icon-' + mark));
  }
  assert.match(rule(theme, '.dm-privacy > summary::before, .dm-privacy > summary::after'), /width: 1rem; height: 1rem;[^}]*--hb-icon-lock/);
  assert.match(rule(theme, '.dm-privacy .dm-safety-notice'), /border: 0; background: none/);
  assert.match(rule(theme, '#messages > .message-compact:has(> .dm-privacy) > :is(.message-body, .compact-time, .msg-toolbar, .msg-dots-btn)'), /grid-area: message/);
});

test('stage and voice marks use a bounded square with a centered, contained mask', () => {
  const marks = rule(theme, 'html[data-habitat-layout] :is(.voice-user-item, .channel-voice-user) .haven-glyph::before');
  for (const declaration of ['width: 100%;', 'height: 100%;', 'mask-size: contain;', 'mask-position: center;']) {
    assert.ok(marks.includes(declaration), declaration);
  }
  const dock = rule(theme, '[data-habitat-stage-controls]) > button::before');
  assert.match(dock, /width: var\(--hb-mark\); height: var\(--hb-mark\)/);
  assert.match(dock, /mask: var\(--hb-call-icon\) center \/ contain no-repeat/);
});

test('the skyline name and chevron share a 48px row above the two lists', () => {
  assert.match(rule(theme, page + ' [data-habitat-header] .brand'), /min-height: 3rem;/);
  const button = rule(theme, 'html[data-habitat-layout] [data-habitat-header] > [data-habitat-menu-button]');
  assert.match(button, /grid-template-rows: 1fr 3rem;/);
  assert.match(button, /padding-block: 0;/);
  const core = read('public/css/style-sidebar.css');
  assert.match(rule(core, 'html:is([data-habitat-boot], [data-habitat-layout]) [data-haven-region="channel-header"]'),
    /box-sizing: border-box; height: 3rem;[^}]*min-height: 0;/);
});

test('anchored tools clear the header by four pixels and keyboard rings fit inside rows', () => {
  assert.match(read('plugins/HabitatLayout.plugin.js'), /menu\.style\.top = rect\.bottom \+ 4 \+ 'px';/);
  assert.match(rule(layout, '[data-habitat-channel-menu]'), /inset-block-start: calc\(100% \+ \.25rem\)/);
  assert.match(rule(theme, '#message-area > #pinned-panel'), /inset-block-start: \.25rem/);
  const rows = theme.match(/html\[data-haven-theme-api="1"\] :is\(\.channel-item, \.dm-item,([^{}]+)\):focus-visible \{([^}]+)\}/);
  assert.ok(rows);
  for (const row of ['.user-item', '.settings-nav-item', '#messages > [data-msg-id]']) assert.ok(rows[1].includes(row));
  assert.match(rows[2], /outline-offset: -\.125rem !important;/);
});

test('channel marks, unread names and the message toolbar use the same sizes across contexts', () => {
  const lock = rule(theme, page + ' .private-channel:not(.sub-channel-item, .dm-item) > .channel-hash');
  const voice = rule(theme, '.channel-item[data-habitat-room-row] .channel-hash');
  for (const mark of [lock, voice]) assert.match(mark, /center \/ var\(--hb-channel-mark\) no-repeat/);
  const unread = [...theme.matchAll(/\.dm-item[^{}]*:has\(> \.channel-badge[^{}]*\) \.channel-name \{([^}]+)\}/g)];
  assert.equal(unread.length, 2);
  for (const match of unread) assert.match(match[1], /font-weight: 600;/);
  const toolbar = page + ' .msg-toolbar > :where(.msg-toolbar-group, .msg-toolbar-more) > button ';
  assert.match(rule(theme, toolbar + ':is(svg, .haven-glyph, .tb-icon)'), /width: 1.25rem; height: 1.25rem/);
  // Only the mono icons take the line drawings, so the Colorful Emoji choice still shows emoji.
  assert.match(rule(theme, toolbar + '.tb-icon-mono'), /mask: var\(--hb-message-mark, var\(--hb-icon-more\)\)/);
  assert.match(rule(theme, toolbar + '.tb-icon-mono > *'), /visibility: hidden/);
  assert.equal(theme.indexOf(toolbar + '.tb-icon {'), -1);
  assert.equal(theme.indexOf(toolbar + '.tb-icon > * {'), -1);
  assert.match(rule(theme, toolbar + '.tb-icon-emoji'), /font-size: var\(--hb-text-md\)/);
  assert.doesNotMatch(rule(theme, toolbar + '.tb-icon-emoji'), /mask|visibility/);
  assert.match(rule(theme, ':is(#message-context-menu, .msg-toolbar) [data-action="react"]'), /var\(--hb-icon-emoji\)/);
});

test('the stage shortcut, member toggle and DM actions share the responsive header target', () => {
  const controls = theme.match(/html\[data-habitat-layout\] \.channel-header :is\(([^{}]+)\) \{\s*flex: none; width: var\(--hb-header-control\); height: var\(--hb-header-control\);/);
  assert.ok(controls);
  for (const button of ['[data-habitat-call-view]', '[data-habitat-room-members]', '[data-habitat-dm-action]', '[data-habitat-channel-tools] > summary']) {
    assert.ok(controls[1].includes(button), button);
  }
  assert.match(theme, /--hb-header-gap: \.5rem; --hb-header-control: 2rem;/);
  assert.match(theme, /--hb-header-gap: \.25rem; --hb-header-control: 2\.75rem;/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*html\[data-habitat-layout\] \[data-haven-region="channel-header"\] \{ --hb-header-control: 2\.75rem;/);
});

test('sidebar surfaces and Messages shortcuts share the row and avatar columns', () => {
  assert.match(rule(theme, ':root'), /--hb-sidebar-inset: \.5rem;/);
  assert.match(rule(theme, '\n' + page + ' #channels-toggle'), /margin-inline: var\(--hb-sidebar-inset\)/);
  for (const selector of ['#dm-list, ' + page + ' #channels-toggle', '[data-habitat-nav]:not([data-habitat-header] > *)',
    '[data-habitat-dm-home]', '[data-habitat-header]:not(:has(> [data-habitat-nav]))']) {
    assert.match(rule(theme, selector), /var\(--hb-sidebar-inset\)/, selector);
  }
  assert.match(rule(theme, page + ' [data-haven-region="sidebar-footer"]'), /margin: \.25rem var\(--hb-sidebar-inset\)/);
  assert.match(rule(theme, '[data-habitat-dm-shortcut]'), /gap: \.5rem;/);
  assert.match(rule(theme, '[data-habitat-dm-shortcut] > span[data-habitat-mark]'),
    /width: 2rem; height: 2rem; mask-size: var\(--hb-control-mark\)/);
  assert.match(rule(theme, '#dm-list .dm-item > .channel-hash'), /width: 2rem; height: 2rem;/);
});

test('search marks share the 20px drawing at their context heights', () => {
  assert.match(theme, /--hb-control-mark: 1\.25rem;/);
  assert.match(theme, /--hb-search-height: 2\.25rem;/);
  assert.match(theme, /--hb-search-height: 2\.75rem;/);
  assert.match(rule(layout, '\n[data-habitat-jump]'), /min-height: var\(--hb-search-height, 2\.25rem\)/);
  assert.match(rule(theme, '#user-search'), /min-height: var\(--hb-search-height\)/);
  assert.match(rule(theme, '#settings-modal .settings-search'), /height: max\(2\.5rem, var\(--hb-search-height\)\)/);
  assert.match(rule(theme, '[data-habitat-header-search] #search-container'), /height: var\(--hb-header-control\)/);
  for (const selector of ['#settings-modal .settings-search-wrap::before', '[data-habitat-jump] > svg']) {
    assert.match(rule(theme, selector), /width: var\(--hb-control-mark\);\s*height: var\(--hb-control-mark\)/);
  }
});

test('composer and account actions each share their box and mark sizes', () => {
  assert.match(rule(theme, '#message-input-area > :is(.btn-send, .btn-composer-plus, #gif-btn, #emoji-btn)'),
    /width: 2\.75rem; height: 2\.75rem;/);
  // One expression button replaced the separate sticker shortcut.
  assert.doesNotMatch(theme, /habitat-sticker-btn/);
  for (const selector of [':is(#emoji-btn, #send-btn, #gif-btn)::before',
    '[data-haven-region="account"] > #mentions-btn::before']) {
    assert.match(rule(theme, selector), /width: var\(--hb-control-mark\); height: var\(--hb-control-mark\)/);
  }
  assert.match(rule(theme, '[data-haven-region="account"] > #mentions-btn'), /width: var\(--hb-account-control\); height: var\(--hb-account-control\)/);
  assert.match(rule(layout, '[data-habitat-tools] > button'), /width: var\(--hb-account-control, 2rem\);\s*height: var\(--hb-account-control, 2rem\)/);
  assert.match(rule(theme, '[data-haven-region="account"]:has(> #mentions-btn)'), /gap: 0/);
});

test('Members starts on the header centreline and the roster inset', () => {
  assert.match(rule(theme, 'html[data-habitat-layout] [data-haven-region="member-list"] > .panel'), /padding-block-start: 0/);
  assert.match(rule(theme, 'html[data-habitat-layout] [data-haven-region="member-list"] .panel-title'), /min-height: 3rem; padding-inline: \.5rem; margin: 0/);
});
