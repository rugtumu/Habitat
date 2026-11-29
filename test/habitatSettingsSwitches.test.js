'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const css = read('themes/habitat-grafit.theme.css');
const switchSelector = ':is(#settings-modal, #role-modal, #perm-matrix-overlay) input[type="checkbox"]';
const declarations = selector => css.split(selector + ' {')[1]?.split('}')[0] || '';

test('both Grafit palettes paint a 40 × 24 native switch for static and generated Settings checkboxes', () => {
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import.*habitat-grafit\.theme\.css/);
  const track = declarations(switchSelector);
  assert.match(track, /appearance: none/);
  assert.match(track, /width: 2\.5rem; height: 1\.5rem/);
  assert.match(track, /background: color-mix\(in srgb, var\(--text-muted\)/);
  assert.match(declarations(switchSelector + ':checked'), /background: var\(--accent\)/);
  const knob = declarations(switchSelector + '::after');
  assert.match(knob, /width: 1\.125rem; height: 1\.125rem; border-radius: 50%/);
  assert.match(knob, /background: var\(--hb-on-media\)/);
  assert.match(knob, /inset-inline-start: \.1875rem/);
  assert.match(declarations(switchSelector + ':checked::after'), /inset-inline-start: 1\.1875rem/);
});

test('plugin inputs show one track and switches keep keyboard and forced-colour focus', () => {
  assert.match(declarations('#settings-modal .plugin-toggle'), /width: auto; height: auto/);
  const loader = read('public/js/plugin-loader.js');
  // A bundled plugin's switch takes its translated card name (habitat.extensionNames).
  for (const name of ['name', 'themeRecord.meta.name']) assert.ok(loader.includes('namedSwitch(card, file, ' + name + ')'));
  assert.match(loader, /toggle\.id = 'extension-switch-' \+ file/);
  assert.match(loader, /toggle\.setAttribute\('role', 'switch'\)/);
  assert.match(loader, /toggle\.setAttribute\('aria-label', name \|\| file\)/);
  assert.match(loader, /if \(focused\) document\.getElementById\(focused\)\?\.focus/);
  assert.match(declarations('#settings-modal .plugin-toggle input'), /opacity: 1/);
  assert.match(declarations('#settings-modal .plugin-toggle-slider'), /display: none/);
  assert.match(declarations(':root ' + switchSelector + ':focus-visible'), /outline-offset: \.125rem !important/);
  const forced = [...css.matchAll(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/g)].map(match => match[1]).join('\n');
  assert.ok(forced.includes(switchSelector + ' { appearance: auto; }'));
  assert.ok(forced.includes(switchSelector + '::after { content: none; }'));
});

function permissionEditor() {
  const document = makeDocument();
  for (const id of ['perm-matrix-table', 'perm-user-detail']) {
    const pane = document.createElement('div');
    pane.id = id;
    document.body.append(pane);
    pane.contains = node => pane.children.includes(node);
    Object.defineProperty(pane, 'innerHTML', { set(html) {
      if (pane.contains(document.activeElement)) document.activeElement = document.body;
      pane.replaceChildren();
      // Only the native inputs are needed to exercise the draft change handlers.
      for (const [tag] of html.matchAll(/<input\b[^>]*>/g)) {
        const input = document.createElement('input');
        for (const [key, value] of Object.entries(parseHtml(tag)[0].attrs)) input.setAttribute(key, value);
        input.checked = input.hasAttribute('checked');
        pane.append(input);
      }
    } });
    const find = pane.querySelectorAll.bind(pane);
    pane.querySelectorAll = selector => selector === 'input[data-role][data-perm]'
      ? find('[data-role]').filter(input => input.hasAttribute('data-perm'))
      : find(selector);
  }
  const modules = ['app-perm-matrix.js', 'app-perm-draft.js'].map(name =>
    vm.runInNewContext(read('public/js/modules/' + name).replace('export default {', '({').replace(/};\s*$/, '})'), { document, t: key => key }));
  const app = Object.assign({ _escapeHtml: value => value, _permPanel: {
    roles: [{ id: 3, name: 'Team', level: 1 }, { id: 4, name: 'Mods', level: 2 }],
    users: [{ id: 5, displayName: 'Alex' }, { id: 6, displayName: 'Sam' }], userId: 5,
  } }, ...modules);
  return { document, app };
}

test('changing a role switch restores keyboard focus to the same role and permission', () => {
  const { app, document } = permissionEditor();
  app._renderPermMatrix();
  const table = document.getElementById('perm-matrix-table');
  const roleSwitch = () => table.children.find(box => box.dataset.role === '4' && box.dataset.perm === 'view_history');
  const previous = roleSwitch();
  previous.focus();
  previous.checked = true;
  previous.dispatch('change');
  assert.notEqual(roleSwitch(), previous);
  assert.equal(document.activeElement, roleSwitch());
  assert.equal(roleSwitch().checked, true);
  assert.equal(app._permDraftCount(), 1);
  const hostSwitches = table.children.filter(box => box.disabled);
  assert.ok(hostSwitches.length);
  assert.ok(hostSwitches.every(box => box.checked && box.getAttribute('aria-label')));
});

test('changing a member switch retains focus through the draft redraw for that member only', () => {
  const { app, document } = permissionEditor();
  app._permPanel.view = 'users';
  app._renderPermUserDetail();
  const detail = document.getElementById('perm-user-detail');
  const memberSwitch = () => detail.querySelector('[data-user-perm="view_history"]');
  const previous = memberSwitch();
  previous.focus();
  previous.checked = true;
  previous.dispatch('change');
  assert.notEqual(memberSwitch(), previous);
  assert.equal(document.activeElement, memberSwitch());
  assert.equal(memberSwitch().checked, true);
  app._permPanel.userId = 6;
  app._renderPermUserDetail();
  assert.equal(document.activeElement, document.body);
});
