'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/app.html');
const css = read('themes/habitat-grafit.theme.css');
const pages = read('public/js/modules/app-settings-pages.js');

test('density, appearance and message choices share wrapping cards and a filled selection mark', () => {
  const groups = [...html.matchAll(/<div class="(density-picker|channel-scroll-picker|font-size-picker)" id="([^"]+)"[^>]*>([\s\S]*?)<\/div>/g)];
  for (const id of ['density-picker', 'channel-scroll-picker', 'line-spacing-picker', 'image-mode-picker', 'media-layout-picker', 'embed-size-picker', 'emoji-size-picker']) {
    assert.ok(groups.some(group => group[2] === id), id);
  }
  for (const [, , id, markup] of groups) {
    assert.match(markup, /<button type="button" class="density-btn/, id);
    assert.equal((markup.match(/class="density-btn active"/g) || []).length, 1, id);
  }
  assert.match(css, /:is\(\.density-picker, \.channel-scroll-picker, \.font-size-picker\) \{[^}]*repeat\(auto-fit, minmax\(min\(100%, [^)]+\), 1fr\)\)/);
  assert.match(css, /:is\(\.density-btn\.active, \.large-server-choice:has\(> input:checked\)\) \{[^}]*background: var\(--bg-active\)/);
  assert.match(css, /\.density-btn::before,[^{]+\{[^}]*border-radius: 50%/);
  assert.match(css, /\.density-btn\.active::before,[^{]+\{[^}]*background: var\(--accent\) content-box/);
  assert.match(css, /#settings-modal \.density-icon \{ display: none; \}/);
});

test('native relay and default theme choices retain their actual options, disabled rows and selection', () => {
  assert.match(html, /<label class="large-server-choice large-server-choice-disabled">\s*<input type="radio" name="voice-relay-mode" value="livekit" disabled>/);
  assert.match(css, /#settings-modal \.large-server-choice input\[type="radio"\] \{[^}]*width: 1\.125rem/);
  assert.match(html, /<label class="select-row">\s*<span[^>]+>Default Theme<\/span>\s*<select id="default-theme-select"/);
  const choices = css.match(/@supports \(appearance: base-select\) and selector\(::picker\(select\)\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(choices);
  assert.match(choices, /#default-theme-select::picker\(select\) \{ appearance: base-select; \}/);
  assert.match(choices, /option:checked \{ background: var\(--bg-active\)/);
  assert.match(choices, /option:disabled:not\(:checked\)::before \{ content: none/);
  const admin = read('public/js/modules/app-admin.js');
  const seasonal = admin.slice(admin.indexOf('for (const theme of seasonal)'), admin.indexOf('const currentDefault =', admin.indexOf('for (const theme of seasonal)')));
  assert.match(seasonal, /opt\.textContent = theme\.name \|\| theme\.file/);
  assert.match(seasonal, /dtSelect\.appendChild\(opt\)/);
});

test('only the selected card is a Tab stop and keyboard changes run the original choice once', () => {
  let sync;
  let rtl = false;
  const title = {};
  const watched = [];
  const group = {
    id: 'image-mode-picker',
    parentElement: { querySelector: () => title },
    hasAttribute: () => false,
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, listener) { this[name] = listener; },
    matches: () => rtl,
    querySelectorAll: () => buttons,
  };
  const buttons = [true, false, false].map((active, index) => ({
    active, disabled: index === 1, clicks: 0,
    classList: { contains: name => name === 'active' && buttons[index].active },
    setAttribute(name, value) { this[name] = value; },
    focus() { group.focused = this; },
    click() {
      this.clicks++;
      for (const button of buttons) button.active = button === this;
    },
  }));
  class MutationObserver {
    constructor(callback) { sync = callback; }
    observe(button, config) {
      assert.deepEqual(Array.from(config.attributeFilter), ['class', 'disabled']);
      assert.ok(!config.subtree);
      watched.push(button);
    }
  }
  const methods = vm.runInNewContext(pages.replace('export default {', '({').replace(/};\s*$/, '})'), { MutationObserver });
  methods._spChoiceCards(group);
  assert.match(pages, /modal\.querySelectorAll\('.density-picker, .channel-scroll-picker, .font-size-picker'\)\.forEach\(group => this\._spChoiceCards\(group\)\)/);
  function key(index, key, modifiers = {}) {
    let prevented = false;
    group.keydown({ target: buttons[index], key, ...modifiers, preventDefault() { prevented = true; } });
    sync();
    return prevented;
  }
  // Keep the original pressed-button semantics and names, including for server-driven updates.
  assert.equal(group.role, 'group');
  assert.equal(group['aria-labelledby'], title.id);
  assert.deepEqual(watched, buttons);
  assert.deepEqual(buttons.map(b => b.tabIndex), [0, -1, -1]);
  assert.equal(key(0, 'ArrowDown'), true);
  assert.equal(group.focused, buttons[2]);
  assert.deepEqual(buttons.map(b => b['aria-pressed']), ['false', 'false', 'true']);
  assert.equal(key(2, 'End'), true);
  assert.equal(buttons[2].clicks, 1, 'keeping the selection does not save it twice');
  assert.equal(key(2, 'Home'), true);
  assert.equal(group.focused, buttons[0]);
  assert.equal(key(0, 'Tab'), false);
  assert.equal(key(0, 'ArrowLeft', { altKey: true }), false);
  buttons[1].disabled = false;
  rtl = true;
  assert.equal(key(0, 'ArrowLeft'), true);
  assert.equal(group.focused, buttons[1]);
  buttons[1].active = false;
  buttons[2].active = true;
  sync();
  assert.deepEqual(buttons.map(b => b.tabIndex), [-1, -1, 0]);
  assert.equal(buttons[2].clicks, 1, 'restoring an account preference does not save it again');
  // The Habitat image-size default can leave both explicit image-mode choices unselected.
  buttons[2].active = false;
  sync();
  assert.deepEqual(buttons.map(b => b['aria-pressed']), ['false', 'false', 'false']);
  assert.deepEqual(buttons.map(b => b.tabIndex), [0, -1, -1]);
});
