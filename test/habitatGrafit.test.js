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

test('Grafit marks unread rooms at the scrollport edge and keeps mentions and collapsed counts numeric', () => {
  const ordinary = rule(theme, page + ' .channel-item:not(.dm-item) > .channel-badge:not([data-mentions], .channel-badge-bubble, .thread-mention-badge)');
  for (const declaration of ['position: absolute;', 'width: 0;', 'height: 0;', 'font-size: 0;']) assert.ok(ordinary.includes(declaration));
  const edge = rule(theme, page + ' #channel-list .channel-item:not([data-muted]):has(> :is(.channel-forum-dot, .channel-badge:not(.thread-mention-badge, .channel-badge-bubble)))::before');
  for (const css of ['width: .25rem;', 'height: .5rem;', 'background: var(--hb-on-media);', 'inset: 50% auto auto -.5rem;']) assert.ok(edge.includes(css), css);
  const numbers = rule(theme, [page + ' .channel-badge[data-mentions]', page + ' .dm-item > .channel-badge',
    page + ' .channel-badge-bubble'].join(',\n'));
  assert.match(numbers, /background: var\(--danger\)/);
  assert.match(numbers, /color: var\(--danger-text\)/);
  assert.doesNotMatch(numbers, /font-size: 0/);
  assert.match(rule(theme, page + ' .channel-badge[data-mentions]'), /font-size: 0;/);
  const count = rule(theme, page + ' .channel-badge[data-mentions]::after');
  assert.match(count, /content: attr\(data-mentions\)/);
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
  assert.match(rule(theme, page + ' #channel-list .channel-item[data-muted]'), /opacity: var\(--hb-disabled-opacity\)/);
  assert.match(rule(theme, '[data-habitat-row-action]'), /position: absolute; opacity: 0; pointer-events: none;/);
  assert.match(rule(theme, ':is(.channel-item, .category-label):is(:hover, :focus-within) > [data-habitat-row-action]'), /position: static; opacity: 1; pointer-events: auto;/);
  const account = rule(theme, 'html[data-habitat-layout] [data-haven-region="sidebar-footer"] > [data-haven-region="account"]');
  assert.match(account, /height: 3\.25rem/);
  assert.match(rule(theme, 'html[data-habitat-layout] ' + page + ' [data-habitat-header]'), /height: 6\.5rem;/);
});

test('cozy and spacious scale from the Grafit base above every matching core text-size rule', () => {
  const content = ' :is(.message-content, .thread-msg-content)';
  const size = 'font-size: calc(var(--hb-msg-text) * var(--msg-text-scale, 1))';
  assert.match(rule(theme, ':root'), /--hb-msg-text: 1\.0625rem;/);
  assert.ok(rule(theme, 'html' + comfortable + ' ' + page + content).includes(size + ';'));
  const selector = 'html' + relativeSize + comfortable + ' ' + page + content;
  assert.ok(rule(theme, selector).includes(size + ' !important;'));
  // The theme selector has (0,6,1): :is contributes one class, as does each :not.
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
  assert.equal(theme.split(size).length - 1, 2, 'both Grafit message rules exclude compact');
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
    ['--hb-stage-gap', '.5rem', '.625rem'], ['--hb-stage-pad', '.75rem', '.875rem'],
    ['--hb-stage-surface', 'var(--bg-tertiary)', 'radial-gradient('],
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

test('stage and voice marks use a bounded square with a centered, contained mask', () => {
  const contexts = [':is(.voice-user-item, .channel-voice-user) .haven-glyph',
    ':is([data-haven-region="voice-controls"], [data-haven-region="account"]) button > .haven-glyph',
    '[data-habitat-stage-controls] > button > .haven-glyph'];
  const marks = rule(theme, contexts.map(s => 'html[data-habitat-layout] ' + s + '::before').join(',\n'));
  for (const declaration of ['width: 100%;', 'height: 100%;', 'mask-size: contain;', 'mask-position: center;']) {
    assert.ok(marks.includes(declaration), declaration);
  }
  const dock = rule(theme, '[data-habitat-stage-controls] > button > :is(.haven-glyph, svg)');
  assert.match(dock, /grid-template: minmax\(0, 1fr\) \/ minmax\(0, 1fr\)/);
});
