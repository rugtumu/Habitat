'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { descriptionFor } = require('../public/js/theme-compat');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const locale = code => JSON.parse(read('public/locales/' + code + '.json'));
const lookup = catalog => key => key.split('.').reduce((node, part) => node?.[part], catalog) ?? key;

test('each bundled theme has local copy, while third-party and unavailable translations use author metadata', () => {
  const files = fs.readdirSync(path.join(root, 'themes')).filter(file => file.endsWith('.theme.css'));
  const english = locale('en').habitat;
  for (const file of fs.readdirSync(path.join(root, 'public/locales'))) {
    const catalog = locale(file.slice(0, -5));
    for (const theme of files) {
      const slug = theme.slice(0, -10);
      const description = descriptionFor({ file: theme, description: 'fallback' }, lookup(catalog));
      assert.equal(description, catalog.habitat.themeDescriptions[slug]);
      if (file === 'tr.json') assert.notEqual(description, english.themeDescriptions[slug]);
      else assert.equal(description, english.themeDescriptions[slug]);
    }
    if (file !== 'tr.json') assert.deepEqual(catalog.habitat.templateNames, english.templateNames);
  }
  for (const file of ['my-new-theme.theme.css', 'community.extra.theme.css']) {
    assert.equal(descriptionFor({ file, description: 'Original text' }, lookup(locale('tr'))), 'Original text');
  }
  assert.equal(descriptionFor({ file: files[0], description: 'Metadata' }), 'Metadata');
});

test('Turkish Settings cards translate seed names, preserve custom names and describe functions without emoji', () => {
  const list = { querySelectorAll: () => [] };
  const app = vm.runInNewContext(read('public/js/modules/app-channel-types.js').replace('export default {', '({').replace(/};\s*$/, '})'), {
    t: lookup(locale('tr')), document: { getElementById: () => list },
  });
  app._escapeHtml = text => String(text).replaceAll('<', '&lt;');
  app.channelTypes = ['Voice only', 'Text only', 'Announcements', 'Text only', '<Custom>'].map((name, index) => ({
    id: index + 1, name, icon: '🔊', channelCount: 0, functions: { voice: index === 0, text: index !== 0, read_only: index === 2 },
  }));
  app._renderChannelTypesSettings();
  for (const name of ['Sesli kanal', 'Metin kanalı', 'Duyurular', 'Text only', '&lt;Custom>']) assert.ok(list.innerHTML.includes(name));
  for (const icon of ['voice', 'hash', 'megaphone']) assert.ok(list.innerHTML.includes('data-habitat-mark="' + icon + '"'));
  assert.doesNotMatch(list.innerHTML, /\p{Extended_Pictographic}/u);
  app.channelTypes[0].name = 'Renamed';
  app._renderChannelTypesSettings();
  assert.match(list.innerHTML, /Renamed/);
  assert.doesNotMatch(list.innerHTML, /Sesli kanal/);
});

test('Settings controls use named icon buttons and both palettes match the chat surfaces', () => {
  const pages = read('public/js/modules/app-settings-pages.js');
  const order = read('public/js/modules/app-appearance.js');
  assert.doesNotMatch(pages + order, /ⓘ|▲|▼/);
  assert.match(pages, /b\.innerHTML = '<svg aria-hidden="true"/);
  assert.match(pages, /setAttribute\('aria-label', tr\('settings.pages.more_info'/);
  for (const direction of ['up', 'down']) assert.ok(order.includes("t('media_runtime.move_" + direction + "')"));
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(css, /#settings-body-admin select::picker\(select\),[^{}]*\{ appearance: base-select/);
  assert.match(css, /#settings-modal input\[type="number"\] \{ appearance: textfield/);
  assert.match(css, /::-webkit-outer-spin-button \{ appearance: none/);
  for (const sheet of [css, read('themes/habitat-grafit-light.theme.css')]) {
    const color = key => sheet.match(new RegExp('--' + key + ':\\s*(#[a-f0-9]+);'))[1];
    assert.equal(color('hb-settings-page'), color('bg-primary'));
    assert.equal(color('hb-settings-nav'), color('bg-secondary'));
  }
});
