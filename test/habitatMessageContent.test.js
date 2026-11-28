'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const light = read('themes/habitat-grafit-light.theme.css');
const rules = selector => {
  const start = theme.indexOf('\n' + selector + ' {');
  assert.notEqual(start, -1, selector);
  return theme.slice(start + selector.length, theme.indexOf('}', start));
};
function methods(module, globals) {
  return vm.runInNewContext('(() => {' + read('public/js/modules/app-' + module + '.js')
    .replace('export default', 'return') + '})()', globals);
}

test('the default image cap applies only until the member chooses a size', () => {
  for (const saved of [null, 'thumbnail', 'full']) {
    const document = makeDocument();
    const picker = document.createElement('div');
    picker.id = 'image-mode-picker';
    document.body.appendChild(picker);
    for (const mode of ['full', 'thumbnail']) {
      const button = document.createElement('button');
      button.setAttribute('data-image-mode', mode);
      picker.appendChild(button);
    }
    let written;
    const localStorage = { getItem: () => saved, setItem(key, value) { assert.equal(key, 'haven-image-mode'); written = value; } };
    methods('appearance', { document, localStorage })._setupImageModePicker();
    assert.equal(document.body.classList.contains('image-mode-full'), saved === 'full');
    assert.equal(document.body.classList.contains('image-mode-thumbnail'), saved === 'thumbnail');
    assert.equal(written, undefined);
    const small = picker.children[1];
    picker.dispatch('click', { target: { closest: () => small } });
    assert.equal(written, 'thumbnail');
    assert.ok(document.body.classList.contains('image-mode-thumbnail'));
    assert.ok(!document.body.classList.contains('image-mode-full'));
  }
  const defaults = /:not\(\.image-mode-full, \.image-mode-thumbnail\) #messages ([^{}]+)\{([^}]+)\}/g;
  const [single, grid] = [...theme.matchAll(defaults)];
  assert.match(single[1], /\.chat-image.*:not\(\.media-grid:not\(\.is-stacked\) \*\)/);
  assert.match(grid[1], /\.media-grid:not\(\.is-stacked\)/);
  for (const rule of [single, grid]) assert.match(rule[2], /width: min\(100%, 34\.375rem\); max-height: 21\.875rem/);
  assert.match(rules('#messages .media-grid:not(.is-stacked)'), /gap: \.25rem/);
});

test('a reaction row keeps native toggle buttons and exposes one labelled picker while reactions are available', () => {
  const reactions = [{ emoji: '🎉', user_id: 1, username: 'me' }, { emoji: '🎉', user_id: 2, username: 'you' }];
  const app = Object.assign(methods('message-content', { t: k => k }), { user: { id: 1 }, _escapeHtml: s => s });
  assert.equal(app._renderReactions(42, [], true), '');
  assert.doesNotMatch(app._renderReactions(42, reactions, false), /reaction-add/);
  const html = app._renderReactions(42, reactions, true);
  assert.match(html, /class="reaction-badge own" data-emoji="🎉".*<span class="reaction-emoji">🎉<\/span> 2<\/button>/);
  assert.equal((html.match(/data-action="react"/g) || []).length, 1);
  assert.match(html, /class="reaction-add" data-action="react" aria-label="msg_toolbar.react"/);
  app._roleMenuHidesReaction = () => true;
  assert.equal(app._renderReactions(42, reactions, true), '');
  assert.match(rules('#messages .reaction-add[hidden], #messages.reactions-locked .reaction-add'), /display: none/);
  assert.match(theme, /:is\(:hover, :focus-within\) \.reaction-add \{ opacity: 1/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*#messages :is\(\.reaction-badge, \.reaction-add\) \{ min-height: 2rem/);
});

test('reaction updates add the picker only to the permitted main-feed copy', () => {
  const rows = [true, false].map(inMain => ({
    closest: () => inMain, matches: () => false,
    querySelector(sel) { return sel === '.reactions-row' ? null : { insertAdjacentHTML: (_, html) => { this.html = html; } }; },
  }));
  const app = Object.assign(methods('message-content', { t: k => k, document: { querySelectorAll: () => rows } }),
    { user: { id: 1 }, _escapeHtml: s => s });
  for (const allowed of [false, true]) {
    app._channelAllowsReactions = () => allowed;
    app._updateMessageReactions(3, [{ emoji: '★', user_id: 2, username: 'other' }]);
    assert.equal(rows[0].html.includes('reaction-add'), allowed);
    assert.doesNotMatch(rows[1].html, /reaction-add/);
  }
});

test('rich cards keep individual embed sizes, collapsed content and the dark hairline', () => {
  assert.match(theme, /--border-color:\s*var\(--border\)/);
  assert.match(rules('#messages .link-preview--rich'), /border-inline-start: \.25rem solid var\(--lp-accent, var\(--border-light\)\)/);
  assert.match(rules(':where(body:not(.embed-size-small)) #messages .link-preview--rich'), /max-width: 27rem/);
  assert.match(rules('#messages .lp-thumb:not(.lp-collapsed) .lp-content'), /grid-template-columns: minmax\(0, 1fr\) min\(5rem, 35%\)/);
  assert.match(rules('#messages .lp-site'), /text-transform: none/);
  assert.match(rules('#messages .lp-text'), /font-size: var\(--hb-text-sm\); line-height: 1\.25/);
  assert.match(rules('#messages .link-preview-title'), /white-space: normal/);
  assert.match(rules('#messages .file-attachment:has(> .file-download-link)'), /max-width: 27rem/);
  assert.match(rules('#messages .file-download-link > .file-size'), /grid-column: 2; grid-row: 2/);
  assert.match(rules('#messages .file-download-link.risky-file > .file-name'), /color: var\(--danger\)/);
});

test('code, quotes, spoilers and underlined text links follow the message palette', () => {
  assert.match(rules('#messages :is(.code-block code, .inline-code)'), /var\(--font-mono\)/);
  assert.match(rules('#messages .code-block:not(.copy-button-shifted) pre'), /padding-left: \.5rem/);
  assert.match(rules('#messages .chat-blockquote'), /font-style: normal; color: inherit; background: none/);
  assert.match(rules('#messages .spoiler.revealed'), /color-mix\(in srgb, var\(--text-primary\) 10%, transparent\)/);
  assert.match(light, /#messages \.spoiler \{ --hb-spoiler-fill: color-mix/);
  assert.match(rules('#messages .spoiler-media-tag'), /background: var\(--hb-media-plate\); color: var\(--hb-on-media\)/);
  assert.match(rules('#messages .message-content a:not(.file-download-link)'), /text-decoration: underline/);
  assert.match(rules('#messages .message-content a:is(:hover, :focus-visible)'), /text-decoration-color: currentColor/);
});
