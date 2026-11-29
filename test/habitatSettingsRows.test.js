'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('public/app.html');
const css = read('themes/habitat-grafit.theme.css');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
const hasRule = (selector, declaration) => rules.some(([, selectors, body]) =>
  selectors.includes(selector) && body.includes(declaration));

test('a setting name, its help and the next divider follow both member and admin row shapes', () => {
  assert.match(html, /class="toggle-row">\s*<span[^>]*>Hide the Send button<\/span>\s*<input[^>]*>\s*<\/label>\s*<small class="settings-hint"/);
  assert.match(html, /class="checkbox-row"><input[^>]+value="dms">\s*<span[^>]*>Direct messages<\/span>\s*<small class="settings-hint"/);
  for (const row of ['.toggle-row', '.select-row', '.checkbox-row', '.volume-row', '.call-preview-loopback', '.voice-settings-row']) {
    assert.ok(hasRule(row, 'font: 500 var(--hb-text-md)/1.375 var(--font-main)'), row);
    assert.ok(hasRule(row, 'padding-block: .75rem'), row);
  }
  assert.ok(hasRule('.settings-hint:not(.error, .success, .env-setting-hint)', 'color: var(--text-secondary)'));
  assert.ok(hasRule('.settings-hint, .settings-desc', 'font-size: var(--hb-text-sm)'));
  assert.ok(hasRule('.settings-hint, .desktop-pref-row, .member-defaults-row) +', 'border-block-start: .0625rem solid var(--border)'));
  assert.ok(hasRule('.checkbox-row > .settings-hint', 'grid-area: 2 / 1'));
  assert.ok(hasRule('.member-defaults-row) > input', 'grid-column: 2'));
  assert.ok(hasRule('.plugin-card-desc', 'white-space: normal'));
});

test('fields leave space for a wrapping label, folded help and the phone swipe preference', () => {
  const columns = 'grid-template-columns: minmax(0, 1fr) minmax(0, min(50%, 17rem))';
  for (const selector of ['.select-row:not(:has(> input + button))', '.voice-settings-row:has(> select)',
    '.settings-subsection:has(> .settings-select)', '.form-group:has(> label[for])']) {
    assert.ok(hasRule(selector, columns), selector);
  }
  assert.ok(hasRule('.settings-subsection > :is(.settings-hint, .checkbox-row)', 'grid-column: 1 / -1'));
  assert.ok(hasRule('.voice-settings-row > .settings-hint', 'grid-column: 1 / -1'));
  assert.match(html, /id="voice-relay-address"[^>]*>\s*<button[^>]*id="voice-relay-detect"/);
  assert.match(read('public/js/modules/app-settings-pages.js'), /span\.after\(mk\(\)\)/);
  assert.match(read('plugins/HabitatLayout.plugin.js'), /getElementById\('layout-style-subsection'\)[\s\S]{0,180}label\.className = 'checkbox-row'/);
});

test('switches line up with the first line even when a setting has a description or wraps', () => {
  const track = css.match(/:is\(#settings-modal, #role-modal, #perm-matrix-overlay\) input\[type="checkbox"\] \{[^}]*?height: ([.\d]+rem);/)[1];
  for (const selector of ['.toggle-row', '.checkbox-row', '.call-preview-loopback', '.member-defaults-row']) {
    assert.ok(rules.some(([, selectors, body]) => selectors.includes(selector) &&
      body.includes('align-items: start') && body.includes('line-height: ' + track)), selector);
  }
  assert.ok(hasRule('.member-defaults-row) > input', 'grid-row: 1;'), 'the switch does not span the help line');
  assert.ok(hasRule('#settings-modal .plugin-card-name', 'line-height: ' + track));
  assert.ok(hasRule('.plugin-card > .plugin-toggle', 'align-self: start'));
  assert.ok(hasRule('.plugin-card > .plugin-toggle', 'display: flex'), 'the inline input adds no baseline descent');
  assert.ok(hasRule('#guest-channels-list) > label', 'align-items: flex-start !important'));
  assert.ok(hasRule('#guest-channels-list) > label', 'line-height: ' + track));
  assert.ok(hasRule('#guest-channels-list) > label', 'padding-block: .75rem !important'));
  assert.ok(hasRule('#settings-modal .sp-tip-btn', 'display: none'));
  assert.ok(hasRule('.sp-body .sp-tip:not(.sp-tip-open)', 'display: block !important'), 'help stays in the reading column');
});

test('single-line fields and their steppers share a 40px box while textareas retain their rows', () => {
  const [, fields, size] = rules.find(([, selectors, body]) =>
    selectors.includes('#settings-modal .sp-body :is(input:not([type])') && body.includes('height: 2.5rem;'));
  for (const type of ['text', 'number', 'email', 'url', 'password', 'search']) assert.ok(fields.includes(`[type="${type}"]`));
  assert.match(fields, /, select\)\s*$/);
  assert.doesNotMatch(fields, /textarea|checkbox|radio|range|file/);
  assert.match(size, /box-sizing: border-box/);
  assert.match(size, /padding-block: 0/);
  assert.match(html, /id="totp-verify-code"[^>]+font-size:1\.125rem/);
  assert.ok(hasRule(':is(.zoom-step, .bitrate-step-btn)', 'width: 2.5rem;'));
  assert.ok(hasRule(':is(.zoom-step, .bitrate-step-btn)', 'height: 2.5rem;'));
  assert.ok(hasRule('.bitrate-stepper .bitrate-value', 'min-width: 0'));
  assert.ok(hasRule('.bitrate-stepper .bitrate-value', 'width: 7rem'));
});

test('row actions stretch together for long labels and capped fields fill their shared column', () => {
  for (const selector of ['.btn-sm', '.shortcut-btns button', '.a11y-reset-btn', '.admin-save-bar button']) {
    assert.ok(rules.some(([, selectors, body]) => selectors.includes(selector) &&
      body.includes('min-height: 2.5rem') && body.includes('white-space: normal')), selector);
  }
  for (const selector of ['.btn-sm:has(~ .btn-sm)', '.btn-sm ~ .btn-sm', '.admin-save-bar button']) {
    assert.ok(hasRule(selector, 'align-self: stretch'), selector);
  }
  for (const id of ['official-style-select', 'server-title-input', 'default-locale-select', 'welcome-message-input']) {
    assert.match(html, new RegExp('id="' + id + '"[^>]*style="max-width:'), id);
  }
  assert.ok(hasRule('.select-row > :is(select, input[type="text"])[style*="max-width"]', 'max-width: 100% !important'));
  assert.ok(hasRule('.form-group:has(> label[for]) > input:not([type="number"])', 'width: 100%'), 'registration keys fill the same column');
});

test('role field labels include their existing inputs and permission exceptions have their own line', () => {
  const roles = read('public/js/modules/app-roles.js');
  for (const [key, id] of [['name', 'name'], ['level', 'level'], ['color', 'color'], ['upload_cap', 'upload-mb']]) {
    assert.ok(roles.match(/<label class="select-row">[\s\S]*?<\/label>/g).some(row =>
      row.includes("settings.admin.role_form." + key + "'") && row.includes('id="role-edit-' + id + '"')), key);
  }
  assert.ok(hasRule('#role-modal .role-detail-form .select-row > input', 'justify-self: end'));
  assert.ok(hasRule('#perm-matrix-overlay .perm-user-exception', 'grid-area: 2 / 1'));
  assert.ok(hasRule('#perm-matrix-overlay .perm-user-perm > input', 'grid-column: 2'));
});

test('custom theme rows group the description and compatibility with the native publish switch', async () => {
  const document = makeDocument();
  const container = document.body.appendChild(document.createElement('div'));
  container.id = 'admin-theme-list';
  const themes = [
    { file: 'one.theme.css', name: 'One', description: 'A quiet palette.', published: true },
    { file: 'two.theme.css', compatible: false, published: true },
  ];
  const app = vm.runInNewContext(read('public/js/modules/app-admin.js')
    .replace('export default {', '({').replace(/};\s*$/, '})'), {
    document, t: key => key, fetch: async () => ({ ok: true, json: async () => themes }),
  });
  await app._renderAdminThemeList();
  const [available, incompatible] = container.children;
  for (const [index, row] of container.children.entries()) {
    const [name, checkbox] = row.children;
    assert.equal(row.tagName, 'label');
    assert.equal(row.className, 'toggle-row');
    assert.equal(checkbox.type, 'checkbox');
    assert.equal(checkbox.dataset.file, themes[index].file);
    assert.equal(name.children[0].className, 'settings-hint');
  }
  assert.equal(available.children[0].children[0].textContent, themes[0].description);
  assert.equal(available.children[1].checked, true);
  assert.match(incompatible.children[0].textContent, /two\.theme\.css.*incompatible_theme/);
  assert.equal(incompatible.children[1].checked, false);
  assert.equal(incompatible.children[1].disabled, true);
});
