'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the release link starts hidden in the header and Settings cannot expose it to members', () => {
  const html = read('public/app.html');
  const header = html.match(/<header[^>]+data-haven-region="channel-header"[\s\S]*?<\/header>/)[0];
  assert.match(header, /<a id="update-banner"[^>]+style="display:none"/);
  assert.doesNotMatch(html + read('public/js/modules/app-admin.js'), /update-banner-admin-only|update_banner_admin_only/);
  assert.doesNotMatch(read('plugins/BraidLayout.plugin.js'), /update-banner/, 'Braid leaves the session in control of the header link');
});

test('the page never asks GitHub for a release, so the header pill stays off even for admins', () => {
  // Habitat lags Haven on purpose; a permanent pill only nagged the owner. Settings > Admin keeps its own check.
  assert.doesNotMatch(read('public/js/app.js'), /this\._checkForUpdates\(\)/);
  assert.match(read('public/js/modules/app-admin-controls.js'), /updateAvailable/);
});

test('only a server-confirmed admin sees a pending release, including across an admin transfer', () => {
  const handlers = new Map();
  const label = {};
  const banner = { style: {}, querySelector: () => label };
  const context = vm.createContext({
    module: { exports: {} },
    document: {
      getElementById: id => id === 'update-banner' ? banner : { style: {} },
      addEventListener() {},
    },
    window: { addEventListener() {} },
    localStorage: { setItem() {} },
    setInterval() {},
    t: key => key,
  });
  const methods = name => vm.runInContext(read('public/js/modules/app-' + name + '.js').replace('export default', 'module.exports ='), context);
  const release = { text: 'Update v2', title: 'Version 2', href: 'https://example.org/release' };
  const app = {
    ...methods('socket'), ...methods('platform'),
    socket: { on: (event, fn) => handlers.set(event, fn) },
    user: { isAdmin: true },
    serverSettings: { update_banner_admin_only: 'false' },
    _pendingUpdate: release,
    _setupFerrySocket() {}, _initE2E() {}, _updateAvatarPreview() {}, _updateBorderPreview() {}, _setLed() {},
    _syncAddAllMembersRow() {}, _hasGlobalPerm: () => false, _hasAnyAdminSettingsAccess: () => false, _hasPerm: () => false,
  };
  app._listenSession();
  app._applyUpdateBanner();
  assert.equal(banner.style.display, 'none', 'a cached admin record cannot reveal the pill on startup');
  const session = handlers.get('session-info');
  session({ isAdmin: false, permissions: ['manage_server'] });
  assert.equal(banner.style.display, 'none');
  session({ isAdmin: true });
  assert.equal(banner.style.display, 'inline-flex');
  assert.deepEqual([label.textContent, banner.title, banner.href], [release.text, release.title, release.href]);
  handlers.get('disconnect')();
  assert.equal(banner.style.display, 'none', 'the next connection must confirm the role again');
  session({ isAdmin: true });
  assert.equal(banner.style.display, 'inline-flex');
  session({ isAdmin: false, permissions: ['*'] });
  assert.equal(banner.style.display, 'none', 'the former admin loses the link immediately');
  app._pendingUpdate = null;
  session({ isAdmin: true });
  assert.equal(banner.style.display, 'none', 'the server is up to date');
});
