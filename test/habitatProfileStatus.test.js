'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Layout = require('../plugins/HabitatLayout.plugin');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('profile and status labels are in every catalog and in both layout fallbacks', () => {
  const keys = ['aboutMe', 'messageProfile', 'editProfileNote', 'profilePreview', 'statusDndHint', 'statusInvisibleHint',
    'customStatusTitle', 'customStatusField', 'presenceField', 'shortcutsTitle', ...Object.keys(Layout.TEXT.en).filter(key => key.startsWith('keys'))];
  const catalogs = path.join(__dirname, '../public/locales');
  for (const file of fs.readdirSync(catalogs).filter(name => name.endsWith('.json'))) {
    const labels = JSON.parse(read('public/locales/' + file)).habitat;
    const fallback = Layout.TEXT[file === 'tr.json' ? 'tr' : 'en'];
    for (const key of keys) {
      assert.ok(labels[key], file + ' ' + key);
      assert.equal(labels[key], fallback[key].replace('{name}', '{{name}}'), file + ' ' + key);
    }
  }
  for (const key of keys) assert.notEqual(Layout.TEXT.en[key], Layout.TEXT.tr[key]);
});

test('Grafit gives status explanations room beside the member dots and preserves their contrast on focus', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /#status-picker \{ width: 16\.5rem;[^}]*max-width: calc\(100vw - 1rem\)/);
  assert.match(theme, /#status-picker \.habitat-presence-dot \{[^}]*width: \.75rem; height: \.75rem/);
  assert.match(theme, /#status-picker \.status-option small \{[^}]*var\(--text-muted\)[^}]*var\(--hb-text-xs\)/);
  assert.match(theme, /#status-picker \.status-option:is\(:hover, :focus-visible\) small \{ color: inherit;/);
});
